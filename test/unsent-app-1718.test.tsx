// @vitest-environment happy-dom
import { act, forwardRef, useImperativeHandle } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { EMPTY_SNAPSHOT, NO_FEATURES, NO_FILES, NO_TERMINALS, NO_UPDATES, type AgentDetail, type GenieBridge } from '../src/renderer/bridge.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { SendGrace } from '../src/core/send-grace.js';
import { useUnsent, type MachineSends } from '../src/renderer/use-unsent.js';

/**
 * TYPED TEXT IS NEVER LOST, IN THE WHOLE APP (Tynn #1718): the real App over a host that answers when it is told to. The page is taken away
 * without a word and opened again, and its chat is looked at; what its agent did not take is sent under the id it was pressed with.
 */
const box = vi.hoisted(() => ({ submit: null as null | ((t: string, f: unknown[]) => unknown), change: null as null | ((d: unknown) => void), draft: { v: 1, text: '', pills: [], attachments: [] } as unknown }));
vi.mock('@particle-academy/react-fancy', async (original) => ({
    ...(await original<typeof import('@particle-academy/react-fancy')>()),
    PromptInput: forwardRef((props: Record<string, unknown>, ref) => {
        box.submit = props['onSubmit'] as typeof box.submit;
        box.change = (props['onDraftChange'] as typeof box.change | undefined) ?? null;
        useImperativeHandle(ref, () => ({ getDraft: () => box.draft, setDraft: (d: unknown) => { box.draft = d; }, focus: () => {} }));
        return null;
    }),
}));
/** The window has gone to another machine between the press and the moment it goes. */
const other = vi.hoisted(() => ({ sends: null as unknown }));
vi.mock('../src/renderer/use-unsent.js', async (real) => {
    const own = await real<typeof import('../src/renderer/use-unsent.js')>();
    return { ...own, useUnsent: ((machine, onKept) => { const here = own.useUnsent(machine, onKept); return other.sends ? { ...here, sends: other.sends as typeof here.sends } : here; }) as typeof own.useUnsent };
});
const { App } = await import('../src/renderer/App.js');
registerAppIcons();

const AGENT = 'agent_atlas', TEXT = 'please look at the header';
const row = { id: AGENT, name: 'atlas', provider: 'claude', workspaceId: 'ws_1', fidelity: 'declared', state: 'idle', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: [] } as unknown as AgentRow;
const session = { running: true, turnState: 'idle', pendingApproval: null, failure: null, plan: null, startedAt: null };
const quiet = <T extends object>(over: object = {}): T => new Proxy(over, {
    get: (had, name) => name in had ? (had as Record<PropertyKey, unknown>)[name] : typeof name === 'symbol' || name === 'then' ? undefined : /^(on[A-Z]|subscribe)/.test(name) ? () => () => {} : () => new Promise(() => {}),
}) as T;
type Answer = { ok: boolean; reason?: string; lost?: true };
/** Whose conversation the page read, in order. */
let read: string[];
let here: boolean, gone: () => Promise<unknown>, asked: string[];
let prompts: Array<{ text: string; id: string | undefined; answer: (a: Answer) => Promise<void> }>, rows: unknown[], running: boolean;
const host = (): GenieBridge => ({
    snapshot: async () => ({ ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_1', path: '/w', name: 'orbit-api' }], agents: here ? [row] : [] }), subscribe: () => () => {},
    agentDetail: async (of: string) => { read.push(of); return ({ agent: { id: AGENT, name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }, session: running ? session : null, rows, turns: 0, cost: null, refusal: null }) as unknown as AgentDetail; },
    subscribeAgent: () => () => {}, workspaces: quiet(), agents: quiet({ gone: (id: string) => { asked.push(id); return gone(); } }), files: NO_FILES, terminals: NO_TERMINALS, updates: NO_UPDATES, features: { ...NO_FEATURES, act: () => new Promise(() => {}) },
    prompt: (_agent: string, text: string, _files: unknown, id?: string) => new Promise<Answer>((resolve) => { prompts.push({ text, id, answer: (a) => act(async () => { resolve(a); await new Promise((r) => setTimeout(r, 5)); }) }); }),
}) as unknown as GenieBridge;

let root: Root | null, page: HTMLDivElement;
const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
/** The page as it opens. */
const load = async () => {
    page = document.createElement('div'); document.body.appendChild(page); root = createRoot(page);
    await act(async () => { root!.render(<App bridge={host()} />); });
    await wait();
};
/** And gone as a crash takes it: nothing of it is asked first. */
const lose = async () => { page.remove(); const was = root!; root = null; lost.push(was); };
const lost: Root[] = [];
/** Its own chat: another agent's would show what was sent there. */
const chat = () => { const el = page.querySelector<HTMLElement>('[data-chat="pinned"]')!; expect(read.at(-1), 'the chat of atlas').toBe(AGENT); return el; };
const mine = () => [...chat().querySelectorAll<HTMLElement>('[data-who="you"]')].filter((el) => el.querySelector('[data-chat-user-text]')?.textContent === TEXT);
const EMPTY = { v: 1, text: '', pills: [], attachments: [] };
/** As the real box does it: the words stand in it as it sends, and then it is empty. */
const press = async () => { await act(async () => { box.draft = { ...EMPTY, text: TEXT }; void box.submit!(TEXT, []); box.draft = EMPTY; await new Promise((r) => setTimeout(r, 5)); }); };
const click = async (of: ParentNode, action: string) => { await act(async () => { of.querySelector<HTMLElement>(`[data-action="${action}"]`)!.click(); await new Promise((r) => setTimeout(r, 5)); }); };

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear(); prompts = []; read = []; rows = []; running = true; here = true; asked = []; gone = async () => ({ ok: true, gone: false });
    box.draft = { v: 1, text: '', pills: [], attachments: [] };
    (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(`http://desk.example/#genie://agent/${AGENT}?tab=stream`);
});
afterEach(() => { act(() => { root?.unmount(); for (const r of lost.splice(0)) r.unmount(); }); page.remove(); });

describe('the page is loaded again in the middle', () => {
    it('while it is sent: it stands in the chat, is not sent again by itself, and goes by the same id when the person says so', async () => {
        await load();
        await press();
        expect(prompts).toHaveLength(1);
        await lose();
        await load();
        expect(mine(), 'it stands in the chat').toHaveLength(1);
        expect(mine()[0]!.textContent).toContain('Genie cannot tell whether it arrived');
        expect((box.draft as { text: string }).text, 'never back in the box as new').toBe('');
        expect(prompts, 'never sent twice').toHaveLength(1);
        await click(mine()[0]!, 'send-again');
        expect(prompts.map((p) => p.id)).toEqual([prompts[0]!.id, prompts[0]!.id]);
        await prompts[1]!.answer({ ok: true });
        expect(mine()).toHaveLength(1);
        expect(mine()[0]!.textContent).not.toContain('cannot tell');
    });
    it('and the host had it: its row is the one', async () => {
        await load();
        await press();
        rows = [{ id: 'r1', at: 1_000, event: { kind: 'message', speaker: 'you', peerName: null, text: TEXT, sendId: prompts[0]!.id } }];
        await lose();
        await load();
        await wait();
        expect(mine()).toHaveLength(1);
        expect(mine()[0]!.textContent).not.toContain('cannot tell');
        expect(Object.keys(window.localStorage).filter((k) => k.startsWith('genie.unsent'))).toEqual([]);
    });
    it('CONTROL: one the host took is not there as unsent', async () => {
        await load();
        await press();
        await prompts[0]!.answer({ ok: true });
        await lose();
        await load();
        expect(mine()).toEqual([]);
    });
});

describe('its agent does not run', () => {
    it('kept over a reload, and its button sends it under the id it was pressed with; it stays in the chat until the host’s row is there', async () => {
        await load();
        await press();
        await prompts[0]!.answer({ ok: false });
        expect(mine()).toHaveLength(1);
        await lose();
        await load();
        expect(mine(), 'kept').toHaveLength(1);
        await click(page, 'send-all');
        expect(prompts.map((p) => p.id)).toEqual([prompts[0]!.id, prompts[0]!.id]);
        await prompts[1]!.answer({ ok: true });
        expect(mine(), 'not gone in between').toHaveLength(1);
        expect(mine()[0]!.textContent).toContain('Sent');
    });
});

const onDisk = () => Object.keys(window.localStorage).filter((k) => k.startsWith('genie.unsent'));
const inBox = () => (box.draft as { text: string }).text;
const pressRefused = async () => { await load(); await press(); await prompts[0]!.answer({ ok: false, reason: 'the message is too long' }); };

describe('Edit, in a window that keeps no drafts', () => {
    /** The page goes, its box with it. */
    const reload = async () => { await lose(); box.draft = { v: 1, text: '', pills: [], attachments: [] }; await load(); };
    it('loaded again before the edited one is sent: it stands in the chat again; sent, it is over', async () => {
        await pressRefused();
        await click(mine()[0]!, 'edit-send');
        expect(inBox()).toBe(TEXT);
        expect(mine(), 'in one place').toEqual([]);
        await reload();
        expect(mine()).toHaveLength(1);
        expect(mine()[0]!.textContent).toContain('the message is too long');
        expect(inBox()).toBe('');
        await click(mine()[0]!, 'edit-send');
        await act(async () => { void box.submit!('a shorter one', []); await new Promise((r) => setTimeout(r, 5)); });
        await prompts[1]!.answer({ ok: true });
        expect(onDisk()).toEqual([]);
        await reload();
        expect(mine()).toEqual([]);
    });
    it('the person empties the box: it is over', async () => {
        await pressRefused();
        await click(mine()[0]!, 'edit-send');
        await act(async () => { box.change!({ v: 1, text: 'please', pills: [], attachments: [] }); });
        expect(onDisk()).not.toEqual([]);
        await act(async () => { box.change!({ v: 1, text: '', pills: [], attachments: [] }); });
        expect(onDisk()).toEqual([]);
    });
});

describe('its agent is not on the list any more', () => {
    const openAgain = async () => { await pressRefused(); await lose(); here = false; await load(); };
    it('deleted, as its own machine says: what was unsent to it goes', async () => {
        gone = async () => ({ ok: true, gone: true });
        await openAgain();
        expect(asked).toEqual([AGENT]);
        expect(onDisk()).toEqual([]);
    });
    it('not deleted (its workspace is hibernated), or its machine does not answer: nothing goes', async () => {
        await openAgain();
        expect(asked).toEqual([AGENT]);
        expect(onDisk()).not.toEqual([]);
        for (const answer of [async () => ({ ok: false, reason: 'unknown method' }), async () => { throw new Error('the connection closed'); }]) { gone = answer; await lose(); await load(); expect(onDisk()).not.toEqual([]); }
    });
    it('CONTROL: one on the list is not asked about', async () => {
        gone = async () => ({ ok: true, gone: true });
        await pressRefused();
        expect(asked).toEqual([]);
        expect(onDisk()).not.toEqual([]);
    });
});

it('the window shows another machine by the time it goes: it is not given to the agent of the same name there', async () => {
    other.sends = new SendGrace(() => {}, { machine: 'relay:elsewhere' });
    try {
        await load();
        await press();
        expect(prompts).toEqual([]);
        expect(mine()[0]!.textContent).toContain('went to another computer before it was sent');
    } finally { other.sends = null; }
});

it('another machine’s agent of the same name: its messages are apart, and one held there does not go here', async () => {
    let at: MachineSends | null = null;
    const Shown = ({ machine }: { machine: string }) => { at = useUnsent(machine); return null; };
    page = document.createElement('div'); document.body.appendChild(page); root = createRoot(page);
    const show = (machine: string) => act(async () => { root!.render(<Shown machine={machine} />); });
    await show('relay:one');
    const one = at! as MachineSends;
    await act(async () => { one.sends.send('genie', 'for one', { deliver: async () => ({ kind: 'failed', reason: 'no' }) }); });
    await show('relay:two');
    const two = at! as MachineSends;
    expect(two.sends.held('genie')).toEqual([]);
    await show('relay:one');
    expect((at! as MachineSends).sends).toBe(one.sends);
    expect(one.sends.held('genie').map((h) => h.machine)).toEqual(['relay:one']);
});
