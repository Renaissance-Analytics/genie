// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { NO_TERMINALS, type GenieBridge } from '../src/renderer/bridge.js';
import { useSmallNotices } from '../src/renderer/small-notices.js';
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
/** What the window itself says; the one notice of the system's is not this file's. */
const show = (t: AlertShown): void => { if (!t.osOnly) said.push(t.title); };
/** Each computer the window goes to has an address of its own. */
const addresses = new Map<GenieBridge, string>(), list: readonly never[] = [];
function Window({ at, quiet }: { at: GenieBridge; quiet: boolean }) {
    if (!addresses.has(at)) addresses.set(at, `computer ${addresses.size}`);
    useTerminalAsks(at, useSmallNotices({ at: addresses.get(at)!, settings: { values: { do_not_disturb: quiet } }, settingsHere: true, listHere: true, deckItems: list, agents: list, show }));
    return null;
}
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

it('a computer that does not answer has not said that the terminal is gone: it is said, once', async () => {
    const own = computer(async () => { throw new Error('the line closed'); });
    await is(own.bridge, true);
    await own.asks();
    expect(said).toEqual([]);
    await is(own.bridge, false);
    expect(said).toEqual(['atlas needs you in a terminal']);
    await is(own.bridge, true);
    await is(own.bridge, false);
    expect(said).toEqual(['atlas needs you in a terminal']);
});

it('Do Not Disturb is on again before the computer has answered: it waits for the next end', async () => {
    let answer = (): void => {};
    const own = computer((_w, id) => new Promise((done) => { answer = () => done({ id, pid: 1, shell: 'bash', scrollback: '' }); }));
    await is(own.bridge, true);
    await own.asks();
    await is(own.bridge, false);
    await is(own.bridge, true);
    await act(async () => { answer(); });
    expect(said).toEqual([]);
    await is(own.bridge, false);
    await act(async () => { answer(); });
    expect(said).toEqual(['atlas needs you in a terminal']);
});

it('the window went to another computer before the first has answered: it is said when the window is back', async () => {
    let answer = (): void => {};
    const own = computer((_w, id) => new Promise((done) => { answer = () => done({ id, pid: 1, shell: 'bash', scrollback: '' }); })), other = computer(runs);
    await is(own.bridge, true);
    await own.asks();
    await is(own.bridge, false);
    await is(other.bridge, false);
    await act(async () => { answer(); });
    expect(said).toEqual([]);
    await is(own.bridge, false);
    await act(async () => { answer(); });
    expect(said).toEqual(['atlas needs you in a terminal']);
});
