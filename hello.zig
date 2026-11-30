extern "c" fn puts(message: [*:0]const u8) c_int;

pub fn main() u8 {
    return if (puts("Hello from Zig WASMUP") < 0) 1 else 0;
}
