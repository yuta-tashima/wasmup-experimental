import { greeting } from "./message";

@external("wasi_snapshot_preview1", "fd_write")
declare function fd_write(fd: i32, iovs: usize, count: i32, written: usize): i32;

const message = String.UTF8.encode(greeting());
const iov = new StaticArray<u32>(3);
const ptr = changetype<usize>(iov);
store<u32>(ptr, <u32>changetype<usize>(message));
store<u32>(ptr + 4, message.byteLength);
if (fd_write(1, ptr, 1, ptr + 8) != 0) unreachable();
