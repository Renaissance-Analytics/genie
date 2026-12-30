// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountsAction, AccountsActResult } from '../src/core/account-settings.js';
import { accountsView } from '../src/core/accounts-view.js';
import type { ActiveOutView } from '../src/core/active-out.js';
import type { AccountHeadroom } from '../src/core/headroom-board.js';
import { AccountsChip } from '../src/renderer/components/AccountsChip.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { OnlyLookProvider } from '../src/renderer/only-look.js';

/*
 * NEWS IS NOT IN THE TITLE BAR, A DECISION IS (Tynn #1643). A line stands beside the account pills only where it has a button that decides
 * something. Whatever else there is to say of the accounts, the Accounts panel says; where agents wait for want of room, the pill is red.
 */
registerAppIcons();
const NOW = Date.parse('2026-12-30T12:00:00Z'), A = `account_${'a'.repeat(32)}`, B = `account_${'b'.repeat(32)}`;
const KNOWN = [A, B].map((id, i) => ({ id, provider: 'claude', label: `Account ${i + 1}`, identity: { email: null, plan: null }, configDir: `/g/${i}`, method: 'subscription' as const }));
const FOLLOWS: ActiveOutView = { words: 'Back on Account 1: its 5-hour limit has reset. 2 agents follow when they are quiet: wren runs a command, lark answers.', moveNow: true, calm: true };
const CALM: Readonly<Record<string, ActiveOutView>> = {
    'went back, and agents follow': FOLLOWS,
    'went back': { words: 'Back on Account 1: its 5-hour limit has reset.', calm: true },
    'Genie switched': { words: 'Account 2 is out until 3:00 PM, so Genie switched to Account 1, which has room (your setting: When the active account runs out).', calm: true },
    'one limit reset, another nearly used': { words: 'Account 2’s 5-hour limit has reset, but its week is nearly used.', calm: true },
};
const NO_ROOM: ActiveOutView = { words: 'No Claude account has room: Account 1 is out until 3:00 PM. What you send waits and goes then. Account 2’s limit resets first, 1:00 PM.' };
const ASKS: Readonly<Record<string, [view: ActiveOutView, button: string]>> = {
    'the way out': [{ words: 'Account 1 is out until 3:00 PM · Account 2 has room.', switchTo: { id: B, label: 'Account 2' } }, 'Switch to Account 2'],
    'the way back': [{ words: 'Account 2’s 5-hour limit has reset.', switchTo: { id: B, label: 'Account 2' }, back: true }, 'Switch back'],
    'a way back that was refused': [{ words: 'Account 2’s 5-hour limit has reset. Genie could not switch back to it: it did not answer.', switchTo: { id: B, label: 'Account 2' }, back: true, failed: true }, 'Switch back'],
};

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; });

const onAct = vi.fn<(action: AccountsAction) => Promise<AccountsActResult>>(async () => ({ ok: true }));
const draw = async (activeOut: ActiveOutView | undefined, look: string | null = null, reads: AccountHeadroom[] = [], acts = true) => {
    onAct.mockClear();
    const view = { ...accountsView(KNOWN, reads, { claude: A }, {})[0]!, ...(activeOut ? { activeOut } : {}) };
    await act(async () => { root.render(<OnlyLookProvider reason={look}><AccountsChip view={view} offer={null} now={NOW} onSwitch={() => {}} onAccountsAct={acts ? onAct : undefined} /></OnlyLookProvider>); });
};
const bar = () => host.querySelector('[data-accounts-chip-wrap]')!, press = (el: Element) => act(async () => { (el as HTMLElement).click(); });
const panel = async () => { await press(host.querySelector('[data-account-chip="claude"]')!); return document.querySelector('[data-account-popover="claude"]')!; };

describe('what only informs', () => {
    for (const [name, view] of Object.entries(CALM)) {
        it(`${name}: the title bar is as without it, so nothing in it moves when it comes or goes`, async () => {
            await draw(undefined);
            const without = [...bar().children].map((el) => el.outerHTML);
            expect(without.length).toBe(1);
            await draw(view);
            expect([...bar().children].map((el) => el.outerHTML)).toEqual(without);
            await draw(undefined);
            expect([...bar().children].map((el) => el.outerHTML)).toEqual(without);
        });
        it(`${name}: the Accounts panel says it whole`, async () => {
            await draw(view);
            const said = (await panel()).querySelector('[data-accounts-news]')!;
            expect(said.textContent).toContain(view.words);
            expect(said.className).not.toMatch(/amber|warning/);
            expect([...said.querySelectorAll('button')].map((b) => b.textContent)).toEqual(view.moveNow ? ['Switch now'] : []);
        });
    }

    it('Switch now in the panel moves the agents that follow', async () => {
        await draw(FOLLOWS);
        await press((await panel()).querySelector('[data-accounts-news] [data-action="switch-now"]')!);
        expect(onAct.mock.calls.map(([a]) => a).filter((a) => a.kind !== 'read-usage')).toEqual([{ kind: 'move-now', provider: 'claude' }]);
    });

    it('a window that only looks reads it there, and has no button', async () => {
        await draw(FOLLOWS, 'Only looking here.');
        const said = (await panel()).querySelector('[data-accounts-news]')!;
        expect([said.textContent!.includes(FOLLOWS.words), said.querySelectorAll('button').length]).toEqual([true, 0]);
    });
});

describe('what asks for a decision', () => {
    for (const [name, [view, button]] of Object.entries(ASKS)) {
        it(`${name}: stays in the title bar, with its button`, async () => {
            await draw(view);
            const line = bar().querySelector('[data-accounts-active-out]')!;
            expect([line.textContent!.includes(view.words), [...line.querySelectorAll('button')].map((b) => b.textContent)]).toEqual([true, [button]]);
        });
    }

    it('the panel says it whole too, a warning where the active account is out or the way back was refused', async () => {
        for (const [name, [view]] of Object.entries(ASKS)) {
            await draw(view);
            const said = (await panel()).querySelector('[data-accounts-news]')!;
            expect([said.textContent!.includes(view.words), /amber/.test(said.className)], name).toEqual([true, name !== 'the way back']);
            await press(host.querySelector('[data-account-chip="claude"]')!);
        }
    });

    it('where it has no button here, it is no line either: the panel has the words', async () => {
        await draw(ASKS['the way out']![0], 'Only looking here.', [], false);
        expect(bar().childElementCount).toBe(1);
        expect((await panel()).querySelector('[data-accounts-news]')!.textContent).toContain('Account 1 is out');
    });
});

describe('no account has room', () => {
    const at = (leftPct: number): AccountHeadroom[] => {
        const w = { window: '7d', usedPct: 100 - leftPct, leftPct, resetsAtMs: NOW + 72 * 3_600_000, over: false };
        return [{ provider: 'claude', accountId: A, runId: 'r1', room: { plan: null, ...w, windows: [w] }, windows: [{ ...w, refreshed: false }] }];
    };
    const pill = () => host.querySelector<HTMLElement>('[data-account-chip="claude"]')!, red = () => [pill().getAttribute('data-level'), /ring-\[var\(--danger\)\]/.test(pill().className), /Agents wait for room/.test(pill().getAttribute('aria-label')!)];

    it('is no line in the title bar, and its panel says it, as a warning, with whose limit resets first', async () => {
        await draw(NO_ROOM);
        expect(bar().childElementCount).toBe(1);
        const said = (await panel()).querySelector('[data-accounts-news]')!;
        expect([said.textContent!.includes(NO_ROOM.words), /amber/.test(said.className), said.querySelectorAll('button').length]).toEqual([true, true, 0]);
    });

    it('its pill is red, whatever the last reading says, and without one', async () => {
        for (const reads of [at(0), at(65), []]) {
            await draw(NO_ROOM, null, reads);
            expect(red()).toEqual(['danger', true, true]);
            const shown = pill().querySelector(reads.length > 0 ? '[data-account-chip-used]' : '[data-account-chip-label]')!;
            expect(shown.className).toContain('text-[var(--danger)]');
        }
    });

    it('CONTROL: with room, or with an offer or news there, the pill is as its reading says', async () => {
        for (const view of [undefined, FOLLOWS, ASKS['the way out']![0]]) {
            await draw(view, null, at(65));
            expect(red()).toEqual(['ok', false, false]);
        }
    });
});
