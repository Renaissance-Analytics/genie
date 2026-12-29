import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { CliReadings, READING_END_MS, READING_WAIT_MS } from '../src/core/cli-readings.js';
import type { Headroom } from '../src/core/headroom.js';
import type { ProviderHealth } from '../src/core/provider-health.js';
import { ProviderHold } from '../src/core/provider-hold.js';
import { UsageProbes } from '../src/core/usage-probe.js';
import { readClaudeUsage } from '../src/main/claude-usage-read.js';
import { ProviderHealthBook } from '../src/main/provider-health.js';

/**
 * A CLI UPDATE AND GENIE'S OWN READINGS OF THAT CLI (Tynn #1163, issue #849). The update stops the agents on the CLI, but
 * Genie runs the same program itself: an account's usage (a whole turn), who is signed in, which models. One still running
 * failed the update as "in use" (cli-drain at 4275e5c2, Windows). The hold only kept a reading from BEGINNING while the start's
 * updates ran. Now every update holds new readings, waits for those running, ends one that takes too long, and lets them go
 * after, also when it failed; one it ended is read again and is never a failure.
 */
afterEach(() => { vi.useRealTimers(); });
const settle = () => vi.advanceTimersByTimeAsync(0);
const WORDS = 'Genie is updating Claude Code; this agent starts by itself when that is done.';

function rig() {
    const released: string[] = [];
    const logs: string[] = [];
    const hold = new ProviderHold((p) => { released.push(p); });
    return { hold, released, logs, readings: new CliReadings(hold, (line) => { logs.push(line); }) };
}
/** A reading that ends when told, or, when it can be ended, as its signal says; `gone` is when its process has left. */
function reading() {
    const runs: Array<{ answer: (v: string) => void; fail: (e: Error) => void; left: () => void; signal: AbortSignal }> = [];
    const read = (r: { signal: AbortSignal; gone: (p: Promise<unknown>) => void }) => new Promise<string>((answer, fail) => {
        let left!: () => void;
        r.gone(new Promise<void>((done) => { left = done; }));
        r.signal.addEventListener('abort', () => fail(new Error('stopped')));
        runs.push({ answer, fail, left, signal: r.signal });
    });
    return { runs, read };
}

describe('an update waits for the readings of its CLI', () => {
    it('with none running it begins at once, and holds new ones and new agents until it has ended', async () => {
        const r = rig();
        let end!: (v: string) => void;
        const update = r.readings.updating('claude', WORDS, () => new Promise<string>((ok) => { end = ok; }));
        await vi.waitFor(() => expect(end).toBeTypeOf('function'));
        expect(r.hold.words('claude')).toBe(WORDS);
        const read = vi.fn(async () => 'read');
        const waiting = r.readings.run('claude', read);
        const other = r.readings.run('codex', async () => 'other');
        expect(await other).toBe('other');
        expect(read).not.toHaveBeenCalled();
        end('updated');
        expect(await update).toBe('updated');
        expect(await waiting).toBe('read');
        expect(r.released).toEqual(['claude']);
        expect(r.logs).toEqual([]);
    });

    it('one that ends in time is let finish; the update begins only when its PROCESS has left', async () => {
        vi.useFakeTimers();
        const r = rig(), one = reading();
        const read = r.readings.run('claude', one.read);
        await settle();
        const work = vi.fn(async () => 'updated');
        const said: string[] = [];
        const update = r.readings.updating('claude', WORDS, work, (n) => { said.push(String(n)); });
        await vi.advanceTimersByTimeAsync(READING_WAIT_MS - 1);
        one.runs[0]!.answer('30%');
        await settle();
        expect(await read).toBe('30%');
        expect(work).not.toHaveBeenCalled();
        one.runs[0]!.left();
        await settle();
        expect(await update).toBe('updated');
        expect(one.runs).toHaveLength(1);
        expect(said).toEqual(['1']);
        expect(r.logs).toEqual(['cli readings provider=claude: 1 running, waiting for it', 'cli readings provider=claude: ended']);
    });

    it('one that takes too long is ended, and read again by itself after: the caller sees one reading that succeeded', async () => {
        vi.useFakeTimers();
        const r = rig(), one = reading();
        const read = r.readings.run('claude', one.read);
        await settle();
        const update = r.readings.updating('claude', WORDS, async () => 'updated');
        await vi.advanceTimersByTimeAsync(READING_WAIT_MS - 1);
        expect(one.runs[0]!.signal.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(one.runs[0]!.signal.aborted).toBe(true);
        expect(one.runs).toHaveLength(1);
        one.runs[0]!.left();
        await settle();
        expect(await update).toBe('updated');
        await settle();
        expect(one.runs).toHaveLength(2);
        one.runs[1]!.answer('31%');
        expect(await read).toBe('31%');
    });

    it('one that will not end keeps the update no longer than its bound, and the log says so', async () => {
        vi.useFakeTimers();
        const r = rig();
        void r.readings.run('claude', () => new Promise(() => {}));
        await settle();
        const work = vi.fn(async () => 'updated');
        const update = r.readings.updating('claude', WORDS, work);
        await vi.advanceTimersByTimeAsync(READING_WAIT_MS + READING_END_MS - 1);
        expect(work).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(await update).toBe('updated');
        expect(r.logs.at(-1)).toBe('cli readings provider=claude: 1 did not end; the update goes on');
    });

    it('an update that fails lets the readings and the agents go on too', async () => {
        const r = rig();
        await expect(r.readings.updating('claude', WORDS, async () => { throw new Error('no'); })).rejects.toThrow('no');
        expect(r.hold.words('claude')).toBeNull();
        expect(await r.readings.run('claude', async () => 'read')).toBe('read');
    });

    it('CONTROL: a reading that fails by itself still fails, and is not read again', async () => {
        const r = rig();
        const read = vi.fn(async () => { throw new Error('signed out'); });
        await expect(r.readings.run('claude', read)).rejects.toThrow('signed out');
        expect(read).toHaveBeenCalledTimes(1);
    });

    it('the start’s own hold is not its to let go, and a hold set again before a waiting reading began is waited for too', async () => {
        const r = rig();
        r.hold.hold('claude', 'checking');
        const read = vi.fn(async () => 'read');
        const waiting = r.readings.run('claude', read);
        await r.readings.updating('claude', WORDS, async () => 'updated');
        expect(r.hold.words('claude')).toBe('checking');
        r.hold.release('claude');
        r.hold.hold('claude', 'again');
        await new Promise((done) => setTimeout(done, 5));
        expect(read).not.toHaveBeenCalled();
        r.hold.release('claude');
        expect(await waiting).toBe('read');
    });
});

const T0 = Date.UTC(2026, 11, 22, 9);
const account: AccountRecord = { id: 'a', provider: 'claude', label: 'a', labelEdited: false, home: '', legacy: false, createdAt: '2026-11-01T00:00:00Z', identity: { name: null, email: 'a@example.test', plan: 'max' } };
const room = { plan: 'max', window: '7d', leftPct: 50, resetsAtMs: T0, over: false, windows: [] } as Headroom;

describe('a usage reading an update ended', () => {
    it('is "reading" throughout, never failed, and asks again whose home it is before it reads again (#1070)', async () => {
        vi.useFakeTimers();
        const r = rig();
        let signedInToIt = true;
        const states: Array<string | null> = [];
        const reads: AbortSignal[] = [];
        const offered: Headroom[] = [];
        const probes: UsageProbes = new UsageProbes({
            turn: (a, read) => r.readings.run(a.provider, read),
            canRead: () => (signedInToIt ? null : { code: 'home-other-account', detail: 'another account' }),
            read: (_a, r2) => new Promise<Headroom>((_ok, fail) => { reads.push(r2!.signal); r2!.signal.addEventListener('abort', () => fail(new Error('ended'))); }),
            lastReadingAt: () => null, offer: (_a, x) => { offered.push(x); }, now: () => T0,
            changed: () => { states.push(probes.state('a')?.state ?? null); },
        });
        const asked = probes.request(account);
        await settle();
        let end!: (v: string) => void;
        const update = r.readings.updating('claude', WORDS, () => new Promise<string>((ok) => { end = ok; }));
        await vi.advanceTimersByTimeAsync(READING_WAIT_MS);
        expect(reads[0]!.aborted).toBe(true);
        // The update runs now: the reading it ended is still "reading", and is not read again yet.
        expect(end).toBeTypeOf('function');
        expect(probes.state('a')).toEqual({ state: 'reading' });
        expect(states).toEqual(['reading']);
        signedInToIt = false;
        end('updated');
        expect(await update).toBe('updated');
        expect(await asked).toBe('failed');
        expect(states).toEqual(['reading', 'failed']);
        expect(reads).toHaveLength(1);
        expect(probes.state('a')).toMatchObject({ code: 'home-other-account' });
        expect(offered).toEqual([]);
    });
});

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) { try { rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch { /* the runner cleans up */ } } });
const folder = (): string => { const d = mkdtempSync(join(tmpdir(), 'genie-1163-')); dirs.push(d); return d; };
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

describe('the real usage reading', () => {
    it('ends when told, by force where it does not end by itself (Tynn #1378), and says when its process has left', async () => {
        const dir = folder();
        writeFileSync(join(dir, 'hang.cjs'), "require('fs').writeFileSync(require('path').join(__dirname, 'pid'), String(process.pid)); setInterval(() => {}, 1000);");
        const stop = new AbortController();
        const gone: Promise<unknown>[] = [];
        const read = readClaudeUsage({ configDir: folder(), cwd: folder(), binary: process.execPath, binaryArgs: [join(dir, 'hang.cjs')], timeoutMs: 60_000, endMs: 1_000, signal: stop.signal, gone: (p) => { gone.push(p); } });
        const ended = expect(read).rejects.toMatchObject({ code: 'ended' });
        await vi.waitFor(() => expect(existsSync(join(dir, 'pid'))).toBe(true), 20_000);
        const pid = Number(readFileSync(join(dir, 'pid'), 'utf8'));
        expect(alive(pid)).toBe(true);
        stop.abort();
        await ended;
        expect(gone).toHaveLength(1);
        await gone[0];
        expect(alive(pid)).toBe(false);
    }, 40_000);
});

describe('the update’s own checks of the CLI', () => {
    it('do not wait behind the hold it set, nor on a check that does', async () => {
        const health = { provider: 'claude', installed: true, version: '2.1.1' } as ProviderHealth;
        const book = new ProviderHealthBook((_provider, own) => (own ? Promise.resolve(health) : new Promise(() => {})));
        void book.refresh('claude');
        expect(await book.measureNow('claude')).toBe(health);
        expect(book.latest('claude')).toBe(health);
    });
});

describe('genie-host', () => {
    const host = readFileSync(join(__dirname, '../src/main/genie-host.ts'), 'utf8');
    const code = host.replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, '');

    it('runs every reading of a provider’s CLI through cliReadings: usage, who is signed in, identity, models, health', () => {
        expect(code).toMatch(/turn: \(account, read, givesWay\) => cliReadings\.run\(account\.provider, read, readingFolder\(account\), givesWay, givesWay \? Infinity : READING_END_MS\)/);
        // Each of these runs the CLI. The one bare describe is what asks who is signed in: in its turn, or inside the usage reading's own.
        expect(code).toContain("turn: (dir, ask, waitMs) => cliReadings.run('claude', ask, dir, false, waitMs),");
        const bare = (what: RegExp) => code.split('\n').filter((l) => what.test(l) && !l.includes('cliReadings.run(') && !/^import |^\s*import /.test(l));
        expect(bare(/realDescribeClaude\(/)).toHaveLength(1);
        expect(bare(/realListModels\(/)).toEqual([]);
        expect(bare(/accountIdentity\.refreshProvider\(/)).toEqual([]);
        expect(code).toMatch(/own \? await measure\(\) : await cliReadings\.run\(provider, measure, /);
    });

    it('does every update and repair of a CLI, the start’s and the person’s, inside cliReadings.updating', () => {
        expect(code).toMatch(/toolchain: withCliReadings\(startupToolchain\)/);
        expect(code).toMatch(/withCliReadings\(withCloudPrograms\(nativeToolchain, cloudPrograms\)\)/);
        expect(code.match(/cliReadings\.updating\(/g)).toHaveLength(2);
    });
});
