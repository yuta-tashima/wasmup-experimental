"""Offline Zig installer fixtures. No compiler or network access is needed."""

import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import Mock, patch
import warnings
import zipfile

ROOT = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("install_zig", ROOT / "install-zig.py")
installer = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(installer)

TOP = "zig-fixture-0.17.1"
NODE = shutil.which("node")
WASM_HEADER = b"\x00asm\x01\x00\x00\x00"
WASI_COMMAND = WASM_HEADER + bytes.fromhex(
    "010c0260047f7f7f7f017f600000"  # fd_write and _start function types
    "02230116776173695f736e617073686f745f70726576696577310866645f77726974650000"
    "03020101"  # one defined function of the second type
    "070a01065f73746172740001"  # export _start
    "0a040102000b"  # empty _start body
)


class InstallerTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)

    def zip_fixture(self, entries):
        file = self.root / "fixture.zip"
        with zipfile.ZipFile(file, "w") as archive, warnings.catch_warnings():
            warnings.filterwarnings("ignore", message="Duplicate name:", category=UserWarning)
            for entry in entries:
                directory = (entry.endswith("/") if isinstance(entry, str) else
                             bool(entry.external_attr & stat.FILE_ATTRIBUTE_DIRECTORY))
                if isinstance(entry, str) and "\\" in entry:
                    info = zipfile.ZipInfo(entry)
                    info.filename = entry  # Keep the raw malformed separator on Windows.
                    entry = info
                archive.writestr(entry, b"" if directory else b"test")
        return file

    def tar_fixture(self, entries):
        file = self.root / "fixture.tar.xz"
        with tarfile.open(file, "w:xz") as archive:
            for name, kind in entries:
                member = tarfile.TarInfo(name)
                member.type = kind
                member.mode = 0o4755
                if kind == tarfile.REGTYPE:
                    member.size = 4
                    archive.addfile(member, io.BytesIO(b"test"))
                else:
                    member.linkname = f"{TOP}/zig" if kind in (tarfile.SYMTYPE, tarfile.LNKTYPE) else ""
                    archive.addfile(member)
        return file

    def asset(self, file):
        data = file.read_bytes()
        return dict(archive=file.name, directory=TOP, format="zip" if file.suffix == ".zip" else "tar.xz",
                    size=len(data), sha256=hashlib.sha256(data).hexdigest(), url="https://ziglang.org/fixture")

    def test_zip_verifies_exact_size_hash_and_exclusive_destination(self):
        directory = zipfile.ZipInfo(TOP)
        directory.external_attr = stat.FILE_ATTRIBUTE_DIRECTORY
        archive = self.zip_fixture([directory, f"{TOP}/zig.exe"])
        asset = self.asset(archive)
        out = self.root / "out"
        for size in (asset["size"] - 1, asset["size"] + 1):
            with self.assertRaisesRegex(ValueError, "size"):
                installer.extract_verified(archive, out, {**asset, "size": size})
        with self.assertRaisesRegex(ValueError, "SHA256"):
            installer.extract_verified(archive, out, {**asset, "sha256": "0" * 64})
        self.assertFalse(out.exists())
        self.assertEqual(installer.extract_verified(archive, out, asset), 2)
        self.assertEqual((out / TOP / "zig.exe").read_bytes(), b"test")
        with self.assertRaises(FileExistsError):
            installer.extract_verified(archive, out, asset)

    def test_tar_xz_preserves_execution_bits_without_special_permissions(self):
        archive = self.tar_fixture([(f"{TOP}/zig", tarfile.REGTYPE), (TOP, tarfile.DIRTYPE)])
        out = self.root / "out"
        self.assertEqual(installer.extract_verified(archive, out, self.asset(archive)), 2)
        binary = out / TOP / "zig"
        self.assertEqual(binary.read_bytes(), b"test")
        if os.name != "nt":
            self.assertEqual(stat.S_IMODE(binary.stat().st_mode), 0o755)

    def test_zip_rejects_unsafe_names_links_and_collisions_before_extraction(self):
        link = zipfile.ZipInfo(f"{TOP}/link")
        link.create_system = 3
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        reparse = zipfile.ZipInfo(f"{TOP}/reparse")
        reparse.external_attr = stat.FILE_ATTRIBUTE_REPARSE_POINT
        cases = [
            [link], [reparse], [f"/{TOP}/zig"], [f"{TOP}/../zig"], [f"{TOP}/a\\zig"],
            [f"{TOP}/COM¹.txt"], [f"{TOP}/zig:stream"], [f"{TOP}/zig."], [f"{TOP}/FOO~1"],
            [f"{TOP}/a//zig"], [TOP], [f"{TOP}/zig", f"{TOP}/zig"],
            [f"{TOP}/zig", f"{TOP}/Zig"], [f"{TOP}/Bin/zig", f"{TOP}/bin/help"],
            [f"{TOP}/é/zig", f"{TOP}/e\u0301/help"], [f"{TOP}/bin/zig", f"{TOP}/bin"],
        ]
        for entries in cases:
            with self.subTest(entries=entries):
                archive = self.zip_fixture(entries)
                out = self.root / "out"
                with self.assertRaises(ValueError):
                    installer.extract_verified(archive, out, self.asset(archive))
                self.assertFalse(out.exists())

    def test_tar_xz_rejects_links_special_entries_and_paths(self):
        for name, kind in [(f"{TOP}/zig", tarfile.SYMTYPE), (f"{TOP}/zig", tarfile.LNKTYPE),
                           (f"{TOP}/zig", tarfile.FIFOTYPE), (f"{TOP}/../zig", tarfile.REGTYPE)]:
            with self.subTest(kind=kind, name=name):
                archive = self.tar_fixture([(name, kind)])
                out = self.root / "out"
                with self.assertRaises(ValueError):
                    installer.extract_verified(archive, out, self.asset(archive))
                self.assertFalse(out.exists())

    def test_expansion_and_entry_count_are_bounded(self):
        archives = [self.zip_fixture([f"{TOP}/zig", f"{TOP}/readme"]),
                    self.tar_fixture([(f"{TOP}/zig", tarfile.REGTYPE)])]
        for archive, limit, value in [(archives[0], "MAX_CONTENT", 4), (archives[0], "MAX_ENTRIES", 1),
                                     (archives[1], "MAX_TAR", 500)]:
            with self.subTest(limit=limit), patch.object(installer, limit, value):
                out = self.root / "out"
                with self.assertRaisesRegex(ValueError, "limit"):
                    installer.extract_verified(archive, out, self.asset(archive))
                self.assertFalse(out.exists())

    def test_download_requires_https_and_exact_length(self):
        opener = Mock()
        for i, (url, final_url, data, error) in enumerate([
            ("http://ziglang.org/z", "https://ziglang.org/z", b"abcd", "HTTPS"),
            ("https://ziglang.org/z", "http://ziglang.org/z", b"abcd", "HTTPS"),
            ("https://ziglang.org/z", "https://ziglang.org/z", b"abc", "size"),
            ("https://ziglang.org/z", "https://ziglang.org/z", b"abcde", "size"),
            ("https://ziglang.org/z", "https://ziglang.org/z", b"abcd", None),
        ]):
            with self.subTest(url=url, final_url=final_url, data=data):
                response = io.BytesIO(data)
                response.url = final_url
                opener.open.return_value = response
                destination = self.root / str(i)
                with patch.object(installer.urllib.request, "build_opener", return_value=opener):
                    if error:
                        with self.assertRaisesRegex(ValueError, error):
                            installer.download(dict(url=url, size=4), destination)
                    else:
                        installer.download(dict(url=url, size=4), destination)
                        self.assertEqual(destination.read_bytes(), data)
        with self.assertRaisesRegex(ValueError, "HTTPS"):
            installer.HTTPSOnly().redirect_request(None, None, 302, "", {}, "http://ziglang.org/z")

    @unittest.skipUnless(NODE, "Node.js is needed for WebAssembly validation")
    def test_receipt_requires_pinned_version_and_valid_wasi_output(self):
        binary = "zig.exe" if os.name == "nt" else "zig"
        archive = self.zip_fixture([f"{TOP}/{binary}"])
        plan = dict(host="fixture/x64", version="0.17.1", target="wasm32-wasi", asset=self.asset(archive))
        (self.root / "hello.zig").write_text("fixture", encoding="utf-8")
        expected_runs = set()
        real_run = installer.run_checked

        for version, data, expected in [("0.17.0", WASI_COMMAND, "Unexpected Zig version"),
                                        ("0.17.1", WASM_HEADER + b"\xff", "CompileError"),
                                        ("0.17.1", WASM_HEADER + b"\x01\x01\x00", "Expected a WASI"),
                                        ("0.17.1", WASI_COMMAND, None)]:
            with self.subTest(version=version, expected=expected):
                def invoke(args, env, cwd):
                    if args[0] == NODE:
                        return real_run(args, env, cwd)
                    self.assertEqual(args[0], cwd / "tools" / TOP / binary)
                    self.assertEqual(env["PATH"], "")
                    self.assertNotIn("ZIG_LIB_DIR", env)
                    if args[1] == "version":
                        return version
                    self.assertEqual(args[1:], ["build-exe", self.root / "hello.zig", "-target", "wasm32-wasi", "-lc",
                                               "--cache-dir", str(cwd / "local-cache"), "--global-cache-dir",
                                               str(cwd / "global-cache"), f"-femit-bin={cwd / 'hello.wasm'}"])
                    self.assertTrue((cwd / "local-cache").is_dir() and (cwd / "global-cache").is_dir())
                    (cwd / "hello.wasm").write_bytes(data)

                def download(_asset, destination):
                    shutil.copyfile(archive, destination)

                with (patch.object(installer, "sandbox_parent", return_value=self.root),
                      patch.object(installer, "download", side_effect=download),
                      patch.object(installer, "run_checked", side_effect=invoke),
                      patch.dict(os.environ, {"ZIG_LIB_DIR": "inherited", "ZIG_GLOBAL_CACHE_DIR": "inherited"})):
                    if expected:
                        with self.assertRaisesRegex(ValueError, expected):
                            installer.install(plan, NODE, self.root)
                    else:
                        installer.install(plan, NODE, self.root)
                run, = set(self.root.glob("zig-setup-*")) - expected_runs
                expected_runs.add(run)
                receipt = json.loads((run / "result.json").read_text(encoding="utf-8"))
                self.assertEqual(receipt["run"], str(run))
                self.assertEqual(receipt["versionOutput"], version)
                self.assertEqual(receipt["status"], "FAIL" if expected else "PASS")
                if expected:
                    self.assertIn(expected, receipt["error"])
                    self.assertNotIn("module", receipt)
                else:
                    self.assertEqual(Path(receipt["module"]), run / "hello.wasm")

    @unittest.skipUnless(NODE, "Node.js is needed for the native plan")
    def test_installer_plan_is_read_only_and_modes_are_explicit(self):
        scripts = self.root / "scripts"
        scripts.mkdir()
        for name in ("install-zig.py", "zig-plan.mjs", "scripts/official-pins-zig.json"):
            shutil.copyfile(ROOT / name, self.root / name)
        command = [sys.executable, "-B", str(self.root / "install-zig.py")]
        result = subprocess.run([*command, "--plan"], cwd=self.root, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(result.stdout.strip(), "Plan must emit JSON")
        plan = json.loads(result.stdout)
        self.assertTrue(plan["readOnly"])
        if os.name != "nt":
            alias = self.root / "alias.mjs"
            alias.symlink_to(self.root / "zig-plan.mjs")
            aliased = subprocess.run([NODE, str(alias), "--plan"], cwd=self.root, capture_output=True, text=True)
            self.assertEqual(aliased.returncode, 0, aliased.stderr)
            self.assertEqual(json.loads(aliased.stdout), plan)
            alias.unlink()
        self.assertEqual(plan["host"], installer.native_host())
        for args in ([], ["--plan", "--install"], ["--ins"]):
            bad = subprocess.run([*command, *args], cwd=self.root, capture_output=True, text=True)
            self.assertEqual(bad.returncode, 2, bad.stderr)
            self.assertEqual(bad.stdout, "")
        self.assertEqual({p.name for p in self.root.iterdir()}, {"install-zig.py", "zig-plan.mjs", "scripts"})
        self.assertEqual({p.name for p in scripts.iterdir()}, {"official-pins-zig.json"})


if __name__ == "__main__":
    unittest.main()
