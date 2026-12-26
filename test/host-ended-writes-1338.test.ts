import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseHostRecord, type HostRecord } from '../src/core/engine-protocol.js';
import { connectSocket } from '../src/main/engine-launch.js';
import { restrictPrivateFile } from '../src/main/private-credentials.js';
import { SessionEngineClient } from '../src/main/session-engine-client.js';

/*
 * A REAL HOST AFTER ONE THAT WAS ENDED DURING A SAVE (Tynn #1338): it clears what that one left before it reads the files, and a host
 * that stops is gone once nobody can reach it, whatever goes wrong at its end: the next one takes its saves for over.
 *
 * Runs in the test VMs (spawns processes); never on the owner's desktop.
 */
const TSX = import.meta.resolve('tsx');
const windows = process.platform === 'win32';
const made: string[] = [], children: ChildProcess[] = [];
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const temp = (): string => { const d = mkdtempSync(join(tmpdir(), 'genie-host-ended-')); made.push(d); return d; };
const put = (home: string, relative: string, text: string): void => { const file = join(home, ...relative.split('/')); mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); writeFileSync(file, text, { mode: 0o600 }); };
let keyFile: string;

beforeAll(async () => {
    keyFile = join(temp(), 'secret.key');
    writeFileSync(keyFile, randomBytes(32), { mode: 0o600 });
    await restrictPrivateFile(keyFile);
}, 120_000);
afterAll(async () => {
    for (const c of children) if (c.exitCode === null && c.signalCode === null) c.kill('SIGKILL');
    await sleep(500);
    for (const d of made) await rm(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}, 60_000);

async function startHost(home: string): Promise<{ child: ChildProcess; record: HostRecord; log: () => string }> {
    let log = '';
    const child = spawn(process.execPath, ['--import', TSX, 'src/main/genie-host.ts'], {
        env: { ...process.env, GENIE_HOME: home, GENIE_HOST_BUILD: 'ended-writes-test', GENIE_HOST_IDLE_MS: '600000', GENIE_SECRET_BACKEND: 'file', GENIE_SECRET_KEY_FILE: keyFile },
        stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    children.push(child);
    child.stdout?.on('data', (d) => { log += String(d); }); child.stderr?.on('data', (d) => { log += String(d); });
    const deadline = Date.now() + 150_000;
    for (;;) {
        const record = parseHostRecord(await readFile(join(home, 'runtime', 'host.json'), 'utf8').catch(() => null));
        if (record && record.pid === child.pid) return { child, record, log: () => log };
        if (child.exitCode !== null) throw new Error(`genie-host exited ${child.exitCode} before serving:\n${log}`);
        if (Date.now() > deadline) throw new Error(`genie-host did not serve in time:\n${log}`);
        await sleep(50);
    }
}
const until = async (what: () => boolean, ms: number): Promise<boolean> => { const end = Date.now() + ms; while (!what()) { if (Date.now() > end) return false; await sleep(100); } return true; };

describe('a real host', () => {
    it('after one that was ended during a save: what that one left is gone, and the files are as they were', async () => {
        const home = temp();
        const signedOut = JSON.stringify({ version: 1, state: 'signed-out', host: 'https://tynn.ai', usedCodes: [] }), vault = JSON.stringify({ version: 1, records: {} });
        const files = { 'credentials/tynn.json': signedOut, 'agent-credentials/agents.json': vault };
        const copy = '.00000000-0000-4000-8000-00000000000a.tmp';
        for (const [name, text] of Object.entries(files)) { put(home, name, text); put(home, `${name}${copy}`, text.slice(0, 9)); }
        // The host before it, as its record names it: a process that is gone.
        put(home, 'runtime/host.json', JSON.stringify({ pid: 2 ** 22 + 1, endpoint: 'x', protocol: 1, build: 'before', startedAt: 1 }));
        const host = await startHost(home);
        const listed = (name: string) => readdirSync(join(home, name)).sort();
        const clean = await until(() => listed('credentials').length === 1 && listed('agent-credentials').length === 1, 90_000);
        expect({ clean, credentials: listed('credentials'), vault: listed('agent-credentials') }, host.log()).toEqual({ clean: true, credentials: ['tynn.json'], vault: ['agents.json'] });
        for (const [name, text] of Object.entries(files)) expect(await readFile(join(home, ...name.split('/')), 'utf8')).toBe(text);
        host.child.kill('SIGKILL');
    }, 300_000);

    // CI: WINDOWS ONLY (a file another process holds cannot be removed there)
    it.skipIf(!windows)('a stop whose last steps fail still ends the process', async () => {
        const home = temp(), host = await startHost(home);
        const recordFile = join(home, 'runtime', 'host.json');
        const holder = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$f=[IO.File]::Open('${recordFile}','Open','Read','Read');[Console]::Out.WriteLine('held');[Console]::In.ReadLine()|Out-Null;$f.Dispose()`], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
        children.push(holder);
        await new Promise<void>((done, fail) => { holder.stdout!.once('data', () => done()); holder.once('exit', () => fail(new Error('the holder ended'))); });
        const token = (await readFile(join(home, 'runtime', 'host.token'), 'utf8')).trim();
        const client = new SessionEngineClient({ env: () => ({ ...process.env }) });
        expect(await client.connect(await connectSocket(host.record.endpoint), token)).toMatchObject({ ok: true });
        void client.shutdown().catch(() => false);
        const gone = await until(() => host.child.exitCode !== null, 90_000);
        // The control: its record could not be removed, so its end did fail there.
        expect(parseHostRecord(await readFile(recordFile, 'utf8').catch(() => null))?.pid).toBe(host.record.pid);
        holder.stdin!.end('\n');
        expect(gone, host.log()).toBe(true);
    }, 300_000);
});
