// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountsView, headerLimits } from '../src/core/accounts-view.js';
import type { ActiveOutView } from '../src/core/active-out.js';
import { accountsActionOf, pressOf } from '../src/core/account-settings.js';
import { RateLimitGate } from '../src/core/rate-limit-gate.js';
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
const view = (refused: RefusedWindow | null, windows: WindowReading[] = [FIVE, WEEK], activeOut?: ActiveOutView, checkedAt: number | null = null) => ({
    ...accountsView(KNOWN, [{ provider: 'claude', accountId: A, runId: 'r', room: { plan: null, window: '7d', leftPct: 65, resetsAtMs: NOW + 72 * HOUR, over: false, windows: [] }, windows }], { claude: A }, {}, { refused: { now: NOW, checkedAt: { [A]: checkedAt }, windows: { [A]: refused } } })[0]!,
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
    it('with a name of its own is never taken for another that starts again at the same time', () => {
        const refused: RefusedWindow = { window: 'seven_day_opus', resetsAtMs: NOW + 72 * HOUR, at: NOW - HOUR };
        expect(withRefusal([WEEK], refused, NOW, NOW)).toEqual([WEEK, { refreshed: false, window: '7d opus', leftPct: 0, over: false, resetsAtMs: NOW + 72 * HOUR, out: true }]);
        // One whose words name no length is still found by its reset.
        expect(withRefusal([WEEK], { ...refused, window: 'model_limit' }, NOW).map((w) => [w.window, 'out' in w])).toEqual([['7d', true]]);
    });
    it('is as it was read again once that reset is past, and with no refusal', () => {
        for (const refused of [null, undefined, { window: 'seven_day', resetsAtMs: NOW }]) expect(withRefusal([FIVE, WEEK], refused, NOW)).toEqual([FIVE, WEEK]);
    });
    it('keeps the room its provider reported after the refusal, and says nothing of a reading from before it, or of one with no room', () => {
        const refused = { window: 'seven_day', resetsAtMs: NOW + 144 * HOUR, at: NOW - HOUR }, week = (windows: WindowReading[], checkedAt: number | null) => withRefusal(windows, refused, NOW, checkedAt).find((w) => w.window === '7d');
        expect(week([WEEK], NOW)).toMatchObject({ out: true, leftPct: 0, checked: { leftPct: 65, at: NOW } });
        for (const when of [null, NOW - 2 * HOUR, NOW - HOUR]) expect(week([WEEK], when)).not.toHaveProperty('checked');
        for (const w of [at('7d', 0, 72), { ...at('7d', 0, 72), over: true } as WindowReading, FIVE]) expect(week([w], NOW)).not.toHaveProperty('checked');
    });
    it('is known with the time it was last refused at, while it is refused', () => {
        const gate = new RateLimitGate(), key = { provider: 'claude', account: A }, no = { window: 'seven_day', status: 'rejected' as const, resetsAtMs: NOW + HOUR };
        gate.report(key, [no], NOW - HOUR, null); expect(gate.refusedAt(key, 'seven_day')).toBe(NOW - HOUR);
        gate.report(key, [no], NOW, null); expect([gate.refusedAt(key, 'seven_day'), gate.refusedAt(key, 'five_hour')]).toEqual([NOW, undefined]);
        gate.resumeNow(key); expect(gate.refusedAt(key, 'seven_day')).toBeUndefined();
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
    describe('looked at again', () => {
        const REFUSED = { window: 'seven_day', resetsAtMs: NOW + 144 * HOUR, at: NOW - HOUR };
        const open = (checkedAt: number, ask?: () => Promise<{ ok: true }>) => {
            act(() => root.render(<AccountsChip view={view(REFUSED, [WEEK], NO_ROOM, checkedAt)} offer={null} now={NOW} onAccountsAct={ask} />));
            const pill = host.querySelector<HTMLElement>('[data-account-chip="claude"]')!;
            act(() => { pill.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
            const row = document.querySelector('[data-account-popover="claude"] [data-account-window="7d"]')!;
            return { pill: pill.querySelector('[data-account-chip-used]')!.textContent, until: row.querySelector('[data-account-out-until]')!.textContent, checked: row.querySelector('[data-account-checked]')?.textContent, resume: row.querySelector<HTMLElement>('[data-action="account-resume"]') };
        };
        const answer = () => vi.fn(async () => ({ ok: true as const }));
        it('after the refusal, with room: both are said, and the agents can be let go', async () => {
            const asked = answer(), seen = open(NOW - 60_000, asked);
            expect(seen).toMatchObject({ pill: 'out', until: 'Out until Wed, Jan 6, 9:00 AM.', checked: 'Just checked: 35% used.' });
            expect(seen.resume!.textContent).toContain('Resume now');
            await act(async () => { seen.resume!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
            expect(asked).toHaveBeenCalledWith({ kind: 'resume-limit', id: A });
        });
        it('some time ago: it says when', () => { expect(open(NOW - 30 * 60_000, answer()).checked).toBe('Checked 8:30 AM: 35% used.'); });
        it('before the refusal: only that it is out, and until when', () => {
            expect(open(NOW - 2 * HOUR, answer())).toEqual({ pill: 'out', until: 'Out until Wed, Jan 6, 9:00 AM.', checked: undefined, resume: null });
        });
        it('in a window that only looks there is no button', () => { expect(open(NOW - 60_000)).toMatchObject({ checked: 'Just checked: 35% used.', resume: null }); });
        it('the host knows the press by its account', () => {
            const action = accountsActionOf({ kind: 'resume-limit', id: A, more: 1 })!;
            expect([action, pressOf(action)]).toEqual([{ kind: 'resume-limit', id: A }, { action: 'accounts.resume-limit', of: A }]);
            expect(accountsActionOf({ kind: 'resume-limit' })).toBeNull();
        });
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
    it('held for a limit it is one line, also until another day: the state in a few words and the account after it, which gives way; the whole is in the tooltips (Tynn #1664)', () => {
        const title = 'Resumes Wednesday, December 30, 2026 at 10:30 PM', text = 'Paused · rate limit · resumes Wed, Dec 30, 10:30 PM';
        draw({ context: { text, brief: 'Paused until Wed, Dec 30, 10:30 PM', tone: 'warn', title } } as Partial<ChatThread>);
        const account = host.querySelector<HTMLElement>('[data-chat-account]')!, line = account.parentElement!, doing = host.querySelector<HTMLElement>('[data-chat-doing]')!;
        expect([...line.classList]).toEqual(expect.arrayContaining(['whitespace-nowrap', 'min-w-0']));
        expect(line.textContent).toBe(`Paused until Wed, Dec 30, 10:30 PM· on ${STORE}`);
        expect([doing.className.includes('shrink-0'), account.className.includes('truncate'), account.title.includes(STORE)]).toEqual([true, true, true]);
        expect(doing.title).toBe(`${text}. ${title}`);
        // CONTROL: why it stays on its account is said, and whole in the tooltip.
        draw({ context: { text, brief: 'Paused until Wed, Dec 30, 10:30 PM', tone: 'warn', title }, account: { id: A, label: STORE, stays: 'its chat could not be looked for' } } as Partial<ChatThread>);
        expect(host.querySelector<HTMLElement>('[data-chat-account]')!.title).toBe(`It stays on ${STORE}: its chat could not be looked for`);
    });
    it('in the line over it the account’s name gives way, not what the agent does; the whole is in the tooltip', () => {
        draw();
        const account = host.querySelector<HTMLElement>('[data-chat-account]')!;
        // One line whatever the state (Tynn #1664): what does not fit is cut short, and the words keep a place of their own.
        expect(account.className.split(' ')).toEqual(expect.arrayContaining(['truncate', 'min-w-0']));
        expect([account.className.includes('shrink-0'), account.getAttribute('title')!.includes(STORE), host.querySelector('[data-chat-doing]')!.classList.contains('shrink-0')]).toEqual([false, true, true]);
    });
    it('why it stays on an account is whole in the tooltip of its name', () => {
        draw({ account: { id: A, label: STORE, stays: 'its chat could not be looked for' } as ChatThread['account'] });
        // One line in the header (Tynn #1664), and there the whole of why is its tooltip.
        expect(host.querySelector('[data-chat-account]')!.getAttribute('title')).toContain('its chat could not be looked for');
    });
});
