"""Offline fixtures for the standalone AssemblyScript plan and installer."""

from contextlib import redirect_stdout
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import stat
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).absolute().parent
SPEC = importlib.util.spec_from_file_location("install_assemblyscript", ROOT / "install-assemblyscript.py")
installer = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(installer)

FIXTURE_HOST = "win32/x64"
PINS = [
    ("assemblyscript", "0.28.21", "sha512-dlMfJ2Z0RQ+/DkQU4tR1uYulkp+sQkJt6IjjSTwdxs+XGkSfU8jmCihEP7z0Ckg3Wad9X9cmP2uSDeB62vnrnw=="),
    ("binaryen", "131.0.0-nightly.20260721", "sha512-AAQIkhfbYXh4FBObwBrlO+5L+6Rp6OOMOjh6AdT0M+GLNLyrwKWgtW+EzmizNgx9CWDfTJPfDtKoZi62QESbtg=="),
    ("long", "5.3.2", "sha512-mNAgZ1GmyNhD7AuqnTG3/VQ26o760+ZYBPKjPvugO8+nLbYfX6TVpJPseBvopbdY+qpZ/lKUnmEc1LeZYS3QAA=="),
]
NODE = shutil.which("node.exe" if os.name == "nt" else "node")

HEADER_AND_TYPES = bytes.fromhex("0061736d01000000010c0260047f7f7f7f017f600000")
FD_WRITE = bytes.fromhex("16776173695f736e617073686f745f70726576696577310866645f77726974650000")
MEMORY_EXPORT = bytes.fromhex("066d656d6f72790200")
START_EXPORT = bytes.fromhex("065f737461727400")


def wasm_fixture(extra_import=False):
    imports = FD_WRITE + (b"\x03env\x05abort\x00\x01" if extra_import else b"")
    count = 2 if extra_import else 1
    return (
        HEADER_AND_TYPES + bytes([2, len(imports) + 1, count]) + imports
        + bytes.fromhex("030201010503010001071302") + MEMORY_EXPORT + START_EXPORT
        + bytes([count]) + bytes.fromhex("0a040102000b")
    )


class AssemblyScriptTests(unittest.TestCase):
    def setUp(self):
        self.manifests, self.packages = installer.checked_manifests(ROOT)
        self.plan = installer.plan_for(FIXTURE_HOST, self.packages)

    def fixture_directory(self):
        temporary = tempfile.TemporaryDirectory(prefix="wasmup-as-fixture-")
        self.addCleanup(temporary.cleanup)
        return Path(temporary.name).resolve()

    def test_plan_reports_exact_pins_without_subprocesses_or_writes(self):
        for host in ("win32/x64", "darwin/arm64", "linux/x64"):
            stdout = io.StringIO()
            with (patch.object(sys, "argv", ["install-assemblyscript.py", "--plan", "--host", host]),
                  patch.object(installer.subprocess, "run", side_effect=AssertionError),
                  patch.object(installer, "sandbox_parent", side_effect=AssertionError),
                  patch.object(installer, "write_new", side_effect=AssertionError),
                  redirect_stdout(stdout)):
                installer.main()
            plan = json.loads(stdout.getvalue())
            self.assertEqual(plan["host"], host)
            self.assertTrue(plan["readOnly"])
            self.assertEqual(plan["target"], "wasm32-wasi")
            self.assertEqual(plan["destination"], ".sandbox/assemblyscript-setup-<unique-id>")
            self.assertEqual(plan["lockfileVersion"], 3)
            self.assertEqual(plan["engines"], {"node": ">=20", "npm": ">=10"})
            self.assertEqual(plan["packages"], [
                dict(name=name, version=version, integrity=integrity,
                     resolved=f"https://registry.npmjs.org/{name}/-/{name}-{version}.tgz")
                for name, version, integrity in PINS
            ])
        for host in ("win32/ia32", "freebsd/x64", "linux/x64/extra"):
            with self.assertRaisesRegex(ValueError, "Unsupported AssemblyScript host"):
                installer.plan_for(host, self.packages)

    def test_lock_and_package_drift_is_rejected(self):
        for file, original, replacement in (
            ("package.json", '"0.28.21"', '"^0.28.21"'),
            ("package.json", '"private": true', '"private": true, "scripts": {"install": "fixture"}'),
            ("package-lock.json", '"lockfileVersion": 3', '"lockfileVersion": 2'),
            ("package-lock.json", '"lockfileVersion": 3', '"lockfileVersion": 3.0'),
            ("package-lock.json", '"requires": true', '"requires": false, "requires": true'),
            ("package-lock.json", "https://registry.npmjs.org/", "https://example.org/"),
            ("package-lock.json", "sha512-dlMf", "sha512-AAAA"),
            ("package-lock.json", '"^5.2.4"', '"^6.0.0"'),
            ("package-lock.json", '"node_modules/long": {',
             '"node_modules/unpinned": {}, "node_modules/long": {'),
        ):
            with self.subTest(original=original, replacement=replacement):
                manifests = dict(self.manifests)
                manifests[file] = manifests[file].replace(original.encode(), replacement.encode(), 1)
                self.assertNotEqual(manifests[file], self.manifests[file])
                with self.assertRaisesRegex(ValueError, "Unexpected AssemblyScript|Duplicate JSON key"):
                    installer.checked_pins(manifests)

    def test_install_rejects_elevation_before_manifests_or_destination(self):
        argv = ["install-assemblyscript.py", "--install", "--node", "node", "--npm-cli", "npm-cli.js"]
        with (patch.object(sys, "argv", argv),
              patch.object(installer, "require_standard_user", side_effect=ValueError("elevation")),
              patch.object(installer, "checked_manifests", side_effect=AssertionError),
              patch.object(installer, "sandbox_parent", side_effect=AssertionError)):
            with self.assertRaisesRegex(ValueError, "elevation"):
                installer.main()
        with self.assertRaisesRegex(ValueError, "absolute local path"):
            installer.trusted_file(Path("node"), "node")

    def test_sandbox_rejects_existing_file(self):
        root = self.fixture_directory()
        sandbox = root / ".sandbox"
        sandbox.write_bytes(b"untouched")
        # Exercise sandbox validation independently of the test checkout's ancestors.
        with patch.object(installer, "directory_chain"):
            with self.assertRaisesRegex(ValueError, "Redirected or invalid path"):
                installer.sandbox_parent(root)
        self.assertEqual(sandbox.read_bytes(), b"untouched")

    def test_directory_chain_checks_ancestors_before_following_reparse_points(self):
        redirected = ROOT / "fixture-redirect"
        sandbox = redirected / ".sandbox"
        real_lstat = Path.lstat

        def lstat(path):
            if path == redirected:
                return SimpleNamespace(st_mode=stat.S_IFDIR,
                                       st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT)
            self.assertNotEqual(path, sandbox)
            return real_lstat(path)

        with patch.object(Path, "lstat", lstat):
            with self.assertRaisesRegex(ValueError, "Redirected or invalid path"):
                installer.directory_chain(sandbox)

    def prepare_packages(self, project):
        modules = project / "node_modules"
        self.assertFalse(modules.exists())
        modules.mkdir()
        (modules / ".package-lock.json").write_bytes(b"{}")
        for name, version, _ in PINS:
            package = modules / name
            package.mkdir()
            (package / "package.json").write_text(json.dumps(dict(name=name, version=version)), encoding="utf-8")
        compiler = modules / "assemblyscript" / "bin" / "asc.js"
        compiler.parent.mkdir()
        compiler.write_bytes(b"// fixture")
        return compiler

    def test_installed_tree_rejects_nested_packages_and_wrong_versions(self):
        root = self.fixture_directory()
        compiler = self.prepare_packages(root)
        self.assertEqual(installer.checked_compiler(root), compiler)
        nested_modules = compiler.parent / "node_modules"
        nested_modules.mkdir()
        with self.assertRaisesRegex(ValueError, "Unexpected nested package"):
            installer.checked_compiler(root)
        nested_modules.rmdir()
        (root / "node_modules" / "long" / "package.json").write_bytes(b'{"name":"long","version":"5.3.1"}')
        with self.assertRaisesRegex(ValueError, "Installed package does not match long"):
            installer.checked_compiler(root)

    @unittest.skipUnless(NODE, "Node.js is needed for WebAssembly fixture validation")
    def test_wasm_validation_requires_exact_import_and_wasi_exports(self):
        node = Path(NODE)
        env = {key: os.environ[key] for key in ("SystemRoot", "WINDIR") if key in os.environ}
        env["PATH"] = ""
        with tempfile.NamedTemporaryFile(dir=ROOT, prefix=".wasmup-as-fixture-", suffix=".wasm",
                                         delete=False) as file:
            module = Path(file.name)
        self.addCleanup(module.unlink)
        valid = wasm_fixture()
        for data, expected in (
            (valid, None),
            (HEADER_AND_TYPES + b"\xff", "CompileError"),
            (wasm_fixture(extra_import=True), "Expected only the WASI Preview 1 fd_write"),
            (valid.replace(b"memory", b"Memory"), "Expected only the WASI Preview 1 fd_write"),
            (valid.replace(b"_start", b"_Start"), "Expected only the WASI Preview 1 fd_write"),
        ):
            module.write_bytes(data)
            if expected:
                with self.assertRaisesRegex(ValueError, expected):
                    installer.validate_wasm(node, module, env)
            else:
                installer.validate_wasm(node, module, env)

    @unittest.skipUnless(NODE, "Node.js is needed for WebAssembly fixture validation")
    def test_receipts_require_pinned_install_and_valid_compiler_output(self):
        root = self.fixture_directory()
        node, npm = Path(NODE), root / "npm-cli.js"
        source = (ROOT / "hello_as.ts").read_bytes()
        (root / "hello_as.ts").write_bytes(source)
        previous_runs = set()
        real_run = installer.run_checked
        valid = wasm_fixture()
        for scenario, expected in (
            ("cross-host", "does not match native host"),
            ("old-node", "Expected Node.js >= 20"),
            ("old-npm", "Expected npm >= 10"),
            ("npm-fail", "fixture npm failed"),
            ("extra-package", "only the three pinned packages"),
            ("wrong-asc", "Unexpected AssemblyScript compiler version"),
            ("missing-output", "hello.wasm"),
            ("malformed", "CompileError"),
            ("pass", None),
        ):
            with self.subTest(scenario=scenario):
                calls = []

                def invoke(args, env, cwd):
                    nonlocal compiler
                    calls.append(args[1])
                    run = cwd.parent
                    self.assertEqual(args[0], node)
                    self.assertEqual(env["PATH"], "")
                    self.assertNotIn("NODE_OPTIONS", env)
                    self.assertNotIn("NODE_PATH", env)
                    self.assertNotIn("npm_config_registry", env)
                    self.assertNotIn("NPM_TOKEN", env)
                    self.assertNotIn("HTTPS_PROXY", env)
                    self.assertEqual(env["HOME"], str(run / "home"))
                    self.assertEqual(env["TMPDIR"], str(run / "tmp"))
                    if args[1] == "-p":
                        return json.dumps(["darwin/x64" if scenario == "cross-host" else FIXTURE_HOST,
                                           "18.0.0" if scenario == "old-node" else "24.19.0"])
                    if args[1] == npm:
                        self.assertEqual(cwd, run / "toolchain")
                        for option in (f"--prefix={cwd}", f"--cache={run / 'cache'}",
                                       "--registry=https://registry.npmjs.org/", "--replace-registry-host=never",
                                       "--strict-ssl=true", "--update-notifier=false"):
                            self.assertIn(option, args)
                        for role in ("user", "global"):
                            config = run / "config" / f"{role}.npmrc"
                            self.assertIn(f"--{role}config={config}", args)
                            self.assertEqual(config.read_bytes(), b"")
                        self.assertEqual((cwd / ".npmrc").read_bytes(), b"")
                        self.assertEqual({name: (cwd / name).read_bytes() for name in self.manifests},
                                         self.manifests)
                        if args[-1] == "--version":
                            return "9.0.0" if scenario == "old-npm" else "11.17.0"
                        self.assertEqual(args[-7:], ["ci", "--ignore-scripts", "--no-audit", "--no-fund",
                                                    "--global=false", "--workspaces=false", "--bin-links=false"])
                        if scenario == "npm-fail":
                            raise ValueError("fixture npm failed")
                        compiler = self.prepare_packages(cwd)
                        if scenario == "extra-package":
                            (cwd / "node_modules" / "extra").mkdir()
                        return ""
                    if args[1] == "-e":
                        return real_run(args, env, cwd)
                    self.assertEqual(args[1], compiler)
                    self.assertTrue(compiler.is_absolute())
                    self.assertEqual(cwd, run / "smoke")
                    if args[2] == "--version":
                        return "Version 0.28.20" if scenario == "wrong-asc" else "Version 0.28.21"
                    sample, module, config = cwd / "hello_as.ts", cwd / "hello.wasm", cwd / "asconfig.json"
                    self.assertEqual(args[2:], [sample, "--outFile", module, "--config", config,
                                                "--runtime", "stub", "--use", "abort=", "--exportStart", "_start"])
                    self.assertEqual(sample.read_bytes(), source)
                    self.assertEqual(config.read_bytes(), b"{}\n")
                    self.assertFalse(module.exists())
                    if scenario != "missing-output":
                        module.write_bytes(HEADER_AND_TYPES + b"\xff" if scenario == "malformed" else valid)
                    return ""

                compiler = None
                with (patch.object(installer, "sandbox_parent", return_value=root),
                      patch.object(installer, "run_checked", side_effect=invoke),
                      patch.dict(os.environ, {"NODE_OPTIONS": "fixture", "NODE_PATH": "fixture",
                                              "npm_config_registry": "fixture", "NPM_TOKEN": "fixture",
                                              "HTTPS_PROXY": "fixture"}), redirect_stdout(io.StringIO())):
                    if expected:
                        with self.assertRaisesRegex((ValueError, FileNotFoundError), expected):
                            installer.install(self.plan, self.manifests, node, npm, root)
                    else:
                        installer.install(self.plan, self.manifests, node, npm, root)
                run, = set(root.glob("assemblyscript-setup-*")) - previous_runs
                previous_runs.add(run)
                receipt = json.loads((run / "result.json").read_bytes())
                self.assertEqual(receipt["packages"], self.packages)
                if expected:
                    self.assertEqual(receipt["status"], "FAIL")
                    self.assertNotIn("compiler", receipt)
                    self.assertNotIn("module", receipt)
                    if scenario in ("npm-fail", "extra-package"):
                        self.assertEqual(calls, ["-p", npm, npm])
                else:
                    self.assertEqual(receipt["status"], "PASS")
                    self.assertEqual(receipt["versionOutput"], "Version 0.28.21")
                    self.assertEqual(Path(receipt["compiler"]), compiler)
                    self.assertEqual(Path(receipt["module"]).read_bytes(), valid)


if __name__ == "__main__":
    unittest.main()
