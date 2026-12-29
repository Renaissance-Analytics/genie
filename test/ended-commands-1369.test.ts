import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { execInProcess } from '../src/main/spawn-exec.js';
import { startSpawnHost, type SpawnHostClient } from '../src/main/spawn-host-client.js';

/** A RUNNING COMMAND CAN BE ENDED (Tynn #1369), here and where the spawn host runs it. Real processes, each ending with its test. */
let client: SpawnHostClient | null = null;
afterEach(async () => { await client?.stop(); client = null; });
const SLEEP = ['-e', 'setTimeout(() => {}, 60000)'];
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const gone = async (pid: number) => { for (let i = 0; i < 100 && alive(pid); i += 1) await new Promise((r) => setTimeout(r, 50)); return !alive(pid); };

describe('in this process', () => {
    it('ends with its signal, long before its limit', async () => {
        const ending = new AbortController(), began = Date.now();
        const run = execInProcess(process.execPath, SLEEP, { timeoutMs: 50_000, signal: ending.signal });
        setTimeout(() => { ending.abort(); }, 300);
        await expect(run).rejects.toMatchObject({ code: 'ABORT_ERR', message: 'it was stopped' });
        expect(Date.now() - began).toBeLessThan(20_000);
    }, 60_000);
    it('asked for after its end, it is not started', async () => {
        await expect(execInProcess('no-such-program-1369', [], { signal: AbortSignal.abort() })).rejects.toMatchObject({ code: 'ABORT_ERR' });
    });
    it('CONTROL: one that is not ended answers', async () => {
        expect((await execInProcess(process.execPath, ['-e', 'console.log(7)'], { signal: new AbortController().signal })).stdout.trim()).toBe('7');
    });
});

it('in the spawn host: the program itself is gone', async () => {
    client = startSpawnHost({ entry: fileURLToPath(new URL('../src/main/spawn-host.ts', import.meta.url)), execArgv: ['--import', 'tsx'] });
    const dir = mkdtempSync(join(tmpdir(), 'ended-')), file = join(dir, 'pid'), ending = new AbortController();
    try {
        const run = client.exec(process.execPath, ['-e', `require('fs').writeFileSync(${JSON.stringify(file)}, String(process.pid)); setTimeout(() => {}, 60000)`], { timeoutMs: 50_000, signal: ending.signal }).then(() => 'done', (error: { code?: string }) => error.code);
        let pid = 0; for (let i = 0; i < 300 && !pid; i += 1) { await new Promise((r) => setTimeout(r, 50)); try { pid = Number(readFileSync(file, 'utf8')); } catch { /* not yet */ } }
        expect([pid > 0, alive(pid)]).toEqual([true, true]);
        ending.abort();
        expect([await run, await gone(pid)]).toEqual(['ABORT_ERR', true]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
}, 90_000);
