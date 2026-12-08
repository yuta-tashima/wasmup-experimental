# Node ESM runtime API

Use `runWasiModule` from this checkout's `runtime.mjs` to run an existing WASI Preview 1 command module with your selected Wasmtime executable.
Use native Node.js 22 or 24 and import the file directly from an ESM caller.
The native runtime checks used Node.js 24 on Windows x64 and Wasmtime 50.0.1.
To obtain the pinned Wasmtime alongside the C/C++ tools, follow [Easy Setup](EASY-SETUP.md).

```js
import { runWasiModule } from './runtime.mjs';

const result = runWasiModule({
  wasmtimePath: '/absolute/path/to/wasmtime',
  modulePath: '/path/to/guest.wasm',
  args: ['one argument with spaces', '--guest-option'],
});

if (result.error) throw result.error;
process.stdout.write(result.stdout ?? '');
process.stderr.write(result.stderr ?? '');
process.exitCode = result.status ?? 1;
```

| Option | Behavior |
| --- | --- |
| `wasmtimePath` | Required absolute executable path. Use a trusted local Wasmtime that you have already selected. |
| `modulePath` | Required path to the command module. Relative paths are interpreted from the child working directory. |
| `expectedModuleSha256` | Optional SHA-256 pin for the raw module bytes. Supply exactly 64 hexadecimal characters, in either case, from a source you trust independently of the module. |
| `args` | Optional array of guest argument strings. The API passes them after the module path, with a Wasmtime option separator before the module path. Spaces, empty strings and option-like values are literal. |
| `cwd`, `env` | Optional host process working directory and environment. Each defaults to the caller's corresponding value. A supplied `env` is the child's full host environment. |
| `stdio` | Defaults to `'pipe'`, which captures UTF-8 stdout and stderr and gives the guest EOF when `controls.stdin` is omitted. Use `'inherit'` to connect all three streams to the caller. |
| `controls` | Optional object with resource, stdio and WASI settings. See [execution controls](#optional-execution-controls). |

The synchronous call returns `{ status, signal, stdout, stderr, error }`.
`status` is Wasmtime's exit status or `null`. `signal` is a termination
signal or `null`. Each output field is a UTF-8 string by default, a
`Buffer` in buffer mode, or `null` when unavailable. `error` holds a
process, verification, or snapshot error, or `null`. A nonzero exit status
is returned as data. Invalid options can throw before launch. Capture uses
Node's default synchronous child-process buffer limit unless
`controls.maxOutputBytes` is supplied.

The API launches the selected executable directly with Wasmtime's compilation
cache disabled. Choose a trusted executable and apply any host isolation your
application requires. The CLI retains its existing tool selection, argument
rules and exit handling.

## Optional execution controls

`controls` accepts a plain object. Each setting is optional and `undefined`
means omission. Wrong types, unknown keys, unsupported enum values and
capture settings with inherited stdio throw `TypeError` before the API reads
a pinned module or launches Wasmtime. Numeric settings outside the stated
integer range throw `RangeError`.

| Control | Accepted value and effect |
| --- | --- |
| `fuel` | Integer from 1 to `Number.MAX_SAFE_INTEGER`, in Wasmtime fuel units. Passes `-W fuel=N`. Wasmtime charges for guest execution and traps when fuel runs out. Fuel usage varies by instruction and runtime. It is independent of wall time and does not budget all host work. |
| `maxMemoryBytes` | Integer from 1 to `Number.MAX_SAFE_INTEGER`, in bytes per Wasm linear memory. Passes `-W max-memory-size=N`. A standard Wasm page is 65,536 bytes. Growth beyond the limit normally returns `-1` to the guest. A module whose initial memory exceeds the limit can fail to instantiate. Native process memory, JIT allocations, tables and the combined size of multiple linear memories are outside this limit. |
| `guestTimeoutMs` | Integer from 1 to 2,147,483,647 milliseconds. Passes `-W timeout=Nms` to interrupt guest execution. Use the host timeout to include compilation in the subprocess time budget. Guest interruption during host calls depends on Wasmtime. |
| `hostTimeoutMs` | Integer from 1 to 2,147,483,647 milliseconds. Sets Node's synchronous subprocess `timeout` independently of the guest deadline. Either timer can be configured alone. |
| `maxOutputBytes` | Integer from 1 to 2,147,483,647 bytes. Sets Node's `maxBuffer` and caps the combined stdout and stderr returned by the wrapper before UTF-8 decoding. Requires piped stdio. |
| `stdin` | A string encoded as UTF-8 or a `Uint8Array` (including `Buffer`) passed as bytes. Node writes the supplied input and closes the pipe. Requires piped stdio. The caller controls input size. |
| `output` | `'utf8'` (default) or `'buffer'` for raw stdout and stderr. Requires piped stdio. |
| `wasiProfile` | `'restricted'` enables the WASI settings described below. Omission uses Wasmtime's usual defaults. |

Wasmtime receives its flags before the module separator. The selected local
executable must support the requested flags. The API forwards Wasmtime's
status and diagnostic output if it rejects a flag, with no retry that drops
settings. The flags were checked against the installed Wasmtime 50.0.1 CLI.

Fuel exhaustion and guest interruption surface as Wasmtime failures with a
nonzero `status` and Wasmtime's diagnostic on stderr. The guest can handle
a rejected memory growth and continue. A host
timeout ordinarily sets `error.code` to `ETIMEDOUT`, with any available
signal and partial output. Node requests termination of the direct child
using its default kill signal (`SIGTERM`). The synchronous call waits for the
child to exit. An unresponsive child may delay return, and there is no
process-tree termination guarantee. Module verification, snapshot creation
and cleanup are outside Node's subprocess timer.

When the output limit is exceeded, the result reports `ENOBUFS` in
`error.code` unless another process error already takes precedence. Node can
read a chunk beyond the buffer limit before terminating the child. The API
retains the available stdout prefix up to the limit, then any stderr prefix
that fits. A cut within a UTF-8 sequence can produce a replacement character.
Use buffer mode when byte counts or exact byte values matter. The cap applies
only to captured data. System-wide disk, memory and I/O quotas are outside
its scope.

This example sends a binary request to a module pinned by the caller.

```js
import { runWasiModule } from './runtime.mjs';

function runRequest(wasmtimePath, modulePath, expectedModuleSha256, payload) {
  const result = runWasiModule({
    wasmtimePath,
    modulePath,
    expectedModuleSha256,
    args: ['--request'],
    controls: {
      fuel: 10_000_000,
      maxMemoryBytes: 32 * 1024 * 1024,
      guestTimeoutMs: 250,
      hostTimeoutMs: 2_000,
      maxOutputBytes: 64 * 1024,
      stdin: payload,
      output: 'buffer',
      wasiProfile: 'restricted',
    },
  });
  if (result.error) throw result.error;
  return result;
}
```

### Restricted WASI profile

This opt-in profile chooses the Preview 2 implementation of Preview 1
(`-S preview2=y`) and sets `inherit-env=n`, `inherit-network=n`,
`allow-ip-name-lookup=n`, `tcp=n`, `udp=n`, `http=n`, `tls=n` and
`threads=n` in Wasmtime's WASI flags. Its Wasm flags disable threads,
shared memory, shared-everything threads and component-model threading.
The launcher supplies no `--dir` preopens, `--env` grants or listening
sockets. A supplied host `cwd` remains the native process working directory.

The guest still receives argv and the selected stdio, and the profile leaves
WASI clocks and randomness available. The native Wasmtime subprocess still
receives the supplied host environment and runs with the host account's
permissions. The profile configures guest capabilities exposed by Wasmtime.
OS-level isolation, runtime integrity and filesystem trust are the caller's
responsibility.

## Optional module identity verification

Pass `expectedModuleSha256` in the options object to require a match before
launch. Omit it or leave it `undefined` to run directly from `modulePath`.
Use an expected digest obtained independently of the candidate, such as one
recorded for an artifact you built and approved. Treat a digest carried in the
module or in an untrusted envelope as untrusted. A match establishes byte
identity against your pin. It gives no assurance of authenticity, correctness,
or safety.

With a pin, Node resolves the source using `path.resolve(cwd, modulePath)`
with the caller's directory as the default. A file URL supplied as `cwd` is
converted to a filesystem path for this lookup. Node normalizes the path
lexically. Use ordinary relative or fully qualified paths and avoid `..`
after symlink components and Windows drive-relative forms such as
`C:guest.wasm`.
The API reads the source into memory, hashes it, and writes that same buffer
to an exclusively created `module.wasm` inside a unique temporary directory.
Wasmtime receives the absolute snapshot path and keeps the supplied guest
argument strings, child working directory, environment, and stdio policy.
In pinned mode the original module name and location are replaced at launch.
A guest that examines `argv[0]` can see the snapshot name or path. Wasmtime
50.0.1 on Windows reports the `module.wasm` basename in the native probe.

An invalid pin throws `TypeError`. The following prelaunch failures return
`error` on the usual result with `status`, `signal`, `stdout`, and `stderr`
set to `null`. Each prevents Wasmtime from starting.

| `error.code` | Meaning |
| --- | --- |
| `ERR_WASMUP_MODULE_READ` | The source could not be resolved or read. `error.cause` carries the underlying error. |
| `ERR_WASMUP_MODULE_SHA256_MISMATCH` | The bytes differed from the expected digest. The message includes both digests. |
| `ERR_WASMUP_MODULE_SNAPSHOT` | Creating or writing the temporary snapshot failed. `error.cause` carries the underlying error. |

The API removes the snapshot and its directory when the synchronous call
finishes, including after host timeouts, launch errors and guest failures.
If removal fails, `error` reports `ERR_WASMUP_MODULE_SNAPSHOT_CLEANUP` with the directory,
alongside any available exit status and output. If another error also
occurred, both appear in an `AggregateError`. Abrupt host termination can
leave a snapshot behind.

Pinned execution requires a trusted Wasmtime, Node process and filesystem,
including a temporary root and parent paths that untrusted parties cannot
redirect and permissions that prevent untrusted changes to the snapshot.
The directory is owner-only on POSIX and inherits filesystem ACLs on
Windows. A process able to write as the same account, or a privileged host
process, can still interfere. The design uses memory and temporary disk
space proportional to the module size. Verification covers the command
module only. Executable integrity, other inputs and resource limits remain
outside this API's pin check.
