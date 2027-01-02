// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { GenieBridge } from '../src/renderer/bridge.js';
import * as asks from '../src/renderer/use-terminal-asks.js';

/**
 * SHOW TERMINAL BRINGS THAT TERMINAL TO THE FRONT (Tynn #1821), on this computer and in the window of another one. That a terminal waits
 * is the host's to keep since then (terminal-waits-1821); what the window kept of it for Do Not Disturb (Tynn #1768) is gone with the signal.
 */
type Attach = GenieBridge['terminals']['attach'];
const runs: Attach = async (_w, id) => ({ id, pid: 1, shell: 'bash', scrollback: 'Password: ' });
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root, did: string[];
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; did = []; root = createRoot(document.createElement('div')); });
afterEach(() => { act(() => { root.unmount(); }); });

function Window({ terminals, asked, open, joining }: { terminals: { attach: Attach; list: GenieBridge['terminals']['list'] }; asked: string | null; open: readonly { id: string }[]; joining: boolean }) {
    asks.useTerminalAsked({
        asked, workspaceId: 'ws_1', terminals, open, joining,
        show: (id) => did.push(`show ${id}`), join: (t) => did.push(`join ${t.id} ${t.scrollback}`), refuse: (why) => did.push(why), shown: () => did.push('over'),
    });
    return null;
}
const rig = (attach: Attach) => {
    const terminals = { attach, list: async () => [] };
    return (asked: string | null, open: readonly string[] = [], joining = false) => act(async () => { root.render(<Window terminals={terminals} asked={asked} open={open.map((id) => ({ id }))} joining={joining} />); });
};

it('one the window has is in front; without a press nothing moves', async () => {
    const is = rig(runs);
    await is(null, ['t_1', 't_2']);
    expect(did).toEqual([]);
    await is('t_1', ['t_1', 't_2']);
    expect(did).toEqual(['show t_1', 'over']);
});

it('the page was just opened: those that run come back first, and it is not taken twice', async () => {
    const is = rig(runs);
    await is('t_1', [], true);
    expect(did).toEqual([]);
    await is('t_1', ['t_2', 't_1'], false);
    expect(did).toEqual(['show t_1', 'over']);
});

it('the agent opened it after the page was: it is joined, with what it has printed', async () => {
    const is = rig(runs);
    await is('t_9', ['t_1']);
    expect(did).toEqual(['join t_9 Password: ', 'over']);
});

it('it has ended, or the computer does not answer: that is said', async () => {
    await rig(async () => null)('t_1');
    expect(did).toEqual(['That terminal has ended.', 'over']);
    did = [];
    act(() => { root.unmount(); }); root = createRoot(document.createElement('div'));
    await rig(async () => { throw new Error('the line closed'); })('t_1');
    expect(did).toEqual(['the line closed', 'over']);
});

it('the person went on before the computer answered: nothing is brought there', async () => {
    let answer = (): void => {};
    const is = rig((_w, id) => new Promise((done) => { answer = () => done({ id, pid: 1, shell: 'bash', scrollback: '' }); }));
    await is('t_1');
    await is(null);
    await act(async () => { answer(); });
    expect(did).toEqual([]);
});
