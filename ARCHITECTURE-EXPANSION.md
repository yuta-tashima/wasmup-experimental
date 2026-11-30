# Native architecture support

Six native hosts are covered by development CI for v0.4.0. See README.md
for the tested matrix, prerequisites and the distinction between development
CI and this source snapshot. Windows ARM64 uses the three-language core
setup; native TinyGo is unavailable on that host. No emulation is qualified.

Use node setup.mjs --plan on the intended host. The read-only
architecture-plan.mjs command retains the initial upstream asset inventory,
not a current host qualification status. The separate official pin manifests
are used by the installers. Do not interchange receipts between architectures.

No upstream archives, installed tools, caches or generated WASM are distributed.
