// @vitest-environment happy-dom
/**
 * THE SAFE-MODE BANNER, AS A PERSON SEES IT (Tynn #386, #841). ONE LINE at any count: Genie stopped unexpectedly, nothing
 * was started; Start everything, Choose…, Leave safe mode, and the crash report as a quiet action. What was running is in
 * the Choose dialog, by workspace. Every action shows progress, then its result; a failure stays, with its reason and Retry.
 *
 * Interaction is a claim about a live DOM, so this file renders in happy-dom.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SafeModeView } from '../src/core/safe-mode.js';
import type { SafeModeEstate, StartAnswer } from '../src/core/safe-mode-start.js';
import { SafeModeBanner } from '../src/renderer/components/SafeModeBanner.js';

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
    document.body.innerHTML = '';
});

type Kind = 'agent' | 'process' | 'site';
const AT = Date.UTC(2026, 10, 6, 23, 12, 0);
const view = (over: Partial<SafeModeView> = {}): SafeModeView => ({
    active: true, at: AT, cause: 'unknown', crashLoop: false,
    agents: ['agent_a', 'agent_b'],
    processes: [{ id: 'proc_1', name: 'queue worker' }],
    sites: [{ id: 'site_shop', name: 'shop.gen' }],
    ...over,
});
const LEFT: SafeModeView = { active: false, at: null, cause: 'unknown', crashLoop: false, agents: [], processes: [], sites: [] };
const estate = (over: Partial<SafeModeEstate> = {}): SafeModeEstate => ({
    workspaces: [{ id: 'ws_a', name: 'atlas' }, { id: 'ws_b', name: 'borealis' }],
    agents: [{ id: 'agent_a', name: 'scout', workspaceId: 'ws_a', state: 'stopped', reason: null }, { id: 'agent_b', name: 'keeper', workspaceId: 'ws_b', state: 'stopped', reason: null }],
    processes: [{ id: 'proc_1', name: 'queue worker', workspaceId: 'ws_a', state: 'stopped' }],
    sites: [{ id: 'site_shop', host: 'shop.gen', workspaceId: 'ws_b', state: 'stopped', problem: null }],
    agentsRead: true,
    ...over,
});
const many = (count: number) => {
    const agents = Array.from({ length: count }, (_, n) => ({ id: `ag_${n}`, name: `helper-${n}`, workspaceId: `w_${n % 15}`, state: 'stopped' as const, reason: null }));
    return { view: view({ agents: agents.map((a) => a.id) }), estate: estate({ agents, workspaces: Array.from({ length: 15 }, (_, n) => ({ id: `w_${n}`, name: `space-${n}` })) }) };
};

const q = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T | null;
const banner = () => host.querySelector('[data-safe-mode]') as HTMLElement | null;
const button = (action: string) => q<HTMLButtonElement>(`[data-action="${action}"]`);
const startButton = (kind: Kind, id: string) => q<HTMLButtonElement>(`[data-action="safe-mode-start"][data-kind="${kind}"][data-id="${id}"]`);
const outcome = (key: string) => q(`[data-safe-mode-outcome="${key}"]`);
const flush = async () => { await act(async () => { for (let i = 0; i < 60; i += 1) await Promise.resolve(); }); };
const press = async (b: HTMLButtonElement | null) => { expect(b).not.toBeNull(); act(() => b!.click()); await flush(); };

function deferred() {
    let settle: (a: StartAnswer) => void = () => {};
    const promise = new Promise<StartAnswer>((r) => { settle = r; });
    return { promise, settle };
}

type Handlers = { start?: (kind: Kind, id: string) => Promise<StartAnswer>; leave?: () => Promise<StartAnswer>; estate?: SafeModeEstate };
function render(v: SafeModeView, handlers: Handlers = {}) {
    const start = vi.fn<(kind: Kind, id: string) => Promise<StartAnswer>>(handlers.start ?? (async () => ({ ok: true })));
    const leave = vi.fn<() => Promise<StartAnswer>>(handlers.leave ?? (async () => ({ ok: true })));
    // No clock runs in these tests; a start with no answer never reaches its limit.
    const sleep = (_ms: number, why: string) => (why === 'limit' ? new Promise<void>(() => {}) : Promise.resolve());
    const again = (next: SafeModeView, e: SafeModeEstate = handlers.estate ?? estate()) => act(() => root.render(<SafeModeBanner view={next} estate={e} clock={() => '11:12 PM'} sleep={sleep} onStart={start} onLeave={leave} />));
    again(v);
    return { start, leave, again };
}

describe('the banner is one line', () => {
    it('says when and that nothing was started, with its three actions, and draws no item at 4 or at 70', () => {
        render(view());
        expect(banner()!.textContent).toContain('Genie stopped unexpectedly at 11:12 PM. Nothing was started.');
        expect(button('safe-mode-start-all')!.textContent).toBe('Start everything');
        expect(button('safe-mode-choose')!.textContent).toBe('Choose…');
        expect(button('safe-mode-leave')!.textContent).toBe('Leave safe mode');
        const few = banner()!.querySelectorAll('button').length;
        act(() => root.unmount());
        root = createRoot(host);
        const lots = many(70);
        render(lots.view, { estate: lots.estate });
        expect(banner()!.querySelectorAll('button')).toHaveLength(few);
        expect(document.querySelectorAll('[data-action="safe-mode-start"]')).toHaveLength(0);
        expect(banner()!.textContent).not.toContain('helper-');
    });

    it('nothing at all out of safe mode', () => {
        render(LEFT);
        expect(banner()).toBeNull();
    });

    it('with nothing that was running there is only Leave', () => {
        render(view({ agents: [], processes: [], sites: [] }));
        expect(button('safe-mode-start-all')).toBeNull();
        expect(button('safe-mode-choose')).toBeNull();
        expect(button('safe-mode-leave')).not.toBeNull();
    });
});

describe('Start everything', () => {
    it('starts exactly what was running, counts as it goes, says the result, and leaves safe mode', async () => {
        const answers: Array<ReturnType<typeof deferred>> = [];
        const r = render(view(), { start: () => { const d = deferred(); answers.push(d); return d.promise; } });
        await press(button('safe-mode-start-all'));
        expect(banner()!.textContent).toContain('Starting 3 of 4');
        expect(button('safe-mode-start-all'), 'no second Start everything while it runs').toBeNull();
        expect(button('safe-mode-stop')).not.toBeNull();
        expect(r.leave).not.toHaveBeenCalled();
        for (let i = 0; i < 4; i += 1) { answers[i]!.settle({ ok: true }); await flush(); }
        expect(r.start.mock.calls.map((c) => c.join(':')).sort()).toEqual(['agent:agent_a', 'agent:agent_b', 'process:proc_1', 'site:site_shop']);
        expect(r.leave).toHaveBeenCalledTimes(1);
        // The host's view goes; the result stays to be read, and can be dismissed.
        r.again(LEFT);
        expect(banner()!.textContent).toContain('4 started');
        await press(button('safe-mode-dismiss'));
        expect(banner()).toBeNull();
    });

    it('a failure is never hidden: counted on the line, listed with its reason and Retry, and safe mode stays', async () => {
        let port = false;
        const r = render(view(), { start: async (_k, id) => (id === 'site_shop' && !port ? { ok: false, reason: 'port 5173 is in use' } : { ok: true }) });
        await press(button('safe-mode-start-all'));
        expect(banner()!.textContent).toContain('3 started, 1 not started');
        expect(r.leave).not.toHaveBeenCalled();
        await press(button('safe-mode-failures'));
        expect(outcome('site:site_shop')!.textContent).toContain('port 5173 is in use');
        expect(startButton('site', 'site_shop')!.textContent).toBe('Retry');
        expect(startButton('agent', 'agent_a'), 'only what failed is listed').toBeNull();
        expect(button('safe-mode-start-group'), 'one thing in a workspace: its own Retry is enough').toBeNull();
        port = true;
        await press(startButton('site', 'site_shop'));
        expect(outcome('site:site_shop')!.textContent).toBe('Started');
        expect(banner()!.textContent).toContain('4 started');
    });

    it('Retry on the line tries only what did not start, then leaves', async () => {
        let port = false;
        const r = render(view(), { start: async (_k, id) => (id === 'site_shop' && !port ? { ok: false, reason: 'port 5173 is in use' } : { ok: true }) });
        await press(button('safe-mode-start-all'));
        port = true;
        expect(button('safe-mode-start-all')!.textContent).toBe('Retry');
        await press(button('safe-mode-start-all'));
        expect(r.start.mock.calls.filter((c) => c[1] === 'site_shop')).toHaveLength(2);
        expect(r.start).toHaveBeenCalledTimes(5);
        expect(r.leave).toHaveBeenCalledTimes(1);
    });

    it('Stop starts nothing more, says how far it got, and does not leave', async () => {
        const lots = many(20);
        const answers: Array<ReturnType<typeof deferred>> = [];
        const r = render(lots.view, { estate: lots.estate, start: () => { const d = deferred(); answers.push(d); return d.promise; } });
        await press(button('safe-mode-start-all'));
        // What the run will come to says so: a Start there would look as if it had been left out.
        await press(button('safe-mode-choose'));
        expect(outcome('agent:ag_19')!.textContent).toBe('Waiting');
        expect(startButton('agent', 'ag_19')).toBeNull();
        expect(startButton('agent', 'ag_0')!.textContent).toBe('Starting…');
        await press(button('safe-mode-stop'));
        expect(startButton('agent', 'ag_19')!.textContent, 'stopped: it can be started again').toBe('Start');
        for (const a of answers) a.settle({ ok: true });
        await flush();
        expect(r.start).toHaveBeenCalledTimes(3);
        expect(banner()!.textContent).toContain('3 of 22 started');
        expect(button('safe-mode-start-all')!.textContent).toBe('Start the rest');
        expect(r.leave).not.toHaveBeenCalled();
    });

    it('a CRASH LOOP warns before anything starts, and is not left for the person', async () => {
        const r = render(view({ crashLoop: true }));
        expect(banner()!.dataset.safeMode).toBe('crash-loop');
        expect(banner()!.textContent).toContain('Genie stopped twice within 10 minutes');
        await press(button('safe-mode-start-all'));
        expect(r.start, 'nothing before the person confirms').not.toHaveBeenCalled();
        expect(q('[data-safe-mode-confirm]')!.textContent).toContain('may make it stop again');
        await press(button('safe-mode-start-all-confirm'));
        expect(r.start).toHaveBeenCalledTimes(4);
        expect(r.leave).not.toHaveBeenCalled();
        expect(banner()!.textContent).toContain('4 started');
        expect(button('safe-mode-leave')).not.toBeNull();
    });

    it('a crash loop’s warning cancelled starts nothing', async () => {
        const r = render(view({ crashLoop: true }));
        await press(button('safe-mode-start-all'));
        await press(button('safe-mode-start-all-cancel'));
        expect(q('[data-safe-mode-confirm]')).toBeNull();
        expect(r.start).not.toHaveBeenCalled();
    });

    it('safe mode left from another window while it runs: the run goes on and its result is said', async () => {
        const answers: Array<ReturnType<typeof deferred>> = [];
        const r = render(view(), { start: () => { const d = deferred(); answers.push(d); return d.promise; } });
        await press(button('safe-mode-start-all'));
        r.again(LEFT);
        expect(banner()!.textContent).toContain('Starting 3 of 4');
        for (let i = 0; i < 4; i += 1) { answers[i]!.settle({ ok: true }); await flush(); }
        expect(r.start).toHaveBeenCalledTimes(4);
        expect(r.leave).not.toHaveBeenCalled();
        expect(banner()!.textContent).toContain('4 started');
    });
});

describe('Choose…', () => {
    it('lists what was running by workspace, each with its own Start', async () => {
        render(view());
        await press(button('safe-mode-choose'));
        const groups = [...document.querySelectorAll<HTMLElement>('[data-safe-mode-group]')];
        expect(groups.map((el) => el.dataset.safeModeGroup)).toEqual(['ws_a', 'ws_b']);
        expect(groups[0]!.textContent).toContain('atlas');
        expect(groups[0]!.querySelector('[data-kind="agent"][data-id="agent_a"]')).not.toBeNull();
        expect(groups[0]!.querySelector('[data-kind="process"][data-id="proc_1"]')).not.toBeNull();
        expect(groups[1]!.querySelector('[data-kind="site"][data-id="site_shop"]')).not.toBeNull();
    });

    it('a Start starts EXACTLY that one: progress while it runs, then Started', async () => {
        const answer = deferred();
        const r = render(view(), { start: () => answer.promise });
        await press(button('safe-mode-choose'));
        await press(startButton('agent', 'agent_b'));
        expect(r.start.mock.calls).toEqual([['agent', 'agent_b']]);
        expect(startButton('agent', 'agent_b')!.disabled).toBe(true);
        expect(startButton('agent', 'agent_b')!.textContent).toBe('Starting…');
        // CONTROL: the other rows are untouched.
        expect(startButton('agent', 'agent_a')!.disabled).toBe(false);
        answer.settle({ ok: true });
        await flush();
        expect(outcome('agent:agent_b')!.textContent).toBe('Started');
        expect(r.start).toHaveBeenCalledTimes(1);
        expect(r.leave).not.toHaveBeenCalled();
    });

    it('a workspace’s Start starts that workspace’s things only', async () => {
        const r = render(view());
        await press(button('safe-mode-choose'));
        await press(q<HTMLButtonElement>('[data-action="safe-mode-start-group"][data-workspace="ws_a"]'));
        expect(r.start.mock.calls.map((c) => c[1]).sort()).toEqual(['agent_a', 'proc_1']);
        expect(r.leave).not.toHaveBeenCalled();
    });

    it('what is started elsewhere shows as started here, and Start everything leaves it alone', async () => {
        const up = estate({ agents: [{ id: 'agent_a', name: 'scout', workspaceId: 'ws_a', state: 'working', reason: null }, { id: 'agent_b', name: 'keeper', workspaceId: 'ws_b', state: 'stopped', reason: null }], sites: [{ id: 'site_shop', host: 'shop.gen', workspaceId: 'ws_b', state: 'running', problem: null }] });
        const r = render(view());
        await press(button('safe-mode-choose'));
        expect(startButton('agent', 'agent_a'), 'CONTROL').not.toBeNull();
        r.again(view(), up);
        expect(startButton('agent', 'agent_a')).toBeNull();
        expect(outcome('agent:agent_a')!.textContent).toBe('Started');
        expect(outcome('site:site_shop')!.textContent).toBe('Started');
        expect(banner()!.textContent).toContain('2 of 4 started');
        await press(button('safe-mode-start-all'));
        expect(r.start.mock.calls.map((c) => c[1]).sort()).toEqual(['agent_b', 'proc_1']);
    });
});

describe('Leave safe mode', () => {
    it('starts NOTHING itself: it only asks to leave, with progress, then says so until the banner goes (Tynn #1076)', async () => {
        const answer = deferred();
        const r = render(view(), { leave: () => answer.promise });
        await press(button('safe-mode-leave'));
        expect(r.leave).toHaveBeenCalledTimes(1);
        expect(button('safe-mode-leave')!.disabled).toBe(true);
        expect(button('safe-mode-leave')!.textContent).toBe('Leaving…');
        answer.settle({ ok: true });
        await flush();
        expect(outcome('leave')?.textContent).toBe('Left safe mode. Automatic starts are back on.');
        expect(button('safe-mode-leave')).toBeNull();
        r.again(LEFT);
        expect(banner()).toBeNull();
        expect(r.start).not.toHaveBeenCalled();
    });

    it('one that fails says why, with Leave still there', async () => {
        render(view(), { leave: async () => ({ ok: false, reason: 'Genie’s host is not connected' }) });
        await press(button('safe-mode-leave'));
        expect(outcome('leave')!.textContent).toContain('Genie’s host is not connected');
        expect(button('safe-mode-leave')!.disabled).toBe(false);
    });

    it('the next unclean end is a new banner: nothing remembered from the last one', async () => {
        const r = render(view());
        await press(button('safe-mode-choose'));
        await press(startButton('agent', 'agent_a'));
        r.again(LEFT);
        r.again(view({ at: AT + 3_600_000 }));
        expect(banner()!.textContent).toContain('Nothing was started');
        expect(button('safe-mode-start-all')!.textContent).toBe('Start everything');
    });
});
