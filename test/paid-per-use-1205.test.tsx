// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountPayment, perUseWords, usageReadCosts, type AccountPayment, type PerUseQuestion } from '../src/core/account-payment.js';
import { accountsActionOf, type AccountsAction, type AccountsActResult } from '../src/core/account-settings.js';
import type { AccountRecord } from '../src/core/accounts.js';
import { accountsView, type AccountsSnapshot } from '../src/core/accounts-view.js';
import { CliReadings, READING_WAIT_MS } from '../src/core/cli-readings.js';
import { ProviderHold } from '../src/core/provider-hold.js';
import { ActiveOutService, activeOutView, activeOutWords, whenActiveOut, type AccountRoom, type ActiveOut } from '../src/core/active-out.js';
import type { ClaudeAccountLive } from '../src/core/claude-accounts.js';
import { switchTargets } from '../src/core/switch-offer.js';
import { PROBE_STALE_MS, UsageProbes, type UsageProbePorts } from '../src/core/usage-probe.js';
import { accountsToOffer, CodexAccountsLive } from '../src/main/claude-accounts-live.js';
import { ClaudeSignIns, type ClaudeSignInPorts } from '../src/main/claude-sign-ins.js';
import { AccountsChip } from '../src/renderer/components/AccountsChip.js';
import { AccountsSettings } from '../src/renderer/components/AccountsSettings.js';
import { PerUseConfirm } from '../src/renderer/components/PerUseConfirm.js';
import { OnlyLookProvider } from '../src/renderer/only-look.js';

/**
 * AN ACCOUNT PAID PER USE IS THE PERSON'S OWN CHOICE (Tynn #1205). When another account runs out it is not suggested, Genie never makes it
 * the active one by itself, it says "Paid per use" wherever it is listed, and a switch to it first says who is billed and for how many
 * agents. One whose payment is not known is treated the same. Fixtures name no person.
 */
const NOW = new Date(2026, 11, 23, 12, 0).getTime(), RESET = NOW + 5 * 3_600_000;
const A = `account_${'a'.repeat(32)}`, B = `account_${'b'.repeat(32)}`, C = `account_${'c'.repeat(32)}`, D = `account_${'d'.repeat(32)}`;
const live = (over: Partial<ClaudeAccountLive> = {}): ClaudeAccountLive => ({ signedIn: true, method: 'subscription', billing: 'subscription', email: null, org: null, plan: 'max', loginExpiresAt: null, directoryMatched: true, check: { state: 'ready', differences: [] }, ...over });
const perUse = (over: Partial<ClaudeAccountLive> = {}) => live({ method: 'console', billing: 'apiUsage', plan: null, org: 'Example Org', ...over });
const record = (id: string, label: string, over: Partial<AccountRecord> = {}): AccountRecord => ({ id, provider: 'claude', label, labelEdited: true, home: '/h/.claude', legacy: false, identity: { name: null, email: null, plan: null }, createdAt: '2026-12-01T00:00:00Z', configDir: `/g/${id}`, ...over });
const src = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');

describe('how an account is paid', () => {
    it.each<[string, Parameters<typeof accountPayment>[0], AccountPayment]>([
        ['its sign-in is billed to a subscription', { live: live() }, 'subscription'],
        ['its sign-in is billed per use, whatever was chosen or reported before', { live: perUse(), plan: 'max', method: 'subscription' }, 'perUse'],
        ['its sign-in is a Console one, though the CLI does not say who pays', { live: perUse({ billing: 'unknown' }) }, 'perUse'],
        ['a Codex sign-in with a plan', { live: { signedIn: true, billing: 'unknown', method: 'other', plan: 'plus' } }, 'subscription'],
        ['a Codex plan that is billed by use', { live: { signedIn: true, billing: 'unknown', method: 'other', plan: 'self_serve_business_usage_based' } }, 'perUse'],
        ['a Codex sign-in with no plan (an API key), in a folder signed in with a plan before', { live: { signedIn: true, billing: 'unknown', method: 'other', plan: null }, plan: 'plus', method: 'subscription' }, 'unknown'],
        ['signed out, added as a Console account', { live: { signedIn: false, billing: 'none', method: 'none', plan: null }, method: 'console' }, 'perUse'],
        ['not asked yet: the plan it last reported', { plan: 'pro' }, 'subscription'],
        ['not asked yet: what the person chose', { method: 'subscription' }, 'subscription'],
        ['a Max plan nobody told apart, by the name Genie records', { plan: 'Max or Ultra' }, 'subscription'],
        ['nothing is known', {}, 'unknown'],
        ['a plan called unknown says nothing', { plan: 'unknown' }, 'unknown'],
    ])('%s', (_name, facts, expected) => { expect(accountPayment(facts)).toBe(expected); });
});

describe('another account runs out', () => {
    const from = { provider: 'claude', accountId: A, window: '5h', leftPct: 3 };
    it('the offer names no account paid per use, nor one whose payment is not known', () => {
        const book = [record(A, 'Main'), record(B, 'Team API', { method: 'console' }), record(C, 'Spare'), record(D, 'Odd')];
        const known = accountsToOffer(book, { claude: { [A]: live(), [B]: perUse(), [C]: live(), [D]: live({ billing: 'unknown', method: 'other', plan: null }) } });
        expect(known.map((k) => k.payment)).toEqual(['subscription', 'perUse', 'subscription', 'unknown']);
        expect(switchTargets(from, [], known).map((t) => t.label)).toEqual(['Spare']);
        // An account nothing says the payment of is not known either.
        expect(switchTargets(from, [], [{ id: B, provider: 'claude', label: 'Bare', signedIn: true }])).toEqual([]);
    });

    const rooms: Record<string, AccountRoom> = { [A]: { state: 'spent', resetsAtMs: RESET }, [B]: { state: 'room', leftPct: 90 }, [C]: { state: 'room', leftPct: 20 } };
    const out = (choice: 'ask' | 'switch', b: AccountPayment | undefined, c: AccountPayment, over: Record<string, AccountRoom> = {}) => whenActiveOut({
        provider: 'claude', activeId: A, choice, room: (id) => ({ ...rooms, ...over })[id]!,
        known: [{ id: A, provider: 'claude', label: 'Main', signedIn: true, payment: 'subscription' }, { id: B, provider: 'claude', label: 'Team API', signedIn: true, ...(b ? { payment: b } : {}) }, { id: C, provider: 'claude', label: 'Spare', signedIn: true, payment: c }],
    });
    it.each(['ask', 'switch'] as const)('%s: a subscription with less room is taken, never the one paid per use', (choice) => {
        for (const b of ['perUse', 'unknown', undefined] as const) expect(out(choice, b, 'subscription')).toMatchObject({ kind: choice, other: { id: C } });
        // CONTROL: the same account on a subscription has the most room.
        expect(out(choice, 'subscription', 'subscription')).toMatchObject({ kind: choice, other: { id: B } });
    });
    it.each(['ask', 'switch'] as const)('%s: with only accounts paid per use left, it says no subscription has room and offers no switch', (choice) => {
        const none = out(choice, 'perUse', 'perUse');
        expect(none.kind).toBe('no-room');
        expect(activeOutWords(none)).toContain('No other Claude subscription has room: Main is out until');
        expect(activeOutWords(none)).not.toMatch(/Team API|Spare/);
        expect(activeOutView(none)!.switchTo).toBeUndefined();
        // CONTROL: with none of them, the words are as before.
        const spent = { state: 'spent', resetsAtMs: RESET } as const;
        expect(activeOutWords(out(choice, 'subscription', 'subscription', { [B]: spent, [C]: spent }))).toContain('No Claude account has room: Main is out until');
    });
    it('one whose payment is not known is not said to be no subscription, only that none is known to be one', () => {
        for (const b of ['perUse', 'unknown', undefined] as const) {
            expect(activeOutWords(out('ask', b, 'unknown'))).toContain('No other Claude account known to be a subscription has room: Main is out until');
        }
        const signedOut = whenActiveOut({ provider: 'claude', activeId: A, choice: 'ask', room: (id) => rooms[id]!, known: [{ id: A, provider: 'claude', label: 'Main', signedIn: true, payment: 'subscription' }, { id: B, provider: 'claude', label: 'Odd', signedIn: true }, { id: C, provider: 'claude', label: 'Spare', signedIn: false, payment: 'subscription' }] });
        expect(activeOutWords(signedOut)).toContain('No other signed-in Claude account known to be a subscription has room: Main is out until');
    });
    it('the place for a sign-in nobody has made yet is no account, and changes no words', () => {
        // That place is the provider's own folder, so its record names none.
        const place = (email: string | null): AccountRecord => { const { configDir: _own, ...rest } = record(D, 'Default', { identity: { name: null, email, plan: null } }); return rest; };
        const words = (email: string | null) => activeOutWords(whenActiveOut({
            provider: 'claude', activeId: A, choice: 'ask', room: (id) => (id === A ? { state: 'spent', resetsAtMs: RESET } : { state: 'unknown' }),
            known: accountsToOffer([record(A, 'Main', { configDir: '/g/a', method: 'subscription' }), place(email)], { claude: { [A]: live() } }),
        }));
        expect(words(null)).toContain('No Claude account has room: Main is out until');
        // CONTROL: once somebody has signed in there, it is an account whose payment is not known.
        expect(words('odd@example.invalid')).toContain('No other Claude account known to be a subscription has room: Main is out until');
    });
    it('set to switch by itself, Genie makes no switch to it', async () => {
        const tried: string[] = [], told: Array<ActiveOut | null> = [];
        const service = (payment: AccountPayment) => new ActiveOutService({
            providers: () => ['claude'], activeId: () => A, room: (id) => rooms[id]!, choice: () => 'switch', heldOnActive: () => true, readUsage: () => {},
            known: () => [{ id: A, provider: 'claude', label: 'Main', signedIn: true, payment: 'subscription' }, { id: B, provider: 'claude', label: 'Team API', signedIn: true, payment }],
            switchTo: async (id) => { tried.push(id); return { ok: true }; }, tell: (_p, o) => { told.push(o); },
        });
        await service('perUse').check();
        await service('unknown').check();
        expect([tried, told.map((o) => o?.kind)]).toEqual([[], ['no-room', 'no-room']]);
        await service('subscription').check();
        expect(tried).toEqual([B]);
    });
});

describe('the question', () => {
    const q = (over: Partial<PerUseQuestion> = {}): PerUseQuestion => ({ label: 'Team API', provider: 'claude', known: true, billedTo: 'Example Org', agents: 3, ...over });
    it('says who is billed and for how many agents', () => {
        expect(perUseWords(q())).toBe('Team API is paid per use: everything your Claude agents do on it is billed to Example Org. This starts now, for 3 agents.');
        expect(perUseWords(q({ agents: 1, billedTo: null, provider: 'codex' }))).toBe('Team API is paid per use: everything your Codex agents do on it is billed to its owner. This starts now, for 1 agent.');
        expect(perUseWords(q({ agents: 0 }))).toContain('No Claude agent is running now; it starts with the next one.');
        expect(perUseWords(q({ afterSignIn: true }))).toContain('This starts once you are signed in, for 3 agents.');
        expect(perUseWords(q({ known: false }))).toBe('Genie does not know how Team API is paid, so it treats it as paid per use: what your Claude agents do on it may be billed to Example Org. This starts now, for 3 agents.');
    });
    it('the yes is kept only when it is exactly true, and only where a switch is asked for', () => {
        expect(accountsActionOf({ kind: 'switch', id: B, perUse: true })).toEqual({ kind: 'switch', id: B, perUse: true });
        expect(accountsActionOf({ kind: 'set-active', id: B, perUse: true })).toEqual({ kind: 'set-active', id: B, perUse: true });
        expect(accountsActionOf({ kind: 'use-another', method: 'console', perUse: true })).toEqual({ kind: 'use-another', method: 'console', perUse: true });
        for (const no of [undefined, 'true', 1, false]) expect(accountsActionOf({ kind: 'switch', id: B, perUse: no })).toEqual({ kind: 'switch', id: B });
        expect(accountsActionOf({ kind: 'sign-in', id: B, perUse: true })).toEqual({ kind: 'sign-in', id: B });
    });
});

describe('in the host: no account paid per use becomes the active one without the person\'s yes', () => {
    function world(pays: AccountPayment = 'perUse', over: Partial<ClaudeSignInPorts> = {}) {
        const book = new Map<string, AccountRecord>([[A, record(A, 'Main', { method: 'subscription' })], [B, record(B, 'Team API', { method: pays === 'perUse' ? 'console' : 'subscription' })]]);
        const active: string[] = [], said: Array<[string, AccountsAction | undefined]> = [], asked: boolean[] = [], switchedIn: string[] = [];
        const logins: Array<{ resolve: (s: { signedIn: boolean }) => void; reject: (e: unknown) => void }> = [];
        const s = new ClaudeSignIns({
            get: (id) => book.get(id) ?? null, activeId: () => active.at(-1) ?? A,
            addClaude: async (input) => { const a = record(C, input.label ?? 'Account 3', { method: input.method }); book.set(C, a); return a; },
            setActive: async (id) => { active.push(id); }, activated: () => {}, recordIdentity: async () => {}, forget: async (id) => { book.delete(id); }, removeDir: () => ({ ok: true }),
            open: async () => {}, changed: () => {}, tell: (words, retry) => { said.push([words, retry]); }, platform: 'linux',
            login: () => new Promise((resolve, reject) => { logins.push({ resolve, reject }); }),
            logout: async () => {}, describe: async () => ({ signedIn: false }), inUse: () => 0, signedInNow: async () => true,
            payment: async (_id, fresh) => { asked.push(fresh); return { payment: pays, billedTo: 'Example Org' }; }, agents: () => 3,
            prepare: () => {}, ended: () => {}, signedInActive: (_p, id) => { switchedIn.push(id); }, signedIn: () => {}, ...over,
        });
        const over_ = () => vi.waitFor(() => expect(s.view()).toEqual([]));
        return { s, book, active, said, asked, logins, switchedIn, over: over_ };
    }
    const question = { label: 'Team API', provider: 'claude', known: true, billedTo: 'Example Org', agents: 3 };

    it('Switch: the question first and nothing changed; the same with a yes switches', async () => {
        const w = world();
        const r = await w.s.switchTo(B);
        expect(r).toEqual({ ok: false, reason: perUseWords(question), confirm: question });
        expect([w.active, w.logins]).toEqual([[], []]);
        expect(await w.s.switchTo(B, undefined, { perUse: true })).toEqual({ ok: true });
        expect(w.active).toEqual([B]);
    });
    it('one whose payment is not known is asked about too', async () => {
        const w = world('unknown');
        expect(await w.s.switchTo(B)).toMatchObject({ ok: false, confirm: { known: false } });
        expect(w.active).toEqual([]);
    });
    it('a payment that cannot be read is not known', async () => {
        const w = world('subscription', { payment: async () => { throw new Error('no answer'); } });
        expect(await w.s.switchTo(B)).toMatchObject({ ok: false, confirm: { known: false, billedTo: null } });
    });
    it('CONTROL: a subscription switches with one click, and nothing is asked again of its provider for it', async () => {
        const w = world('subscription');
        expect(await w.s.switchTo(B)).toEqual({ ok: true });
        expect([w.active, w.asked]).toEqual([[B], [false]]);
    });
    it('the switch Genie makes by itself is refused, after its provider was asked how it is paid now', async () => {
        for (const pays of ['perUse', 'unknown'] as const) {
            const w = world(pays);
            const r = await w.s.switchTo(B, undefined, { signIn: false, perUse: true });
            expect(r).toEqual({ ok: false, reason: pays === 'perUse' ? 'Team API is paid per use, so Genie does not switch to it by itself.' : 'Genie does not know how Team API is paid, so it does not switch to it by itself.' });
            expect([w.active, w.asked]).toEqual([[], [true]]);
        }
        const w = world('subscription');
        expect(await w.s.switchTo(B, undefined, { signIn: false })).toEqual({ ok: true });
    });
    it('making it active by its id asks the same', async () => {
        const w = world();
        expect(await w.s.perUseAsked(B, false)).toEqual({ ok: false, reason: perUseWords(question), confirm: question });
        expect([await w.s.perUseAsked(B, true), await w.s.perUseAsked(A, false), await world('subscription').s.perUseAsked(B, false)]).toEqual([null, null, null]);
    });

    it('a signed-out Console account: asked before its sign-in opens; the yes goes with its Retry', async () => {
        const w = world('perUse', { signedInNow: async () => false });
        expect(await w.s.switchTo(B)).toEqual({ ok: false, reason: perUseWords({ ...question, afterSignIn: true }), confirm: { ...question, afterSignIn: true } });
        expect(w.logins).toEqual([]);
        expect(await w.s.switchTo(B, undefined, { perUse: true })).toEqual({ ok: true });
        w.logins[0]!.reject(new Error('no answer'));
        await w.over();
        expect(w.said.at(-1)![1]).toEqual({ kind: 'switch', id: B, perUse: true });
        await w.s.switchTo(B, undefined, { perUse: true });
        w.logins[1]!.resolve({ signedIn: true });
        await w.over();
        expect(w.active).toEqual([B]);
    });
    it('Sign in on it, without a switch, asks nothing and changes no active account; a Switch meanwhile asks', async () => {
        const w = world();
        expect(await w.s.signIn(B)).toEqual({ ok: true });
        expect(await w.s.switchTo(B)).toMatchObject({ ok: false, confirm: { afterSignIn: true } });
        w.logins[0]!.resolve({ signedIn: true });
        await w.over();
        expect(w.active).toEqual([]);
    });
    it('a signed-out one nobody knows the payment of signs in first: what it is paid by is known after', async () => {
        const w = world('unknown', { signedInNow: async () => false });
        expect(await w.s.switchTo(B)).toEqual({ ok: true });
        w.logins[0]!.resolve({ signedIn: true });
        await w.over();
        expect([w.active, w.said.at(-1)![0]]).toEqual([[], expect.stringContaining('Genie does not know how it is paid')]);
    });
    it('a yes given while it signs in is heard', async () => {
        const w = world();
        await w.s.signIn(B);
        expect(await w.s.switchTo(B, undefined, { perUse: true })).toEqual({ ok: true });
        w.logins[0]!.resolve({ signedIn: true });
        await w.over();
        expect(w.active).toEqual([B]);
    });

    it('a new Console account to switch to: asked before it is added; without the switch it is only added', async () => {
        const w = world();
        expect(await w.s.useAnother('console', undefined, { label: 'Studio' })).toMatchObject({ ok: false, confirm: { label: 'Studio', known: true, billedTo: null, agents: 3, afterSignIn: true } });
        expect([w.logins, w.book.has(C)]).toEqual([[], false]);
        expect(await w.s.useAnother('console', undefined, { label: 'Studio', activate: false })).toEqual({ ok: true });
        w.logins[0]!.resolve({ signedIn: true });
        await w.over();
        expect(w.active).toEqual([]);
        const yes = world();
        expect(await yes.s.useAnother('console', undefined, { label: 'Studio', perUse: true })).toEqual({ ok: true });
        yes.logins[0]!.reject(new Error('no answer'));
        await yes.over();
        expect(yes.said.at(-1)![1]).toEqual({ kind: 'use-another', method: 'console', label: 'Studio', perUse: true });
        await yes.s.useAnother('console', undefined, { label: 'Studio', perUse: true });
        yes.logins[1]!.resolve({ signedIn: true });
        await yes.over();
        expect(yes.active).toEqual([C]);
    });
    it('added as a subscription, but the sign-in turns out to be paid per use: signed in, not switched to, and said', async () => {
        for (const pays of ['perUse', 'unknown'] as const) {
            const w = world(pays);
            await w.s.useAnother('subscription', undefined, { label: 'Studio' });
            w.logins[0]!.resolve({ signedIn: true });
            await w.over();
            expect([w.active, w.asked, w.book.has(C)]).toEqual([[], [true], true]);
            expect(w.said.at(-1)![0]).toMatch(pays === 'perUse' ? /^Studio is signed in\. It is paid per use, so Genie has not switched to it\./ : /^Studio is signed in\. Genie does not know how it is paid, so it has not switched to it\./);
        }
        // CONTROL: a subscription is switched to, as before.
        const w = world('subscription');
        await w.s.useAnother('subscription', undefined, { label: 'Studio' });
        w.logins[0]!.resolve({ signedIn: true });
        await w.over();
        expect(w.active).toEqual([C]);
    });
});

describe('reading its usage is a turn somebody pays for: only the person asks for one', () => {
    function probes(costs: () => Promise<boolean>, over: Partial<UsageProbePorts> = {}) {
        let now = NOW, changed = 0; const read: string[] = [], offered: string[] = [];
        const room = { plan: null, window: '7d', leftPct: 60, resetsAtMs: RESET, over: false, windows: [] };
        const p = new UsageProbes({ read: async (a) => { read.push(a.id); return room; }, canRead: () => null, costs, lastReadingAt: () => null, offer: (a) => { offered.push(a.id); }, changed: () => { changed += 1; }, now: () => now, ...over });
        return { p, read, offered, changes: () => changed, later: (ms: number) => { now += ms; } };
    }
    const team = record(B, 'Team API', { method: 'console' });

    it('a Claude account that is not known to be a subscription costs; Codex reports its limits with no turn', () => {
        expect((['perUse', 'unknown', 'subscription'] as const).map((p) => [usageReadCosts('claude', p), usageReadCosts('codex', p)])).toEqual([[true, false], [true, false], [false, false]]);
    });
    it('the panel opening, staying open, a switch or a sign-in read nothing, and nothing says it is being read', async () => {
        const w = probes(async () => true);
        const first = w.p.request(team);
        expect(w.p.state(B)).toBeNull();
        expect(await first).toBe('skipped');
        w.later(PROBE_STALE_MS + 1);
        expect([await w.p.request(team), await w.p.request(team, { atOnce: true })]).toEqual(['skipped', 'skipped']);
        expect([w.read, w.offered, w.changes(), w.p.states()]).toEqual([[], [], 0, {}]);
    });
    it('the person asks: read once, and not again by itself', async () => {
        const w = probes(async () => true);
        expect(await w.p.request(team, { manual: true })).toBe('read');
        w.later(PROBE_STALE_MS + 1);
        expect(await w.p.request(team)).toBe('skipped');
        expect([w.read, w.offered]).toEqual([[B], [B]]);
    });
    it('when it cannot be told whether it costs, nothing is read', async () => {
        const w = probes(async () => { throw new Error('no answer'); });
        expect([await w.p.request(team), w.read]).toEqual(['skipped', []]);
    });
    it('one that turns out to be a subscription after all is read at the next asking, not 15 minutes later', async () => {
        let costs = true; const w = probes(async () => costs);
        await w.p.request(team);
        costs = false;
        expect([await w.p.request(team), w.read]).toEqual(['read', [B]]);
    });
    it('CONTROL: a subscription is read by itself, once in 15 minutes however many ask, and at once after a sign-in', async () => {
        let found = 0; const w = probes(async () => { found += 1; return false; });
        await Promise.all([w.p.request(team), w.p.request(team)]);
        expect([await w.p.request(team), w.read, found]).toEqual(['skipped', [B], 1]);
        expect([await w.p.request(team, { atOnce: true }), w.read]).toEqual(['read', [B, B]]);
    });
    it('the person asking while Genie is finding out makes one read, not two', async () => {
        let answer!: (costs: boolean) => void;
        const w = probes(() => new Promise<boolean>((done) => { answer = done; }));
        const own = w.p.request(team);
        expect(await w.p.request(team, { manual: true })).toBe('read');
        answer(false);
        expect([await own, w.read]).toEqual(['skipped', [B]]);
    });
    it.each<[string, boolean | null, 'sent' | 'before', [string, number, string | undefined]]>([
        ['a paid one is not sent a second time by itself, and says it was ended', true, 'sent', ['failed', 1, 'ended']],
        ['nor is one that cannot be told to be free', null, 'sent', ['failed', 1, 'ended']],
        ['a paid one ended before anything was sent is made after the update', true, 'before', ['read', 1, undefined]],
        ['CONTROL: a subscription is read again, whole', false, 'sent', ['read', 2, undefined]],
    ])('the person\'s read is ended by an update of Claude Code: %s', async (_name, costly, when, expected) => {
        vi.useFakeTimers();
        try {
            const room = { plan: null, window: '7d', leftPct: 60, resetsAtMs: RESET, over: false, windows: [] };
            const readings = new CliReadings(new ProviderHold(() => {}), () => {});
            let sent = 0, asked = 0, answer!: () => void;
            const w = probes(async () => { if (costly === null) throw new Error('no answer'); return costly; }, {
                turn: (a, read) => readings.run(a.provider, read),
                canRead: () => { asked += 1; return when === 'before' && asked === 1 ? new Promise<null>((done) => { answer = () => done(null); }) : null; },
                read: (_a, r) => new Promise((ok, fail) => { sent += 1; if (when === 'before' || sent === 2) ok(room); else r!.signal.addEventListener('abort', () => fail(new Error('ended'))); }),
            });
            const got = w.p.request(team, { manual: true });
            await vi.advanceTimersByTimeAsync(0);
            const update = readings.updating('claude', 'updating', async () => {});
            await vi.advanceTimersByTimeAsync(READING_WAIT_MS);
            if (when === 'before') answer();
            await vi.advanceTimersByTimeAsync(0);
            await update;
            const outcome = await got, state = w.p.state(B);
            expect([outcome, sent, state?.state === 'failed' ? state.code : undefined]).toEqual(expected);
        } finally { vi.useRealTimers(); }
    });
    it('the host asks its provider afresh how it is paid, and only the person\'s own click counts as asking', () => {
        const host = src('src/main/genie-host.ts');
        expect(host).toContain('costs: async (account) => usageReadCosts(account.provider, (await paymentOf(account.id, true)).payment),');
        expect(host.match(/usageProbes\.request\([^\n]*manual: true/g)).toEqual(['usageProbes.request(account, action.manual === true ? { manual: true']);
        expect(host).toContain('void usageProbes.request(account, { atOnce: true });');
    });
});

describe('in the windows', () => {
    const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let host: HTMLDivElement, root: Root;
    beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; });
    type Act = (action: AccountsAction) => Promise<AccountsActResult>;
    const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
    const click = async (el: Element | null) => { await act(async () => { if (!el) throw new Error('nothing to click'); (el as HTMLElement).click(); await flush(); }); };
    const KNOWN = [
        { id: A, provider: 'claude', label: 'Main', identity: { email: 'main@example.invalid', plan: 'max' }, configDir: '/g/a', method: 'subscription' as const },
        { id: B, provider: 'claude', label: 'Team API', identity: { email: null, plan: null }, configDir: '/g/b', method: 'console' as const },
        { id: C, provider: 'claude', label: 'Spare', identity: { email: 'spare@example.invalid', plan: 'pro' }, configDir: '/g/c', method: 'subscription' as const },
        { id: D, provider: 'claude', label: 'Odd', identity: { email: 'odd@example.invalid', plan: null } },
    ];
    const LIVE = { [A]: live(), [B]: perUse(), [C]: live({ plan: 'pro' }) };
    const view = (active: string) => accountsView(KNOWN, [], { claude: active }, LIVE)[0]!;
    const chip = (active: string, onAct: Act = async () => ({ ok: true })) => act(() => root.render(<AccountsChip view={view(active)} offer={null} now={NOW} onAccountsAct={onAct} />));
    const popover = async (active: string, onAct?: Act) => { chip(active, onAct); await click(host.querySelector('[data-account-chip="claude"]')); return document.querySelector('[data-account-popover="claude"]')!; };
    const settings = (onAct: Act) => act(() => root.render(<AccountsSettings snapshot={{ providers: [view(A)], offers: [] } as AccountsSnapshot} offerWindows="both" onSetOfferWindows={() => {}} onAct={onAct} now={NOW} />));
    const badge = (el: Element | null) => el?.querySelector('[data-account-per-use]') ?? null;
    /** The host's own answer: the question, until the yes. */
    const Q: PerUseQuestion = { label: 'Team API', provider: 'claude', known: true, billedTo: 'Example Org', agents: 3 };
    const asks = () => vi.fn<Act>(async (a) => ('perUse' in a && a.perUse === true) || (a.kind !== 'switch' && a.kind !== 'set-active' && a.kind !== 'use-another') ? { ok: true } : { ok: false, reason: perUseWords(Q), confirm: Q });
    const sent = (f: ReturnType<typeof asks>) => f.mock.calls.map((c) => c[0]).filter((a) => a.kind !== 'read-usage');

    it('the header says it on the active account, and only there', () => {
        chip(B);
        expect(badge(host.querySelector('[data-account-chip="claude"]'))!.textContent).toBe('Paid per use');
        expect(host.querySelector('[data-account-chip="claude"]')!.getAttribute('aria-label')).toContain('paid per use');
        chip(A);
        expect(badge(host.querySelector('[data-account-chip="claude"]'))).toBeNull();
        // Not known is not said to be paid per use.
        chip(D);
        const odd = host.querySelector('[data-account-chip="claude"]')!;
        expect(badge(odd)!.textContent).toBe('Payment not known');
        expect(odd.getAttribute('aria-label')).toMatch(/, payment not known/);
        expect(odd.getAttribute('aria-label')).not.toContain('paid per use');
    });
    it('the list says it on each, and of one whose payment is not known just that, with why', async () => {
        const pop = await popover(A);
        const said = Object.fromEntries([A, B, C, D].map((id) => [id, badge(pop.querySelector(`[data-account="${id}"]`))?.textContent ?? null]));
        expect(said).toEqual({ [A]: null, [B]: 'Paid per use', [C]: null, [D]: 'Payment not known' });
        expect(badge(pop.querySelector(`[data-account="${D}"]`))!.getAttribute('title')).toContain('does not know how this account is paid');
        expect(badge(pop.querySelector(`[data-account="${B}"]`))!.getAttribute('title')).not.toContain('does not know');
        expect(pop.textContent).not.toContain('API usage');
    });
    it('one that is signed out is only said to be paid per use when that is known', () => {
        const out = live({ signedIn: false, billing: 'none', method: 'none', plan: null });
        const both = accountsView([KNOWN[1]!, { ...KNOWN[3]!, configDir: '/g/d' }], [], { claude: B }, { [B]: out, [D]: out })[0]!;
        expect(both.accounts.map((a) => [a.label, a.perUse])).toEqual([['Team API', 'known'], ['Odd', undefined]]);
    });
    const READ = '[data-account-usage-paid]';
    it('its usage says it is read only when asked for, with a small button that says it costs a little and asks for that one', async () => {
        for (const active of [A, B]) {
            const onAct = asks(), pop = await popover(active, onAct);
            const says = [A, B, C, D].map((id) => pop.querySelector(`[data-account="${id}"] ${READ}`)?.textContent ?? null);
            expect(says).toEqual([null, expect.stringMatching(/^Paid per use: read only when you ask/), null, expect.stringMatching(/^Usage unknown[.] Payment not known: read only when you ask/)]);
            expect(pop.querySelector(`[data-account="${D}"] [data-action="check-usage"]`)!.textContent).toMatch(/Read once, may cost a little/);
            const card = pop.querySelector(`[data-account="${B}"]`)!, button = card.querySelector('[data-action="check-usage"]')!;
            expect([button.textContent, card.textContent]).toEqual([expect.stringMatching(/Read once.*costs a little/), expect.not.stringContaining('Usage unknown')]);
            expect(card.querySelectorAll('[data-action="check-usage"]')).toHaveLength(1);
            await click(button);
            expect(onAct.mock.calls.at(-1)![0]).toEqual({ kind: 'read-usage', provider: 'claude', id: B, manual: true });
            // CONTROL: a subscription as before.
            expect(pop.querySelector(`[data-account="${C}"] [data-action="check-usage"]`)!.textContent).toContain('Check usage now');
            await click(host.querySelector('[data-account-chip="claude"]'));
        }
    });
    it('Settings says the same in the row, with the button there and not in the menu', async () => {
        const onAct = asks(); settings(onAct);
        const row = (id: string) => host.querySelector(`[data-settings-account="${id}"]`)!;
        expect([A, B, C, D].map((id) => row(id).querySelector(READ) !== null)).toEqual([false, true, false, true]);
        await click(row(B).querySelector(`${READ} [data-action="check-usage"]`));
        expect(onAct.mock.calls.at(-1)![0]).toEqual({ kind: 'read-usage', provider: 'claude', id: B, manual: true });
        const items = async (id: string) => { await click(row(id).querySelector('[data-row-menu]')); const out = [...document.querySelectorAll('[data-row-item]')].map((e) => e.textContent!.trim()); await click(row(id).querySelector('[data-row-menu]')); return out; };
        expect(await items(B)).not.toContain('Check usage now');
        expect(await items(C)).toContain('Check usage now');
    });
    it('one nobody is signed in to has no button that reads it: there is nothing to read', async () => {
        const out = accountsView(KNOWN, [], { claude: A }, { ...LIVE, [B]: live({ signedIn: false, billing: 'none', method: 'none', plan: null }) })[0]!;
        act(() => root.render(<><AccountsChip view={out} offer={null} now={NOW} onAccountsAct={async () => ({ ok: true })} /><AccountsSettings snapshot={{ providers: [out], offers: [] } as AccountsSnapshot} offerWindows="both" onSetOfferWindows={() => {}} onAct={async () => ({ ok: true })} now={NOW} /></>));
        await click(host.querySelector('[data-account-chip="claude"]'));
        for (const place of [document.querySelector(`[data-account-popover="claude"] [data-account="${B}"]`)!, host.querySelector(`[data-settings-account="${B}"]`)!]) {
            expect([place.querySelector(READ)!.textContent, place.querySelector('[data-action="check-usage"]')]).toEqual(['Paid per use: not read by itself', null]);
        }
        // CONTROL: the other one, signed in or not known, has it.
        expect(host.querySelector(`[data-settings-account="${D}"] ${READ} [data-action="check-usage"]`)).not.toBeNull();
    });
    it('while the person\'s read runs it says so, and the button waits', async () => {
        const busy = accountsView(KNOWN, [], { claude: A }, LIVE, { usage: { [B]: { state: 'reading' } } })[0]!;
        act(() => root.render(<AccountsChip view={busy} offer={null} now={NOW} onAccountsAct={async () => ({ ok: true })} />));
        await click(host.querySelector('[data-account-chip="claude"]'));
        const card = document.querySelector(`[data-account-popover="claude"] [data-account="${B}"]`)!;
        expect(card.querySelector('[data-account-usage-reading]')).not.toBeNull();
        const button = card.querySelector<HTMLButtonElement>(`${READ} [data-action="check-usage"]`)!;
        expect([button.disabled, button.getAttribute('data-host-action'), button.getAttribute('aria-busy')]).toEqual([true, 'accounts.read-usage', 'true']);
        // Its work is drawn once, at the button; and no button is moved to the middle of its card.
        expect(card.querySelectorAll('.animate-spin')).toHaveLength(1);
        expect(button.contains(card.querySelector('.animate-spin'))).toBe(true);
        expect([...document.querySelectorAll('[data-account-popover="claude"] [data-action="check-usage"]')].filter((b) => b.closest('[data-usage-ask], [data-account-usage-paid]') === null)).toEqual([]);
        // CONTROL: another account's, which is not being read, does not wait.
        const other = document.querySelector<HTMLButtonElement>(`[data-account-popover="claude"] [data-account="${C}"] [data-action="check-usage"]`)!;
        expect([other.disabled, other.getAttribute('data-host-action')]).toEqual([false, 'accounts.read-usage']);
    });
    it('CONTROL: a Codex account billed by use is read as today: that costs nothing', async () => {
        const one = accountsView([{ id: B, provider: 'codex', label: 'Studio', identity: { email: 'studio@example.invalid', plan: 'team_usage_based' }, configDir: '/g/b' }], [], { codex: B })[0]!;
        act(() => root.render(<AccountsChip view={one} offer={null} now={NOW} onAccountsAct={async () => ({ ok: true })} />));
        await click(host.querySelector('[data-account-chip="codex"]'));
        const card = document.querySelector(`[data-account-popover="codex"] [data-account="${B}"]`)!;
        expect([badge(card)?.textContent, card.querySelector(READ), card.querySelector('[data-action="check-usage"]')!.textContent]).toEqual(['Paid per use', null, expect.stringContaining('Check usage now')]);
    });
    it('a plan billed by use has the name of one that is not: what it costs is taken from the plan as it was said (Tynn #1236)', () => {
        const studio = (plan: string) => accountsView([{ id: B, provider: 'codex', label: 'Studio', identity: { email: null, plan }, configDir: '/g/b' }], [], { codex: B })[0]!.accounts[0]!;
        expect(['self_serve_business_usage_based', 'business'].map((plan) => [studio(plan).plan, studio(plan).perUse])).toEqual([['Business', 'known'], ['Business', undefined]]);
    });
    it('a window that may only look shows the question and no button that answers it (Tynn #1265)', () => {
        const buttons = (reason: string | null) => { act(() => root.render(<OnlyLookProvider reason={reason}><PerUseConfirm question={Q} of={B} onConfirm={() => {}} onCancel={() => {}} /></OnlyLookProvider>)); return [host.textContent!.includes('Example Org'), host.querySelectorAll('button').length]; };
        expect([buttons(null), buttons('Only looking')]).toEqual([[true, 2], [true, 0]]);
    });
    it('they are not among the accounts to switch to next, but under a heading of their own', async () => {
        const pop = await popover(A);
        const ranked = [...pop.querySelectorAll('[data-switch-rank]')].map((e) => e.getAttribute('data-account'));
        expect(ranked).toEqual([C]);
        const group = pop.querySelector('[data-accounts-per-use]')!;
        expect([...group.querySelectorAll('[data-account]')].map((e) => e.getAttribute('data-account'))).toEqual([B, D]);
        expect(group.querySelectorAll('[data-action="account-switch"]')).toHaveLength(2);
    });
    it('that heading, and the words where none is left to suggest, say what is known of them', async () => {
        const offer = { id: 'o', provider: 'claude', accountId: A, label: 'Main', window: '5h', leftPct: 2, over: false, resetsAtMs: RESET, targets: [] } as const;
        const seen: string[][] = [];
        for (const others of [[B], [D], [B, D]]) {
            const some = accountsView(KNOWN.filter((a) => a.id === A || others.includes(a.id)), [], { claude: A }, LIVE)[0]!;
            act(() => root.render(<AccountsChip key={others.join()} view={some} offer={offer} now={NOW} onAccountsAct={async () => ({ ok: true })} />));
            await click(host.querySelector('[data-account-chip="claude"]'));
            const pop = document.querySelector('[data-account-popover="claude"]')!;
            seen.push([pop.querySelector('[data-accounts-per-use] > span')!.textContent!, pop.querySelector('[data-switch-offer]')!.textContent!, pop.querySelector('[data-accounts-others-list]')!.textContent!]);
        }
        const none = 'account known to be a subscription';
        expect(seen).toEqual([
            ['Paid per use', expect.stringContaining('No other signed-in Claude Code subscription has room.'), expect.stringContaining('No other Claude Code subscription yet.')],
            ['Payment not known', expect.stringContaining(`No other signed-in Claude Code ${none} has room.`), expect.stringContaining(`No other Claude Code ${none} yet.`)],
            ['Paid per use or not known', expect.stringContaining(`No other signed-in Claude Code ${none} has room.`), expect.stringContaining(`No other Claude Code ${none} yet.`)],
        ]);
    });
    it('the question names itself by what is known too', () => {
        for (const [known, says] of [[true, 'paid per use'], [false, 'payment not known']] as const) {
            act(() => root.render(<PerUseConfirm question={{ ...Q, known }} of={B} onConfirm={() => {}} onCancel={() => {}} />));
            expect(host.querySelector('[data-per-use-confirm]')!.getAttribute('aria-label')).toBe(`Switch to Team API, ${says}`);
        }
    });
    it('Settings says it in the row', () => {
        settings(async () => ({ ok: true }));
        expect([A, B, C, D].map((id) => badge(host.querySelector(`[data-settings-account="${id}"]`))?.textContent ?? null)).toEqual([null, 'Paid per use', null, 'Payment not known']);
    });

    it.each(['the popover', 'Settings'])('%s: Switch asks once, with who is billed and for how many agents; Cancel changes nothing, the yes switches', async (where) => {
        const onAct = asks();
        const place = where === 'Settings' ? (settings(onAct), host) : await popover(A, onAct);
        const row = () => place.querySelector(where === 'Settings' ? `[data-settings-account="${B}"]` : `[data-account="${B}"]`)!;
        const ask = () => place.querySelector('[data-per-use-confirm]');
        await click(row().querySelector('[data-action="account-switch"]'));
        expect(ask()!.textContent).toContain(perUseWords(Q));
        expect(ask()!.textContent).toMatch(/billed to Example Org.*3 agents/);
        // A question, not a failure.
        expect(place.querySelector('[data-account-refused]')).toBeNull();
        await click(ask()!.querySelector('[data-action="per-use-cancel"]'));
        expect([ask(), sent(onAct).length]).toEqual([null, 1]);
        await click(row().querySelector('[data-action="account-switch"]'));
        await click(ask()!.querySelector('[data-action="per-use-confirm"]'));
        expect(ask()).toBeNull();
        const calls = sent(onAct);
        expect(calls.at(-1)).toEqual({ ...calls[0], perUse: true });
        expect(calls).toHaveLength(3);
    });

    /** The host as `asks`, but its answer to a yes waits for `answer`. */
    const slow = () => {
        const plain = asks(), waits: Array<(r: AccountsActResult) => void> = [];
        const onAct = vi.fn((action: AccountsAction): Promise<AccountsActResult> => ('perUse' in action ? new Promise((ok) => { waits.push(ok); }) : plain(action)));
        return { onAct, answer: (r: AccountsActResult) => act(async () => { waits.shift()!(r); await flush(); }) };
    };
    it.each(['the popover', 'Settings'])('%s: the yes works from the press until the host answers, once; a refusal takes the place of the question (Tynn #1285)', async (where) => {
        const { onAct, answer } = slow();
        const place = where === 'Settings' ? (settings(onAct), host) : await popover(A, onAct);
        const row = () => place.querySelector(where === 'Settings' ? `[data-settings-account="${B}"]` : `[data-account="${B}"]`)!;
        const ask = () => place.querySelector('[data-per-use-confirm]');
        const yes = () => ask()!.querySelector<HTMLButtonElement>('[data-action="per-use-confirm"]')!;
        const yeses = () => onAct.mock.calls.filter(([a]) => 'perUse' in a).length;
        for (const result of [{ ok: false, reason: 'The account is signed out.' }, { ok: true }] as const) {
            await click(row().querySelector('[data-action="account-switch"]'));
            expect([yes().getAttribute('data-host-action'), yes().disabled, ask()!.textContent]).toEqual(['accounts.switch', false, expect.stringContaining('Cancel')]);
            const before = yeses();
            await click(yes()); await click(yes());
            expect([yeses() - before, yes().getAttribute('aria-busy'), yes().disabled]).toEqual([1, 'true', true]);
            // Already sent: the other button only puts the question away, and says no more than that.
            expect(ask()!.querySelector('[data-action="per-use-cancel"]')!.textContent).toBe('Close');
            await answer(result);
            expect(ask()).toBeNull();
            expect(place.querySelector('[data-account-refused]')?.textContent ?? null).toEqual(result.ok ? null : expect.stringContaining('The account is signed out.'));
        }
    });

    it('the answer about one account leaves the question about another', async () => {
        const { onAct, answer } = slow();
        const pop = await popover(A, onAct), ask = () => pop.querySelector('[data-per-use-confirm]');
        await click(pop.querySelector(`[data-account="${B}"] [data-action="account-switch"]`));
        await click(ask()!.querySelector('[data-action="per-use-confirm"]'));
        await click(pop.querySelector(`[data-account="${D}"] [data-action="account-switch"]`));
        expect(ask()!.querySelector<HTMLButtonElement>('[data-action="per-use-confirm"]')!.disabled).toBe(false);
        await answer({ ok: true });
        expect(ask()).not.toBeNull();
    });

    it('Add account: with Console chosen, the switch to it is off until the person turns it on; then the host asks', async () => {
        const onAct = asks();
        const pop = await popover(A, onAct);
        const open = async () => { await click(pop.querySelector('[data-action="account-add"]')); return pop.querySelector('[data-add-account]')!; };
        const tick = (form: Element) => form.querySelector('[data-add-account-activate] input, [data-add-account-activate] [role="checkbox"]')!;
        const ticked = (form: Element) => { const t = tick(form); return t instanceof HTMLInputElement ? t.checked : t.getAttribute('aria-checked') === 'true'; };
        const choose = (form: Element, name: RegExp) => click([...form.querySelectorAll('[data-add-account-method] button, [data-add-account-method] [role="radio"]')].find((b) => name.test(b.textContent ?? '')) ?? null);
        const name = async (form: Element) => { const field = form.querySelector<HTMLInputElement>('input:not([type="checkbox"]):not([type="radio"])')!; await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Studio'); field.dispatchEvent(new Event('input', { bubbles: true })); }); };
        const send = (form: Element) => act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
        let form = await open();
        expect(ticked(form)).toBe(true);
        await choose(form, /Console/);
        expect([ticked(form), form.textContent]).toEqual([false, expect.stringContaining('Console (paid per use)')]);
        await choose(form, /subscription/);
        expect(ticked(form)).toBe(true);
        await choose(form, /Console/);
        await name(form); await send(form);
        expect(sent(onAct)).toEqual([{ kind: 'use-another', method: 'console', label: 'Studio', activate: false }]);
        form = await open();
        await choose(form, /Console/); await click(tick(form)); await name(form); await send(form);
        await click(pop.querySelector('[data-per-use-confirm] [data-action="per-use-confirm"]'));
        expect(sent(onAct).slice(1)).toEqual([{ kind: 'use-another', method: 'console', label: 'Studio' }, { kind: 'use-another', method: 'console', label: 'Studio', perUse: true }]);
    });
});

it('how an account is paid is read again when it must be fresh, or was last read too long ago', async () => {
    let plan = 'plus', reads = 0;
    const book = [record(B, 'Second', { provider: 'codex' })];
    const states = new CodexAccountsLive({ accounts: () => book, recordIdentity: async () => {}, changed: () => {}, describe: async () => { reads += 1; return { signedIn: true, subscriptionType: plan }; } });
    expect((await states.upToDate(60_000))[B]!.plan).toBe('plus');
    plan = 'self_serve_business_usage_based';
    expect([(await states.upToDate(60_000))[B]!.plan, reads]).toEqual(['plus', 1]);
    expect([(await states.upToDate(0))[B]!.plan, reads]).toEqual(['self_serve_business_usage_based', 2]);
    expect((await states.upToDate(60_000, Date.now() + 61_000))[B]).toBeDefined();
    expect(reads).toBe(3);
});

it('the host and the other windows are wired to it', () => {
    const host = src('src/main/genie-host.ts');
    // Every way to the active account goes through the question: by id, by a switch, by a new account.
    expect(host).toMatch(/const asked = await signInsOf\(target\.id\)\.perUseAsked\(target\.id, action\.perUse === true\);\n\s*if \(asked\) return asked;\n(?:\s*\/\/ A cloud account goes by Switch \(Tynn #752\)[^\n]*\n\s*if \(target\.cloud !== undefined\) \{ const switched = await claudeSignIns\.switchTo\(target\.id, context, \{ perUse: action\.perUse === true \}\);[^\n]*\n)\s*await makeActive\(target\.provider, target\.id\);/);
    expect(host).toMatch(/switchTo\(action\.id, context, \{ perUse: action\.perUse === true \}\)/);
    expect(host).toMatch(/useAnother\(action\.method, context, \{ label: action\.label, activate: action\.activate, perUse: action\.perUse \}\)/);
    expect(host).toMatch(/payment: paymentOf,\n\s*agents: \(\) => host\.runningOf\(own\)/);
    expect(host).toMatch(/fresh \? await lives\.nowOf\(id\) : \(await lives\.upToDate\(60_000, Date\.now\(\), MESSAGE_WAIT_MS\)\)/);
    // A switch by a name has nowhere to say yes: it is sent to the menu.
    expect(host.match(/= askedInTheMenu\(await (claude|codex)SignIns\.switchTo\(/g)).toHaveLength(2);
    // Outside the panel (the line in the chat, a retry in a notice) the same question is asked in a notice.
    const app = src('src/renderer/App.tsx');
    expect(app).toMatch(/if \(r\.confirm\) \{ showAlert\(\{ title: r\.confirm\.known \? PAID_PER_USE : PAYMENT_UNKNOWN, body: r\.reason, action: \{ label: 'Switch', run: \(\) => \{ void actOnAccounts\(confirmedAction\(action\), title\); \} \} \}\); return; \}/);
});
