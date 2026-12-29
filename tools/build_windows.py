"""Build the Windows x64 diagnostics desktop app in a source-only checkout."""
from __future__ import annotations

import argparse
import concurrent.futures
import ctypes
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GUI = ROOT / "gui"
BUILD = ROOT / "build"
TOOLS = BUILD / "tools"
CACHE = BUILD / "cache"
STAGING = BUILD / "diagnostics" / "windows-installer"
JRE = BUILD / "diagnostics" / "jre"
DRIVER = "slimevr-openvr-driver-win64"
LOCK = json.loads(Path(__file__).with_name("windows-tools.json").read_text("utf-8"))


def run(*args, cwd=ROOT, env=None):
    command = list(map(str, args))
    print("+", subprocess.list2cmdline(command), flush=True)
    subprocess.run(command, cwd=cwd, env=env, check=True)


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def fetch(name):
    item = LOCK[name]
    url, expected = item["url"], item["sha256"]
    path = CACHE / "downloads" / url.rsplit("/", 1)[-1]
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_file() and sha256(path) == expected:
        return path
    print("Download:", url, flush=True)
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "DesktopLocalBuild/1"})
            with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
                pending = Path(tmp) / "download"
                with urllib.request.urlopen(req, timeout=120) as source, pending.open("xb") as out:
                    shutil.copyfileobj(source, out, 1024 * 1024)
                if sha256(pending) != expected:
                    raise ValueError("SHA-256 mismatch for " + name)
                pending.replace(path)
            return path
        except OSError:
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def tool(name):
    item = LOCK[name]
    out = TOOLS / (name + "-" + item["sha256"][:12])
    if not out.is_dir():
        archive = fetch(name)
        TOOLS.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=TOOLS) as temp:
            unpacked = Path(temp) / "unpacked"
            unpacked.mkdir()
            if archive.suffix in (".tgz", ".7z"):
                run("tar.exe", "-xf", archive, "-C", unpacked)
            else:
                with zipfile.ZipFile(archive) as z:
                    z.extractall(unpacked)
            (unpacked / item.get("root", "")).rename(out)
    return out


def prepend(folder):
    os.environ["PATH"] = str(folder) + os.pathsep + os.environ["PATH"]


def prepare_java():
    jdk = tool("jdk")
    os.environ["JAVA_HOME"] = str(jdk)
    prepend(jdk / "bin")
    java = list(tool("jre").glob("*/bin/java.exe"))
    if len(java) != 1:
        raise RuntimeError("Unexpected JRE layout")
    source = java[0].parents[1]
    if not JRE.exists():
        JRE.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=JRE.parent) as temp:
            copy = Path(temp) / "runtime"
            shutil.copytree(source, copy)
            copy.rename(JRE)
    if sha256(source / "release") != sha256(JRE / "release"):
        raise RuntimeError("Different staged JRE. Move build/diagnostics/jre aside and try again.")
    run(jdk / "bin/javac.exe", "-version")
    run(JRE / "bin/java.exe", "-version")


def gradle_environment(root, code_page):
    env = os.environ.copy()
    env["GRADLE_USER_HOME"] = str(root / "build/cache/gradle")
    # Gradle 8.14 writes the worker @argfile using the JVM default charset.
    # The Windows Java launcher reads it using the system ANSI code page.
    if code_page == 936 and not str(root).isascii():
        opts = env.get("GRADLE_OPTS", "")
        if "-Dfile.encoding=" not in opts:
            env["GRADLE_OPTS"] = (opts + " -Dfile.encoding=GBK").strip()
    return env


def server():
    prepare_java()
    run(ROOT / "gradlew.bat", "--no-daemon", "--max-workers=3", "--console=plain",
        "-c", "settings.core.gradle.kts", ":server:core:test", ":server:desktop:test", ":server:desktop:shadowJar",
        ":server:desktop:runtimeInventory", env=gradle_environment(ROOT, ctypes.windll.kernel32.GetACP()))
    run(JRE / "bin/java.exe", "--dry-run", "-jar", ROOT / "server/desktop/build/libs/slimevr.jar", "run")


def find_cmake():
    cmake = shutil.which("cmake")
    if not cmake:
        vswhere = Path(os.environ["ProgramFiles(x86)"]) / "Microsoft Visual Studio/Installer/vswhere.exe"
        if vswhere.is_file():
            found = subprocess.check_output([
                vswhere, "-products", "*", "-version", "[17,18)", "-latest", "-utf8",
                "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
                "-find", r"Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe"
            ], encoding="utf-8").strip()
            if found:
                cmake = found
    if not cmake:
        raise RuntimeError("Install Visual Studio 2022 C++ Build Tools with CMake >= 3.26 and the Windows SDK.")
    return cmake


def steamvr_driver(resources, *, stage=False):
    """Stage or verify the complete upstream driver, including models and settings."""
    driver = resources / DRIVER
    with zipfile.ZipFile(fetch("steamvr-driver")) as archive:
        files = {}
        for entry in archive.infolist():
            if entry.is_dir():
                continue
            name = entry.filename.removeprefix("slimevr/")
            if (name == entry.filename or Path(name).anchor or ".." in Path(name).parts
                    or "\\" in name or name in files):
                raise ValueError("Unexpected SteamVR archive path: " + entry.filename)
            files[name] = entry
        required = {"bin/win64/driver_slimevr.dll", "driver.vrdrivermanifest",
                    "resources/settings/default.vrsettings"}
        if not required <= files.keys() or json.loads(
                archive.read(files["driver.vrdrivermanifest"])).get("name") != "slimevr":
            raise ValueError("Invalid SlimeVR OpenVR driver archive")
        payload = {driver / name: archive.read(entry) for name, entry in files.items()}
    licenses = resources / "licenses/SlimeVR-OpenVR-Driver"
    for license_id in ("mit", "apache"):
        source = fetch("steamvr-license-" + license_id)
        payload[licenses / source.name] = source.read_bytes()
    for dest, data in payload.items():
        if stage:
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
        if not dest.is_file() or dest.read_bytes() != data:
            raise ValueError(f"Missing or modified SteamVR component: {dest}")
    for item in driver.rglob("*"):
        if item.is_file() and item not in payload:
            raise ValueError(f"Unexpected file in SteamVR driver: {item}")
    print(f"Verified SteamVR driver ({len(files)} files) and licenses")


def native():
    cmake = find_cmake()
    binary = BUILD / "native"
    run(cmake, "-S", "bindings-provider", "-B", binary, "-G", "Visual Studio 17 2022", "-A", "x64")
    run(cmake, "--build", binary, "--config", "Release", "--parallel", "4")
    steam = STAGING / "steamvr"
    steam.mkdir(parents=True, exist_ok=True)
    steamvr_driver(steam, stage=True)
    for name in ("Release/SlimeVR-Bindings-Provider.exe", "openvr_api.dll"):
        shutil.copy2(binary / name, steam)
    license_dir = steam / "licenses"
    license_dir.mkdir(exist_ok=True)
    for source, name in [("svr_openvr-src/LICENSE", "OpenVR.txt"),
                         ("svr_flatbuffers-src/LICENSE.txt", "FlatBuffers.txt")]:
        shutil.copyfile(binary / "_deps" / source, license_dir / name)


def protocol(write=False):
    for generator in ("solarxr-protocol/generate.py", "diagnostics-protocol/generate.py"):
        run(sys.executable, "-B", ROOT / generator, "--flatc",
            tool("flatc") / "flatc.exe", *(["--write"] if write else []))


def gui():
    node_home = tool("node")
    node = node_home / "node.exe"
    prepend(node_home)
    pnpm = tool("pnpm") / "bin/pnpm.cjs"
    # electron-builder can ask the workspace package manager to list dependencies.
    (pnpm.parent / "pnpm.cmd").write_text('@node "%~dp0pnpm.cjs" %*\n', encoding="ascii")
    prepend(pnpm.parent)
    os.environ.update({
        "PNPM_HOME": str(CACHE / "pnpm-home"),
        "XDG_CACHE_HOME": str(CACHE / "xdg"),
        "npm_config_cache": str(CACHE / "npm"),
        "npm_config_userconfig": str(CACHE / "empty.npmrc"),
        "npm_config_registry": "https://registry.npmjs.org/",
        "npm_config_update_notifier": "false",
        "ELECTRON_SKIP_BINARY_DOWNLOAD": "1",
        "CI": "1",
    })
    run(node, "--version")
    run(node, pnpm, "install", "--store-dir", CACHE / "pnpm-store",
        "--frozen-lockfile", "--ignore-scripts", "--reporter=append-only")
    run(node, "solarxr-protocol/node_modules/typescript/bin/tsc", "--project", "solarxr-protocol/tsconfig.json")
    # Exercise the renderer codec and device adapter without loading React or Electron.
    run(node, "node_modules/typescript/bin/tsc", "src/diagnostics/wire.ts",
        "src/diagnostics/host/tracker-connection.ts", "src/diagnostics/ui/device-cards.ts",
        "src/diagnostics/ui/pairing-result.ts",
        "--rootDir", "src", "--target", "es2022",
        "--module", "esnext", "--moduleResolution", "node", "--strict", "--skipLibCheck",
        "--outDir", "build", cwd=GUI)
    run(node, "--test", *sorted((GUI / "scripts").glob("*.test.mjs")))
    run("pwsh.exe", "-NoProfile", "-NonInteractive", "-File", GUI / "scripts/uf2-identity.test.ps1")
    run(node, "node_modules/typescript/bin/tsc", "--noEmit", cwd=GUI)
    run(node, "node_modules/electron-vite/bin/electron-vite.js", "build",
        "--config", "electron.vite.config.ts", cwd=GUI)


def software_notices():
    run(sys.executable, "-I", "-B", ROOT / "tools/software_notices.py")


def verify_software_notices(app):
    for name in ("README.md", "NOTICES.txt", "inventory.json"):
        src = BUILD / "software-licenses" / name
        dest = app / "resources/licenses/software" / name
        if not dest.is_file() or not src.stat().st_size or sha256(src) != sha256(dest):
            raise RuntimeError("Missing or changed software notice: " + name)


def verify_asset_notices(app):
    source = GUI / "public/licenses/assets"
    target = app / "resources/licenses/assets"
    for name in (
        "README.md", "Poppins-OFL.txt", "Lexend-OFL.txt", "NotoSans-OFL.txt",
        "OpenDyslexic-OFL.txt", "Ubuntu-UFL.txt", "CC-BY-4.0.txt",
        "Twemoji-SVG-MIT.txt", "Heroicons-MIT.txt", "Ionicons-MIT.txt",
        "FontAwesome-Free.txt", "Material-Apache-2.0.txt", "Pictogrammers.txt",
        "Xylophone-MIT.txt",
    ):
        if not (target / name).is_file():
            raise RuntimeError("Missing asset notice: " + name)
        if sha256(source / name) != sha256(target / name):
            raise RuntimeError("Asset notice differs from source: " + name)


def desktop():
    version = (GUI / "node_modules/electron/package.json").read_text("utf-8")
    if "/v" + json.loads(version)["version"] + "/" not in LOCK["electron"]["url"]:
        raise RuntimeError("Electron version drift between pnpm-lock.yaml and windows-tools.json")
    runtime = tool("electron")
    os.environ["ELECTRON_BUILDER_CACHE"] = str(CACHE / "electron-builder")
    os.environ["CSC_IDENTITY_AUTO_DISCOVERY"] = "false"
    for key in ("CSC_LINK", "WIN_CSC_LINK", "CSC_KEY_PASSWORD", "WIN_CSC_KEY_PASSWORD"):
        os.environ.pop(key, None)
    run(tool("node") / "node.exe", "node_modules/electron-builder/cli.js",
        "--config", "electron-builder.diagnostics.yml", "--win", "dir", "--x64",
        "--publish", "never", "-c.electronDist=" + str(runtime), cwd=GUI)
    app = STAGING / "artifacts/win-unpacked"
    for n in ("Slime Diagnostics.exe", "resources/app.asar", "resources/jre/bin/java.exe",
              "resources/jre/legal/java.base/LICENSE", "resources/jre/legal/java.base/ASSEMBLY_EXCEPTION",
              "LICENSE.electron.txt", "LICENSES.chromium.html", "resources/ThirdPartyNotices.txt",
              "resources/slimevr.jar", "resources/SlimeVR-Bindings-Provider.exe",
              "resources/openvr_api.dll", "resources/licenses/OpenVR.txt",
              "resources/licenses/FlatBuffers.txt", "resources/licenses/LICENSE-MIT",
              "resources/licenses/SolarXR/LICENSE-MIT",
              "resources/licenses/SolarXR/LICENSE-APACHE",
              "resources/licenses/ktmath/LICENSE-MIT",
              "resources/licenses/ktmath/LICENSE-APACHE",
              "resources/licenses/LICENSE-APACHE"):
        if not (app / n).is_file():
            raise RuntimeError("Missing application component: " + n)
    steamvr_driver(app / "resources")
    verify_asset_notices(app)
    verify_software_notices(app)
    for src, rel in [(GUI / "dev/diagnostics-usb.ps1", "diagnostics/diagnostics-usb.ps1"),
                     (GUI / "dev/diagnostics-uf2.ps1", "diagnostics/diagnostics-uf2.ps1"),
                     (ROOT / "server/desktop/build/libs/slimevr.jar", "slimevr.jar"),
                     (BUILD / "native/Release/SlimeVR-Bindings-Provider.exe", "SlimeVR-Bindings-Provider.exe"),
                     (BUILD / "native/openvr_api.dll", "openvr_api.dll")]:
        if sha256(src) != sha256(app / "resources" / rel):
            raise RuntimeError("Packaged file differs from build: " + rel)
    run(app / "resources/jre/bin/java.exe", "--dry-run", "-jar", app / "resources/slimevr.jar", "run")
    print("Desktop app:", app)


def installer():
    run("pwsh.exe", "-NoProfile", "-NonInteractive", "-File",
        GUI / "dev/build-diagnostics-nsis.ps1", "-Makensis", tool("nsis") / "Bin/makensis.exe")
    version = json.loads((GUI / "package.json").read_text("utf-8"))["version"]
    exe = STAGING / "nsis" / f"Slime-Diagnostics-{version}-Setup-x64.exe"
    checksum = sha256(exe)
    exe.with_suffix(".exe.sha256").write_text(checksum + "  " + exe.name + "\n", encoding="utf-8")
    print("Installer:", exe, "SHA-256:", checksum)


def portable():
    """Zip a freshly built desktop, never a user profile or an installed copy."""
    app = STAGING / "artifacts/win-unpacked"
    version = json.loads((GUI / "package.json").read_text("utf-8"))["version"]
    folder = "Slime Diagnostics/"
    output = BUILD / "portable"
    output.mkdir(exist_ok=True)
    target = output / f"Slime-Diagnostics-{version}-Portable-x64.zip"
    files = {}
    for path in sorted(app.rglob("*")):
        rel = path.relative_to(app).as_posix()
        if (path.is_symlink() or path.stat().st_file_attributes & 0x400
                or rel.split("/")[0].lower() in {"data", "logs", "uninstall.exe"}
                or path.suffix.lower() in {".log", ".jsonl", ".dmp", ".uf2", ".vrpath"}
                or (path.suffix.lower() == ".dat" and rel != "icudtl.dat"
                    and not rel.startswith("resources/jre/"))
                or path.name.lower() in {"vrconfig.yml", "portable.flag", ".window-state.json"}):
            raise RuntimeError("Unexpected file in portable build: " + rel)
        if path.is_file():
            files[folder + rel] = path
    marker = folder + "resources/portable.flag"
    guide = folder + "使用说明.txt"
    help_text = (GUI / "electron/resources/portable-readme.txt").read_text("utf-8")
    with tempfile.TemporaryDirectory(dir=output) as tmp:
        archive = Path(tmp) / target.name
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
            for name, path in files.items():
                z.write(path, name)
            z.writestr(marker, b"1\n")
            z.writestr(guide, help_text.replace("\n", "\r\n").encode("utf-8-sig"))
        with zipfile.ZipFile(archive) as z:
            if z.testzip() or set(z.namelist()) != set(files) | {marker, guide}:
                raise RuntimeError("Invalid portable archive")
        archive.replace(target)
    checksum = sha256(target)
    target.with_suffix(".zip.sha256").write_text(checksum + "  " + target.name + "\n", encoding="ascii")
    print("Portable:", target, "SHA-256:", checksum)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", nargs="?", default="portable",
                        choices=("protocol", "regenerate", "server", "native", "gui", "notices",
                                 "verify", "desktop", "portable", "installer"))
    args = parser.parse_args()
    if sys.platform != "win32" or sys.version_info < (3, 10):
        parser.error("Use Windows x64 and Python 3.10+")
    tasks = {"protocol": protocol, "server": server, "native": native, "gui": gui,
             "notices": software_notices}
    if args.target == "regenerate":
        protocol(write=True)
        return
    if args.target in tasks:
        tasks[args.target]()
        return
    if not shutil.which("pwsh.exe"):
        parser.error("Install PowerShell 7 (pwsh.exe)")
    find_cmake()
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        skip = {"electron", "nsis"} if args.target == "verify" else {"nsis"}
        list(pool.map(fetch, [k for k in LOCK if args.target == "installer" or k not in skip]))
    protocol()
    server()
    native()
    gui()
    software_notices()
    if args.target == "verify":
        return
    desktop()
    if args.target == "installer":
        installer()
    elif args.target == "portable":
        portable()


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as error:
        sys.exit(f"Build failed: {error}")
