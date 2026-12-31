import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { warmLockIdentity } from '@particle-academy/prism-harness';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord, ProviderAccountHome } from '../src/core/accounts.js';
import { usageFailureWords } from '../src/core/usage-failure.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import { COOLING_MS, type DriverEvents, type SessionDriver } from '../src/core/session.js';
import { switchTargets } from '../src/core/switch-offer.js';
import { ThreadStore } from '../src/core/thread-store.js';
import { AccountsHost } from '../src/main/accounts-host.js';
import { accountsToOffer, claudeSignedInNow, codexAccountStates } from '../src/main/claude-accounts-live.js';
import { claudeAccountNamed, ClaudeSignIns, CODEX_SIGN_IN } from '../src/main/claude-sign-ins.js';
import { codexThreadIn } from '../src/main/codex-threads.js';
import { hostSignIns } from '../src/main/host-sign-ins.js';
import { LoginHost } from '../src/main/login-host.js';
import { realThreadInAccount, SessionHost, type DriverFor } from '../src/main/session-host.js';
import { TakeOverHost } from '../src/main/take-over-host.js';
import type { TerminalOptions } from '../src/main/terminal-host.js';

/**
 * SWITCHING CODEX ACCOUNTS (Tynn #1190, issue #860). Every Codex account is switched to as a Claude one is: nobody is signed out, each
 * agent goes on with its conversation on the active account and back, and what cannot go stays where it is and says why.
 */
const THREAD = '0199a7c2-3c8e-7f7a-9d61-1e0f2a3b4c5d';
const SECOND = `account_${'2'.repeat(32)}`, EARLIER = `account_${'3'.repeat(32)}`;
const src = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
let dir: string, main: string, own: string;
// As the host does before it takes work (genie-host.ts): on Windows the first write to any chat otherwise starts a PowerShell program
// that reads this machine's boot, and waits for it, 5 s on a test machine: longer than the first test here waits for its message.
beforeAll(async () => { await warmLockIdentity(); }, 30_000);
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'genie-1190s-'));
    main = join(dir, 'main'); own = join(dir, 'accounts', 'codex', SECOND);
    mkdirSync(main); mkdirSync(own, { recursive: true });
});
afterEach(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
const codex = (over: Partial<AccountRecord> = {}): AccountRecord => ({ id: 'account_legacy_codex', provider: 'codex', label: 'Main', labelEdited: true, home: main, legacy: true, identity: { name: null, email: 'first@example.invalid', plan: null }, createdAt: '2026-12-22T00:00:00Z', ...over });
const second = (over: Partial<AccountRecord> = {}): AccountRecord => codex({ id: SECOND, label: 'Second', legacy: false, identity: { name: null, email: 'second@example.invalid', plan: null }, configDir: own, ...over });
const earlier = (over: Partial<AccountRecord> = {}): AccountRecord => codex({ id: EARLIER, label: 'Earlier', legacy: false, identity: { name: null, email: 'earlier@example.invalid', plan: null }, ...over });

describe('whether an account can open a conversation', () => {
    const store = (home: string) => { const day = join(home, 'sessions', '2026', '12', '20'); mkdirSync(day, { recursive: true }); return day; };
    it('it is found by its file\'s name, in the main home and through the account\'s link', () => {
        writeFileSync(join(store(main), `rollout-2026-12-20T09-00-00-${THREAD}.jsonl`), '');
        mkdirSync(join(main, 'sessions', '2026', '12', '21'));
        symlinkSync(join(main, 'sessions'), join(own, 'sessions'), 'junction');
        expect([codexThreadIn(THREAD, main), codexThreadIn(THREAD.toUpperCase(), own)]).toEqual(['present', 'present']);
        expect(realThreadInAccount(THREAD, own, 'codex')).toBe('present');
    });
    it('not there, or only archived (Codex does not continue an archived one): absent', () => {
        store(main);
        mkdirSync(join(main, 'archived_sessions'));
        writeFileSync(join(main, 'archived_sessions', `rollout-2026-12-20T09-00-00-${THREAD}.jsonl`), '');
        expect(codexThreadIn(THREAD, main)).toBe('absent');
        expect(codexThreadIn(THREAD, own)).toBe('absent');
    });
    it('an id Genie cannot look for, or a store it cannot read: not known, never absent', () => {
        store(main);
        expect(codexThreadIn('sessions', main)).toBe('indeterminate');
        writeFileSync(join(own, 'sessions'), 'a file');
        expect(codexThreadIn(THREAD, own)).toBe('indeterminate');
    });
});

/** Ends every host. While the clock is faked it goes on: a write waiting for the thread's lock waits on it, and would wait for ever on a clock put away. */
const endHosts = async (hosts: SessionHost[]): Promise<void> => {
    const ended = (async () => { for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); } })();
    let on = true;
    void ended.catch(() => undefined).then(() => { on = false; });
    while (on && vi.isFakeTimers()) { await vi.advanceTimersByTimeAsync(50); await new Promise((r) => { setImmediate(r); }); }
    vi.useRealTimers();
    await ended;
};

describe('the active Codex account changes under a running agent', { timeout: 30_000 }, () => {
    const hosts: SessionHost[] = [];
    afterEach(() => endHosts(hosts));
    interface Run { account: string | undefined; resume: string | null; killed: boolean; prompts: unknown[]; events: DriverEvents; refuses?: boolean }
    function world(opts: { store?: () => 'present' | 'absent' | 'indeterminate'; ready?: (a: AccountRecord) => string | null; thread?: string | null; blocked?: () => string | null; failOn?: string; provider?: 'claude'; slowStop?: boolean } = {}) {
        const provider = opts.provider ?? 'codex', hooks: { onStop?: () => void } = {};
        let active = codex({ provider });
        const runs: Run[] = [], order: string[] = [];
        const whys: string[] = [];
        let processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }], kills = 0;
        const tree: ProcessTree = { snapshot: () => [...processes], killTree: (t) => { if (opts.slowStop && (kills += 1) === 1) return { killed: 0, refused: false }; const ids = new Set(t.map((p) => p.pid)); processes = processes.filter((p) => !ids.has(p.pid)); return { killed: t.length, refused: false }; } };
        const driverFor: DriverFor = (_agent, _cwd, resume, extras) => ({ events }) => {
            const pid = process.pid + 1_000_000 + runs.length + 1;
            let running = false;
            const r: Run = { account: extras?.account?.label, resume, killed: false, prompts: [], events };
            runs.push(r);
            const driver: SessionDriver = {
                start: () => { if (opts.failOn === r.account) throw new Error('Codex did not come up'); running = true; processes.push({ pid, ppid: process.pid, started: 3, name: 'codex-fixture' }); },
                prompt: (content) => { if (r.refuses) throw new Error('a turn is running'); r.prompts.push(content); }, cancel: () => Promise.resolve(),
                kill: () => { r.killed = true; order.push('stopped'); running = false; if (!opts.slowStop) processes = processes.filter((p) => p.pid !== pid); hooks.onStop?.(); },
                get running() { return running; }, get cliSessionId() { return THREAD; },
            };
            return driver;
        };
        const host = new SessionHost({
            userData: dir, driverFor, processTree: tree, stopGraceMs: 0, activeAccount: () => active, lifecycle: { spawned: () => {}, ended: () => {}, straggler: () => {}, starting: (_id, _run, why) => { whys.push(why); } },
            threadInAccount: (_id, _dir, provider) => { order.push(`asked ${provider}`); return opts.store?.() ?? 'present'; },
            ...(opts.ready ? { accountReady: (a) => { order.push(`ready ${a.label}`); return opts.ready!(a); } } : {}),
            ...(opts.blocked ? { launchBlocked: opts.blocked } : {}),
        });
        hosts.push(host);
        const record: AgentRecord = { ...agentRecord({ id: mintAgentId(), workspaceId: 'w', provider, name: 'atlas' }), threadId: opts.thread === undefined ? THREAD : opts.thread };
        const start = () => { expect(host.start(record, dir)).toEqual({ ok: true }); order.length = 0; };
        const switchTo = (a: AccountRecord) => { active = a; host.accountChanged(provider); };
        /** The same, and nobody waits for work (Tynn #1480): the person moves them now. */
        const moveTo = (a: AccountRecord) => { switchTo(a); host.moveNow(provider); };
        const notices = () => host.rowsFor(record.id).map((r) => r.event).filter((e) => e.kind === 'notice').map((e) => (e as { message: string }).message);
        const quiet = async () => { await new Promise((r) => setTimeout(r, 30)); await host.moved(); };
        return Object.assign(hooks, { host, record, runs, order, whys, start, switchTo, moveTo, notices, quiet });
    }

    it('an idle agent goes on with its conversation on the new account with its next work, and on the main one again after a switch back', async () => {
        const w = world();
        w.start();
        w.switchTo(second());
        await w.quiet();
        expect([w.runs.length, w.host.runningIn(own)]).toEqual([1, 0]);
        w.host.prompt(w.record.id, 'the first message', 'you');
        await vi.waitFor(() => expect(said(w.runs[1])).toContain('the first message'));
        await w.host.moved();
        expect(w.host.runningIn(own)).toBe(1);
        end(w.runs[1]!);
        w.switchTo(codex());
        await w.quiet();
        expect(w.runs).toHaveLength(2);
        w.host.prompt(w.record.id, 'the second message', 'you');
        await vi.waitFor(() => expect(said(w.runs[2])).toContain('the second message'));
        expect(w.runs.map((r) => [r.account, r.resume])).toEqual([['Main', THREAD], ['Second', THREAD], ['Main', THREAD]]);
        await w.host.moved();
        expect([w.runs[0]!.killed, w.runs[1]!.killed, w.runs[2]!.killed, w.host.runningIn(own)]).toEqual([true, true, false, 0]);
        // Each once, and to the run on the account it was sent for.
        const count = (text: string) => w.runs.map((r) => said(r).split(text).length - 1);
        expect([count('the first message'), count('the second message')]).toEqual([[0, 1, 0], [0, 0, 1]]);
    });

    it('a busy one finishes first, and until it moves the panel counts it as still on the old account; done, it moves with its next work', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const w = world();
        expect(w.host.runningOf('codex')).toBe(0);
        w.start();
        // Who a switch is for (Tynn #1205): the provider's agents running now.
        expect([w.host.runningOf('codex'), w.host.runningOf('claude')]).toEqual([1, 0]);
        expect(w.host.prompt(w.record.id, 'work', 'you')).toBe(true);
        w.switchTo(second());
        await vi.advanceTimersByTimeAsync(200);
        expect([w.runs.length, w.runs[0]!.killed]).toEqual([1, false]);
        expect(w.host.stillOn('codex')).toEqual([{ accountId: 'account_legacy_codex', label: 'Main', count: 1 }]);
        w.runs[0]!.events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: 'end_turn' });
        await vi.advanceTimersByTimeAsync(COOLING_MS + 5_000);
        expect(w.runs).toHaveLength(1);
        expect(w.host.stillOn('codex')).toEqual([{ accountId: 'account_legacy_codex', label: 'Main', count: 1, withWork: true }]);
        w.host.prompt(w.record.id, 'the next thing', 'you');
        await vi.waitFor(() => expect(w.runs).toHaveLength(2), WAIT);
        await vi.waitFor(() => expect(said(w.runs[1])).toContain('the next thing'), WAIT);
        expect(w.runs.map((r) => [r.account, r.resume])).toEqual([['Main', THREAD], ['Second', THREAD]]);
        expect(w.host.stillOn('codex')).toEqual([]);
    });

    /** One turn asked for and ended, on a faked clock: the agent is in Cooling (COOLING_MS). */
    const spoken = async (w: ReturnType<typeof world>) => { w.start(); expect(w.host.prompt(w.record.id, 'work', 'you')).toBe(true); end(w.runs[0]!); await vi.advanceTimersByTimeAsync(100); };
    const end = (r: Run) => { r.events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: 'end_turn' }); };
    const said = (r: Run | undefined) => JSON.stringify(r?.prompts ?? []);
    /**
     * Waits for the event itself. What was sent goes through the agent's record on disk (written, then read by the new run), and that takes
     * as long as the machine takes: the faked clock goes on at the pace of the real one meanwhile, and 10 s is less than Cooling (15 s).
     */
    const WAIT = { timeout: 10_000, interval: 10 };
    const arrives = (run: () => Run | undefined, text: string) => vi.waitFor(() => expect(said(run())).toContain(text), WAIT);
    const FAKE: Parameters<typeof vi.useFakeTimers>[0] = { toFake: ['setTimeout', 'clearTimeout'] };

    it('a message right after the switch, the last turn only just over, goes to the new account; and back again', async () => {
        vi.useFakeTimers(FAKE);
        const w = world();
        await spoken(w);
        w.switchTo(second());
        // In the same moment as the switch, before anything of the move has run.
        expect(w.host.promptWith(w.record.id, 'after the switch', [], 'you')).toEqual({ ok: true });
        await arrives(() => w.runs[1], 'after the switch');
        expect([w.runs.map((r) => r.account), said(w.runs[0]).includes('after the switch'), said(w.runs[1]).includes('after the switch')]).toEqual([['Main', 'Second'], false, true]);
        end(w.runs[1]!); await vi.advanceTimersByTimeAsync(100);
        w.switchTo(codex());
        expect(w.host.promptWith(w.record.id, 'and back', [], 'you')).toEqual({ ok: true });
        await arrives(() => w.runs[2], 'and back');
        expect([w.runs.map((r) => r.account), said(w.runs[1]).includes('and back'), said(w.runs[2]).includes('and back')]).toEqual([['Main', 'Second', 'Main'], false, true]);
    });

    it('nothing said: it stays; and Codex takes nothing mid-turn, so its next work moves it at once and does not wait out Cooling', async () => {
        vi.useFakeTimers(FAKE);
        const w = world();
        await spoken(w);
        w.switchTo(second());
        await vi.advanceTimersByTimeAsync(2_000);
        expect(w.runs).toHaveLength(1);
        w.host.prompt(w.record.id, 'the next thing', 'you');
        // Cooling is 15 seconds from the turn's end.
        for (let t = 0; t < 5_000 && w.runs.length < 2; t += 50) { await vi.advanceTimersByTimeAsync(50); await new Promise((r) => { setImmediate(r); }); }
        expect(w.runs.map((r) => r.account)).toEqual(['Main', 'Second']);
    });

    it.each([['has just ended', false], ['is still ending', true]] as const)('a message while the old run %s is kept, and the move\'s own run gets it once', async (_when, slowStop) => {
        vi.useFakeTimers(FAKE);
        const w = world({ slowStop });
        await spoken(w);
        let kept: unknown = null;
        // As the composer sends it (start-on-demand.ts): an agent with no session is started first, and a refusal sends nothing.
        w.onStop = () => { delete w.onStop; queueMicrotask(() => { const up = w.host.start(w.record, dir); kept = up.ok ? w.host.promptWith(w.record.id, 'in between', [], 'you') : up; }); };
        w.moveTo(second());
        await arrives(() => w.runs[1], 'in between');
        expect(await kept).toEqual({ ok: true });
        expect(said(w.runs[1]).split('in between')).toHaveLength(2);
        expect(said(w.runs[0])).not.toContain('in between');
        // One new run, and the move's: a start asked for meanwhile makes none of its own, and is not refused.
        expect([w.whys, w.runs.length, w.host.refusals.get(w.record.id)]).toEqual([['start', 'account-move'], 2, undefined]);
    });

    it('a switch while a turn runs: the turn ends where it is, and what was sent behind it goes to the new account', async () => {
        vi.useFakeTimers(FAKE);
        const w = world();
        w.start();
        w.host.prompt(w.record.id, 'work', 'you');
        w.runs[0]!.refuses = true; // Codex takes no second prompt in a turn.
        w.switchTo(second());
        expect(w.host.promptWith(w.record.id, 'behind it', [], 'you')).toEqual({ ok: true });
        await vi.advanceTimersByTimeAsync(500);
        expect([w.runs.length, w.runs[0]!.killed]).toEqual([1, false]);
        w.runs[0]!.refuses = false; end(w.runs[0]!);
        await arrives(() => w.runs[1], 'behind it');
        expect([said(w.runs[0]).includes('behind it'), said(w.runs[1]).split('behind it').length]).toEqual([false, 2]);
    });

    it.each(['stopped', 'failed'] as const)('a message to an agent whose last turn was %s goes to the new account too', async (how) => {
        vi.useFakeTimers(FAKE);
        const w = world();
        w.start();
        w.host.prompt(w.record.id, 'work', 'you');
        w.runs[0]!.events.onTurnEnd?.(how === 'failed' ? { stopReason: 'end_turn', isError: true, raw: 'broke' } : { stopReason: 'cancelled', isError: false, raw: 'cancelled' });
        w.switchTo(second());
        await vi.advanceTimersByTimeAsync(200);
        w.host.promptWith(w.record.id, 'go on', [], 'you');
        await arrives(() => w.runs[1], 'go on');
        expect([said(w.runs[0]).includes('go on'), said(w.runs[1]).includes('go on')]).toEqual([false, true]);
    });

    it('a slow read of the agent\'s record: the message waits for it, however long, and then goes once', async () => {
        vi.useFakeTimers(FAKE);
        const w = world();
        w.start();
        w.host.prompt(w.record.id, 'work', 'you');
        w.runs[0]!.events.onTurnEnd?.({ stopReason: 'end_turn', isError: true, raw: 'broke' });
        w.switchTo(second());
        await vi.advanceTimersByTimeAsync(200);
        let read!: () => void, asked = 0;
        const held = new Promise<void>((r) => { read = r; }), real = ThreadStore.prototype.activeLinesFromEnd;
        const spy = vi.spyOn(ThreadStore.prototype, 'activeLinesFromEnd').mockImplementation(async function* (this: ThreadStore, key: string) { asked += 1; await held; yield* real.call(this, key); });
        try {
            w.host.promptWith(w.record.id, 'go on', [], 'you');
            await vi.waitFor(() => expect([w.runs.length, asked > 0]).toEqual([2, true]), WAIT);
            for (let i = 0; i < 500; i += 1) { await vi.advanceTimersByTimeAsync(20); await new Promise((r) => { setImmediate(r); }); }
            expect([said(w.runs[0]).includes('go on'), said(w.runs[1]).includes('go on')]).toEqual([false, false]);
            read();
            await arrives(() => w.runs[1], 'go on');
            expect([said(w.runs[0]).includes('go on'), said(w.runs[1]).split('go on').length]).toEqual([false, 2]);
        } finally { read(); spy.mockRestore(); }
    });

    it('an agent that does not move is still spoken to where it is: nothing waits for a move that does not come', async () => {
        vi.useFakeTimers(FAKE);
        const w = world({ store: () => 'indeterminate' });
        await spoken(w);
        w.switchTo(second());
        w.host.promptWith(w.record.id, 'still here', [], 'you');
        await arrives(() => w.runs[0], 'still here');
        expect([w.runs.length, said(w.runs[0]).split('still here').length]).toEqual([1, 2]);
        expect(w.notices().some((m) => m.includes('keeps running on Main'))).toBe(true);
        // The same when a switch back comes before the move.
        const b = world();
        await spoken(b);
        b.switchTo(second());
        b.host.promptWith(b.record.id, 'never mind', [], 'you');
        b.switchTo(codex());
        await arrives(() => b.runs[0], 'never mind');
        expect([b.runs.length, said(b.runs[0]).split('never mind').length]).toEqual([1, 2]);
    });

    it('Claude: the message waits for Cooling, in which Claude may still start on what it took mid-turn, and then goes to the new account', async () => {
        vi.useFakeTimers(FAKE);
        const w = world({ provider: 'claude' });
        await spoken(w);
        w.switchTo(second({ provider: 'claude' }));
        expect(w.host.promptWith(w.record.id, 'after the switch', [], 'you')).toEqual({ ok: true });
        await vi.advanceTimersByTimeAsync(COOLING_MS - 2_000);
        expect([w.runs.length, said(w.runs[0]).includes('after the switch')]).toEqual([1, false]);
        await vi.advanceTimersByTimeAsync(3_000);
        await arrives(() => w.runs[1], 'after the switch');
        expect([w.runs.map((r) => r.account), said(w.runs[0]).includes('after the switch'), said(w.runs[1]).split('after the switch').length]).toEqual([['Main', 'Second'], false, 2]);
    });

    it('a conversation Genie could not look for: the agent is not stopped, and the person sees why', async () => {
        const w = world({ store: () => 'indeterminate' });
        w.start();
        w.moveTo(second());
        await vi.waitFor(() => expect(w.notices()).toHaveLength(1));
        await w.quiet();
        expect([w.runs.length, w.runs[0]!.killed, w.host.probe(w.record.id)?.running]).toEqual([1, false, true]);
        expect(w.order).toEqual(['asked codex']);
        expect(w.notices()[0]).toMatch(/^The active Codex account is Second now, but this agent keeps running on Main: /);
        expect(w.host.stillOn('codex')).toMatchObject([{ label: 'Main', count: 1, stays: 'Genie could not look for its chat on this computer' }]);
    });

    it('a conversation that is gone from the machine holds nothing back: it goes on there on a new one (Tynn #1244)', async () => {
        let there: 'present' | 'absent' = 'present';
        const w = world({ store: () => there });
        w.start();
        there = 'absent';
        w.moveTo(second());
        await vi.waitFor(() => expect(w.runs).toHaveLength(2));
        expect(w.runs.map((r) => [r.account, r.resume])).toEqual([['Main', THREAD], ['Second', null]]);
        await w.quiet();
        expect(w.host.stillOn('codex')).toEqual([]);
    });

    it('an account that cannot share the conversations: asked before anything is stopped, a forced and a fresh restart too', async () => {
        const w = world({ ready: (a) => (a.configDir === undefined ? null : 'Second: refused') });
        w.start();
        w.moveTo(second());
        await vi.waitFor(() => expect(w.notices()).toHaveLength(1));
        expect(w.host.stillOn('codex')).toMatchObject([{ label: 'Main', count: 1, stays: 'the folder of Second does not lead to the chats on this computer' }]);
        expect(w.notices()[0]).toContain('Switch to another Codex account');
        w.host.moveNow('codex', undefined, { fresh: true });
        await w.quiet();
        expect([w.runs.length, w.runs[0]!.killed]).toEqual([1, false]);
        expect(w.order).not.toContain('stopped');
        // Not asked to be left there for good: another switch asks again.
        w.switchTo(codex());
        await w.quiet();
        expect(w.host.stillOn('codex')).toEqual([]);
    });

    it('its links are made again before the conversation is looked for through them', async () => {
        const w = world({ ready: () => null });
        w.start();
        w.moveTo(second());
        await vi.waitFor(() => expect(w.runs).toHaveLength(2));
        expect(w.order.slice(0, 3)).toEqual(['ready Second', 'asked codex', 'stopped']);
    });

    it('an agent nobody has spoken to has no conversation to lose: it starts on the new account', async () => {
        const w = world({ store: () => 'absent', thread: null });
        w.start();
        w.moveTo(second());
        await vi.waitFor(() => expect(w.runs).toHaveLength(2));
        expect(w.runs[1]).toMatchObject({ account: 'Second', resume: null });
    });

    it('one that could not start there is back on the main account, on its conversation', async () => {
        const w = world({ failOn: 'Second' });
        w.start();
        w.switchTo(second());
        w.host.promptWith(w.record.id, 'on the way', [], 'you');
        // What was on its way there goes to the run that came back, and does not send it off again.
        await arrives(() => w.runs[2], 'on the way');
        await w.quiet();
        expect(w.runs).toHaveLength(3);
        expect(w.runs[2]).toMatchObject({ account: 'Main', resume: THREAD });
        await vi.waitFor(() => expect(w.notices().some((m) => m.includes('keeps running on Main'))).toBe(true));
    });

    it('a move that waited for the account\'s sign-in goes when that is over', async () => {
        let signingIn: string | null = null;
        const w = world({ blocked: () => signingIn });
        w.start();
        w.host.prompt(w.record.id, 'work', 'you');
        w.runs[0]!.events.onUpdate?.({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Looking' } });
        signingIn = 'signing in';
        w.switchTo(second());
        await w.quiet();
        expect(w.runs).toHaveLength(1);
        signingIn = null;
        w.host.launchUnblocked();
        await vi.waitFor(() => expect(w.runs).toHaveLength(2));
        expect(w.runs[1]!.account).toBe('Second');
    });
});

describe('who is signed in, for each account', () => {
    const states = async (accounts: AccountRecord[], answers: Record<string, unknown>) => {
        const asked: Array<string | null> = [], recorded: string[] = [];
        const view = await codexAccountStates({ accounts: () => accounts, recordIdentity: async (id) => { recorded.push(id); },
            describe: async (home) => { asked.push(home); const a = answers[home ?? 'main']; if (a === undefined) throw new Error('no answer'); return a as { signedIn: boolean }; } });
        return { asked, recorded, says: Object.fromEntries(Object.entries(view).map(([id, v]) => [id, [v.signedIn, v.check.state]])), view };
    };
    it('each folder is asked for its own; the main home once, and an earlier account of it is signed out', async () => {
        const s = await states([codex(), earlier(), second({ identity: { name: null, email: null, plan: null } })], { main: { signedIn: true, email: 'First@example.invalid' }, [own]: { signedIn: true, email: 'second@example.invalid', subscriptionType: 'plus' } });
        expect(s.asked.sort()).toEqual([null, own].sort());
        expect(s.says).toEqual({ account_legacy_codex: [true, 'ready'], [EARLIER]: [false, 'signedOut'], [SECOND]: [true, 'ready'] });
        expect([s.recorded, s.view[SECOND]!.plan]).toEqual([[SECOND], 'plus']);
    });
    it('nobody in the main home: all of its accounts are signed out', async () => {
        expect((await states([codex(), earlier()], { main: { signedIn: false } })).says).toEqual({ account_legacy_codex: [false, 'signedOut'], [EARLIER]: [false, 'signedOut'] });
    });
    it('an answer that names nobody (an API key) is the main home\'s one account; with two, nobody is guessed', async () => {
        expect((await states([codex()], { main: { signedIn: true } })).says).toEqual({ account_legacy_codex: [true, 'ready'] });
        expect((await states([codex(), earlier()], { main: { signedIn: true } })).says).toEqual({});
        const now = (a: AccountRecord, book: AccountRecord[]) => claudeSignedInNow(a, { accounts: () => book, defaultDir: () => null, describe: async () => ({ signedIn: true }) });
        expect([await now(codex(), [codex()]), await now(codex(), [codex(), earlier()])]).toEqual([true, null]);
    });
    it('a Codex that does not answer says nothing', async () => {
        expect((await states([codex(), second()], {})).says).toEqual({});
    });
    it('issue #860: an offer never names a Codex account that is signed out', async () => {
        const book = [codex(), earlier(), second()];
        const { view } = await states(book, { main: { signedIn: false }, [own]: { signedIn: true, subscriptionType: 'plus' } });
        const from = { provider: 'codex', accountId: 'account_legacy_codex', window: '7d', leftPct: 2 };
        expect(switchTargets(from, [], accountsToOffer(book, { claude: {}, codex: view })).map((t) => t.label)).toEqual(['Second']);
        // Not asked yet is not known, so nobody is offered.
        expect(switchTargets(from, [], accountsToOffer(book, { claude: {}, codex: {} }))).toEqual([]);
    });
});

describe('signing in an account of the main home', () => {
    const rig = (signedIn: boolean | null, signIn: () => Promise<{ signedIn: boolean }> = async () => { await new Promise((r) => setTimeout(r, 20)); return { signedIn: true }; }) => {
        const book = new Map<string, AccountRecord>([codex(), earlier()].map((a) => [a.id, a]));
        let active = 'account_legacy_codex';
        const logins: string[] = [], logouts: string[] = [];
        const s = new ClaudeSignIns({
            cli: CODEX_SIGN_IN, get: (id) => book.get(id) ?? null, activeId: () => active,
            addClaude: async ({ label }) => { const a = second({ label: label ?? 'none' }); book.set(a.id, a); return a; },
            setActive: async (id) => { active = id; }, activated: () => {}, recordIdentity: async () => {}, forget: async (id) => { book.delete(id); }, removeDir: () => ({ ok: true }), open: async () => {}, changed: () => {}, tell: () => {}, platform: 'linux',
            login: async (home) => { logins.push(home); return signIn(); }, logout: async (home) => { logouts.push(home); }, describe: async () => ({ signedIn: false }), inUse: () => 0, payment: async () => ({ payment: 'subscription', billedTo: null }), agents: () => 0,
            signedInNow: async () => signedIn, prepare: () => {}, ended: () => {}, signedInActive: () => {}, signedIn: () => {},
        });
        return { s, book, logins, logouts, active: () => active };
    };
    it('signed out: a folder of its own, its name kept, active once in, and nobody signed out', async () => {
        const r = rig(false);
        expect(await r.s.switchTo(EARLIER)).toEqual({ ok: true });
        await vi.waitFor(() => expect(r.active()).toBe(SECOND));
        await vi.waitFor(() => expect(r.book.has(EARLIER)).toBe(false));
        expect([...r.book.values()].map((a) => [a.label, a.configDir ?? null])).toEqual([['Main', null], ['Earlier', own]]);
        expect([r.logins, r.logouts]).toEqual([[own], []]);
    });
    it('signed in already, or Codex could not say: nothing is made and its entry stays', async () => {
        const there = rig(true);
        expect(await there.s.signIn('account_legacy_codex')).toEqual({ ok: false, reason: 'Main is signed in already.' });
        const unknown = rig(null);
        expect(await unknown.s.signIn(EARLIER)).toEqual({ ok: false, reason: 'Genie could not ask Codex whether Earlier is signed in. Try again in a moment.' });
        expect([there.book.size, unknown.book.size, there.logins, unknown.logins]).toEqual([2, 2, [], []]);
    });
    it('a sign-in under way says it is Codex\'s, so only Codex\'s menu shows it', async () => {
        let finish!: (v: { signedIn: boolean }) => void;
        const r = rig(false, () => new Promise((done) => { finish = done; }));
        expect(await r.s.useAnother('subscription', undefined, { label: 'Third' })).toEqual({ ok: true });
        await vi.waitFor(() => expect(r.logins).toEqual([own]));
        expect(r.s.view()).toEqual([{ accountId: SECOND, label: 'Third', state: 'browser', provider: 'codex' }]);
        finish({ signedIn: true });
        await vi.waitFor(() => expect(r.s.view()).toEqual([]));
    });
    it('one that failed says so too', async () => {
        const r = rig(false, async () => { throw new Error('no answer'); });
        await r.s.useAnother('subscription', undefined, { label: 'Third' });
        await vi.waitFor(() => expect(r.s.failures()).toMatchObject([{ provider: 'codex', label: 'Third' }]));
    });
    it('an account is named by its email or its label, among its provider\'s', () => {
        const all = [codex(), earlier(), codex({ id: 'c', provider: 'claude', label: 'Earlier' })];
        expect([claudeAccountNamed(all, 'Earlier', 'codex'), claudeAccountNamed(all, 'first@example.invalid', 'codex'), claudeAccountNamed(all, 'Earlier')].map((a) => (a as AccountRecord | null)?.id)).toEqual([EARLIER, 'account_legacy_codex', 'c']);
    });
});

it('who is signed in to the main home, read late, never takes the place of the account switched to', async () => {
    const book = await AccountsHost.open({ root: join(dir, 'genie'), legacyHomes: { claude: join(dir, 'claude'), codex: main } });
    await book.recordSignedIn('codex', { name: null, email: 'first@example.invalid', plan: null });
    const added = await book.addCodex({ label: 'Second' });
    await book.setActive('codex', added.id);
    await book.recordSignedIn('codex', { name: null, email: 'First@example.invalid', plan: 'pro' });
    expect(book.activeFor('codex').id).toBe(added.id);
    // What it read is kept, and with a main-home account active it is still who is signed in.
    expect(book.get('account_legacy_codex')!.identity.plan).toBe('pro');
    await book.setActive('codex', 'account_legacy_codex');
    await book.recordSignedIn('codex', { name: null, email: 'other@example.invalid', plan: null });
    expect(book.activeFor('codex').identity.email).toBe('other@example.invalid');
});

describe('nothing signs the main account out any more', () => {
    const rig = (answer: { ok: true } | { ok: false; reason: string } | null) => {
        const asked: unknown[][] = [], terminal = vi.fn(() => ({ ok: true as const, terminalId: 't1' }));
        const api = hostSignIns({ login: terminal, providerOf: () => 'codex', cancel: () => {}, openWindow: () => true, codexBrowser: async (choose: string | undefined, _ctx: unknown, switching: boolean) => { asked.push([choose, switching]); return answer; } } as never);
        return { api, asked, terminal };
    };
    it('an agent\'s Log in and a switch go to the browser sign-in', async () => {
        const r = rig({ ok: true });
        for (const a of [await r.api.providerLogin('agent_a'), await r.api.switchAccount('codex', 'Second'), await r.api.switchAccount('codex', undefined)]) expect(a).toEqual({ ok: true, browser: true });
        expect(r.asked).toEqual([[undefined, false], ['Second', true], [undefined, true]]);
        expect(r.terminal).not.toHaveBeenCalled();
    });
    it('the main account\'s own Log in is still Codex\'s, in a terminal; a switch never is', async () => {
        const r = rig(null);
        expect(await r.api.providerLogin('agent_a')).toMatchObject({ ok: true, terminalId: 't1' });
        expect((await r.api.switchAccount('codex', 'Second')).ok).toBe(false);
        expect(r.terminal).toHaveBeenCalledTimes(1);
        const refused = rig({ ok: false, reason: 'no' });
        expect(await refused.api.switchAccount('codex', 'Second')).toEqual({ ok: false, reason: 'no' });
    });
    it('no terminal signs in for an account with a folder of its own: it would be the main home that is signed in', () => {
        const opened: string[] = [];
        const login = (account: ProviderAccountHome & { configDir?: string }) => new LoginHost({ scratch: () => dir, openWindow: () => {}, runStatus: async () => 0, onSignedIn: () => {}, accountFor: () => account,
            terminals: { open: (o: { command?: string }) => { opened.push(o.command ?? ''); return { id: 't1' }; }, close: () => true, onExit: () => () => {} } as never }).start('codex');
        expect(login(second()).ok).toBe(false);
        expect(opened).toEqual([]);
        expect(login(codex()).ok).toBe(true);
        expect(opened).toEqual(['codex login']);
    });
    it('no command of Genie\'s logs Codex out but the one for an account\'s own folder', () => {
        const files = (at: string): string[] => readdirSync(at, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(at, e.name)) : /\.ts$/.test(e.name) ? [join(at, e.name)] : []));
        const code = (path: string) => src(path).split('\n').filter((l) => !/^\s*(\/\/|\/?\*)/.test(l)).join('\n');
        expect(files('src/main').filter((f) => /logout &&|\blogout'\]/.test(code(f))).map((f) => f.replaceAll('\\', '/'))).toEqual(['src/main/codex-accounts.ts']);
    });
});

describe('Take Over on the active Codex account', () => {
    const world = (account: AccountRecord, prepare?: () => string | null) => {
        const opened: TerminalOptions[] = [], prepared: string[] = [];
        const host = new TakeOverHost({ accountFor: () => account, openWindow: () => {}, prepareAccount: (_r, cwd) => { prepared.push(cwd); return prepare?.() ?? null; },
            terminals: { open: ((o: TerminalOptions) => { opened.push(o); return { id: `t${opened.length}` }; }) as never, close: (() => true) as never, onData: () => () => {}, onExit: () => () => {} } });
        const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'codex', name: 'atlas' });
        return { host, opened, prepared, start: () => host.start(record, '/work', 'codex') };
    };
    it('opens in the account\'s folder, made ready first, and holds it', () => {
        const w = world(second());
        expect(w.start()).toMatchObject({ ok: true });
        expect(w.opened[0]!.env).toEqual({ CODEX_HOME: own });
        expect([w.prepared, w.host.openIn(own)]).toEqual([['/work'], 1]);
    });
    it('a folder that cannot be made ready: nothing opens, and it says why', () => {
        const w = world(second(), () => 'Second: refused');
        expect(w.start()).toEqual({ ok: false, reason: 'Second: refused' });
        expect([w.opened, w.host.openIn(own)]).toEqual([[], 0]);
    });
    it('the main account opens as it always did', () => {
        const w = world(codex());
        expect(w.start()).toMatchObject({ ok: true });
        expect([w.opened[0]!.env, w.prepared]).toEqual([undefined, []]);
    });
});

it('a usage that could not be read is said in Codex\'s name', () => {
    for (const code of ['timeout', 'ended', 'cannot-ask', 'no-reading', 'who-unknown', 'home-other-account', 'signed-out', 'whatever']) {
        const { words, next } = usageFailureWords(code, 'codex');
        expect(`${words} ${next}`, code).not.toMatch(/Claude/);
        expect(`${words}`, code).toMatch(/Codex|This account/);
    }
    expect(usageFailureWords('signed-out').words).toContain('Claude Code');
});

it('the host is wired to it', () => {
    const host = src('src/main/genie-host.ts');
    expect(host).toMatch(/known: accountsToSwitchTo/);
    expect(host).toMatch(/accountsToOffer\(accounts\.list\(\), \{ claude: claudeLive\.view\(\), codex: codexLive\.view\(\) \}\)/);
    expect(host).toMatch(/\{ \.\.\.claudeLive\.current\(20_000\), \.\.\.codexLive\.current\(60_000\) \}/);
    expect(host).toMatch(/codexBrowser: \(choose, context, switching\) => codexSignInFor\(choose, context, switching\)/);
    // Take Over: ready again before every start, and trusted there as an agent's start is.
    expect(host).toMatch(/prepareAccount: \(record, cwd\) => \{[\s\S]{0,300}accountStartRefusal\(account, [^\n]*\n\s*if \(refused !== null\) return refused;[\s\S]{0,200}trustForLaunch\(account, cwd\)/);
    expect(host).toMatch(/takeOverSignInWords\(accounts\.activeFor\(record\.provider\), \(dir\) => claudeSignIns\.busy\(dir\) \|\| codexSignIns\.busy\(dir\)\)/);
    // The main account's usage is read in the main home, and only while it is the one signed in there.
    expect(host).toMatch(/readCodexUsage\(account\.configDir \?\? legacyProviderHomes\(\)\.codex/);
    // Doctor's agent starts on the same accounts, under the same rule.
    expect(src('src/main/doctor-run.ts')).toMatch(/accountReady: \(account\) => accountStartRefusal\(account, \(dir\) => book\.prepareCodexDir\(dir\)\)/);
    expect(existsSync('src/main/account-switch-host.ts')).toBe(false);
});
