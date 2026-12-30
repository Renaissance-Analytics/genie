// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { accountsView, type KnownAccountRecord } from '../src/core/accounts-view.js';
import type { ClaudeAccountLive } from '../src/core/claude-accounts.js';
import type { Headroom } from '../src/core/headroom.js';
import type { SwitchOffer } from '../src/core/switch-offer.js';
import { USAGE_FAILURE } from '../src/core/usage-failure.js';
import type { UsageProbeState } from '../src/core/usage-probe.js';
import { CodexAccountsLive, usageReadRefusal } from '../src/main/claude-accounts-live.js';
import { AccountsChip } from '../src/renderer/components/AccountsChip.js';
import { AccountsSettings } from '../src/renderer/components/AccountsSettings.js';

/**
 * NOTHING MOVES ON THE ACCOUNTS PAGE WHEN SOMETHING IS SAID (Tynn #1591). A line under one account pushed the cards below it down, a longer
 * badge took a line more and moved Check usage now, a reading changed the order of the cards, and the switch offer came in above all of it.
 * Here: what stands where. That nothing moves is measured in the real window by scripts/account-cards-stay-cdp.mjs. Fixtures name no person.
 */
const NOW = Date.UTC(2026, 11, 30, 9), HOUR = 3_600_000;
const MAIN = `account_${'a'.repeat(32)}`, STUDIO = `account_${'b'.repeat(32)}`, LAB = `account_${'c'.repeat(32)}`, NEW = `account_${'d'.repeat(32)}`;
const known = (id: string, label: string): KnownAccountRecord => ({ id, provider: 'claude', label, identity: { email: `${label.toLowerCase()}@example.invalid`, plan: 'max' }, method: 'subscription' });
const KNOWN = [known(MAIN, 'Main'), known(STUDIO, 'Studio'), known(LAB, 'Lab')], LATER = known(NEW, 'New');
const signedIn = { signedIn: true, org: null, loginExpiresAt: null, billing: 'subscription', check: { state: 'ready' } } as unknown as ClaudeAccountLive;
const nobody = { ...signedIn, signedIn: false, check: { state: 'signedOut' } } as unknown as ClaudeAccountLive;
const elsewhere = { ...nobody, elsewhere: true } as unknown as ClaudeAccountLive;
const view = (used: Readonly<Record<string, number>>, extras: { active?: string; accounts?: KnownAccountRecord[]; live?: Record<string, ClaudeAccountLive>; usage?: Record<string, UsageProbeState> } = {}) => {
    const accounts = extras.accounts ?? KNOWN;
    const readings = Object.entries(used).map(([accountId, pct]) => ({ provider: 'claude', accountId, runId: 'r', room: {} as Headroom, windows: [{ refreshed: false as const, window: '7d', leftPct: 100 - pct, over: false, resetsAtMs: NOW + 40 * HOUR }] }));
    const live = extras.live ?? Object.fromEntries(accounts.map((a) => [a.id, signedIn]));
    return accountsView(accounts, readings, { claude: extras.active ?? MAIN }, live, { usage: extras.usage ?? {} } as Parameters<typeof accountsView>[4])[0]!;
};
const failed = (code: string): UsageProbeState => ({ state: 'failed', code, reason: 'as it was said', at: NOW });
const OFFER: SwitchOffer = { id: 'o', provider: 'claude', accountId: MAIN, label: 'Main', window: '7d', leftPct: 4, over: false, resetsAtMs: NOW + 40 * HOUR, targets: [{ accountId: LAB, label: 'Lab', room: 'reported', leftPct: 95, resetsAtMs: NOW + HOUR, window: '7d' }] };

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; });
const panel = () => document.querySelector('[data-account-popover="claude"]');
const draw = (v: ReturnType<typeof view>, offer: SwitchOffer | null = null) => act(() => root.render(<AccountsChip view={v} offer={offer} now={NOW} onAccountsAct={() => Promise.resolve({ ok: true })} />));
const press = () => act(() => { host.querySelector('[data-account-chip="claude"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const order = () => [...panel()!.querySelectorAll('[data-accounts-others-list] section[data-account]')].map((el) => [...KNOWN, LATER].find((a) => a.id === el.getAttribute('data-account'))!.label);
const card = (id: string) => panel()!.querySelector(`section[data-account="${id}"]`)!;

describe('the order of the other accounts', () => {
    it('is kept while the panel is open, whatever a reading says, and made again when it is opened', () => {
        draw(view({ [STUDIO]: 10, [LAB]: 60 })); press();
        const first = order();
        expect([...first].sort()).toEqual(['Lab', 'Studio']);
        draw(view({ [STUDIO]: 97, [LAB]: 5 }));
        expect(order()).toEqual(first);
        press(); expect(panel()).toBeNull();
        press();
        // CONTROL: those readings do rank them the other way.
        expect(order()).toEqual([...first].reverse());
    });

    it('is made again when another account becomes the active one', () => {
        draw(view({ [STUDIO]: 97, [LAB]: 5, [MAIN]: 1 })); press();
        expect(order()).toEqual(['Lab', 'Studio']);
        // CONTROL: Main has the most room now, so it is ranked first, not put last as one that came later.
        draw(view({ [STUDIO]: 97, [LAB]: 5, [MAIN]: 1 }, { active: STUDIO }));
        expect(order()).toEqual(['Main', 'Lab']);
    });

    it('an account added meanwhile comes last, and one that is gone leaves', () => {
        draw(view({ [STUDIO]: 50, [LAB]: 60 })); press();
        const first = order();
        draw(view({ [STUDIO]: 50, [LAB]: 60, [NEW]: 1 }, { accounts: [...KNOWN, LATER] }));
        expect(order()).toEqual([...first, 'New']);
        draw(view({ [LAB]: 60, [NEW]: 1 }, { accounts: [KNOWN[0]!, KNOWN[2]!, LATER] }));
        expect(order()).toEqual(['Lab', 'New']);
    });
});

describe('a long name with a long address', () => {
    it('is cut in a narrow card, and all of both is there when the mouse is on it', () => {
        draw(view({}, { accounts: KNOWN })); press();
        const said = (id: string, words: string) => [...card(id).querySelectorAll('[title]')].some((el) => el.textContent!.includes(words) && el.getAttribute('title')!.includes(words));
        expect([said(STUDIO, 'Studio'), said(MAIN, 'Main'), said(MAIN, 'main@example.invalid')]).toEqual([true, true, true]);
    });
});

describe('the one line of a card', () => {
    const states: ReadonlyArray<readonly [string, UsageProbeState | undefined]> = [
        ['nothing', undefined], ['reading', { state: 'reading' } as UsageProbeState], ['again', { state: 'again', at: NOW } as unknown as UsageProbeState],
        ...Object.values(USAGE_FAILURE).map((code) => [code, failed(code)] as const), ['server_error', failed('server_error')],
    ];
    it.each(states)('%s: each card has its line, one and no more, in the panel and in Settings', (_name, said) => {
        const v = view({ [MAIN]: 10, [STUDIO]: 10 }, { usage: said ? Object.fromEntries(KNOWN.map((a) => [a.id, said])) : {} });
        draw(v); press();
        expect(KNOWN.map((a) => card(a.id).querySelectorAll('[data-account-line]').length)).toEqual([1, 1, 1]);
        act(() => root.render(<AccountsSettings snapshot={{ providers: [v], offers: [] }} offerWindows="both" onSetOfferWindows={() => {}} now={NOW} />));
        expect(KNOWN.map((a) => host.querySelectorAll(`[data-settings-account="${a.id}"] [data-account-line]`).length)).toEqual([1, 1, 1]);
    });

    it('says it in a few words; the whole of it is one press away', () => {
        draw(view({ [MAIN]: 10 }, { usage: { [STUDIO]: failed('server_error') } })); press();
        const line = card(STUDIO).querySelector('[data-account-line]'), why = line?.querySelector('details[data-usage-why]') as HTMLDetailsElement | null | undefined;
        expect(why?.open).toBe(false);
        expect(why!.querySelector('summary')!.textContent).toBe('Claude had an errorWhy');
        expect(why!.querySelector('summary')!.getAttribute('title')).toBe('Claude had an error');
        expect(why!.querySelector('[data-account-usage-failed]')!.textContent).toContain("Claude's service had an error, so this account's usage couldn't be read.");
    });
});

describe('what comes and goes by itself', () => {
    it('the switch offer stands last, under everything the signed-in account can be asked, so nothing moves when it comes or goes', () => {
        draw(view({ [MAIN]: 96, [LAB]: 5 }), OFFER); press();
        const pane = panel()!.querySelector('[data-accounts-pane="active"]')!, offer = pane.querySelector('[data-switch-offer]')!;
        expect(offer.textContent).toMatch(/Lab/);
        const after = [...pane.querySelectorAll('button, [data-account-line], [data-account-badges]')].filter((el) => !offer.contains(el) && (offer.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
        expect(after.map((el) => el.textContent)).toEqual([]);
        expect(pane.querySelectorAll('[data-action="check-usage"]').length).toBeGreaterThan(0);
    });

    /** The notices of the signed-in account's pane, and what of the account stands under the first of them. */
    const notices = () => {
        const pane = panel()!.querySelector('[data-accounts-pane="active"]')!, all = [...pane.querySelectorAll('[data-switch-offer], [data-accounts-still-on], [data-accounts-way-back]')], account = card(MAIN);
        return { names: all.map((el) => ['switch-offer', 'accounts-still-on', 'accounts-way-back'].find((n) => el.hasAttribute(`data-${n}`))), under: all.filter((el) => (account.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).length };
    };
    const main = view({ [MAIN]: 96, [LAB]: 5 }), STILL = [{ accountId: LAB, label: 'Lab', count: 1 }], BACK = { back: true, words: 'Main has room again.' };
    const withThese = (more: object) => ({ ...main, ...more }) as typeof main;

    it('so do the agents that still switch, and the way back', () => {
        draw(withThese({ stillOn: STILL })); press();
        expect(notices()).toEqual({ names: ['accounts-still-on'], under: 1 });
        draw(withThese({ stillOn: STILL, activeOut: BACK }));
        expect(notices()).toEqual({ names: ['accounts-still-on', 'accounts-way-back'], under: 2 });
        draw(main);
        expect(notices()).toEqual({ names: [], under: 0 });
    });

    it('one that comes while another is there stands under it, whichever was first', () => {
        draw(withThese({ stillOn: STILL })); press();
        draw(withThese({ stillOn: STILL }), OFFER);
        expect(notices().names).toEqual(['accounts-still-on', 'switch-offer']);
        draw(main, OFFER);
        draw(withThese({ stillOn: STILL }), OFFER);
        expect(notices().names).toEqual(['switch-offer', 'accounts-still-on']);
    });
});

describe("somebody else's sign-in is gone again", () => {
    const lineOf = (live: ClaudeAccountLive, last?: UsageProbeState) => view({}, { live: { [MAIN]: live, [STUDIO]: signedIn, [LAB]: signedIn }, usage: last ? { [MAIN]: last } : {} }).accounts.find((a) => a.id === MAIN)!.usage;

    it('the card says that nobody is signed in and names the way back, whatever was said before', () => {
        for (const last of [undefined, failed(USAGE_FAILURE.homeOtherAccount)]) {
            expect(lineOf(elsewhere, last)).toMatchObject({ state: 'failed', code: USAGE_FAILURE.homeOtherAccount });
            expect(lineOf(nobody, last)).toMatchObject({ state: 'failed', code: USAGE_FAILURE.signedOut });
        }
        draw(view({}, { live: { [MAIN]: nobody, [STUDIO]: signedIn, [LAB]: signedIn } })); press();
        expect(card(MAIN).querySelector('[data-usage-failure-next]')?.textContent).toMatch(/Sign in to this account/);
        expect(card(MAIN).querySelector('[data-action="account-sign-in"]')).not.toBeNull();
    });

    it('CONTROL: one that is signed in gets no line, and a refused sign-in keeps its own words', () => {
        expect(lineOf(signedIn)).toBeUndefined();
        expect(lineOf(nobody, failed('authentication_failed'))).toMatchObject({ code: 'authentication_failed' });
    });
});

describe('a usage read of a Codex account with a folder of its own', () => {
    const record: AccountRecord = { id: STUDIO, provider: 'codex', label: 'Studio', labelEdited: true, home: '/h/.codex', legacy: false, createdAt: '2026-12-01T00:00:00Z', identity: { name: null, email: 'studio@example.invalid', plan: 'plus' }, configDir: '/accounts/studio' };
    const ITS = { signedIn: true, email: 'studio@example.invalid' };
    const MAINS: AccountRecord = { id: MAIN, provider: 'codex', label: 'Main', labelEdited: true, home: '/h/.codex', legacy: false, createdAt: record.createdAt, identity: { name: null, email: 'main@example.invalid', plan: 'plus' } };
    const world = (all: readonly AccountRecord[] = [record]) => {
        const now: { answer: { signedIn: boolean; email?: string } | 'silent'; asked: number } = { answer: ITS, asked: 0 };
        const answer = async (dir: string | null) => {
            now.asked += 1;
            if (now.answer === 'silent') throw new Error('it did not answer');
            if (dir === null) return { signedIn: true, email: MAINS.identity.email, requestedConfigDir: null, method: 'subscription', billing: 'subscription', loginExpiresAt: null, configDirectoryMatches: true, subscriptionType: 'plus' } as never;
            const how = now.answer.signedIn ? 'subscription' : 'none';
            return { ...now.answer, requestedConfigDir: dir, method: how, billing: how, loginExpiresAt: null, configDirectoryMatches: true, subscriptionType: now.answer.signedIn ? 'plus' : undefined } as never;
        };
        const ports = { accounts: () => [...all], describe: answer, defaultDir: () => '/h/.codex' };
        const live = new CodexAccountsLive({ ...ports, recordIdentity: async () => {}, changed: () => {} });
        return { now, live, read: () => usageReadRefusal(record, { ...ports, heard: (dir: string | null, status: unknown) => live.heard(dir, status as never) }), badge: () => live.view()[STUDIO]?.signedIn };
    };

    it('puts a wrong badge right, both ways, with the one question it asks', async () => {
        const w = world();
        await w.live.refresh();
        expect(w.badge()).toBe(true);
        w.now.answer = { signedIn: false };
        const asked = w.now.asked;
        expect(await w.read()).toMatchObject({ code: USAGE_FAILURE.signedOut });
        expect([w.badge(), w.now.asked - asked]).toEqual([false, 1]);
        w.now.answer = ITS;
        expect([await w.read(), w.badge()]).toEqual([null, true]);
    });

    it('is still made where Codex does not say who is signed in, and changes no badge then', async () => {
        const w = world();
        await w.live.refresh();
        w.now.answer = 'silent';
        expect([await w.read(), w.badge()]).toEqual([null, true]);
    });

    it('an answer about a folder that is no account of here changes nothing', async () => {
        const w = world([record, MAINS]), badges = () => [w.badge(), w.live.view()[MAIN]?.signedIn];
        await w.live.refresh();
        expect(badges()).toEqual([true, true]);
        await w.live.heard('/accounts/gone', { signedIn: false } as never);
        expect(badges()).toEqual([true, true]);
        await w.live.heard('/h/.codex', { signedIn: false } as never);
        expect(badges(), 'CONTROL: of the main folder it says the main one').toEqual([true, false]);
    });
});
