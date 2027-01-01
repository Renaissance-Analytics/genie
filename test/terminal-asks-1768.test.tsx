// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { NO_TERMINALS, type GenieBridge } from '../src/renderer/bridge.js';
import type { AlertShown } from '../src/renderer/use-alerts.js';
import { useTerminalAsks } from '../src/renderer/use-terminal-asks.js';

/** A terminal that needs the person, kept back during Do Not Disturb, belongs to the computer it runs on (Tynn #1768). */
type Attach = GenieBridge['terminals']['attach'];
function computer(attach: Attach) {
    let tell: Parameters<NonNullable<GenieBridge['onAction']>>[0] = () => {};
    const bridge = { onAction: (l: typeof tell) => { tell = l; return () => {}; }, terminals: { ...NO_TERMINALS, attach } } as unknown as GenieBridge;
    return { bridge, asks: () => act(async () => { tell({ agentId: null, kind: 'terminal-needs-you', workspaceId: 'ws_1', terminalId: 't_1', agentName: 'atlas', forPerson: true }); }) };
}
const runs: Attach = async (_w, id) => ({ id, pid: 1, shell: 'bash', scrollback: '' });

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root, said: string[];
const show = (t: AlertShown): void => { said.push(t.title); };
function Window({ at, quiet }: { at: GenieBridge; quiet: boolean }) { useTerminalAsks(at, quiet, show); return null; }
const is = async (at: GenieBridge, quiet: boolean) => {
    await act(async () => { root.render(<Window at={at} quiet={quiet} />); });
    await act(async () => { await new Promise((r) => { setTimeout(r, 5); }); });
};
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; said = []; root = createRoot(document.createElement('div')); });
afterEach(() => { act(() => { root.unmount(); }); });

it('the window goes to a computer without Do Not Disturb: nothing of it is said there, and it is when the window is back', async () => {
    const own = computer(runs), other = computer(runs);
    await is(own.bridge, true);
    await own.asks();
    await is(other.bridge, false);
    expect(said).toEqual([]);
    await is(own.bridge, true);
    expect(said).toEqual([]);
    await is(own.bridge, false);
    expect(said).toEqual(['atlas needs you in a terminal']);
});

it('a computer that does not answer has not said that the terminal is gone: it is asked again', async () => {
    let answers = false;
    const own = computer(async (w, id) => { if (!answers) throw new Error('the line closed'); return runs(w, id); });
    await is(own.bridge, true);
    await own.asks();
    await is(own.bridge, false);
    expect(said).toEqual([]);
    answers = true;
    await is(own.bridge, true);
    await is(own.bridge, false);
    expect(said).toEqual(['atlas needs you in a terminal']);
});
