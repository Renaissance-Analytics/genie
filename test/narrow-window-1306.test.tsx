// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { EMPTY_SNAPSHOT, NO_FILES, type GenieSnapshot } from '../src/renderer/bridge.js';
import type { ChatThread } from '../src/renderer/components/ChatFlyout.js';
import { AgentView } from '../src/renderer/components/AgentView.js';
import { Shell, type ShellProps } from '../src/renderer/Shell.js';

/**
 * A NARROW WINDOW, IN THE SHELL (Tynn #1306): the sidebar folds to its icons, then the chat to a strip that says what waits in
 * it. One click opens either over the page; nothing is remembered of it, and the chat and its words are the same ones after.
 */
let host: HTMLDivElement;
let root: Root;
function setWindowWidth(width: number): void {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    window.dispatchEvent(new Event('resize'));
}
beforeEach(() => {
    window.localStorage.clear();
    setWindowWidth(1400);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
    window.localStorage.clear();
});

const thread = { agentId: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', unread: null, workspaceId: 'w1', context: null, messages: [] } as unknown as ChatThread;
const approval = { question: 'rm -r build', tool: 'Bash', options: [{ id: 'yes', label: 'Allow', tone: 'ok' }, { id: 'no', label: 'Deny', tone: 'bad' }] };
const session = (over: Record<string, unknown> = {}): ShellProps['chatSession'] => ({
    running: true, turnState: 'working', startedAt: 1, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, lastDelivery: null, collaborators: null, commsAgeSeconds: null, ...over,
}) as unknown as ShellProps['chatSession'];
const agent = (id: string, name: string) => ({
    id, name, provider: 'claude', workspaceId: 'w1', fidelity: 'declared', state: 'working', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null,
    delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null,
});
const snapshot: GenieSnapshot = {
    ...EMPTY_SNAPSHOT,
    agents: [agent('a1', 'atlas'), agent('a2', 'birch')] as never,
    workspaces: [{ id: 'w1', path: '/w/shop.example', name: 'shop.example', agentsKnown: true }] as never,
    deckItems: [],
    workstation: { name: 'station', healthy: true },
};
const parked = [{ id: 'approval:a1', source: 'agent-question', agentId: 'a1', agentName: 'atlas', workspaceId: 'w1', title: 'rm -r build', blocking: true, priority: 'high', at: 1, answer: { kind: 'inline', options: approval.options }, forwardedFrom: null }] as unknown as DeckItem[];

let went: string[] = [];
let props: Partial<ShellProps> = {};
function draw(over: Partial<ShellProps> = {}): void {
    props = { ...props, ...over };
    act(() => root.render(
        <Shell
            route="genie://settings"
            snapshot={snapshot}
            servable={['dashboard', 'agent', 'workspace', 'settings']}
            agentDetail={null}
            agentResolved={false}
            selectedRowId={null}
            chatThread={thread}
            chatSession={session()}
            pinned={null}
            files={NO_FILES}
            onNavigate={(route) => { went.push(route); }}
            onOpenAgent={() => {}}
            onChatAgent={() => {}}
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
            {...props}
        />,
    ));
}
beforeEach(() => { went = []; props = {}; });

const one = <T extends HTMLElement = HTMLElement>(selector: string): T => { const el = host.querySelector<T>(selector); if (!el) throw new Error(`${selector} is not drawn`); return el; };
const has = (selector: string): boolean => host.querySelector(selector) !== null;
const click = (selector: string): void => { const el = one(selector); act(() => { el.focus(); el.click(); }); };
const rail = (): string | null => host.querySelector('[data-rail]')?.getAttribute('data-rail') ?? null;
const chat = (): string | null => host.querySelector('[data-chat="pinned"]')?.getAttribute('data-chat-place') ?? null;
const frame = (): string => one('[data-dock-frame="chat"]').style.width;
/** The chat's box: Fancy's inline editor (a textbox, no textarea). */
const box = (): HTMLElement => one('[data-chat-composer] [role="textbox"]');
const type = (words: string): void => { act(() => {
    box().textContent = words;
    box().dispatchEvent(new InputEvent('input', { bubbles: true, data: words, inputType: 'insertText' }));
}); };
const esc = (at: Element): KeyboardEvent => { const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }); act(() => { at.dispatchEvent(e); }); return e; };
const STRIP = '[data-chat-strip]', EXPAND = '[data-rail-tool="expand"]';

describe('what folds as the window gets narrow', () => {
    it('the sidebar first, then the chat, and both come back', () => {
        draw();
        expect([rail(), chat(), frame(), has(STRIP)]).toEqual(['expanded', 'docked', '520px', false]);
        act(() => setWindowWidth(1000));
        expect([rail(), chat(), frame(), has(STRIP)]).toEqual(['collapsed', 'docked', '440px', false]);
        act(() => setWindowWidth(720));
        expect([rail(), chat(), frame(), has(STRIP)]).toEqual(['collapsed', 'folded', '40px', true]);
        act(() => setWindowWidth(1400));
        expect([rail(), chat(), frame(), has(STRIP)]).toEqual(['expanded', 'docked', '520px', false]);
    });

    it('nothing of it is remembered: the saved choices are the person’s', () => {
        draw();
        act(() => setWindowWidth(720));
        click(EXPAND);
        click(STRIP);
        act(() => setWindowWidth(1400));
        expect([window.localStorage.getItem('genie.rail.collapsed'), window.localStorage.getItem('genie.chat.dockWidth')]).toEqual([null, null]);
    });

    it('a sidebar the person collapsed stays collapsed when the window is wide again', () => {
        window.localStorage.setItem('genie.rail.collapsed', '1');
        draw();
        act(() => setWindowWidth(720));
        click(EXPAND);
        expect(rail()).toBe('expanded');
        act(() => setWindowWidth(1400));
        expect(rail()).toBe('collapsed');
        expect(window.localStorage.getItem('genie.rail.collapsed')).toBe('1');
    });

    it('beside the whole sidebar the chat gives way before the page does', () => {
        draw();
        act(() => setWindowWidth(1100));
        expect([rail(), frame()]).toEqual(['expanded', '412px']);
    });
});

describe('nothing that waits for the person gets buried', () => {
    it('an approval in the chat is on the strip, in the same colours, with its count', () => {
        draw();
        act(() => setWindowWidth(720));
        expect(has('[data-chat-strip-approvals]')).toBe(false);
        draw({ chatSession: session({ pendingApproval: approval }) });
        const mark = one('[data-chat-strip-approvals]');
        expect(mark.textContent).toBe('1');
        expect(mark.className).toContain('var(--warning)');
        expect(one(STRIP).getAttribute('aria-label')).toBe('Open the chat with atlas: 1 approval waits for you');
    });

    it('one click opens the chat at the approval, which is answered there and not in a card behind it', () => {
        draw({ chatSession: session({ pendingApproval: approval }), snapshot: { ...snapshot, deckItems: parked } });
        act(() => setWindowWidth(720));
        expect(has('[data-approval-toast="approval:a1"]')).toBe(true);
        click(STRIP);
        expect(chat()).toBe('over');
        expect(has('[data-approval-toast="approval:a1"]')).toBe(false);
        const card = one('[data-chat="pinned"] [data-approval]');
        expect(card.querySelectorAll('[data-approval-option]').length).toBe(2);
        // At it, and on none of its answers: a second press of Enter answers nothing.
        expect(document.activeElement?.contains(card)).toBe(true);
        expect(document.activeElement?.hasAttribute('data-approval-option')).toBe(false);
        expect(document.activeElement).not.toBe(document.body);
    });

    it('a login it needs is on the strip too, and so is a turn under way', () => {
        draw({ chatSession: session({ signedOut: true }) });
        act(() => setWindowWidth(720));
        expect(has('[data-chat-strip-waits]')).toBe(true);
        expect(one(STRIP).getAttribute('aria-label')).toBe('Open the chat with atlas: something waits for you, working');
        expect(has('[data-chat-strip-working]')).toBe(true);
        draw({ chatSession: session({ running: false, turnState: 'idle' }) });
        expect([has('[data-chat-strip-waits]'), has('[data-chat-strip-working]')]).toEqual([false, false]);
    });
});

describe('the chat does not fold away while the person is in it', () => {
    it('focus in its box: it stands over the page, the same box, focused, with its words', () => {
        draw();
        const before = box();
        act(() => before.focus());
        type('half a thought');
        act(() => setWindowWidth(720));
        expect(chat()).toBe('over');
        expect(box()).toBe(before);
        expect(document.activeElement).toBe(before);
        expect(before.textContent).toBe('half a thought');
    });

    it('words not sent yet, the focus elsewhere: it stands over the page and takes no focus', () => {
        draw();
        type('half a thought');
        const dash = one('[data-nav="genie://settings"]');
        act(() => dash.focus());
        act(() => setWindowWidth(1000));
        act(() => setWindowWidth(720));
        expect(chat()).toBe('over');
        expect(document.activeElement).not.toBe(box());
    });

    it('CONTROL: an empty box nobody is in folds away, and closed with words in it they are kept', () => {
        draw();
        act(() => setWindowWidth(720));
        expect(chat()).toBe('folded');
        click(STRIP);
        const same = box();
        type('kept');
        click('[aria-label="Close chat"]');
        expect(chat()).toBe('folded');
        expect(box()).toBe(same);
        expect(same.textContent).toBe('kept');
    });
});

describe('opening and closing', () => {
    it('opened again with words in it, the caret stands after them', () => {
        draw();
        act(() => setWindowWidth(720));
        click(STRIP);
        type('And then');
        click('[aria-label="Close chat"]');
        window.getSelection()!.removeAllRanges();
        click(STRIP);
        const at = window.getSelection()!;
        const before = document.createRange();
        before.selectNodeContents(box());
        before.setEnd(at.anchorNode!, at.anchorOffset);
        expect([at.isCollapsed, before.toString()]).toEqual([true, 'And then']);
    });

    it('the strip: a name, a tooltip, focus into the chat and back to the strip', () => {
        draw();
        act(() => setWindowWidth(720));
        expect(one(STRIP).tagName).toBe('BUTTON');
        expect(one(STRIP).getAttribute('title') ?? '').toBe('Open the chat with atlas: working');
        click(STRIP);
        expect(document.activeElement).toBe(box());
        click('[aria-label="Close chat"]');
        expect(document.activeElement).toBe(one(STRIP));
    });

    it('the sidebar: focus into it and back to its button, and a press on the page closes it', () => {
        draw();
        act(() => setWindowWidth(720));
        click(EXPAND);
        expect([rail(), chat()]).toEqual(['expanded', 'folded']);
        expect(one('[data-rail="expanded"]').contains(document.activeElement)).toBe(true);
        click('[data-rail-tool="collapse"]');
        expect(rail()).toBe('collapsed');
        expect(document.activeElement).toBe(one(EXPAND));
        click(EXPAND);
        // Pressed as a mouse does it: the focus is not taken by what is about to go.
        const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
        act(() => { one('[data-narrow-cover]').dispatchEvent(down); });
        expect(down.defaultPrevented).toBe(true);
        act(() => one('[data-narrow-cover]').click());
        expect(rail()).toBe('collapsed');
        expect(document.activeElement).toBe(one(EXPAND));
    });

    it('a press on the page does not close the chat: nothing lies over the page beside it', () => {
        draw();
        act(() => setWindowWidth(720));
        click(STRIP);
        expect(has('[data-narrow-cover]')).toBe(false);
        act(() => { one('[data-surface]').click(); });
        expect(chat()).toBe('over');
    });

    it('one part at a time, and a page picked in the sidebar closes it', () => {
        draw();
        act(() => setWindowWidth(720));
        click(STRIP);
        click(EXPAND);
        expect([rail(), chat()]).toEqual(['expanded', 'folded']);
        click('[data-rail="expanded"] [data-nav="genie://dashboard"]');
        expect(went).toEqual(['genie://dashboard']);
        expect(rail()).toBe('collapsed');
    });

    it('a page picked in the title bar closes the sidebar as well, and leaves an open chat', () => {
        draw();
        act(() => setWindowWidth(720));
        click(EXPAND);
        click('[data-title-bar] [data-nav="genie://dashboard"]');
        expect([went, rail()]).toEqual([['genie://dashboard'], 'collapsed']);
        click(STRIP);
        click('[data-title-bar] [data-nav="genie://dashboard"]');
        expect(chat()).toBe('over');
    });

    it('its key opens a folded chat', () => {
        draw({ chatAsked: 0 });
        act(() => setWindowWidth(720));
        draw({ chatAsked: 1 });
        expect(chat()).toBe('over');
        expect(document.activeElement).toBe(box());
    });
});

describe('a wide window', () => {
    it('asking for the chat moves nothing: it has its place', () => {
        draw({ chatAsked: 0 });
        const row = one('[data-nav="genie://settings"]');
        act(() => row.focus());
        draw({ chatAsked: 1 });
        expect(chat()).toBe('docked');
        expect(document.activeElement).toBe(row);
    });
});

describe('Esc', () => {
    it('that closed a menu does not also leave the agent’s page', () => {
        const left: string[] = [];
        act(() => root.render(<AgentView agent={{ id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w/shop.example', instructions: null } as never} session={session() as never} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={1} cost={null} onNavigate={(to: string) => { left.push(to); }} onSelect={() => {}} />));
        const menu = document.body.appendChild(document.createElement('div'));
        const take = (e: Event): void => { e.preventDefault(); };
        menu.addEventListener('keydown', take);
        esc(menu);
        expect(left).toEqual([]);
        // CONTROL: one nobody took leaves it, as before.
        menu.removeEventListener('keydown', take);
        esc(menu);
        expect(left).toEqual(['genie://dashboard']);
        menu.remove();
    });

    it('closes the part over the page, keeps the words, and goes no further', () => {
        draw();
        act(() => setWindowWidth(720));
        click(STRIP);
        type('kept');
        const e = esc(box());
        expect(chat()).toBe('folded');
        expect(box().textContent).toBe('kept');
        expect(e.defaultPrevented).toBe(true);
        click(EXPAND);
        esc(document.activeElement!);
        expect(rail()).toBe('collapsed');
    });

    it('CONTROL: in a wide window Esc is not taken', () => {
        draw();
        expect(esc(box()).defaultPrevented).toBe(false);
        expect(chat()).toBe('docked');
    });

    it('one something inside already took closes nothing', () => {
        draw();
        act(() => setWindowWidth(720));
        click(STRIP);
        const take = (e: Event): void => { e.preventDefault(); };
        box().addEventListener('keydown', take);
        esc(box());
        box().removeEventListener('keydown', take);
        expect(chat()).toBe('over');
    });
});
