const message = @import("message.zig");

extern "c" fn puts(text: [*:0]const u8) c_int;

pub fn main() u8 {
    return if (puts(message.greeting) < 0) 1 else 0;
}
