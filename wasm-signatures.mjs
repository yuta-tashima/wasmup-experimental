const valueTypes = new Map([
  [0x7f, 'i32'], [0x7e, 'i64'], [0x7d, 'f32'], [0x7c, 'f64'], [0x7b, 'v128'],
  [0x70, 'funcref'], [0x6f, 'externref'],
]);
const exportKinds = ['function', 'table', 'memory', 'global', 'tag'];
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

class Reader {
  constructor(bytes) {
    this.bytes = bytes;
    this.offset = 0;
  }

  get remaining() {
    return this.bytes.length - this.offset;
  }

  take(size) {
    if (size > this.remaining) throw new Error('Truncated WebAssembly section');
    const start = this.offset;
    this.offset += size;
    return this.bytes.subarray(start, this.offset);
  }

  byte() {
    if (!this.remaining) throw new Error('Truncated WebAssembly field');
    return this.bytes[this.offset++];
  }

  u32() {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      const byte = this.byte();
      if (i === 4 && byte > 0x0f) throw new Error('Invalid WebAssembly u32 LEB128');
      value += (byte & 0x7f) * 2 ** (7 * i);
      if (byte < 0x80) return value;
    }
  }

  name() {
    return utf8.decode(this.take(this.u32()));
  }

  vector(read) {
    const count = this.u32();
    if (count > this.remaining) throw new Error('Truncated WebAssembly vector');
    const entries = [];
    for (let i = 0; i < count; i++) entries.push(read());
    return entries;
  }
}

// The engine validates the entire module. This reader only resolves function
// signatures and rejects encodings outside the polyglot import/type contract.
export function readWasmSignatures(bytes) {
  new WebAssembly.Module(bytes);
  const binary = new Reader(bytes);
  binary.take(8); // Validated core module header.
  let types = [], imports = [], defined = [], exports = [];
  while (binary.remaining) {
    const id = binary.byte();
    const section = new Reader(binary.take(binary.u32()));
    switch (id) {
      case 1: {
        const readValueType = () => {
          const type = valueTypes.get(section.byte());
          if (!type) throw new Error('Unsupported WebAssembly value type encoding');
          return type;
        };
        types = section.vector(() => {
          if (section.byte() !== 0x60) throw new Error('Unsupported WebAssembly function type encoding');
          return { params: section.vector(readValueType), results: section.vector(readValueType) };
        });
        break;
      }
      case 2:
        imports = section.vector(() => {
          const module = section.name();
          const name = section.name();
          if (section.byte() !== 0) throw new Error('Non-function WebAssembly import: ' + module + '.' + name);
          return { module, name, type: section.u32() };
        });
        break;
      case 3:
        defined = section.vector(() => section.u32());
        break;
      case 7:
        exports = section.vector(() => {
          const name = section.name();
          const kind = exportKinds[section.byte()];
          if (!kind) throw new Error('Unsupported WebAssembly export kind');
          return { name, kind, index: section.u32() };
        });
        break;
      default:
        continue;
    }
    if (section.remaining) throw new Error('Unexpected data in WebAssembly section ' + id);
  }

  const functionTypes = imports.map(({ type }) => type).concat(defined);
  const signature = type => {
    if (!types[type]) throw new Error('Unresolved WebAssembly function type');
    return types[type];
  };
  return {
    imports: imports.map(({ module, name, type }) => ({ module, name, signature: signature(type) })),
    exports: exports.map(({ name, kind, index }) => kind === 'function'
      ? { name, kind, signature: signature(functionTypes[index]) }
      : { name, kind }),
  };
}
