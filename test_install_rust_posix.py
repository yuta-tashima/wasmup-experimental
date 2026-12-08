"""Offline tests for the POSIX Rust installer; never execute downloaded tools."""
import contextlib
import hashlib
import importlib.util
import io
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("rust_setup", Path(__file__).with_name("install-rust-posix.py"))
setup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(setup)


class InstallerTests(unittest.TestCase):
    def test_plan_both_hosts_no_download(self):
        for (system, machine), (host, pin) in setup.HOSTS.items():
            with self.subTest(host=host), patch.object(sys, "argv", ["installer", "--plan"]), \
                    patch.object(setup.platform, "system", return_value=system), \
                    patch.object(setup.platform, "machine", return_value=machine), \
                    patch.object(setup, "download") as download, \
                    contextlib.redirect_stdout(io.StringIO()) as out:
                setup.main()
                self.assertIn(host, out.getvalue())
                self.assertIn(pin, out.getvalue())
                self.assertIn("PLAN ONLY", out.getvalue())
                download.assert_not_called()

    def test_root_install_rejected_before_download(self):
        with patch.object(sys, "argv", ["installer", "--install"]), \
                patch.object(setup.platform, "system", return_value="Linux"), \
                patch.object(setup.platform, "machine", return_value="x86_64"), \
                patch.object(setup.os, "geteuid", return_value=0, create=True), \
                patch.object(setup, "download") as download, \
                contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(ValueError, "not root"):
                setup.main()
            download.assert_not_called()

    def test_unsupported_host_rejected(self):
        with patch.object(sys, "argv", ["installer", "--plan"]), \
                patch.object(setup.platform, "system", return_value="Darwin"), \
                patch.object(setup.platform, "machine", return_value="ppc64"):
            with self.assertRaises(KeyError):
                setup.main()

    def test_verified_download_and_wrong_hash(self):
        data = b"synthetic fixture"
        with tempfile.TemporaryDirectory() as tmp:
            for good in (True, False):
                dest = Path(tmp) / str(good)
                with patch.object(setup.urllib.request, "build_opener") as opener:
                    opener.return_value.open.return_value = io.BytesIO(data)
                    expected = hashlib.sha256(data).hexdigest() if good else "0" * 64
                    if good:
                        setup.download("https://example.invalid/test", dest, expected)
                        self.assertEqual(dest.read_bytes(), data)
                    else:
                        with self.assertRaisesRegex(ValueError, "SHA256 mismatch"):
                            setup.download("https://example.invalid/test", dest, expected)

    def test_reject_non_https_redirect(self):
        with self.assertRaisesRegex(ValueError, "Non-HTTPS"):
            setup.HTTPSOnly().redirect_request(None, None, 302, "", {}, "http://example.invalid")

    @unittest.skipUnless(os.name == "posix", "requires POSIX directory modes and symlinks")
    def test_reject_unsafe_directories(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "ordinary"
            path.mkdir(mode=0o700)
            setup.ordinary_directory(path)
            path.chmod(0o777)
            with self.assertRaisesRegex(ValueError, "Unsafe directory"):
                setup.ordinary_directory(path)
            link = Path(tmp) / "link"
            link.symlink_to(path, target_is_directory=True)
            with self.assertRaisesRegex(ValueError, "Unsafe directory"):
                setup.ordinary_directory(link)


if __name__ == "__main__":
    unittest.main(verbosity=2)
