// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountsView, headerLimits } from '../src/core/accounts-view.js';
import type { ActiveOutView } from '../src/core/active-out.js';
import { rateLimitAlert, withRefusal, type RefusedWindow, type WindowReading } from '../src/core/headroom.js';
import { AccountsChip } from '../src/renderer/components/AccountsChip.js';
import { ChatFlyout, type ChatThread } from '../src/renderer/components/ChatFlyout.js';

/**
 * A LIMIT THAT IS OUT IS CALLED OUT (Tynn #1643). The provider refused the account, and the last reading was from before that: the pill was red
 * round "35% used", and the panel showed the same window in green. And the chat's row that offers the switch had a button as long as the account's
 * name, so its words stood in a column one word wide.
 */
const NOW = new Date(2026, 11, 31, 9, 0).getTime(), HOUR = 3_600_000;
const A = 'account_legacy_claude', B = `account_${'b'.repeat(32)}`, STORE = 'Riverside Print Works, shared storefront team', SHIFT = 'Riverside Print Works, weekend and holiday shift';
const KNOWN = [
    { id: A, provider: 'claude', label: STORE, identity: { email: 'store@example.invalid', plan: 'max' } },
    { id: B, provider: 'claude', label: SHIFT, identity: { email: 'shift@example.invalid', plan: 'max' }, configDir: '/g/b', method: 'subscription' as const },
];
const at = (window: string, leftPct: number, hours: number): WindowReading => ({ refreshed: false, window, leftPct, over: false, resetsAtMs: NOW + hours * HOUR });
const WEEK = at('7d', 65, 72), FIVE = at('5h', 90, 2);
const view = (refused: RefusedWindow | null, windows: WindowReading[] = [FIVE, WEEK], activeOut?: ActiveOutView) => ({
    ...accountsView(KNOWN, [{ provider: 'claude', accountId: A, runId: 'r', room: { plan: null, window: '7d', leftPct: 65, resetsAtMs: NOW + 72 * HOUR, over: false, windows: [] }, windows }], { claude: A }, {}, { refused: { now: NOW, windows: { [A]: refused } } })[0]!,
    ...(activeOut ? { activeOut } : {}),
});

describe('a window the provider refuses the account for', () => {
    it('has nothing left until the reset the refusal names, in its own place among the others', () => {
        expect(withRefusal([FIVE, WEEK], { window: 'seven_day', resetsAtMs: NOW + 144 * HOUR }, NOW)).toEqual([FIVE, { refreshed: false, window: '7d', leftPct: 0, over: false, resetsAtMs: NOW + 144 * HOUR, out: true }]);
    });
    it('is put beside them when no reading named it', () => {
        expect(withRefusal([WEEK], { window: 'five_hour', resetsAtMs: NOW + 3 * HOUR }, NOW).map((w) => [w.window, 'out' in w])).toEqual([['7d', false], ['5h', true]]);
    });
    it('is found by its reset where its name says no length, and is not made up', () => {
        const codex: RefusedWindow = { window: 'primary', resetsAtMs: FIVE.refreshed ? 0 : FIVE.resetsAtMs };
        expect(withRefusal([FIVE, WEEK], codex, NOW).map((w) => 'out' in w)).toEqual([true, false]);
        expect(withRefusal([WEEK], codex, NOW)).toEqual([WEEK]);
    });
    it('is as it was read again once that reset is past, and with no refusal', () => {
        for (const refused of [null, undefined, { window: 'seven_day', resetsAtMs: NOW }]) expect(withRefusal([FIVE, WEEK], refused, NOW)).toEqual([FIVE, WEEK]);
    });
    it('is the one the Dashboard and the sidebar warn about', () => {
        const limits = headerLimits({}, { providers: [view({ window: 'seven_day', resetsAtMs: NOW + 144 * HOUR })], offers: [] });
        expect(rateLimitAlert(limits, NOW)).toEqual({ level: 'danger', label: 'Claude Code: out this week' });
    });
});

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; });

describe('the pill and its panel', () => {
    const NO_ROOM: ActiveOutView = { words: `No Claude account has room: ${STORE} is out until Wed, Jan 6, 9:00 AM. What you send waits and goes then.` };
    const draw = (v: ReturnType<typeof view>) => {
        act(() => root.render(<AccountsChip view={v} offer={null} now={NOW} onAccountsAct={vi.fn(async () => ({ ok: true as const }))} />));
        const pill = host.querySelector<HTMLElement>('[data-account-chip="claude"]')!, used = pill.querySelector<HTMLElement>('[data-account-chip-used]')!;
        const seen = { said: used.textContent, room: used.className.includes('min-w-[4.4rem]'), window: pill.querySelector('[data-account-chip-window]')!.textContent, level: pill.getAttribute('data-level'), aloud: pill.getAttribute('aria-label')! };
        act(() => { pill.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
        const rows = [...document.querySelectorAll(`[data-account-popover="claude"] [data-account="${A}"] [data-account-window]`)].map((r) => [r.getAttribute('data-account-window'), r.getAttribute('data-level'), r.querySelector('.tabular-nums')!.textContent]);
        return { ...seen, rows };
    };

    it('both say which limit is out, and no share that says otherwise; the figure keeps its room', () => {
        const seen = draw(view({ window: 'seven_day', resetsAtMs: NOW + 144 * HOUR }, [FIVE, WEEK], NO_ROOM));
        expect(seen).toMatchObject({ said: 'out', room: true, window: '7d', level: 'danger', rows: [['5h', 'ok', '10% used'], ['7d', 'danger', 'out']] });
        expect(seen.aloud).toContain('out this week');
    });
    it('also where another account has room, and for a limit the last reading did not name', () => {
        const seen = draw(view({ window: 'five_hour', resetsAtMs: NOW + 3 * HOUR }, [WEEK]));
        expect(seen).toMatchObject({ said: 'out', window: '5h', level: 'danger', rows: [['7d', 'ok', '35% used'], ['5h', 'danger', 'out']] });
    });
    it('CONTROL: with no refusal the share is said as it was read', () => {
        expect(draw(view(null))).toMatchObject({ said: '35% used', window: '7d', level: 'ok', rows: [['5h', 'ok', '10% used'], ['7d', 'ok', '35% used']] });
    });
});

describe('the chat of an agent on it', () => {
    const OUT: ActiveOutView = { words: `${STORE} is out until Thu, Dec 31, 9:00 AM · ${SHIFT} has room.`, switchTo: { id: B, label: SHIFT } };
    const draw = (over: Partial<ChatThread> = {}) => act(() => root.render(<ChatFlyout thread={{ agentId: 'a1', name: 'atlas', fidelity: 'declared', unread: null, messages: [], context: { text: 'Paused · rate limit · resumes 9:00 AM', tone: 'warn' }, account: { id: A, label: STORE }, activeOut: OUT, ...over } as ChatThread} onSend={() => {}} onClose={() => {}} onSwitchAccount={() => {}} />));
    const button = () => host.querySelector('[data-chat-active-out] [data-action="switch-account"]')!;

    it('the button is as short as the title bar’s, and says the whole name on hover and aloud', () => {
        draw();
        expect([button().textContent, button().getAttribute('aria-label'), button().getAttribute('title')!.includes(SHIFT)]).toEqual(['Switch', `Switch to ${SHIFT}`, true]);
        expect(host.querySelector('[data-chat-active-out]')!.textContent).toContain(OUT.words);
        draw({ activeOut: { ...OUT, back: true } });
        expect([button().textContent, button().getAttribute('aria-label')]).toEqual(['Switch back', 'Switch back']);
    });
    it('in the line over it the account’s name gives way, not what the agent does; the whole is in the tooltip', () => {
        draw();
        const account = host.querySelector<HTMLElement>('[data-chat-account]')!;
        expect(account.className.split(' ')).toEqual(expect.arrayContaining(['truncate', 'shrink-[9999]']));
        expect([account.className.includes('shrink-0'), account.style.minWidth, account.getAttribute('title')!.includes(STORE)]).toEqual([false, `min(${`On ${STORE}`.length + 2}ch, 6rem)`, true]);
    });
    it('why it stays on an account is said whole', () => {
        draw({ account: { id: A, label: STORE, stays: 'its chat could not be looked for' } as ChatThread['account'] });
        expect(host.querySelector('[data-chat-account]')!.className).not.toContain('truncate');
    });
});
