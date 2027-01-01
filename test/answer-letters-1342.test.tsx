// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Approval } from '../src/core/approval.js';
import type { DeckItem } from '../src/core/deck.js';
import { ApprovalHold, ApprovalHoldContext } from '../src/renderer/approval-hold.js';
import { EMPTY_SNAPSHOT, NO_FILES, type GenieSnapshot } from '../src/renderer/bridge.js';
import { ApprovalCard } from '../src/renderer/components/ApprovalCard.js';
import type { ChatThread } from '../src/renderer/components/ChatFlyout.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { Shell, type ShellProps } from '../src/renderer/Shell.js';

/**
 * "ANSWER WITH A / D" IS SAID WHILE THE CARD THEY ANSWER IS ON THE SCREEN (Tynn #1342). One approval has its notice and the rest
 * stand behind "+N more": with the chat on the agent of one of those, the letters answer nothing, so the chat does not offer
 * them; it says where the request is, and one click shows it. Names are fixtures.
 */
let root: Root, host: HTMLDivElement, hold: ApprovalHold;
beforeEach(() => {
    vi.useFakeTimers(); (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear(); Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1_400 });
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); hold = new ApprovalHold();
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); });
const show = (what: ReactNode): void => act(() => root.render(<ApprovalHoldContext.Provider value={hold}>{what}</ApprovalHoldContext.Provider>));
const later = (ms: number): void => { act(() => { vi.advanceTimersByTime(ms); }); };

const agent = (id: string, name: string) => ({ id, name, provider: 'claude', workspaceId: 'w1', fidelity: 'declared', state: 'working', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null });
const options: Approval['options'] = [{ id: 'yes', label: 'Allow', tone: 'ok' }, { id: 'no', label: 'Deny', tone: 'bad' }];
const asks = (id: string, name: string, title: string, at: number): DeckItem => ({ id: `approval:${id}`, source: 'agent-question', agentId: id, agentName: name, workspaceId: 'w1', title, request: `req_${id}`, blocking: true, priority: 'high', at, answer: { kind: 'inline', options }, forwardedFrom: null });
const FIRST = asks('a1', 'atlas', 'npm test', 1), SECOND = asks('a2', 'birch', 'npm publish', 2);
const base: GenieSnapshot = { ...EMPTY_SNAPSHOT, agents: [agent('a1', 'atlas'), agent('a2', 'birch')] as never, workspaces: [{ id: 'w1', path: '/w/shop.example', name: 'shop.example', agentsKnown: true }] as never };
const nothing = (): void => {};
const chatOn = (item: DeckItem, items: readonly DeckItem[] = [FIRST, SECOND], features = EMPTY_FEATURES): void => {
    const thread = { agentId: item.agentId, name: item.agentName, provider: 'claude', fidelity: 'declared', unread: null, workspaceId: 'w1', context: null, messages: [] } as unknown as ChatThread;
    const session = { running: true, turnState: 'working', startedAt: 1, pendingApproval: { question: item.title, request: item.request, options }, failure: null, contextUsed: null, contextSize: null, lastDelivery: null, collaborators: null } as unknown as ShellProps['chatSession'];
    show(<Shell route="genie://settings" snapshot={{ ...base, deckItems: items }} servable={['dashboard', 'agent', 'workspace', 'settings']} agentDetail={null} agentResolved={false} selectedRowId={null}
        chatThread={thread} chatSession={session} pinned={null} files={NO_FILES} features={features}
        onNavigate={nothing} onOpenAgent={nothing} onChatAgent={nothing} onAddAgent={nothing} onAddWorkspace={nothing} onOpenPalette={nothing} onSelectRow={nothing} onSend={nothing} onToggleFilesPin={nothing} onCloseChat={nothing} onAnswerApproval={nothing} onAnswerDeckItem={nothing} answeringApproval={null} />);
};
const chat = (): HTMLElement => host.querySelector<HTMLElement>('[data-chat="pinned"]')!;
const offered = (): boolean => chat().innerHTML.includes('or answer with A / D');
const drawn = (): (string | null)[] => [...host.querySelectorAll('[data-approval-toast]')].map((el) => el.getAttribute('data-approval-toast'));
const behind = (): HTMLButtonElement | null => chat().querySelector<HTMLButtonElement>('[data-approval-marker] [data-action="approval-show"]');

describe('two agents wait, and one has the notice', () => {
    it('CONTROL: in its own chat A and D are offered, and nothing says it is behind the other', () => {
        chatOn(FIRST);
        expect(drawn()).toEqual(['approval:a1']);
        expect([offered(), behind()]).toEqual([true, null]);
    });
    it('in the other one’s chat they are not: it says the request is behind "+1 more", and a click shows it', () => {
        chatOn(SECOND);
        expect(drawn()).toEqual(['approval:a1']);
        expect(offered()).toBe(false);
        expect(chat().querySelector('[data-approval-marker]')?.textContent).toContain('+1 more');
        act(() => { behind()!.click(); });
        expect(drawn()).toContain('approval:a2');
        expect([offered(), behind()]).toEqual([true, null]);
    });
    // Seen in a picture (Tynn #874): high cards, and the one that was asked for came up over the top of the column, out of sight.
    it('and it is brought in view, once; the whole list opened by hand moves nothing', () => {
        const seen: (string | null)[] = [], real = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
        Element.prototype.scrollIntoView = function (this: Element) { const card = this.closest('[data-toast-id]'); if (card) seen.push(card.getAttribute('data-toast-id')); };
        try {
            chatOn(SECOND);
            act(() => { host.querySelector<HTMLElement>('[data-toast-more]')!.click(); });
            expect(seen).toEqual([]);
            act(() => { host.querySelector<HTMLElement>('[data-toast-fewer]')!.click(); });
            act(() => { behind()!.click(); });
            expect(seen).toEqual(['approval:a2']);
            act(() => { host.querySelector<HTMLElement>('[data-toast-fewer]')!.click(); });
            act(() => { host.querySelector<HTMLElement>('[data-toast-more]')!.click(); });
            chatOn(SECOND);
            expect(seen).toEqual(['approval:a2']);
        } finally { if (real) Object.defineProperty(Element.prototype, 'scrollIntoView', real); else delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView; }
    });
    // The one that is open stays where it is when the list is folded (Tynn #1744); before, "Show fewer" put the first one in its place.
    it('the list folded away leaves it open, and the letters with it; with the other one opened they are not offered any more', () => {
        chatOn(SECOND);
        act(() => { behind()!.click(); });
        act(() => { host.querySelector<HTMLElement>('[data-toast-fewer]')!.click(); });
        expect(drawn()).toEqual(['approval:a2']);
        expect([offered(), behind()]).toEqual([true, null]);
        act(() => { host.querySelector<HTMLElement>('[data-toast-more]')!.click(); });
        act(() => { host.querySelector<HTMLElement>('[data-toast-line="approval:a1"]')!.click(); });
        expect(offered()).toBe(false);
        act(() => { host.querySelector<HTMLElement>('[data-toast-fewer]')!.click(); });
        expect(drawn()).toEqual(['approval:a1']);
        expect(offered()).toBe(false);
        expect(behind()).not.toBeNull();
    });
});

it('a chat folded away does not have its request on the screen: the keys answer it once the chat is opened', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 720 });
    chatOn(FIRST, [FIRST], { ...EMPTY_FEATURES, settings: { ...EMPTY_FEATURES.settings, values: { do_not_disturb: true } } } as unknown as typeof EMPTY_FEATURES);
    const one: Approval = { question: FIRST.title, request: 'req_a1', options };
    later(1_500);
    expect(drawn()).toEqual([]);
    expect(host.querySelector('[data-chat="pinned"] [data-approval]')).not.toBeNull();
    expect(hold.answers(one)).toBe(false);
    act(() => { host.querySelector<HTMLElement>('[data-chat-strip]')!.click(); });
    later(1_500);
    expect(hold.answers(one)).toBe(true);
});

describe('what the keys may answer', () => {
    const one: Approval = { question: 'npm test', request: 'req_a1', options };
    const card = (at: number): ReactNode => <ApprovalCard key={at} approval={one} answering={null} onAnswer={nothing} />;
    it('a request while a card of it is drawn and its half second is over, in whichever place', () => {
        show(null);
        expect(hold.answers(one)).toBe(false);
        show([card(1), card(2)]);
        expect(hold.answers(one)).toBe(false);
        later(1_500);
        expect(hold.answers(one)).toBe(true);
        show([card(2)]);
        expect(hold.answers(one)).toBe(true);
        show(null);
        expect(hold.answers(one)).toBe(false);
        show([card(3)]);
        expect(hold.answers(one)).toBe(true);
    });
    it('CONTROL: one from a host that gives requests no id is answered as before', () => {
        expect(hold.answers({ question: 'npm test' })).toBe(true);
    });
});
