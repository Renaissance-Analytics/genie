// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { personFull, type PinAction, type PinAnswer, type PinView, type PinsView } from '../src/core/pins.js';
import type { PinsBridge } from '../src/renderer/bridge.js';
import { ChatMessages, type ChatThreadMessage } from '../src/renderer/components/ChatFlyout.js';
import { mobileHash, mobileView } from '../src/core/mobile.js';
import { MobilePinned, MobileShell } from '../src/renderer/components/MobileShell.js';
import { Dashboard, type DashboardTab } from '../src/renderer/components/Dashboard.js';
import { Sidebar } from '../src/renderer/components/Sidebar.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { OnlyLookProvider } from '../src/renderer/only-look.js';
import { PinsContext, usePins } from '../src/renderer/use-pins.js';

/** THE PINNED TAB AND THE PIN ON A MESSAGE, DRAWN (Tynn #1611, mockup C). The host here is a list that answers as genie-host does. */
registerAppIcons();
const AT = new Date(2026, 11, 29, 21, 40).getTime(), MIN = 60_000;
const WORKSPACES = [{ id: 'shop', path: '/w/storefront', name: 'storefront', color: '#3b82f6' }, { id: 'billing', path: '/w/billing-api', name: 'billing-api', color: '#f59e0b' }];
const pin = (id: string, over: Partial<PinView> = {}): PinView => ({ id, kind: 'info', title: `Title of ${id}`, text: `Text of ${id}`, agentId: 'a1', agentName: 'atlas', workspaceId: 'shop', workspaceName: 'storefront', at: AT, pinnedAt: AT, rev: 1, seen: 1, ...over });
const THREE = [
    pin('answers', { title: 'Answers to your three questions', text: '**1. Can it ship?**\nYes.\n\n| | now | after |\n|---|---|---|\n| Hosting | $40 | $46 |', seen: 0, pinnedAt: AT }),
    pin('payments', { kind: 'todo', title: 'Switch on the live payments', text: '', steps: ['Open the [dashboard](https://pay.example.com).', 'Press Activate.'], agentName: 'wren', workspaceId: 'billing', workspaceName: 'billing-api', pinnedAt: AT - 60 * MIN }),
    pin('staging', { kind: 'message', who: 'agent', from: 'atlas', title: 'The staging copy runs', text: 'The staging copy runs at `https://store.gen`.', at: AT - 200 * MIN, pinnedAt: AT - 200 * MIN }),
];

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; vi.spyOn(document, 'hasFocus').mockReturnValue(true); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; vi.restoreAllMocks(); });
const flush = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
const click = (el: Element | null | undefined) => act(async () => { if (!el) throw new Error('nothing to click'); (el as HTMLElement).click(); await flush(); });
const q = (selector: string) => document.querySelector(selector);
const all = (selector: string) => [...document.querySelectorAll(selector)];

/** A host that keeps pins, and says so when they change. */
function hosted(first: readonly PinView[], refuse?: (action: PinAction) => PinAnswer | null) {
    let pins = first, problem: string | undefined;
    const gone = new Map<string, PinView>(), listeners = new Set<() => void>(), sent: PinAction[] = [];
    const say = () => { for (const l of listeners) l(); };
    const bridge: PinsBridge = {
        list: async (): Promise<PinsView> => ({ pins, ...(problem === undefined ? {} : { problem }) }),
        act: async (action) => {
            sent.push(action);
            const no = refuse?.(action);
            if (no) return no;
            if (action.kind === 'off') { const p = pins.find((x) => x.id === action.id); if (p) { gone.set(p.id, p); pins = pins.filter((x) => x !== p); } }
            if (action.kind === 'back') { pins = [...pins, gone.get(action.id)!]; }
            if (action.kind === 'see') pins = pins.map((p) => (p.id === action.id ? { ...p, seen: action.rev } : p));
            if (action.kind === 'message') pins = [...pins, pin('said', { kind: 'message', text: action.text, who: action.who, at: action.at ?? AT, agentId: action.agentId })];
            say();
            return { ok: true, id: 'id' in action ? action.id : 'said' };
        },
        subscribe: (l) => { listeners.add(l); queueMicrotask(l); return () => { listeners.delete(l); }; },
    };
    return { bridge, sent, set: (next: readonly PinView[], why?: string) => act(async () => { pins = next; problem = why; say(); await flush(); }), pins: () => pins };
}
function Page({ bridge, tab = 'pinned', looking = null, asleep = [], messages = [], phone = false }: { bridge: PinsBridge | undefined; tab?: DashboardTab; looking?: string | null; asleep?: readonly string[]; messages?: readonly ChatThreadMessage[]; phone?: boolean }) {
    const pinned = usePins(bridge), workspaces = WORKSPACES.map((w) => ({ ...w, asleep: asleep.includes(w.id) }));
    const chat = <ChatMessages messages={messages} thread={{ agentId: 'a1', name: 'atlas', loaded: true, messages, arriving: 'm-arriving' } as never} refs={{ files: false, agents: [], workspaces: [] }} mailOnly={false} {...({} as { queuedBusy: undefined })} />;
    if (phone) return chat;
    return (
        <OnlyLookProvider reason={looking}><PinsContext.Provider value={pinned}>
            <Sidebar route="genie://dashboard" deckCount={1} deckStaleCount={null} workspaces={workspaces as never} available={['dashboard', 'workspace']} onNavigate={() => {}} {...({} as object)} />
            <Dashboard rows={[]} workspaces={workspaces as never} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}} initialTab={tab} {...({} as object)} />
            <section data-test-chat="">{chat}</section>
        </PinsContext.Provider></OnlyLookProvider>
    );
}
const draw = (props: Parameters<typeof Page>[0]) => act(async () => { root.render(<Page {...props} />); await flush(); });
const ids = () => all('[data-pins-list] [data-pin]').map((b) => b.getAttribute('data-pin'));
const reader = () => q('[data-pin-reader]');

describe('the Pinned tab', () => {
    it('SHOWS WHAT IS PINNED, newest first, each with its kind, agent and workspace; the first is open, whole', async () => {
        const h = hosted(THREE);
        await draw({ bridge: h.bridge });
        expect(ids()).toEqual(['answers', 'payments', 'staging']);
        expect(all('[data-pins-list] [data-pin-from]').map((e) => e.textContent!.split(' · ').slice(0, 2))).toEqual([['atlas', 'storefront'], ['wren', 'billing-api'], ['atlas', 'storefront']]);
        expect(all('[data-pins-list] [role="img"]').map((e) => e.getAttribute('aria-label'))).toEqual(['Information', 'For you to do', 'A chat message']);
        expect(reader()!.querySelector('h2')!.textContent).toBe('Answers to your three questions');
        expect(reader()!.querySelectorAll('table td')).toHaveLength(3);
        expect(reader()!.querySelector('[data-action="pin-off"]')!.textContent).toBe('Take off');
        await click(q('[data-pin="payments"]'));
        expect([...reader()!.querySelectorAll('ol > li')].map((li) => li.textContent!.trim())).toEqual(['Open the dashboard.', 'Press Activate.']);
        expect(reader()!.querySelector('a')!.getAttribute('href')).toBe('https://pay.example.com');
        expect(reader()!.querySelector('[data-action="pin-off"]')!.textContent).toBe('Done');
    });

    it('its time has room in the list: the clock of today, the day of any other; over the text both', async () => {
        const at = new Date(); at.setHours(9, 5, 0, 0);
        await draw({ bridge: hosted([pin('today', { at: at.getTime(), pinnedAt: AT + MIN }), pin('older', { at: new Date(2025, 9, 31, 15, 40).getTime() })]).bridge });
        expect(all('[data-pins-list] [data-pin-from]').map((e) => e.textContent!.split(' · ').at(-1))).toEqual(['9:05 AM', 'Oct 31']);
        await click(q('[data-pin="older"]'));
        expect(reader()!.querySelector('[data-pin-from]')!.textContent).toBe('atlas · storefront · Fri, Oct 31, 3:40 PM');
    });

    it('HAS ITS OWN COUNT, on the tab and in the sidebar, apart from what needs the person', async () => {
        const h = hosted(THREE);
        await draw({ bridge: h.bridge, tab: 'agents' });
        expect(q('[data-pins-count]')!.getAttribute('data-pins-count')).toBe('3');
        expect(q('[data-pins-count]')!.hasAttribute('data-pins-fresh')).toBe(true);
        expect(q('[data-pins-badge]')!.getAttribute('data-pins-badge')).toBe('3');
        expect(q('[data-deck-badge]')!.getAttribute('data-deck-badge')).toBe('1');
        await h.set([]);
        expect([q('[data-pins-count]'), q('[data-pins-badge]'), q('[data-deck-badge]')!.textContent]).toEqual([null, null, '1']);
        expect(q('[data-dashboard-tab="pinned"]')).not.toBeNull();
    });

    it('NOTHING IN THE LIST MOVES while it is open: what comes goes below, what is taken off keeps its place with Undo', async () => {
        const h = hosted(THREE);
        await draw({ bridge: h.bridge });
        await h.set([...THREE, pin('later', { pinnedAt: AT + MIN })]);
        expect(ids()).toEqual(['answers', 'payments', 'staging', 'later']);
        expect(reader()!.getAttribute('data-pin-reader')).toBe('answers');
        await click(q('[data-pin="payments"]'));
        await click(q('[data-action="pin-off"]'));
        expect(ids()).toEqual(['answers', 'payments', 'staging', 'later']);
        expect(q('[data-pin="payments"]')!.hasAttribute('data-pin-off')).toBe(true);
        expect(q('[data-pin-gone]')!.textContent).toBe('Done');
        expect(q('[data-pins-count]')!.textContent).toBe('3');
        await click(q('[data-action="pin-back"]'));
        expect([ids(), q('[data-pin="payments"]')!.hasAttribute('data-pin-off'), q('[data-pin-gone]')]).toEqual([['answers', 'payments', 'staging', 'later'], false, null]);
        expect(h.sent.filter((a) => a.kind !== 'see')).toEqual([{ kind: 'off', id: 'payments' }, { kind: 'back', id: 'payments' }]);
    });

    it('A TEXT ITS AGENT CHANGED SAYS SO, in the list and over the text; what is open is seen, and its mark stays while it is read', async () => {
        const h = hosted([pin('one', { seen: 1, rev: 1, pinnedAt: AT + MIN }), pin('two', { seen: 1, rev: 3 })]);
        await draw({ bridge: h.bridge });
        const mark = (id: string) => q(`[data-pin="${id}"] [data-pin-mark]`)?.getAttribute('data-pin-mark') ?? null;
        expect([mark('one'), mark('two'), h.sent]).toEqual([null, 'changed', []]);
        await click(q('[data-pin="two"]'));
        expect(h.sent).toEqual([{ kind: 'see', id: 'two', rev: 3 }]);
        expect(q('[data-pin-says="changed"]')!.textContent).toBe('atlas changed this after you last read it.');
        await click(q('[data-pin="one"]'));
        expect(mark('two')).toBeNull();
    });

    it('one nobody looks at is not seen: the window has to be in front', async () => {
        const front = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
        const h = hosted([pin('one', { seen: 0 })]);
        await draw({ bridge: h.bridge });
        expect(h.sent).toEqual([]);
        front.mockReturnValue(true);
        await act(async () => { window.dispatchEvent(new Event('focus')); await flush(); });
        expect(h.sent).toEqual([{ kind: 'see', id: 'one', rev: 1 }]);
    });

    it('ONE ITS AGENT TOOK OFF IS STILL THERE, says who did, and is put away by the person', async () => {
        const h = hosted([pin('one', { kind: 'todo', text: '', steps: ['Do it'], withdrawnAt: AT, rev: 2, seen: 1 })]);
        await draw({ bridge: h.bridge });
        expect(q('[data-pin="one"] [data-pin-mark]')!.textContent).toBe('taken off');
        expect(q('[data-pin-says="withdrawn"]')!.textContent).toBe('atlas took this off. It stays here until you put it away.');
        expect(q('[data-action="pin-off"]')!.textContent).toBe('Take off');
    });

    it('says when nothing is pinned, and how something gets here; and why the pins cannot be read', async () => {
        const h = hosted([]);
        await draw({ bridge: h.bridge });
        expect(q('[data-pinned="empty"]')!.textContent).toContain('Nothing pinned.');
        await h.set([], 'pins.json could not be read');
        expect([q('[data-pins-problem]')!.textContent, q('[data-pinned="empty"]')]).toEqual(['pins.json could not be read', null]);
    });

    it('A WINDOW THAT MAY ONLY LOOK reads them and has no button that changes one, and marks nothing seen', async () => {
        const h = hosted(THREE);
        await draw({ bridge: h.bridge, looking: 'View only', messages: [{ id: 'm1', from: 'atlas', who: 'agent', text: 'Hello', delivered: true, at: AT }] });
        expect(ids()).toHaveLength(3);
        expect(all('[data-action="pin-off"], [data-action="pin-back"], [data-pin-message]')).toEqual([]);
        expect(h.sent).toEqual([]);
    });

    it('a hibernated workspace’s are not shown, nor counted, nor called taken off; with the workspace they are back', async () => {
        const h = hosted(THREE);
        await draw({ bridge: h.bridge });
        await draw({ bridge: h.bridge, asleep: ['billing'] });
        expect([ids(), q('[data-pins-count]')!.textContent, q('[data-pins-badge]')!.textContent]).toEqual([['answers', 'staging'], '2', '2']);
        await draw({ bridge: h.bridge });
        expect(ids()).toEqual(['answers', 'staging', 'payments']);
    });

    it('a host that shows no pins has no tab and no pin on a message', async () => {
        await draw({ bridge: { list: async () => null, act: async () => ({ ok: false, reason: 'no' }), subscribe: (l) => { queueMicrotask(l); return () => {}; } }, messages: [{ id: 'm1', from: 'atlas', who: 'agent', text: 'Hello', delivered: true, at: AT }] });
        expect([q('[data-dashboard-tab="pinned"]'), q('[data-pinned]'), q('[data-pin-message]'), q('[data-dashboard-tab="agents"]')!.getAttribute('data-selected')]).toEqual([null, null, null, 'true']);
    });

    it('WHAT AN AGENT WROTE IS NEVER LIVE: no script, no handler, no element of its own, and a link inside Genie goes nowhere', async () => {
        const h = hosted([pin('one', { title: '<img src=x onerror=alert(1)>', text: 'Look <img src="x" onerror="alert(1)"> <script>alert(2)</script> <iframe src="https://x.example"></iframe> <button onclick="alert(3)">Press</button>\n\n[the file](#section)\n\n[bad](javascript:alert(4))\n\n[one that hides](&#35;genie://settings) and [a \\] b](#genie://settings), but [the web](https://pay.example.com)' })]);
        await draw({ bridge: h.bridge });
        const text = reader()!.querySelector('[data-pin-text]')!;
        expect(text.querySelectorAll('script, iframe, button:not([data-react-fancy-content-copy]):not([data-copy]), [onerror], [onclick], a[href^="javascript"]')).toHaveLength(0);
        expect(reader()!.querySelector('h2')!.textContent).toBe('<img src=x onerror=alert(1)>');
        expect(text.textContent).toContain('Look');
        expect([...text.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'))).toEqual(['https://pay.example.com']);
        expect(text.textContent).toContain('one that hides');
    });

    it('the person’s own message is drawn as typed, not as Markdown', async () => {
        const h = hosted([pin('one', { kind: 'message', who: 'you', text: '**Not** bold\nnext line' })]);
        await draw({ bridge: h.bridge });
        expect([reader()!.querySelector('[data-pin-text]')!.textContent, reader()!.querySelector('[data-pin-text] strong')]).toEqual(['**Not** bold\nnext line', null]);
        expect(q('[data-pins-list] [data-pin-from]')!.textContent).toMatch(/^you to atlas · storefront/);
    });
});

describe('the pin on a chat message', () => {
    const SAID: ChatThreadMessage[] = [
        { id: 'm1', from: 'you', who: 'you', text: 'Where is it?', delivered: true, at: AT },
        { id: 'm2', from: 'atlas', who: 'agent', text: 'Here.', delivered: true, at: AT + 1000 },
        { id: 'm3', from: 'wren → atlas', who: 'peer', text: 'Mine too.', delivered: true, at: AT + 2000 },
        { id: 'm4', from: 'wren', who: 'mail', text: 'A mail.', delivered: true, at: AT + 3000, mailId: 'x' },
        { id: 'm5', from: 'you', who: 'you', text: 'Not sent', delivered: false, at: AT + 4000 },
        { id: 'm-arriving', from: 'atlas', who: 'agent', text: 'Half of a', delivered: true, at: AT + 5000 },
    ];
    const button = (id: string) => q(`[data-pin-message="${id}"]`);
    it('ONE CLICK PINS ANY MESSAGE, and the same button takes it off; none on one still arriving or never sent', async () => {
        const h = hosted([]);
        await draw({ bridge: h.bridge, messages: SAID });
        // A mail between agents has its pin in the list its line opens (Tynn #1772).
        expect(all('[data-pin-message]').map((b) => b.getAttribute('data-pin-message'))).toEqual(['m1', 'm2', 'm3']);
        await click(q('[data-action="mail-line"]'));
        expect(all('[data-pin-message]').map((b) => b.getAttribute('data-pin-message'))).toEqual(['m1', 'm2', 'm3', 'm4']);
        await click(button('m2'));
        expect(h.sent).toEqual([{ kind: 'message', agentId: 'a1', who: 'agent', at: AT + 1000, text: 'Here.', from: 'atlas' }]);
        expect(all('[data-pin-message]').map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false', 'false']);
        expect(q('[data-pins-count]')!.textContent).toBe('1');
        await click(button('m2'));
        expect([h.sent.filter((a) => a.kind !== 'see').at(-1), button('m2')!.getAttribute('aria-pressed')]).toEqual([{ kind: 'off', id: 'said' }, 'false']);
    });
    it('IT SHOWS THAT IT WORKS from the press, and takes no second one', async () => {
        const h = hosted([]);
        let answer!: () => void;
        const slow: PinsBridge = { ...h.bridge, act: (a) => new Promise((ok) => { answer = () => { void h.bridge.act(a).then(ok); }; }) };
        await draw({ bridge: slow, messages: SAID });
        await click(button('m1'));
        expect([button('m1')!.getAttribute('aria-busy'), (button('m1') as HTMLButtonElement).disabled]).toEqual(['true', true]);
        await act(async () => { answer(); await flush(); });
        expect([button('m1')!.getAttribute('aria-pressed'), (button('m1') as HTMLButtonElement).disabled]).toEqual(['true', false]);
    });
    it('A FULL LIST IS SAID AT THE BUTTON, whole, and stays until it is put away', async () => {
        const h = hosted([], (a) => (a.kind === 'message' ? { ok: false, reason: personFull() } : null));
        await draw({ bridge: h.bridge, messages: SAID });
        await click(button('m2'));
        expect(q('[data-action-refused="pin.message"]')!.textContent).toContain(personFull());
        expect(button('m2')!.getAttribute('aria-pressed')).toBe('false');
        await click(q('[data-action="refusal-dismiss"]'));
        expect(q('[data-action-refused]')).toBeNull();
    });
    it('where nobody gave the chat the pins, as on the phone, its messages have no pin', async () => {
        await draw({ bridge: hosted([]).bridge, messages: SAID, phone: true });
        expect(all('[data-chat-message]').length).toBeGreaterThan(3);
        expect(all('[data-pin-message]')).toEqual([]);
    });
});

/** The phone's two screens as App.tsx draws them: what needs the person, with the way to the pins, and the pins. */
function Phone({ bridge, page, looking = null, asleep = [], opened = () => {}, back = () => {}, reconnecting = false }: { bridge: PinsBridge | undefined; page: 'home' | 'pinned'; looking?: string | null; asleep?: readonly string[]; opened?: () => void; back?: () => void; reconnecting?: boolean }) {
    const pinned = usePins(bridge), workspaces = WORKSPACES.map((w) => ({ ...w, asleep: asleep.includes(w.id) }));
    return (
        <OnlyLookProvider reason={looking}><PinsContext.Provider value={pinned}>
            {page === 'pinned' ? <MobilePinned workspaces={workspaces as never} onBack={back} reconnecting={reconnecting} />
                : <MobileShell host="studio" locked={false} refusal={null} items={[]} answering={null} onAnswer={() => {}} onDisconnect={() => {}} workspaces={workspaces as never} onOpenPinned={opened} />}
        </PinsContext.Provider></OnlyLookProvider>
    );
}
describe('the pins on the phone', () => {
    const show = (props: Parameters<typeof Phone>[0]) => act(async () => { root.render(<Phone {...props} />); await flush(); });
    const open = () => q('[data-action="open-pinned"]');

    it('HAVE AN ADDRESS OF THEIR OWN, so the phone’s back button leaves them', () => {
        expect(mobileHash({ kind: 'pinned' })).toBe('#pinned');
        expect(mobileView('#pinned')).toEqual({ kind: 'pinned' });
    });

    it('ITS FIRST SCREEN SAYS HOW MANY, apart from what needs the person, and leads there; no pins from the host, no button', async () => {
        const h = hosted(THREE), opened = vi.fn();
        await show({ bridge: h.bridge, page: 'home', opened });
        expect(open()!.querySelector('[data-pins-count]')!.getAttribute('data-pins-count')).toBe('3');
        expect(open()!.querySelector('[data-pins-count]')!.hasAttribute('data-pins-fresh')).toBe(true);
        expect(q('[data-mobile-items]')!.textContent).toBe('Nothing needs you.');
        await click(open());
        expect(opened).toHaveBeenCalledTimes(1);
        await show({ bridge: h.bridge, page: 'home', asleep: ['billing'] });
        expect(open()!.querySelector('[data-pins-count]')!.textContent).toBe('2');
        await h.set([]);
        expect([open() !== null, q('[data-pins-count]')]).toEqual([true, null]);
        await show({ bridge: undefined, page: 'home' });
        expect(open()).toBeNull();
    });

    it('ARE READ, DONE, TAKEN OFF AND PUT BACK THERE, by the same list as in the window, with a thumb', async () => {
        const h = hosted(THREE), back = vi.fn();
        await show({ bridge: h.bridge, page: 'pinned', back });
        expect(ids()).toEqual(['answers', 'payments', 'staging']);
        expect(reader()!.getAttribute('data-pin-reader')).toBe('answers');
        await click(q('[data-pin="payments"]'));
        await click(q('[data-action="pin-off"]'));
        expect(q('[data-pin-gone]')!.textContent).toBe('Done');
        await click(q('[data-action="pin-back"]'));
        await click(q('[data-pin="staging"]'));
        await click(q('[data-action="pin-off"]'));
        expect(h.sent.filter((a) => a.kind !== 'see')).toEqual([{ kind: 'off', id: 'payments' }, { kind: 'back', id: 'payments' }, { kind: 'off', id: 'staging' }]);
        expect(q('[data-mobile="pinned"] [data-pinned]')!.closest('[class*="[&_button]:min-h-11"]')).not.toBeNull();
        await click(q('[data-mobile="pinned"] [data-action="back"]'));
        expect(back).toHaveBeenCalledTimes(1);
    });

    it('A PHONE THAT MAY ONLY LOOK reads them and has nothing to press but the list; one that dials again says so', async () => {
        const h = hosted(THREE);
        await show({ bridge: h.bridge, page: 'pinned', looking: 'You can only look.', reconnecting: true });
        expect(ids()).toHaveLength(3);
        expect([q('[data-action="pin-off"]'), h.sent, q('[data-mobile-reconnecting]') !== null]).toEqual([null, [], true]);
    });

    it('nothing pinned is said, without a button in the chat that the phone does not have', async () => {
        await show({ bridge: hosted([]).bridge, page: 'pinned' });
        expect(q('[data-pinned="empty"]')!.textContent).toBe('Nothing pinned.');
    });

    it('before the host has answered it does not say that nothing is pinned', async () => {
        await show({ bridge: { ...hosted([]).bridge, list: () => new Promise(() => {}) }, page: 'pinned' });
        expect([q('[data-pinned="empty"]'), q('[data-mobile="pinned"] [aria-busy]') !== null]).toEqual([null, true]);
    });
});
