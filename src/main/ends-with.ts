import { Worker } from 'node:worker_threads';

/** On a thread of its own, so that it is heard also while this process works. */
export const ENDS_WITH_SOURCE = [
    "const { workerData } = require('node:worker_threads');",
    'setInterval(() => {',
    '    try { process.kill(workerData, 0); } catch (e) { if (e.code === "ESRCH") process.kill(process.pid, "SIGKILL"); }',
    '}, 500);',
].join('\n');

/** This process ends when the process `pid` is gone, however that ended (Tynn #1660). */
export function endsWith(pid: number): void {
    if (!Number.isSafeInteger(pid) || pid <= 0) return;
    new Worker(ENDS_WITH_SOURCE, { eval: true, workerData: pid }).unref();
}
