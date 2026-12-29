"""Regenerate from the checked-in schemas in isolation, then check or update."""
import argparse
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent
TARGETS = {
    "java/src": ["--java", "--gen-object-api"],
    "cpp/include/solarxr_protocol/generated": ["--cpp", "--scoped-enums"],
    "typescript/src": ["--ts", "--gen-object-api"],
    "rust/src/generated": ["--rust", "--rust-module-root-file"],
    "kotlin/src": ["--kotlin", "--gen-jvmstatic"],
}


def snapshot(folder):
    return {p.relative_to(folder): p.read_bytes().replace(b"\r\n", b"\n")
            for p in folder.rglob("*") if p.is_file()}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--flatc", default="flatc")
    parser.add_argument("--write", action="store_true", help="Update generated sources after all five generators succeed")
    args = parser.parse_args()
    version = subprocess.check_output([args.flatc, "--version"], text=True).strip()
    if version != "flatc version 22.10.26":
        raise SystemExit("Expected flatc 22.10.26, found " + version)
    with tempfile.TemporaryDirectory(prefix="solarxr-") as tmp:
        changes = {}
        stale = []
        for name, options in TARGETS.items():
            new = Path(tmp) / name
            subprocess.run([args.flatc, *options, "--gen-all", "-o", new, "-I", "schema",
                            "schema/all.fbs"], cwd=ROOT, check=True)
            folder = ROOT / "protocol" / name
            old, generated = snapshot(folder), snapshot(new)
            if not generated:
                raise SystemExit("No output for " + name)
            stale.extend(folder / p for p in old.keys() - generated.keys())
            delta = {folder / p: data for p, data in generated.items() if old.get(p) != data}
            changes.update(delta)
            print(f"{name}: {len(generated)} generated, {len(delta)} new or different")
        if stale:
            for path in sorted(stale):
                print("Review obsolete file:", path.relative_to(ROOT))
            raise SystemExit("Remove obsolete files only after review. No changes applied.")
        if changes and not args.write:
            for path in sorted(changes)[:12]:
                print("Mismatch:", path.relative_to(ROOT))
            raise SystemExit("Regenerate the bindings and review the diff.")
        for path, data in changes.items():
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        print("Protocol generation checked.")


if __name__ == "__main__":
    main()
