import { getStdout } from 'wasi:cli/stdout@0.2.0';
import { getStderr } from 'wasi:cli/stderr@0.2.0';
import { getStdin } from 'wasi:cli/stdin@0.2.0';
import { getArguments } from 'wasi:cli/environment@0.2.0';
const bytes = (s: string): Uint8Array => new Uint8Array(Array.from(s, x=>x.charCodeAt(0)));
export const run = { run(): void {
 const argv=getArguments().slice(1);
 getStdout().blockingWriteAndFlush(bytes('args=' + JSON.stringify(argv) + '\n'));
 const input=getStdin().blockingRead(128n);
 getStdout().blockingWriteAndFlush(input);
 getStderr().blockingWriteAndFlush(bytes('stderr=ok\n'));
}};
