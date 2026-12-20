"""Windows hosted CI only: verify/extract the official pinned Go SDK.

No installer receipt is generated and the normal installer elevation guard is
unchanged. This is SDK input preparation for the explicit CLI test only.
"""
import os
from pathlib import Path
import runpy
import tempfile

ROOT = Path(__file__).absolute().parent.parent
if os.name != "nt" or os.environ.get("GITHUB_ACTIONS") != "true":
    raise SystemExit("Windows hosted CI only")
go = runpy.run_path(str(ROOT / "install-go.py"))
host = go["native_host"]()
if host.replace("/", "-") != os.environ.get("EXPECTED_HOST"):
    raise SystemExit("Native host mismatch")
asset = go["PINS"]["hosts"][host]
archives = go["ARCHIVES"]
archives["require_windows_curl"]()
run = Path(tempfile.mkdtemp(prefix="go-ci-sdk-", dir=archives["sandbox"]()))
file = run / asset["archive"]
archives["download"](asset, file)
if file.stat().st_size != asset["size"]:
    raise ValueError("Pinned archive size mismatch")
entries = archives["extract"](file, run / "tools", "go", asset["sha256"])
print(f"CI_ONLY_PINNED_GO_SDK_EXTRACTED entries={entries}", flush=True)
