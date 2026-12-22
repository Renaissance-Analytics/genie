import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseHostRecord } from '../src/core/engine-protocol.js';
import { readStartupProgress } from '../src/main/startup-updates-file.js';

const TSX = import.meta.resolve('tsx');

/**
 * THE HOST SERVES FIRST, THE START'S UPDATES RUN BESIDE IT (Tynn #1153; before it, Tynn #1067 ran them before serving, and a
 * launcher ends a host that has not answered in 60 s). Read from the real genie-host's own lifecycle log: the host is run as
 * its own process with a test update that takes a known time (GENIE_TEST_STARTUP_UPDATE_MS, honoured only with
 * GENIE_TEST_MACHINE=1), which stands for a Codex update. #1067's rule holds by the hold: that provider's agents may start
 * only after its installer ended, limit or no limit.
 *
 * Runs in the test VMs (spawns the host); never on the owner's desktop.
 */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const readText = async (file: string) => { try { return await readFile(file, 'utf8'); } catch { return ''; } };
let host: ChildProcess | null = null;
let home = '';
let out = '';

afterEach(async () => {
    if (host && host.exitCode === null) host.kill('SIGKILL');
    host = null;
    await sleep(300);
    if (home) await rm(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    home = '';
    out = '';
});

async function boot(env: Record<string, string>, files: Record<string, string> = {}): Promise<{ log: () => Promise<string>; served: () => Promise<boolean> }> {
    home = await mkdtemp(join(tmpdir(), 'genie-host-startup-'));
    await mkdir(join(home, 'runtime'), { recursive: true });
    await writeFile(join(home, 'runtime', 'workspaces.json'), JSON.stringify([]));
    for (const [name, text] of Object.entries(files)) await writeFile(join(home, 'runtime', name), text);
    host = spawn(process.execPath, ['--import', TSX, 'src/main/genie-host.ts'], {
        env: { ...process.env, GENIE_HOME: home, GENIE_HOST_BUILD: 'test-build', GENIE_HOST_IDLE_MS: '600000', GENIE_SPAWN_HOST_ENTRY: resolve('src/main/spawn-host.ts'), GENIE_TEST_MACHINE: '1', ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    host.stdout?.on('data', (d) => { out += String(d); });
    host.stderr?.on('data', (d) => { out += String(d); });
    return {
        log: () => readText(join(home, 'runtime', 'lifecycle.log')),
        served: async () => parseHostRecord(await readText(join(home, 'runtime', 'host.json')))?.pid === host?.pid,
    };
}

async function until(what: string, fn: () => Promise<boolean>, ms: number): Promise<void> {
    const end = Date.now() + ms;
    while (!(await fn())) {
        if (Date.now() > end) throw new Error(`timed out waiting for ${what}\n--- host output ---\n${out}`);
        await sleep(100);
    }
}

const at = (log: string, pattern: RegExp): number => log.split(/\r?\n/).findIndex((l) => pattern.test(l));

describe('genie-host serves first, and holds what is being updated', () => {
    it('ORDER, from the lifecycle log: the host serves while the update still runs; its launcher waits 60 s at most (Tynn #1153)', async () => {
        const h = await boot({ GENIE_TEST_STARTUP_UPDATE_MS: '90000' });
        const from = Date.now();
        await until('host.json', h.served, 55_000);
        // The bound of every launcher already installed, with the update's 90 s still to run.
        expect(Date.now() - from).toBeLessThan(55_000);
        await until('the update to begin', async () => /startup updates: begin/.test(await h.log()), 10_000);
        expect(await h.log()).not.toMatch(/startup updates: (done|time limit)/);
        expect(readStartupProgress(join(home, 'runtime'), Date.now())?.step).toMatch(/test update/i);
        await until('the update to end', async () => /startup updates: done/.test(await h.log()), 120_000);
        expect(readStartupProgress(join(home, 'runtime'), Date.now())).toBeNull();
        const log = await h.log();
        // Codex (whose stand-in update this is) is let go only once it ended; Claude Code, with nothing due, before it.
        expect(at(log, /provider codex: may start/)).toBeGreaterThan(at(log, /startup update: Test update/));
        expect(at(log, /provider claude: may start/)).toBeLessThan(at(log, /startup update: Test update/));
        expect(at(log, /provider claude: may start/)).toBeGreaterThanOrEqual(0);
    }, 240_000);

    it('THE LIMIT: an installer still running past it keeps its provider held; nothing else begins', async () => {
        const h = await boot({ GENIE_TEST_STARTUP_UPDATE_MS: '15000', GENIE_TEST_STARTUP_LIMIT_MS: '4000' });
        await until('host.json', h.served, 55_000);
        await until('the limit', async () => /startup updates: time limit 4s reached during "Test update"/.test(await h.log()), 60_000);
        expect(at(await h.log(), /provider codex: may start/)).toBe(-1);
        await until('codex let go', async () => /provider codex: may start/.test(await h.log()), 60_000);
        const log = await h.log();
        expect(at(log, /provider codex: may start/)).toBeGreaterThan(at(log, /startup updates: after the limit: Test update/));
    }, 240_000);

    it('NOTHING OF THE HOST RUNS A CLI THAT IS BEING REPLACED: who is signed in is read once it is let go', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'genie-host-startup-codex-'));
        const calls = join(dir, 'calls.log');
        const windows = process.platform === 'win32';
        const codex = join(dir, windows ? 'codex.cmd' : 'codex.mjs');
        if (windows) await writeFile(codex, `@echo off\r\n>>"${calls}" echo %*\r\n`);
        else await writeFile(codex, `#!/usr/bin/env node\nimport { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(calls)}, process.argv.slice(2).join(' ') + '\\n');\n`, { mode: 0o755 });
        // Windows finds a .cmd by its name on the PATH, whatever case the variable's name has.
        const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
        try {
            const h = await boot({ GENIE_TEST_STARTUP_UPDATE_MS: '15000', GENIE2_CODEX_BINARY: codex, ...(windows ? { [pathKey]: `${dir};${process.env[pathKey] ?? ''}` } : {}) });
            await until('host.json', h.served, 55_000);
            await until('the update to be over', async () => { const log = await h.log(); if (at(log, /provider codex: may start/) !== -1) return true; expect(await readText(calls)).toBe(''); return false; }, 60_000);
            // CONTROL: the same read, once it may run.
            await until('the sign-in read', async () => /app-server/.test(await readText(calls)), 30_000);
        } finally { await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
    }, 180_000);

    it('ITS START IS SAID AS IT GOES, for the launcher that waits: host-starting.json with this pid, gone once it serves', async () => {
        const h = await boot({ GENIE_TEST_HOST_READY_DELAY_MS: '8000' });
        const file = join(home, 'runtime', 'host-starting.json');
        await until('the last step before serving', async () => /spawn hosts/.test(await readText(file)), 55_000);
        expect(JSON.parse(await readText(file))).toMatchObject({ pid: host?.pid, step: 'spawn hosts' });
        expect(await h.served()).toBe(false);
        await until('host.json', h.served, 60_000);
        await until('the file gone', async () => (await readText(file)) === '', 5_000);
    }, 180_000);

    it('A HOST ENDED BEFORE IT SERVED leaves the last clean end for the build that is started next', async () => {
        const h = await boot({ GENIE_TEST_HOST_READY_DELAY_MS: '60000' }, { 'clean-exit.json': JSON.stringify({ at: Date.now(), reason: 'an update is installing', pid: 1 }), 'safe-mode.json': JSON.stringify({ uncleanEnds: [], kept: false }) });
        await until('the last step before serving', async () => /boot step=spawn hosts/.test(await h.log()), 55_000);
        host?.kill('SIGKILL');
        await sleep(500);
        expect(JSON.parse(await readText(join(home, 'runtime', 'clean-exit.json')))).toMatchObject({ reason: 'an update is installing', pid: 1 });
    }, 120_000);
});
