// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AccountsAction, AccountsActResult } from '../src/core/account-settings.js';
import { accountsView, type AccountsSnapshot } from '../src/core/accounts-view.js';
import type { ClaudeAccountLive } from '../src/core/claude-accounts.js';
import type { SwitchOffer } from '../src/core/switch-offer.js';
import { AccountsChip } from '../src/renderer/components/AccountsChip.js';
import { AccountsSettings } from '../src/renderer/components/AccountsSettings.js';

/**
 * A PRESS ABOUT AN ACCOUNT SHOWS AT ONCE (Tynn #1378). A Switch may wait 3 seconds for a reading in that account's folder, and Sign out and
 * remove longer: from the press the button works, takes no second press, and every other Switch to the same account works with it.
 */
const NOW = Date.UTC(2026, 11, 27, 12), A = `account_${'1'.repeat(32)}`, B = `account_${'2'.repeat(32)}`;
const live: ClaudeAccountLive = { signedIn: true, method: 'subscription', billing: 'subscription', email: null, org: null, plan: 'max', loginExpiresAt: null, directoryMatched: true, check: { state: 'ready', differences: [] } };
const KNOWN = [['Main', A], ['Studio', B]].map(([label, id]) => ({ id: id!, provider: 'claude', label: label!, identity: { email: `${label!.toLowerCase()}@example.invalid`, plan: 'max' }, configDir: `/g/${label}`, method: 'subscription' as const }));
const view = (known: boolean) => accountsView(KNOWN, [], { claude: A }, known ? { [A]: live, [B]: live } : { [A]: live })[0]!;
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; });
const flush = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };
const click = (el: Element | null) => act(async () => { if (!el) throw new Error('nothing to click'); (el as HTMLElement).click(); await flush(); });
/** The host answers when the test says so. */
const slow = () => {
    let answer!: (r: AccountsActResult) => void;
    const onAct = vi.fn((action: AccountsAction): Promise<AccountsActResult> => (action.kind === 'read-usage' ? Promise.resolve({ ok: true }) : new Promise((ok) => { answer = ok; })));
    return { onAct, sent: () => onAct.mock.calls.map(([a]) => a).filter((a) => a.kind !== 'read-usage'), answer: (r: AccountsActResult) => act(async () => { answer(r); await flush(); }) };
};
const state = (b: Element | null) => [b?.getAttribute('aria-busy') ?? null, (b as HTMLButtonElement | null)?.disabled];

it.each([['signed in, by the last look', true, 'set-active'], ['not known yet', false, 'switch']] as const)('Switch in the Accounts popover, for an account %s', async (_name, known, kind) => {
    const { onAct, sent, answer } = slow();
    const offer = { id: 'o', provider: 'claude', accountId: A, label: 'Main', window: '5h', leftPct: 2, over: false, resetsAtMs: NOW + 9e6, targets: [{ accountId: B, label: 'Studio', room: 'reported', window: '7d', leftPct: 80, resetsAtMs: NOW + 9e6 }] } as unknown as SwitchOffer;
    act(() => root.render(<AccountsChip view={view(known)} offer={offer} now={NOW} onAccountsAct={onAct} />));
    await click(host.querySelector('[data-account-chip="claude"]'));
    const pop = document.querySelector('[data-account-popover="claude"]')!, one = () => pop.querySelector(`[data-account="${B}"] [data-action="account-switch"]`), offered = () => pop.querySelector('[data-action="switch-offer-switch"]');
    expect([state(one()), state(offered())]).toEqual([[null, false], [null, false]]);
    await click(one());
    expect([state(one()), state(offered())]).toEqual([['true', true], ['true', true]]);
    await click(one()); await click(offered());
    expect(sent()).toEqual([{ kind, id: B }]);
    await answer({ ok: false, reason: 'It was not possible.' });
    expect([state(one()), state(offered()), pop.querySelector('[data-account-refused]')?.textContent, document.querySelectorAll('[data-action-refused]').length]).toEqual([[null, false], [null, false], expect.stringContaining('It was not possible.'), 0]);
    await click(offered());
    expect([state(one()), sent().at(-1)]).toEqual([['true', true], { kind: 'switch', id: B }]);
    await answer({ ok: true });
});

it('Switch beside the chip when the active account ran out', async () => {
    const { onAct, sent, answer } = slow();
    act(() => root.render(<AccountsChip view={{ ...view(true), activeOut: { words: 'Main is out.', switchTo: { id: B, label: 'Studio' } } } as never} offer={null} now={NOW} onAccountsAct={onAct} />));
    const b = () => host.querySelector('[data-action="switch-account"]');
    await click(b()); await click(b());
    expect([state(b()), sent()]).toEqual([['true', true], [{ kind: 'switch', id: B }]]);
    await answer({ ok: true });
    expect(state(b())).toEqual([null, false]);
});

it('Switch, and Sign out and remove, in Settings', async () => {
    const { onAct, sent, answer } = slow();
    act(() => root.render(<AccountsSettings snapshot={{ providers: [view(true)], offers: [] } as unknown as AccountsSnapshot} offerWindows="both" onSetOfferWindows={() => {}} onAct={onAct} now={NOW} />));
    const row = () => host.querySelector(`[data-settings-account="${B}"]`)!, b = () => row().querySelector('[data-action="account-switch"]');
    await click(b()); await click(b());
    expect([state(b()), sent()]).toEqual([['true', true], [{ kind: 'switch', id: B }]]);
    await answer({ ok: true });
    expect(state(b())).toEqual([null, false]);

    await click(row().querySelector('[aria-label="More for Studio"]'));
    await click(document.querySelector('[data-row-item="sign-out"]'));
    expect([sent().at(-1), row().querySelector('[data-account-leaving]')?.textContent, b()]).toEqual([{ kind: 'sign-out', id: B }, 'Signing out…', null]);
    await answer({ ok: false, reason: 'Genie is still reading this account. Try again in a moment.' });
    expect([row().querySelector('[data-account-leaving]'), state(b()), row().querySelector('[data-account-refused]')?.textContent]).toEqual([null, [null, false], expect.stringContaining('Try again in a moment.')]);
});
