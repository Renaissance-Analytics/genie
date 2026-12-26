import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startSpawnHost, type SpawnHostClient } from '../src/main/spawn-host-client.js';
import { parseProcessStat, type ProcessSeen } from '../src/main/terminal-closing.js';

/**
 * CODEX GETS TO CLOSE PROPERLY WHEN ITS TERMINAL IS CLOSED ON LINUX (Tynn #1310), with the real background process that holds the
 * terminals, a real bash and a stand-in named `codex` that quits at its second Ctrl-C and says so in a file. A second file says
 * whether the shell was held until the end. Linux: /proc. Runs in the test VMs.
 */

const electron = createRequire(import.meta.url)('electron') as unknown as string;
const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
const table = (): ProcessSeen[] => readdirSync('/proc').filter((n) => /^\d+$/.test(n)).flatMap((n) => { try { return parseProcessStat(readFileSync(`/proc/${n}/stat`, 'utf8')) ?? []; } catch { return []; } }).filter((p) => p.state !== 'Z' && p.state !== 'X');
/** What runs in this test's folder, by its environment. */
const ours = (dir: string): ProcessSeen[] => table().filter((p) => { try { return readFileSync(`/proc/${p.pid}/environ`, 'latin1').includes(`CLOSING_TEST=${dir}\0`); } catch { return false; } });
async function until(what: string, seen: () => boolean, ms: number): Promise<void> {
    for (const end = Date.now() + ms; !seen();) { if (Date.now() > end) throw new Error(`timed out: ${what}`); await sleep(20); }
}
const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const c of cleanups.splice(0).reverse()) await c(); });

function start(profile: 'terminals' | 'processes' = 'terminals'): { dir: string; client: SpawnHostClient; open(quits: number): Promise<{ id: string; closed(): boolean; wentOn(): boolean }>; held(): ProcessSeen[] } {
    const dir = mkdtempSync(join(tmpdir(), 'closing-')), bin = join(dir, 'bin');
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    cleanups.push(() => { for (const p of ours(dir)) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ } } });
    mkdirSync(bin);
    writeFileSync(join(bin, 'codex'), ['#!/bin/bash', 'n=0', 'press() { n=$((n+1)); if [ "$n" -ge "$2" ]; then echo yes > "$1.closed"; exit 0; fi; }', 'trap \'press "$1" "$2"\' INT', 'echo yes > "$1.up"', 'while :; do sleep 0.05; done', ''].join('\n'));
    chmodSync(join(bin, 'codex'), 0o755);
    const client = startSpawnHost({
        entry: resolve('src/main/spawn-host.ts'), execPath: electron, execArgv: ['--import', 'tsx'], env: { GENIE_SPAWN_PROFILE: profile },
        // Nothing in THIS process ends a helper for it: what is measured is what happens on its own.
        killPid: () => {}, log: () => {},
    });
    cleanups.push(() => client.stop(3_000));
    const pty = client.ptyPort();
    let n = 0;
    return {
        dir, client,
        held: () => ours(dir).filter((p) => p.state === 'T'),
        async open(quits) {
            const at = join(dir, `t${n += 1}`), rc = join(dir, 'rc');
            writeFileSync(rc, 'PS1=ready\n');
            let text = '';
            // One subscription per terminal, from before it is opened.
            const off = pty.onData((_id, data) => { text += data; });
            const { id } = pty.open({ cwd: dir, command: `bash --noprofile --rcfile ${rc} -i`, env: { CLOSING_TEST: dir, HOME: dir, HISTFILE: '/dev/null', PATH: `${bin}${delimiter}${process.env['PATH'] ?? ''}` } });
            await until('the prompt', () => text.includes('ready'), 30_000);
            off();
            pty.write(id, `codex ${at} ${quits}; echo yes > ${at}.next\r`);
            await until('codex to be up', () => existsSync(`${at}.up`), 15_000);
            return { id, closed: () => existsSync(`${at}.closed`), wentOn: () => existsSync(`${at}.next`) };
        },
    };
}

describe.skipIf(process.platform !== 'linux')('the real background process, a real shell', () => {
    it('CONTROL: a person who presses Ctrl-C twice: Codex closes and the terminal stays open', async () => {
        const s = start(), t = await s.open(2), pty = s.client.ptyPort();
        pty.write(t.id, '\x03'); await sleep(450); pty.write(t.id, '\x03');
        await until('the shell', t.wentOn, 5_000);
        expect(t.closed()).toBe(true);
    }, 90_000);

    it('the terminal closed: Codex closes by itself, the shell is held until it has', async () => {
        const s = start(), t = await s.open(2);
        s.client.ptyPort().kill(t.id);
        await until('all of it gone', () => ours(s.dir).length === 0, 6_000);
        await sleep(300);
        expect([t.closed(), t.wentOn()]).toEqual([true, false]);
    }, 90_000);

    it('a supervised process is no terminal of a person\'s: it ends at once, as before', async () => {
        const s = start('processes'), t = await s.open(2);
        s.client.ptyPort().kill(t.id);
        await until('all of it gone', () => ours(s.dir).length === 0, 4_000);
        expect([t.closed(), t.wentOn()]).toEqual([false, false]);
    }, 90_000);

    it('ten terminals at a quit: every Codex closes, inside the 3 s that process is given', async () => {
        const s = start(), all = [];
        for (let i = 0; i < 10; i += 1) all.push(await s.open(2));
        const from = Date.now();
        await s.client.stop(3_000);
        const took = Date.now() - from;
        console.log(`[terminal-closing] ten terminals at a quit: ${took} ms`);
        await until('all of it gone', () => ours(s.dir).length === 0, 2_000);
        expect(all.map((t) => [t.closed(), t.wentOn()])).toEqual(all.map(() => [true, false]));
        expect(took).toBeLessThan(3_000);
    }, 180_000);

    it('ten whose Codex never closes: the quit still ends inside the 3 s, by itself', async () => {
        const s = start(), all = [];
        for (let i = 0; i < 10; i += 1) all.push(await s.open(99));
        const from = Date.now();
        await s.client.stop(20_000);
        const took = Date.now() - from;
        console.log(`[terminal-closing] ten that never close: ${took} ms`);
        await until('all of it gone', () => ours(s.dir).length === 0, 2_000);
        expect(all.some((t) => t.wentOn())).toBe(false);
        expect(took).toBeLessThan(3_000);
        expect(took).toBeGreaterThan(2_000);
    }, 180_000);

    for (const signal of ['SIGKILL', 'SIGTERM'] as const) it(`that process ended by ${signal} while a shell is held: the terminal ends with it`, async () => {
        const s = start(), t = await s.open(99);
        s.client.ptyPort().kill(t.id);
        await until('the shell to be held', () => s.held().length === 1, 2_000);
        process.kill(s.client.pid!, signal);
        await until('all of it gone', () => ours(s.dir).length === 0, 4_000);
        expect(t.wentOn()).toBe(false);
    }, 90_000);
});
