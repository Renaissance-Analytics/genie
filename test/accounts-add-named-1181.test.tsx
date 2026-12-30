// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountsActionOf, type AccountsAction, type AccountsActResult } from '../src/core/account-settings.js';
import type { AccountRecord } from '../src/core/accounts.js';
import { accountsView, type AccountsSnapshot } from '../src/core/accounts-view.js';
import type { ClaudeAccountLive, ClaudeSignInFailure } from '../src/core/claude-accounts.js';
import { ClaudeSignIns } from '../src/main/claude-sign-ins.js';
import { AccountsChip } from '../src/renderer/components/AccountsChip.js';
import { AccountsSettings } from '../src/renderer/components/AccountsSettings.js';

/**
 * ONE ADD ACCOUNT BUTTON, WITH A NAME; SIGN IN AGAIN FROM SETTINGS (Tynn #1181, the owner's pick of 2026-12-22). An added
 * account was "Account 5" until somebody renamed it, three buttons did nearly the same thing, and Settings could neither add an
 * account nor sign one in again. Fixtures name no person.
 */
const NOW = Date.UTC(2026, 11, 22, 17, 0, 0);
const A = `account_${'a'.repeat(32)}`, B = `account_${'b'.repeat(32)}`, C = `account_${'c'.repeat(32)}`;
type Act = (action: AccountsAction) => Promise<AccountsActResult>;
const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };

describe('in the host: named from the start, and on Retry', () => {
    const own = (id: string, label: string): AccountRecord => ({ id, provider: 'claude', label, labelEdited: true, home: '/h/.claude', legacy: false, identity: { name: null, email: null, plan: null }, createdAt: '2026-12-01T00:00:00Z', configDir: `/g/${id}`, method: 'console' });
    function world() {
        const book = new Map<string, AccountRecord>();
        const added: unknown[] = [], active: string[] = [];
        const logins: Array<{ resolve: (s: { signedIn: boolean; email?: string }) => void; reject: (e: unknown) => void }> = [];
        let n = 0;
        const s = new ClaudeSignIns({
            get: (id) => book.get(id) ?? null, activeId: () => active.at(-1) ?? A,
            addClaude: async (input) => { added.push(input); const a = own(`account_${String(++n).padStart(32, '0')}`, input.label ?? `Account ${n}`); book.set(a.id, a); return a; },
            setActive: async (id) => { active.push(id); }, activated: () => {}, recordIdentity: async () => {}, forget: async (id) => { book.delete(id); }, removeDir: () => ({ ok: true }),
            open: async () => {}, changed: () => {}, tell: () => {}, platform: 'linux',
            login: () => new Promise((resolve, reject) => { logins.push({ resolve, reject }); }),
            logout: async () => {}, describe: async () => ({ signedIn: false }), inUse: () => 0, payment: async () => ({ payment: 'subscription', billedTo: null }), agents: () => 0, signedInNow: async () => false,
            prepare: () => {}, ended: () => {}, signedInActive: () => {}, signedIn: () => {},
        });
        const over = () => vi.waitFor(() => expect(s.view()).toEqual([]));
        return { s, book, added, active, logins, over };
    }

    it('it has its name while it signs in; without the tick, the active account does not change', async () => {
        const w = world();
        expect(await w.s.useAnother('console', undefined, { label: 'Studio', activate: false })).toEqual({ ok: true });
        expect(w.added).toEqual([{ method: 'console', label: 'Studio' }]);
        expect(w.s.view().map((v) => v.label)).toEqual(['Studio']);
        w.logins[0]!.resolve({ signedIn: true, email: 'studio@example.invalid' });
        await w.over();
        expect(w.active).toEqual([]);
        expect([...w.book.values()].map((a) => a.label)).toEqual(['Studio']);
    });
    it('with the tick it becomes the active account once it is signed in, not before', async () => {
        const w = world();
        await w.s.useAnother('subscription', undefined, { label: 'Studio' });
        expect(w.active).toEqual([]);
        w.logins[0]!.resolve({ signedIn: true });
        await w.over();
        expect(w.active).toEqual([[...w.book.keys()][0]]);
    });
    it('it fails: no account is left, and Retry carries the name, who pays and the tick', async () => {
        const w = world();
        await w.s.useAnother('console', undefined, { label: 'Studio', activate: false });
        w.logins[0]!.reject(new Error('no answer'));
        await w.over();
        expect(w.book.size).toBe(0);
        expect(w.active).toEqual([]);
        expect(w.s.failures().map((f) => [f.label, f.retry])).toEqual([['Studio', { kind: 'use-another', method: 'console', label: 'Studio', activate: false }]]);
    });
    it('two names are two accounts; one name clicked twice is one', async () => {
        const w = world();
        await Promise.all([w.s.useAnother('console', undefined, { label: 'Studio', activate: false }), w.s.useAnother('console', undefined, { label: 'Studio', activate: false }), w.s.useAnother('console', undefined, { label: 'Lab', activate: false })]);
        expect(w.added).toEqual([{ method: 'console', label: 'Studio' }, { method: 'console', label: 'Lab' }]);
    });
    it('the action carries a trimmed name and the tick, and nothing else a window sent', () => {
        expect(accountsActionOf({ kind: 'use-another', method: 'console', label: ' Studio ', activate: false, key: 'sk-ant-x', token: 't' })).toEqual({ kind: 'use-another', method: 'console', label: 'Studio', activate: false });
        expect(accountsActionOf({ kind: 'use-another', method: 'subscription', label: '  ', activate: true })).toEqual({ kind: 'use-another', method: 'subscription' });
    });
});

describe('on screen', () => {
    const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let host: HTMLDivElement;
    let root: Root;
    beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; });
    const live = (signedIn: boolean): ClaudeAccountLive => ({ signedIn, method: signedIn ? 'subscription' : 'none', billing: signedIn ? 'subscription' : 'none', email: null, org: null, plan: null, loginExpiresAt: null, directoryMatched: true, check: { state: signedIn ? 'ready' : 'signedOut', differences: [] } }) as ClaudeAccountLive;
    const KNOWN = [
        { id: A, provider: 'claude', label: 'Main', identity: { email: 'main@example.invalid', plan: 'max' }, configDir: '/g/a', method: 'subscription' as const },
        { id: B, provider: 'claude', label: 'Lab', identity: { email: 'lab@example.invalid', plan: 'max' }, configDir: '/g/b', method: 'subscription' as const },
        { id: C, provider: 'claude', label: 'New', identity: { email: null, plan: null }, configDir: '/g/c', method: 'console' as const },
    ];
    const VIEW = accountsView(KNOWN, [], { claude: A }, { [A]: live(true), [B]: live(false), [C]: live(false) })[0]!;
    const click = async (el: Element | null) => { await act(async () => { if (!el) throw new Error('nothing to click'); (el as HTMLElement).click(); await flush(); }); };
    const type = async (field: HTMLInputElement, value: string) => { await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true })); }); };
    const asked = (f: { mock: { calls: AccountsAction[][] } }) => f.mock.calls.map((c) => c[0]!).filter((a) => a.kind !== 'read-usage');
    const popover = async (onAct: Act) => {
        act(() => root.render(<AccountsChip view={VIEW} offer={null} now={NOW} onAccountsAct={onAct} />));
        await click(host.querySelector('[data-account-chip="claude"]'));
        return document.querySelector('[data-account-popover="claude"]') as HTMLElement;
    };
    const settings = (onAct: Act, more: Partial<AccountsSnapshot> = {}) => act(() => root.render(<AccountsSettings snapshot={{ providers: [VIEW], offers: [], ...more } as AccountsSnapshot} offerWindows="both" onSetOfferWindows={() => {}} onAct={onAct} now={NOW} />));
    const row = (id: string) => host.querySelector(`[data-settings-account="${id}"]`)!;
    const nameField = (form: Element) => form.querySelector<HTMLInputElement>('input:not([type="checkbox"]):not([type="radio"])')!;
    const submit = (form: Element) => form.querySelector<HTMLButtonElement>('[data-action="account-add-sign-in"]')!;
    const send = async (form: Element) => { await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); }); };

    it.each(['the popover', 'Settings'])('%s: one Add account; the form asks a name and who pays, then signs in', async (where) => {
        const onAct = vi.fn<Act>(async () => ({ ok: true }));
        const place = where === 'Settings' ? (settings(onAct), host) : await popover(onAct);
        expect(place.querySelectorAll('[data-action="account-add"]')).toHaveLength(1);
        expect(place.querySelector('[data-action="account-use-another"]')).toBeNull();
        await click(place.querySelector('[data-action="account-add"]'));
        const form = place.querySelector('[data-add-account]')!;
        // Nothing to sign in to without a name: neither the button nor Enter does anything.
        expect(submit(form).disabled).toBe(true);
        await type(nameField(form), '   ');
        await send(form);
        expect(asked(onAct)).toEqual([]);
        await type(nameField(form), ' Studio ');
        expect(submit(form).disabled).toBe(false);
        await click([...form.querySelectorAll('[data-add-account-method] button, [data-add-account-method] [role="radio"]')].find((b) => /Console/.test(b.textContent ?? '')) ?? null);
        // Choosing Console takes the tick off (Tynn #1205).
        await send(form);
        expect(asked(onAct)).toEqual([{ kind: 'use-another', method: 'console', label: 'Studio', activate: false }]);
        expect(place.querySelector('[data-add-account]')).toBeNull();
    });
    it('as it opens: a subscription, switched to once it is signed in; Cancel asks the host nothing', async () => {
        const onAct = vi.fn<Act>(async () => ({ ok: true }));
        const pop = await popover(onAct);
        await click(pop.querySelector('[data-action="account-add"]'));
        // The form takes the active account's place.
        expect(pop.querySelector(`[data-accounts-pane="active"] [data-account="${A}"]`)).toBeNull();
        await click(pop.querySelector('[data-action="account-add-cancel"]'));
        expect(pop.querySelector(`[data-accounts-pane="active"] [data-account="${A}"]`)).not.toBeNull();
        expect(asked(onAct)).toEqual([]);
        await click(pop.querySelector('[data-action="account-add"]'));
        await type(nameField(pop.querySelector('[data-add-account]')!), 'Studio');
        await send(pop.querySelector('[data-add-account]')!);
        expect(asked(onAct)).toEqual([{ kind: 'use-another', method: 'subscription', label: 'Studio' }]);
    });
    it('Settings: a signed-out account says so with one button, Sign in again; one never signed in says Sign in', async () => {
        const onAct = vi.fn<Act>(async () => ({ ok: true }));
        settings(onAct);
        const buttons = (id: string) => [...row(id).querySelectorAll('button')].map((b) => b.textContent?.trim() || b.getAttribute('aria-label'));
        expect(buttons(B)).toEqual(['Sign in again', 'More for Lab']);
        expect(row(B).textContent).toContain('Sign in again before agents can use it.');
        expect(row(B).querySelector('[data-account-live]')!.textContent).toBe('Not signed in');
        expect(buttons(C)).toEqual(['Sign in', 'More for New']);
        // CONTROL: the active one is Active and Signed in, with nothing to press but its menu.
        expect(buttons(A)).toEqual(['More for Main']);
        expect(row(A).querySelector('[data-account-active]')!.textContent).toBe('Active');
        expect(row(A).querySelector('[data-account-signed-out]')).toBeNull();
        await click(row(B).querySelector('[data-action="account-sign-in"]'));
        expect(asked(onAct)).toEqual([{ kind: 'sign-in', id: B }]);
    });
    it('Settings: a signed-in account can be signed in again from its menu', async () => {
        const onAct = vi.fn<Act>(async () => ({ ok: true }));
        settings(onAct);
        await click(row(A).querySelector('[data-row-menu]'));
        expect([...document.querySelectorAll('[data-row-item]')].map((e) => e.textContent!.trim())).toEqual(['Sign in again', 'Rename', 'Check usage now', 'Forget']);
        await click(document.querySelector('[data-row-item="sign-in"]')!.closest('[role="menuitem"]'));
        expect(asked(onAct)).toEqual([{ kind: 'sign-in', id: A }]);
    });
    it('Settings: nothing comes into an open menu over what the mouse is on: it is the same for an account that is signed out (Tynn #1643)', async () => {
        // One account in both states: what else a menu has goes by whether the account is the active one.
        const entries = async (id: string, signedIn: boolean) => {
            settings(vi.fn<Act>(async () => ({ ok: true })), { providers: [accountsView(KNOWN, [], { claude: A }, { [A]: live(true), [B]: live(true), [C]: live(false), [id]: live(signedIn) })[0]!] });
            expect(row(id).textContent!.includes('Not signed in')).toBe(!signedIn);
            await click(row(id).querySelector('[data-row-menu]'));
            const all = [...document.querySelectorAll('[data-row-item]')].map((e) => e.getAttribute('data-row-item'));
            await click(row(id).querySelector('[data-row-menu]'));
            return all;
        };
        expect(await entries(B, true)).toEqual(['sign-in', 'rename', 'check-usage', 'forget', 'sign-out']);
        expect(await entries(B, false)).toEqual(await entries(B, true));
        expect(await entries(A, false)).toEqual(await entries(A, true));
    });
    it('Settings: a sign-in running is said in the row, with Cancel; one that failed has Retry, in its row or, its account gone, under the list', async () => {
        const onAct = vi.fn<Act>(async () => ({ ok: true }));
        const gone = `account_${'d'.repeat(32)}`;
        const retry: AccountsAction = { kind: 'use-another', method: 'console', label: 'Studio' };
        const failures: ClaudeSignInFailure[] = [
            { key: `account:${C}`, accountId: C, label: 'New', reason: 'Signing in to New did not finish.', retry: { kind: 'sign-in', id: C } },
            { key: 'another:console:Studio', accountId: gone, label: 'Studio', reason: 'Signing in to Studio took too long.', retry },
        ];
        settings(onAct, { signIns: [{ accountId: B, label: 'Lab', state: 'browser' }], signInFailures: failures });
        expect(row(B).textContent).toContain('Finish signing in to Lab in your browser.');
        expect([...row(B).querySelectorAll('button')].map((b) => b.textContent!.trim())).toEqual(['Cancel']);
        await click(row(B).querySelector('[data-action="sign-in-cancel"]'));
        expect(row(C).querySelector(`[data-sign-in-failed="${C}"]`)!.textContent).toContain('did not finish');
        const under = host.querySelector(`[data-settings-add-account] [data-sign-in-failed="${gone}"]`)!;
        await click(under.querySelector('[data-action="account-retry"]'));
        await click(under.querySelector('[data-action="account-dismiss"]'));
        expect(asked(onAct)).toEqual([{ kind: 'cancel-sign-in', id: B }, retry, { kind: 'cancel-sign-in', id: gone }]);
    });
});
