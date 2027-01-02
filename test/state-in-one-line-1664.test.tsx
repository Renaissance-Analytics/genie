// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { chatContext, type ChatContext } from '../src/core/chat-view.js';
import type { LiveSession } from '../src/core/roster.js';
import { AgentTabsProvider } from '../src/renderer/agent-tabs-context.js';
import { AgentView } from '../src/renderer/components/AgentView.js';
import { ChatFlyout, type ChatThread } from '../src/renderer/components/ChatFlyout.js';

/**
 * A STATE IS SAID IN ONE LINE, ITS REASON IN THE CARD (Tynn #1664). An agent that ended with a long reason had it four times on the screen,
 * ten lines of it in the chat's header, and the account beside it ran out of the window. What is drawn is measured in the real app
 * (scripts/calm-bar-cdp.mjs, `breaks`).
 */
const REASON = `${'The program loaded a part that this agent may not use, from /srv/shared/tools/'.padEnd(299, 'a-long-name-')}.`;
const ACCOUNT = 'Riverside Print Works, shared storefront';
const agent = { id: 'a1', name: 'sable', provider: 'claude', fidelity: 'declared' as const, cwd: '/w/orbit' };
const session = (over: object): LiveSession => ({
    running: false, turnState: 'idle', startedAt: 1_000, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, lastDelivery: null, collaborators: null, commsAgeSeconds: null, plan: null,
    account: { id: 'account_1', label: ACCOUNT }, ...over,
}) as unknown as LiveSession;
const drawn = (html: string): Element => { const box = document.createElement('div'); box.innerHTML = html; return box; };
const chat = (s: LiveSession, over: object = {}): Element => {
    const context: ChatContext = chatContext({ agent, session: s, rows: [] });
    return drawn(renderToStaticMarkup(<ChatFlyout thread={{ agentId: 'a1', name: 'sable', fidelity: 'declared', unread: null, messages: [], context, account: { id: 'account_1', label: ACCOUNT, ...over } } as unknown as ChatThread} onSend={() => {}} onClose={() => {}} />));
};
const page = (s: LiveSession): Element => drawn(renderToStaticMarkup(
    <AgentTabsProvider agents={[{ id: 'a1', name: 'sable', state: 'idle' }]}><AgentView agent={agent} session={s} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={3} cost={null} onNavigate={() => {}} onSelect={() => {}} now={() => 62_000}
        onStart={() => {}} onTakeOver={() => {}} onAccountRetry={() => {}} onResumeLimit={() => {}}
        strip={{ designed: { tabs: [] }, canDesign: true, hasSettings: true, onView: () => {}, onAdd: () => {}, onOpenAgent: () => {}, onShare: () => {}, onPlanToggle: () => {} }} /></AgentTabsProvider>));
/** How often it is on the screen: a tooltip and what is only read out are not counted. */
const times = (box: Element): number => {
    const seen = box.cloneNode(true) as Element;
    for (const el of seen.querySelectorAll('.sr-only')) el.remove();
    return seen.textContent!.split(REASON).length - 1;
};

/** The day is pinned: a time of today is said as a time, of another day as the day. */
const NOON = new Date(2026, 11, 31, 12, 0).getTime();
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOON); });
afterAll(() => { vi.useRealTimers(); });
const STATES: [string, LiveSession, string, RegExp][] = [
    ['broken', session({ turnState: 'failed', failure: { reason: REASON, fixes: ['Restart'], at: 50_000 } }), 'Broken', /^Broken [0-9]+:[0-9]+/],
    ['its account is paused', session({ accountPaused: { reason: 'billing', words: REASON } }), 'Account paused', /^Account paused$/],
    ['a limit that needs the person', session({ running: true, limit: { state: 'needs-person', message: REASON } }), 'Paused · needs you', /^Paused · needs you$/],
];

describe('an agent held for a reason of 300 letters', () => {
    it('CONTROL: the reason and the account are as long as they say', () => { expect([REASON.length, ACCOUNT.length]).toEqual([300, 40]); });

    it.each(STATES)('%s: the chat’s header has the state alone, on one line with the account, and its card the whole reason, once', (_what, s, state) => {
        const box = chat(s), doing = box.querySelector('[data-chat-context] [data-chat-doing]')!, account = box.querySelector('[data-chat-context] [data-chat-account]')!;
        expect(doing?.textContent).toBe(state);
        for (const el of [doing, account]) expect([...el.classList]).toContain('truncate');
        expect(doing.parentElement!.classList.contains('whitespace-nowrap')).toBe(true);
        expect(account.getAttribute('title')).toContain(ACCOUNT);
        expect(box.querySelector('[data-chat-error]')?.textContent).toContain(REASON);
        expect(times(box)).toBe(1);
    });
    it.each(STATES)('%s: the row over the work has the state alone, and the page’s card the whole reason, once', (_what, s, _state, row) => {
        const box = page(s), words = box.querySelector('[data-row-says] [data-pill]')!;
        expect(words.firstElementChild!.textContent).toMatch(row);
        expect(words.getAttribute('title')).toContain(REASON);
        expect(box.querySelector('[data-stream-error]')?.textContent).toContain(REASON);
        // Once in each column: the plan's says what is left of a program that ended.
        const rail = box.querySelector('[data-rail="process-ended"]');
        expect(rail === null ? 0 : times(rail)).toBeLessThanOrEqual(1);
        rail?.remove();
        expect(times(box)).toBe(1);
    });
    it('one that did not move to another account: one line in the chat’s header, the whole of why in its tooltip', () => {
        const box = chat(session({ running: true }), { stays: REASON }), account = box.querySelector('[data-chat-context] [data-chat-account]')!;
        expect([...account.classList]).toContain('truncate');
        expect(account.parentElement!.classList.contains('whitespace-nowrap')).toBe(true);
        expect(account.getAttribute('title')).toBe(`It stays on ${ACCOUNT}: ${REASON}`);
    });
    it.each([
        ['held until a time', session({ running: true, limit: { state: 'paused', resumeAtMs: NOON + 60_000 } }), /^Paused until 12:01\sPM$/, 'Paused · rate limit · resumes '],
        ['held for days', session({ running: true, limit: { state: 'paused', resumeAtMs: NOON + 5 * 86_400_000 } }), /^Paused until Tue,\sJan\s5,\s12:00\sPM$/, 'Paused · rate limit · resumes '],
        ['waiting for a yes', session({ running: true, pendingApproval: { id: 'p', question: 'Run it?', options: [] } as never }), /^Parked · waiting on you$/, 'Parked · waiting on you'],
        ['tried again at a time', session({ running: true, limit: { state: 'retrying', nextTryAtMs: NOON + 60_000 } as never }), /^Next try 12:01\sPM$/, 'Paused · rate limit · next try '],
        ['signed out', session({ signedOut: true }), /^Signed out$/, 'Signed out · log in to continue'],
    ] as [string, LiveSession, RegExp, string][])('%s: a few words that fit beside the account, the rest in the tooltip, and no card', (_what, s, few, all) => {
        const box = chat(s), doing = box.querySelector('[data-chat-context] [data-chat-doing]')!;
        expect(doing.textContent).toMatch(few);
        expect(doing.getAttribute('title')).toContain(all);
        expect(box.querySelector('[data-chat-error]')).toBeNull();
        // The account's name gives way first: what the agent is doing stands whole.
        expect([...doing.classList]).toContain('shrink-0');
    });
    it('ended as stalled: whole beside the account', () => {
        const doing = chat(session({ stalled: { reason: 'dead', silentMs: 34 * 60_000, call: null } as never })).querySelector('[data-chat-context] [data-chat-doing]')!;
        expect(doing.textContent).toBe('Stalled · no events for 34 min');
        expect([...doing.classList]).toContain('shrink-0');
    });
    it('held for days: the row over the work says until which day and time and how long that is, and its tooltip the whole', () => {
        const row = page(session({ running: true, limit: { state: 'paused', resumeAtMs: NOON + 5 * 86_400_000 } })).querySelector('[data-row-says]')!, words = row.querySelector('[data-pill]')!;
        expect([...words.children].map((el) => el.textContent!.replace(/\s/g, ' '))).toEqual(['Paused until Tue, Jan 5, 12:00 PM', 'Rate limit']);
        // Just wide enough for words: the clock gives way, so that the day and the time stand whole beside the button.
        const clock = (until: number) => page(session({ running: true, limit: { state: 'paused', resumeAtMs: until } })).querySelector('[data-row-clock]')!.className;
        expect([clock(NOON + 5 * 86_400_000), clock(NOON + 60_000)].map((c) => c.includes('@min-[640px]:@max-[700px]:hidden'))).toEqual([true, false]);
        expect(words.getAttribute('title')).toMatch(/^Paused · rate limit · resumes Tue,\sJan\s5,\s12:00\sPM[.] Resumes Tuesday, January 5, 2027/);
    });
    it('a refused key: the state in the header, and whose key it is in the card', () => {
        const box = chat(session({ keyRefused: { label: ACCOUNT } as never }));
        expect(box.querySelector('[data-chat-context] [data-chat-doing]')!.textContent).toBe('API key refused');
        expect(box.querySelector('[data-chat-error]')?.textContent).toContain(ACCOUNT);
    });
    it('CONTROL: a plan’s step can be long, and gives way before the account does', () => {
        const box = chat(session({ running: true, turnState: 'working', plan: { step: 1, of: 3, doing: REASON } as never })), doing = box.querySelector('[data-chat-context] [data-chat-doing]')!;
        expect(doing.textContent).toContain('Plan 1/3');
        expect([...doing.classList]).not.toContain('shrink-0');
    });
});
