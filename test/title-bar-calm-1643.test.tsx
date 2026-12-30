// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountsAction, AccountsActResult } from '../src/core/account-settings.js';
import { accountsView } from '../src/core/accounts-view.js';
import type { ActiveOutView } from '../src/core/active-out.js';
import { AccountsChip } from '../src/renderer/components/AccountsChip.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { OnlyLookProvider } from '../src/renderer/only-look.js';

/*
 * NEWS IS NOT IN THE TITLE BAR, A DECISION IS (Tynn #1643). Genie went back to an account by itself: the Accounts panel says so, and the title
 * bar keeps its pills and nothing else. What asks the person something still stands there, with its button.
 */
registerAppIcons();
const NOW = Date.parse('2026-12-30T12:00:00Z'), A = `account_${'a'.repeat(32)}`, B = `account_${'b'.repeat(32)}`;
const KNOWN = [A, B].map((id, i) => ({ id, provider: 'claude', label: `Account ${i + 1}`, identity: { email: null, plan: null }, configDir: `/g/${i}`, method: 'subscription' as const }));
const FOLLOWS: ActiveOutView = { words: 'Back on Account 1: its 5-hour limit has reset. 2 agents follow when they are quiet: wren runs a command, lark answers.', moveNow: true, calm: true };
const CALM: Readonly<Record<string, ActiveOutView>> = {
    'went back, and agents follow': FOLLOWS,
    'went back': { words: 'Back on Account 1: its 5-hour limit has reset.', calm: true },
    'one limit reset, another nearly used': { words: 'Account 2’s 5-hour limit has reset, but its week is nearly used.', calm: true },
};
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
const draw = async (activeOut: ActiveOutView | undefined, look: string | null = null) => {
    onAct.mockClear();
    const view = { ...accountsView(KNOWN, [], { claude: A }, {})[0]!, ...(activeOut ? { activeOut } : {}) };
    await act(async () => { root.render(<OnlyLookProvider reason={look}><AccountsChip view={view} offer={null} now={NOW} onSwitch={() => {}} onAccountsAct={onAct} /></OnlyLookProvider>); });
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
            const said = (await panel()).querySelector('[data-accounts-way-back]')!;
            expect(said.textContent).toContain(view.words);
            expect([...said.querySelectorAll('button')].map((b) => b.textContent)).toEqual(view.moveNow ? ['Switch now'] : []);
        });
    }

    it('Switch now in the panel moves the agents that follow', async () => {
        await draw(FOLLOWS);
        await press((await panel()).querySelector('[data-accounts-way-back] [data-action="switch-now"]')!);
        expect(onAct.mock.calls.map(([a]) => a).filter((a) => a.kind !== 'read-usage')).toEqual([{ kind: 'move-now', provider: 'claude' }]);
    });

    it('a window that only looks reads it there, and has no button', async () => {
        await draw(FOLLOWS, 'Only looking here.');
        const said = (await panel()).querySelector('[data-accounts-way-back]')!;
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

    it('and so does that no account has room, which is no good news', async () => {
        await draw({ words: 'No Claude account has room: Account 1 is out until 3:00 PM. What you send waits and goes then.' });
        expect(bar().querySelector('[data-accounts-active-out]')?.textContent).toContain('No Claude account has room');
    });
});
