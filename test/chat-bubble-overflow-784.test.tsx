// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChatFlyout, type ChatThread, type ChatThreadMessage } from '../src/renderer/components/ChatFlyout.js';
import { ChatHeldSends } from '../src/renderer/components/ChatHeldSend.js';

/**
 * A LONG MESSAGE IS NEVER CUT OFF ON THE LEFT (Tynn issue #784, the owner's screenshot 2026-12-13): a message holding setup
 * steps, a `claude mcp add --transport http … --header "Authorization: Bearer …"` command and JSON, drew with every line
 * starting mid-word ("o make a new one", "ver commit it", "transport http omi …"), and the hidden part could not be
 * scrolled to.
 *
 * THE CAUSE: the person's message is a column packed to the right (`self-end`, `items-end`), so its bubble is sized to
 * fit its content, never stretched. The bubble carried `break-words` (`overflow-wrap: break-word`), which overrides the
 * log's inherited `overflow-wrap: anywhere` (Tynn #944) and, unlike `anywhere`, does NOT lower the box's min-content
 * width: a long unbreakable token (a bearer token, a URL, a JSON line) made the bubble as wide as that token. Wider than
 * its column and aligned to the END, it overflowed to the LEFT, and overflow at the start of a scroll container cannot be
 * scrolled to. Every line of it lost the same left strip.
 *
 * THE RULES PINNED: (1) the person's text resolves to `overflow-wrap: anywhere` (the nearest rule on it or above it, as
 * CSS inheritance does), and the bubble may not grow past its column (`max-w-full min-w-0`, down the flex chain);
 * (2) an agent's prose holds a code block and a table to its own width, and they scroll sideways INSIDE their box.
 *
 * Structure, not pixels (happy-dom has no layout, docs/decisions.md D3). The pixels — nothing drawn left or right of the
 * pane, the code block scrollable, a person's and an agent's message — are measured in a real window by
 * scripts/chat-long-lines-cdp.mjs (the `chat-long-lines` row, Linux and Windows).
 */
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
});

/** A token no space breaks: what a bearer credential looks like (a fixture, not a credential). */
const TOKEN = `fixture_${'a1B2c3D4e5F6g7H8'.repeat(6)}`;
const COMMAND = `claude mcp add --transport http omi https://api.example.test/v1/mcp --header "Authorization: Bearer ${TOKEN}"`;
const JSON_LINE = `{"mcpServers":{"omi":{"type":"http","url":"https://api.example.test/v1/mcp","headers":{"Authorization":"Bearer ${TOKEN}"}}}}`;
const SETUP = ['To make a new one, open the developer settings and create a key. Never commit it.', '', COMMAND, '', JSON_LINE].join('\n');
const AGENT = ['To make a new one, open the developer settings. Never commit it:', '', '```bash', COMMAND, '```', '', '```json', JSON_LINE, '```', '', `Or inline: ${TOKEN}`, '', '| Key | Value |', '|---|---|', `| header | ${JSON_LINE} |`].join('\n');
const at = 1_765_600_000_000;
const ROWS: ChatThreadMessage[] = [
    { id: 'you', who: 'you', from: 'you', text: SETUP, delivered: true, at },
    { id: 'agent', who: 'agent', from: 'wishs-brain', text: AGENT, delivered: true, at },
];
const thread: ChatThread = { agentId: 'agent_b', name: 'wishs-brain', fidelity: 'declared', unread: null, messages: ROWS };

const mount = () => {
    act(() => root.render(<ChatFlyout thread={thread} onSend={() => {}} onClose={() => {}} widthStorage={null} />));
    return host.querySelector<HTMLElement>('[data-chat-log]')!;
};
const classes = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);

/** The `overflow-wrap` the element ends up with: the nearest rule on it or an ancestor, as inheritance resolves it. */
const WRAP: Record<string, string> = { '[overflow-wrap:anywhere]': 'anywhere', 'wrap-anywhere': 'anywhere', 'break-words': 'break-word', 'wrap-break-word': 'break-word', '[overflow-wrap:break-word]': 'break-word', '[overflow-wrap:normal]': 'normal', 'wrap-normal': 'normal' };
function effectiveWrap(el: Element | null): string {
    for (let at = el; at; at = at.parentElement) {
        const own = classes(at).map((c) => WRAP[c]).filter(Boolean);
        if (own.length > 0) return own.at(-1)!;
    }
    return 'normal';
}

describe('a long message is never cut off on the left (Tynn #784)', () => {
    it("CONTROL: the person's and the agent's messages are drawn, each with the long token", () => {
        const log = mount();
        expect([...log.querySelectorAll('[data-chat-message]')].map((e) => e.getAttribute('data-who'))).toEqual(['you', 'agent']);
        expect(log.querySelector('[data-chat-user-text]')!.textContent).toContain(TOKEN);
        // The agent's command is a real code block (a `pre`), so the code-block rule below has something to hold.
        const pres = [...log.querySelectorAll('[data-chat-message="agent"] pre')];
        expect(pres.some((p) => (p.textContent ?? '').includes(COMMAND))).toBe(true);
        expect(log.querySelector('[data-chat-message="agent"] table')).not.toBeNull();
    });

    it("the person's text wraps ANYWHERE (break-word would size the bubble to the longest token and push it off the left)", () => {
        const log = mount();
        const text = log.querySelector('[data-chat-user-text]')!;
        // Positive control of the reader: the log itself resolves to `anywhere` (Tynn #944).
        expect(effectiveWrap(log)).toBe('anywhere');
        expect(effectiveWrap(text)).toBe('anywhere');
        // The newlines the person typed are kept (the owner, 2026-10-21).
        expect(classes(text)).toContain('whitespace-pre-wrap');
    });

    it("the person's bubble never grows past its column: max-w-full and min-w-0 down the chain from the log", () => {
        const log = mount();
        const text = log.querySelector<HTMLElement>('[data-chat-user-text]')!;
        const message = log.querySelector<HTMLElement>('[data-chat-message="you"]')!;
        expect(classes(text)).toEqual(expect.arrayContaining(['max-w-full', 'min-w-0']));
        expect(classes(message)).toEqual(expect.arrayContaining(['min-w-0']));
        expect(classes(message).some((c) => /^max-w-/.test(c))).toBe(true);
        expect(classes(log)).toContain('min-w-0');
    });

    it("a message held in the send buffer is the same bubble, with the same rules (it is drawn where the message will be)", () => {
        act(() => root.render(<div data-chat-log="" className="flex min-w-0 flex-col [overflow-wrap:anywhere]"><ChatHeldSends held={[{ id: 'h1', chat: 'agent_b', text: SETUP, until: at + 5_000, sending: false }]} now={at} onUndo={() => {}} onSendNow={() => {}} /></div>));
        const held = host.querySelector('[data-chat-held="h1"]')!;
        const text = held.querySelector('[data-chat-user-text]')!;
        expect(text.textContent).toContain(TOKEN);
        expect(effectiveWrap(text)).toBe('anywhere');
        expect(classes(text)).toEqual(expect.arrayContaining(['max-w-full', 'min-w-0', 'whitespace-pre-wrap']));
        expect(classes(held)).toContain('min-w-0');
    });

    it("an agent's code block and table are held to the prose's width and scroll sideways inside their own box", () => {
        const log = mount();
        const prose = log.querySelector('[data-chat-message="agent"] [data-chat-prose]')!;
        const pre = prose.querySelector('pre')!;
        // The rules sit on an element that holds the code block (react-fancy's renderer root, under ChatProse).
        const holder = [...prose.querySelectorAll('*')].find((el) => el.contains(pre) && classes(el).includes('[&_pre]:overflow-x-auto') && classes(el).includes('[&_pre]:max-w-full'));
        expect(holder, 'no element over the code block holds it to its width').toBeDefined();
        expect(classes(holder!)).toEqual(expect.arrayContaining(['[&_table]:block', '[&_table]:max-w-full', '[&_table]:overflow-x-auto']));
        // Prose wraps anywhere; code does not (a `pre` keeps its lines: it scrolls instead).
        expect(effectiveWrap(prose.querySelector('p'))).toBe('anywhere');
    });
});
