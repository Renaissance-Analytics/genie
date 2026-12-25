// @vitest-environment happy-dom
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { playAlertSound } from '../src/renderer/alert-sound.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { EMPTY_SNAPSHOT, NO_FILES, type GenieSnapshot } from '../src/renderer/bridge.js';
import type { ChatThread } from '../src/renderer/components/ChatFlyout.js';
import { Shell, type ShellProps } from '../src/renderer/Shell.js';
import { useAlerts, useAlertToasts } from '../src/renderer/use-alerts.js';

/**
 * ONE REQUEST, ONE NOTICE (Tynn #1316). An approval has its card, or stands in the open chat: the small "Waits for approval" is
 * not said over it. The real alerts and the real Shell; names are fixtures.
 */
vi.mock('../src/renderer/alert-sound.js', () => ({ playAlertSound: vi.fn() }));
let host: HTMLDivElement; let root: Root; let drawn: string[][];
const width = (px: number): void => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: px }); window.dispatchEvent(new Event('resize')); };
beforeEach(() => { vi.mocked(playAlertSound).mockClear(); vi.spyOn(document, 'hasFocus').mockReturnValue(true); window.localStorage.clear(); drawn = []; width(1400); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); width(1024); });

const agent = (id: string, name: string) => ({
    id, name, provider: 'claude', workspaceId: 'w1', fidelity: 'declared', state: 'working', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null,
    delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null,
});
const options = [{ id: 'yes', label: 'Allow', tone: 'ok' }, { id: 'no', label: 'Deny', tone: 'bad' }];
const asks = (id: string, name: string, title: string) => ({ id: `approval:${id}`, source: 'agent-question', agentId: id, agentName: name, workspaceId: 'w1', title, blocking: true, priority: 'high', at: 1, answer: { kind: 'inline', options }, forwardedFrom: null }) as unknown as DeckItem;
const ATLAS = asks('a1', 'atlas', 'rm -r build'), BIRCH = asks('a2', 'birch', 'npm publish');
const thread = { agentId: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', unread: null, workspaceId: 'w1', context: null, messages: [] } as unknown as ChatThread;
const session = { running: true, turnState: 'working', startedAt: 1, pendingApproval: { question: 'rm -r build', tool: 'Bash', options }, failure: null, contextUsed: null, contextSize: null, lastDelivery: null, collaborators: null, commsAgeSeconds: null } as unknown as ShellProps['chatSession'];
const base: GenieSnapshot = { ...EMPTY_SNAPSHOT, agents: [agent('a1', 'atlas'), agent('a2', 'birch')] as never, workspaces: [{ id: 'w1', path: '/w/shop.example', name: 'shop.example', agentsKnown: true }] as never, deckItems: [], workstation: { name: 'station', healthy: true } };
const nothing = (): void => {};

function Window({ items, dnd, chat }: { items: DeckItem[]; dnd: boolean; chat: ChatThread | null }) {
    const snapshot = { ...base, deckItems: items };
    const { alertToasts, dismissAlert, showAlert } = useAlertToasts(snapshot.deckItems, snapshot.agents);
    useAlerts(snapshot, { notification_sounds: true, do_not_disturb: dnd }, showAlert, undefined);
    // What stands on the page after every draw, not only the last one.
    useLayoutEffect(() => { const now = small(); if (now.length > 0) drawn.push(now); });
    return (
        <Shell route="genie://settings" snapshot={snapshot} servable={['dashboard', 'agent', 'workspace', 'settings']} agentDetail={null} agentResolved={false} selectedRowId={null}
            chatThread={chat} chatSession={chat ? session : null} pinned={null} files={NO_FILES} alertToasts={alertToasts} onDismissAlert={dismissAlert}
            features={{ ...EMPTY_FEATURES, settings: { ...EMPTY_FEATURES.settings, values: { do_not_disturb: dnd } } }}
            onNavigate={nothing} onOpenAgent={nothing} onChatAgent={nothing} onAddAgent={nothing} onAddWorkspace={nothing} onOpenPalette={nothing} onSelectRow={nothing} onSend={nothing}
            onToggleFilesPin={nothing} onCloseChat={nothing} answeringApproval={null} onAnswerApproval={nothing} onAnswerDeckItem={nothing} />
    );
}
let now = { items: [] as DeckItem[], dnd: false, chat: thread as ChatThread | null };
const draw = (over: Partial<typeof now> = {}): void => { now = { ...now, ...over }; act(() => root.render(<Window {...now} />)); };
beforeEach(() => { now = { items: [], dnd: false, chat: thread }; });
const small = (): string[] => [...document.querySelectorAll('[data-alert-toast]')].map((el) => (el.textContent ?? '').replace('×', ''));
const cards = (): (string | null)[] => [...document.querySelectorAll('[data-approval-toast]')].map((el) => el.getAttribute('data-approval-toast'));
const openChat = (): void => { act(() => width(720)); act(() => host.querySelector<HTMLElement>('[data-chat-strip]')!.click()); };

describe('an approval that arrives', () => {
    it('has its card and no small notice, not for a moment either; it is heard once', () => {
        draw();
        draw({ items: [ATLAS] });
        expect(cards()).toEqual(['approval:a1']);
        expect(drawn).toEqual([]);
        expect(vi.mocked(playAlertSound)).toHaveBeenCalledTimes(1);
    });

    it('behind "+1 more" it is said there, not by a small notice', () => {
        draw({ items: [ATLAS] });
        draw({ items: [ATLAS, BIRCH] });
        expect(cards()).toHaveLength(1);
        expect(drawn).toEqual([]);
    });

    it('in the open chat it is said there alone', () => {
        draw();
        openChat();
        draw({ items: [ATLAS] });
        expect(cards()).toEqual([]);
        expect(drawn).toEqual([]);
    });

    it('another agent’s, while the first one’s chat is open, still gives its own notice, once', () => {
        draw({ items: [ATLAS] });
        openChat();
        draw({ items: [ATLAS, BIRCH] });
        expect(cards()).toEqual(['approval:a2']);
        expect(drawn).toEqual([]);
    });
});

describe('under Do Not Disturb no card is drawn', () => {
    it('so the small notice is the one that is said', () => {
        draw({ dnd: true, chat: null });
        draw({ items: [BIRCH] });
        expect(cards()).toEqual([]);
        expect(small()).toHaveLength(1);
        expect(small()[0]).toContain('npm publish');
    });

    it('and not when the open chat has it; another agent’s is', () => {
        draw({ dnd: true });
        draw({ items: [ATLAS] });
        expect(small()).toEqual([]);
        draw({ items: [ATLAS, BIRCH] });
        expect(small()).toHaveLength(1);
        expect(small()[0]).toContain('npm publish');
    });
});
