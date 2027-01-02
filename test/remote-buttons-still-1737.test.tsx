// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BADGES, FLOWS_AWAY } from '../src/core/title-fit.js';
import type { VisitMail } from '../src/core/guest-mail.js';
import { connectEnded, overForGood, relayConnectView, YOU_LEFT } from '../src/core/relay-connect.js';
import type { AskAgentMail } from '../src/renderer/components/AgentMailButton.js';
import { FlowPills } from '../src/renderer/components/FlowPills.js';
import { RelayConnecting } from '../src/renderer/components/RelayConnecting.js';
import { TitleBar, type TitleBarProps } from '../src/renderer/components/TitleBar.js';

/**
 * THE BUTTONS OF A WINDOW ON ANOTHER MACHINE STAND STILL (Tynn #1737): a press on "Agents" fell beside it, or on Disconnect, when
 * control arrived in that moment. Here: what stands where, in which order, and what has one width. That nothing moves in a real
 * window, and that one press is enough, is scripts/remote-buttons-still-cdp.mjs.
 */
type Remote = NonNullable<TitleBarProps['remote']>;
const mail: VisitMail = { host: 'studio', refusal: null, mine: [{ id: 'a1', name: 'scout', workspace: 'lab', on: true, closed: null }], theirs: [{ name: 'atlas', workspace: 'garden', closed: null }] };
const update = { behind: false, hostBuild: '2.0.0', step: null, onUpdate: () => {} } as unknown as Remote['update'];
let el: HTMLDivElement; let root: Root;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; el = document.body.appendChild(document.createElement('div')); root = createRoot(el); });
afterEach(() => { act(() => root.unmount()); el.remove(); document.body.innerHTML = ''; });
const flush = () => act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); });
const q = (s: string) => document.querySelector<HTMLElement>(s);
const ask: AskAgentMail = async () => mail;
const draw = async (remote: Partial<Remote> = {}, more: Partial<TitleBarProps> = {}) => {
    act(() => root.render(<TitleBar route="genie://dashboard" workstation={{ name: 'station', healthy: true }} onNavigate={() => {}} onOpenPalette={() => {}}
        remote={{ host: 'studio', driver: null, driving: false, locked: false, update, agentMail: ask, onTakeControl: () => {}, onDisconnect: () => {}, ...remote }} {...more} />));
    await flush();
};
const NOBODY: Partial<Remote> = {};
const STATES: Array<[string, Partial<Remote>, string]> = [
    ['nobody drives', NOBODY, 'nobody is driving'], ['this window drives', { driving: true, driver: 'laptop' }, 'you are driving'],
    ['somebody with a long name drives', { driver: 'the workstation in the back office' }, 'the workstation in the back office is driving'],
    ['somebody took it', { driver: 'desk', lostTo: 'desk' }, 'desk took control'],
    ['looking only', { viewOnly: true }, 'view only'], ['a link that only reads', { readonly: true }, 'read only'], ['blocked there', { locked: true }, 'changes blocked'],
];
const buttons = () => [...document.querySelectorAll('[data-remote-badge] button')].map((b) => b.getAttribute('data-action')).filter((a) => a !== 'take-control');

describe('the badge of the other machine', () => {
    it('stands at the end of the bar, whatever else is there, and Disconnect is the last of it', async () => {
        for (const more of [{}, { outside: { exchanges: [{ id: 'e1', from: 'a', to: 'b', at: 1 }], onOpen: () => {} } as never }, { update: { phase: 'ready', label: 'Update', action: 'update-install' } as never }, { workstation: null as never }] as Array<Partial<TitleBarProps>>) {
            await draw({}, more);
            const end = q('[data-title-end]')!;
            expect(end.lastElementChild).toBe(q('[data-remote-badge]'));
            expect([...end.querySelectorAll('button')].at(-1)).toBe(q('[data-action="disconnect-host"]'));
        }
    });
    it.each(STATES)('%s: the same buttons in the same order, and only the place for control differs', async (_what, remote, words) => {
        await draw();
        const before = ['[data-action="host-menu"]', '[data-action="agent-mail"]', '[data-remote-control]', '[data-action="disconnect-host"]'].map(q);
        expect(before).not.toContain(null);
        await draw(remote);
        expect(['[data-action="host-menu"]', '[data-action="agent-mail"]', '[data-remote-control]', '[data-action="disconnect-host"]'].map(q)).toEqual(before);
        expect(buttons()).toEqual(['host-menu', 'agent-mail', 'disconnect-host']);
        expect(document.querySelectorAll('[data-remote-says]')).toHaveLength(1);
        expect(q('[data-remote-says]')!.textContent).toBe(words);
        // One width, whatever stands in it, and it never gives way.
        expect(q('[data-remote-control]')!.className.split(' ')).toEqual(expect.arrayContaining(['w-[88px]', 'shrink-0']));
        // Disconnect has fewer words by the window's width alone; Agents has room for its count from the start.
        expect(q('[data-action="disconnect-host"]')!.textContent).toBe('Disconnect');
        expect(q('[data-action="agent-mail"]')!.className.split(' ')).toContain('min-w-[68px]');
        // What may be long stands left of every button, and is cut.
        const says = q('[data-remote-says]')!;
        if (!q('[data-remote-control]')!.contains(says)) {
            expect(says.compareDocumentPosition(q('[data-action="host-menu"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            expect(says.className.split(' ')).toContain('truncate');
        }
        // The words of the narrow bar leave nothing beside another button that could change its width.
        for (const at of ['[data-action="agent-mail"]', '[data-remote-control]', '[data-action="disconnect-host"]']) expect(q(at)!.outerHTML).not.toContain('data-tight');
    });
    it('a button of it is as wide as it will be at once: only its colour takes time', async () => {
        await draw(STATES.find(([what]) => what === 'nobody drives')![1]);
        const buttons = [...document.querySelectorAll('[data-remote-badge] button')];
        expect(buttons.length).toBeGreaterThan(2);
        for (const b of buttons) expect([b.getAttribute('data-action'), b.className.split(' ').filter((c) => c.startsWith('transition'))]).toEqual([b.getAttribute('data-action'), ['transition-colors']]);
    });
    it('has one width, whoever has control and however full the bar is, so nothing left of it moves', async () => {
        await draw();
        const seen = () => `${q('[data-remote-badge]')!.className} ${q('[data-remote-badge]')!.style.width}`, was = seen();
        expect(was.split(' ')).toEqual(expect.arrayContaining(['shrink-0', `${BADGES[0].width}px`]));
        for (const [what, remote] of STATES) {
            await draw(remote);
            expect(seen(), what).toBe(was);
            expect(q('[data-remote-badge]')!.outerHTML, what).not.toContain('data-tight');
        }
    });
    it('what comes and goes at the right end stands before the buttons that stay', async () => {
        await draw({}, { outside: { exchanges: [{ id: 'e1', from: 'a', to: 'b', at: 1 }], onOpen: () => {} } as never });
        expect(q('[data-workstation-health]')!.className.split(' ')).toContain('order-first');
        // What comes from outside has the room of the name, which is there without it too.
        expect([q('[data-title-end] [data-title-outside]'), q('[data-title-name-room] [data-title-outside]') !== null]).toEqual([null, true]);
        // CONTROL: on its own machine the bar keeps its order.
        await draw({}, { remote: null, outside: { exchanges: [{ id: 'e1', from: 'a', to: 'b', at: 1 }], onOpen: () => {} } as never });
        expect([q('[data-workstation-health]')!.className.includes('order-first'), q('[data-title-end] [data-title-outside]') !== null]).toEqual([false, true]);
    });
    it('control is offered where there is some to take, and nowhere else', async () => {
        for (const [what, remote] of STATES) {
            await draw(remote);
            expect(q('[data-action="take-control"]') !== null, what).toBe(['nobody drives', 'somebody with a long name drives', 'somebody took it'].includes(what));
        }
    });
});

describe('the icons at the left', () => {
    const icons = () => [...q('[data-title-icons]')!.children].map((e) => (e.querySelector('button') ?? e).getAttribute('data-system-icon') ?? (e.querySelector('button') ?? e).getAttribute('data-action') ?? (e.hasAttribute('data-icon-room') ? 'room' : 'icon'));
    const more = { dnd: { view: { on: false, label: 'Do not disturb', tooltip: 'Do not disturb', icon: 'bell' } as never, onToggle: () => {} }, inbox: { unread: 2, open: false, onToggle: () => {} }, share: { onShare: () => {} }, version: '2.0.0', onOpenWhatsNew: () => {} };
    it('an icon that is not there, or not yet, leaves its room, and no other moves', async () => {
        await draw({}, more);
        const all = icons();
        expect(all.slice(-3)).toEqual(['DoNotDisturb', 'AgentInbox', 'share-workstation']);
        await draw({ viewOnly: true }, { ...more, dnd: undefined, inbox: undefined });
        expect(icons()).toEqual([...all.slice(0, -3), 'room', 'room', 'share-workstation']);
        // CONTROL: a window of one workspace has none of them, and no room for them.
        await draw({}, { scopedHome: 'genie://workspace/lab' });
        expect(document.querySelectorAll('[data-icon-room]')).toHaveLength(0);
    });
    it('the name of Genie stands at the same place where it opens nothing, and the version keeps its room while an update is due', async () => {
        await draw({}, more);
        const beside = () => { const word = q('[data-title-word]')!; return (word.closest('button') ?? word.parentElement!).className.split(' ').filter((c) => /^(-?m[lxr]?-|gap-|p[xylr]?-|border)/.test(c)).sort(); };
        const was = beside();
        expect(was).toEqual(['-ml-1.5', 'gap-2', 'px-1', 'py-0.5']);
        await draw({ viewOnly: true }, { ...more, onOpenWhatsNew: undefined });
        expect(beside()).toEqual(was);
        expect(q('[data-title-word]')!.closest('button')).toBeNull();
        await draw({}, { ...more, update: { phase: 'available', label: 'An update', action: 'update-download', version: '2.1.0' } as never });
        expect(q('[data-running-version]')).toBeNull();
        expect(q('[data-version-room]')!.className.split(' ')).toContain('invisible');
        // Not known yet: its room is there, as wide.
        await draw({}, { ...more, version: null });
        expect(q('[data-version-room]')!.className.split(' ')).toEqual(expect.arrayContaining(['w-[84px]', 'invisible']));
    });
});

describe('Agents, before its first answer', () => {
    it('stands there before it can be asked, opens at once, and stays open when the answer comes', async () => {
        await draw({ agentMail: null });
        const button = q('[data-action="agent-mail"]')!;
        act(() => button.click());
        expect(q('[data-agent-mail]')!.textContent).toContain('Reading');
        let answer!: (m: VisitMail) => void;
        const slow: AskAgentMail = () => new Promise((r) => { answer = r; });
        await draw({ agentMail: slow, driving: true });
        expect(q('[data-action="agent-mail"]')).toBe(button);
        expect(q('[data-agent-mail]')!.textContent).toContain('Reading');
        await act(async () => { answer(mail); });
        await flush();
        expect(q('[data-agent-mail-theirs="atlas@garden"]')).not.toBeNull();
        expect(button.textContent).toBe('Agents 1');
    });
    it('the first answer does not come: the panel says why', async () => {
        await draw({ agentMail: async () => { throw new Error('studio did not answer'); } });
        act(() => q('[data-action="agent-mail"]')!.click());
        await flush();
        expect(q('[data-agent-mail] [role="alert"]')!.textContent).toBe('studio did not answer');
    });
});

describe('the running flows of another machine', () => {
    const flow = (id: string) => ({ flowId: id, name: `Flow ${id}`, workspaceId: 'w1', at: new Date(0).toISOString() });
    const bar = (live: string[], may: object = { onOpen: () => {}, onStop: () => {} }) => ({ flows: { live: live.map(flow), ended: [], now: 0, ...may } as never });
    const drawn = () => [q('[data-flow-pills]')!.style.width, ...[...q('[data-flow-pills]')!.children].map((e) => [...e.children].length || 1)];
    it('the flow, its Stop and "+N" have each their place, whether it may be stopped and whether there are more', async () => {
        await draw({}, bar(['a', 'b']));
        const was = drawn();
        expect(was[0]).toBe(`${FLOWS_AWAY}px`);
        expect(q('[data-flow-stop-place] [data-flow-stop]')).not.toBeNull();
        await draw({ viewOnly: true }, bar(['a', 'b'], {}));
        expect([drawn(), q('[data-flow-stop]'), q('[data-flow-stop-place]') !== null]).toEqual([was, null, true]);
        await draw({}, bar(['a']));
        expect([q('[data-flow-more]'), q('[data-flow-more-place]') !== null]).toEqual([null, true]);
    });
    it('the name of a flow is cut in its pill, here and on its own machine', async () => {
        for (const more of [{}, { remote: null }]) {
            await draw({}, { ...bar(['a']), ...more });
            // The button's own wrapper takes no part: with one the name ran over what stands beside it.
            expect(q('[data-flow-pill] .truncate')!.parentElement!.className.split(' ').includes('contents') || q('[data-flow-pill] .truncate')!.parentElement === q('[data-flow-pill]')).toBe(true);
        }
    });
    it('no room for one: all of them behind one button, each with its Stop', async () => {
        const went: string[] = [];
        await act(async () => { root.render(<FlowPills live={['a', 'b'].map(flow)} ended={[]} now={0} away={30} onOpen={() => {}} onStop={(id) => { went.push(id); }} />); });
        expect([q('[data-flow-pill]'), q('[data-flow-stop]')]).toEqual([null, null]);
        const one = q('[data-flow-more="2"]')!;
        expect(one.getAttribute('aria-label')).toBe('2 flows · running');
        await act(async () => { one.click(); await new Promise((r) => setTimeout(r, 60)); });
        const stops = [...q('[aria-label="Running flows"][role="dialog"]')!.querySelectorAll<HTMLElement>('[data-flow-stop]')];
        expect(stops.map((s) => s.getAttribute('data-flow-stop')).sort()).toEqual(['a', 'b']);
        act(() => stops[0]!.click()); await flush();
        expect(went).toHaveLength(1);
    });
    it('the others open from "+N" with their Stop, the focus goes to them and comes back', async () => {
        const stopped: string[] = [];
        await draw({}, { flows: { live: [flow('a'), flow('b'), flow('c')], ended: [], now: 0, onOpen: () => {}, onStop: (id: string) => { stopped.push(id); } } as never });
        const plus = q('[data-flow-more="2"]')!;
        expect(document.querySelectorAll('[data-flow-stop]')).toHaveLength(1);
        plus.focus(); act(() => plus.click());
        await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
        const list = q('[aria-label="More running flows"]')!;
        expect(list.contains(document.activeElement)).toBe(true);
        const stops = [...list.querySelectorAll<HTMLElement>('[data-flow-stop]')];
        expect(stops).toHaveLength(2);
        act(() => stops[1]!.click()); await flush();
        expect(stopped).toEqual([stops[1]!.getAttribute('data-flow-stop')]);
        act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); }); await flush();
        expect(q('[aria-label="More running flows"]')).toBeNull();
        expect(document.activeElement).toBe(plus);
    });
});

describe('after a pressed Disconnect', () => {
    const show = (state: Parameters<typeof RelayConnecting>[0]['state'], onRetry = () => {}) => act(() => root.render(<RelayConnecting name="studio" state={state} onRetry={onRetry} />));
    it('the window says that the person did it, and connects again when asked to', () => {
        let asked = 0;
        show(YOU_LEFT, () => { asked += 1; });
        expect(el.textContent).toBe('You disconnected from studioConnect again');
        expect(el.querySelector('[data-status="failed"]')).toBeNull();
        // Disconnect had the focus and is gone.
        expect(document.activeElement).toBe(el.querySelector('[data-action="retry-connect"]'));
        act(() => el.querySelector<HTMLElement>('[data-action="retry-connect"]')!.click());
        expect(asked).toBe(1);
        expect(YOU_LEFT.kind === 'failed' && overForGood(YOU_LEFT.reason)).toBe(false);
    });
    it('CONTROL: a connection that dropped is said as before', () => {
        show(connectEnded('The connection dropped.'));
        expect(el.textContent).toContain('The connection dropped.');
        expect(el.textContent).toContain('Retry');
        expect(relayConnectView('studio', connectEnded('The connection dropped.')).steps).toHaveLength(3);
    });
});
