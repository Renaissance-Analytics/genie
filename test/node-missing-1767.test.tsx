// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addressOf, routeOfAddress } from '../src/core/address.js';
import { formatRoute, parseRoute } from '../src/core/route.js';
import { hostSignIns } from '../src/main/host-sign-ins.js';
import { ToolchainSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { TakeOverNotice } from '../src/renderer/components/TakeOverNotice.js';
import { EMPTY_FEATURES, type FeatureData } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { useTakeOvers, type TakeOverAsk, type TakeOverPorts } from '../src/renderer/use-take-overs.js';

/** NODE.JS IS MISSING (Tynn #1767): where a Take Over or a sign-in did not open for it, one press leads to where Genie installs it, and another asks again. */
registerAppIcons();
const WHY = 'Take Over did not open: Codex needs Node.js, and Genie found none on this computer. Install Node.js, then try again.';
const NODE_CARD = 'genie://settings/toolchain?tool=node';
let box: HTMLDivElement, root: Root;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.appendChild(box); root = createRoot(box); });
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });
const q = (s: string) => document.body.querySelector<HTMLButtonElement>(s);
const press = (s: string) => act(async () => { q(s)!.click(); });

describe('the line under the title bar', () => {
    const went = vi.fn(), signIn = vi.fn(async (_id: string): Promise<unknown> => undefined);
    let hook: ReturnType<typeof useTakeOvers>;
    function Notices({ ports }: { ports: TakeOverPorts }) {
        hook = useTakeOvers(ports);
        return <>{hook.asks.map((ask) => <TakeOverNotice key={ask.agentId} ask={ask} name="atlas" onAgain={hook.start} onSignIn={signIn} onNavigate={went} onClose={hook.dismiss} />)}</>;
    }
    const draw = (ports: Partial<TakeOverPorts>) => act(async () => { root.render(<Notices ports={{ ask: async () => ({ ok: false, reason: WHY, needs: 'node' }), opened: () => {}, saidElsewhere: () => false, ...ports }} />); });
    beforeEach(() => { went.mockClear(); signIn.mockClear(); });

    it('a Take Over: to the Toolchain at Node.js; the line stays, and asks again from there', async () => {
        const answers = [{ ok: false as const, reason: WHY, needs: 'node' as const }, { ok: true as const, terminalId: 't1' }], opened = vi.fn();
        await draw({ ask: async () => answers.shift()!, opened });
        await act(async () => { hook.start('agent_1'); });
        await press('[data-action="take-over-toolchain"]');
        expect(went).toHaveBeenCalledWith(NODE_CARD);
        expect(q('[data-take-over-notice="refused"]')!.textContent).toContain(WHY);
        await press('[data-action="take-over-again"]');
        expect([opened.mock.calls.length, q('[data-take-over-notice]')]).toEqual([1, null]);
    });
    it('CONTROL: refused for anything else, it offers no Toolchain', async () => {
        await draw({ ask: async () => ({ ok: false, reason: 'No folder.' }) });
        await act(async () => { hook.start('agent_1'); });
        expect([q('[data-take-over-notice="refused"]') !== null, q('[data-action="take-over-toolchain"]')]).toEqual([true, null]);
    });
    it('a window on another machine, which says refusals elsewhere, says this one here: there is its button', async () => {
        await draw({ saidElsewhere: () => true });
        await act(async () => { hook.start('agent_1'); });
        expect(q('[data-action="take-over-toolchain"]')).not.toBeNull();
    });
    it('a sign-in: the same line, and Try again is the sign-in, not a Take Over', async () => {
        const ask = vi.fn(async () => ({ ok: true as const, terminalId: 't1' }));
        await draw({ ask });
        await act(async () => { hook.signInNeeds('agent_1', 'The Codex login could not start', 'node'); });
        await press('[data-action="take-over-toolchain"]');
        expect(went).toHaveBeenCalledWith(NODE_CARD);
        signIn.mockResolvedValueOnce({ ok: true });
        await press('[data-action="sign-in-again"]');
        expect([signIn.mock.calls, ask.mock.calls.length, q('[data-take-over-notice]')]).toEqual([[['agent_1']], 0, null]);
    });
});

it('once Genie has installed one, the line says that, and no more that none was found; refused again, it says why', async () => {
    const draw = (nodes: number | undefined, ask: TakeOverAsk) => act(async () => { root.render(<TakeOverNotice ask={ask} nodes={nodes} name="atlas" onAgain={() => {}} onNavigate={() => {}} />); });
    const words = () => q('[data-take-over-words]')!.textContent, first: TakeOverAsk = { agentId: 'agent_1', refused: WHY, needs: 'node' };
    await draw(1, first);
    expect(words()).toBe(`atlas: ${WHY}`);
    await draw(2, first);
    expect(words()).toBe('atlas: Node.js is installed now. Try again.');
    expect(q('[data-action="take-over-again"]')).not.toBeNull();
    await draw(2, { ...first });
    expect(words()).toBe(`atlas: ${WHY}`);
    await draw(3, { agentId: 'agent_1', refused: 'No folder.' });
    expect(words()).toBe('atlas: No folder.');
    // How many there are is not known at first: the first number it hears is no install.
    const early = { ...first };
    await draw(undefined, early);
    await draw(1, early);
    expect([words(), q('[data-take-over-there]')]).toEqual([`atlas: ${WHY}`, null]);
    await draw(2, early);
    expect([words(), q('[data-take-over-there]') !== null]).toEqual(['atlas: Node.js is installed now. Try again.', true]);
});

it('the answer of a sign-in to the window keeps what is missing', async () => {
    const signIns = hostSignIns({ login: () => ({ ok: false, reason: 'x', needs: 'node' }), providerOf: () => 'codex', cancel: () => {}, openWindow: () => true });
    expect(await signIns.providerLogin('agent_1')).toEqual({ ok: false, reason: 'x', needs: 'node' });
});

describe('the Toolchain opens at it', () => {
    it('its address names the tool, and an address without one is as before', () => {
        expect(parseRoute(NODE_CARD)).toMatchObject({ surface: 'settings', section: 'toolchain', tool: 'node' });
        expect(formatRoute(parseRoute(NODE_CARD))).toBe(NODE_CARD);
        expect(parseRoute('genie://settings/toolchain')).not.toHaveProperty('tool');
        expect(parseRoute('genie://settings/tynn?tool=node')).not.toHaveProperty('tool');
        const ctx = { workstation: 'studio', agents: [], workspaces: [] } as never;
        expect(routeOfAddress(addressOf(NODE_CARD, ctx), ctx)).toBe(NODE_CARD);
    });
    it('on the page already: the card opens, and closed it can be asked for again', async () => {
        const went = vi.fn(), toolchain = { tools: [], node: { managed: [], available: [] } } as unknown as FeatureData['toolchain'];
        const draw = (selected?: string) => act(async () => { root.render(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain }} onAction={() => {}} onNavigate={went} selected={selected} />); });
        await draw();
        expect(q('[data-toolchain-panel]')).toBeNull();
        await draw('node');
        expect(q('[data-toolchain-panel="node"]')).not.toBeNull();
        await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })); });
        expect([q('[data-toolchain-panel]'), went.mock.calls[0]]).toEqual([null, ['genie://settings/toolchain']]);
    });
});
