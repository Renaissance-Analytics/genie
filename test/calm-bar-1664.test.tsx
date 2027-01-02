// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { barPlace, turnEndedAt, turnWords } from '../src/core/agent-row.js';
import { headerActions, statePill } from '../src/core/agent-view.js';
import { syncWords, type AgentSyncState } from '../src/core/agent-sync-state.js';
import type { LiveSession } from '../src/core/roster.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import { AgentTabsProvider } from '../src/renderer/agent-tabs-context.js';
import { AgentView, type AgentOpsProps } from '../src/renderer/components/AgentView.js';
import { pageWithMenu } from './helpers/agent-page.js';

/**
 * A CALM BAR ON AN AGENT'S PAGE (Tynn #1664): the tabs, the turn's Stop and one menu in it; its views, the pulse and the turn in a thin
 * row under it; and what needs the person in the pulse's place, with the button that settles it. What is drawn is measured in the real
 * app (scripts/calm-bar-cdp.mjs).
 */
const agent = { id: 'a1', name: 'sable', provider: 'claude', fidelity: 'declared' as const, cwd: '/w/orbit' };
const session = (over: object = {}): LiveSession => ({
    running: true, turnState: 'idle', startedAt: 1_000, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, lastDelivery: null, collaborators: null, commsAgeSeconds: null, plan: null,
    account: { id: 'account_1', label: 'Account 1' }, ...over,
}) as unknown as LiveSession;
const ops = { mode: 'manual', accessScope: 'self', budgetUsd: null, deletePreview: null, diagnosis: null, lastOutcome: null, onRestart: () => {} } as unknown as AgentOpsProps;
const element = (props: Partial<Parameters<typeof AgentView>[0]> = {}) => (
    <AgentTabsProvider agents={[{ id: 'a1', name: 'sable', state: 'idle' }]}><AgentView agent={agent} session={session()} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={3} cost={null} onNavigate={() => {}} onSelect={() => {}} now={() => 62_000} ops={ops}
        onStart={() => {}} onTakeOver={() => {}} onCancelTurn={() => {}} onProviderLogin={() => {}} onReplaceKey={() => {}} onAccountRetry={() => {}} onResumeLimit={() => {}} onMoveNow={() => {}}
        strip={{ designed: { tabs: [] }, canDesign: true, hasSettings: true, onView: () => {}, onAdd: () => {}, onOpenAgent: () => {}, onShare: () => {}, onPlanToggle: () => {} }} {...props} /></AgentTabsProvider>
);
const page = (props: Partial<Parameters<typeof AgentView>[0]> = {}) => {
    const box = document.createElement('div');
    box.innerHTML = renderToStaticMarkup(element(props));
    return box;
};
const actions = (box: Element, where: string) => [...box.querySelectorAll(`${where} [data-action]`)].map((el) => el.getAttribute('data-action'));

const STAYS = { account: { id: 'account_1', label: 'Account 1', stays: { id: 'account_2', label: 'Account 2', why: 'it is signed out' } } };
const FAILED = { running: false, turnState: 'failed', failure: { reason: 'the connection closed', fixes: ['Restart'] } };

describe('what needs the person stands in the row, with what settles it', () => {
    it.each<[string, LiveSession, string, string[]]>([
        ['signed out', session({ running: false, signedOut: true }), 'warn', ['provider-login']],
        ['its key is refused', session({ running: false, keyRefused: { id: 'account_1', label: 'Account 1' } }), 'warn', ['replace-key']],
        ['its account is paused', session({ accountPaused: { reason: 'billing', words: 'Billing needs a look' } }), 'bad', ['account-retry']],
        ['it stays on the account it had', session(STAYS), 'warn', ['move-now']],
        ['broken', session(FAILED), 'bad', ['restart', 'open-tui-header']],
    ])('%s', (_what, s, tone, wants) => {
        const box = page({ session: s, turns: 0 });
        expect(box.querySelector('[data-agent-row] [data-row-says]')?.getAttribute('data-row-says')).toBe(tone);
        expect(box.querySelector('[data-agent-pulse]')).toBeNull();
        expect(actions(box, '[data-row-says]')).toEqual(wants);
        // The bar has no more for it, so no tab moves for it.
        expect(actions(box, '[data-bar-actions]')).toHaveLength(box.querySelector('[data-turn-place]') ? 1 : 2);
        expect(box.querySelector('[data-row-says] [title]')!.getAttribute('title')).not.toBe('');
    });

    it('the whole reason is there without a mouse: read out in the row, and first in the menu', () => {
        const whole = 'It did not move to Account 2: it is signed out. Restart on Account 2 now starts a new chat there.';
        const more = page({ session: session(STAYS) }).querySelector('[data-row-says] [data-row-more]');
        expect([more?.textContent, more?.className]).toEqual([whole, 'sr-only']);
        expect(pageWithMenu(element({ session: session(STAYS) })).head!.firstElementChild!.textContent).toBe(whole);
        // Nothing twice where the words are the whole.
        expect(page({ session: session({ running: false, signedOut: true }) }).querySelector('[data-row-more]')).toBeNull();
        expect(pageWithMenu(element()).head!.querySelector('[data-menu-says]')).toBeNull();
    });

    it('CONTROL: with nothing to say there is the pulse, and no word that asks', () => {
        const box = page();
        expect(box.querySelector('[data-row-says]')).toBeNull();
        expect(box.querySelector('[data-agent-row] [data-agent-pulse]')).not.toBeNull();
    });

    it('is as high with a reason in it as with the pulse', () => {
        const high = (box: Element) => box.querySelector('[data-agent-row]')!.className;
        expect(high(page())).toContain('h-7');
        expect(new Set([page(), page({ session: session(STAYS) }), page({ session: null }), page({ session: session({ turnState: 'working' }) })].map(high)).size).toBe(1);
    });

    it('a window that may not sign in draws no button that would do nothing', () => {
        const box = page({ session: session({ running: false, signedOut: true }), onProviderLogin: undefined });
        expect(actions(box, '[data-row-says]')).toEqual([]);
        expect(box.querySelector('[data-row-says]')!.textContent).toContain('Signed out');
    });

    it('CONTROL: one that was never started, or was stopped, needs nobody: the row says its state, and the pulse has its place', () => {
        for (const s of [null, session({ running: false })]) {
            const box = page({ session: s, turns: 0 });
            expect([box.querySelector('[data-row-says]'), actions(box, '[data-agent-row]').filter((a) => a === 'start')]).toEqual([null, []]);
            expect(box.querySelector('[data-agent-row] [data-pill]')!.textContent).toBe(statePill(s, () => 62_000, { turns: 0 }).word);
        }
    });
});

describe('two reasons at once', () => {
    const LIMIT = { limit: { state: 'paused', resumeAtMs: 9_000_000 } }, STALLED = { stalled: { reason: 'silent', silentMs: 600_000, at: 1_000 } };
    /** What the row has, and the menu. 392 and 712 are what the page has in a window of 480, and of 1440 with the chat beside it. */
    const at = (s: LiveSession, width: number) => {
        const one = element({ session: s, turns: 0, width }), box = document.createElement('div');
        box.innerHTML = renderToStaticMarkup(one);
        return { row: actions(box, '[data-row-says]'), menu: pageWithMenu(one).items };
    };
    it.each<[string, object, number, string[], string[]]>([
        ['broken, and its account is at its limit, narrow', { ...FAILED, ...LIMIT }, 392, ['resume-limit'], ['restart', 'open-tui']],
        ['the same, wide', { ...FAILED, ...LIMIT }, 900, ['resume-limit', 'restart'], ['open-tui']],
        ['broken, and it stays on its account, narrow', { ...FAILED, ...STAYS }, 392, ['move-now'], ['open-tui']],
        ['the same beside the chat: no room for the second', { ...FAILED, ...STAYS }, 712, ['move-now'], ['open-tui']],
        ['the same, wide', { ...FAILED, ...STAYS }, 900, ['move-now', 'open-tui-header'], []],
        ['at its limit, and it stays', { ...LIMIT, ...STAYS }, 392, ['resume-limit'], ['move-now']],
        ['an answer is waited for, and it stays', { pendingApproval: { question: 'May it run the import?', options: [{ id: 'allow', label: 'Allow', tone: 'ok' }] }, ...STAYS }, 900, [], ['move-now']],
    ])('%s: the button of the first reason in the row, a second where it fits, the others first in the menu', (_what, over, width, row, menu) => {
        const seen = at(session(over), width);
        expect(seen.row).toEqual(row);
        expect(seen.menu.slice(0, menu.length)).toEqual(menu);
        // Each once: in the row or in the menu, and the agent's own window by one name.
        expect(seen.menu.filter((id) => id === 'restart')).toHaveLength(row.includes('restart') ? 0 : 1);
        expect(seen.menu.filter((id) => id === 'take-over' || id === 'open-tui')).toHaveLength(1);
    });
    it('a narrow row has one button, however much room it has; the other is first in the menu', () => {
        for (const width of [382, 392, 500, 651]) {
            const seen = at(session(FAILED), width);
            expect([seen.row, seen.menu[0]]).toEqual([['restart'], 'open-tui']);
        }
    });
    it('CONTROL: one reason keeps its two buttons where they fit in a wide row', () => {
        expect(at(session(FAILED), 712).row).toEqual(['restart', 'open-tui-header']);
    });
    it('what is pressed in the menu is done; a start with a new chat asks first there too', async () => {
        const did: string[] = [];
        pageWithMenu(element({ session: session({ ...FAILED, ...LIMIT }), width: 392, onTakeOver: () => { did.push('tui'); } }), 'open-tui');
        expect(did).toEqual(['tui']);
        const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
        act(() => root.render(element({ session: session({ ...LIMIT, ...STAYS }), width: 392, onMoveNow: () => { did.push('moved'); } })));
        act(() => { host.querySelector<HTMLElement>('[data-action="agent-more"]')!.click(); });
        act(() => { document.querySelector('[data-menu-item="move-now"]')!.closest<HTMLElement>('[role="menuitem"], button')!.click(); });
        expect([did.length, host.querySelector('[data-agent-row] [data-move-fresh-confirm]') !== null]).toEqual([1, true]);
        await act(async () => { host.querySelector<HTMLElement>('[data-action="move-fresh-confirm"]')!.click(); });
        expect(did).toEqual(['tui', 'moved']);
        act(() => root.unmount());
        host.remove();
    });
    it('a question whose reason is gone does not come back by itself when the agent is held again', () => {
        const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
        const draw = (over: Parameters<typeof session>[0]) => act(() => root.render(element({ session: session(over), width: 712, onMoveNow: () => undefined })));
        const asked = () => host.querySelector('[data-move-fresh-confirm]') !== null;
        draw(STAYS); act(() => { host.querySelector<HTMLElement>('[data-agent-row] [data-action="move-now"]')!.click(); });
        expect(asked()).toBe(true);
        draw(STAYS); expect(asked()).toBe(true);
        draw({}); expect(asked()).toBe(false);
        draw(STAYS); expect(asked()).toBe(false);
        act(() => root.unmount());
        host.remove();
    });
    it('a stalled agent has Restart in the row, which its notice names, and not a second time in the menu', () => {
        for (const over of [STALLED, { ...STALLED, ...STAYS }]) {
            const { row, menu } = at(session(over), 392);
            expect(row).toEqual(['restart']);
            expect(menu).not.toContain('restart');
        }
        expect(at(session({ ...STALLED, ...STAYS }), 392).menu[0]).toBe('move-now');
    });
    it('a clock that runs is not read out at every second: it stands outside what is announced', () => {
        const asks = { question: 'May it run the import?', options: [{ id: 'allow', label: 'Allow', tone: 'ok' }] };
        const box = page({ session: session({ turnState: 'working', pendingApproval: asks, parkedAt: 21_000 }) }), live = box.querySelector('[data-row-says] [role="status"]');
        expect(live?.textContent).toContain('Waits for your answer');
        expect(live!.textContent).not.toMatch(/\d:\d\d/);
        expect(box.querySelector('[data-row-says]')!.textContent).toContain('0:41');
        expect(box.querySelectorAll('[data-agent-row] [role="status"]')).toHaveLength(1);
        expect(box.querySelector('[data-row-says]')!.getAttribute('role')).toBeNull();
    });
});

describe('when the last turn ended', () => {
    const rows = (...events: Array<[object, number | null]>) => events.map(([event, at], i) => ({ id: `r${i}`, event, at })) as unknown as TimedEvent[];
    const TURN = { kind: 'turn', n: 3, by: null }, NOTICE = { kind: 'notice', level: 'info', message: 'The account is at 80 %.' };
    it('is the time of its own end, whatever came after', () => {
        expect(turnEndedAt(rows([TURN, 1], [{ kind: 'finished', n: 3 }, 60], [NOTICE, 900]))).toBe(60);
        expect(turnEndedAt(rows([TURN, 1], [{ kind: 'stopped' }, 70], [NOTICE, 900]))).toBe(70);
    });
    it('is not known where the last turn has no end of its own, or the end no time', () => {
        expect(turnEndedAt(rows([{ kind: 'finished', n: 2 }, 60], [TURN, 100], [NOTICE, 900]))).toBeNull();
        expect(turnEndedAt(rows([TURN, 1], [{ kind: 'finished', n: 3 }, null], [NOTICE, 900]))).toBeNull();
        expect(turnEndedAt([])).toBeNull();
    });
    it('the page says that one', () => {
        const noon = new Date(2027, 0, 1, 12, 0).getTime(), ledger = rows([TURN, noon - 60_000], [{ kind: 'finished', n: 3 }, noon], [NOTICE, noon + 3_600_000]);
        expect(page({ rows: ledger, now: () => noon + 3_700_000 }).querySelector('[data-agent-row] [data-pill]')!.textContent).toBe('Turn 3 ended 12:00 PM');
    });
});

describe('the turn, in few words', () => {
    const NOW = new Date(2027, 0, 1, 15, 0).getTime();
    const says = (s: LiveSession | null, turns: number, endedAt: number | null) => turnWords({ session: s, pill: statePill(s, () => 62_000, { turns }), turns, endedAt, now: NOW });
    it('its number while it runs; when the last one ended after; the state where there was none', () => {
        expect(says(session({ turnState: 'working' }), 3, null)).toBe('Turn 3');
        expect(says(session(), 3, NOW - 3_600_000)).toBe('Turn 3 ended 2:00 PM');
        // From another day the day; not known, no time.
        expect(says(session(), 3, NOW - 86_400_000)).toBe('Turn 3 ended Dec 31');
        expect(says(session(), 3, null)).toBe('Turn 3 ended');
        expect(says(session(), 0, null)).toBe(statePill(session(), () => 62_000, { turns: 0 }).word);
        expect(says(session({ background: 1 }), 3, 60_000)).not.toContain('ended');
    });
});

describe('the bar', () => {
    it('two controls at most, whatever the agent does; Stop is in it only where no chat beside the page has it', () => {
        const working = session({ turnState: 'working', cancelTurn: true });
        expect(actions(page({ session: working }), '[data-bar-actions]')).toEqual(['stop-turn', 'agent-more']);
        expect(actions(page({ session: working, chatInView: true, chatShown: true }), '[data-bar-actions]')).toEqual(['agent-more']);
        // The chat of this agent folded away to a strip has no Stop in sight.
        expect(actions(page({ session: working, chatInView: true, chatShown: false }), '[data-bar-actions]')).toEqual(['stop-turn', 'agent-more']);
    });

    it('Stop and Start have one place, of one width, kept while it holds neither', () => {
        const stands = (props: Parameters<typeof page>[0]) => { const end = page(props).querySelector('[data-bar-actions]')!; return [...end.querySelectorAll('[data-action], [data-turn-place]')].map((el) => [el.getAttribute('data-action') ?? 'free', ['size-6', 'shrink-0'].every((c) => el.className.split(' ').includes(c))]); };
        const more = ['agent-more', true];
        expect(stands({ session: null })).toEqual([['start', true], more]);
        expect(stands({ session: session({ running: false }) })).toEqual([['start', true], more]);
        expect(stands({ session: session({ turnState: 'working', cancelTurn: true }) })).toEqual([['stop-turn', true], more]);
        expect(stands({ session: session() })).toEqual([['free', true], more]);
        expect(stands({ session: session({ turnState: 'working', cancelTurn: true }), chatInView: true })).toEqual([['free', true], more]);
        // The chat has no Start of its own: it stays in the bar.
        expect(stands({ session: null, chatInView: true })).toEqual([['start', true], more]);
        // Log in brings it back; a Start beside it would be refused.
        expect(stands({ session: session({ running: false, signedOut: true }) })).toEqual([['free', true], more]);
        const start = page({ session: null }).querySelector('[data-bar-actions] [data-action="start"]')!;
        expect([start.getAttribute('aria-label'), start.getAttribute('title')]).toEqual(['Start sable', expect.stringMatching(/^Start sable/)]);
    });

    it('while a start is under way there is no Start to press again', () => {
        const place = (comes: boolean) => barPlace({ actions: headerActions(null, 'declared'), comes, chatShown: false });
        expect([place(false), place(true)]).toEqual(['start', null]);
    });

    it('one menu has everything, each with an icon; Chat only where it is not open', () => {
        const { items, menu, head } = pageWithMenu(element({ onStop: () => {} }));
        expect(items).toEqual(expect.arrayContaining(['chat', 'restart', 'take-over', 'share-workspace', 'stop-agent', 'restart-fresh', 'diagnose', 'delete-unmount', 'delete-delete']));
        const box = document.createElement('div');
        box.innerHTML = menu;
        expect([...box.querySelectorAll('[data-menu-item]')].filter((el) => el.querySelector('svg') === null)).toEqual([]);
        expect(head!.querySelector('[data-menu-account]')!.textContent).toBe('On Account 1');
        expect(pageWithMenu(element({ chatInView: true })).items).not.toContain('chat');
    });

    it('Chat in it opens the chat of this agent, by its address', () => {
        const went: string[] = [];
        pageWithMenu(element({ onNavigate: (to) => { went.push(to); } }), 'chat');
        expect(went).toHaveLength(1);
        expect(went[0]).toMatch(/[?&]chat=/);
    });

    it.each<[AgentSyncState, boolean]>([['not-allowed', true], ['gone', true], ['other-account', true], ['synced', false], ['waiting', false], ['clash', false]])('its settings and Tynn, %s: said at the menu itself: %s', (state, told) => {
        const more = page({ tynnSync: { state } }).querySelector('[data-action="agent-more"]')!;
        expect(more.querySelector('[data-tynn-warns]') !== null).toBe(told);
        expect(/Tynn/.test(more.getAttribute('title')!)).toBe(told);
        expect(more.getAttribute('aria-label')!.includes(more.getAttribute('title')!.replace('Everything for this agent', ''))).toBe(true);
        const { head } = pageWithMenu(element({ tynnSync: { state } })), first = head!.firstElementChild!, line = head!.querySelectorAll('[data-tynn-sync-line]');
        expect(line).toHaveLength(1);
        expect(first === line[0]).toBe(told);
        if (!told) return;
        // What to do, not only what is wrong: in the tooltip, for a screen reader, and first in the menu.
        const { short, long, todo } = syncWords(state);
        expect(more.getAttribute('title')).toBe(`Everything for this agent. ${short}: ${todo}`);
        expect(todo).toMatch(/^Sign in to Tynn with /);
        expect(first.textContent).toBe(long);
        expect(long).toContain(todo);
    });
});
