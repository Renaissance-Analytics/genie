// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountsAction, AccountsActResult } from '../src/core/account-settings.js';
import type { AccountRecord } from '../src/core/accounts.js';
import { accountsView } from '../src/core/accounts-view.js';
import { ActiveOutService, activeOutView, activeOutWords, whenActiveOut, type AccountRoom, type ActiveOut } from '../src/core/active-out.js';
import type { ClaudeAccountLive, ClaudeSignInFailure } from '../src/core/claude-accounts.js';
import { shortDateTime } from '../src/core/clock-words.js';
import type { AccountHeadroom } from '../src/core/headroom-board.js';
import { switchTargets, type SwitchOffer } from '../src/core/switch-offer.js';
import { claudeSignedInByView } from '../src/main/claude-accounts-live.js';
import { ClaudeSignIns, type ClaudeLoginOptions, type ClaudeSignInPorts } from '../src/main/claude-sign-ins.js';
import { AccountsChip } from '../src/renderer/components/AccountsChip.js';

/**
 * A SWITCH TELLS THE TRUTH (Tynn #1160). Genie said "so Genie switched to X" before it had tried; to a signed-out account the
 * automatic switch opened a sign-in page nobody asked for and called that a switch; an offer named accounts nobody is signed
 * in to; and a refusal in the Accounts popover was dropped. Now: an offer names only signed-in accounts, a switch is said
 * after it happened, a failure is said with its reason, and the popover shows a refusal with Retry.
 *
 * Fixtures name no person.
 */

const NOW = Date.UTC(2026, 11, 22, 17, 0, 0);
const HOUR = 3_600_000;
const RESET = NOW + 3 * 24 * HOUR;
const A = `account_${'a'.repeat(32)}`;
const B = `account_${'b'.repeat(32)}`;
const C = `account_${'c'.repeat(32)}`;
const at = shortDateTime(RESET);
const flush = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };

describe('an offer names only signed-in accounts', () => {
    const readings = [B, C].map((accountId): AccountHeadroom => ({
        provider: 'claude', accountId, runId: 'r', windows: [{ refreshed: false, window: '5h', leftPct: 80, over: false, resetsAtMs: NOW + HOUR }],
        room: { plan: null, window: '5h', leftPct: 80, resetsAtMs: NOW + HOUR, over: false, windows: [] },
    }));
    const from = { provider: 'claude', accountId: A, window: '5h', leftPct: 3 };
    const known = (b: boolean | null | undefined) => [
        { id: A, provider: 'claude', label: 'Account 1', signedIn: true, payment: 'subscription' as const },
        { id: B, provider: 'claude', label: 'Account 2', ...(b === undefined ? {} : { signedIn: b }), payment: 'subscription' as const },
        { id: C, provider: 'claude', label: 'Account 3', signedIn: true, payment: 'subscription' as const },
    ];

    it('one Claude Code says is signed out is not suggested, however much room it has', () => {
        expect(switchTargets(from, readings, known(false)).map((t) => t.accountId)).toEqual([C]);
        expect(switchTargets(from, [], known(false)).map((t) => t.accountId)).toEqual([C]);
    });

    it('nor one whose sign-in Genie could not ask about: it is not known to be signed in', () => {
        expect(switchTargets(from, readings, known(null)).map((t) => t.accountId)).toEqual([C]);
    });

    it('CONTROL: signed in, or a provider whose switch IS its login (nothing said), is suggested as before', () => {
        expect(switchTargets(from, readings, known(true)).map((t) => t.accountId)).toEqual([B, C]);
        expect(switchTargets(from, readings, known(undefined)).map((t) => t.accountId)).toEqual([B, C]);
    });
});

describe('whether an account is signed in, by the last read of every account', () => {
    const record = (id: string, configDir?: string) => ({ id, provider: 'claude' as const, ...(configDir ? { configDir } : {}) });
    const all = [record(A), record(B), record(C, '/g/c')];
    it('is what Claude Code said there; the default home\'s ONE sign-in is another default-home account\'s when it is that one\'s', () => {
        const view = { [A]: { signedIn: true }, [C]: { signedIn: false } };
        expect(claudeSignedInByView(all[0]!, all, view)).toBe(true);
        expect(claudeSignedInByView(all[1]!, all, view)).toBe(false);
        expect(claudeSignedInByView(all[2]!, all, view)).toBe(false);
    });
    it('CONTROL: nothing read is not known, never guessed', () => {
        expect(claudeSignedInByView(all[1]!, all, {})).toBeNull();
        expect(claudeSignedInByView(all[2]!, all, { [A]: { signedIn: true } })).toBeNull();
    });
});

describe('Switch: said only after it happened, a failure with its reason', () => {
    const world = (choice: 'ask' | 'switch' = 'switch') => {
        const rooms: Record<string, AccountRoom> = { [A]: { state: 'spent', resetsAtMs: RESET }, [B]: { state: 'room', leftPct: 40 }, [C]: { state: 'room', leftPct: 80 } };
        const signedIn: Record<string, boolean | null> = { [A]: true, [B]: true, [C]: true };
        const w = {
            rooms, signedIn, active: A, choice,
            attempts: [] as string[], told: [] as Array<ActiveOut | null>,
            answer: async (id: string): Promise<{ ok: boolean; reason?: string }> => { w.active = id; return { ok: true }; },
            s: null as unknown as ActiveOutService,
        };
        w.s = new ActiveOutService({
            providers: () => ['claude'],
            known: () => [[A, 'Account 1'], [B, 'Account 2'], [C, 'Account 3']].map(([id, label]) => ({ id: id!, provider: 'claude', label: label!, signedIn: signedIn[id!] ?? null, payment: 'subscription' as const })),
            activeId: () => w.active, room: (id) => rooms[id] ?? { state: 'unknown' }, choice: () => w.choice,
            heldOnActive: () => rooms[w.active]?.state === 'spent',
            switchTo: (id) => { w.attempts.push(id); return w.answer(id); },
            tell: (_p, out) => { w.told.push(out); }, readUsage: () => {},
        });
        return w;
    };

    it('nothing is said while the switch is still being made, however often it is checked; then that it happened', async () => {
        const w = world();
        let done!: (r: { ok: boolean }) => void;
        w.answer = () => new Promise((r) => { done = r; });
        const checking = w.s.check();
        await flush();
        await w.s.check();
        expect(w.attempts).toEqual([C]);
        expect(w.told).toEqual([]);
        w.active = C;
        done({ ok: true });
        await checking;
        expect(w.told).toHaveLength(1);
        expect(w.told[0]).toMatchObject({ kind: 'switch', other: { id: C } });
    });

    it('refused: never said as a switch; the reason is said, and the one click is there', async () => {
        const w = world();
        w.answer = async () => ({ ok: false, reason: 'Account 3 is not signed in.' });
        await w.s.check();
        expect(w.told.filter((t) => t?.kind === 'switch')).toEqual([]);
        const out = w.told.at(-1)!;
        expect(out).toMatchObject({ kind: 'failed', other: { id: C }, reason: 'Account 3 is not signed in.' });
        expect(activeOutWords(out)).toBe(`Account 1 is out until ${at}. Genie could not switch to Account 3: Account 3 is not signed in.`);
        expect(activeOutView(out)?.switchTo).toEqual({ id: C, label: 'Account 3' });
        // Not tried again, nor said again, on each reading.
        await w.s.check();
        await w.s.check();
        expect(w.attempts).toEqual([C]);
        expect(w.told).toHaveLength(1);
    });

    it('once that account is known to be signed out, the next signed-in one with room is switched to', async () => {
        const w = world();
        w.answer = async (id) => { if (id === C) return { ok: false, reason: 'Account 3 is not signed in.' }; w.active = id; return { ok: true }; };
        await w.s.check();
        w.signedIn[C] = false;
        await w.s.check();
        expect(w.attempts).toEqual([C, B]);
        expect(w.told.at(-1)).toMatchObject({ kind: 'switch', other: { id: B } });
    });

    it('signed in again since, it is tried again', async () => {
        const w = world();
        w.signedIn[B] = false;
        w.signedIn[C] = null;
        w.answer = async () => ({ ok: false, reason: 'Genie could not ask.' });
        await w.s.check();
        w.answer = async (id) => { w.active = id; return { ok: true }; };
        await w.s.check();
        expect(w.attempts).toEqual([C]);
        w.signedIn[C] = true;
        await w.s.check();
        expect(w.attempts).toEqual([C, C]);
        expect(w.told.at(-1)).toMatchObject({ kind: 'switch', other: { id: C } });
    });

    it('back on the spent account by the person\'s own choice: asked, not switched away from again', async () => {
        const w = world();
        await w.s.check();
        w.active = A;
        await w.s.check();
        expect(w.attempts).toEqual([C]);
        expect(w.told.at(-1)).toMatchObject({ kind: 'ask', other: { id: C } });
    });

    it('only a signed-out account has room: no switch and no offer of it, and the words say why', async () => {
        for (const choice of ['ask', 'switch'] as const) {
            const w = world(choice);
            w.rooms[B] = { state: 'spent', resetsAtMs: RESET };
            w.signedIn[C] = false;
            await w.s.check();
            expect(w.attempts).toEqual([]);
            const out = w.told.at(-1)!;
            expect(activeOutWords(out)).toBe(`No signed-in Claude account has room: Account 1 is out until ${at}. Account 3 has room but is not signed in. What you send waits and goes then.`);
            expect(activeOutView(out)?.switchTo).toBeUndefined();
        }
    });

    it('CONTROL: signed in, or not known, is still chosen by the most room', () => {
        const rooms: Record<string, AccountRoom> = { [A]: { state: 'spent', resetsAtMs: RESET }, [B]: { state: 'room', leftPct: 40 }, [C]: { state: 'room', leftPct: 80 } };
        const out = whenActiveOut({ provider: 'claude', activeId: A, choice: 'ask', room: (id) => rooms[id]!, known: [{ id: A, provider: 'claude', label: '1', payment: 'subscription' as const }, { id: B, provider: 'claude', label: '2', signedIn: true, payment: 'subscription' as const }, { id: C, provider: 'claude', label: '3', signedIn: null, payment: 'subscription' as const }] });
        expect(out).toMatchObject({ kind: 'ask', other: { id: C } });
    });
});

describe('Claude sign-ins: an automatic switch never signs in, and a failed sign-in is kept with its Retry', () => {
    const own: AccountRecord = { id: B, provider: 'claude', label: 'Account 2', labelEdited: true, home: '/h/.claude', legacy: false, identity: { name: null, email: null, plan: null }, createdAt: '2026-12-01T00:00:00Z', configDir: '/g/b', method: 'subscription' };
    const added: AccountRecord = { ...own, id: C, label: 'Account 3', configDir: '/g/c' };
    const world = (over: Partial<ClaudeSignInPorts> = {}) => {
        const book = new Map<string, AccountRecord>([[B, own]]);
        const logins: Array<{ dir: string; options: ClaudeLoginOptions; resolve: (s: { signedIn: boolean }) => void; reject: (e: unknown) => void }> = [];
        const calls: string[] = [], opened: string[] = [];
        const said: Array<[string, AccountsAction | undefined]> = [];
        const s = new ClaudeSignIns({
            get: (id) => book.get(id) ?? null, activeId: () => A,
            addClaude: async () => { calls.push('add'); book.set(C, added); return added; },
            setActive: async (id) => { calls.push(`active ${id}`); }, activated: (_p, id) => { calls.push(`activated ${id}`); },
            recordIdentity: async () => {}, forget: async (id) => { book.delete(id); }, removeDir: () => ({ ok: true }),
            open: async (url) => { opened.push(url); }, changed: () => {}, tell: (words, retry) => { said.push([words, retry]); }, platform: 'linux',
            login: (dir, options) => new Promise((resolve, reject) => { logins.push({ dir, options, resolve, reject }); }),
            logout: async () => {}, describe: async () => ({ signedIn: false }), inUse: () => 0, payment: async () => ({ payment: 'subscription', billedTo: null }), agents: () => 0, signedInNow: async () => false,
            prepare: () => {}, ended: () => {}, signedInActive: () => {}, signedIn: () => {}, ...over,
        });
        return { s, logins, calls, opened, said };
    };

    it('automatic, to a signed-out account: refused with the reason; no login, no browser, no account added, nothing active', async () => {
        const w = world();
        expect(await w.s.switchTo(B, undefined, { signIn: false })).toEqual({ ok: false, reason: 'Account 2 is not signed in.' });
        expect([w.logins, w.opened, w.calls, w.said]).toEqual([[], [], [], []]);
    });

    it('automatic, while the person is signing that account in: refused, and their sign-in is left as it was', async () => {
        const w = world();
        await w.s.signIn(B);
        expect(await w.s.switchTo(B, undefined, { signIn: false })).toEqual({ ok: false, reason: 'Account 2 is still being signed in.' });
        w.logins[0]!.resolve({ signedIn: true });
        await vi.waitFor(() => expect(w.s.view()).toEqual([]));
        expect(w.calls).toEqual([]);
    });

    it('CONTROL: automatic to a signed-in account switches; the person\'s own switch still signs in', async () => {
        const inNow = world({ signedInNow: async () => true });
        expect(await inNow.s.switchTo(B, undefined, { signIn: false })).toEqual({ ok: true });
        expect(inNow.calls).toEqual([`active ${B}`, `activated ${B}`]);
        const w = world();
        expect(await w.s.switchTo(B)).toEqual({ ok: true });
        expect(w.logins.map((l) => l.dir)).toEqual(['/g/b']);
    });

    it.each([
        ['Sign in', (s: ClaudeSignIns) => s.signIn(B), { kind: 'sign-in', id: B }, B],
        ['a switch', (s: ClaudeSignIns) => s.switchTo(B), { kind: 'switch', id: B }, B],
        ['Use another account (its account is gone again)', (s: ClaudeSignIns) => s.useAnother('console', undefined, { activate: false }), { kind: 'use-another', method: 'console', activate: false }, C],
    ] as const)('%s that fails is kept with its reason, and its Retry is the same thing again', async (_n, start, retry, accountId) => {
        const w = world();
        await start(w.s);
        w.logins[0]!.reject(new Error('the sign-in page did not answer'));
        await vi.waitFor(() => expect(w.s.failures()).toHaveLength(1));
        expect(w.s.failures()[0]).toMatchObject({ accountId, retry });
        expect(w.s.failures()[0]!.reason).toContain('the sign-in page did not answer');
        expect(w.said.at(-1)).toEqual([w.s.failures()[0]!.reason, retry]);
        // Tried again: the old failure goes at once. Dismissed: it goes too.
        await start(w.s);
        expect(w.s.failures()).toEqual([]);
        w.logins[1]!.reject(Object.assign(new Error('slow'), { code: 'timeout' }));
        await vi.waitFor(() => expect(w.s.failures()).toHaveLength(1));
        expect(w.s.cancel(accountId)).toBe(true);
        expect(w.s.failures()).toEqual([]);
    });

    it('CONTROL: one the person cancelled is no failure', async () => {
        const w = world();
        await w.s.signIn(B);
        w.s.cancel(B);
        w.logins[0]!.reject(Object.assign(new Error('x'), { code: 'cancelled' }));
        await vi.waitFor(() => expect(w.s.view()).toEqual([]));
        expect(w.s.failures()).toEqual([]);
        expect(w.said.at(-1)![1]).toBeUndefined();
    });
});

describe('the popover shows a refusal with Retry', () => {
    const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let host: HTMLDivElement;
    let root: Root;
    beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; });
    const live = (signedIn: boolean): ClaudeAccountLive => ({ signedIn, method: 'subscription', billing: 'subscription', email: null, org: null, plan: null, loginExpiresAt: null, directoryMatched: true, check: { state: signedIn ? 'ready' : 'signedOut', differences: [] } });
    const KNOWN = [[A, 'Account 1'], [B, 'Account 2'], [C, 'Account 3']].map(([id, label]) => ({ id: id!, provider: 'claude', label: label!, identity: { email: null, plan: null }, configDir: `/g/${label}`, method: 'subscription' as const }));
    const VIEW = accountsView(KNOWN, [], { claude: A }, { [A]: live(true), [B]: live(false), [C]: live(true) })[0]!;
    const offer = (targets: SwitchOffer['targets']): SwitchOffer => ({ id: 'o', provider: 'claude', accountId: A, label: 'Account 1', window: '5h', leftPct: 3, over: false, resetsAtMs: NOW + HOUR, targets });
    type Act = (action: AccountsAction) => Promise<AccountsActResult>;
    const render = (props: { onAct: Act; view?: typeof VIEW; offer?: SwitchOffer | null; failures?: readonly ClaudeSignInFailure[] }) =>
        act(() => root.render(<AccountsChip view={props.view ?? VIEW} offer={props.offer ?? null} now={NOW} onSwitch={() => {}} onAccountsAct={props.onAct} signInFailures={props.failures} />));
    const pop = () => document.querySelector('[data-account-popover="claude"]') as HTMLElement;
    const open = () => act(() => { host.querySelector<HTMLElement>('[data-account-chip="claude"]')!.click(); });
    const click = async (selector: string) => { await act(async () => { document.querySelector<HTMLElement>(selector)!.click(); await flush(); }); };
    const acts = (onAct: { mock: { calls: AccountsAction[][] } }) => onAct.mock.calls.map((c) => c[0]!).filter((a) => a.kind !== 'read-usage');

    it('a refused switch says why; Retry does the same again, and the refusal goes once it works', async () => {
        const reason = 'Genie could not ask Claude Code whether Account 3 is signed in. Try again in a moment.';
        let ok = false;
        const onAct = vi.fn<Act>(async (a) => (a.kind === 'read-usage' || ok ? { ok: true } : { ok: false, reason }));
        render({ onAct, offer: offer([{ accountId: C, label: 'Account 3', room: 'unknown', leftPct: null, resetsAtMs: null, window: null }]) });
        open();
        await click('[data-action="switch-offer-switch"]');
        expect(pop().querySelector('[data-account-refused]')!.textContent).toContain(reason);
        ok = true;
        await click('[data-account-refused] [data-action="account-retry"]');
        expect(acts(onAct)).toEqual([{ kind: 'switch', id: C }, { kind: 'switch', id: C }]);
        expect(pop().querySelector('[data-account-refused]')).toBeNull();
    });

    it('a refusal of the switch beside the chip opens the popover on it', async () => {
        const view = { ...VIEW, activeOut: { words: 'Account 1 is out', switchTo: { id: C, label: 'Account 3' } } };
        render({ view, onAct: async (a) => (a.kind === 'read-usage' ? { ok: true } : { ok: false, reason: 'No.' }) });
        expect(pop()).toBeNull();
        await click('[data-accounts-active-out] [data-action="switch-account"]');
        expect(pop().querySelector('[data-account-refused]')!.textContent).toContain('No.');
    });

    it('a host that does not answer is a refusal too', async () => {
        render({ onAct: async (a) => { if (a.kind === 'read-usage') return { ok: true }; throw new Error('the host is gone'); } });
        open();
        await click(`[data-account="${B}"] [data-action="account-sign-in"]`);
        expect(pop().querySelector('[data-account-refused]')!.textContent).toContain('the host is gone');
    });

    it('a sign-in that failed says why, with Retry and Dismiss', async () => {
        const failure: ClaudeSignInFailure = { key: `account:${B}`, accountId: B, label: 'Account 2', reason: 'Signing in to Account 2 did not finish: no answer', retry: { kind: 'sign-in', id: B } };
        const onAct = vi.fn<Act>(async () => ({ ok: true }));
        render({ onAct, failures: [failure] });
        open();
        const line = pop().querySelector(`[data-sign-in-failed="${B}"]`)!;
        expect(line.textContent).toContain(failure.reason);
        await click(`[data-sign-in-failed="${B}"] [data-action="account-retry"]`);
        await click(`[data-sign-in-failed="${B}"] [data-action="account-dismiss"]`);
        expect(acts(onAct)).toEqual([{ kind: 'sign-in', id: B }, { kind: 'cancel-sign-in', id: B }]);
    });

    it('an offer with nobody signed in to suggest says so, and has no Switch', () => {
        render({ onAct: async () => ({ ok: true }), offer: offer([]) });
        open();
        expect(pop().querySelector('[data-switch-offer]')!.textContent).toContain('No other signed-in Claude Code account has room.');
        expect(pop().querySelector('[data-action="switch-offer-switch"]')).toBeNull();
    });

    it('CONTROL: an action that worked shows no refusal', async () => {
        render({ onAct: async () => ({ ok: true }) });
        open();
        await click(`[data-account="${C}"] [data-action="account-switch"]`);
        expect(pop().querySelector('[data-account-refused]')).toBeNull();
    });
});
