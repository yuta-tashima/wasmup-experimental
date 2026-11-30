"""Offline fixtures retained in .sandbox; never download or execute toolchains."""
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import Mock, call, patch

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('macos_installer', ROOT / 'install-macos.py')
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)
BASE = ROOT / '.sandbox' / 'workspace'
BASE.mkdir(parents=True, exist_ok=True)


class InstallerTests(unittest.TestCase):
    def setUp(self):
        self.run = Path(tempfile.mkdtemp(prefix='macos-installer-test-', dir=BASE))

    def archive(self, entries, mode='w:gz'):
        path = self.run / ('fixture.tar.xz' if mode == 'w:xz' else 'fixture.tar.gz')
        with tarfile.open(path, mode) as archive:
            for name, kind, value in entries:
                member = tarfile.TarInfo(name)
                member.type = kind
                member.mode = 0o4755
                if kind == tarfile.REGTYPE:
                    member.size = len(value)
                    archive.addfile(member, io.BytesIO(value))
                else:
                    member.linkname = value
                    archive.addfile(member)
        return path

    def extract(self, path, digest=None):
        digest = digest or hashlib.sha256(path.read_bytes()).hexdigest()
        with path.open('rb') as source:
            return installer.extract_verified(source, digest, self.run / 'tools', 'sdk')

    def test_exact_official_pins(self):
        assets = installer.pins('macos-arm64')
        self.assertEqual([a['sha256'] for a in assets], [
            '9c59398106b417f8f14913380fdf0097a8cc0ff4af9eb3ce0065a859e88d49e9',
            '960e5216c7ebd7e9b45e6561d15821b8b801b7d54aee28c7b91921aeb30c65c8'])

    def test_intel_pins_and_cross_arch_rejection(self):
        assets = installer.pins('macos-x64')
        self.assertEqual([a['sha256'] for a in assets], [
            '87d27fa8adc68dee59bfbf2e22a6d34ef717c34d6bf1d8af2a56fc929d9ce0eb',
            'ea1818fa8cbb51524847ab2ad22197e0051594fdc96cbd0cc2afb65832e11925'])
        with patch.object(installer.sys, 'platform', 'darwin'), patch.object(installer.platform, 'machine', return_value='x86_64'), patch.object(installer, 'translated', return_value=False):
            self.assertEqual(installer.pins(), assets)
            with self.assertRaisesRegex(ValueError, 'native host pins'):
                installer.install(installer.pins('macos-arm64'))

    def test_gzip_and_xz_payloads_and_safe_modes(self):
        for mode in ['w:gz', 'w:xz']:
            with self.subTest(mode=mode):
                self.run = Path(tempfile.mkdtemp(prefix='macos-format-', dir=BASE))
                path = self.archive([('sdk/bin/clang', tarfile.REGTYPE, b'compiler')], mode)
                self.assertEqual(self.extract(path), 1)
                tool = self.run / 'tools/sdk/bin/clang'
                self.assertEqual(tool.read_bytes(), b'compiler')
                if os.name == 'posix':
                    self.assertEqual(tool.stat().st_mode & 0o7777, 0o755)
                with self.assertRaises(FileExistsError):
                    self.extract(path)
                self.assertEqual(tool.read_bytes(), b'compiler')

    def test_bad_hash_stops_before_extraction(self):
        path = self.archive([('sdk/file', tarfile.REGTYPE, b'hello')])
        with self.assertRaisesRegex(ValueError, 'SHA256 mismatch'):
            self.extract(path, '0' * 64)
        self.assertFalse((self.run / 'tools').exists())

    def test_unsafe_metadata_rejected_before_writes(self):
        cases = [
            [('../escape', tarfile.REGTYPE, b'x')],
            [('/sdk/file', tarfile.REGTYPE, b'x')],
            [('sdk/a/../../escape', tarfile.REGTYPE, b'x')],
            [('sdk/back\\slash', tarfile.REGTYPE, b'x')],
            [('wrong/file', tarfile.REGTYPE, b'x')],
            [('sdk/file', tarfile.REGTYPE, b'x'), ('sdk/file', tarfile.REGTYPE, b'y')],
            [('sdk/file', tarfile.REGTYPE, b'x'), ('sdk/file/child', tarfile.REGTYPE, b'y')],
            [('sdk/link', tarfile.SYMTYPE, '/etc/passwd')],
            [('sdk/link', tarfile.SYMTYPE, '../outside')],
            [('sdk/link', tarfile.LNKTYPE, 'sdk/missing')],
            [('sdk/a', tarfile.SYMTYPE, 'b'), ('sdk/b', tarfile.SYMTYPE, 'a')],
            [('sdk/dir', tarfile.DIRTYPE, ''), ('sdk/link', tarfile.SYMTYPE, 'dir')],
            [('sdk/link', tarfile.SYMTYPE, 'file'), ('sdk/link/child', tarfile.REGTYPE, b'x'), ('sdk/file', tarfile.REGTYPE, b'x')],
            [('sdk/Bin/clang', tarfile.REGTYPE, b'x'), ('sdk/bin/other', tarfile.REGTYPE, b'y')],
            [('sdk/file', tarfile.REGTYPE, b'x'), ('sdk/FILE', tarfile.REGTYPE, b'y')],
            [('sdk/fifo', tarfile.FIFOTYPE, '')],
            [('sdk/device', tarfile.CHRTYPE, '')],
        ]
        for entries in cases:
            with self.subTest(entries=entries):
                self.run = Path(tempfile.mkdtemp(prefix='macos-reject-', dir=BASE))
                with self.assertRaises(ValueError):
                    self.extract(self.archive(entries))
                self.assertFalse((self.run / 'tools').exists())

    def test_internal_link_metadata(self):
        path = self.archive([('sdk/bin/clang', tarfile.SYMTYPE, 'clang-22'),
                             ('sdk/bin/clang++', tarfile.SYMTYPE, 'clang'),
                             ('sdk/bin/cc', tarfile.LNKTYPE, 'sdk/bin/clang-22'),
                             ('sdk/bin/clang-22', tarfile.REGTYPE, b'compiler')])
        with tarfile.open(path) as archive:
            self.assertEqual(len(installer.inspect_archive(archive, 'sdk')), 4)
        if os.name == 'posix':
            self.extract(path)
            self.assertTrue((self.run / 'tools/sdk/bin/clang').is_symlink())
            self.assertEqual((self.run / 'tools/sdk/bin/cc').read_bytes(), b'compiler')

    def test_bounded_inputs(self):
        with self.assertRaises(ValueError):
            installer.copy_bounded(io.BytesIO(b'1234'), io.BytesIO(), 3)
        path = self.archive([('sdk/file', tarfile.REGTYPE, b'1234')])
        with patch.object(installer, 'MAX_CONTENT', 3), self.assertRaises(ValueError):
            self.extract(path)
        self.assertFalse((self.run / 'tools').exists())

    def response(self, payload=b'complete', url='https://example.com/asset'):
        source = io.BytesIO(payload)
        source.url = url
        return source

    def test_download_timeout_retry_restarts_partial_bytes(self):
        partial = self.response()
        partial.read = Mock(side_effect=[b'partial response longer than complete', TimeoutError('read timed out')])
        complete = self.response()
        opener = Mock()
        opener.open.side_effect = [partial, complete]
        target = io.BytesIO()
        with patch.object(installer.urllib.request, 'build_opener', return_value=opener), \
             patch.object(installer.time, 'sleep') as sleep:
            installer.download('https://example.com/asset', target)
        self.assertEqual(target.getvalue(), b'complete')
        self.assertEqual(opener.open.call_args_list,
                         [call('https://example.com/asset', timeout=180)] * 2)
        sleep.assert_called_once_with(2)
        self.assertTrue(partial.closed)
        self.assertTrue(complete.closed)

    def test_download_retry_exhaustion_is_bounded(self):
        for error in [TimeoutError('read timed out'), installer.urllib.error.URLError('connection failed'),
                      ConnectionResetError('reset'), installer.http.client.IncompleteRead(b'partial'),
                      installer.urllib.error.HTTPError('https://example.com', 503, 'unavailable', {}, None)]:
            with self.subTest(error=error):
                opener = Mock()
                opener.open.side_effect = error
                with patch.object(installer.urllib.request, 'build_opener', return_value=opener), \
                     patch.object(installer.time, 'sleep') as sleep, self.assertRaises(type(error)):
                    installer.download('https://example.com/asset', io.BytesIO())
                self.assertEqual(opener.open.call_count, 3)
                self.assertEqual(sleep.call_args_list, [call(2)] * 2)

    def test_download_permanent_errors_are_not_retried(self):
        for code in [403, 404]:
            with self.subTest(code=code):
                opener = Mock()
                opener.open.side_effect = installer.urllib.error.HTTPError(
                    'https://example.com', code, 'permanent', {}, None)
                with patch.object(installer.urllib.request, 'build_opener', return_value=opener), \
                     patch.object(installer.time, 'sleep') as sleep, self.assertRaises(installer.urllib.error.HTTPError):
                    installer.download('https://example.com/asset', io.BytesIO())
                self.assertEqual(opener.open.call_count, 1)
                sleep.assert_not_called()

    def test_download_https_and_size_failures_are_not_retried(self):
        for url, response_url, limit in [('http://example.com', 'https://example.com', 100),
                                         ('https://example.com', 'http://example.com', 100),
                                         ('https://example.com', 'https://example.com', 3)]:
            with self.subTest(url=url, response_url=response_url, limit=limit):
                opener = Mock()
                opener.open.return_value = self.response(url=response_url)
                with patch.object(installer.urllib.request, 'build_opener', return_value=opener), \
                     patch.object(installer, 'MAX_ARCHIVE', limit), \
                     patch.object(installer.time, 'sleep') as sleep, self.assertRaises(ValueError):
                    installer.download(url, io.BytesIO())
                self.assertLessEqual(opener.open.call_count, 1)
                sleep.assert_not_called()

    def test_cli_read_only_and_modes(self):
        def invoke(*args):
            return subprocess.run([sys.executable, '-B', str(ROOT / 'install-macos.py'), *args],
                                  capture_output=True, text=True, timeout=30)
        self.assertEqual(invoke().returncode, 0)
        plan = invoke('--plan')
        self.assertEqual(plan.returncode, 0, plan.stderr)
        self.assertTrue(json.loads(plan.stdout)['readOnly'])
        self.assertNotEqual(invoke('--plan', '--install').returncode, 0)
        self.assertNotEqual(invoke('--archive-directory', str(self.run)).returncode, 0)
        self.assertNotEqual(invoke('--install', '--archive-directory', '').returncode, 0)
        with patch.object(installer.sys, 'platform', 'linux'):
            with self.assertRaisesRegex(ValueError, 'native macOS ARM64 or x64'):
                installer.install(installer.pins())
        with patch.object(installer.platform, 'machine', return_value='ppc64'):
            with self.assertRaisesRegex(ValueError, 'native macOS ARM64 or x64'):
                installer.install(installer.pins())

    def test_install_orchestration_with_fixture_archives_and_mocked_tools(self):
        checkout = self.run / 'checkout'
        checkout.mkdir()
        (checkout / 'hello.c').write_text('fixture source', encoding='utf-8')
        (checkout / 'hello_cpp.cpp').write_text('fixture C++ source', encoding='utf-8')
        assets = installer.pins('macos-arm64')
        for asset in assets:
            self.run = Path(tempfile.mkdtemp(prefix='macos-install-archive-', dir=BASE))
            top = asset['directory']
            entries = [(top + '/bin/clang', tarfile.REGTYPE, b'fixture'),
                       (top + '/bin/clang++', tarfile.REGTYPE, b'fixture'),
                       (top + '/share/wasi-sysroot', tarfile.DIRTYPE, '')] if asset['name'] == 'wasi-sdk' else [
                           (top + '/wasmtime', tarfile.REGTYPE, b'fixture')]
            path = self.archive(entries, 'w:gz' if asset['name'] == 'wasi-sdk' else 'w:xz')
            asset['sha256'] = hashlib.sha256(path.read_bytes()).hexdigest()
            (checkout / asset['archive']).write_bytes(path.read_bytes())
        calls = []
        def mock_tool(args):
            calls.append([str(a) for a in args])
            if str(args[-1]) == '--version':
                return 'fixture-version'
            if '-o' in args:
                Path(args[-1]).write_bytes(b'fixture-wasm')
                return ''
            return installer.CPP_HELLO if str(args[-1]).endswith('hello_cpp.wasm') else installer.HELLO
        with patch.object(installer, 'ROOT', checkout), patch.object(installer, 'sandbox_parent', return_value=checkout), \
             patch.object(installer.sys, 'platform', 'darwin'), patch.object(installer.platform, 'machine', return_value='arm64'), \
             patch.object(installer, 'translated', return_value=False), patch.object(installer, 'pins', return_value=assets), patch.object(installer, 'run_checked', side_effect=mock_tool):
            run = installer.install(assets, checkout)
            receipt = (run / 'result.json').read_bytes()
            self.assertEqual(json.loads(receipt)['status'], 'PASS')
            self.assertIn('--target=wasm32-wasip1', calls[2])
            self.assertTrue(any(a.startswith('--sysroot=') for a in calls[2]))
            self.assertEqual(json.loads(receipt)['cppOutput'], [installer.CPP_HELLO])
            self.assertTrue(calls[5][0].endswith('/bin/clang++') or calls[5][0].endswith('\\bin\\clang++'))
            self.assertIn('--target=wasm32-wasip1', calls[5])
            self.assertTrue(any(a.startswith('--sysroot=') for a in calls[5]))
            def wrong_cpp(args):
                result = mock_tool(args)
                return 'wrong C++ output' if str(args[-1]).endswith('hello_cpp.wasm') else result
            previous = set(checkout.glob('macos-c-hello-*'))
            with patch.object(installer, 'run_checked', side_effect=wrong_cpp), self.assertRaisesRegex(ValueError, r'C\+\+ Hello'):
                installer.install(assets, checkout)
            failed_cpp = (set(checkout.glob('macos-c-hello-*')) - previous).pop()
            self.assertEqual(json.loads((failed_cpp / 'result.json').read_text())['status'], 'FAIL')
            opener = Mock()
            opener.open.side_effect = lambda url, **kwargs: self.response(
                (checkout / next(a['archive'] for a in assets if a['url'] == url)).read_bytes(), url)
            with patch.object(installer.urllib.request, 'build_opener', return_value=opener):
                second = installer.install(assets)
            self.assertEqual(opener.open.call_count, 2)
            self.assertEqual(json.loads((second / 'result.json').read_text())['status'], 'PASS')
            self.assertNotEqual(run, second)
            self.assertEqual((run / 'result.json').read_bytes(), receipt)
            assets[0]['sha256'] = '0' * 64
            previous = set(checkout.glob('macos-c-hello-*'))
            opener.open.reset_mock()
            with patch.object(installer.urllib.request, 'build_opener', return_value=opener), \
                 patch.object(installer.time, 'sleep') as sleep, self.assertRaisesRegex(ValueError, 'SHA256 mismatch'):
                installer.install(assets)
            self.assertEqual(opener.open.call_count, 1)
            sleep.assert_not_called()
            failed = (set(checkout.glob('macos-c-hello-*')) - previous).pop()
            self.assertEqual(json.loads((failed / 'result.json').read_text())['status'], 'FAIL')
            self.assertEqual(list((failed / 'tools').iterdir()), [])

    def test_https_redirects_reject_downgrade(self):
        with self.assertRaisesRegex(ValueError, 'HTTPS'):
            installer.HTTPSRedirects().redirect_request(None, None, 302, '', {}, 'http://example.com')


if __name__ == '__main__':
    unittest.main(verbosity=2)
