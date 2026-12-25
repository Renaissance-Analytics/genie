// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountsAction, AccountsActResult } from '../src/core/account-settings.js';
import { accountsView, type AccountsSnapshot } from '../src/core/accounts-view.js';
import type { ClaudeAccountLive, ClaudeSignInFailure } from '../src/core/claude-accounts.js';
import type { SwitchOffer } from '../src/core/switch-offer.js';
import { AccountsChip } from '../src/renderer/components/AccountsChip.js';
import { AccountsSettings } from '../src/renderer/components/AccountsSettings.js';

/**
 * CODEX ACCOUNTS IN THE POPOVER AND IN SETTINGS (Tynn #1190): the same one Add account button, menu and words as Claude's, by id and never
 * by a login. Fixtures name no person.
 */
const MAIN = 'account_legacy_codex', EARLIER = `account_${'3'.repeat(32)}`, SECOND = `account_${'2'.repeat(32)}`, CLAUDE = `account_${'c'.repeat(32)}`;
const NOW = new Date(2026, 11, 23, 9, 0).getTime();
const says = (signedIn: boolean): ClaudeAccountLive => ({ signedIn, method: 'other', billing: 'unknown', email: null, org: null, plan: null, loginExpiresAt: null, directoryMatched: true, check: { state: signedIn ? 'ready' : 'signedOut', differences: [] } });
const KNOWN = [
    { id: MAIN, provider: 'codex', label: 'Main', identity: { email: 'first@example.invalid', plan: 'pro' } },
    { id: EARLIER, provider: 'codex', label: 'Earlier', identity: { email: 'earlier@example.invalid', plan: null } },
    { id: SECOND, provider: 'codex', label: 'Second', identity: { email: 'second@example.invalid', plan: 'plus' }, configDir: '/g/second' },
];
/** A host names the provider of a Codex one; without a name it is Claude's, as an older host's are. */
const CODEX = { provider: 'codex' as const };
const failure = (accountId: string, retry: AccountsAction, of: { provider?: 'codex' } = {}): ClaudeSignInFailure => ({ key: accountId, accountId, label: 'x', reason: `${accountId} did not finish`, retry, ...of });
const GONE = failure('gone-codex', { kind: 'use-another', method: 'subscription', provider: 'codex', label: 'Third' }, CODEX), GONE_CLAUDE = failure('gone-claude', { kind: 'use-another', method: 'subscription', label: 'Fourth' });
type Act = (action: AccountsAction) => Promise<AccountsActResult>;

let host: HTMLDivElement, root: Root, onAct: ReturnType<typeof vi.fn<Act>>;
const onSwitch = vi.fn();
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); onAct = vi.fn<Act>(async () => ({ ok: true })); onSwitch.mockClear(); });
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; });
const click = (el: Element | null | undefined) => act(() => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const type = (value: string) => act(() => {
    const input = document.querySelector<HTMLInputElement>('[data-add-account] input:not([type="checkbox"]):not([type="radio"])')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
});
/** What was asked for besides the reading of usages, which both places ask for when shown. */
const asked = () => onAct.mock.calls.map(([a]) => a).filter((a) => a.kind !== 'read-usage' || a.manual === true);
const live = (main: boolean | null, earlier: boolean | null = false): Record<string, ClaudeAccountLive> => ({ ...(main === null ? {} : { [MAIN]: says(main) }), ...(earlier === null ? {} : { [EARLIER]: says(earlier) }), [SECOND]: says(true) });
const view = (l = live(true), active = MAIN) => accountsView(KNOWN, [], { codex: active }, l)[0]!;

describe('the popover', () => {
    const open = (over: Partial<Parameters<typeof AccountsChip>[0]> = {}) => {
        act(() => root.render(<AccountsChip view={view()} offer={null} now={NOW} onSwitch={onSwitch} onAccountsAct={onAct} {...over} />));
        click(host.querySelector('[data-account-chip="codex"]'));
        return document.querySelector('[data-account-popover="codex"]') as HTMLElement;
    };
    const card = (pop: Element, id: string, action: string) => pop.querySelector(`[data-account="${id}"] [data-action="${action}"]`);

    it('a signed-in account has Switch, one that is signed out has Sign in and keeps its name; no login is opened', () => {
        const pop = open();
        click(card(pop, SECOND, 'account-switch'));
        expect(card(pop, EARLIER, 'account-switch')).toBeNull();
        expect(pop.querySelector(`[data-account="${EARLIER}"]`)!.textContent).toContain('Earlier');
        click(card(pop, EARLIER, 'account-sign-in'));
        expect(asked()).toEqual([{ kind: 'set-active', id: SECOND }, { kind: 'sign-in', id: EARLIER }]);
        expect(onSwitch).not.toHaveBeenCalled();
    });

    it('one Codex has not answered for yet is switched to by id: the host asks', () => {
        const pop = open({ view: view(live(true, null)) });
        click(card(pop, EARLIER, 'account-switch'));
        expect(asked()).toEqual([{ kind: 'switch', id: EARLIER }]);
    });

    it('one Add account button; its form asks for a name, not who pays, and adds a Codex account', () => {
        const pop = open();
        expect(pop.querySelector('[data-action="account-use-another"]')).toBeNull();
        click(pop.querySelector('[data-action="account-add"]'));
        expect(document.querySelector('[data-add-account]')!.textContent).toContain('Add an account');
        expect(document.querySelector('[data-add-account-method]')).toBeNull();
        type('Third');
        act(() => { document.querySelector('[data-add-account]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
        expect(asked()).toEqual([{ kind: 'use-another', method: 'subscription', provider: 'codex', label: 'Third' }]);
    });

    it('the active account signs in here when Codex says it is signed out, never while it is signed in', () => {
        const pop = open({ view: view(live(false)) });
        click(card(pop, MAIN, 'account-sign-in'));
        expect(asked()).toEqual([{ kind: 'sign-in', id: MAIN }]);
        act(() => root.render(<AccountsChip view={view(live(null))} offer={null} now={NOW} onSwitch={onSwitch} onAccountsAct={onAct} />));
        expect(card(document.querySelector('[data-account-popover="codex"]')!, MAIN, 'account-sign-in')).toBeNull();
    });

    it('an offer is taken by id, and says it looked among the signed-in ones', () => {
        const offer: SwitchOffer = { id: 'o', provider: 'codex', accountId: MAIN, label: 'Main', window: '7d', leftPct: 2, over: false, resetsAtMs: NOW + 1e6, targets: [{ accountId: SECOND, label: 'Second', room: 'unknown', leftPct: null, resetsAtMs: null, window: null }] };
        click(open({ offer }).querySelector('[data-action="switch-offer-switch"]'));
        expect(asked()).toEqual([{ kind: 'switch', id: SECOND }]);
        act(() => root.render(<AccountsChip view={view()} offer={{ ...offer, targets: [] }} now={NOW} onAccountsAct={onAct} />));
        // Second's payment is not known, so it is not offered; Genie says only that none is known to be a subscription (Tynn #1205).
        expect(document.querySelector('[data-switch-offer]')!.textContent).toContain('No other signed-in Codex account known to be a subscription has room.');
    });

    it('sign-ins under way and ones that failed show with their own provider only', () => {
        const pop = open({ signIns: [{ accountId: 'just-added', label: 'Third', state: 'browser', ...CODEX }, { accountId: CLAUDE, label: 'Work', state: 'browser' }], signInFailures: [failure(EARLIER, { kind: 'sign-in', id: EARLIER }, CODEX), GONE, GONE_CLAUDE, failure(CLAUDE, { kind: 'sign-in', id: CLAUDE })] });
        expect([...pop.querySelectorAll('[data-sign-in-pending]')].map((e) => e.getAttribute('data-sign-in-pending'))).toEqual(['just-added']);
        expect([...pop.querySelectorAll('[data-sign-in-failed]')].map((e) => e.getAttribute('data-sign-in-failed'))).toEqual([EARLIER, 'gone-codex']);
    });

    it('CONTROL: Claude\'s popover shows Claude\'s, and one just added that is in no list yet', () => {
        const claude = accountsView([{ id: CLAUDE, provider: 'claude', label: 'Work', identity: { email: 'w@example.invalid', plan: null } }], [], { claude: CLAUDE })[0]!;
        act(() => root.render(<AccountsChip view={claude} offer={null} now={NOW} onAccountsAct={onAct} signIns={[{ accountId: 'new', label: 'New', state: 'browser' }, { accountId: SECOND, label: 'Second', state: 'browser', ...CODEX }]} signInFailures={[GONE, GONE_CLAUDE]} />));
        click(host.querySelector('[data-account-chip="claude"]'));
        expect([...document.querySelectorAll('[data-sign-in-failed]')].map((e) => e.getAttribute('data-sign-in-failed'))).toEqual(['gone-claude']);
        expect([...document.querySelectorAll('[data-sign-in-pending]')].map((e) => e.getAttribute('data-sign-in-pending'))).toEqual(['new']);
    });
});

describe('Settings', () => {
    const show = (l = live(true), active = MAIN, over: Partial<AccountsSnapshot> = {}) => { act(() => root.render(<AccountsSettings snapshot={{ providers: accountsView(KNOWN, [], { codex: active }, l), offers: [], ...over }} offerWindows="both" onSetOfferWindows={() => {}} onSwitch={onSwitch} onAct={onAct} now={NOW} />)); };
    const row = (id: string) => host.querySelector(`[data-settings-account="${id}"]`)!;
    const menu = (id: string) => { click(row(id).querySelector('[data-row-menu]')); return [...document.querySelectorAll('[data-row-item]')].map((e) => e.textContent!.trim()); };

    it('Switch goes by id, and a signed-out account has Sign in and says so', () => {
        show();
        click(row(SECOND).querySelector('[data-action="account-switch"]'));
        expect(row(EARLIER).querySelector('[data-account-signed-out]')).not.toBeNull();
        click(row(EARLIER).querySelector('[data-action="account-sign-in"]'));
        expect(asked()).toEqual([{ kind: 'switch', id: SECOND }, { kind: 'sign-in', id: EARLIER }]);
        expect(onSwitch).not.toHaveBeenCalled();
    });

    it('its menu removes an account of its own, and offers no sign-in for the main one while that is signed in', () => {
        show();
        const second = menu(SECOND);
        expect(second).toEqual(expect.arrayContaining(['Sign in again', 'Sign out and remove']));
        act(() => root.unmount()); root = createRoot(host);
        show();
        const main = menu(MAIN);
        expect(main).toContain('Rename');
        expect(main.filter((t) => /Sign/.test(t))).toEqual([]);
    });

    it('Add account, and only Codex\'s failures under it', () => {
        show(live(true), MAIN, { signInFailures: [GONE, GONE_CLAUDE] });
        const block = host.querySelector('[data-settings-accounts-provider="codex"]')!;
        expect(block.querySelector('[data-action="account-use-another"]')).toBeNull();
        expect([...block.querySelectorAll('[data-sign-in-failed]')].map((e) => e.getAttribute('data-sign-in-failed'))).toEqual(['gone-codex']);
        click(block.querySelector('[data-action="account-add"]'));
        expect(block.querySelector('[data-add-account-method]')).toBeNull();
    });
});
