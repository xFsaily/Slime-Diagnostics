"""Exercise the license checks entirely in temporary directories, without packaging."""
import json
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile


TOOLS = Path(__file__).resolve().parent
audit = runpy.run_path(str(TOOLS / "software_notices.py"))
build = runpy.run_path(str(TOOLS / "build_windows.py"))


class NoticeTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def test_version_license_and_inventory_drift(self):
        reviewed = {"java": {"org.example:example:1": "MIT"}, "npm": {"test@1": "ISC"},
                    "supplements": {"extra.txt": "abcdef"}, "notices_sha256": "digest"}
        audit["check_inventory"](reviewed, reviewed)
        for section, change in (
            ("java", {"org.example:example:2": "MIT"}), ("java", {}),
            ("npm", {"test@1": "REVIEW"}), ("npm", {"test@1": "MIT"}),
            ("npm", {"test@1": "ISC", "more@2": "ISC"}),
            ("supplements", {"extra.txt": "changed"}),
            ("notices_sha256", "modified"),
        ):
            with self.subTest(change=change), self.assertRaises(ValueError):
                audit["check_inventory"](reviewed, {**reviewed, section: change})

    def test_no_blank_or_absent_npm_text(self):
        metadata = {"name": "example", "version": "1", "license": "MIT"}
        (self.root / "package.json").write_text(json.dumps(metadata), encoding="utf-8")
        with self.assertRaises(ValueError):
            audit["npm_notices"](self.root)
        license_file = self.root / "LICENSE"
        license_file.write_text("   ", encoding="utf-8")
        with self.assertRaises(ValueError):
            audit["npm_notices"](self.root)
        license_file.write_text("Synthetic notice", encoding="utf-8")
        self.assertEqual(audit["npm_notices"](self.root)[0], "example@1")

    def test_duplicate_jar_notice_paths(self):
        manifest = self.root / "modules.tsv"
        rows = []
        for lib in ("first", "second"):
            jar = self.root / (lib + ".jar")
            with ZipFile(jar, "w") as archive:
                archive.writestr("META-INF/NOTICE", lib)
                archive.writestr("META-INF/extra-LICENSE.txt", "additional")
                archive.writestr("pkg/License.class", b"\x00")
            rows.append(f"org.test\t{lib}\t1\t{jar}\n")
        manifest.write_text("".join(rows), encoding="utf-8")
        read = audit["java_packages"]
        with patch.dict(read.__globals__, SERVER=manifest):
            modules = dict(read())
        self.assertEqual(len(modules), 2)
        for key, files in modules.items():
            self.assertEqual(files, {"META-INF/NOTICE": key.split(":")[1],
                                     "META-INF/extra-LICENSE.txt": "additional"})

    def test_bundled_and_external_packages(self):
        reports = self.root / "reports"
        reports.mkdir()
        gui = self.root / "gui"
        gui.mkdir()
        (gui / "package.json").write_text(
            '{"dependencies":{"outside":"1"},"devDependencies":{"unused":"1"}}',
            encoding="utf-8",
        )
        for name in ("bundled", "outside", "nested", "unused"):
            package = gui / "node_modules" / name
            package.mkdir(parents=True)
            meta = {"dependencies": {"nested": "1"}} if name == "outside" else {}
            (package / "package.json").write_text(json.dumps(meta), encoding="utf-8")
        for part in ("main", "preload", "renderer"):
            ids = [str(gui / "node_modules/bundled/index.js")] if part == "renderer" else []
            (reports / (part + ".json")).write_text(json.dumps(ids), encoding="utf-8")
        find = audit["node_packages"]
        with patch.dict(find.__globals__, ROOT=self.root, REPORTS=reports):
            self.assertEqual({p.name for p in find()}, {"outside", "nested", "bundled"})
            (reports / "renderer.json").write_text("[]", encoding="utf-8")
            with self.assertRaises(ValueError):
                find()

    def test_desktop_mapping(self):
        verify = build["verify_software_notices"]
        folder = self.root / "software-licenses"
        dest = self.root / "resources/licenses/software"
        folder.mkdir()
        dest.mkdir(parents=True)
        names = ("README.md", "NOTICES.txt", "inventory.json")
        with patch.dict(verify.__globals__, BUILD=self.root):
            for name in names:
                (folder / name).write_bytes(b"good")
                with self.assertRaises(RuntimeError):
                    verify(self.root)
                (dest / name).write_bytes(b"good")
            verify(self.root)
            for name in names:
                (dest / name).write_bytes(b"altered")
                with self.assertRaises(RuntimeError):
                    verify(self.root)
                (dest / name).write_bytes(b"good")

    def test_driver_payload_validation(self):
        assemble = build["steamvr_driver"]
        archive = self.root / "driver.zip"
        resources = self.root / "resources"
        driver = resources / build["DRIVER"]
        mit = self.root / "LICENSE-MIT"
        apache = self.root / "LICENSE-APACHE"
        mit.write_bytes(b"MIT")
        apache.write_bytes(b"Apache")
        sources = {"steamvr-driver": archive, "steamvr-license-mit": mit,
                   "steamvr-license-apache": apache}
        with patch.dict(assemble.__globals__, fetch=sources.__getitem__):
            with ZipFile(archive, "w") as payload:
                payload.writestr("slimevr/driver.vrdrivermanifest", '{"name":"slimevr"}')
                payload.writestr("slimevr/bin/win64/driver_slimevr.dll", b"simulation")
                payload.writestr("slimevr/resources/settings/default.vrsettings", b"{}")
                payload.writestr("slimevr/resources/icons/ready.png", b"icon")
            assemble(resources, stage=True)
            assemble(resources)
            for dest in (driver / "bin/win64/driver_slimevr.dll", driver / "driver.vrdrivermanifest",
                         driver / "resources/icons/ready.png",
                         resources / "licenses/SlimeVR-OpenVR-Driver/LICENSE-MIT"):
                with self.subTest(dest=dest):
                    dest.write_bytes(b"altered")
                    with self.assertRaises(ValueError):
                        assemble(resources)
                    dest.unlink()
                    with self.assertRaises(ValueError):
                        assemble(resources)
                    assemble(resources, stage=True)
            (driver / "old.dll").write_bytes(b"old")
            with self.assertRaisesRegex(ValueError, "Unexpected file"):
                assemble(resources)
            with ZipFile(archive, "a") as payload:
                payload.writestr("slimevr/../unrelated.dll", b"wrong")
            with self.assertRaisesRegex(ValueError, "archive path"):
                assemble(resources, stage=True)

    def test_verify_does_not_package(self):
        run = build["main"]
        calls = []

        def record(name):
            return lambda *args: calls.append(name)

        with patch.dict(run.__globals__, **{
            key: record(key) for key in (
                "find_cmake", "protocol", "server", "native", "gui", "software_notices",
                "desktop", "installer",
            )
        }, fetch=lambda name: calls.append("fetch:" + name)), patch("sys.argv", ["build", "verify"]):
            run()
        self.assertEqual(calls[-5:], ["protocol", "server", "native", "gui", "software_notices"])
        for bad in ("desktop", "installer", "fetch:nsis", "fetch:electron"):
            self.assertNotIn(bad, calls)


if __name__ == "__main__":
    unittest.main()
