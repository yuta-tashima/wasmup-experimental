#!/usr/bin/env python3
"""Install the pinned, unmodified Lua source files in an isolated run."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import runpy
import tarfile
import tempfile

ROOT = Path(__file__).absolute().parent
PINS = json.loads((ROOT / "scripts/official-pins-lua.json").read_text(encoding="utf-8"))
ARCHIVES = runpy.run_path(str(ROOT / "install-tinygo.py"))
NATIVE_HOST = runpy.run_path(str(ROOT / "install-go.py"))["native_host"]


def install(host):
    if host != NATIVE_HOST():
        raise ValueError("Native host mismatch")
    run = Path(tempfile.mkdtemp(prefix="lua-source-setup-", dir=ARCHIVES["sandbox"]()))
    print("Retained run: " + str(run), flush=True)
    receipt = dict(schemaVersion=1, status="FAIL", host=host, version=PINS["version"],
                   archive=PINS["archive"], sha256=PINS["sha256"], sourceRoot="src")
    try:
        if os.name == "nt":
            ARCHIVES["require_windows_curl"]()
        archive = run / PINS["archive"]
        ARCHIVES["download"](PINS, archive)
        if archive.stat().st_size != PINS["size"]:
            raise ValueError("Pinned Lua archive size mismatch")
        source = run / "src"
        source.mkdir()
        with tarfile.open(archive, "r:gz") as tf:
            for name, expected in PINS["files"].items():
                path = "lua-" + PINS["version"] + "/src/" + name
                members = [m for m in tf.getmembers() if m.name == path]
                if len(members) != 1 or not members[0].isfile() or members[0].size > 1024 * 1024:
                    raise ValueError("Unexpected Lua source member: " + name)
                with tf.extractfile(members[0]) as stream:
                    content = stream.read()
                if hashlib.sha256(content).hexdigest() != expected:
                    raise ValueError("Lua source hash mismatch: " + name)
                with (source / name).open("xb") as out:
                    out.write(content)
        receipt["status"] = "PASS"
        print("PASS: pinned Lua sources; runtime compilation not tested by installer", flush=True)
    finally:
        with (run / "result.json").open("x", encoding="utf-8") as out:
            json.dump(receipt, out, indent=2)
    return run


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--plan", action="store_true")
    modes.add_argument("--install", action="store_true")
    args = parser.parse_args()
    host = NATIVE_HOST()
    print(json.dumps(dict(host=host, version=PINS["version"], archive=PINS["archive"],
                          sha256=PINS["sha256"], sourceFiles=len(PINS["files"])), indent=2))
    if args.install:
        install(host)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        raise SystemExit("FAIL: " + str(error))
