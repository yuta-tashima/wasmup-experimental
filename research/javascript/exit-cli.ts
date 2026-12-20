import { exit } from 'wasi:cli/exit@0.2.0'; export const run={run():void {exit({tag:'err'});}};
