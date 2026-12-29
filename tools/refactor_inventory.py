"""Reproduce the pre-refactor inventory from two immutable trees and a local SolarXR archive."""
import argparse
from collections import Counter
import csv
import io
from pathlib import Path
import subprocess
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / "docs/refactor/changes.tsv"
SERVER = "c11dc54ed1a745ffc4b15db7f820d8d0c1993990"
SNAPSHOT = "3a7395f17c71a825aad350bedcd9f654b03445e7"
PROTOCOL = "solarxr-protocol"
GENERATED = ("protocol/java/src/", "protocol/kotlin/src/", "protocol/typescript/src/",
             "protocol/cpp/include/solarxr_protocol/generated/", "protocol/rust/src/generated/")


def git(*args):
    return subprocess.check_output(["git", "--no-optional-locks", "-c", "core.quotepath=false",
                                    *args], cwd=ROOT)


def application(path):
    if not path.endswith((".ts", ".tsx", ".js", ".jsx", ".mjs", ".java", ".kt", ".cpp",
                          ".hpp", ".h", ".ps1", ".css", ".scss")):
        return ""
    if path.startswith(("server/core/src/main/", "server/desktop/src/main/")):
        return "JVM"
    if path.startswith("gui/src/"):
        return "UI"
    if (path.startswith(("gui/electron/main/", "gui/electron/preload/"))
            or path == "gui/electron/shared.ts"
            or (path.startswith("gui/dev/") and not path.startswith("gui/dev/build-")
                and "watch-board" not in path)):
        return "Desktop"
    if path.startswith("bindings-provider/"):
        return "Native"
    return ""


def area(p):
    name = p.rsplit("/", 1)[-1]
    if p in (PROTOCOL, "bindings-provider/openvr"):
        return "Git 子模块引用"
    if p.startswith("server/android/"):
        return "Android"
    if "/src/test/" in p or ".test." in p or p.startswith("tools/test_"):
        return "自动测试"
    if "rf-guide/" in p or name.startswith(("DualBoard", "GuidedRf", "Rf", "SmolRf", "rf-")):
        return "双板射频"
    if "/tracking/trackers/hid/" in p or name == "DataFeedBuilder.kt":
        return "HID 与数据流"
    if name.startswith(("SmolPair", "Pair", "ReceiverTrackers", "SmolTargeted", "tracker-connection")):
        return "配对与设备身份"
    if name.startswith(("TrackerLog", "TrackerSample", "TrackerMonitor", "TrackerHealth",
                        "TrackerReading", "TestDebugLog", "DeepRecording", "LogManager",
                        "test-debug-", "diagnostic-log", "ExportDiagnostics", "deep-archive", "log-guide")):
        return "日志与导出"
    if name.startswith(("Uf2", "uf2-", "beginner-uf2", "Firmware", "SmolFirmware")):
        return "固件与刷写"
    if ("/serial/" in p or "/websocketapi/" in p or name == "ConnectionContext.kt"
            or "Serial" in name or "serial-" in name or p.startswith("gui/dev/beginner-")):
        return "串口、USB 与连接"
    if "/tracking/trackers/" in p or "/components/tracker/" in p or "IMUVisualizer" in p:
        return "追踪器与姿态"
    if name == "VRConfig.kt" or name.startswith(("SmolDeviceName", "use-usb-pose")):
        return "配置与命名"
    if "/licenses/" in p or "notices" in p or name in ("software-inventory.json", "license-list.mjs"):
        return "第三方声明"
    if p.startswith(("gui/public/i18n/", "gui/src/i18n/")):
        return "本地化"
    if "/icons/" in p or p.startswith("gui/public/") or name in ("SimevrIcon.tsx", "SlimeVRIcon.tsx"):
        return "图标与静态资源"
    if p.startswith("gui/src/"):
        return "页面接入、设置与隐私"
    if p.startswith(("gui/electron/main/", "gui/electron/preload/")) or name in ("shared.ts", "Main.kt"):
        return "启动、进程通信与数据路径"
    if p.startswith(".github/") or p.startswith(".husky/") or p in (".gitignore", ".imgbotconfig"):
        return "仓库维护"
    if p.endswith(".md"):
        return "文档"
    return "构建、依赖与分发"


def protocol_files(archive):
    # Both zip files have one root directory. Never extract an external archive.
    return {p.split("/", 1)[1]: archive.read(p).replace(b"\r\n", b"\n")
            for p in archive.namelist() if "/" in p and not p.endswith("/")}


def inventory(archive):
    old = set(git("ls-tree", "-r", "--name-only", "-z", SERVER).decode().split("\0"))
    new = set(git("ls-tree", "-r", "--name-only", "-z", SNAPSHOT).decode().split("\0"))
    recent = Counter(git("log", "--no-merges", "--no-renames", "--format=", "--name-only",
                         "-200", SERVER).decode().splitlines())
    stats = git("diff", "--no-renames", "--no-ext-diff", "--numstat", "-z", SERVER, SNAPSHOT)
    for line in stats.decode().rstrip("\0").split("\0"):
        plus, minus, p = line.split("\t", 2)
        if not p.startswith(PROTOCOL + "/"):
            change = "A" if p not in old else "D" if p not in new else "M"
            yield ("Server", change, application(p) or "-", area(p), recent[p], plus, minus, p)

    sha = git("rev-parse", SERVER + ":" + PROTOCOL).strip()
    with ZipFile(archive) as z:
        if z.comment != sha:
            raise ValueError("Expected SolarXR source zip at " + sha.decode())
        before = protocol_files(z)
    with ZipFile(io.BytesIO(git("archive", "--format=zip", SNAPSHOT, PROTOCOL))) as z:
        after = protocol_files(z)
    for p in sorted(before.keys() | after.keys()):
        if before.get(p) == after.get(p):
            continue
        change = "A" if p not in before else "D" if p not in after else "M"
        group = ("代码生成结果" if p.startswith(GENERATED) else
                 "协议定义" if p.endswith(".fbs") else "协议仓库与构建")
        yield ("SolarXR", change, "-", group, "-", "-", "-", PROTOCOL + "/" + p)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="Local zip of the upstream SolarXR gitlink")
    parser.add_argument("--write", action="store_true", help="Write the report instead of checking it")
    args = parser.parse_args()
    rows = list(inventory(args.archive))
    out = io.StringIO()
    writer = csv.writer(out, delimiter="\t", lineterminator="\n")
    writer.writerow(("来源", "变更", "应用层", "模块", "上游近200次提交触及数", "增加行", "删除行", "路径"))
    writer.writerows(rows)
    if args.write:
        REPORT.parent.mkdir(parents=True, exist_ok=True)
        REPORT.write_bytes(out.getvalue().encode())
    elif REPORT.read_text("utf-8") != out.getvalue():
        raise SystemExit("Inventory differs from docs/refactor/changes.tsv")
    print("Inventory written:" if args.write else "Inventory verified:",
          dict(Counter((r[0], r[1]) for r in rows)))
    app = [r for r in rows if r[2] != "-"]
    print("Application:", dict(Counter((r[2], r[1]) for r in app)))
    print("Touched by upstream:", sum(r[1] != "A" and r[4] > 0 for r in app))


if __name__ == "__main__":
    main()
