# Windows C/C++ experimental setup

Use the [Windows instructions in README.md](README.md#windows-x64) for prerequisites,
installation, explicit tool selection, saved selection and per-session activation.
Both C and C++ Hello programs must pass. `doctor` alone is not a success check.

`install.ps1 -SelectToolchain <successful-run>` is a separate mode; it cannot be
combined with Install, Plan, Help or ArchiveDirectory. It validates a receipt and
required files before exclusive creation of the selection directory. Partial
failed setup files are retained. No compiler executes during selection.

The CLI equivalent is `node cli.mjs setup-user <successful-run>` with optional
`--user-directory <fresh-absolute-directory>`. `--selection-file <selection.json>`
uses that saved selection. A missing, moved or corrupt selection fails with exit 2
without discovery fallback. Bare `node cli.mjs` retains default tool discovery.
The activation function preserves the program status in `$LASTEXITCODE` and is
available only in PowerShell sessions where its script has been dot-sourced.

For offline regression commands and actual verification limits, see
[verification](README.md#verification-and-development). Clean consumer PCs remain
unqualified. [Pinned assets](OFFICIAL-PINS.md) and [upstream license review](LICENSE-REVIEW.md)
apply to both online installation and archive reuse.
