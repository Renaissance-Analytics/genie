// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CHAT_DOCK_DEFAULT, CHAT_DOCK_KEEP, CHAT_DOCK_MIN, CHAT_DOCK_WIDTH_KEY, chatDockDrawnWidth } from '../src/core/chat-width.js';
import { EMPTY_SNAPSHOT, NO_FILES, type GenieSnapshot } from '../src/renderer/bridge.js';
import { ChatFlyout, type ChatThread } from '../src/renderer/components/ChatFlyout.js';
import { Shell } from '../src/renderer/Shell.js';

/**
 * THE DOCK NEVER SQUEEZES THE VIEW (Tynn #787). The chat dock was drawn at its saved (or default 520 px) width whatever
 * the window: only a drag or an arrow key clamped it. In a 1024 px window that left the view beside it 504 px, under its
 * 560 px minimum (CHAT_DOCK_KEEP), and the Dashboard dropped its Workspace column (Tynn #786).
 *
 * The rule: the DRAWN width is derived, min(saved or default, window - 560), never under the dock's own minimum, on first
 * paint, on every resize and on restore. When the window is too narrow for both, the dock gives way first (down to its
 * minimum); only then does the view go under 560. The saved width is the person's preference and is never overwritten by
 * a clamp: the dock goes back to it when the window grows.
 */

describe('chatDockDrawnWidth: the width the dock is drawn at', () => {
    it('is the saved width when the window has room for it and the view', () => {
        expect(chatDockDrawnWidth(520, 1440)).toBe(520);
        expect(chatDockDrawnWidth(640, 1440)).toBe(640);
    });

    it('gives the view its 560 px when the window is narrow: 1024 draws 464, not 520', () => {
        expect(chatDockDrawnWidth(CHAT_DOCK_DEFAULT, 1024)).toBe(1024 - CHAT_DOCK_KEEP);
        expect(1024 - chatDockDrawnWidth(CHAT_DOCK_DEFAULT, 1024)).toBeGreaterThanOrEqual(CHAT_DOCK_KEEP);
        expect(chatDockDrawnWidth(1000, 1440)).toBe(1440 - CHAT_DOCK_KEEP);
    });

    it('too narrow for both: the dock gives way to its minimum first, and only then the view', () => {
        expect(chatDockDrawnWidth(520, 940)).toBe(CHAT_DOCK_MIN); // exactly both minimums
        expect(chatDockDrawnWidth(520, 900)).toBe(CHAT_DOCK_MIN); // the view gets 520: the dock is already at its minimum
        expect(chatDockDrawnWidth(520, 600)).toBe(CHAT_DOCK_MIN);
    });

    it('a saved width under the minimum is drawn at the minimum; an unmeasured window (a server render) draws the saved width', () => {
        expect(chatDockDrawnWidth(200, 1440)).toBe(CHAT_DOCK_MIN);
        expect(chatDockDrawnWidth(640, null)).toBe(640);
    });
});

let host: HTMLDivElement;
let root: Root;
function setWindowWidth(width: number): void {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    window.dispatchEvent(new Event('resize'));
}
beforeEach(() => {
    window.localStorage.clear();
    setWindowWidth(1024);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
    window.localStorage.clear();
});

const thread = { agentId: 'a1', name: 'atlas', provider: 'claude', workspaceId: 'tynn', context: null, messages: [] } as unknown as ChatThread;
const snapshot: GenieSnapshot = {
    ...EMPTY_SNAPSHOT,
    agents: [],
    workspaces: [{ id: 'tynn', path: '/w/tynn', agentsKnown: true }],
    deckItems: [],
    signals: { flowsRunning: 0, uncollectedMail: 0, githubBlocked: false, osAgentWorking: false },
    workstation: { name: 'station', healthy: true },
};
function renderShell(): void {
    act(() => root.render(
        <Shell
            route="genie://dashboard"
            snapshot={snapshot}
            servable={['dashboard', 'agent', 'workspace']}
            agentDetail={null}
            agentResolved={false}
            selectedRowId={null}
            chatThread={null}
            pinned={null}
            files={NO_FILES}
            onNavigate={() => {}}
            onOpenAgent={() => {}}
            onAddAgent={() => {}}
            onAddWorkspace={() => {}}
            onOpenPalette={() => {}}
            onSelectRow={() => {}}
            onSend={() => {}}
            onToggleFilesPin={() => {}}
            onCloseChat={() => {}}
            answeringApproval={null}
            onAnswerApproval={() => {}}
            onAnswerDeckItem={() => {}}
        />,
    ));
}
const frameWidth = (): string | undefined => (host.querySelector('[data-dock-frame="chat"]') as HTMLElement | null)?.style.width;
const dockWidth = (): string | undefined => (host.querySelector('[data-chat="pinned"]') as HTMLElement | null)?.style.width;

describe('the Shell draws the dock at the derived width', () => {
    it('first paint in a 1024 px window: the frame and the dock are 464, the saved 520 is untouched', () => {
        window.localStorage.setItem(CHAT_DOCK_WIDTH_KEY, '520');
        renderShell();
        expect(frameWidth()).toBe('464px');
        expect(dockWidth()).toBe('464px');
        expect(window.localStorage.getItem(CHAT_DOCK_WIDTH_KEY)).toBe('520');
    });

    it('follows every resize, and goes back to the saved width when the window grows', () => {
        window.localStorage.setItem(CHAT_DOCK_WIDTH_KEY, '520');
        renderShell();
        act(() => setWindowWidth(1440));
        expect(frameWidth()).toBe('520px');
        act(() => setWindowWidth(920));
        expect(frameWidth()).toBe(`${CHAT_DOCK_MIN}px`);
        act(() => setWindowWidth(1440));
        expect(frameWidth()).toBe('520px');
        expect(window.localStorage.getItem(CHAT_DOCK_WIDTH_KEY)).toBe('520');
    });

    it('no saved width: the default 520 is drawn at 464 in 1024 px and nothing is written', () => {
        renderShell();
        expect(frameWidth()).toBe('464px');
        expect(window.localStorage.getItem(CHAT_DOCK_WIDTH_KEY)).toBeNull();
    });
});

describe('the dock on its own (no Shell)', () => {
    it('draws the derived width from its own saved width, and follows a resize', () => {
        window.localStorage.setItem(CHAT_DOCK_WIDTH_KEY, '520');
        act(() => root.render(<ChatFlyout thread={thread} onSend={() => {}} onClose={() => {}} />));
        expect(dockWidth()).toBe('464px');
        act(() => setWindowWidth(1440));
        expect(dockWidth()).toBe('520px');
    });

    it('an arrow press that cannot move the clamped edge does not overwrite the saved width', () => {
        window.localStorage.setItem(CHAT_DOCK_WIDTH_KEY, '520');
        act(() => root.render(<ChatFlyout thread={thread} onSend={() => {}} onClose={() => {}} />));
        const sep = host.querySelector('[data-chat-resize]') as HTMLElement;
        act(() => { sep.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })); });
        expect(dockWidth()).toBe('464px');
        expect(window.localStorage.getItem(CHAT_DOCK_WIDTH_KEY)).toBe('520');
        // CONTROL: a press that does move it is the person's choice, and is kept.
        act(() => { sep.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })); });
        expect(dockWidth()).toBe('448px');
        expect(window.localStorage.getItem(CHAT_DOCK_WIDTH_KEY)).toBe('448');
    });
});
