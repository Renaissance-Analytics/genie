// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetRefusal, type AccountsAction, type AccountsActResult } from '../src/core/account-settings.js';
import type { AccountRecord } from '../src/core/accounts.js';
import { accountsView, type AccountsSnapshot } from '../src/core/accounts-view.js';
import { ClaudeSignIns } from '../src/main/claude-sign-ins.js';
import type { AlertToast } from '../src/renderer/components/AlertToasts.js';
import { AccountsSettings } from '../src/renderer/components/AccountsSettings.js';
import { DesignAuthRow } from '../src/renderer/components/DesignAuthRow.js';

/**
 * WHAT DID NOT HAPPEN IS SAID ONCE, AND CAN BE TRIED AGAIN WHERE IT IS SAID (Tynn #1165). A refusal in Settings had no Retry; a
 * sign-in that failed again added a second notice beside the first; Dismiss in the Accounts popover left the notice on screen.
 * And the Claude Design row claimed one sign-in per machine, which nobody has measured.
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

    it('the Claude Design row claims nothing about one sign-in for the machine', () => {
        act(() => root.render(<DesignAuthRow design={{ state: 'unknown', authorized: false, words: 'Not checked yet' } as never} account="Account 1" />));
        expect(host.textContent).not.toMatch(/machine/i);
        // CONTROL: the row is there, with what it does know.
        expect(host.textContent).toContain('Not checked yet');
        expect(host.textContent).toContain('Opens with Account 1');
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
    it('a failure put away, or tried again, takes its notice with it and no other', async () => {
        const { goneKeys, withoutAbout } = await import('../src/renderer/alert-list.js');
        const list = [toast('1', 'x'), toast('2', 'y'), toast('3')];
        expect(goneKeys(['x', 'y'], ['y'])).toEqual(['x']);
        expect(withoutAbout(list, ['x']).map((t) => t.id)).toEqual(['2', '3']);
        // Nothing to take away: the same list, so nothing is drawn again.
        expect(withoutAbout(list, ['z'])).toBe(list);
        expect(goneKeys([], ['x'])).toEqual([]);
    });
});
