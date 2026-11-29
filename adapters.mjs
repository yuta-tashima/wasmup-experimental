import { extname, join } from 'node:path';
import { existsSync } from 'node:fs';

export const adapters = Object.freeze({
  '.c': {
    language: 'C',
    compiler: 'clang',
    args: (file, out, context = {}) => [
      '--target=wasm32-wasip1',
      ...(context.sdkRoot && existsSync(join(context.sdkRoot, 'share', 'wasi-sysroot'))
        ? ['--sysroot=' + join(context.sdkRoot, 'share', 'wasi-sysroot')] : []),
      file, '-o', out
    ]
  },
  '.cpp': {
    language: 'C++',
    compiler: 'clang++',
    args: (file, out, context = {}) => [
      '--target=wasm32-wasip1',
      ...(context.sdkRoot && existsSync(join(context.sdkRoot, 'share', 'wasi-sysroot'))
        ? ['--sysroot=' + join(context.sdkRoot, 'share', 'wasi-sysroot')] : []),
      file, '-o', out
    ]
  },
  '.rs': {
    language: 'Rust',
    compiler: 'rustc',
    args: (file, out) => ['--target', 'wasm32-wasip1', file, '-o', out]
  },
  '.go': {
    language: 'TinyGo',
    compiler: 'tinygo',
    args: (file, out) => ['build', '-target=wasi', '-o', out, file]
  }
});
export function detect(file, context = {}) {
  const adapter = adapters[extname(file).toLowerCase()];
  if (!adapter) return null;
  return { ...adapter, args: (out) => adapter.args(file, out, context) };
}
