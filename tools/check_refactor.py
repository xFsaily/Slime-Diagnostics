"""Check wire compatibility and release identity, optionally run the non-packaging Windows suite."""
import argparse
from collections import Counter
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
BASELINE = ROOT / "docs/refactor/baseline.json"
SCHEMA = ROOT / "solarxr-protocol/schema"
IDENTITY_PATHS = ("gui/electron/main/paths.ts", "gui/electron-builder.diagnostics.yml",
                  "gui/electron/resources/windows-diagnostics.nsi")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def declarations(text):
    """Read the ordered declarations relevant to the two separate wire formats."""
    text = re.sub(r"//[^\n]*|/\*.*?\*/", "", text, flags=re.S)
    pattern = r"\b(table|enum|union)\s+(\w+)\s*([^{};]*)\{([^{}]*)\}"
    result = {}
    for kind, name, attrs, body in re.findall(pattern, text):
        if (name not in (
                "RpcMessage", "HardwareInfo", "SerialDevice", "SerialDeviceType", "DiagnosticMessage",
                "DiagnosticFrame", "HidSource", "SerialDevicesRequest", "SerialDevicesResponse")
                and not name.startswith(("Smol", "SerialDeviceUsb"))):
            continue
        key = kind + " " + name + re.sub(r"\s+", "", attrs)
        require(key not in result, "Duplicate declaration " + key)
        separator = ";" if kind == "table" else ","
        result[key] = [re.sub(r"\s+", "", f) for f in body.split(separator) if f.strip()]
    return result


def check_schema(expected, actual):
    for key, fields in expected.items():
        require(key in actual, "Missing or changed declaration " + key)
        for i, field in enumerate(fields):
            current = actual[key][i] if i < len(actual[key]) else "<missing>"
            require(field == current, f"{key} entry {i + 1} expected {field}, got {current}")


def check_identity(keys, paths, builder, installer):
    require(re.search(r"(?m)^export const CONFIG_IDENTIFIER = '" + re.escape(keys["appId"]) + r"';", paths),
            "Changed Electron configuration identifier")
    require(re.search(r"(?m)^appId:\s*" + re.escape(keys["appId"]) + r"\s*$", builder),
            "Changed builder appId")
    values = dict(re.findall(r'(?m)^!define\s+(\w+)\s+"([^"]+)"', installer))
    for key, value in keys["nsis"].items():
        require(values.get(key) == value, "Changed NSIS " + key)


def check_protocols(baseline, rpc, hardware, diagnostics):
    solar = baseline["schema"]
    official = declarations(rpc)
    hardware_info = declarations(hardware)
    check_schema(solar["rpc.fbs"], official)
    check_schema(solar["datatypes/hardware_info.fbs"], hardware_info)
    require(not re.search(r"\b(?:Smol\w+|SerialDeviceUsb\w+|usb_info|hid_source_serial|hid_tracker_id)\b",
                          rpc + hardware), "Private diagnostics declarations leaked into SolarXR")
    require('file_identifier "SDG1";' in diagnostics and 'root_type DiagnosticFrame;' in diagnostics,
            "Changed diagnostics envelope")
    require(not re.search(r"(?m)^\s*include\b|\bsolarxr_protocol\b", diagnostics),
            "Diagnostics must not depend on SolarXR schema files")
    check_schema(baseline["diagnostics"], declarations(diagnostics))


def check_serial_boundary(path, text, *, host):
    """Allow host adapters to change without tying the serial workflows back to one release."""
    if host:
        forbidden = r"\bdev\.slimevr\.diagnostics\b|\b(?:ConsoleHub|SerialUsbInfo|Smol\w+)\b"
    else:
        forbidden = (r"\b(?:com\.fazecast\.jSerialComm|com\.sun\.jna|solarxr_protocol)\b"
                     r"|\bdev\.slimevr\.(?!diagnostics\b)")
    require(not re.search(forbidden, text), f"Serial module boundary crossed in {path}")


def check_hid_boundary(path, text):
    """Keep HID parsing and routing usable without v21 host objects or a desktop HID library."""
    foreign = (r"\bdev\.slimevr\.(?!diagnostics\.hid\b)"
               r"|\b(?:org\.hid4java|com\.sun\.jna|solarxr_protocol|com\.fazecast\.jSerialComm)\b")
    require(not re.search(foreign, text), f"HID module depends on host code in {path}")


def check_logging_boundary(path, text):
    """The sampler/formatter must also work with a different host's tracker model."""
    foreign = (r"\bdev\.slimevr\.(?!diagnostics\.logging\b)"
               r"|\b(?:io\.eiren|org\.hid4java|com\.sun\.jna|solarxr_protocol|com\.fazecast\.jSerialComm)\b")
    require(not re.search(foreign, text), f"Logging depends on host code in {path}")


def check_tracker_metrics(expected, source):
    # v4 uses positional bits. Old entries can never move, even if both writers change together.
    metrics = re.search(r"private val metrics\s*=\s*listOf\((.*?)\)", source, re.S)
    require(metrics, "Missing tracker metric order")
    names = re.findall(r'"(\w+)"', metrics[1])
    require(len(names) == len(set(names)) and len(names) <= 53, "Duplicate or excessive tracker metrics")
    check_schema({"tracker v4": expected}, {"tracker v4": names})
    return names


def check_gui_boundary(path, text, *, renderer):
    """Keep main/preload registration in the bridge and v21 APIs in the renderer adapter."""
    if renderer:
        forbidden = (r"\belectronAPI\b|\bipcRenderer\b|/api/beginner/|['\"](?:electron|solarxr-protocol|node:[^'\"]+)['\"]"
                     r"|@/(?:store/|hooks/websocket-api)|\buseWebsocketAPI\b")
    else:
        forbidden = (r"\bBEGINNER_[A-Z_]+\b|['\"]beginner-(?:usb|prepare-uf2|write-uf2|diagnostic-|deep-|tracker-)"
                     r"|/dev/(?:(?:diagnostics|beginner)-device-service|test-debug-log|deep-archive)")
    require(not re.search(forbidden, text), f"Diagnostics GUI boundary crossed in {path}")


def check_static(baseline):
    core = ROOT / "server/core/src/main/java/dev/slimevr"
    for path in (core / "serial").glob("*"):
        if path.suffix in {".kt", ".java"}:
            check_serial_boundary(path.name, path.read_text("utf-8"), host=True)
    sources = [p for p in (core / "diagnostics/serial").rglob("*") if p.suffix in {".kt", ".java"}]
    require(sources, "Serial diagnostics module missing")
    for path in sources:
        check_serial_boundary(path.name, path.read_text("utf-8"), host=False)
    hid = [p for p in (core / "diagnostics/hid").rglob("*") if p.suffix in {".kt", ".java"}]
    require(hid, "HID diagnostics module missing")
    for path in hid:
        check_hid_boundary(path.name, path.read_text("utf-8"))
    logs = core / "diagnostics/logging"
    for path in logs.rglob("*"):
        if path.suffix in {".kt", ".java"}:
            check_logging_boundary(path.name, path.read_text("utf-8"))
    metrics = check_tracker_metrics(baseline["tracker_metrics_v4"], (logs / "TrackerSampleLog.kt").read_text("utf-8"))
    state = (ROOT / "gui/src/diagnostics/tracker-state.ts").read_text("utf-8")
    require(not re.search(r"(?m)^\s*import\b|\bsolarxr-protocol\b", state),
            "Tracker state must not depend on host objects or UI modules")
    gui = ROOT / "gui"
    views = gui / "src/diagnostics/ui"
    require((views / "DiagnosticsPage.tsx").is_file() and (views / "TrackerLogSettings.tsx").is_file(),
            "Diagnostics screens missing")
    for path in views.rglob("*.ts*"):
        check_gui_boundary(path.name, path.read_text("utf-8"), renderer=True)
    for rel in ("main/index.ts", "preload/index.ts", "preload/interface.d.ts", "shared.ts"):
        check_gui_boundary(rel, (gui / "electron" / rel).read_text("utf-8"), renderer=False)
    check_protocols(baseline, (SCHEMA / "rpc.fbs").read_text("utf-8"),
                    (SCHEMA / "datatypes/hardware_info.fbs").read_text("utf-8"),
                    (ROOT / "diagnostics-protocol/diagnostics.fbs").read_text("utf-8"))
    check_identity(baseline["identity"], *((ROOT / p).read_text("utf-8") for p in IDENTITY_PATHS))
    cases = re.findall(r"(?m)^Test-UsbIdentity .+$", (ROOT / "gui/scripts/uf2-identity.test.ps1").read_text("utf-8"))
    require(len(cases) >= baseline["uf2"], "UF2 identity cases removed")
    print("OK  Protocols, serial, HID, logging, GUI, application identifiers and UF2 case count", flush=True)
    return metrics


def junit(root):
    cases = {}
    for path in (root / "server").glob("*/build/test-results/test/TEST-*.xml"):
        suite = ET.parse(path).getroot()
        for case in suite.iter("testcase"):
            name = case.attrib["name"]
            require(all(case.find(s) is None for s in ("error", "failure", "skipped")),
                    f"JVM case did not pass: {name}")
            cases.setdefault(case.attrib["classname"], []).append(name)
    return cases


def check_cases(expected, actual, group):
    missing = Counter(expected) - Counter(actual)
    require(not missing, f"{group} missing passing cases: {list(missing)[:5]}")


def check_results(baseline, root, output):
    cases = junit(root)
    for name, expected in baseline["jvm"].items():
        actual = cases.get(name, [])
        if isinstance(expected, int):
            require(len(actual) >= expected, f"{name} expected at least {expected} passing cases")
        else:
            check_cases(expected, actual, name)
    # The pinned Windows Node runtime prints the spec reporter for a normal process.
    passed = re.findall(r"(?m)^✔ (.+?) \([\d.]+ms\)$", output)
    check_cases(baseline["node"], passed, "Node")
    require("UF2 identity checks passed" in output, "UF2 checks did not complete")
    print(f"OK  JVM {sum(map(len, cases.values()))}, Node {len(passed)}, UF2 identity")


def check_integrations(metrics):
    # Use only the tool versions that verify just checked, even if old caches coexist.
    tools = json.loads((ROOT / "tools/windows-tools.json").read_text("utf-8"))

    def tool(name):
        return ROOT / "build/tools" / (name + "-" + tools[name]["sha256"][:12])

    with tempfile.TemporaryDirectory(prefix="diagnostics-logs-") as tmp:
        subprocess.run([tool("jdk") / "bin/java.exe", "--source", "17", "-cp",
                        ROOT / "server/desktop/build/libs/slimevr.jar", ROOT / "tools/DiagnosticLogSmoke.java",
                        *metrics], cwd=tmp, check=True)
        subprocess.run([tool("node") / "node.exe", ROOT / "gui/scripts/diagnostic-log-smoke.mjs", *metrics],
                       cwd=tmp, check=True)

    with tempfile.TemporaryDirectory(prefix="diagnostics-socket-") as tmp:
        subprocess.run([tool("jdk") / "bin/java.exe", "--source", "17", "-cp",
                        ROOT / "server/desktop/build/libs/slimevr.jar",
                        ROOT / "tools/DiagnosticExitSmoke.java"], cwd=tmp, check=True)
        subprocess.run([tool("node") / "node.exe", ROOT / "gui/scripts/diagnostic-socket.mjs",
                        tool("jdk") / "bin/java.exe", ROOT / "server/desktop/build/libs/slimevr.jar",
                        ROOT / "tools/DiagnosticSocketSmoke.java"], cwd=tmp, check=True)


def full(baseline, metrics):
    for script in ("test_refactor.py", "test_privacy.py", "test_notices.py"):
        subprocess.run([sys.executable, "-I", "-B", ROOT / "tools" / script], cwd=ROOT, check=True)
    command = [sys.executable, "-I", "-B", "-X", "utf8", ROOT / "tools/build_windows.py", "verify"]
    lines = []
    env = {**os.environ, "NO_COLOR": "1", "PYTHONUTF8": "1"}
    env.pop("FORCE_COLOR", None)
    with subprocess.Popen(command, cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          encoding="utf-8", errors="replace") as process:
        for line in process.stdout:
            print(line, end="", flush=True)
            if line.startswith(("✔ ", "UF2 identity")):
                lines.append(line)
    require(process.returncode == 0, f"verify returned {process.returncode}")
    check_results(baseline, ROOT, "".join(lines))
    check_integrations(metrics)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--full", action="store_true", help="Also compile and run the Windows regression suite")
    args = parser.parse_args()
    baseline = json.loads(BASELINE.read_text("utf-8"))
    metrics = check_static(baseline)
    if args.full:
        full(baseline, metrics)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"Baseline check failed: {error}")
