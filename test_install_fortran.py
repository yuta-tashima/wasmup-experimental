import hashlib
from pathlib import Path
import runpy
import tempfile
import unittest

FORTRAN = runpy.run_path(str(Path(__file__).absolute().parent / "install-fortran.py"))


class FortranInstallerTests(unittest.TestCase):
    def test_pinned_assets(self):
        assets = FORTRAN["assets"]()
        self.assertEqual(len(assets), 17)
        self.assertEqual(len(FORTRAN["PINS"]["packages"]), 15)
        self.assertEqual(FORTRAN["PINS"]["host"], "win32/x64")
        self.assertEqual(sum(a["size"] for a in assets), 162559013)
        self.assertRegex(FORTRAN["lock_digest"](), r"^[0-9a-f]{64}$")

    def test_all_native_candidate_locks(self):
        counts = {"win32/x64": 15, "linux/x64": 1, "linux/arm64": 1,
                  "darwin/x64": 13, "darwin/arm64": 13}
        totals = {"win32/x64": 162559013, "linux/x64": 210688160, "linux/arm64": 211969551,
                  "darwin/x64": 82724335, "darwin/arm64": 75965895}
        for host, count in counts.items():
            with self.subTest(host=host):
                files = FORTRAN["assets"](host)
                self.assertEqual(len(files), count + 2)
                self.assertEqual(sum(a["size"] for a in files), totals[host])
                self.assertRegex(FORTRAN["lock_digest"](host), r"^[0-9a-f]{64}$")
                compiler, assembler = FORTRAN["tool_paths"](host)
                self.assertEqual(compiler, "env/Library/bin/lfortran.exe" if host == "win32/x64" else "env/bin/lfortran")
                self.assertEqual(assembler, "tools/binaryen/binaryen-version_133/bin/wasm-as" +
                                 (".exe" if host == "win32/x64" else ""))
        with self.assertRaisesRegex(ValueError, "No native Fortran"):
            FORTRAN["assets"]("win32/arm64")

    def test_reject_relative_cache(self):
        with self.assertRaisesRegex(ValueError, "must be absolute"):
            FORTRAN["cache_dirs"](["relative"])

    def test_reject_tampered_archive(self):
        with tempfile.NamedTemporaryFile(delete=False) as stream:
            stream.write(b"abc")
            file = Path(stream.name)
        try:
            pin = dict(archive="test", size=3, sha256=hashlib.sha256(b"abc").hexdigest())
            FORTRAN["verify"](file, pin)
            file.write_bytes(b"abd")
            with self.assertRaisesRegex(ValueError, "SHA256 mismatch"):
                FORTRAN["verify"](file, pin)
            file.write_bytes(b"a")
            with self.assertRaisesRegex(ValueError, "size mismatch"):
                FORTRAN["verify"](file, pin)
        finally:
            file.unlink()


if __name__ == "__main__":
    unittest.main()
