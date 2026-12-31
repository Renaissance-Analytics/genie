// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountLine, moveWhen, switchingWords, type MoveState } from '../src/core/account-move.js';
import { accountsActionOf, type AccountsAction, type AccountsActResult } from '../src/core/account-settings.js';
import { accountsView } from '../src/core/accounts-view.js';
import { whenActiveOut, type AccountRoom, type ActiveOutView } from '../src/core/active-out.js';
import { BackgroundCount } from '../src/core/background-count.js';
import { LIMIT_DANGER_LEFT_PCT, type Headroom } from '../src/core/headroom.js';
import type { StreamEvent } from '../src/core/stream-event.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import { BACK_SAID_MS, followWords, limitName, RESET_GRACE_MS, SwitchBackService, type Follower, type WayBack } from '../src/core/switch-back.js';
import { SWITCH_OFFER_LEFT_PCT } from '../src/core/switch-offer.js';
import { PROBE_STALE_MS } from '../src/core/usage-probe.js';
import { AccountsChip } from '../src/renderer/components/AccountsChip.js';
import { ChatFlyout, type ChatThread } from '../src/renderer/components/ChatFlyout.js';

/**
 * BACK TO AN ACCOUNT ONCE ITS LIMIT HAS RESET (Tynn #1428; the owner: "genie needs to switch back to accounts when their 5hr rate limit
 * clears"). What decides it, what it says and where it is pressed; how agents follow is in switch-back-moves-1428.test.ts.
 */
const NOW = Date.UTC(2026, 10, 27, 12, 0, 0), MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
type W = readonly [window: string, leftPct: number, resetsAtMs: number];
const room = (...ws: W[]): Headroom => {
    const windows = ws.map(([window, leftPct, resetsAtMs]) => ({ window, usedPct: 100 - leftPct, leftPct, resetsAtMs, over: false }));
    const { window, leftPct, resetsAtMs } = windows[0]!;
    return { plan: null, window, leftPct, resetsAtMs, over: false, windows };
};
type Known = { id: string; provider: string; label: string; signedIn?: boolean | null; payment?: 'subscription' | 'perUse' | 'unknown' };
const RESET = NOW + 2 * HOUR, WEEK = NOW + 3 * DAY;

function world(options: { choice?: 'ask' | 'switch'; saved?: unknown; at?: number; active?: string } = {}) {
    const w = {
        now: options.at ?? NOW, active: options.active ?? 'a', choice: options.choice ?? 'switch' as 'ask' | 'switch',
        known: ['a', 'b', 'c'].map((id, i): Known => ({ id, provider: 'claude', label: `Account ${i + 1}`, signedIn: true, payment: 'subscription' })),
        readings: new Map<string, { room: Headroom; at: number | null }>([['a', { room: room(['5h', 0, RESET], ['7d', 60, WEEK]), at: NOW }]]),
        refusedUntil: null as number | null, refuses: null as string | null,
        saved: (options.saved ?? []) as readonly WayBack[], read: [] as number[], backs: [] as string[], changes: 0,
        timer: null as { run: () => void; at: number } | null,
    };
    const s = new SwitchBackService({
        load: () => JSON.parse(JSON.stringify(w.saved)), save: (e) => { w.saved = e; }, now: () => w.now,
        later: (run, ms) => { const t = { run, at: w.now + ms }; w.timer = t; return () => { if (w.timer === t) w.timer = null; }; },
        known: () => w.known, activeId: () => w.active, reading: (id) => w.readings.get(id) ?? null,
        refusedUntil: () => w.refusedUntil, choice: () => w.choice,
        readUsage: (id) => { expect(id).toBe('a'); w.read.push(w.now); },
        switchBack: async (id, words) => { w.backs.push(`${id}: ${words}`); if (w.refuses !== null) return { ok: false, reason: w.refuses }; w.active = id; return { ok: true }; },
        changed: () => { w.changes += 1; },
    });
    const go = (id: string) => async () => { w.active = id; return { ok: true }; };
    /** Time goes on, and the service's own timers with it. */
    const until = async (to: number) => {
        while (w.timer && w.timer.at <= to) { const t = w.timer; w.timer = null; w.now = Math.max(w.now, t.at); t.run(); await Promise.resolve(); await Promise.resolve(); }
        w.now = to;
        await new Promise((r) => { setTimeout(r, 0); });
    };
    const reads = async (...ws: W[]) => { w.readings.set('a', { room: room(...ws), at: w.now }); s.check(); await new Promise((r) => { setTimeout(r, 0); }); };
    const words = () => s.view('claude')?.words ?? null;
    return { w, s, go, until, reads, words };
}
const FRESH: W[] = [['5h', 98, RESET + 5 * HOUR], ['7d', 60, WEEK]];

describe('on "switch"', () => {
    it('the account left for its 5-hour limit is the active one again after the reset, without a click, on one new reading', async () => {
        const { w, s, go, until, reads, words } = world();
        await s.leave('claude', 'b', go('b'));
        await until(RESET + RESET_GRACE_MS - 1);
        expect([w.read, w.backs, w.active]).toEqual([[], [], 'b']);
        await until(RESET + 10 * MIN);
        expect([w.read, w.backs]).toEqual([[RESET + RESET_GRACE_MS], []]);
        await reads(...FRESH);
        expect([w.active, w.backs, w.saved]).toEqual(['a', ['a: Back on Account 1: its 5-hour limit has reset.'], []]);
        expect(words()).toBe('Back on Account 1: its 5-hour limit has reset.');
        // Once: nothing is left to go back to.
        await until(RESET + 2 * DAY);
        expect([w.backs.length, w.read.length, words()]).toEqual([1, 1, null]);
    });

    it('also after Genie was restarted in between, before the reset and after it', async () => {
        for (const at of [NOW + HOUR, RESET + HOUR]) {
            const before = world();
            await before.s.leave('claude', 'b', before.go('b'));
            const { w, s, until, reads } = world({ saved: before.w.saved, active: 'b', at });
            // The board comes back with no time of its own.
            w.readings.set('a', { room: room(['5h', 0, RESET]), at: null });
            s.check();
            await until(Math.max(at, RESET + MIN));
            expect(w.read).toHaveLength(1);
            await reads(...FRESH);
            expect(w.active).toBe('a');
        }
    });

    it('a reading from before the reset, or one that still has the old window, is never taken for room', async () => {
        const { w, s, go, until, reads } = world();
        await s.leave('claude', 'b', go('b'));
        w.now = RESET - MIN;
        await reads(...FRESH);
        expect(w.backs).toEqual([]);
        await until(RESET + MIN);
        await reads(['5h', 0, RESET], ['7d', 60, WEEK]);
        expect(w.backs).toEqual([]);
        // Asked again after 15 minutes, and not before.
        await until(RESET + RESET_GRACE_MS + PROBE_STALE_MS - 1);
        expect(w.read).toHaveLength(1);
        await until(RESET + RESET_GRACE_MS + PROBE_STALE_MS);
        expect(w.read).toHaveLength(2);
    });

    it('10 % left in any window is not enough, 11 % is; and it is the figure for "near the limit"', async () => {
        expect(SWITCH_OFFER_LEFT_PCT).toBe(LIMIT_DANGER_LEFT_PCT);
        for (const [left, back] of [[10, 'b'], [11, 'a']] as const) {
            const { w, s, go, until, reads } = world();
            await s.leave('claude', 'b', go('b'));
            await until(RESET + MIN);
            await reads(['5h', 98, RESET + 5 * HOUR], ['7d', left, WEEK]);
            expect(w.active).toBe(back);
        }
    });

    it('its week nearly used: said in one line, nothing read until the week resets, and then it goes back', async () => {
        const { w, s, go, until, reads, words } = world();
        w.readings.set('a', { room: room(['5h', 0, RESET], ['7d', 4, WEEK]), at: NOW });
        await s.leave('claude', 'b', go('b'));
        expect(words()).toBeNull();
        await until(RESET + MIN);
        expect([words(), w.read]).toEqual(['Account 1’s 5-hour limit has reset, but its week is nearly used.', []]);
        expect(s.view('claude')?.switchTo).toBeUndefined();
        await until(WEEK + MIN);
        expect(w.read).toHaveLength(1);
        await reads(['5h', 100, WEEK + 5 * HOUR], ['7d', 99, WEEK + 7 * DAY]);
        expect(w.backs).toEqual(['a: Back on Account 1: its weekly limit has reset.']);
    });

    it('a window the new reading leaves out keeps the figure it had, while its reset is still ahead', async () => {
        const { w, s, go, until, reads, words } = world();
        w.readings.set('a', { room: room(['5h', 0, RESET], ['7d', 40, WEEK], ['7d opus', 3, RESET - MIN]), at: NOW });
        await s.leave('claude', 'b', go('b'));
        await until(RESET + MIN);
        await reads(['5h', 98, RESET + 5 * HOUR]);
        expect(w.active).toBe('a');
        const other = world();
        other.w.readings.set('a', { room: room(['5h', 0, RESET], ['7d', 40, WEEK]), at: NOW });
        await other.s.leave('claude', 'b', other.go('b'));
        await other.until(RESET + MIN);
        await other.reads(['5h', 5, RESET + 5 * HOUR]);
        expect([other.w.active, other.words()]).toEqual(['b', null]);
        expect(other.w.saved[0]?.windows.map((x) => [x.window, x.leftPct])).toEqual([['5h', 5], ['7d', 40]]);
        expect(words()).not.toBeNull();
    });

    it('left because the provider refused it, whatever its last reading said', async () => {
        const { w, s, go, until, reads } = world();
        w.readings.delete('a');
        w.refusedUntil = RESET;
        await s.leave('claude', 'b', go('b'));
        w.refusedUntil = null;
        await until(RESET + MIN);
        await reads(...FRESH);
        expect(w.backs).toEqual(['a: Back on Account 1: its limit has reset.']);
    });

    it.each([
        ['signed out', { signedIn: false }], ['paid per use', { payment: 'perUse' }], ['payment not known', { payment: 'unknown' }],
    ] as const)('never to one that is %s: not read, not switched to, not offered', async (_why, is) => {
        const { w, s, go, until, reads, words } = world();
        await s.leave('claude', 'b', go('b'));
        w.known = w.known.map((a) => (a.id === 'a' ? { ...a, ...is } : a));
        await until(RESET + HOUR);
        expect(w.read).toEqual([]);
        await reads(...FRESH);
        expect([w.backs, words(), s.ready('claude')]).toEqual([[], null, null]);
        w.choice = 'ask';
        s.check();
        expect(words()).toBeNull();
    });

    it('refused: says why, and is tried again after the next reset or a sign-in, not at every reading', async () => {
        const { w, s, go, until, reads, words } = world();
        w.refuses = 'Account 1 is not signed in.';
        await s.leave('claude', 'b', go('b'));
        await until(RESET + MIN);
        await reads(...FRESH);
        await reads(...FRESH);
        expect([w.backs.length, words()]).toEqual([1, 'Account 1’s 5-hour limit has reset. Genie could not switch back to it: Account 1 is not signed in.']);
        expect(s.view('claude')).toMatchObject({ back: true, failed: true });
        const signIn = (signedIn: boolean) => { w.known = w.known.map((a) => (a.id === 'a' ? { ...a, signedIn } : a)); s.check(); };
        signIn(false);
        expect([w.backs.length, words()]).toEqual([1, null]);
        w.refuses = null;
        signIn(true);
        await until(w.now + 1);
        expect([w.backs.length, w.active]).toEqual([2, 'a']);
    });

    it('refused, and its next reset comes: read once more, and then tried', async () => {
        const { w, s, go, until, reads } = world();
        w.refuses = 'Claude Code did not answer.';
        await s.leave('claude', 'b', go('b'));
        await until(RESET + MIN);
        await reads(...FRESH);
        await until(RESET + 5 * HOUR + MIN);
        expect([w.backs.length, w.read.length]).toEqual([1, 2]);
        w.refuses = null;
        await reads(['5h', 99, RESET + 10 * HOUR], ['7d', 60, WEEK]);
        expect(w.active).toBe('a');
    });

    it('a chain: the one taken runs out too, and the first stays the one to go back to', async () => {
        const { w, s, go, until, reads } = world();
        await s.leave('claude', 'b', go('b'));
        w.readings.set('b', { room: room(['5h', 0, NOW + HOUR]), at: NOW });
        await s.leave('claude', 'c', go('c'));
        expect(w.saved.map((e) => [e.left, e.taken])).toEqual([['a', 'c']]);
        await until(RESET + MIN);
        await reads(...FRESH);
        expect(w.active).toBe('a');
    });

    it('it stops when the person chooses another account, the same one, or the account is forgotten', async () => {
        for (const change of [(w: ReturnType<typeof world>['w']) => { w.active = 'c'; }, (w: ReturnType<typeof world>['w']) => { w.active = 'a'; }, (w: ReturnType<typeof world>['w']) => { w.known = w.known.filter((a) => a.id !== 'a'); }]) {
            const { w, s, go, until, reads } = world();
            await s.leave('claude', 'b', go('b'));
            change(w);
            s.check();
            expect(w.saved).toEqual([]);
            if (w.known.length === 3) w.active = 'b';
            await until(RESET + HOUR);
            await reads(...FRESH);
            expect([w.backs, w.read]).toEqual([[], []]);
        }
    });

    it.each([
        ['the person picks another one in the Accounts menu', 0], ['the near-limit offer is taken, at 8 % left', 8],
    ])('%s: that one was left for its limit too, and is gone back to', async (_how, left) => {
        const { w, s, go, until, reads } = world();
        w.readings.set('a', { room: room(['5h', left, RESET], ['7d', 60, WEEK]), at: NOW });
        await s.leave('claude', 'b', go('b'));
        expect(w.saved.map((e) => [e.left, e.taken, e.dueAt])).toEqual([['a', 'b', RESET]]);
        await until(RESET + MIN);
        await reads(...FRESH);
        expect(w.backs).toEqual(['a: Back on Account 1: its 5-hour limit has reset.']);
    });

    it('away from one with room in every window: a plain choice, and nothing is kept', async () => {
        const { w, s, go } = world();
        w.readings.set('a', { room: room(['5h', 11, RESET], ['7d', 60, WEEK]), at: NOW });
        await s.leave('claude', 'b', go('b'));
        expect(w.saved).toEqual([]);
    });

    it('B was taken for A, and C is chosen while B has room: the way back to A is over', async () => {
        const { w, s, go, until, reads } = world();
        await s.leave('claude', 'b', go('b'));
        w.readings.set('b', { room: room(['5h', 70, RESET], ['7d', 80, WEEK]), at: NOW });
        await s.leave('claude', 'c', go('c'));
        expect(w.saved).toEqual([]);
        await until(RESET + HOUR);
        await reads(...FRESH);
        expect([w.active, w.read]).toEqual(['c', []]);
    });

    it('the person goes back themselves: there is nothing left to go back to', async () => {
        const { w, s, go } = world();
        await s.leave('claude', 'b', go('b'));
        w.readings.set('b', { room: room(['5h', 5, NOW + HOUR]), at: NOW });
        await s.leave('claude', 'a', go('a'));
        expect(w.saved).toEqual([]);
    });

    it('a switch that did not happen, or an account left with room, keeps nothing', async () => {
        const refused = world();
        await refused.s.leave('claude', 'b', async () => ({ ok: false, reason: 'no' }));
        expect(refused.w.saved).toEqual([]);
        const signingIn = world();
        await signingIn.s.leave('claude', 'b', async () => ({ ok: true }));
        expect(signingIn.w.saved).toEqual([]);
        const roomy = world();
        roomy.w.readings.set('a', { room: room(['5h', 40, RESET]), at: NOW });
        await roomy.s.leave('claude', 'b', roomy.go('b'));
        expect(roomy.w.saved).toEqual([]);
    });

    it('a file that is damaged is read as far as it can be', () => {
        const good: WayBack = { provider: 'claude', left: 'a', taken: 'b', at: NOW, spent: [{ window: '5h', resetsAtMs: RESET }], windows: [], dueAt: RESET, dueWindow: '5h' };
        expect(world({ saved: [{ left: 'a' }, good, 7], active: 'b' }).s.entry('claude')).toEqual(good);
        expect(world({ saved: { a: 1 } as never }).s.entry('claude')).toBeNull();
    });
});

describe('on "ask"', () => {
    const offered = async () => {
        const it = world({ choice: 'ask' });
        await it.s.leave('claude', 'b', it.go('b'));
        await it.until(RESET + MIN);
        await it.reads(...FRESH);
        return it;
    };

    it('nothing moves before the click: it is offered with one', async () => {
        const { w, s } = await offered();
        expect([w.active, w.backs]).toEqual(['b', []]);
        expect(s.view('claude')).toEqual({ words: 'Account 1’s 5-hour limit has reset.', switchTo: { id: 'a', label: 'Account 1' }, back: true });
        expect(s.chatView('claude')).toEqual(s.view('claude'));
        expect(await s.back('claude', 'a')).toEqual({ ok: true });
        expect([w.active, w.saved]).toEqual(['a', []]);
    });

    it('it goes away by itself once it no longer holds, and a late click is refused', async () => {
        const { w, s, reads, until } = await offered();
        await until(w.now + 20 * MIN);
        await reads(['5h', 6, RESET + 5 * HOUR], ['7d', 55, WEEK]);
        expect(s.view('claude')).toBeNull();
        expect((await s.back('claude', 'a')).ok).toBe(false);
        expect(w.active).toBe('b');
    });

    it('said once, not at every reading', async () => {
        const { w, reads, until } = await offered();
        const said = w.changes;
        await until(w.now + MIN);
        await reads(['5h', 97, RESET + 5 * HOUR], ['7d', 60, WEEK]);
        expect(w.changes).toBe(said);
    });

    it('the setting changed to "switch" while it is offered: it goes', async () => {
        const { w, s, until } = await offered();
        w.choice = 'switch';
        s.check();
        await until(w.now + 1);
        expect(w.active).toBe('a');
    });

    it('the account in use runs out first: the one that was left is taken before one with more room', async () => {
        const { s } = await offered();
        expect(s.ready('claude')).toBe('a');
        const rooms: Record<string, AccountRoom> = { a: { state: 'room', leftPct: 60 }, b: { state: 'spent', resetsAtMs: WEEK }, c: { state: 'room', leftPct: 90 } };
        const known = ['a', 'b', 'c'].map((id) => ({ id, provider: 'claude', label: id, payment: 'subscription' as const }));
        const out = (prefer: string | null) => whenActiveOut({ provider: 'claude', activeId: 'b', known, choice: 'ask', room: (id) => rooms[id]!, prefer });
        expect(out('a')).toMatchObject({ other: { id: 'a' } });
        expect(whenActiveOut({ provider: 'claude', activeId: 'b', known: [...known].reverse(), choice: 'ask', room: (id) => rooms[id]!, prefer: 'a' })).toMatchObject({ other: { id: 'a' } });
        expect(out(null)).toMatchObject({ other: { id: 'c' } });
    });
});

describe('what is said of the agents that follow', () => {
    const f = (name: string, does: string): Follower => ({ name, does });
    it('how many, who, and what each still does', () => {
        expect(followWords([f('tynn', 'runs a command')])).toBe('1 agent follows when it is quiet: tynn runs a command.');
        expect(followWords([f('tynn', 'runs a command'), f('nova', 'is working')])).toBe('2 agents follow when they are quiet: tynn runs a command, nova is working.');
        expect(followWords(['a', 'b', 'c', 'd', 'e'].map((n) => f(n, 'is working')))).toBe('5 agents follow when they are quiet: a is working, b is working, c is working and 2 more.');
    });
    it('beside "Back on …", with Switch now while one follows; alone for ten minutes after that', async () => {
        const { w, s, go, until, reads } = world();
        await s.leave('claude', 'b', go('b'));
        await until(RESET + MIN);
        await reads(...FRESH);
        const two = [f('tynn', 'runs a command')];
        expect(s.view('claude', two)).toMatchObject({ words: 'Back on Account 1: its 5-hour limit has reset. 1 agent follows when it is quiet: tynn runs a command.', moveNow: true });
        expect(s.view('claude')?.moveNow).toBeUndefined();
        const changes = w.changes;
        await until(w.now + BACK_SAID_MS + 1);
        expect([s.view('claude'), w.changes]).toEqual([null, changes + 1]);
        expect(s.view('claude', two)?.moveNow).toBe(true);
    });
    it('the limits by their names', () => {
        expect(['5h', '7d', '7d opus', '3d', null].map(limitName)).toEqual(['5-hour limit', 'weekly limit', 'weekly opus limit', '3d limit', 'limit']);
    });
});

describe('when an agent moves', () => {
    const state = (is: Partial<MoveState>): MoveState => ({ usable: true, approval: false, accountBusy: false, limitIdle: false, editing: false, starting: false, inTurn: false, inCall: false, begun: true, cooling: false, failedIdle: false, due: false, last: false, ...is });
    it('on the way back only when it is quiet, however long that takes; one the old limit holds at once', () => {
        expect(moveWhen(state({ inTurn: true, due: true, last: true, quiet: false }))).toBe('quiet');
        expect(moveWhen(state({ quiet: false }))).toBe('quiet');
        expect(moveWhen(state({ limitIdle: true, quiet: false }))).toBe('now');
        expect(moveWhen(state({ quiet: true }))).toBe('now');
    });
    it('CONTROL: on a switch somebody made, as before', () => {
        expect(moveWhen(state({ inTurn: true }))).toBe('now');
        expect(moveWhen(state({ inTurn: true, inCall: true, due: true }))).toBe('now');
    });
    it('its line and the panel say it', () => {
        expect(accountLine({ label: 'Account 2', movesTo: 'Account 1', whenQuiet: true }).words).toBe('Switching to Account 1 when it is quiet');
        expect(switchingWords(2, 'Account 1', undefined, 'quiet')).toBe('2 agents follow to Account 1 when they are quiet');
    });
});

describe('what counts as running in the background', () => {
    const row = (event: StreamEvent): TimedEvent => ({ event, at: 1 }) as TimedEvent;
    const bash = (id: string, status: string): StreamEvent => ({ kind: 'tool', toolCallId: id, name: 'Bash', title: 'Bash', status, rawInput: { command: 'npm run watch', run_in_background: true } }) as unknown as StreamEvent;
    const kinds = (...events: StreamEvent[]) => { const c = new BackgroundCount(); events.forEach((e) => { c.changed(e); }); return c.kinds(events.map(row)); };
    it('a command the provider never reported on may still run; one whose call failed does not', () => {
        expect(kinds(bash('t1', 'completed'))).toEqual(['shell']);
        expect(kinds(bash('t1', 'failed'))).toEqual([]);
        expect(kinds()).toEqual([]);
    });
    it('read again when a call or a task changes it', () => {
        const c = new BackgroundCount(), rows: TimedEvent[] = [];
        expect(c.kinds(rows)).toEqual([]);
        rows.push(row(bash('t1', 'completed')));
        c.changed(rows[0]!.event);
        expect(c.kinds(rows)).toEqual(['shell']);
    });
});

describe('on screen', () => {
    const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let host: HTMLDivElement, root: Root;
    beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; });
    const A = `account_${'a'.repeat(32)}`, C = `account_${'c'.repeat(32)}`;
    const KNOWN = [A, C].map((id, i) => ({ id, provider: 'claude', label: `Account ${i + 1}`, identity: { email: null, plan: null }, configDir: `/g/${i}`, method: 'subscription' as const }));
    const OFFER: ActiveOutView = { words: 'Account 2’s 5-hour limit has reset.', switchTo: { id: C, label: 'Account 2' }, back: true };
    const FOLLOW: ActiveOutView = { words: 'Back on Account 1: its 5-hour limit has reset. 1 agent follows when it is quiet: tynn runs a command.', moveNow: true, calm: true };
    const chip = async (activeOut: ActiveOutView, press: string, inPanel = false) => {
        const onAct = vi.fn<(action: AccountsAction) => Promise<AccountsActResult>>(async () => ({ ok: true }));
        const view = { ...accountsView(KNOWN, [], { claude: A }, {})[0]!, activeOut };
        await act(async () => { root.render(<AccountsChip view={view} offer={null} now={NOW} onSwitch={() => {}} onAccountsAct={onAct} />); });
        if (inPanel) await act(async () => { host.querySelector<HTMLElement>('[data-account-chip="claude"]')!.click(); });
        const line = document.querySelector<HTMLElement>(inPanel ? '[data-accounts-way-back]' : '[data-accounts-active-out]')!, button = line.querySelector<HTMLButtonElement>(`[data-action="${press}"]`)!;
        await act(async () => { button.click(); });
        return { line, button, calls: onAct.mock.calls.map(([a]) => a).filter((a) => a.kind !== 'read-usage') };
    };

    it('the Accounts chip: Switch back is the way back, and no warning', async () => {
        const { line, button, calls } = await chip(OFFER, 'switch-account');
        expect([line.textContent, button.textContent]).toEqual([expect.stringContaining(OFFER.words), 'Switch back']);
        expect(line.className).not.toContain('--warning');
        expect(calls).toEqual([{ kind: 'switch', id: C, way: 'back' }]);
    });
    it('the Accounts panel: Switch now moves the agents that follow (Tynn #1643: no longer beside the chip)', async () => {
        const { button, calls } = await chip(FOLLOW, 'switch-now', true);
        expect(button.textContent).toBe('Switch now');
        expect(calls).toEqual([{ kind: 'move-now', provider: 'claude' }]);
    });
    it('the way out is still a warning, and a switch like any other', async () => {
        const { line, calls } = await chip({ words: 'Account 1 is out.', switchTo: { id: C, label: 'Account 2' } }, 'switch-account');
        expect(line.className).toContain('--warning');
        expect(calls).toEqual([{ kind: 'switch', id: C }]);
    });

    const thread = (activeOut: ActiveOutView): ChatThread => ({ agentId: 'a1', name: 'tynn', fidelity: 'declared', unread: null, context: { text: 'Ready', tone: 'ok' } as never, account: { label: 'Account 2', movesTo: 'Account 1', whenQuiet: true }, messages: [], activeOut } as unknown as ChatThread);
    it('the chat: the same two', async () => {
        const onSwitch = vi.fn(), onNow = vi.fn(async () => ({ ok: true }));
        const show = (view: ActiveOutView) => act(async () => { root.render(<ChatFlyout thread={thread(view)} onSend={() => {}} onClose={() => {}} onSwitchAccount={onSwitch} onSwitchNow={onNow} />); });
        await show(OFFER);
        const back = host.querySelector<HTMLButtonElement>('[data-chat-active-out] [data-action="switch-account"]')!;
        expect(back.textContent).toBe('Switch back');
        await act(async () => { back.click(); });
        expect(onSwitch).toHaveBeenCalledWith(C, 'back');
        await show(FOLLOW);
        await act(async () => { host.querySelector<HTMLButtonElement>('[data-chat-context] [data-action="switch-now"]')!.click(); });
        expect(onNow).toHaveBeenCalledTimes(1);
    });
    it('one piece of news, one colour, in the line, the chat and the popover: going back is no warning, a way back that failed is, and so is the way out', async () => {
        const FAILED: ActiveOutView = { words: 'Account 2’s 5-hour limit has reset. Genie could not switch back to it: it did not answer.', switchTo: { id: C, label: 'Account 2' }, back: true, failed: true };
        const OUT: ActiveOutView = { words: 'Account 1 is out. Account 2 has room.', switchTo: { id: C, label: 'Account 2' } };
        const button = async (view: ActiveOutView) => {
            await act(async () => { root.render(<ChatFlyout key={view.words} thread={thread(view)} onSend={() => {}} onClose={() => {}} onSwitchAccount={() => {}} onSwitchNow={async () => ({ ok: true })} />); });
            const row = host.querySelector<HTMLElement>('[data-chat-active-out]')!, press = row.querySelector<HTMLElement>('[data-action="switch-account"]')!;
            return [row, press].map((el) => el.className.includes('--warning'));
        };
        expect(await button(OFFER)).toEqual([false, false]);
        expect(await button(FAILED)).toEqual([true, true]);
        expect(await button(OUT)).toEqual([true, true]);
        const box = async (activeOut: ActiveOutView) => {
            const view = { ...accountsView(KNOWN, [], { claude: A }, {})[0]!, activeOut };
            await act(async () => { root.render(<AccountsChip key={activeOut.words} view={view} offer={null} now={NOW} onSwitch={() => {}} onAccountsAct={async () => ({ ok: true })} />); });
            await act(async () => { host.querySelector<HTMLElement>('[data-account-chip="claude"]')!.click(); });
            expect(host.querySelector('[data-accounts-active-out]')?.className.includes('--warning') ?? null).toBe(activeOut.calm ? null : activeOut.failed === true);
            return document.querySelector<HTMLElement>('[data-accounts-way-back]')!.className;
        };
        const offered = await box(OFFER);
        expect(offered).not.toMatch(/amber|warning/);
        expect(offered).toBe(await box(FOLLOW));
        expect(await box(FAILED)).toMatch(/amber/);
    });
    it('CONTROL: a window that may do nothing has the words and no button', () => {
        const html = renderToStaticMarkup(<ChatFlyout thread={thread(FOLLOW)} onSend={() => {}} onClose={() => {}} />);
        expect(html).toContain(FOLLOW.words);
        expect(html).not.toContain('switch-now');
    });
});

describe('the host', () => {
    it('takes where a switch was pressed, and nothing else for it', () => {
        expect(accountsActionOf({ kind: 'switch', id: 'x', way: 'back' })).toEqual({ kind: 'switch', id: 'x', way: 'back' });
        expect(accountsActionOf({ kind: 'switch', id: 'x', way: 'up' })).toEqual({ kind: 'switch', id: 'x' });
    });
    it('keeps it in a file of this machine, and every switch somebody makes ends it', () => {
        const source = readFileSync(join(__dirname, '..', 'src', 'main', 'genie-host.ts'), 'utf8').replaceAll('\r\n', '\n');
        expect(source).toContain("join(home, 'switch-back.json')");
        // One door for a sign-in in the browser, a switch by id or name, the offer's, and Settings' own.
        expect(source.match(/accounts\.setActive\(/g)).toHaveLength(1);
        expect(source.match(/makeActive\((?:own, id|target\.provider, target\.id)\)/g)).toHaveLength(2);
        expect(source).toMatch(/const makeActive = [\s\S]{0,900}switchBackNow\.leave\(provider, id, set\)/);
        expect(source).toContain('usageProbes.request(account, { atOnce: true }); },\n        switchBack:');
    });
});
