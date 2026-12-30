// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetRefusal, type AccountsAction, type AccountsActResult } from '../src/core/account-settings.js';
import type { AccountRecord } from '../src/core/accounts.js';
import { accountsView, type AccountsSnapshot } from '../src/core/accounts-view.js';
import { signedInNotice, signedInNoticesOver } from '../src/core/signed-in-notice.js';
import { ClaudeSignIns } from '../src/main/claude-sign-ins.js';
import type { AlertToast } from '../src/renderer/components/AlertToasts.js';
import { AccountsSettings } from '../src/renderer/components/AccountsSettings.js';

/**
 * WHAT DID NOT HAPPEN IS SAID ONCE, AND CAN BE TRIED AGAIN WHERE IT IS SAID (Tynn #1165). A refusal in Settings had no Retry; a
 * sign-in that failed again added a second notice beside the first; Dismiss in the Accounts popover left the notice on screen.
 *
 * Fixtures name no person.
 */
const NOW = Date.UTC(2026, 11, 22, 17, 0, 0);
const A = `account_${'a'.repeat(32)}`, B = `account_${'b'.repeat(32)}`;
const flush = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };

describe('on screen', () => {
    const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let host: HTMLDivElement;
    let root: Root;
    beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); });
    const KNOWN = [[A, 'Account 1'], [B, 'Account 2']].map(([id, label]) => ({ id: id!, provider: 'claude', label: label!, identity: { email: `${label!.replace(' ', '')}@example.invalid`, plan: null } }));
    const snap = (active: string): AccountsSnapshot => ({ providers: accountsView(KNOWN, [], { claude: active }), offers: [] } as unknown as AccountsSnapshot);
    type Act = (action: AccountsAction) => Promise<AccountsActResult>;
    const settings = (onAct: Act, active = A) => act(() => root.render(<AccountsSettings snapshot={snap(active)} offerWindows="both" onSetOfferWindows={() => {}} onAct={onAct} now={NOW} />));
    const row = (id: string) => host.querySelector(`[data-settings-account="${id}"]`)!;
    const click = async (id: string, selector: string) => { await act(async () => { const el = row(id).querySelector<HTMLElement>(selector); if (!el) throw new Error(`no ${selector}`); el.click(); await flush(); }); };
    const asked = (f: { mock: { calls: AccountsAction[][] } }) => f.mock.calls.map((c) => c[0]!).filter((a) => a.kind !== 'read-usage');

    it('a refusal in Settings has Retry, which does the same again, and goes once it works', async () => {
        let ok = false;
        const onAct = vi.fn<Act>(async (a) => (a.kind === 'read-usage' || ok ? { ok: true } : { ok: false, reason: 'Claude Code did not answer.' }));
        settings(onAct);
        await click(B, '[data-action="account-switch"]');
        expect(row(B).querySelector('[data-account-refused]')!.textContent).toContain('Claude Code did not answer.');
        ok = true;
        await click(B, '[data-account-refused] [data-action="account-retry"]');
        expect(asked(onAct)).toEqual([{ kind: 'switch', id: B }, { kind: 'switch', id: B }]);
        expect(row(B).querySelector('[data-account-refused]')).toBeNull();
    });

    it('Dismiss puts it away and asks the host nothing', async () => {
        const onAct = vi.fn<Act>(async (a) => (a.kind === 'read-usage' ? { ok: true } : { ok: false, reason: 'No.' }));
        settings(onAct);
        await click(B, '[data-action="account-switch"]');
        await click(B, '[data-account-refused] [data-action="account-dismiss"]');
        expect(row(B).querySelector('[data-account-refused]')).toBeNull();
        expect(asked(onAct)).toHaveLength(1);
    });

    it('Show on a notice brings the card of that sign-in into view, once, as soon as the page has it (Tynn #1452)', () => {
        const seen: (string | undefined)[] = [], shown = vi.fn(), real = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = function scrolled(this: Element) { seen.push((this as HTMLElement).dataset['signInFailed']); };
        try {
            const failure = (key: string, accountId: string) => ({ key, accountId, label: key, reason: 'No such profile.', retry: { kind: 'sign-in', id: accountId } });
            const draw = (failures: unknown[], of: string | null) => act(() => root.render(<AccountsSettings snapshot={{ ...snap(A), signInFailures: failures } as never} offerWindows="both" onSetOfferWindows={() => {}} onAct={async () => ({ ok: true })} showFailureOf={of} onFailureShown={shown} now={NOW} />));
            draw([failure('one', B)], 'two');
            expect([seen, shown.mock.calls.length]).toEqual([[], 0]);
            draw([failure('one', B), failure('two', 'account_gone')], 'two');
            expect([seen, shown.mock.calls.length]).toEqual([['account_gone'], 1]);
            draw([failure('one', B), failure('two', 'account_gone')], null);
            expect(seen).toHaveLength(1);
        } finally { Element.prototype.scrollIntoView = real; }
    });

    it('Forget refused for the active account: Retry looks again, so after a switch away it forgets', async () => {
        const onAct = vi.fn<Act>(async () => ({ ok: true }));
        settings(onAct, A);
        await click(A, '[data-row-menu]');
        await act(async () => { document.querySelector<HTMLElement>('[data-row-item="forget"]')!.closest<HTMLElement>('[role="menuitem"]')!.click(); await flush(); });
        expect(row(A).querySelector('[data-account-refused]')!.textContent).toContain(forgetRefusal({ active: true, label: 'Account 1' })!);
        await click(A, '[data-account-refused] [data-action="account-retry"]');
        expect(asked(onAct)).toEqual([]);
        settings(onAct, B);
        await click(A, '[data-account-refused] [data-action="account-retry"]');
        expect(asked(onAct)).toEqual([{ kind: 'forget', id: A }]);
    });
});

describe('one notice for one sign-in that failed', () => {
    const own = (id: string, label: string): AccountRecord => ({ id, provider: 'claude', label, labelEdited: true, home: '/h/.claude', legacy: false, identity: { name: null, email: null, plan: null }, createdAt: '2026-12-01T00:00:00Z', configDir: `/g/${id}`, method: 'subscription' });

    it('its notice names the failure it is about: the same one each time it fails, even when each try adds an account', async () => {
        const book = new Map([[B, own(B, 'Account 2')]]);
        const said: Array<{ retry?: AccountsAction | undefined; about?: string | undefined }> = [];
        let n = 0;
        const s = new ClaudeSignIns({
            get: (id) => book.get(id) ?? null, activeId: () => A,
            addClaude: async () => { const a = own(`account_${String(++n).padStart(32, '0')}`, `Account ${n + 2}`); book.set(a.id, a); return a; },
            setActive: async () => {}, activated: () => {}, recordIdentity: async () => {}, forget: async (id) => { book.delete(id); }, removeDir: () => ({ ok: true }),
            open: async () => {}, changed: () => {}, tell: (...said_: unknown[]) => { said.push({ retry: said_[1] as AccountsAction, about: said_[2] as string }); }, platform: 'linux',
            login: async () => { throw new Error('no answer'); },
            logout: async () => {}, describe: async () => ({ signedIn: false }), inUse: () => 0, payment: async () => ({ payment: 'subscription', billedTo: null }), agents: () => 0, signedInNow: async () => false,
            prepare: () => {}, ended: () => {}, signedInActive: () => {}, signedIn: () => {},
        });
        const fail = async (run: () => Promise<unknown>) => { const before = said.length; await run(); await vi.waitFor(() => expect(said.length).toBe(before + 1)); await vi.waitFor(() => expect(s.view()).toEqual([])); return said.at(-1)!.about; };
        const first = await fail(() => s.useAnother('subscription'));
        expect(first).toBeTruthy();
        expect(await fail(() => s.useAnother('subscription'))).toBe(first);
        const b = await fail(() => s.signIn(B));
        expect(b).not.toBe(first);
        expect(await fail(() => s.switchTo(B))).toBe(b);
        // And the failures windows read carry the same name, so the notice can go with its failure.
        expect(s.failures().map((f) => (f as { key?: string }).key)).toEqual([first, b]);
    });

    const toast = (id: string, about?: string): AlertToast => ({ id, title: 'Accounts', body: id, ...(about ? { about } : {}) }) as AlertToast;
    it('a notice about the same thing takes the place of the last; another account\'s stays', async () => {
        const { withAlert } = await import('../src/renderer/alert-list.js');
        const list = [toast('1', 'x'), toast('2', 'y'), toast('3')].reduce<readonly AlertToast[]>((l, t) => withAlert(l, t), []);
        expect(withAlert(list, toast('4', 'x')).map((t) => t.id)).toEqual(['2', '3', '4']);
        // CONTROL: one about nothing in particular replaces nothing.
        expect(withAlert(list, toast('5')).map((t) => t.id)).toEqual(['1', '2', '3', '5']);
    });
    it('its button: Show where only the card can help, Retry where the same again can, none where there is neither (Tynn #1452)', async () => {
        const { failureButton } = await import('../src/renderer/alert-list.js');
        const did: string[] = [], show = (key: string) => { did.push(`show ${key}`); }, retry = () => { did.push('retry'); };
        const card = failureButton({ about: 'x', card: true }, show, retry), again = failureButton({ about: 'x' }, show, retry);
        expect([card?.label, again?.label]).toEqual(['Show', 'Retry']);
        card!.run(); again!.run();
        expect(did).toEqual(['show x', 'retry']);
        expect(failureButton({ about: 'x', card: true }, show, undefined)?.label).toBe('Show');
        // One without a name leads nowhere: Retry stays.
        expect(failureButton({ card: true }, show, retry)?.label).toBe('Retry');
        expect(failureButton({ about: 'x' }, show, undefined)).toBeUndefined();
    });
    it('what the host says of the card reaches the window (Tynn #1452)', () => {
        const source = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8');
        expect(source('src/main/genie-host.ts')).toMatch(/tell: [(]words, retry, about, card[)].*card [?] [{] card: true [}]/);
        expect(source('src/main/main.ts')).toMatch(/kind: 'account-notice'.*card: [(]raw as [{] card[?]: unknown [}][)][.]card === true/);
        expect(source('src/renderer/App.tsx')).toMatch(/failureButton[(]action, /);
    });
    it('a failure put away, or tried again, takes its notice with it and no other', async () => {
        const { goneKeys, withoutAbout } = await import('../src/renderer/alert-list.js');
        const list = [toast('1', 'x'), toast('2', 'y'), toast('3')];
        expect(goneKeys(['x', 'y'], ['y'])).toEqual(['x']);
        expect(withoutAbout(list, ['x']).map((t) => t.id)).toEqual(['2', '3']);
        // Nothing to take away: the same list, so nothing is drawn again.
        expect(withoutAbout(list, ['z'])).toBe(list);
        expect(goneKeys([], ['x'])).toEqual([]);
    });
    it('Install pressed for the program it needs takes its notice away, which said that the program is missing; one that is not being installed keeps it (Tynn #752)', async () => {
        const { waitingFailures } = await import('../src/renderer/alert-list.js');
        expect(waitingFailures([{ key: 'x', installing: true }, { key: 'y' }])).toEqual(['y']);
        expect(waitingFailures(undefined)).toEqual([]);
        expect(readFileSync(join(__dirname, '..', 'src/renderer/App.tsx'), 'utf8')).toContain('const now = waitingFailures(signInFailures);');
    });
});

describe('"is signed in" is not left beside an account its provider has refused (Tynn #1333)', () => {
    const KNOWN = [A, B].map((id, i) => ({ id, provider: 'claude', label: `Account ${i + 1}`, identity: { email: `a${i + 1}@example.invalid`, plan: null } }));
    const live = (signedIn: boolean) => ({ signedIn, method: 'none', billing: 'unknown', email: null, org: null, plan: null, loginExpiresAt: null, directoryMatched: true, check: { state: signedIn ? 'ready' : 'signedOut', differences: [] } }) as never;
    const failed = { state: 'failed', code: 'authentication_failed', reason: 'refused', at: 1 } as const;
    const accounts = (signedIn: boolean, usage?: typeof failed | { state: 'reading' }): AccountsSnapshot => ({ providers: accountsView(KNOWN, [], { claude: A }, { [A]: live(true), [B]: live(signedIn) }, usage ? { usage: { [B]: usage } } : {}), offers: [] });

    it('a sign-in that worked says which account its notice is about', async () => {
        const account: AccountRecord = { id: B, provider: 'claude', label: 'Account 2', labelEdited: true, home: '/h/.claude', legacy: false, identity: { name: null, email: null, plan: null }, createdAt: '2026-12-01T00:00:00Z', configDir: `/g/${B}`, method: 'subscription' };
        const said: unknown[][] = [];
        const s = new ClaudeSignIns({
            get: (id) => (id === B ? account : null), activeId: () => A, addClaude: async () => account, setActive: async () => {}, activated: () => {}, recordIdentity: async () => {}, forget: async () => {}, removeDir: () => ({ ok: true }),
            open: async () => {}, changed: () => {}, tell: (...words: unknown[]) => { said.push(words); }, platform: 'linux', login: async () => ({ signedIn: true, email: 'a2@example.invalid' }),
            logout: async () => {}, describe: async () => ({ signedIn: true }), inUse: () => 0, payment: async () => ({ payment: 'subscription', billedTo: null }), agents: () => 0, signedInNow: async () => false,
            prepare: () => {}, ended: () => {}, signedInActive: () => {}, signedIn: () => {},
        });
        await s.signIn(B);
        await vi.waitFor(() => expect(said).toHaveLength(1));
        expect(said[0]).toEqual(['Account 2 is signed in.', undefined, signedInNotice(B)]);
    });

    it('it goes once a read of that account ended in signed out, and only that account\'s', () => {
        expect(signedInNoticesOver(accounts(false, failed))).toEqual([signedInNotice(B)]);
    });

    it('CONTROL: a look from before the sign-in, one being read, a read that failed for another reason, and no accounts: it stays', () => {
        expect(signedInNoticesOver(accounts(false))).toEqual([]);
        expect(signedInNoticesOver(accounts(false, { state: 'reading' }))).toEqual([]);
        expect(signedInNoticesOver(accounts(true, failed))).toEqual([]);
        expect(signedInNoticesOver(undefined)).toEqual([]);
    });

    it('a look that finds somebody else there, which can be from before the sign-in: it stays, until a read says so (Tynn #1579)', () => {
        const elsewhere = { signedIn: false, elsewhere: true, method: 'none', billing: 'unknown', email: null, org: null, plan: null, loginExpiresAt: null, directoryMatched: true, check: { state: 'signedOut', differences: [] } } as const;
        const known = [{ id: B, provider: 'claude', label: 'Account 2', identity: { email: 'b@example.invalid', plan: null } }];
        const seen = (usage: Parameters<typeof accountsView>[4]): AccountsSnapshot => ({ offers: [], providers: accountsView(known, [], { claude: B }, { [B]: elsewhere }, usage) });
        // CONTROL: the card has its line all the same.
        expect(seen({}).providers[0]!.accounts[0]!.usage).toMatchObject({ state: 'failed', code: 'home-other-account' });
        expect(signedInNoticesOver(seen({}))).toEqual([]);
        expect(signedInNoticesOver(seen({ usage: { [B]: { state: 'failed', code: 'home-other-account', reason: 'said', at: NOW } } }))).toEqual([signedInNotice(B)]);
    });

    it('the window takes them away each time it has read the accounts', () => {
        const app = readFileSync(join(__dirname, '..', 'src/renderer/App.tsx'), 'utf8');
        expect(app).toMatch(/useEffect\(\(\) => \{ setAlertToasts\(\(prev\) => withoutAbout\(prev, signedInNoticesOver\(accountsSnapshot\)\)\); \}, \[accountsSnapshot\]\);/);
    });
});
