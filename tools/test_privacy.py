"""Rehearse a broad git add with synthetic data in a disposable, empty repository."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
PRIVATE = (
    "notes/ABRecording1.pfs", "session.pfr", "recording.bvh", "gui/.env.production",
    ".env.local", "server/.env.staging.local", "gui/.env.sentry-build-plugin",
    ".beginner-data/serial.json", "server/vrconfig.yml", "vrconfig.backup.yml",
    "gui-settings.dat", "gui-cache.dat", ".window-state.json",
    "local-copy/gui-settings.dat", "local-copy/gui-cache.dat", "local-copy/.window-state.json",
    "session/logs/app-1.txt", "test-debug/exports/schema.json", "local/tracker-devices.jsonl",
    "deep-debug/requests.txt", "deep-1.jsonl.gz", "tmp/deep-request.json", "deep-state.json",
    "Slime-Diagnostics.zip", "SlimeVR-Diagnostics-2026-12-17.zip",
    "Slime-Diagnostics-Deep-2026-12-17.zip", "slime-diagnostics-123.zip",
    "Slime-Diagnostics-2026-12-17/README.md", "SlimeVR-Diagnostics-2026-12-17/schema.json",
    "backup/Slime-Diagnostics-Deep/schema.json", "Slime-Diagnostics/schema.json",
    "summary.json", "session/trackers.csv", "trackers-2026-12-17.csv.gz",
    "serial-logs.txt", "SlimeVR-serial-123.txt", "SlimeVR-COM23-123.txt",
    "session.rf.log", "private.p12", "private.pfx", "keys/device.pem", "firmware.uf2",
)
PUBLIC = (
    ".env.example", "gui/.env", "gui/.env.sample", "gui/package.json", "pnpm-lock.yaml",
    "docs/table.csv", "tools/windows-tools.json", "gui/public/licenses/assets/README.md",
    "fixtures/example.dat", "fixtures/.window-state.example.json",
    "gui/src/components/test-debug/Example.tsx", "solarxr-protocol/schema/rpc.fbs",
)


class PrivacyTest(unittest.TestCase):
    def test_add_all(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
            env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)

            def git(*args):
                return subprocess.check_output(
                    ["git", "-c", "core.autocrlf=false", *args], cwd=root, env=env
                )

            git("init", "-q", "--template=")
            for name in (".gitignore", "gui/.gitignore", "server/.gitignore"):
                (root / name).parent.mkdir(parents=True, exist_ok=True)
                (root / name).write_bytes((ROOT / name).read_bytes())
            for name in PRIVATE + PUBLIC:
                (root / name).parent.mkdir(parents=True, exist_ok=True)
                (root / name).write_text("synthetic\n", encoding="ascii")
            git("add", "-A")
            staged = set(git("ls-files", "-z").decode().split("\0"))
            self.assertFalse(staged.intersection(PRIVATE), staged.intersection(PRIVATE))
            self.assertFalse(set(PUBLIC) - staged, set(PUBLIC) - staged)
            print(f"Privacy rehearsal: {len(PRIVATE)} excluded, {len(PUBLIC)} allowed")


if __name__ == "__main__":
    unittest.main()
