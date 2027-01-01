// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountsAction, AccountsActResult } from '../src/core/account-settings.js';
import { accountsView } from '../src/core/accounts-view.js';
import type { ActiveOutView } from '../src/core/active-out.js';
import type { AccountHeadroom } from '../src/core/headroom-board.js';
import type { SwitchOffer } from '../src/core/switch-offer.js';
import { AccountsChip } from '../src/renderer/components/AccountsChip.js';
import { ChatFlyout, type ChatThread } from '../src/renderer/components/ChatFlyout.js';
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

describe('the chat says once that its agent still switches', () => {
    const WHY = 'Back on Account 1: its 5-hour limit has reset.', TOLD: ActiveOutView = { words: `${WHY} This agent follows when it is quiet.`, moveNow: true };
    const MOVES = { label: 'Account 2', movesTo: 'Account 1', whenQuiet: true as const }, BUSY = { text: 'Working · Plan 3/18 · Write the words down', tone: 'ok' as const };
    const HELD = { label: 'Account 2', movesTo: 'Account 1', holds: { helpers: 2, commands: 1, until: null } };
    const onNow = vi.fn(async () => ({ ok: true })), onStop = vi.fn(async () => ({ ok: true }));
    const chat = async (more: Partial<ChatThread>, { width = 520, stop = true }: { width?: number; stop?: boolean } = {}) => {
        onNow.mockClear();
        const thread = { agentId: 'a1', name: 'wren', fidelity: 'declared', unread: null, context: BUSY, messages: [], ...more } as unknown as ChatThread;
        await act(async () => { root.render(<ChatFlyout thread={thread} dockWidth={width} onSend={() => {}} onClose={() => {}} onSwitchAccount={() => {}} onSwitchNow={onNow} onStopTurn={stop ? onStop as never : undefined} />); });
    };
    const line = () => host.querySelector<HTMLElement>('[data-chat-context]')!, row = () => host.querySelector('[data-chat-active-out]'), at = (s: string) => line().querySelector<HTMLElement>(s);

    it('in its status line, with no second one under it; why it moves is in the tooltip', async () => {
        await chat({ account: MOVES, activeOut: TOLD });
        expect(row()).toBeNull();
        expect(at('[data-chat-account]')!.textContent).toBe('· switching to Account 1 when it is quiet');
        expect(host.textContent).not.toContain('has reset');
        expect(at('[data-chat-account]')!.title).toContain(WHY);
    });

    it('with its next work: no second one either, and nothing to press', async () => {
        await chat({ context: { text: 'Idle', tone: 'muted' }, account: { label: 'Account 2', movesTo: 'Account 1', withWork: true } }, { stop: false });
        expect([row(), at('[data-chat-account]')!.textContent, line().querySelectorAll('button').length]).toEqual([null, '· switching to Account 1 with its next work', 0]);
    });

    it('one whose helpers hold its move (Tynn #1542): in the status line as well, with Move now, and whole in the tooltip', async () => {
        await chat({ account: HELD });
        expect(row()).toBeNull();
        expect(at('[data-chat-account]')!.textContent).toBe('· switching to Account 1 when its 2 helpers and its command are done');
        expect(at('[data-chat-account]')!.title).toContain('Switching to Account 1 when its 2 helpers and its command are done.');
        expect(host.textContent!.match(/when its 2 helpers/g)).toHaveLength(1);
        expect([...line().querySelectorAll('button')].map((b) => [b.dataset.action, b.textContent])).toEqual([['move-held', 'Move now'], ['stop-turn', 'Stop this turn']]);
        await press(at('[data-action="move-held"]')!);
        expect(onNow).toHaveBeenCalledTimes(1);
    });

    it('in a narrow chat Move now is in the menu of that line, under what holds it, whole', async () => {
        await chat({ account: HELD }, { width: 380 });
        expect([...line().querySelectorAll('button')].map((b) => b.dataset.action)).toEqual(['chat-more', 'stop-turn']);
        await press(at('[data-action="chat-more"]')!);
        expect(document.querySelector('[data-menu-account]')!.textContent).toBe('Switching to Account 1 when its 2 helpers and its command are done.');
        await press([...document.querySelectorAll('[data-menu-move-held]')].at(-1)!);
        expect(onNow).toHaveBeenCalledTimes(1);
    });

    it('its line is as high as any other, and one that stays or restarts already has no Move now', async () => {
        await chat({ account: { label: 'Account 2' } });
        const before = line().className;
        await chat({ account: HELD });
        expect(line().className).toBe(before);
        for (const over of [{ stays: 'it is signed out' }, { restarting: true as const }]) { await chat({ account: { ...HELD, ...over } }); expect(at('[data-action="move-held"]')).toBeNull(); }
    });

    it('nor for any other line that only informs', async () => {
        for (const [name, view] of Object.entries(CALM)) { await chat({ activeOut: view }); expect(row(), name).toBeNull(); }
    });

    it('CONTROL: an offer, a way back that was refused and no room at all keep a line of their own', async () => {
        for (const [name, [view, button]] of Object.entries(ASKS)) {
            await chat({ activeOut: view });
            // Its button is short; the whole of it is read aloud.
            const switches = row()?.querySelector('button');
            expect([row()?.textContent?.includes(view.words), switches?.getAttribute('aria-label'), switches?.textContent], name).toEqual([true, button, button.replace(/^Switch to .*/, 'Switch')]);
        }
        await chat({ activeOut: NO_ROOM });
        expect(row()!.textContent).toBe(NO_ROOM.words);
    });

    it('Switch now stands in the status line where there is room, before Stop, which stays at the end', async () => {
        await chat({ account: MOVES, activeOut: TOLD });
        expect([...line().querySelectorAll('button')].map((b) => b.dataset.action)).toEqual(['switch-now', 'stop-turn']);
        await press(at('[data-action="switch-now"]')!);
        expect(onNow).toHaveBeenCalledTimes(1);
    });

    it('in a narrow chat it is in the menu of that line, under the whole of it in words', async () => {
        await chat({ account: MOVES, activeOut: TOLD }, { width: 380 });
        expect([...line().querySelectorAll('button')].map((b) => b.dataset.action)).toEqual(['chat-more', 'stop-turn']);
        await press(at('[data-action="chat-more"]')!);
        expect(document.querySelector('[data-menu-account]')!.textContent).toBe(TOLD.words);
        await press([...document.querySelectorAll('[data-menu-switch-now]')].at(-1)!);
        expect(onNow).toHaveBeenCalledTimes(1);
    });

    it('nothing jumps: the line is as high with and without it, on one line, and the place of Stop is kept free once the turn is over', async () => {
        const box = () => line().className;
        await chat({ account: { label: 'Account 2' } });
        const before = box();
        expect([...line().classList]).toContain('min-h-9');
        for (const width of [520, 380]) {
            await chat({ account: MOVES, activeOut: TOLD }, { width });
            expect(box()).toBe(before);
            for (const part of ['[data-chat-doing]', '[data-chat-account]']) expect([...at(part)!.classList]).toContain('truncate');
            expect(at('[data-stop-place]')).toBeNull();
            const stop = at('[data-action="stop-turn"]')!.textContent;
            await chat({ account: MOVES, activeOut: TOLD }, { width, stop: false });
            expect([at('[data-stop-place]')?.textContent, at('[data-stop-place]')?.classList.contains('invisible')]).toEqual([stop, true]);
        }
        // CONTROL: with nothing to press beside it, no place is kept.
        await chat({ account: { label: 'Account 2' } }, { stop: false });
        expect(at('[data-stop-place]')).toBeNull();
    });
});

describe('two notices in the Accounts panel', () => {
    /** happy-dom lays nothing out: a notice is as high here as it has letters. */
    const real = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
    beforeEach(() => { Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get(this: HTMLElement) { return this.textContent!.length; } }); });
    afterEach(() => { Object.defineProperty(HTMLElement.prototype, 'offsetHeight', real); });
    const OFFER: SwitchOffer = { id: 'o1', provider: 'claude', accountId: A, label: 'Account 1', window: '5h', leftPct: 4, over: false, resetsAtMs: NOW + 3_600_000, targets: [{ accountId: B, label: 'Account 2', room: 'reported', leftPct: 80, resetsAtMs: NOW + 3_600_000, window: '5h' }] };
    const show = (stillOn: number, offer: SwitchOffer | null, activeOut?: ActiveOutView) => act(async () => {
        const view = { ...accountsView(KNOWN, [], { claude: A }, {})[0]!, ...(stillOn > 0 ? { stillOn: [{ accountId: B, label: 'Account 2', count: stillOn }] } : {}), ...(activeOut ? { activeOut } : {}) };
        root.render(<AccountsChip view={view} offer={offer} now={NOW} onSwitch={() => {}} onAccountsAct={onAct} onDismissOffer={() => {}} />);
    });
    const slots = () => [...document.querySelectorAll<HTMLElement>('[data-account-popover="claude"] [data-notice-place]')];
    /** Where the offer begins: under the places above it. */
    const top = () => slots().slice(0, slots().findIndex((el) => el.querySelector('[data-switch-offer]'))).reduce((sum, el) => sum + Math.max(el.offsetHeight, Number.parseInt(el.style.minHeight || '0', 10)), 0);

    it('the upper one goes, and Switch and Not now under it stay where they are', async () => {
        await show(12, null); await panel(); await show(12, OFFER);
        const was = top();
        expect(was).toBeGreaterThan(10);
        await show(0, OFFER);
        expect([document.querySelector('[data-accounts-still-on]'), top()]).toEqual([null, was]);
        // Its place is empty, and goes with the last notice under it.
        expect(slots().map((el) => el.childElementCount)).toEqual([0, 1]);
        await show(0, null);
        expect(slots()).toEqual([]);
    });

    it('it says less, and they stay too', async () => {
        await show(0, null, FOLLOWS); await panel(); await show(0, OFFER, FOLLOWS);
        const was = top();
        await show(0, OFFER, CALM['went back']);
        expect(document.querySelector('[data-accounts-news]')!.textContent).toBe('Back on Account 1: its 5-hour limit has reset.');
        expect([was > 10, top()]).toEqual([true, was]);
    });

    it('it gets longer: it goes to the end, and they stay', async () => {
        const LONGER = { ...FOLLOWS, words: FOLLOWS.words.replace('2 agents', '3 agents').replace('.', ', finch answers.') };
        await show(0, null, FOLLOWS); await panel(); await show(0, OFFER, FOLLOWS);
        const was = top(), said = document.querySelector('[data-accounts-news]')!;
        await show(0, OFFER, LONGER);
        expect([was > 10, top()]).toEqual([true, was]);
        expect(slots().map((el) => el.childElementCount)).toEqual([0, 1, 1]);
        // The same one, not another in its stead: what is under way in it goes on.
        expect(slots()[2]!.firstElementChild).toBe(said);
        expect(said.textContent).toContain(LONGER.words);
        await show(0, OFFER, CALM['went back']);
        expect([top(), slots().length]).toEqual([was, 3]);
    });

    it('the empty place closes once the mouse leaves the panel, and not before', async () => {
        await show(12, null); await panel(); await show(12, OFFER); await show(0, OFFER);
        const box = document.querySelector('[data-account-popover="claude"]')!, was = top();
        await act(async () => { box.dispatchEvent(new Event('pointermove', { bubbles: true })); });
        expect([slots().length, top()]).toEqual([2, was]);
        await act(async () => { box.dispatchEvent(new Event('pointerleave')); });
        expect(slots().map((el) => [el.childElementCount, el.style.minHeight])).toEqual([[1, '']]);
    });

    it('and in a panel of another width', async () => {
        const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')!; let wide = 400;
        Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => wide });
        try {
            await show(12, null); await panel(); await show(12, OFFER); await show(0, OFFER);
            expect(slots()).toHaveLength(2);
            wide = 300; await show(0, OFFER);
            expect(slots().map((el) => [el.childElementCount, el.style.minHeight])).toEqual([[1, '']]);
        } finally { Object.defineProperty(HTMLElement.prototype, 'offsetWidth', width); }
    });

    it('CONTROL: the question a person opened in it is asked right there', async () => {
        const stays = (offer: SwitchOffer | null) => act(async () => {
            const view = { ...accountsView(KNOWN, [], { claude: A }, {})[0]!, stillOn: [{ accountId: B, label: 'Account 2', count: 1, stays: 'its chat was not found' }] };
            root.render(<AccountsChip view={view} offer={offer} now={NOW} onSwitch={() => {}} onAccountsAct={onAct} onDismissOffer={() => {}} />);
        });
        await stays(null); await panel(); await stays(OFFER);
        await press(document.querySelector('[data-accounts-still-on] [data-action="move-now"]')!);
        expect(slots().map((el) => [el.querySelector('[data-accounts-still-on]') !== null, el.querySelector('[data-switch-offer]') !== null])).toEqual([[true, false], [false, true]]);
    });

    it('opened again, the panel has no empty place', async () => {
        await show(12, null); await panel(); await show(12, OFFER); await show(0, OFFER);
        const chip = host.querySelector('[data-account-chip="claude"]')!;
        await press(chip); await press(chip);
        expect(slots().map((el) => [el.childElementCount, el.style.minHeight])).toEqual([[1, '']]);
    });
});
