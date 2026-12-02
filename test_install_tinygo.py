from contextlib import redirect_stdout
import hashlib
import importlib.util
import io
from pathlib import Path, PureWindowsPath
import stat
import subprocess
import tarfile
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, Mock, patch
import zipfile

spec=importlib.util.spec_from_file_location("installer",Path(__file__).with_name("install-tinygo.py"))
installer=importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)

class DownloadTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(redirect_stdout(io.StringIO()))
        reserved = self.enterContext(tempfile.NamedTemporaryFile())
        self.file = Path(reserved.name + ".zip")
        self.addCleanup(self.file.unlink, missing_ok=True)
        self.body = b"fixture"
        self.asset = dict(archive="tinygo.zip", url="https://example.test/tinygo.zip",
                          sha256=hashlib.sha256(self.body).hexdigest())
        self.curl = PureWindowsPath(r"C:\Windows\System32\curl.exe")
        self.host = SimpleNamespace(name="nt")
        self.enterContext(patch.object(installer, "os", self.host))
        self.enterContext(patch.object(installer, "windows_curl_path", return_value=self.curl))
        self.popen = self.enterContext(patch.object(installer.subprocess, "Popen"))
        self.opener = self.enterContext(patch.object(installer.urllib.request, "build_opener"))
        self.process = self.popen.return_value.__enter__.return_value
        self.process.stdout = io.BytesIO(self.body)
        self.process.wait.return_value = 0
        self.process.poll.return_value = 0

    def test_windows_download_uses_only_bounded_https_curl(self):
        installer.download(self.asset, self.file)
        self.assertTrue(self.curl.is_absolute())
        self.popen.assert_called_once_with([
            str(self.curl), "--disable", "--silent", "--fail", "--globoff",
            "--proto", "=https", "--proto-redir", "=https", "--location", "--max-redirs", "5",
            "--connect-timeout", "30", "--max-time", "180", "--max-filesize", str(installer.LIMIT),
            "--output", "-", "--url", self.asset["url"],
        ], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, shell=False)
        self.assertEqual(self.file.read_bytes(), self.body)
        self.process.kill.assert_not_called()
        self.opener.assert_not_called()

    def test_rejects_non_https_before_opening_file_or_transport(self):
        self.asset["url"] = "http://example.test/tinygo.zip"
        for host in ("nt", "posix"):
            self.host.name = host
            with self.subTest(host=host), self.assertRaisesRegex(ValueError, "HTTPS required"):
                installer.download(self.asset, self.file)
        self.assertFalse(self.file.exists())
        self.popen.assert_not_called()
        self.opener.assert_not_called()

    def test_size_cap_kills_and_reaps_curl(self):
        self.process.poll.return_value = None
        with patch.object(installer, "LIMIT", len(self.body) - 1):
            with self.assertRaisesRegex(ValueError, "HTTPS download failed for tinygo.zip: Size limit exceeded"):
                installer.download(self.asset, self.file)
        self.process.kill.assert_called_once_with()
        self.process.wait.assert_called_once_with()
        self.assertEqual(self.file.read_bytes(), b"")

    def test_curl_timeout_reaps_process_and_hides_arguments(self):
        self.process.poll.return_value = None
        self.process.wait.side_effect = [subprocess.TimeoutExpired(["https://example.test/?signature=secret"], 10), 1]
        with self.assertRaisesRegex(ValueError, "^HTTPS download failed for tinygo.zip: System32 curl.exe did not exit after closing stdout$"):
            installer.download(self.asset, self.file)
        self.process.kill.assert_called_once_with()
        self.assertEqual(self.process.wait.call_count, 2)
        self.opener.assert_not_called()

    def test_hash_mismatch_retains_download(self):
        self.asset["sha256"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "SHA256 mismatch: tinygo.zip"):
            installer.download(self.asset, self.file)
        self.assertEqual(self.file.read_bytes(), self.body)

    def test_curl_failure_never_falls_back_and_retains_output(self):
        self.process.wait.return_value = 60
        message = "HTTPS download failed for tinygo.zip: System32 curl.exe exit 60 (certificate verification failed)"
        with self.assertRaises(ValueError) as error:
            installer.download(self.asset, self.file)
        self.assertEqual(str(error.exception), message)
        self.popen.assert_called_once()
        self.opener.assert_not_called()
        self.assertEqual(self.file.read_bytes(), self.body)

    def test_existing_file_is_untouched(self):
        self.file.write_bytes(b"keep")
        with self.assertRaises(FileExistsError):
            installer.download(self.asset, self.file)
        self.assertEqual(self.file.read_bytes(), b"keep")
        self.popen.assert_not_called()

    def test_posix_download_still_uses_urllib_https_only(self):
        self.host.name = "posix"
        response = MagicMock()
        response.__enter__.return_value = io.BytesIO(self.body)
        self.opener.return_value.open.return_value = response
        installer.download(self.asset, self.file)
        self.opener.return_value.open.assert_called_once_with(self.asset["url"], timeout=180)
        self.opener.assert_called_once()
        handler, = self.opener.call_args.args
        self.assertIsInstance(handler, installer.HTTPSOnly)
        with self.assertRaisesRegex(ValueError, "Non-HTTPS redirect"):
            handler.redirect_request(None, None, 302, "", {}, "http://example.test/tinygo.zip")
        self.assertEqual(self.file.read_bytes(), self.body)
        self.popen.assert_not_called()

class PreflightTests(unittest.TestCase):
    def test_requires_inbox_schannel_curl(self):
        curl = PureWindowsPath(r"C:\Windows\System32\curl.exe")
        with (patch.object(installer, "windows_curl_path", return_value=curl),
              patch.object(installer.subprocess, "run", return_value=Mock(stdout=b"curl 8.23.0 Schannel\n")) as run):
            installer.require_windows_curl()
            run.assert_called_once_with([str(curl), "--disable", "--version"], stdin=subprocess.DEVNULL,
                                        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, shell=False,
                                        timeout=10, check=True)
            run.return_value.stdout = b"curl 8.23.0 OpenSSL\n"
            with self.assertRaisesRegex(ValueError, "TinyGo download prerequisite.*inbox Schannel curl.exe"):
                installer.require_windows_curl()
            run.side_effect = FileNotFoundError
            with self.assertRaisesRegex(ValueError, "TinyGo download prerequisite.*inbox Schannel curl.exe"):
                installer.require_windows_curl()

    def test_windows_plan_skips_curl_check_and_preflight_checks_without_writes(self):
        with (redirect_stdout(io.StringIO()),
              patch.object(installer, "os", SimpleNamespace(name="nt")),
              patch.object(installer.platform, "system", return_value="Windows"),
              patch.object(installer.platform, "machine", return_value="AMD64"),
              patch.object(installer.subprocess, "run", return_value=Mock(stdout='{"host":"win32/x64"}')),
              patch.object(installer, "require_windows_curl") as check,
              patch.object(installer, "sandbox") as sandbox):
            with patch.object(installer.sys, "argv", ["install-tinygo.py", "--plan"]):
                installer.main()
            check.assert_not_called()
            with patch.object(installer.sys, "argv", ["install-tinygo.py", "--preflight"]):
                installer.main()
            check.assert_called_once_with()
            sandbox.assert_not_called()

class ArchiveTests(unittest.TestCase):
    def test_safe_paths(self):
        self.assertEqual(installer.safe_name("go/bin/go","go"),"go/bin/go")
        for name in ["../go", "go/../x","go/a:b","go/CON.txt","go/a\\b","go/a.","go//x","/go/x","other/x"]:
            with self.subTest(name=name),self.assertRaises(ValueError):
                installer.safe_name(name,"go")

    def test_zip(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            archive=root/"go.zip"
            with zipfile.ZipFile(archive,"w") as z:
                z.writestr("go/bin/go.exe",b"fixture")
            digest=hashlib.sha256(archive.read_bytes()).hexdigest()
            with self.assertRaisesRegex(ValueError,"hash"):
                installer.extract(archive,root/"bad","go","0"*64)
            self.assertFalse((root/"bad").exists())
            self.assertEqual(installer.extract(archive,root/"out","go",digest),1)
            self.assertEqual((root/"out/go/bin/go.exe").read_bytes(),b"fixture")
            with self.assertRaises(FileExistsError):
                installer.extract(archive,root/"out","go",digest)

    def test_tar(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            archive=root/"go.tar.gz"
            with tarfile.open(archive,"w:gz") as t:
                member=tarfile.TarInfo("go/bin/go");member.size=3;member.mode=0o755
                t.addfile(member,io.BytesIO(b"abc"))
            digest=hashlib.sha256(archive.read_bytes()).hexdigest()
            self.assertEqual(installer.extract(archive,root/"out","go",digest),1)
            self.assertEqual((root/"out/go/bin/go").read_bytes(),b"abc")

    def test_archive_rejects_links_traversal_case_and_file_parent(self):
        cases=[["go/../x"],["go/X","go/x"],["go/x","go/x/child"]]
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            for i,names in enumerate(cases):
                archive=root/f"{i}.zip"
                with zipfile.ZipFile(archive,"w") as z:
                    for name in names:
                        z.writestr(name,b"x")
                with self.assertRaises(ValueError):
                    installer.extract(archive,root/f"out{i}","go",hashlib.sha256(archive.read_bytes()).hexdigest())
                self.assertFalse((root/f"out{i}").exists())
            archive=root/"link.tar.gz"
            with tarfile.open(archive,"w:gz") as t:
                link=tarfile.TarInfo("go/link");link.type=tarfile.SYMTYPE;link.linkname="../outside";t.addfile(link)
            with self.assertRaisesRegex(ValueError,"link"):
                installer.extract(archive,root/"outlink","go",hashlib.sha256(archive.read_bytes()).hexdigest())
            self.assertFalse((root/"outlink").exists())

if __name__=="__main__":
    unittest.main(verbosity=2)
