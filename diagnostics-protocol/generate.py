"""Generate the standalone diagnostics bindings with the project's pinned flatc."""
import argparse
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = ROOT / "diagnostics-protocol/diagnostics.fbs"
TARGETS = {
    "diagnostics-protocol/java": ["--java", "--gen-object-api"],
    "gui/src/diagnostics/generated": ["--ts", "--ts-flat-files", "--gen-object-api"],
}


def snapshot(folder):
    return {f.relative_to(folder): f.read_bytes().replace(b"\r\n", b"\n")
            for f in folder.rglob("*") if f.is_file()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--flatc", default="flatc")
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    version = subprocess.check_output([args.flatc, "--version"], text=True).strip()
    if version != "flatc version 22.10.26":
        raise SystemExit("Expected flatc 22.10.26, found " + version)
    changes = {}
    with tempfile.TemporaryDirectory(prefix="diagnostics-") as tmp:
        for path, flags in TARGETS.items():
            output = Path(tmp) / path
            subprocess.run([args.flatc, *flags, "-o", output, SCHEMA], check=True)
            before, after = snapshot(ROOT / path), snapshot(output)
            stale = before.keys() - after.keys()
            if not after or stale:
                raise SystemExit(f"Review empty or obsolete generated files in {path}: {sorted(stale)}")
            delta = {ROOT / path / p: b for p, b in after.items() if before.get(p) != b}
            print(f"{path}: {len(after)} generated, {len(delta)} new or different")
            changes.update(delta)
    if changes and not args.write:
        raise SystemExit("Run python tools/build_windows.py regenerate and review the diagnostics bindings")
    for file, data in changes.items():
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(data)


if __name__ == "__main__":
    main()
