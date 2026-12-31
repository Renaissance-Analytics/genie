import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { warmLockIdentity } from '@particle-academy/prism-harness';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { accountsView, type AccountsSnapshot } from '../src/core/accounts-view.js';
import { CliReadings, FOLDER_KEPT_MS, FOLDER_WAIT_MS, FOLDER_WORDS, MESSAGE_WAIT_MS, READING_END_MS, StillThere, type CliReading } from '../src/core/cli-readings.js';
import { chatMessages } from '../src/core/chat-view.js';
import type { Headroom } from '../src/core/headroom.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents } from '../src/core/session.js';
import { ProviderHold } from '../src/core/provider-hold.js';
import { USAGE_FAILURE, UsageReadError } from '../src/core/usage-failure.js';
import { REFUSED_AGAIN_MS, UsageProbes, type UsageProbePorts } from '../src/core/usage-probe.js';
import { ClaudeAccountsLive, SAID_LATELY_MS, WhoSignedIn } from '../src/main/claude-accounts-live.js';
import { inItsFolder } from '../src/main/claude-sign-ins.js';
import { readClaudeUsage, readClaudeUsageLogged, type ClaudeUsageReadOptions } from '../src/main/claude-usage-read.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { TakeOverHost } from '../src/main/take-over-host.js';
import { TakeOverService } from '../src/main/take-over-service.js';
import { AccountsSettings } from '../src/renderer/components/AccountsSettings.js';
import { ChatFlyout } from '../src/renderer/components/ChatFlyout.js';
import { UsageLine, UsageReadAgain } from '../src/renderer/components/UsageFailureNote.js';

/**
 * AN ACCOUNT THAT IS NOT IN USE KEEPS ITS SIGN-IN (Tynn #1378). Genie runs Claude Code in an account's folder to read its usage. Claude Code
 * renews the sign-in of that folder by itself, and one renewed and not saved, or renewed by two at once, is lost: the account is signed out.
 * So Genie never cuts a reading off, runs one at a time in a folder and none beside an agent there, and reads a refused account once more
 * before it says that its sign-in is over. Genie itself reads and changes no sign-in, here either: the stand-in's is a number.
 */
const dirs: string[] = [];
// As the host does before it takes work (genie-host.ts): on Windows the first write to any chat otherwise waits for a program that reads who this
// process is, 5 s and more on a busy machine.
beforeAll(async () => { await warmLockIdentity(); }, 60_000);
afterAll(() => { for (const d of dirs) { try { rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch { /* the runner cleans up */ } } });
afterEach(() => { vi.useRealTimers(); });
const folder = (): string => { const d = mkdtempSync(join(tmpdir(), 'genie-1378-')); dirs.push(d); return d; };

/** The stand-in Claude Code (scripts/slow-renew-stub-claude.mjs) and one account's folder, signed in. */
function standIn(how: { startMs?: number; beforeMs?: number; afterMs?: number; whenTold?: boolean; deaf?: boolean }) {
    const stub = folder(), account = folder(), script = join(stub, 'claude.mjs');
    copyFileSync(join(__dirname, '..', 'scripts', 'slow-renew-stub-claude.mjs'), script);
    writeFileSync(join(stub, 'how.json'), JSON.stringify(how));
    writeFileSync(join(stub, 'service.json'), JSON.stringify({ takes: 1 }));
    writeFileSync(join(account, 'sign-in.json'), JSON.stringify({ number: 1 }));
    const read = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as Record<string, number>;
    const log = (): string[] => (existsSync(join(stub, 'log.jsonl')) ? readFileSync(join(stub, 'log.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => (JSON.parse(l) as { what: string }).what) : []);
    return {
        log,
        /** Whether the provider still takes what is saved in the folder. */
        kept: () => read(join(account, 'sign-in.json'))['number'] === read(join(stub, 'service.json'))['takes'],
        renewals: () => read(join(stub, 'service.json'))['takes']! - 1,
        signedOut: () => { writeFileSync(join(stub, 'service.json'), JSON.stringify({ takes: 99 })); },
        /** One with `whenTold` saves from now on, and not before. */
        save: () => { writeFileSync(join(stub, 'save'), ''); },
        until: (what: string) => vi.waitFor(() => { expect(log()).toContain(what); }, 20_000),
        options: (over: Partial<ClaudeUsageReadOptions> = {}): ClaudeUsageReadOptions => ({ configDir: account, cwd: folder(), binary: process.execPath, binaryArgs: [script], timeoutMs: 30_000, ...over }),
    };
}
/** The product's own timer of `ms`, let run out when the test says so; every other timer is as it was. How long a program takes to start is then no part of it. */
function clockOf(ms: number) {
    const real = globalThis.setTimeout, held: Array<() => void> = [];
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, after?: number, ...rest: unknown[]) => {
        if (after !== ms) return real(run, after, ...rest as []);
        held.push(run);
        return real(() => {}, 0);
    }) as typeof setTimeout);
    return { set: () => held.length, runsOut: () => { for (const run of held.splice(0)) run(); }, back: () => { spy.mockRestore(); } };
}
const leaves = () => { const all: Promise<unknown>[] = []; return { gone: (p: Promise<unknown>) => { all.push(p); }, all: () => Promise.all(all) }; };

describe('a reading never cuts Claude Code off while it renews or saves its sign-in', () => {
    it('it has its answer: the answer does not wait, and Claude Code ends by itself', async () => {
        const s = standIn({ afterMs: 0, whenTold: true }), l = leaves();
        const room = await readClaudeUsage(s.options({ gone: l.gone }));
        expect(room.windows.map((w) => Math.round(w.usedPct))).toEqual([30]);
        // It saves only when it is told to: however late this process looks, the answer was there before.
        expect(s.log()).toEqual(['began', 'renewing']);
        s.save();
        await l.all();
        expect([s.kept(), s.log().at(-1)]).toEqual([true, 'ended']);
    }, 40_000);

    it('it took too long: the time-out is said at once, and Claude Code still ends by itself', async () => {
        // It starts later than its time is long, as on a machine that is busy: the time runs out while it renews, not before it is there.
        const LIMIT = 1_378, s = standIn({ startMs: 2 * LIMIT, beforeMs: 8_000 }), l = leaves(), clock = clockOf(LIMIT);
        try {
            const reading = expect(readClaudeUsage(s.options({ gone: l.gone, timeoutMs: LIMIT }))).rejects.toMatchObject({ code: USAGE_FAILURE.timeout });
            expect(clock.set()).toBe(1);
            await s.until('renewing');
            clock.runsOut();
            await reading;
            expect(s.log()).toEqual(['began', 'renewing']);
            await l.all();
            expect([s.kept(), s.log().at(-1)]).toEqual([true, 'ended']);
        } finally { clock.back(); }
    }, 60_000);

    it('somebody waits for it (an update, an agent, a stop of Genie): it is let finish, and its answer counts', async () => {
        const s = standIn({ beforeMs: 2_000 }), l = leaves(), stop = new AbortController();
        const reading = readClaudeUsage(s.options({ gone: l.gone, signal: stop.signal }));
        await s.until('renewing');
        stop.abort();
        expect((await reading).windows).toHaveLength(1);
        await l.all();
        expect([s.kept(), s.log().at(-1)]).toEqual([true, 'ended']);
    }, 40_000);

    it('CONTROL: one that does not end by itself is ended, after the time it was given', async () => {
        const s = standIn({ deaf: true }), l = leaves(), stop = new AbortController();
        const left: Array<{ byItself: boolean; ms: number }> = [];
        const reading = expect(readClaudeUsage(s.options({ gone: l.gone, signal: stop.signal, endMs: 1_500, left: (how) => { left.push(how); } }))).rejects.toMatchObject({ code: USAGE_FAILURE.ended });
        await s.until('began');
        stop.abort();
        await reading;
        await l.all();
        expect(left).toMatchObject([{ byItself: false }]);
        expect(left[0]!.ms).toBeGreaterThanOrEqual(1_400);
    }, 40_000);
});

const rig = () => {
    const logs: string[] = [], freed = vi.fn(), hold = new ProviderHold(() => {});
    return { logs, freed, hold, readings: new CliReadings(hold, (line) => { logs.push(line); }, freed) };
};
/** Readings whose answer and whose process the test ends; `began` is the order they began in. */
function held() {
    const began: string[] = [], open: Record<string, { answer: (v: string) => void; fail: (e: unknown) => void; left: () => void; signal: AbortSignal }> = {};
    const read = (name: string) => (r: CliReading) => new Promise<string>((answer, fail) => {
        let left!: () => void;
        r.gone(new Promise<void>((done) => { left = done; }));
        began.push(name);
        open[name] = { answer, fail, left, signal: r.signal };
    });
    return { began, open, read };
}
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

describe('one reading at a time in an account’s folder', () => {
    it('the second begins once the first one’s process has left, and the first is asked to leave', async () => {
        vi.useFakeTimers();
        const r = rig(), h = held();
        const one = r.readings.run('claude', h.read('one'), '/a'), two = r.readings.run('claude', h.read('two'), '/a');
        const other = r.readings.run('claude', h.read('other'), '/b'), main = r.readings.run('claude', h.read('main'), null), none = r.readings.run('claude', h.read('none'));
        await tick();
        expect(h.began.sort()).toEqual(['main', 'none', 'one', 'other']);
        expect([h.open['one']!.signal.aborted, h.open['other']!.signal.aborted, h.open['main']!.signal.aborted]).toEqual([true, false, false]);
        h.open['one']!.answer('1');
        await tick();
        expect(await one).toBe('1');
        expect(h.began).not.toContain('two');
        h.open['one']!.left();
        await tick();
        expect(h.began).toContain('two');
        for (const n of ['two', 'other', 'main', 'none']) { h.open[n]!.answer(n); h.open[n]!.left(); }
        expect(await Promise.all([two, other, main, none])).toEqual(['two', 'other', 'main', 'none']);
    });

    it('what it says counts although it was asked to leave: a refusal is not asked for twice', async () => {
        vi.useFakeTimers();
        const r = rig(), h = held();
        const one = expect(r.readings.run('claude', h.read('one'), '/a')).rejects.toMatchObject({ code: 'authentication_failed' });
        await tick();
        r.readings.wait('claude', '/a');
        h.open['one']!.fail(new UsageReadError('authentication_failed', 'refused'));
        h.open['one']!.left();
        await one;
        await tick();
        expect(h.began).toEqual(['one']);
    });

    it('two readings of one account asked for at once: Claude Code renews twice, one after the other, and nothing is lost', async () => {
        const s = standIn({ beforeMs: 500 }), r = rig();
        const read = () => r.readings.run('claude', (x) => readClaudeUsage(s.options({ signal: x.signal, gone: (p) => { x.gone(p); } })), '/a');
        const got = await Promise.allSettled([read(), read()]);
        await r.readings.clear('claude', '/a');
        expect([got.map((g) => g.status), s.log().filter((l) => l === 'refused'), s.renewals(), s.kept()]).toEqual([['fulfilled', 'fulfilled'], [], 2, true]);
    }, 60_000);

    it('a process that never says it left keeps the folder for a minute and a half, not for good', async () => {
        vi.useFakeTimers();
        const r = rig(), h = held();
        void r.readings.run('claude', h.read('one'), '/a');
        void r.readings.run('claude', h.read('two'), '/a');
        await tick();
        h.open['one']!.answer('1');
        await tick(89_000);
        expect(h.began).toEqual(['one']);
        await tick(1_000);
        expect(h.began).toEqual(['one', 'two']);
    });
});

describe('the person presses something about an account that is being read', () => {
    it('it gets its turn in 3 seconds or fails, nothing runs beside the reading, and the next in line goes on', async () => {
        vi.useFakeTimers();
        const r = rig(), h = held(), failed = vi.fn();
        const one = r.readings.run('claude', h.read('one'), '/a');
        r.readings.run('claude', h.read('who'), '/a', false, MESSAGE_WAIT_MS).catch(failed);
        const next = r.readings.run('claude', h.read('next'), '/a');
        await tick(2_900);
        expect([h.open['one']!.signal.aborted, failed.mock.calls.length, MESSAGE_WAIT_MS]).toEqual([true, 0, 3_000]);
        await tick(100);
        expect([failed.mock.calls[0]?.[0] instanceof StillThere, h.began]).toEqual([true, ['one']]);
        h.open['one']!.answer('1'); h.open['one']!.left();
        await tick();
        expect([await one, h.began]).toEqual(['1', ['one', 'next']]);
        h.open['next']!.answer('2'); h.open['next']!.left();
        expect(await next).toBe('2');
    });
    it('CONTROL: a reading that leaves sooner is waited for, and one with no limit waits on', async () => {
        vi.useFakeTimers();
        const r = rig(), h = held();
        const one = r.readings.run('claude', h.read('one'), '/a'), who = r.readings.run('claude', h.read('who'), '/a', false, MESSAGE_WAIT_MS);
        const next = r.readings.run('claude', h.read('next'), '/a');
        await tick(1_000);
        h.open['one']!.answer('1'); h.open['one']!.left();
        await tick();
        expect(h.began).toEqual(['one', 'who']);
        await tick(50_000);
        expect(h.began).toEqual(['one', 'who']);
        h.open['who']!.answer('signed in'); h.open['who']!.left();
        await tick();
        h.open['next']!.answer('2'); h.open['next']!.left();
        expect(await Promise.all([one, who, next])).toEqual(['1', 'signed in', '2']);
    });
    it('an update of the CLI does not keep it waiting either', async () => {
        vi.useFakeTimers();
        const r = rig(), h = held(), failed = vi.fn();
        r.hold.hold('claude', 'Genie is updating Claude Code.');
        r.readings.run('claude', h.read('who'), '/a', false, MESSAGE_WAIT_MS).catch(failed);
        const own = r.readings.run('claude', h.read('own'), '/b');
        await tick(3_000);
        expect([failed.mock.calls[0]?.[0] instanceof StillThere, h.began]).toEqual([true, []]);
        r.hold.release('claude');
        await tick();
        expect(h.began).toEqual(['own']);
        h.open['own']!.answer('o'); h.open['own']!.left();
        expect(await own).toBe('o');
    });
    it('"Check usage now" says so when what is there does not leave in time', async () => {
        vi.useFakeTimers();
        const r = rig(), h = held();
        void r.readings.run('claude', h.read('stuck'), '/a');
        const { w, p } = probes({ turn: (_a, read, givesWay) => r.readings.run('claude', read, '/a', givesWay, givesWay ? Infinity : READING_END_MS) });
        const asked = p.request(studio, { manual: true });
        await tick();
        expect(p.state(ID)).toEqual({ state: 'reading' });
        await tick(READING_END_MS);
        expect([await asked, p.state(ID), w.reads]).toEqual(['failed', expect.objectContaining({ state: 'failed', code: USAGE_FAILURE.timeout }), 0]);
    });

    const who = () => {
        const r = rig(), h = held(), w = { asked: [] as Array<string | null>, says: 'Studio', logs: [] as string[] };
        const known = new WhoSignedIn<string>({ ask: async (dir) => { w.asked.push(dir); return w.says; }, turn: (dir, ask, waitMs) => r.readings.run('claude', ask, dir, false, waitMs), log: (line) => { w.logs.push(line); } });
        /** A reading of Genie's: it asks who is signed in as it begins, and stays. */
        const reading = () => r.readings.run('claude', async (reading) => { await known.ask('/a'); return h.read('usage')(reading); }, '/a');
        return { r, h, w, known, reading };
    };
    it('a Switch while the account is read: Claude Code is not asked beside the reading; what the reading was told as it began counts', async () => {
        vi.useFakeTimers();
        const { h, w, known, reading } = who(), got = vi.fn();
        const read = reading();
        await tick();
        void known.soon('/a', MESSAGE_WAIT_MS).then(got);
        await tick(2_900);
        expect(got).not.toHaveBeenCalled();
        await tick(100);
        expect([got.mock.calls, w.asked, w.logs]).toEqual([[['Studio']], ['/a'], ['accounts: a folder was not free in 3 s; who is signed in there is what was said 3 s ago']]);
        h.open['usage']!.answer('30%'); h.open['usage']!.left();
        await read;
        w.says = 'Other';
        expect(await known.soon('/a', MESSAGE_WAIT_MS)).toBe('Other');
        expect(w.asked).toEqual(['/a', '/a']);
    });
    it('nothing said there lately, or before a sign-in or a sign-out: it fails, and nothing is guessed', async () => {
        vi.useFakeTimers();
        const { r, h, w, known, reading } = who(), failed = vi.fn(), got = vi.fn();
        void r.readings.run('claude', h.read('other'), '/a');
        known.soon('/a', MESSAGE_WAIT_MS).then(got, failed);
        await tick(3_000);
        expect([failed.mock.calls.length, got.mock.calls.length, w.asked]).toEqual([1, 0, []]);
        h.open['other']!.answer(''); h.open['other']!.left();
        await tick();
        void reading();
        await tick();
        known.forget();
        known.soon('/a', MESSAGE_WAIT_MS).then(got, failed);
        await tick(3_000);
        expect([failed.mock.calls.length, got.mock.calls.length]).toEqual([2, 0]);
        h.open['usage']!.answer(''); h.open['usage']!.left();
        await tick();
        // An answer of before that comes after it is no answer of now.
        const slow = new WhoSignedIn<string>({ ask: async () => { await new Promise((go) => setTimeout(go, 500)); return 'Studio'; }, turn: async () => { throw new StillThere(); }, log: () => {} });
        const asking = slow.ask('/a');
        slow.forget();
        await tick(500);
        await asking;
        await expect(slow.soon('/a', 0)).rejects.toBeInstanceOf(StillThere);
        const asked = slow.ask('/a');
        await tick(500);
        await asked;
        expect(await slow.soon('/a', 0)).toBe('Studio');
        await tick(SAID_LATELY_MS + 1);
        await expect(slow.soon('/a', 0)).rejects.toBeInstanceOf(StillThere);
    });

    it('a sign-in begins once the reading has left, or 15 seconds have passed; Cancel ends the wait at once', async () => {
        vi.useFakeTimers();
        const r = rig(), h = held(), login = vi.fn(async () => ({ signedIn: true })), changes = vi.fn();
        const cli = inItsFolder({ login, logout: async () => {} }, { clear: (dir) => r.readings.clear('claude', dir), turn: (dir, work) => r.readings.run('claude', work, dir, false, FOLDER_WAIT_MS), changes });
        const at = (signal?: AbortSignal) => cli.login('/a', { ...(signal ? { signal } : {}) } as never);
        void r.readings.run('claude', h.read('one'), '/a');
        await tick();
        const first = at();
        await tick(5_000);
        expect([login.mock.calls.length, h.open['one']!.signal.aborted]).toEqual([0, true]);
        h.open['one']!.answer('1'); h.open['one']!.left();
        await tick();
        expect([(await first).signedIn, login.mock.calls.length, changes.mock.calls.length]).toEqual([true, 1, 2]);
        await tick(FOLDER_KEPT_MS);
        void r.readings.run('claude', h.read('stuck'), '/a');
        await tick();
        const stop = new AbortController(), off = vi.fn(), late = vi.fn();
        void at(stop.signal).catch(off);
        void at().then(late);
        await tick(1_000);
        stop.abort();
        await tick();
        expect([off.mock.calls[0]?.[0], login.mock.calls.length]).toEqual([expect.objectContaining({ code: 'cancelled' }), 1]);
        await tick(FOLDER_WAIT_MS);
        expect([late.mock.calls.length, login.mock.calls.length]).toEqual([1, 2]);
    });
    it('"Sign out and remove" has the folder to itself, and is refused in words when it does not come free in 15 seconds', async () => {
        vi.useFakeTimers();
        const r = rig(), h = held(), logout = vi.fn(async () => {}), changes = vi.fn(), failed = vi.fn();
        const cli = inItsFolder({ login: async () => ({ signedIn: true }), logout }, { clear: (dir) => r.readings.clear('claude', dir), turn: (dir, work) => r.readings.run('claude', work, dir, false, FOLDER_WAIT_MS), changes });
        void r.readings.run('claude', h.read('one'), '/a');
        await tick();
        cli.logout('/a').catch(failed);
        await tick(FOLDER_WAIT_MS);
        expect([logout.mock.calls.length, (failed.mock.calls[0]?.[0] as Error | undefined)?.message]).toEqual([0, 'Genie is still reading this account. Try again in a moment.']);
        h.open['one']!.answer('1'); h.open['one']!.left();
        await tick();
        await cli.logout('/a');
        expect([logout.mock.calls.length, changes.mock.calls.length]).toEqual([1, 2]);
    });
    it('what a switch costs: it waits 3 seconds at most for a look at every account, and then goes by the last one', async () => {
        vi.useFakeTimers();
        let stuck = false;
        const l = new ClaudeAccountsLive({
            accounts: () => [studio], defaultDir: () => null, recordIdentity: async () => {}, changed: () => {},
            describe: async (dir) => { if (stuck) await new Promise(() => {}); return { signedIn: true, requestedConfigDir: dir, method: 'subscription', billing: 'subscription', loginExpiresAt: null, configDirectoryMatches: true } as never; },
        });
        await l.refresh();
        stuck = true;
        void l.refresh();
        const got = vi.fn(), all = vi.fn();
        void l.upToDate(60_000, Date.now(), MESSAGE_WAIT_MS).then(got);
        void l.upToDate(60_000).then(all);
        await tick(2_900);
        expect(got).not.toHaveBeenCalled();
        await tick(100);
        expect(got.mock.calls[0]?.[0]?.[ID]?.signedIn).toBe(true);
        await tick(60_000);
        expect(all).not.toHaveBeenCalled();
    });
});

describe('an agent that wants to start in that folder', () => {
    it('waits, the reading is asked to leave at once, and it goes before the next reading', async () => {
        vi.useFakeTimers();
        const r = rig(), h = held();
        expect(r.readings.wait('claude', '/a')).toBeNull();
        void r.readings.run('claude', h.read('one'), '/a');
        void r.readings.run('codex', h.read('codex'), '/a');
        await tick();
        expect(h.open['one']!.signal.aborted).toBe(false);
        expect([r.readings.wait('claude', '/a'), r.readings.wait('claude', '/b')]).toEqual([FOLDER_WORDS, null]);
        expect([h.open['one']!.signal.aborted, h.open['codex']!.signal.aborted]).toEqual([true, false]);
        void r.readings.run('claude', h.read('next'), '/a');
        let began: string[] | null = null;
        void r.readings.clear('claude', '/a').then(() => { began = [...h.began]; });
        const free: Array<string | null> = [];
        r.freed.mockImplementation(() => { free.push(r.readings.wait('claude', '/a')); });
        h.open['one']!.answer('1');
        await tick();
        expect([free, began]).toEqual([[], null]);
        h.open['one']!.left();
        await tick(FOLDER_KEPT_MS - 1);
        expect([free, began, h.began]).toEqual([[null], ['one', 'codex'], ['one', 'codex']]);
        await tick(1);
        expect(h.began).toEqual(['one', 'codex', 'next']);
    });

    it('waits no longer than 15 seconds, and the log says that it starts beside the reading', async () => {
        vi.useFakeTimers();
        const r = rig(), h = held();
        void r.readings.run('claude', h.read('one'), '/accounts/somebody@example.invalid');
        await tick();
        const dir = '/accounts/somebody@example.invalid';
        r.readings.wait('claude', dir);
        await tick(FOLDER_WAIT_MS - 1);
        expect([r.readings.wait('claude', dir), r.freed.mock.calls.length]).toEqual([FOLDER_WORDS, 0]);
        await tick(1);
        expect([r.readings.wait('claude', dir), r.freed.mock.calls.length, FOLDER_WAIT_MS]).toEqual([null, 1, 15_000]);
        await r.readings.clear('claude', dir);
        expect(r.logs).toEqual(['cli readings provider=claude: an account\'s reading did not leave in 15 s; what waited starts beside it']);
    });
    it('a message waits 3 seconds and a start 15, each from when it asked, whichever asked first', async () => {
        vi.useFakeTimers();
        expect([MESSAGE_WAIT_MS, FOLDER_WAIT_MS]).toEqual([3_000, 15_000]);
        const r = rig(), h = held();
        void r.readings.run('claude', h.read('one'), '/a');
        await tick();
        const start = () => r.readings.wait('claude', '/a'), message = () => r.readings.wait('claude', '/a', MESSAGE_WAIT_MS);
        start();
        await tick(5_000);
        expect(message()).toBe(FOLDER_WORDS);
        await tick(2_999);
        expect([message(), start(), r.freed.mock.calls.length]).toEqual([FOLDER_WORDS, FOLDER_WORDS, 0]);
        await tick(1);
        expect([message(), start(), r.freed.mock.calls.length]).toEqual([null, FOLDER_WORDS, 1]);
        await tick(6_999);
        expect(start()).toBe(FOLDER_WORDS);
        await tick(1);
        expect([message(), start(), r.freed.mock.calls.length]).toEqual([null, null, 2]);
        expect(r.logs.map((l) => /in (\d+) s;/.exec(l)?.[1])).toEqual(['3', '15']);
        // The next reading is waited for anew, and once it left its limits call nobody any more.
        h.open['one']!.answer('30%'); h.open['one']!.left();
        await tick(FOLDER_KEPT_MS);
        void r.readings.run('claude', h.read('two'), '/a');
        await tick();
        expect([message(), start()]).toEqual([FOLDER_WORDS, FOLDER_WORDS]);
        h.open['two']!.answer('30%'); h.open['two']!.left();
        await tick(20_000);
        expect([r.freed.mock.calls.length, r.logs.length]).toEqual([4, 2]);
    });

    const account: AccountRecord = { id: `account_${'1'.repeat(32)}`, provider: 'claude', label: 'Main', labelEdited: false, home: '/h/.claude', legacy: false, identity: { name: null, email: null, plan: null }, createdAt: '2026-12-01T00:00:00Z', configDir: '/a' };
    const noProcesses: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
    const driverFor: DriverFor = () => () => ({ start: () => {}, prompt: () => {}, kill: () => {}, get cliSessionId() { return null; } });

    it('its start is shown as progress and goes on by itself', async () => {
        const dir = folder(), waits: { words: string | null } = { words: FOLDER_WORDS };
        const host = new SessionHost({ userData: dir, driverFor, processTree: noProcesses, activeAccount: () => account, launchWaits: () => waits.words });
        const atlas: AgentRecord = agentRecord({ id: mintAgentId(), workspaceId: 'docs', provider: 'claude', name: 'atlas' });
        expect(host.start(atlas, dir)).toEqual({ ok: false, reason: FOLDER_WORDS, held: true });
        expect(host.startHeld(atlas.id)).toBe(true);
        waits.words = null;
        host.launchUnblocked();
        expect(host.probe(atlas.id)?.running).toBe(true);
        host.stopAll();
        await host.settled();
    });

    it('a Take Over waits too, instead of being refused, and is known to run there', async () => {
        const opened: string[] = [];
        const host = new TakeOverHost({ terminals: { open: (o: { command: string }) => { opened.push(o.command); return { id: 'term_1', pid: 1, shell: '', scrollback: '' }; }, close: () => true, onData: () => () => {}, onExit: () => () => {} } as never, openWindow: () => {}, mcp: () => null });
        const atlas = agentRecord({ id: mintAgentId(), workspaceId: 'docs', provider: 'claude', name: 'atlas' });
        let free!: () => void;
        const service = new TakeOverService({
            host, find: () => atlas, workspacePath: () => '/w', launchFor: async () => ({ ok: true, command: 'claude', ended: () => {} }) as never, untrustedNow: () => false, onChange: () => {},
            folderFree: () => new Promise<void>((done) => { free = done; }),
        });
        const started = service.start(atlas.id);
        await vi.waitFor(() => expect(free).toBeTypeOf('function'));
        expect(opened).toEqual([]);
        free();
        expect(await started).toMatchObject({ ok: true, started: true });
        expect([host.runsIn({ provider: 'claude' }), host.runsIn({ provider: 'claude', configDir: '/a' }), host.runsIn({ provider: 'codex' })]).toEqual([true, false, false]);
    });
});

describe('a session of Genie’s own there, as a review’s', () => {
    const review = (r: ReturnType<typeof rig>, folderOf: () => string | null | undefined) => {
        let end!: () => void, left!: () => void;
        const began: Array<string | null | undefined> = [], stopped = new Promise<void>((ok) => { end = ok; }), gone = new Promise<void>((ok) => { left = ok; });
        const over = r.readings.run('claude', (reading) => r.readings.working('claude', folderOf, reading, async (x) => { began.push(folderOf()); x.gone(gone); await stopped; return 'reviewed'; }));
        return { began, over, end: () => { end(); }, left: () => { left(); } };
    };
    it('waits for the reading in its account’s folder to leave, works there until its process has left, and nothing is read beside it', async () => {
        vi.useFakeTimers();
        const r = rig(), h = held();
        void r.readings.run('claude', h.read('one'), '/a');
        await tick();
        const v = review(r, () => '/a');
        await tick();
        expect([h.open['one']!.signal.aborted, v.began, r.readings.works('claude', '/a')]).toEqual([true, [], false]);
        h.open['one']!.answer('30%'); h.open['one']!.left();
        await tick();
        expect([v.began, r.readings.works('claude', '/a'), r.readings.works('claude', '/b'), r.readings.works('claude', null)]).toEqual([['/a'], true, false, false]);
        const { w, p } = probes({ inUse: (a) => r.readings.works('claude', a.configDir!) });
        expect([await p.request({ ...studio, configDir: '/a' }), w.reads]).toEqual(['skipped', 0]);
        v.end();
        await tick();
        expect(r.readings.works('claude', '/a')).toBe(true);
        v.left();
        expect(await v.over).toBe('reviewed');
        expect([r.readings.works('claude', '/a'), await p.request({ ...studio, configDir: '/a' }), w.reads]).toEqual([false, 'read', 1]);
    });
    it('goes to the account that is active once it may begin, and one in nobody’s folder waits for nothing', async () => {
        vi.useFakeTimers();
        const r = rig(), h = held();
        let active: string | undefined = '/a';
        void r.readings.run('claude', h.read('one'), '/a');
        void r.readings.run('claude', h.read('two'), '/b');
        await tick();
        const v = review(r, () => active);
        await tick();
        active = '/b';
        h.open['one']!.answer('30%'); h.open['one']!.left();
        await tick();
        expect([v.began, h.open['two']!.signal.aborted]).toEqual([[], true]);
        h.open['two']!.answer('30%'); h.open['two']!.left();
        await tick();
        expect([v.began, r.readings.works('claude', '/a'), r.readings.works('claude', '/b')]).toEqual([['/b'], false, true]);
        active = undefined;
        const codex = review(r, () => active);
        await tick();
        expect(codex.began).toEqual([undefined]);
        for (const x of [v, codex]) { x.end(); x.left(); }
        expect(await Promise.all([v.over, codex.over])).toEqual(['reviewed', 'reviewed']);
    });
    it('its CLI is to be replaced while it waits: it does not begin before that is done', async () => {
        vi.useFakeTimers();
        const r = rig(), h = held();
        void r.readings.run('claude', h.read('one'), '/a').catch(() => {});
        await tick();
        const v = review(r, () => '/a');
        let done!: () => void;
        const update = r.readings.updating('claude', 'Updating', () => new Promise<void>((ok) => { done = ok; }));
        // It stops waiting for the reading after 15 seconds; the update has ended both by then.
        await tick(FOLDER_WAIT_MS + 1_000);
        expect(v.began).toEqual([]);
        h.open['one']!.fail(new UsageReadError(USAGE_FAILURE.ended, 'ended')); h.open['one']!.left();
        await tick(100_000);
        expect([v.began, typeof done]).toEqual([[], 'function']);
        done();
        await update;
        await tick(100_000);
        expect(v.began).toEqual(['/a']);
        v.end(); v.left();
        await v.over;
    });
});

describe('Genie stops', () => {
    it('no reading begins any more, those running are asked to leave, and the stop waits for them no longer than it says', async () => {
        vi.useFakeTimers();
        const r = rig(), h = held();
        const one = r.readings.run('claude', h.read('one'), '/a');
        void r.readings.run('claude', h.read('two'), '/a');
        await tick();
        const closed = vi.fn();
        void r.readings.close(10_000).then(closed);
        void r.readings.run('claude', h.read('late'), '/b');
        await tick();
        expect(h.open['one']!.signal.aborted).toBe(true);
        h.open['one']!.answer('1');
        expect(await one).toBe('1');
        await tick(9_000);
        expect(closed).not.toHaveBeenCalled();
        h.open['one']!.left();
        await tick();
        expect(closed).toHaveBeenCalledTimes(1);
        await tick(1_000);
        expect([h.began, r.logs]).toEqual([['one'], []]);

        const b = rig(), stuck = held(), late = vi.fn();
        void b.readings.run('claude', stuck.read('stuck'), '/a');
        await tick();
        void b.readings.close(10_000).then(late);
        await tick(9_999);
        expect(late).not.toHaveBeenCalled();
        await tick(1);
        expect([late.mock.calls.length, b.logs]).toEqual([1, ['cli readings: one did not end before Genie stopped']]);
    });
});

const T0 = Date.UTC(2026, 11, 27, 9), ID = `account_${'b'.repeat(32)}`;
const studio: AccountRecord = { id: ID, provider: 'claude', label: 'Studio', labelEdited: true, home: '/h/.claude', legacy: false, createdAt: '2026-12-01T00:00:00Z', identity: { name: null, email: 'studio@example.invalid', plan: 'Max' }, configDir: '/accounts/studio', method: 'subscription' };
const room: Headroom = { plan: 'Max', window: '7d', leftPct: 70, resetsAtMs: T0 + 9e7, over: false, windows: [] };
const REFUSED = new UsageReadError('authentication_failed', 'API Error: 401 studio@example.invalid');

function probes(over: Partial<UsageProbePorts> = {}) {
    const w = { reads: 0, out: [] as string[], logs: [] as string[], timers: [] as Array<{ run: () => void; ms: number; off: boolean }>, answer: async (): Promise<Headroom> => room };
    const p = new UsageProbes({
        read: async () => { w.reads += 1; return w.answer(); }, canRead: () => null, lastReadingAt: () => null, offer: () => {}, changed: () => {}, now: () => T0,
        onceMore: () => true, signedOut: (_a, by) => { w.out.push(by); }, log: (line) => { w.logs.push(line); },
        later: (run, ms) => { const t = { run, ms, off: false }; w.timers.push(t); return () => { t.off = true; }; },
        ...over,
    });
    const refuse = () => { w.answer = async () => { throw REFUSED; }; };
    const again = async () => { const t = w.timers.at(-1)!; expect(t.off).toBe(false); t.run(); await vi.waitFor(() => expect(p.state(ID)?.state).not.toBe('reading')); await new Promise((r) => setTimeout(r, 0)); };
    return { w, p, refuse, again };
}

describe('a refused sign-in is read once more before it is said to be over', () => {
    it('refused once: nothing is said to be over; the later read works, and all is as before', async () => {
        const { w, p, refuse, again } = probes();
        refuse();
        await p.request(studio, { manual: true });
        expect([p.state(ID)?.state, p.states()[ID]?.state, w.out, w.timers.map((t) => t.ms)]).toEqual(['again', 'again', [], [REFUSED_AGAIN_MS]]);
        expect(REFUSED_AGAIN_MS).toBe(5 * 60_000);
        w.answer = async () => room;
        await again();
        expect([p.state(ID), w.out, w.reads, w.timers.length]).toEqual([null, [], 2, 1]);
    });

    it('refused again then: its sign-in is over, and is said to be', async () => {
        const { w, p, refuse, again } = probes();
        refuse();
        await p.request(studio);
        await again();
        expect([p.state(ID), w.out, w.reads, w.timers.length]).toMatchObject([{ state: 'failed', code: 'authentication_failed' }, ['refused'], 2, 1]);
        expect(w.logs).toEqual([`account usage: ${ID}: refused; it is read once more in 5 minutes`, `account usage: ${ID}: refused again`]);
    });

    it('the person asks meanwhile: it is read at once, and a refusal then still waits for the later read', async () => {
        const { w, p, refuse, again } = probes();
        refuse();
        await p.request(studio);
        await p.request(studio, { manual: true });
        expect([w.reads, p.state(ID)?.state, w.timers.length, w.out]).toEqual([2, 'again', 1, []]);
        w.answer = async () => room;
        await p.request(studio, { manual: true });
        expect([p.state(ID), w.timers[0]!.off]).toEqual([null, true]);
        refuse();
        await p.request(studio, { manual: true });
        await again();
        expect(w.out).toEqual(['refused']);
    });

    it.each<[string, Partial<UsageProbePorts>, string, string[]]>([
        ['nobody is signed in there', { canRead: () => ({ code: USAGE_FAILURE.signedOut, detail: 'said' }) }, USAGE_FAILURE.signedOut, ['said']],
        ['it is paid per use', { costs: async () => true }, 'authentication_failed', ['refused']],
        ['it cannot be told how it is paid', { costs: async () => { throw new Error('no answer'); } }, 'authentication_failed', ['refused']],
        ['it is known to be refused', { onceMore: () => false }, 'authentication_failed', ['refused']],
    ])('no second try where %s', async (_name, over, code, out) => {
        const { w, p, refuse } = probes(over);
        refuse();
        await p.request(studio, { manual: true });
        expect([p.state(ID), w.out, w.timers]).toMatchObject([{ state: 'failed', code }, out, []]);
    });

    it('somebody signs in, or the account is removed: the later read is called off', async () => {
        for (const end of ['signedInAgain', 'forget'] as const) {
            const { w, p, refuse } = probes();
            refuse();
            await p.request(studio);
            p[end](ID);
            expect([p.state(ID), w.timers[0]!.off]).toEqual([null, true]);
        }
    });
});

describe('Genie does not read beside an agent', () => {
    it('an account whose folder is in use is not read by itself; the person asking is answered', async () => {
        let used = true;
        const { w, p } = probes({ inUse: () => used });
        // Nor does its card say for a moment that it is being read.
        const own = p.request(studio);
        expect([p.state(ID), await own]).toEqual([null, 'skipped']);
        expect([await p.request(studio), await p.request(studio, { atOnce: true }), w.reads]).toEqual(['skipped', 'skipped', 0]);
        expect([await p.request(studio, { manual: true }), w.reads]).toEqual(['read', 1]);
        used = false;
        expect(await p.request(studio, { atOnce: true })).toBe('read');
    });

    it('one that started while the reading waited for its turn: it is not read', async () => {
        let used = false;
        const { w, p } = probes({ inUse: () => used, turn: async (_a, read) => { used = true; return read({ signal: new AbortController().signal, gone: () => {} }); } });
        expect([await p.request(studio), w.reads, p.state(ID)]).toEqual(['skipped', 0, null]);
    });

    it('a paid reading that was cut short asks how it is paid in the same folder, and does not wait for itself', async () => {
        vi.useFakeTimers();
        const r = rig(), h = held();
        const { p } = probes({
            turn: (_a, read) => r.readings.run('claude', read, '/a'),
            costs: () => r.readings.run('claude', async () => true, '/a'),
            read: (_a, x) => h.read('one')(x!).then(() => room),
        });
        const asked = p.request(studio, { manual: true });
        await tick();
        r.readings.wait('claude', '/a');
        h.open['one']!.fail(new UsageReadError(USAGE_FAILURE.ended, 'ended'));
        h.open['one']!.left();
        await tick(FOLDER_KEPT_MS);
        expect([await asked, h.began, p.state(ID)]).toMatchObject(['failed', ['one'], { code: USAGE_FAILURE.ended }]);
    });
});

describe('a reading gives way to an agent that wants to start', () => {
    /** The host's parts as it joins them: one account, its reading, and an agent that asks for the folder and starts when it is told. */
    const joined = (how: { paid?: () => Promise<boolean>; canRead?: () => Promise<null> } = {}) => {
        const r = rig(), h = held(), w = { started: null as number | null, reads: 0, began: 0 };
        let wants = false;
        const start = () => { if (!wants || w.started !== null) return; if (r.readings.wait('claude', '/a') === null) w.started = Date.now() - w.began; };
        r.freed.mockImplementation(start);
        const { p } = probes({
            turn: (_a, read, givesWay) => r.readings.run('claude', read, '/a', givesWay),
            inUse: () => w.started !== null,
            canRead: how.canRead ?? (() => null),
            ...(how.paid ? { costs: how.paid } : {}),
            read: (_a, x) => { w.reads += 1; return h.read(`read ${w.reads}`)(x!).then(() => room); },
        });
        return { r, h, w, p, agent: () => { wants = true; w.began = Date.now(); start(); } };
    };
    /** As Claude Code does when its input closes before it has an answer. */
    const cutShort = (h: ReturnType<typeof held>, name: string) => { h.open[name]!.fail(new UsageReadError(USAGE_FAILURE.ended, 'ended')); h.open[name]!.left(); };

    it('Genie\'s own, before anything was sent: it is not begun again, the agent starts at once, and the card says nothing of it', async () => {
        vi.useFakeTimers();
        let may!: () => void;
        const j = joined({ canRead: () => new Promise((ok) => { may = () => ok(null); }) });
        const asked = j.p.request(studio);
        await tick();
        j.agent();
        expect(j.w.started).toBeNull();
        may();
        await tick(100);
        expect([j.w.started, j.w.reads]).toEqual([0, 0]);
        await tick(5_000);
        expect([await asked, j.p.state(ID), j.w.reads, j.r.logs]).toEqual(['skipped', null, 0, []]);
    });

    it('Genie\'s own, sent and cut short with no answer: it is not read again', async () => {
        vi.useFakeTimers();
        const j = joined();
        const asked = j.p.request(studio);
        await tick();
        j.agent();
        await tick(1_000);
        cutShort(j.h, 'read 1');
        await tick(100);
        expect([j.w.started, j.w.reads]).toEqual([1_000, 1]);
        await tick(5_000);
        expect([await asked, j.p.state(ID), j.w.reads, j.r.logs]).toEqual(['skipped', null, 1, []]);
    });

    it('Genie\'s own, cut short: the card is let go at once, not only when its process has left', async () => {
        vi.useFakeTimers();
        const j = joined();
        const asked = j.p.request(studio);
        await tick();
        j.agent();
        j.h.open['read 1']!.fail(new UsageReadError(USAGE_FAILURE.ended, 'ended'));
        await tick(100);
        expect([j.w.started, j.p.state(ID)]).toEqual([null, null]);
        expect(await Promise.race([asked, Promise.resolve('still waiting')])).toBe('skipped');
        j.h.open['read 1']!.left();
        await tick(100);
        expect([j.w.started, j.w.reads]).toEqual([100, 1]);
    });

    it('Genie\'s own, decided on while an agent asks: it does not begin, and is asked for again at the next occasion', async () => {
        vi.useFakeTimers();
        let paid!: (costs: boolean) => void;
        const j = joined({ paid: () => new Promise((ok) => { paid = ok; }) });
        const asked = j.p.request(studio);
        await tick();
        j.agent();
        await tick(100);
        paid(false);
        await tick(100);
        expect([j.w.started, j.w.reads]).toEqual([0, 0]);
        await tick(5_000);
        expect([await asked, j.p.state(ID), j.w.reads]).toEqual(['skipped', null, 0]);
        // The agent has gone again: that skipped one does not count as asked.
        j.w.started = null;
        const next = j.p.request(studio);
        await tick();
        paid(false);
        await tick();
        expect(j.w.reads).toBe(1);
        j.h.open['read 1']!.answer('30%'); j.h.open['read 1']!.left();
        await tick();
        expect(await next).toBe('read');
    });

    it('one the person asked for: the agent starts first, then it is read, and the card says "Reading usage" all the while', async () => {
        vi.useFakeTimers();
        const j = joined();
        const asked = j.p.request(studio, { manual: true });
        await tick();
        j.agent();
        await tick(1_000);
        cutShort(j.h, 'read 1');
        await tick(100);
        expect([j.w.started, j.w.reads, j.p.state(ID)]).toEqual([1_000, 1, { state: 'reading' }]);
        await tick(5_000);
        expect([j.w.reads, j.p.state(ID)]).toEqual([2, { state: 'reading' }]);
        j.h.open['read 2']!.answer('30%'); j.h.open['read 2']!.left();
        await tick();
        expect([await asked, j.p.state(ID), j.r.logs]).toEqual(['read', null, []]);
    });

    it('the person asks while Genie\'s own gives way: they are answered with a reading', async () => {
        vi.useFakeTimers();
        const j = joined();
        const own = j.p.request(studio);
        await tick();
        const theirs = j.p.request(studio, { manual: true });
        j.agent();
        cutShort(j.h, 'read 1');
        await tick(5_000);
        expect(j.w.reads).toBe(2);
        j.h.open['read 2']!.answer('30%'); j.h.open['read 2']!.left();
        await tick();
        expect([await own, await theirs]).toEqual(['skipped', 'read']);
    });

    it('CONTROL: one that was sent and still answers counts, and an update of the CLI is no agent: that one is read again', async () => {
        vi.useFakeTimers();
        const j = joined();
        const asked = j.p.request(studio);
        await tick();
        j.agent();
        j.h.open['read 1']!.answer('30%'); j.h.open['read 1']!.left();
        await tick();
        expect([await asked, j.w.started, j.w.reads]).toEqual(['read', 0, 1]);

        const u = joined(), reading = u.p.request(studio);
        await tick();
        const update = u.r.readings.updating('claude', 'updating', async () => 'updated');
        await tick(10_000);
        cutShort(u.h, 'read 1');
        await tick();
        expect([await update, u.w.reads]).toEqual(['updated', 2]);
        u.h.open['read 2']!.answer('30%'); u.h.open['read 2']!.left();
        expect(await reading).toBe('read');
    });

    it.each([
        ['once the folder is free', true],
        ['after 15 seconds beside a reading that never says it left', false],
    ])('an agent that was to move to that account moves %s, with no further change of account, and its message waits for that', async (_when, leaves) => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const dir = folder(), own = (x: string): AccountRecord => ({ ...studio, id: `account_${x.repeat(32)}`, configDir: `/accounts/${x}` });
        const from = own('1'), to = own('2'), THREAD = '8c2b9a52-3c8e-4f7a-9d61-1378aaaa0002';
        let active = from, processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
        const tree: ProcessTree = { snapshot: () => [...processes], killTree: (all) => { const ids = new Set(all.map((x) => x.pid)); processes = processes.filter((x) => !ids.has(x.pid)); return { killed: all.length, refused: false }; } };
        const runs: string[] = [], began: number[] = [], heard: Array<[string, string]> = [];
        const driverFor: DriverFor = (_agent, _cwd, _resume, extras) => () => {
            const pid = process.pid + 1_000_000 + runs.length + 1, on = extras!.account!.id;
            let running = false;
            runs.push(on);
            began.push(Date.now());
            return {
                start: () => { running = true; processes.push({ pid, ppid: process.pid, started: 3, name: 'claude-fixture' }); }, prompt: (content) => { heard.push([on, typeof content === 'string' ? content : JSON.stringify(content)]); }, cancel: () => Promise.resolve(),
                kill: () => { running = false; processes = processes.filter((x) => x.pid !== pid); }, get running() { return running; }, get cliSessionId() { return THREAD; },
            };
        };
        const h = held(), waits = vi.fn((account: AccountRecord) => readings.wait('claude', account.configDir!));
        const readings: CliReadings = new CliReadings(new ProviderHold(() => {}), () => {}, () => { host.launchUnblocked(); });
        const atlas: AgentRecord = { ...agentRecord({ id: mintAgentId(), workspaceId: 'docs', provider: 'claude', name: 'atlas' }), threadId: THREAD };
        const host: SessionHost = new SessionHost({
            userData: dir, driverFor, processTree: tree, stopGraceMs: 0, activeAccount: () => active, currentRecord: () => atlas, threadInAccount: () => 'present',
            launchWaits: waits, folderFree: (account) => readings.clear('claude', account.configDir!),
        });
        expect(host.start(atlas, dir)).toEqual({ ok: true });
        const reading = readings.run('claude', h.read('one'), to.configDir!);
        await vi.waitFor(() => expect(h.began).toEqual(['one']));
        waits.mockClear();
        active = to;
        host.accountChanged('claude');
        // It moves with its next work (Tynn #1480), and that is not done on the account it leaves.
        host.prompt(atlas.id, 'the next thing', 'you');
        await vi.waitFor(() => expect(waits).toHaveBeenCalled());
        const asked = Date.now();
        await host.moved();
        expect([runs, h.open['one']!.signal.aborted, heard]).toEqual([[from.id], true, []]);
        const end = async (): Promise<void> => { h.open['one']!.answer('30%'); h.open['one']!.left(); await reading; };
        if (leaves) await end();
        else {
            // Nobody presses or switches anything any more: the wait has an end of its own.
            await tick(FOLDER_WAIT_MS - 5_000);
            expect([runs, heard]).toEqual([[from.id], []]);
            await tick(5_000);
        }
        await vi.waitFor(() => expect(runs).toEqual([from.id, to.id]), 10_000);
        // Then, not at a later look that would come anyhow (30 seconds after the switch).
        if (!leaves) expect(began[1]! - asked).toBeLessThan(FOLDER_WAIT_MS + 5_000);
        await vi.waitFor(() => expect(heard).toEqual([[to.id, expect.stringContaining('the next thing')]]), 10_000);
        if (!leaves) await end();
        await host.moved();
        host.stopAll(); await host.drained(0); await host.settled();
    }, 20_000);
});

describe('an account whose agents all rest is read', () => {
    /** A host with one agent, atlas, whose driver the test drives; `readings` is asked as genie-host asks it. */
    async function resting(how: { ready?: Promise<void>; other?: AgentRecord } = {}) {
        const dir = folder(), own = (x: string): AccountRecord => ({ ...studio, id: `account_${x.repeat(32)}`, configDir: `/accounts/${x}` });
        const from = own('1'), to = own('2'), THREAD = '8c2b9a52-3c8e-4f7a-9d61-1378aaaa0003';
        let active = from, processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
        const tree: ProcessTree = { snapshot: () => [...processes], killTree: (all) => { const ids = new Set(all.map((x) => x.pid)); processes = processes.filter((x) => !ids.has(x.pid)); return { killed: all.length, refused: false }; } };
        const runs: Array<{ account: string; prompts: unknown[]; events: DriverEvents }> = [];
        const driverFor: DriverFor = (_agent, _cwd, _resume, extras) => ({ events }) => {
            const pid = process.pid + 1_000_000 + runs.length + 1, run = { account: extras!.account!.id, prompts: [] as unknown[], events };
            let running = false;
            runs.push(run);
            return {
                start: () => { running = true; processes.push({ pid, ppid: process.pid, started: 3, name: 'claude-fixture' }); }, prompt: (content) => { run.prompts.push(content); }, cancel: () => Promise.resolve(),
                kill: () => { running = false; processes = processes.filter((x) => x.pid !== pid); }, get running() { return running; }, get cliSessionId() { return THREAD; },
                ...(how.ready ? { ready: how.ready } : {}),
            };
        };
        const readings: CliReadings = new CliReadings(new ProviderHold(() => {}), () => {}, () => { host.launchUnblocked(); });
        const atlas: AgentRecord = { ...agentRecord({ id: mintAgentId(), workspaceId: 'docs', provider: 'claude', name: 'atlas' }), threadId: THREAD };
        const host: SessionHost = new SessionHost({
            userData: dir, driverFor, processTree: tree, stopGraceMs: 0, activeAccount: () => active, currentRecord: (id) => (id === how.other?.id ? how.other : atlas), threadInAccount: () => 'present',
            launchWaits: (account, ms) => readings.wait('claude', account.configDir!, ms), folderFree: (account) => readings.clear('claude', account.configDir!),
        });
        expect(host.start(atlas, dir)).toEqual({ ok: true });
        const h = held();
        let reads = 0;
        const { p } = probes({
            turn: (a, read, givesWay) => readings.run('claude', read, a.configDir, givesWay), inUse: (a) => host.worksIn('claude', a.configDir!),
            read: (_a, x) => { reads += 1; return h.read(`read ${reads}`)(x!).then(() => room); },
        });
        const end = async () => { host.stopAll(); await host.drained(0); await host.settled(); };
        const said = () => chatMessages({ agent: { id: atlas.id, name: atlas.name, provider: atlas.provider, fidelity: 'declared' }, session: host.probe(atlas.id), rows: host.rowsFor(atlas.id) });
        const chat = () => renderToStaticMarkup(<ChatFlyout thread={{ agentId: atlas.id, name: atlas.name, fidelity: 'declared', unread: null, messages: said(), context: null }} onSend={() => {}} onClose={() => {}} />);
        return { dir, said, chat, host, atlas, runs, from, to, h, p, reads: () => reads, end, switchTo: () => { active = to; host.accountChanged('claude'); host.accountSwitched('claude', { account: to, headroom: null }); } };
    }
    const DONE = { stopReason: 'end_turn', isError: false, raw: 'end_turn' } as const;

    it('an agent works in its account’s folder during its turn and while it starts, not at rest', async () => {
        const w = await resting();
        expect(w.host.worksIn('claude', '/accounts/1')).toBe(false);
        w.host.prompt(w.atlas.id, 'Go on');
        expect([w.host.worksIn('claude', '/accounts/1'), w.host.worksIn('claude', '/accounts/2'), w.host.worksIn('codex', '/accounts/1')]).toEqual([true, false, false]);
        w.runs[0]!.events.onTurnEnd?.(DONE);
        await vi.waitFor(() => expect(w.host.worksIn('claude', '/accounts/1')).toBe(false));
        await w.end();

        let up!: () => void;
        const s = await resting({ ready: new Promise<void>((ok) => { up = ok; }) });
        expect(s.host.worksIn('claude', '/accounts/1')).toBe(true);
        const rested = vi.fn(), asked = s.host.atRestIn('claude', '/accounts/1').then(rested);
        await new Promise((r) => setTimeout(r, 400));
        expect(rested).not.toHaveBeenCalled();
        up();
        await asked;
        expect(s.host.worksIn('claude', '/accounts/1')).toBe(false);
        await s.end();
    }, 20_000);

    it('a switch, and an idle agent moved now: it moves, and then the account is read, with its process there', async () => {
        const w = await resting();
        w.switchTo();
        expect(w.host.moveNow('claude')).toBe(1);
        const asked = w.p.soon(w.to, () => w.host.atRestIn('claude', '/accounts/2'));
        await vi.waitFor(() => expect(w.h.began).toEqual(['read 1']), 10_000);
        expect(w.runs.map((r) => r.account)).toEqual([w.from.id, w.to.id]);
        expect(w.p.state(w.to.id)).toEqual({ state: 'reading' });
        w.h.open['read 1']!.answer('30%'); w.h.open['read 1']!.left();
        expect([await asked, w.p.state(w.to.id)]).toEqual(['read', null]);
        await w.end();
    }, 20_000);

    it('a message during the reading: the reading leaves, the agent gets the message then, and is not read beside', async () => {
        const w = await resting();
        const asked = w.p.request(w.from);
        await vi.waitFor(() => expect(w.h.began).toEqual(['read 1']));
        expect(w.h.open['read 1']!.signal.aborted).toBe(false);
        w.host.prompt(w.atlas.id, 'Go on', 'you');
        expect([w.h.open['read 1']!.signal.aborted, w.runs[0]!.prompts]).toEqual([true, []]);
        w.h.open['read 1']!.fail(new UsageReadError(USAGE_FAILURE.ended, 'ended')); w.h.open['read 1']!.left();
        await vi.waitFor(() => expect(w.runs[0]!.prompts).toHaveLength(1));
        expect([await asked, w.p.state(w.from.id), w.reads()]).toEqual(['skipped', null, 1]);
        // A second message in the same turn waits for nothing.
        w.host.prompt(w.atlas.id, 'And this', 'you');
        expect(w.runs[0]!.prompts).toHaveLength(2);
        // Not for a reading the person asked for during it either: the agent works in that folder already.
        const theirs = w.p.request(w.from, { manual: true });
        await vi.waitFor(() => expect(w.h.began).toEqual(['read 1', 'read 2']), 5_000);
        w.host.prompt(w.atlas.id, 'And that', 'you');
        expect([w.h.open['read 2']!.signal.aborted, w.runs[0]!.prompts.length]).toEqual([false, 3]);
        w.h.open['read 2']!.answer('30%'); w.h.open['read 2']!.left();
        expect(await theirs).toBe('read');
        await w.end();
    }, 20_000);

    it('a message shows as sent and waiting from the first moment, and goes after 3 seconds when the reading does not leave; a start waits on', async () => {
        const other = agentRecord({ id: mintAgentId(), workspaceId: 'docs', provider: 'claude', name: 'borealis' });
        const w = await resting({ other });
        void w.p.request(w.from);
        await vi.waitFor(() => expect(w.h.began).toEqual(['read 1']));
        const WAITS = 'Sent · waits a moment for Genie to finish reading the account’s usage';
        const began = Date.now();
        w.host.prompt(w.atlas.id, 'Go on', 'you');
        // At once, with nothing awaited in between.
        expect(w.said().find((m) => m.text === 'Go on')).toMatchObject({ queued: true, queuedForReading: true });
        expect(w.chat()).toContain(WAITS);
        expect(w.chat()).not.toContain('waiting for the provider to resume');
        expect(w.host.start(other, w.dir)).toMatchObject({ ok: false, held: true });
        await vi.waitFor(() => expect(w.runs[0]!.prompts).toHaveLength(1), 8_000);
        const waited = Date.now() - began;
        expect(waited).toBeGreaterThanOrEqual(MESSAGE_WAIT_MS - 50);
        expect(waited).toBeLessThan(MESSAGE_WAIT_MS + 2_000);
        // The reading is still there, and the other agent still waits for it.
        expect([w.runs.length, w.host.probe(other.id)?.running ?? false]).toEqual([1, false]);
        const sent = w.said().find((m) => m.text === 'Go on')!;
        expect([sent.delivered, sent.queuedForReading, w.chat().includes(WAITS)]).toEqual([true, undefined, false]);
        w.h.open['read 1']!.answer('30%'); w.h.open['read 1']!.left();
        await vi.waitFor(() => expect(w.runs).toHaveLength(2));
        await w.end();
    }, 20_000);

    it('CONTROL: a message that waits for something else does not say that Genie reads', async () => {
        let up!: () => void;
        const w = await resting({ ready: new Promise<void>((ok) => { up = ok; }) });
        w.host.prompt(w.atlas.id, 'Go on', 'you');
        const m = w.said().find((x) => x.text === 'Go on')!;
        expect([m.queued, m.queuedForStart, m.queuedForReading]).toEqual([true, true, undefined]);
        up();
        await vi.waitFor(() => expect(w.runs[0]!.prompts).toHaveLength(1));
        await w.end();
    }, 20_000);

    it('a turn that Claude Code opens by itself makes the reading leave too', async () => {
        const w = await resting();
        w.host.prompt(w.atlas.id, 'Go on');
        w.runs[0]!.events.onTurnEnd?.(DONE);
        await vi.waitFor(() => expect(w.host.worksIn('claude', '/accounts/1')).toBe(false));
        void w.p.request(w.from, { manual: true });
        await vi.waitFor(() => expect(w.h.began).toEqual(['read 1']));
        expect(w.h.open['read 1']!.signal.aborted).toBe(false);
        w.runs[0]!.events.onUpdate?.({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'The build is done.' } } as never);
        await vi.waitFor(() => expect(w.h.open['read 1']!.signal.aborted).toBe(true));
        w.h.open['read 1']!.answer('30%'); w.h.open['read 1']!.left();
        await w.end();
    }, 20_000);

    it('the card says "Reading usage" from the switch on until it is read, and nothing where Genie does not read', async () => {
        let rest!: () => void, now = null as number | null;
        const rests = vi.fn(() => new Promise<void>((ok) => { rest = ok; }));
        const { w, p } = probes({ lastReadingAt: () => now });
        const asked = p.soon(studio, rests), twice = p.soon(studio, rests);
        await vi.waitFor(() => expect(rests).toHaveBeenCalledTimes(1));
        expect([p.state(ID), p.states()[ID], w.reads]).toEqual([{ state: 'reading' }, { state: 'reading' }, 0]);
        const snapshot = { offers: [], providers: accountsView([studio], [], { claude: ID }, {}, { usage: p.states() }) } as AccountsSnapshot;
        expect(renderToStaticMarkup(<AccountsSettings snapshot={snapshot} offerWindows="both" onSetOfferWindows={() => {}} onAct={async () => ({ ok: true })} now={T0} />)).toContain('Usage unknown · Reading usage…');
        rest();
        expect([await asked, await twice, w.reads, p.state(ID)]).toEqual(['read', 'read', 1, null]);
        // One read in the last 15 minutes is not read again, and says nothing.
        now = T0 - 60_000;
        const fresh = probes({ lastReadingAt: () => now });
        expect([await fresh.p.soon(studio, rests), rests.mock.calls.length, fresh.w.reads]).toEqual(['skipped', 1, 0]);
        // Nor is one whose reading costs.
        const paid = probes({ costs: async () => true });
        expect([await paid.p.soon(studio, rests), rests.mock.calls.length, paid.w.reads, paid.p.state(ID)]).toEqual(['skipped', 1, 0, null]);
    });

    it('an agent that begins a turn before it is read: it is not read, and the card is let go', async () => {
        let works = false;
        const { w, p } = probes({ inUse: () => works });
        expect([await p.soon(studio, async () => { works = true; }), w.reads, p.state(ID)]).toEqual(['skipped', 0, null]);
    });
});

describe('who is signed in is asked in one folder after another', () => {
    const more = ['c', 'd'].map((x): AccountRecord => ({ ...studio, id: `account_${x.repeat(32)}`, configDir: `/accounts/${x}`, identity: { name: null, email: `${x}@example.invalid`, plan: 'Max' } }));
    const live = () => {
        const w = { now: 0, most: 0, asked: [] as Array<string | null> };
        const l = new ClaudeAccountsLive({
            accounts: () => [studio, ...more], defaultDir: () => null, recordIdentity: async () => {}, changed: () => {},
            describe: async (dir) => { w.asked.push(dir); w.now += 1; w.most = Math.max(w.most, w.now); await new Promise((r) => setTimeout(r, 5)); w.now -= 1; return { signedIn: true, requestedConfigDir: dir, method: 'subscription', billing: 'subscription', loginExpiresAt: null, configDirectoryMatches: true } as never; },
        });
        return { w, l };
    };
    it('never in two at once', async () => {
        const { w, l } = live();
        await l.refresh();
        expect([w.most, w.asked]).toEqual([1, ['/accounts/studio', '/accounts/c', '/accounts/d']]);
        expect(Object.keys(l.view())).toHaveLength(3);
    });
    it('about one account, only in its folder', async () => {
        const { w, l } = live();
        expect([(await l.nowOf(more[1]!.id))?.signedIn, w.asked]).toEqual([true, ['/accounts/d']]);
        expect(l.view()[more[1]!.id]?.signedIn).toBe(true);
    });
});

describe('the log and the card', () => {
    it('a refused reading is in the log with Claude\'s own reason and how it ended, and nothing of whose it is', async () => {
        const s = standIn({}), l = leaves(), logs: string[] = [];
        s.signedOut();
        await expect(readClaudeUsageLogged(ID, s.options({ gone: l.gone }), (line) => { logs.push(line); })).rejects.toMatchObject({ code: 'authentication_failed' });
        await l.all();
        await vi.waitFor(() => expect(logs).toHaveLength(1));
        expect(logs[0]).toMatch(/^account usage: account_b{32}: not read \(authentication_failed\); Claude Code ended by itself after \d+\.\d s$/);
    }, 40_000);

    it('CONTROL: one that was read, and left by itself, is not in it', async () => {
        const s = standIn({}), l = leaves(), logs: string[] = [];
        await readClaudeUsageLogged(ID, s.options({ gone: l.gone }), (line) => { logs.push(line); });
        await l.all();
        await new Promise((r) => setTimeout(r, 50));
        expect(logs).toEqual([]);
    }, 40_000);

    it('the card says that Genie tries again, not that the sign-in is over', () => {
        expect(renderToStaticMarkup(<UsageReadAgain />)).toContain('Usage could not be read. Genie tries again in a few minutes.');
        const snapshot = { offers: [], providers: accountsView([studio], [], { claude: ID }, {}, { usage: { [ID]: { state: 'again', at: T0 } } }) } as AccountsSnapshot;
        const drawn = renderToStaticMarkup(<AccountsSettings snapshot={snapshot} offerWindows="both" onSetOfferWindows={() => {}} onAct={async () => ({ ok: true })} now={T0} />);
        expect(drawn.match(/data-account-usage-again/g)).toHaveLength(1);
        expect(drawn).not.toMatch(/refused this account|Sign in again/);
        // The panel's cards say it on the same line (Tynn #1591).
        expect(readFileSync('src/renderer/components/AccountsChip.tsx', 'utf8')).toContain('<UsageLine usage={account.usage} ');
        expect(renderToStaticMarkup(<UsageLine usage={{ state: 'again', at: T0 }} provider="claude" />).match(/data-account-usage-again/g)).toHaveLength(1);
    });
});

describe('genie-host', () => {
    const host = readFileSync('src/main/genie-host.ts', 'utf8').replace(/\r\n/g, '\n');
    it('gives every run of Claude Code in an account’s folder that folder', () => {
        const all = host.split('\n').filter((l) => l.includes('cliReadings.run(') && !/^\s*(\/\/|\*)/.test(l));
        // Codex's are not kept apart, and a program asked for its version is in nobody's folder: those two. The third is the
        // test turn on a cloud account (Tynn #752): nobody is signed in in its folder, so nothing is renewed there, and an agent's start
        // must not cut off a turn that is paid for. No other.
        const none = all.filter((l) => l.includes("cliReadings.run('codex', ") || l.includes('cliReading: (provider, read) => cliReadings.run(provider, read), providerHealth')
            || l.includes("turn: (run) => cliReadings.run('claude', run, undefined, false, READING_END_MS),"));
        expect(none).toHaveLength(3);
        const runs = all.filter((l) => !none.includes(l));
        expect(runs.length).toBeGreaterThanOrEqual(7);
        for (const line of runs) expect(line).toMatch(/readingFolder\(|turn: \(dir, ask, waitMs\) => cliReadings\.run\('claude', ask, dir, false, waitMs\)|turn: \(configDir, work\) => cliReadings\.run\('claude', work, configDir, false, FOLDER_WAIT_MS\)/);
        // Nobody asks who is signed in past the turn: only the one place that remembers the answer.
        expect(host.match(/realDescribeClaude\b/g)).toHaveLength(2);
        expect(host).toContain('ask: (dir) => realDescribeClaude(dir),');
    });
    it('nothing the person presses waits without a limit: Switch, Remove, Sign in, Check usage now', () => {
        expect(host).toContain('fresh ? await lives.nowOf(id) : (await lives.upToDate(60_000, Date.now(), MESSAGE_WAIT_MS))[id]');
        expect(host).toMatch(/signedInNow: \(account\) => [^\n]*describe: \(dir\) => whoSignedIn\.soon\(dir, MESSAGE_WAIT_MS\)/);
        expect(host).toContain('describe: (configDir) => whoSignedIn.inTurn(configDir, FOLDER_WAIT_MS),');
        expect(host).toMatch(/\.\.\.inItsFolder\(realClaudeLogin\(\(\) => realClaudeCliOptions\(\)\), \{\n\s+clear: \(configDir\) => cliReadings\.clear\('claude', configDir\),/);
        expect(host).toContain('cliReadings.run(account.provider, read, readingFolder(account), givesWay, givesWay ? Infinity : READING_END_MS)');
        // And Genie reads nothing where somebody is signing in.
        expect(host).toMatch(/inUse: \(account\) => \{[^\n]*claudeSignIns\.busy\(dir\)/);
    });
    it('a review is in its account’s folder as an agent is, and the account is read after it', () => {
        expect(host).toMatch(/run: \(provider, read\) => cliReadings\.run\(provider, \(reading\) => cliReadings\.working\(provider, \(\) => \(isAcpProvider\(provider\) \? readingFolder\(accounts\.activeFor\(provider\)\) : undefined\), reading, read\)\)\n\s+\.finally\(\(\) => \{ if \(provider === 'claude'\) readAtRest\(accounts\.activeFor\(provider\)\); \}\)/);
        expect(host).toMatch(/inUse: \(account\) => \{[^\n]*cliReadings\.works\('claude', dir\)/);
    });
    it('lets a start, a move, a Take Over and the agents of a restart wait for the folder, and a stop for the readings', () => {
        expect(host).toMatch(/launchWaits: \(account, ms\) => \{[^\n]*cliReadings\.wait\('claude', dir, ms\)/);
        expect(host).toMatch(/\n {8}folderFree,\n/);
        expect(host).toContain('folderFree: (record) => folderFree(accounts.activeFor(record.provider)),');
        expect(host).toMatch(/await turn\(record\.provider\);\n\s+await folderFree\(/);
        expect(host).toMatch(/cliReadings\.close\(QUIT_READING_MS\)/);
        // Told by the stop itself, so a review is kept as interrupted, not as ended by an update.
        expect(host).toMatch(/flowsService\.builtins\(\)\?\.quit\(\);\n[^\n]*\n\s+await Promise\.all\(\[/);
        expect(host).toMatch(/\}, \(\) => \{ if \(!shuttingDown\) sessionsForInbox\?\.launchUnblocked\(\); \}\);\n\s+\/\*\* The folder a run of Claude Code/);
    });
    it('reads beside no agent and no Take Over, and tries once more only for Claude Code', () => {
        expect(host).toMatch(/inUse: \(account\) => \{[^\n]*host\.worksIn\('claude', dir\) \|\| takeOverHost\.runsIn\(account\)/);
        // A switch and a launch ask once the agents there are at rest.
        expect(host).toMatch(/usageProbes\.soon\(account, \(\) => host\.atRestIn\('claude', dir\)\)/);
        expect(host.match(/readAtRest\(account\)/g)).toHaveLength(2);
        expect(host).toContain("onceMore: (account) => account.provider === 'claude' && !refusedSignIns.has(account.id),");
    });
});
