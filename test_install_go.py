import json
from pathlib import Path
import runpy
import tempfile
import unittest

ROOT = Path(__file__).absolute().parent
GO = runpy.run_path(str(ROOT / "install-go.py"))


class StandardGoInstallerTests(unittest.TestCase):
    def test_six_native_archives_and_shared_pins(self):
        pins = GO["PINS"]
        existing = json.loads((ROOT / "scripts/official-pins-tinygo.json").read_text(encoding="utf-8"))
        self.assertEqual(pins["version"], existing["go"])
        self.assertEqual(set(pins["hosts"]), {f"{os}/{arch}" for os in ("win32", "linux", "darwin")
                                             for arch in ("x64", "arm64")})
        for host, asset in pins["hosts"].items():
            self.assertRegex(asset["sha256"], r"^[0-9a-f]{64}$")
            self.assertEqual(asset["url"], "https://go.dev/dl/" + asset["archive"])
            self.assertGreater(asset["size"], 0)
            if host in existing["hosts"]:
                previous = next(x for x in existing["hosts"][host] if x["name"] == "go")
                self.assertEqual(asset["sha256"], previous["sha256"])
        self.assertIn("windows-arm64.zip", pins["hosts"]["win32/arm64"]["archive"])

    def test_archive_rejects_relative_or_wrong_basename(self):
        asset = GO["PINS"]["hosts"]["win32/x64"]
        with self.assertRaises(ValueError):
            GO["local_archive"](asset["archive"], asset)
        with self.assertRaises(ValueError):
            GO["local_archive"](str(Path(tempfile.gettempdir()) / "unrelated.zip"), asset)

    def test_wrong_archive_size(self):
        asset = GO["PINS"]["hosts"]["win32/x64"]
        folder = Path(tempfile.mkdtemp(prefix="wasmup-go-archive-test-"))
        file = folder / asset["archive"]
        try:
            file.write_bytes(b"not a Go archive")
            with self.assertRaises(ValueError):
                GO["local_archive"](str(file), asset)
        finally:
            file.unlink()
            folder.rmdir()


if __name__ == "__main__":
    unittest.main()
