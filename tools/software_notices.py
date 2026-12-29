"""Generate offline Windows notices from Gradle, Rollup and installed pnpm packages.

Run after server and GUI compilation. No network, dependency execution or Git required.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import zipfile

ROOT = Path(__file__).resolve().parents[1]
REVIEW = ROOT / "tools/software-inventory.json"
DOCS = ROOT / "tools/notices"
OUT = ROOT / "build/software-licenses"
REPORTS = ROOT / "build/reports"
SERVER = ROOT / "server/desktop/build/reports/runtime-inventory.tsv"
NOTICE = re.compile(r"(?:^|[-._ ])(?:licen[cs]e|notice|copying|copyright)s?(?:[-._ ]|$)", re.I)


def text(path):
    data = path.read_text(encoding="utf-8-sig").strip()
    if not data:
        raise ValueError(f"Empty notice: {path.name}")
    return data


def package_dir(module):
    for folder in module.parents:
        parent = folder.parent
        if parent.name.startswith("@"):
            parent = parent.parent
        if parent.name == "node_modules" and (folder / "package.json").is_file():
            return folder.resolve()
    raise ValueError(f"Could not identify bundled package: {module.name}")


def node_packages():
    # Bundled renderer packages are often devDependencies. Conversely the main
    # process loads external packages at runtime, so its production tree matters.
    directories = set()
    for name in ("main", "preload", "renderer"):
        ids = json.loads(text(REPORTS / (name + ".json")))
        if not ids and name == "renderer":
            raise ValueError("Empty renderer module inventory")
        for module in ids:
            module = module.removeprefix("\0").split("?", 1)[0]
            if module.startswith("commonjs-external:"):
                module = module.split(":", 1)[1]
            directories.add(package_dir(Path(module)))
    pending = [ROOT / "gui"]
    visited = set()
    while pending:
        folder = pending.pop()
        if folder in visited:
            continue
        visited.add(folder)
        data = json.loads(text(folder / "package.json"))
        optional = data.get("optionalDependencies", {})
        for name in set(data.get("dependencies", {})) | set(optional):
            for parent in (folder, *folder.parents):
                if not parent.is_relative_to(ROOT):
                    break
                path = parent / "node_modules" / name
                if (path / "package.json").is_file():
                    directories.add(path.resolve())
                    pending.append(path.resolve())
                    break
            else:
                if name not in optional:
                    raise ValueError("Missing runtime dependency: " + name)
    return sorted(directories)


def npm_notices(folder):
    data = json.loads(text(folder / "package.json"))
    name = data["name"] + "@" + data["version"]
    license_id = data.get("license")
    if not isinstance(license_id, str) or not license_id:
        raise ValueError("No declared license: " + name)
    files = sorted(p for p in folder.iterdir() if p.is_file() and NOTICE.search(p.name))
    notices = {p.name: text(p) for p in files}
    if not any(re.match(r"^(licen[cs]e|copying)", f, re.I) for f in notices):
        if license_id == "Apache-2.0" and name in (
            "@fluent/bundle@0.18.0", "@fluent/react@0.15.2",
            "@fluent/sequence@0.8.0", "cached-iterable@0.3.0",
        ):
            notices["Apache-2.0"] = text(ROOT / "LICENSE-APACHE")
        elif name in ("@sapphire/async-queue@1.5.5", "@sapphire/snowflake@3.5.5"):
            notices["Sapphire-MIT"] = text(DOCS / "Sapphire-MIT.txt")
        elif name == "tiny-case@1.0.3" and data.get("author") == "Jason Quense":
            # Upstream only ships author and SPDX metadata. Do not invent a year.
            notices["MIT"] = "Author: Jason Quense (package.json)\n" + text(DOCS / "MIT-terms.txt")
        else:
            raise ValueError("No license text or reviewed fallback: " + name)
    if name == "css-mediaquery@0.1.2" and license_id == "BSD":
        license_id = "BSD-3-Clause"
    if name == "flatbuffers@22.10.26" and license_id == "SEE LICENSE IN LICENSE.txt":
        license_id = "Apache-2.0"
    return name, license_id, notices


def java_packages():
    rows = text(SERVER).splitlines()
    for row in rows:
        group, module, version, path = row.split("\t")
        jar = Path(path)
        if not jar.is_file() or jar.suffix != ".jar":
            raise ValueError("Missing runtime JAR: " + module)
        # Keep every component's notices before Shadow merges duplicate paths.
        with zipfile.ZipFile(jar) as archive:
            notices = {
                file.filename: archive.read(file).decode("utf-8-sig").strip()
                for file in archive.infolist()
                if not file.is_dir() and not file.filename.endswith(".class")
                and NOTICE.search(Path(file.filename).name)
            }
        yield ":".join((group, module, version)), notices


def check_inventory(reviewed, current):
    for section in ("npm", "java", "supplements"):
        expected, actual = reviewed[section], current[section]
        if not actual:
            raise ValueError("Missing dependency inventory: " + section)
        different = sorted(k for k in actual.keys() | expected.keys()
                           if expected.get(k) != actual.get(k) or actual.get(k) in ("", "REVIEW"))
        if different:
            raise ValueError(f"Review {section} license changes: " + ", ".join(different))
    if reviewed["notices_sha256"] != current["notices_sha256"]:
        raise ValueError("Third-party notice text changed. Review the dependency licenses.")


def collect(reviewed):
    current = {"npm": {}, "java": {}, "supplements": {}}
    # Deduplicate identical texts, retaining every original package and filename.
    sections = {}

    def include(label, value):
        if not value.strip() or "\0" in value:
            raise ValueError("Invalid notice: " + label)
        sections.setdefault(value, set()).add(label)

    for path in sorted(DOCS.glob("*.txt")):
        value = text(path)
        current["supplements"][path.name] = hashlib.sha256(value.encode()).hexdigest()
        include(path.name, value)
    include("Apache License 2.0", text(ROOT / "LICENSE-APACHE"))
    include("SlimeVR Server · ThirdPartyNotices.txt", text(ROOT / "server/core/resources/ThirdPartyNotices.txt"))
    for folder in node_packages():
        name, license_id, notices = npm_notices(folder)
        current["npm"][name] = license_id
        for filename, value in notices.items():
            include(f"npm {name} / {filename}", value)
    for name, notices in java_packages():
        current["java"][name] = reviewed["java"].get(name, "REVIEW")
        for filename, value in notices.items():
            include(f"JVM {name} / {filename}", value)
    entries = sorted(("\n".join(sorted(labels)), body) for body, labels in sections.items())
    body = "\n\n".join(f"==== {labels} ====\n\n{value}" for labels, value in entries)
    body += "\n"
    current["notices_sha256"] = hashlib.sha256(body.encode()).hexdigest()
    return current, body


def generate(candidate=False):
    reviewed = json.loads(text(REVIEW))
    current, notices = collect(reviewed)
    serialized = json.dumps(current, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    if candidate:
        # A candidate is never used as permission to distribute an unknown package.
        path = REPORTS / "software-candidate.json"
        path.write_bytes(serialized.encode())
        print("Review only:", path)
        return
    check_inventory(reviewed, current)
    OUT.mkdir(exist_ok=True, parents=True)
    for filename, value in (("inventory.json", serialized), ("NOTICES.txt", notices),
                            ("README.md", text(ROOT / "docs/licenses/SOFTWARE.md") + "\n")):
        (OUT / filename).write_bytes(value.encode())
    print("Software notices verified:", len(current["java"]), "JVM,",
          len(current["npm"]), "npm,", len(current["supplements"]), "supplemental texts")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--candidate", action="store_true")
    generate(parser.parse_args().candidate)
