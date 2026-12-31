// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inboxThreads, pairKey, type ThreadMail } from '../src/core/inbox-threads.js';
import { ChatFlyout } from '../src/renderer/components/ChatFlyout.js';
import { InboxFlyout } from '../src/renderer/components/InboxFlyout.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * IN A NARROW WINDOW THE AGENTINBOX SHOWS THE LIST OR THE THREAD (Tynn #1646), by its own width and by layout alone: both are always
 * drawn, so a window made wider or narrower loses nothing. How it looks is held by scripts/inbox-narrow-cdp.mjs in the real app.
 */
registerAppIcons();
let root: Root, box: HTMLElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); document.body.innerHTML = ''; });
const find = <E extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<E>(selector);
const press = (selector: string) => act(async () => { const el = find(selector); if (!el) throw new Error(`nothing to press: ${selector}`); el.focus(); el.click(); });
const BACK = '[data-inbox-back]', LIST = '[data-inbox-threads]', THREAD = '[data-inbox-thread-pane]', DRAFT = '[data-inbox-draft]';
const T = Date.UTC(2026, 9, 20, 12);
const mail: ThreadMail[] = ['atlas', 'wren'].map((who, n) => ({ seq: n + 1, id: `msg_${who}`, from: `agent_${who}`, to: 'human', text: `A note of ${who}`, attachments: [], sentAt: new Date(T + n * 60_000).toISOString(), readAt: null }));
const ATLAS = pairKey('human', 'agent_atlas'), WREN = pairKey('human', 'agent_wren'), row = (key: string) => `[data-inbox-thread="${key}"]`;
const inbox = { unread: mail as never, peers: ['atlas', 'wren'].map((name) => ({ address: `orbit:claude:agent_${name}`, agentId: `agent_${name}`, name, reachable: true })), recent: [], threads: inboxThreads(mail, (id) => id.replace('agent_', '')), uncollected: 0 };
/** The flyout, whose address follows what is pressed in it. */
async function open(value: string, all: ThreadMail[] = mail) {
    const went: (string | null)[] = [];
    const draw = (at: string | null): void => { root.render(
        <InboxFlyout value={at} inbox={{ ...inbox, threads: inboxThreads(all, (id) => id.replace('agent_', '')) }} loadThread={async (req) => ({ key: req.key ?? pairKey('human', mail.find((m) => m.id === req.messageId)!.from), messages: mail.filter((m) => pairKey(m.from, m.to) === (req.key ?? ATLAS)) as never, more: false, limit: 50, focus: null })}
            searchThread={async (key, query) => ({ key, query, hits: [], total: 0 })} loadQuestion={async () => null} send={async () => {}} pickFiles={async () => []} attachment={async () => null} markAllRead={() => {}} deleteThread={() => {}} onNavigate={(to) => { went.push(to); draw(to); }} />); };
    await act(async () => { draw(value); });
    return went;
}
const field = () => { const at = find(DRAFT)!; return (at.matches('textarea') ? at : at.querySelector('textarea')) as HTMLTextAreaElement; };
const type = (words: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), words); field().dispatchEvent(new Event('input', { bubbles: true })); });
/** What a narrow flyout shows of the two. */
const shows = () => [LIST, THREAD].map((sel) => !find(sel)!.className.split(' ').includes('hidden'));

describe('the AgentInbox in a narrow window', () => {
    it('shows the list, then the thread that is opened, and beside each other where both have room', async () => {
        await open(''); expect(shows()).toEqual([true, false]);
        await press(row(ATLAS)); expect(shows()).toEqual([false, true]);
        expect(find('[data-inbox-flyout]')!.className).toContain('@container');
        for (const sel of [LIST, THREAD]) expect(find(sel)!.className.split(' ')).toContain('@[740px]:flex');
        expect(find(LIST)!.className).toContain('@[740px]:w-[340px]'); expect(find(BACK)!.className.split(' ')).toEqual(expect.arrayContaining(['@[740px]:hidden', 'border'])); // an arrow alone does not look like something to press
        // All of it changes at that one width: at any other, one part would show without the other.
        expect([...new Set([...box.ownerDocument.body.innerHTML.matchAll(/@\[\d+px\]/g)].map((m) => m[0]))]).toEqual(['@[740px]']);
    });
    it('leads back to the list, also from a thread opened by an address or at one message', async () => {
        for (const value of [ATLAS, 'msg_atlas']) {
            const went = await open(value); expect(shows()).toEqual([false, true]);
            await press(BACK); expect([went.at(-1), shows()]).toEqual(['', [true, false]]);
        }
        expect(find(BACK)).toBeNull();
    });
    it('keeps what was typed in each thread over the way back', async () => {
        await open(ATLAS); await type('To be sent later'); await press(BACK); await press(row(WREN)); expect(field().value).toBe('');
        await type('Another one'); await press(BACK); await press(row(ATLAS)); expect(field().value).toBe('To be sent later');
        await press(BACK); await press(row(WREN)); expect(field().value).toBe('Another one');
    });
    it('the keyboard goes on where it was: back in the list, at the thread that was open', async () => {
        await open(ATLAS); await press(BACK); expect(document.activeElement?.getAttribute('data-inbox-thread')).toBe(ATLAS);
        await press(row(WREN)); await press(BACK); expect(document.activeElement?.getAttribute('data-inbox-thread')).toBe(WREN);
    });
    it('a name that is too long is cut and can still be read whole, in the list and in the thread', async () => {
        await open(ATLAS);
        for (const sel of [`${row(ATLAS)} [data-thread-name]`, `${THREAD} [data-thread-name]`]) expect([find(sel)!.title, find(sel)!.className.split(' ').includes('truncate')]).toEqual(['atlas', true]);
    });
    it('a thread of two agents: each name is cut by itself, so both and the arrow are always there, in the list and in the thread', async () => {
        const both = pairKey('agent_atlas', 'agent_wren'); await open(both, [...mail, { ...mail[0]!, seq: 3, id: 'msg_both', to: 'agent_wren' }]);
        for (const sel of [`${row(both)} [data-thread-name]`, `${THREAD} [data-thread-name]`]) {
            const name = find(sel)!, parts = [...name.children].map((e) => [e.textContent, e.className.split(' ').includes('truncate')]);
            expect([name.title, name.textContent, parts]).toEqual(['atlas ⇄ wren', 'atlas ⇄ wren', [['atlas', true], [' ⇄ ', false], ['wren', true]]]);
            // A short name keeps its width and the long one has the rest; both long, each has half.
            expect(name.className.split(' ')).toEqual(expect.arrayContaining(['grid', 'min-w-0', 'grid-cols-[minmax(0,max-content)_max-content_minmax(0,max-content)]']));
        }
    });
    it('what can be pressed looks like it: no bare words or icons in its bars', async () => {
        await open(ATLAS);
        for (const action of ['inbox-mark-all-read', 'inbox-sort', 'inbox-delete-thread', 'attach-files']) expect([action, find(`[data-action="${action}"]`)!.className.split(' ').includes('border')]).toEqual([action, true]);
        for (const f of ['all', 'unread', 'waiting', 'stale']) expect([f, find(`[data-inbox-filter="${f}"]`)!.className.split(' ').includes('border')]).toEqual([f, true]);
    });
    it('the chosen filter looks chosen, in the light and in the dark theme', async () => {
        await open(ATLAS);
        const tint = (f: string) => find(`[data-inbox-filter="${f}"]`)!.className.split(' ').filter((c) => /violet/.test(c) && !c.includes('hover:'));
        expect(tint('all').filter((c) => !c.startsWith('dark:')).map((c) => c.split('-')[0])).toEqual(['border', 'bg']);
        expect(tint('all').filter((c) => c.startsWith('dark:')).map((c) => c.split('-')[0])).toEqual(['dark:border', 'dark:bg']);
        for (const f of ['unread', 'waiting', 'stale']) expect([f, tint(f)]).toEqual([f, []]);
    });
    it('lies over the whole chat, whose edge to drag reaches into the page: no strip of it takes a press meant for the inbox', async () => {
        const layer = (el: Element) => { const z = el.className.split(' ').find((c) => /^z-[0-9]+$/.test(c)); return z === undefined ? null : Number(z.slice(2)); };
        await open(ATLAS); const inboxLayer = layer(find('[data-react-fancy-drawer-frame]')!);
        await act(async () => { root.render(<ChatFlyout thread={null} onSend={() => {}} onClose={() => {}} />); });
        const chat = layer(find('[data-chat="pinned"]')!), edge = layer(find('[data-chat-resize]')!);
        // Without a layer of the chat's own, its edge is measured against the inbox itself.
        expect([inboxLayer, edge]).toEqual([20, 30]); expect(chat ?? edge).toBeLessThan(inboxLayer!);
        // And over a hosted site, which would take half of the edge itself.
        expect(readFileSync('src/renderer/site-webview-layer.ts', 'utf8')).toContain("zIndex: '10'"); expect(chat).toBeGreaterThan(10);
    });
    it('keeps the two ways to write to the agents of a thread together, after the words that say it is only read', async () => {
        await open(pairKey('agent_atlas', 'agent_wren'));
        const both = [...document.querySelectorAll('[data-action="inbox-message-agent"]')];
        expect(both.map((b) => b.textContent)).toEqual(['Message atlas', 'Message wren']);
        expect(both[0]!.parentElement).toBe(both[1]!.parentElement); expect(both[0]!.parentElement!.textContent).toBe('Message atlasMessage wren');
    });
});
