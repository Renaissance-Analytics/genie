import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { remoteOffer } from '../src/core/protocol-version.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import { E2E_REST_TEXT_MAX_BYTES } from '../src/main/relay-e2e.js';
import type { AgentDetail } from '../src/renderer/bridge.js';
import { AgentWindows, type RemoteClient } from '../src/renderer/remote-bridge.js';
import { genies, GUEST_OF_TYNN, OWNER, pass, settle, type FakeAgent, type Genies } from './support/relay-genies.js';

/**
 * CONNECTED TO ANOTHER MACHINE, AN AGENT'S CHAT AND WORK SHOW AND STAY LIVE, HOWEVER LONG THEY ARE (Tynn #1260). A window
 * driving another machine read an agent whole, in one frame. Over the relay a frame holds 384 KB of text: an ordinary day's
 * chat was refused, its updates were dropped, and the window drew loading for good.
 */
const ID = 'agent_a', OTHER = 'agent_b';
const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value));
const row = (n: number, size = 3_000): TimedEvent => ({ id: `${ID}:h${n}`, at: 1_700_000_000_000 + n, event: { kind: 'message', speaker: n % 7 === 0 ? 'you' : 'agent', peerName: null, text: `message ${n} ${'word '.repeat(size / 5)}` } });
/** 4 MB: what a host keeps of one agent's history. */
const LONG = 1_400;
const long = (): TimedEvent[] => Array.from({ length: LONG }, (_, n) => row(n));
const agent = (over: Partial<FakeAgent> = {}): FakeAgent => ({ id: ID, name: 'atlas', workspaceId: 'tynn', rows: long(), ...over });
const elsewhere = (): FakeAgent => ({ id: OTHER, name: 'wren', workspaceId: 'other', rows: [{ id: `${OTHER}:h1`, at: 1, event: { kind: 'message', speaker: 'agent', peerName: null, text: 'of the other workspace' } }] });
/** A host of beta.69: it offers what that release did, and nothing of this one's. */
const beta69 = () => { const o = remoteOffer('host'); return { ...o, capabilities: o.capabilities.filter((c) => !c.startsWith('agent-window@') && !c.startsWith('answer-parts@')) }; };

let g: Genies;
beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { (g as Genies | undefined)?.end(); vi.useRealTimers(); vi.restoreAllMocks(); });

const textOf = (r: TimedEvent | undefined): string => (r?.event as { text?: string } | undefined)?.text ?? '';
const newest = (d: AgentDetail | null | undefined): string => /^message \d+/.exec(textOf(d?.rows.at(-1)))?.[0] ?? '';
const events = () => g.received.map((t) => JSON.parse(t) as { kind: string; channel?: string; payload?: { rows?: { append?: unknown[]; base?: unknown } } }).filter((m) => m.kind === 'event' && m.channel === `agent:${ID}`);
/** Answers that did not fit one frame and were sent in parts: a window is bounded, so opening one is never among them. */
const inParts = () => g.received.filter((t) => t.includes('"answerParts"')).length;
/** The chat as a window opens it: read, then followed. */
async function open(client: RemoteClient, id = ID): Promise<{ shown: AgentDetail | null | undefined; heard: number; off: () => void }> {
    const view = { shown: undefined as AgentDetail | null | undefined, heard: 0, off: () => {} };
    const reading = client.bridge.agentDetail(id).then((d) => { view.shown = d; });
    reading.catch(() => {});
    await settle();
    await reading;
    view.off = client.bridge.subscribeAgent(id, (d) => { view.shown = d; view.heard += 1; });
    return view;
}

it('CONTROL: the chat is several MB, and one frame of the relay holds a tenth of it', () => {
    expect(bytes(long())).toBeGreaterThan(4_000_000);
    expect(E2E_REST_TEXT_MAX_BYTES).toBeLessThan(400_000);
});

describe('a host of this release', () => {
    it('the newest messages show at once, and the rest follows in pieces until the window holds all of it', async () => {
        g = await genies({ agents: [agent()] });
        const view = await open(await g.connect(GUEST_OF_TYNN));
        expect(newest(view.shown)).toBe(`message ${LONG - 1}`);
        await pass(5_000);
        expect(view.shown?.rows.map((r) => r.id)).toEqual(g.agents.get(ID)!.rows.map((r) => r.id));
        expect(Math.max(...g.received.map((t) => Buffer.byteLength(t)))).toBeLessThanOrEqual(E2E_REST_TEXT_MAX_BYTES);
    });

    it('a reply arrives as it is written, and each word costs that message, not the chat', async () => {
        g = await genies({ agents: [agent()] });
        const view = await open(await g.connect(GUEST_OF_TYNN));
        await pass(5_000);
        g.received.length = 0;
        const rows = g.agents.get(ID)!.rows;
        for (let n = 1; n <= 20; n += 1) {
            g.agents.get(ID)!.rows = [...rows, { id: `${ID}:live`, at: 1, event: { kind: 'message', speaker: 'agent', peerName: null, text: 'so far '.repeat(n) } }];
            g.changed(ID);
            await settle();
            expect(textOf(view.shown?.rows.at(-1))).toBe('so far '.repeat(n));
        }
        expect(view.shown?.rows).toHaveLength(LONG + 1);
        expect(events()).toHaveLength(20);
        expect(g.received.reduce((n, t) => n + t.length, 0)).toBeLessThan(40_000);
    });

    it('the history lands after the chat was opened: it shows, with nothing too large sent', async () => {
        g = await genies({ agents: [agent({ rows: [], pending: true })] });
        const view = await open(await g.connect(GUEST_OF_TYNN));
        expect(view.shown?.rowsPending).toBe(true);
        g.agents.set(ID, agent());
        g.changed(ID);
        await pass(5_000);
        expect([view.shown?.rowsPending ?? false, view.shown?.rows.length]).toEqual([false, LONG]);
    });

    it('one message larger than a frame stays in its place and says so; the others are whole', async () => {
        g = await genies({ agents: [agent({ rows: [row(1), row(2, 900_000), row(3)] })] });
        const view = await open(await g.connect(GUEST_OF_TYNN));
        await pass(1_000);
        expect(view.shown?.rows.map((r) => r.id)).toEqual([1, 2, 3].map((n) => `${ID}:h${n}`));
        expect(view.shown?.rows[1]?.event.kind).toBe('message');
        expect(textOf(view.shown?.rows[1])).toMatch(/^message 2 word[^]*too large to show here/);
        expect([textOf(view.shown?.rows[0]), textOf(view.shown?.rows[2])]).toEqual([textOf(row(1)), textOf(row(3))]);
    });

    it('mail that would fill the frame by itself leaves room for the chat', async () => {
        g = await genies({ agents: [agent({ comms: Array.from({ length: 200 }, (_, n) => ({ id: `m${n}`, body: 'x'.repeat(4_000) })) })] });
        const view = await open(await g.connect(GUEST_OF_TYNN));
        expect(newest(view.shown)).toBe(`message ${LONG - 1}`);
        expect(view.shown?.comms?.at(-1)?.id).toBe('m199');
        expect(inParts()).toBe(0);
        // And what comes after: a push is not sent in parts, so one the mail made too large would be dropped.
        g.agents.get(ID)!.rows = [...g.agents.get(ID)!.rows, row(LONG)];
        g.changed(ID);
        await settle();
        expect(newest(view.shown)).toBe(`message ${LONG}`);
    });

    it('a phone is sent no more than fits either', async () => {
        g = await genies({ agents: [agent()] });
        const view = await open(await g.connect(OWNER, { profile: 'mobile' }));
        expect(newest(view.shown)).toBe(`message ${LONG - 1}`);
        expect(inParts()).toBe(0);
    });

    it('a phone knows how many rows are before the ones it was sent, through a change and on a new connection (Tynn #1254)', async () => {
        g = await genies({ agents: [agent({ rows: [], pending: true })] });
        const windows = new AgentWindows();
        const client = await g.connect(OWNER, { profile: 'mobile', windows });
        const view = await open(client);
        g.agents.set(ID, agent());
        g.changed(ID);
        await settle();
        const before = () => [view.shown!.rows.length + view.shown!.rowsBefore!, view.shown!.rows.at(-1)!.id];
        expect(view.shown!.rows.length).toBeLessThan(200);
        expect(before()).toEqual([LONG, `${ID}:h${LONG - 1}`]);
        g.agents.get(ID)!.rows = [...g.agents.get(ID)!.rows, row(LONG)];
        g.changed(ID);
        await settle();
        expect(before()).toEqual([LONG + 1, `${ID}:h${LONG}`]);
        client.close();
        const again = await open(await g.connect(OWNER, { profile: 'mobile', windows }));
        expect(again.shown!.rows.length + again.shown!.rowsBefore!).toBe(LONG + 1);
    });

    it('nobody watches: nothing of the agent is sent', async () => {
        g = await genies({ agents: [agent({ rows: [row(1)] })] });
        const client = await g.connect(GUEST_OF_TYNN);
        const view = await open(client);
        view.off();
        await settle();
        g.received.length = 0;
        g.changed(ID);
        await settle();
        expect(events()).toHaveLength(0);
    });
});

describe('a host that still runs beta.69', () => {
    it('the newest messages that fit show, though the whole chat does not fit', async () => {
        g = await genies({ agents: [agent()], protocol: beta69() });
        const view = await open(await g.connect(GUEST_OF_TYNN));
        expect(newest(view.shown)).toBe(`message ${LONG - 1}`);
        expect(view.shown!.rows.length).toBeGreaterThanOrEqual(50);
    });

    it('what the host says of the agent brings its new messages, one read at a time', async () => {
        g = await genies({ agents: [agent()], protocol: beta69() });
        const view = await open(await g.connect(GUEST_OF_TYNN));
        await pass(3_000);
        const held = view.shown!.rows.length, before = g.reads.filter((r) => r === 'agentDetail').length;
        for (let n = 0; n < 30; n += 1) {
            g.agents.get(ID)!.rows = [...g.agents.get(ID)!.rows, row(LONG + n)];
            g.changed(ID);
            g.emit('activity', { agentId: ID, running: true });
            await pass(100);
        }
        await pass(2_000);
        expect(newest(view.shown)).toBe(`message ${LONG + 29}`);
        expect(view.shown!.rows).toHaveLength(held + 30);
        // Thirty signals in three seconds are a handful of reads.
        const asked = g.reads.filter((r) => r === 'agentDetail').length - before;
        expect(asked).toBeGreaterThanOrEqual(2);
        expect(asked).toBeLessThanOrEqual(6);
    });

    it('a turn that runs without a word from the host is read again by itself; one that does not run is not', async () => {
        g = await genies({ agents: [agent({ working: true })], protocol: beta69() });
        const view = await open(await g.connect(GUEST_OF_TYNN));
        await pass(3_000);
        g.agents.get(ID)!.rows = [...g.agents.get(ID)!.rows, row(LONG)];
        await pass(12_000);
        expect(newest(view.shown)).toBe(`message ${LONG}`);
        g.agents.get(ID)!.working = false;
        await pass(12_000);
        const before = g.reads.length;
        await pass(60_000);
        expect(g.reads.length).toBe(before);
    });

    it('a chat small enough to be sent whole is taken as it comes', async () => {
        g = await genies({ agents: [agent({ rows: [row(1), row(2)] })], protocol: beta69() });
        const view = await open(await g.connect(GUEST_OF_TYNN));
        const before = g.reads.length;
        g.agents.get(ID)!.rows = [row(1), row(2), row(3)];
        g.changed(ID);
        g.emit('activity', { agentId: ID, running: true });
        await settle();
        expect(view.shown?.rows.map((r) => r.id)).toEqual([1, 2, 3].map((n) => `${ID}:h${n}`));
        expect(g.reads.length).toBe(before);
        // It came: a look at whether more did, and no more than that.
        await pass(10_000);
        expect(g.reads.length).toBeLessThanOrEqual(before + 1);
    });

    it('a tool call far up that ends is shown ended', async () => {
        const call = (status: string): TimedEvent => ({ id: `${ID}:tool`, at: 1, event: { kind: 'tool', toolCallId: 't1', name: 'Bash', title: 'Bash', status, toolKind: 'execute', rawInput: null } as TimedEvent['event'] });
        g = await genies({ agents: [agent({ rows: [...long(), call('in_progress'), ...Array.from({ length: 30 }, (_, n) => row(LONG + n))] })], protocol: beta69() });
        const view = await open(await g.connect(GUEST_OF_TYNN));
        await pass(3_000);
        g.agents.get(ID)!.rows = g.agents.get(ID)!.rows.map((r) => (r.id === `${ID}:tool` ? call('completed') : r));
        g.emit('activity', { agentId: ID, running: true });
        await pass(3_000);
        expect((view.shown?.rows.find((r) => r.id === `${ID}:tool`)?.event as { status?: string } | undefined)?.status).toBe('completed');
    });

    it('the history lands after the chat was opened, with nothing said of it: it shows', async () => {
        g = await genies({ agents: [agent({ rows: [], pending: true })], protocol: beta69() });
        const view = await open(await g.connect(GUEST_OF_TYNN));
        g.agents.set(ID, agent());
        await pass(10_000);
        expect(newest(view.shown)).toBe(`message ${LONG - 1}`);
    });

    it('a chat that cannot be read says why, and is read when it can be', async () => {
        g = await genies({ agents: [agent({ rows: [row(1), row(2, 900_000)] })], protocol: beta69() });
        const client = await g.connect(GUEST_OF_TYNN);
        await expect(open(client)).rejects.toThrow(/too large/);
        g.agents.get(ID)!.rows = [row(1), row(2, 900_000), row(3)];
        const view = await open(client);
        expect(newest(view.shown)).toBe('message 3');
    });
});

describe('a share link to one workspace', () => {
    it.each([['this release', false], ['beta.69', true]] as const)('gets nothing of another workspace’s agent, from a host of %s', async (_name, old) => {
        g = await genies({ agents: [agent({ rows: [row(1)] }), elsewhere()], ...(old ? { protocol: beta69() } : {}) });
        const client = await g.connect(GUEST_OF_TYNN);
        await expect(open(client, OTHER)).rejects.toThrow(/not in the workspace this link shares/);
        const heard: unknown[] = [];
        client.bridge.subscribeAgent(OTHER, (d) => heard.push(d));
        g.changed(OTHER);
        g.emit('activity', { agentId: OTHER, running: true });
        await pass(10_000);
        expect(heard).toEqual([]);
        expect(g.received.some((t) => t.includes('of the other workspace'))).toBe(false);
        // CONTROL: its own workspace's agent is read over the same link.
        expect(newest((await open(client)).shown)).toMatch(/^message 1/);
    });
});

describe('the list of agents, when it is larger than a frame', () => {
    const large = () => ({ agents: Array.from({ length: 300 }, (_, n) => ({ id: `a${n}`, name: `agent ${n}`, workspaceId: n % 2 ? 'tynn' : 'other', task: `é"${'y'.repeat(5_000)}` })), workspaces: [{ id: 'tynn' }, { id: 'other' }], deckItems: [], signals: {} });
    it('is read, and each change of it arrives: only what the link shares', async () => {
        g = await genies({ agents: [] });
        g.snapshot = large;
        const client = await g.connect(GUEST_OF_TYNN);
        const heard: { agents: { id: string; workspaceId: string; task: string }[] }[] = [];
        client.bridge.subscribe((s) => heard.push(s as never));
        const first = client.bridge.snapshot();
        first.catch(() => {});
        await settle(200);
        const mine = large().agents.filter((a) => a.workspaceId === 'tynn');
        expect((await first as unknown as { agents: unknown[] }).agents).toEqual(mine);
        g.emit('snapshot', large());
        await settle(200);
        expect(heard.at(-1)?.agents).toEqual(mine);
        expect(Math.max(...g.received.map((t) => Buffer.byteLength(t)))).toBeLessThanOrEqual(E2E_REST_TEXT_MAX_BYTES);
    });
});

describe('the list of agents larger than a frame, on a host that still runs beta.69', () => {
    const list = (size: number) => ({ agents: Array.from({ length: 200 }, (_, n) => ({ id: `a${n}`, name: `agent ${n}`, workspaceId: 'tynn', task: 'y'.repeat(size) })), workspaces: [{ id: 'tynn' }], deckItems: [], signals: {} });
    it('the first read says that Genie there needs the update', async () => {
        g = await genies({ agents: [], protocol: beta69() });
        g.snapshot = () => list(5_000);
        const client = await g.connect(GUEST_OF_TYNN);
        await expect((async () => { const read = client.bridge.snapshot(); read.catch(() => {}); await settle(); return read; })()).rejects.toThrow(/too large for the older Genie[^]*Update Genie there/);
    });
    it('a list that grew past the frame is said as standing still, and as kept up again once it fits', async () => {
        g = await genies({ agents: [agent({ rows: [row(1)] })], protocol: beta69() });
        g.snapshot = () => list(10);
        const client = await g.connect(GUEST_OF_TYNN);
        const said: (string | null)[] = [], heard: unknown[] = [];
        client.bridge.subscribe((s) => heard.push(s), (reason) => said.push(reason));
        g.snapshot = () => list(5_000);
        g.emit('snapshot', list(5_000));
        g.emit('activity', { agentId: ID, running: true });
        await pass(31_000);
        const before = g.reads.length;
        for (let i = 0; i < 20; i += 1) { g.emit('activity', { agentId: ID, running: true }); await pass(100); }
        expect(said.at(-1)).toMatch(/Update Genie there/);
        expect(g.reads.length - before).toBe(1);
        expect(heard).toEqual([]);
        g.emit('snapshot', list(10));
        await settle();
        expect([said.at(-1), heard.length]).toEqual([null, 1]);
    });
});

it('the host’s settings and services between the relay’s cap and the tailnet’s: said as changed, never dropped', async () => {
    g = await genies({ agents: [] });
    const client = await g.connect(OWNER);
    const heard: unknown[] = [];
    client.bridge.features.subscribe((f) => heard.push(f));
    g.emit('features', { version: 'v', filler: 'z'.repeat(E2E_REST_TEXT_MAX_BYTES + 20_000) });
    await settle();
    expect(g.received.some((t) => /"channel":"features","payload":\{"revision":/.test(t))).toBe(true);
});
