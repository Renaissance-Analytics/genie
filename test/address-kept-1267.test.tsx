// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addressOf, routeOfAddress, type AddressContext } from '../src/core/address.js';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { parseRoute } from '../src/core/route.js';
import type { WorkspacePulse } from '../src/core/view-requests.js';
import { App } from '../src/renderer/App.js';
import { EMPTY_SNAPSHOT, NO_FEATURES, NO_FILES, NO_TERMINALS, NO_UPDATES, type AgentDetail, type GenieBridge, type GenieSnapshot } from '../src/renderer/bridge.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { routeFor, useAddressBack, useAddressQualifier } from '../src/renderer/window-address.js';

/**
 * GENIE NEVER PUTS ANOTHER PAGE OVER THE ONE A PERSON JUST ASKED FOR (Tynn #1267; as #1023 and #1261 for two other places). A window
 * hears of a new address a task after it was asked for. Whatever replaces the address in between has to look at where the window is
 * now, not at the page it last drew. The real App here, over a host whose answers this test holds; the address is what the person ends on.
 */
registerAppIcons();
// A page of an earlier version: this one cannot show Knowledge.
vi.mock('../src/renderer/bridge.js', async (real) => {
    const its = await real<typeof import('../src/renderer/bridge.js')>();
    return { ...its, SERVABLE: its.SERVABLE.filter((surface) => surface !== 'knowledge') };
});

// A flow's editor is a canvas of its own; here only what the App does once it has saved a new flow.
const editor = vi.hoisted(() => ({ saved: (_id: string): void => {} }));
vi.mock('../src/renderer/components/FlowEditorWindow.js', async (real) => ({
    ...(await real<typeof import('../src/renderer/components/FlowEditorWindow.js')>()),
    FlowEditorWindow: ({ onSaved }: { onSaved?: (id: string) => void }) => { editor.saved = onSaved ?? (() => {}); return null; },
}));

const WS = 'ws_1', ATLAS = `agent_${'a'.repeat(32)}`, OS = `agent_${'0'.repeat(32)}`;
const row = { id: ATLAS, name: 'atlas', provider: 'claude', workspaceId: WS, fidelity: 'declared', state: 'idle', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null } as AgentRow;
const estate: GenieSnapshot = { ...EMPTY_SNAPSHOT, workstation: { name: 'desk', healthy: true }, workspaces: [{ id: WS, path: '/w', name: 'orbit-api' }] as never, agents: [row] };
const desk: AddressContext = { workstation: 'desk', workspaces: [{ id: WS, path: '/w', name: 'orbit-api' }], agents: [row] };
const HOME = `genie://workspace/${WS}`;
const detailOf = (id: string, name: string) => ({ agent: { id, name, provider: 'claude', fidelity: 'declared', cwd: '/w' }, session: null, rows: [], turns: 0, cost: null, refusal: null }) as unknown as AgentDetail;
/** A listener that hears nothing, a call nobody answers. */
const quiet = <T extends object>(over: object = {}): T => new Proxy(over, {
    get: (had, name) => name in had ? (had as Record<PropertyKey, unknown>)[name] : typeof name === 'symbol' || name === 'then' ? undefined : /^(on[A-Z]|subscribe)/.test(name) ? () => () => {} : () => new Promise(() => {}),
}) as T;

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root, page: HTMLDivElement;
/** While held, the window has not heard of a new address yet, as in the task after a press. */
let held: boolean;
const hold = (event: Event) => { if (held) event.stopImmediatePropagation(); };
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; held = false; window.addEventListener('hashchange', hold, true); page = document.createElement('div'); document.body.appendChild(page); root = createRoot(page); });
afterEach(() => { act(() => root.unmount()); page.remove(); window.removeEventListener('hashchange', hold, true); window.location.hash = ''; });
const settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
/** The person asks for a page; the window hears of it at `heard()`. */
const ask = (address: string) => { held = true; window.location.hash = `#${address}`; };
const heard = async () => { held = false; await act(async () => { window.dispatchEvent(new Event('hashchange')); }); await settle(); };
const hash = () => window.location.hash.slice(1);
/** The page the window's address names, whichever of its forms it is in. */
const at = () => parseRoute(routeOfAddress(hash(), desk) ?? hash());

/** The App at `address` over a host that has not listed its workspaces yet. `listed` sends the list, `pulse` what an agent did there. */
async function open(address: string) {
    let list!: (s: GenieSnapshot) => void, onPulse: (p: WorkspacePulse) => void = () => {};
    const details: { readonly id: string; readonly answer: (d: AgentDetail) => void }[] = [];
    const first = new Promise<GenieSnapshot>((ok) => { list = ok; });
    const bridge = {
        snapshot: () => first, subscribe: () => () => {}, onWorkspacePulse: (hear: typeof onPulse) => { onPulse = hear; return () => {}; },
        agentDetail: (id: string) => new Promise<AgentDetail>((answer) => { details.push({ id, answer }); }), subscribeAgent: () => () => {},
        workspaces: quiet(), agents: quiet(), files: NO_FILES, terminals: NO_TERMINALS, updates: NO_UPDATES, features: NO_FEATURES,
    } as unknown as GenieBridge;
    window.location.hash = `#${address}`;
    await act(async () => { root.render(<App bridge={bridge} />); });
    await settle();
    return {
        listed: async () => { await act(async () => { list(estate); }); await settle(); },
        pulse: (file: string) => act(async () => { onPulse({ workspaceId: WS, reason: 'openFileForUser', file, line: null }); }),
        detail: async (asked: string, d: AgentDetail) => { await act(async () => { for (const read of details) if (read.id === asked) read.answer(d); }); await settle(); },
    };
}

describe('arriving at a workspace where an agent opened a file', () => {
    it('CONTROL: the file is opened there', async () => {
        const w = await open(addressOf(HOME, desk));
        await w.pulse('notes.md');
        await w.listed();
        await heard();
        expect(at()).toMatchObject({ surface: 'workspace', workspaceId: WS, panel: 'files', file: 'notes.md' });
    });

    it('Settings, asked for in that moment, stay; the file still waits, and is opened on the next arrival', async () => {
        const w = await open(addressOf(HOME, desk));
        await w.pulse('notes.md');
        ask('genie://settings');
        await w.listed();
        expect(at()).toMatchObject({ surface: 'settings' });
        await heard();
        expect(at()).toMatchObject({ surface: 'settings' });
        window.location.hash = `#${addressOf(HOME, desk)}`;
        await heard();
        expect(at()).toMatchObject({ surface: 'workspace', workspaceId: WS, file: 'notes.md' });
    });

    it('the workspace’s own Settings, asked for in that moment, stay, with the file beside them', async () => {
        const w = await open(addressOf(HOME, desk));
        await w.pulse('notes.md');
        ask(`${HOME}?view=settings`);
        await w.listed();
        await heard();
        expect(at()).toMatchObject({ surface: 'workspace', workspaceId: WS, view: 'settings', file: 'notes.md' });
    });

    it.each([[null], ['notes.md']])('the row of the workspace on the screen, pressed after Settings before the window went there, is where it ends (what waits there: %s)', async (file) => {
        const w = await open(addressOf(HOME, desk));
        await w.listed();
        expect(at()).toMatchObject({ surface: 'workspace', workspaceId: WS });
        if (file !== null) await w.pulse(file);
        ask('genie://settings');
        await act(async () => { page.querySelector<HTMLElement>(`[data-nav="${HOME}"]`)!.click(); });
        await heard();
        expect(at()).toMatchObject({ surface: 'workspace', workspaceId: WS, file });
    });

    it('CONTROL: that row pressed with nothing else asked for opens what an agent opened there since', async () => {
        const w = await open(addressOf(HOME, desk));
        await w.listed();
        await w.pulse('notes.md');
        await act(async () => { page.querySelector<HTMLElement>(`[data-nav="${HOME}"]`)!.click(); });
        await heard();
        expect(at()).toMatchObject({ surface: 'workspace', workspaceId: WS, file: 'notes.md' });
    });
});

describe('back on this machine after a disconnect', () => {
    const host: AddressContext = { workstation: 'far', workspaces: [{ id: 'ws_far', name: 'work', path: '/f' }], agents: [] };
    const THERE = 'genie://far/settings/remote';
    /** The window as App runs it: the qualifier first, then the way back. `qualify` false: the way back by itself. */
    function Window({ ctx, connected, qualify, bound = false }: { ctx: AddressContext; connected: boolean; qualify: boolean; bound?: boolean }) {
        useAddressQualifier(THERE, addressOf(routeFor(THERE, ctx), ctx), qualify ? ctx : null);
        useAddressBack(THERE, { connected, host: connected ? 'far' : null, bound }, ctx.workstation);
        return null;
    }
    const leave = (asked: string | null, qualify: boolean, bound = false) => {
        window.location.hash = `#${THERE}`;
        act(() => root.render(<Window ctx={host} connected qualify={qualify} bound={bound} />));
        // Disconnected; the window still shows what it read of the host until its own list comes.
        act(() => root.render(<Window ctx={host} connected={false} qualify={qualify} bound={bound} />));
        expect(hash()).toBe(THERE);
        if (asked !== null) ask(asked);
        act(() => root.render(<Window ctx={desk} connected={false} qualify={qualify} bound={bound} />));
        return hash();
    };

    it.each([true, false])('CONTROL: the same page, on this machine (qualified first: %s)', (qualify) => { expect(leave(null, qualify)).toBe('genie://desk/settings/remote'); });
    it.each([true, false])('Hosting, asked for in that moment, stays (qualified first: %s)', (qualify) => { expect(leave('genie://far/hosting', qualify)).toBe('genie://desk/hosting'); });
    it('a page of this machine asked for in that moment stays', () => { expect(leave('genie://desk/hosting', true)).toBe('genie://desk/hosting'); });
    it('CONTROL: a window bound to the host waits for it', () => { expect(leave(null, false, true)).toBe(THERE); });
});

describe('a page this version cannot show', () => {
    it('CONTROL: goes to the Dashboard', async () => {
        const w = await open('genie://desk/knowledge');
        await w.listed();
        await heard();
        expect(at()).toMatchObject({ surface: 'dashboard' });
    });

    it('Settings, asked for in that moment, stay', async () => {
        const w = await open('genie://desk/knowledge');
        ask('genie://settings');
        await w.listed();
        expect(at()).toMatchObject({ surface: 'settings' });
        await heard();
        expect(at()).toMatchObject({ surface: 'settings' });
    });
});

describe('an agent opened by its name', () => {
    it('CONTROL: its address gets its id', async () => {
        const w = await open('genie://agent/genie');
        await w.detail('genie', detailOf(OS, 'genie'));
        expect(at()).toMatchObject({ surface: 'agent', agentId: OS });
    });

    it('another agent, asked for as the first one was read, stays', async () => {
        const w = await open('genie://agent/genie');
        ask(`genie://agent/${ATLAS}`);
        await w.detail('genie', detailOf(OS, 'genie'));
        expect(at()).toMatchObject({ surface: 'agent', agentId: ATLAS });
        await heard();
        expect(at()).toMatchObject({ surface: 'agent', agentId: ATLAS });
    });
});

describe('a new flow, saved', () => {
    it('CONTROL: its window is on that flow', async () => {
        const w = await open('genie://flow/new');
        await w.listed();
        act(() => editor.saved('nightly'));
        expect(at()).toMatchObject({ surface: 'flow', flowId: 'nightly' });
    });

    it('another page, asked for while it was saved, stays', async () => {
        const w = await open('genie://flow/new');
        await w.listed();
        ask('genie://settings');
        act(() => editor.saved('nightly'));
        expect(at()).toMatchObject({ surface: 'settings' });
    });
});

it('a window with no address is on the Dashboard', async () => {
    await open('');
    expect(at()).toMatchObject({ surface: 'dashboard' });
    expect(hash()).not.toBe('');
});
