import { getStdout } from 'wasi:cli/stdout@0.2.0';
export const run = {run(): void {getStdout().blockingWriteAndFlush(new Uint8Array([52,50,10]));}};
