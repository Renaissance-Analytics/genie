import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatMessages, type ChatMessage } from '../src/core/chat-view.js';
import { mintAgentId, type AgentId } from '../src/core/identity.js';
import { MOBILE_TAIL } from '../src/core/mobile-wire.js';
import { ledgerCut, OLDER_PAGE_BYTES, olderAsk, PHONE_PAGE, type OlderReply } from '../src/core/older-chat.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { inMemoryPair, type ClientTransport } from '../src/core/remote-protocol.js';
import type { SessionDriverFactory } from '../src/core/session.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import { pageRows, readLedgerBefore, readMessagesBefore } from '../src/core/thread-pages.js';
import { RUN_FIELD, threadLogFile, ThreadStore } from '../src/core/thread-store.js';
import { sessionsDir } from '../src/main/paths.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost, type HostApi } from '../src/main/remote-host.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { OlderChat, PHONE_OLDER } from '../src/renderer/older-chat.js';
import { AgentWindows, connectRemote } from '../src/renderer/remote-bridge.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';

/**
 * A PHONE'S PAGES (Tynn #1254): the reads of Tynn #1252, for a surface that holds only the newest rows of the ledger and may
 * be on a slow mobile link. How large a reply is, what comes before a row that has no position, and a host too old to ask.
 */
let dir: string;
let hosts: SessionHost[] = [];
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-phone-pages-')); hosts = []; });
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(hosts.map((h) => h.settled())); await rm(dir, { recursive: true, force: true }); });

type Row = Record<string, unknown>;
const said = (speaker: 'you' | 'agent', text: string): Row => ({ kind: 'message', speaker, peerName: null, text });
async function log(sessions: string, id: AgentId, rows: readonly Row[]): Promise<void> {
    const file = threadLogFile(sessions, id);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, rows.map((message, i) => `${JSON.stringify({ position: i + 1, message: { ...message, [RUN_FIELD]: 'run-old' }, recorded_at: new Date(Date.UTC(2026, 10, 1) + i * 1000).toISOString() })}\n`).join(''));
}
const texts = (rows: readonly { event: TimedEvent['event'] }[]): string[] => rows.flatMap((r) => (r.event.kind === 'message' ? [r.event.text] : []));
const bytesOf = (rows: readonly TimedEvent[]): number => Buffer.byteLength(JSON.stringify(rows));

/** The chat a phone draws once it has read every page, back to the first message. */
async function everyPage(id: AgentId): Promise<readonly ChatMessage[]> {
    const store = new ThreadStore(dir);
    let rows: TimedEvent[] = [];
    for (let before: number | null = null, asked = 0; asked === 0 || before !== null; asked += 1) {
        const page = await readMessagesBefore(store, id, { before, ...PHONE_PAGE });
        rows = [...pageRows(id, page), ...rows];
        before = page.before;
        if (asked > 100) throw new Error('the pages never ended');
    }
    return chatMessages({ agent: { id, name: 'atlas', provider: 'claude', fidelity: 'declared' }, session: null, rows });
}

describe('what one request brings a phone', { timeout: 60_000 }, () => {
    it('every page is within the bytes asked for, as they cross, and together they are every message', async () => {
        const id = mintAgentId();
        const long = Array.from({ length: 60 }, (_, i) => said(i % 2 ? 'agent' : 'you', `${i} ${'word "quoted" é\n'.repeat(i % 7 === 0 ? 700 : 20)}`));
        await log(dir, id, long);
        const store = new ThreadStore(dir);
        const sizes: number[] = [];
        let seen: string[] = [];
        for (let before: number | null = null, first = true; first || before !== null; first = false) {
            const page = await readMessagesBefore(store, id, { before, ...PHONE_PAGE });
            sizes.push(bytesOf(pageRows(id, page)));
            seen = [...texts(page.rows), ...seen];
            before = page.before;
            if (sizes.length > 100) throw new Error('the pages never ended');
        }
        expect(seen.map((t) => t.split(' ')[0])).toEqual(long.map((_, i) => String(i)));
        expect(Math.max(...sizes)).toBeLessThanOrEqual(PHONE_PAGE.bytes);
        expect(sizes.length).toBeGreaterThan(3);
    });

    it('what a row carries beside its words is counted: hundreds of short messages stay within it too', async () => {
        const id = mintAgentId();
        await log(dir, id, Array.from({ length: 400 }, () => said('agent', 'ok')));
        const page = await readMessagesBefore(new ThreadStore(dir), id, { before: null, lines: 500, bytes: 8 * 1024 });
        expect(page.rows.length).toBeGreaterThan(20);
        expect(bytesOf(pageRows(id, page))).toBeLessThanOrEqual(8 * 1024);
    });

    it('a message too large for a page fills most of it, and says the rest is not shown', async () => {
        const id = mintAgentId();
        await log(dir, id, [said('agent', 'h\n'.repeat(300 * 1024))]);
        const page = await readMessagesBefore(new ThreadStore(dir), id, { before: null, ...PHONE_PAGE });
        expect(bytesOf(pageRows(id, page))).toBeLessThanOrEqual(PHONE_PAGE.bytes);
        expect(bytesOf(pageRows(id, page))).toBeGreaterThan(PHONE_PAGE.bytes * 0.8);
        expect(texts(page.rows)[0]).toMatch(/The rest of this message is too long to show here\.$/);
    });

    it.each([
        ['both of its rows are too large for a page', 40],
        ['only its whole is, and is cut shorter than its beginning', 30],
        ['CONTROL: its beginning is short', 4],
    ])('a reply the person wrote in the middle of is there once: %s (Tynn #1235)', async (_what, kb) => {
        const id = mintAgentId();
        const reply = Array.from({ length: 12_000 }, (_, i) => `word${i}`).join(' ');
        const half = reply.slice(0, kb * 1024);
        await log(dir, id, [said('you', 'Anything new?'), said('agent', half), said('you', 'Check the log too.'), { ...said('agent', reply), continues: true }]);
        const drawn = await everyPage(id);
        expect(drawn.map((m) => m.who)).toEqual(['you', 'agent', 'you']);
        expect(drawn[1]!.text.startsWith('word0 word1 ')).toBe(true);
        expect(drawn[1]!.text).toMatch(/The rest of this message is too long to show here\.$/);
    });

    it('CONTROL: a cut reply before a row that goes on with ANOTHER one stays', async () => {
        const id = mintAgentId();
        const long = (word: string): string => `${word} `.repeat(12_000);
        await log(dir, id, [said('agent', long('first')), said('you', 'Check the log too.'), { ...said('agent', long('second')), continues: true }]);
        expect((await everyPage(id)).map((m) => m.text.split(' ')[0])).toEqual(['first', 'Check', 'second']);
    });

    it('nobody can ask for a page larger than the desktop’s', async () => {
        const id = mintAgentId();
        await log(dir, id, Array.from({ length: 40 }, (_, i) => said('agent', `${i} ${'y'.repeat(20 * 1024)}`)));
        const page = await readMessagesBefore(new ThreadStore(dir), id, { before: null, bytes: 50 * 1024 * 1024 });
        expect(bytesOf(pageRows(id, page))).toBeLessThanOrEqual(OLDER_PAGE_BYTES);
        expect(olderAsk({ before: 'agent_a:7', bytes: 100, lines: 5 })).toEqual({ before: 'agent_a:7', bytes: 100, lines: 5 });
        for (const bad of [{ before: '' }, { before: 'x'.repeat(201) }, { before: 1, bytes: 'all' }]) expect(olderAsk(bad)).toBeNull();
    });
});

const A = 'agent_a';
const row = (id: string, event: Row): TimedEvent => ({ id, event, at: 1 } as unknown as TimedEvent);
const tool = (n: number): Row => ({ kind: 'tool', toolCallId: `c${n}`, name: 'Bash', title: 'step', status: 'completed', toolKind: null, rawInput: null });

describe('before the newest rows a phone holds', () => {
    it('a phone with a full window may be missing rows; one with fewer has them all', () => {
        const rows = Array.from({ length: MOBILE_TAIL }, (_, i) => row(`${A}:h${i + 50}`, tool(i)));
        expect(ledgerCut(rows, MOBILE_TAIL)).toEqual({ before: 50 });
        expect(ledgerCut([row(`${A}:7`, tool(0)), ...rows.slice(1)], MOBILE_TAIL)).toEqual({ before: `${A}:7` });
        expect(ledgerCut(rows.slice(1), MOBILE_TAIL)).toBeNull();
        // The host says how many rows are before the window, which holds fewer when they are large (Tynn #1260): that decides.
        expect(ledgerCut(rows.slice(1), MOBILE_TAIL, 900)).toEqual({ before: 51 });
        expect(ledgerCut(rows, MOBILE_TAIL, 0)).toBeNull();
        // CONTROL: a whole ledger of any length is whole, unless its own first row says otherwise.
        expect(ledgerCut(rows)).toBeNull();
        expect(ledgerCut([row(`${A}:earlier`, { kind: 'earlier', count: 4, turns: 0 }), ...rows.slice(0, 9)], MOBILE_TAIL)).toEqual({ before: 50 });
    });

    it('rows of the run now going come from the ledger, a page at a time, and then the log goes on: nothing twice, nothing missing', async () => {
        const id = mintAgentId();
        await log(sessionsDir(dir), id, Array.from({ length: 30 }, (_, i) => said(i % 2 ? 'agent' : 'you', `recorded ${i + 1}`)));
        const host = new SessionHost({ userData: dir, driverFor, processTree: tree });
        hosts.push(host);
        const ledger = [
            row(`${id}:earlier`, { kind: 'earlier', count: 20, turns: 0 }),
            ...Array.from({ length: 10 }, (_, i) => row(`${id}:h${i + 21}`, said(i % 2 ? 'agent' : 'you', `recorded ${i + 21}`))),
            ...Array.from({ length: 40 }, (_, i) => row(`${id}:${i}`, i % 8 === 0 ? { kind: 'turn', n: i / 8 + 1, by: 'you' } : i % 4 === 3 ? tool(i) : said('agent', `live ${i}`))),
            ...Array.from({ length: MOBILE_TAIL }, (_, i) => row(`${id}:${i + 40}`, tool(i))),
        ];
        vi.spyOn(host, 'ledgerFor').mockReturnValue(ledger);
        const cut = ledgerCut(ledger.slice(-MOBILE_TAIL), MOBILE_TAIL)!;
        let seen: string[] = [], calls = 0;
        for (let before: number | string | null = cut.before, first = true; first || before !== null; first = false) {
            const reply: OlderReply = await host.olderMessages(id, { before, lines: 5, bytes: 32 * 1024 });
            if (!reply.ok) throw new Error(reply.reason);
            seen = [...texts(reply.rows), ...seen];
            before = reply.before;
            if ((calls += 1) > 50) throw new Error('the pages never ended');
        }
        expect(seen).toEqual([...Array.from({ length: 30 }, (_, i) => `recorded ${i + 1}`), ...Array.from({ length: 40 }, (_, i) => i).filter((i) => i % 8 !== 0 && i % 4 !== 3).map((i) => `live ${i}`)]);
        expect(calls).toBeGreaterThan(3);
        // A row its ledger no longer has: said, not answered with some other part of the conversation.
        expect(await host.olderMessages(id, { before: `${id}:9999` })).toEqual({ ok: false, reason: 'the conversation moved on meanwhile' });
    });

    it.each([
        ['before it', MOBILE_TAIL + 6],
        ['at it', MOBILE_TAIL - 1],
    ])('a row that was put back has a place between two: every message once, with the phone’s window beginning %s (Tynn #1251)', async (_where, live) => {
        const id = mintAgentId();
        // Recorded 1 to 12, then one put back at 12.5: the newest recorded row the ledger holds. The run now going follows it.
        const recorded: [number, string][] = [...Array.from({ length: 12 }, (_, i): [number, string] => [i + 1, `recorded ${i + 1}`]), [12.5, 'put back']];
        const file = threadLogFile(sessionsDir(dir), id);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, recorded.map(([position, text]) => `${JSON.stringify({ position, message: { ...said('agent', text), [RUN_FIELD]: 'run-old' }, recorded_at: new Date(Date.UTC(2026, 10, 1) + position * 1000).toISOString() })}\n`).join(''));
        const ledger = [...recorded.map(([position, text]) => row(`${id}:h${position}`, said('agent', text))), ...Array.from({ length: live }, (_, i) => row(`${id}:${i}`, i < 4 ? said('agent', `live ${i}`) : tool(i)))];
        const host = new SessionHost({ userData: dir, driverFor, processTree: tree });
        hosts.push(host);
        vi.spyOn(host, 'ledgerFor').mockReturnValue(ledger);
        const window = ledger.slice(-MOBILE_TAIL);
        // CONTROL: where the window begins is what this run says it is.
        expect(window[0]!.id).toBe(live > MOBILE_TAIL ? `${id}:6` : `${id}:h12.5`);
        const pages = new OlderChat((agentId, ask) => host.olderMessages(agentId as AgentId, ask), PHONE_OLDER);
        pages.sync(id, window);
        for (let n = 0; n < 20 && pages.pages.more && pages.pages.problem === null; n += 1) { pages.load(); await vi.waitFor(() => { expect(pages.pages.loading).toBe(false); }, { timeout: 10_000 }); }
        expect(pages.pages).toMatchObject({ more: false, problem: null });
        expect([...texts(pages.pages.rows), ...texts(window)]).toEqual([...recorded.map(([, text]) => text), 'live 0', 'live 1', 'live 2', 'live 3']);
    });

    it('a run of thousands of tool rows holds nothing to show: the log answers in the same request', async () => {
        const id = mintAgentId();
        await log(sessionsDir(dir), id, [said('you', 'the question'), said('agent', 'the answer')]);
        const host = new SessionHost({ userData: dir, driverFor, processTree: tree });
        hosts.push(host);
        vi.spyOn(host, 'ledgerFor').mockReturnValue([row(`${id}:h1`, said('you', 'the question')), row(`${id}:h2`, said('agent', 'the answer')), ...Array.from({ length: 3000 }, (_, i) => row(`${id}:${i}`, tool(i)))]);
        const reply = await host.olderMessages(id, { before: `${id}:2800`, ...PHONE_PAGE });
        expect(reply).toMatchObject({ ok: true, before: null });
        expect(texts((reply as { rows: readonly TimedEvent[] }).rows)).toEqual(['the question', 'the answer']);
    });

    it('a ledger from its first row is whole: the page before a row ends the conversation', () => {
        const ledger = [row(`${A}:0`, said('you', 'one')), row(`${A}:1`, said('agent', 'two')), row(`${A}:2`, tool(2))];
        const page = readLedgerBefore(ledger, { before: `${A}:2` });
        expect(page?.before).toBeNull();
        expect(texts(page?.rows ?? [])).toEqual(['one', 'two']);
    });
});

const tree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
const driverFor: DriverFor = () => (() => ({ start: () => {}, prompt: () => {}, kill: () => {}, get running() { return true; }, get cliSessionId() { return null; } })) as unknown as SessionDriverFactory;

describe('over the phone’s link', () => {
    const REFUSAL = '"agents.olderMessages" is not a bridge method';
    /** A paired phone on a host named `alphar`; `answer` stands for that host's answer to the ask (absent = the host's own). */
    async function phone(answer?: (id: number) => readonly unknown[]) {
        const asked: unknown[][] = [];
        const api: HostApi = {
            invoke: async (method, args) => {
                if (method === 'agents.olderMessages') { asked.push([...args]); return { ok: true, rows: [], before: 4 }; }
                if (method === 'snapshot') return { agents: [{ id: A, name: 'atlas', workspaceId: 'tynn' }], workspaces: [{ id: 'tynn', path: '/w/tynn', agentsKnown: true }], deckItems: [], signals: {} };
                return { ok: true };
            },
            onEvent: () => () => {},
            workspaceOfAgent: () => 'tynn',
        };
        const connections: Array<(c: ReturnType<typeof inMemoryPair>['server']) => void> = [];
        const devices = await DeviceStore.open(dir, { now: () => 1, random: () => 'tok' });
        const host = new RemoteHost({ confirm: allowEveryPairing, api, hostName: 'alphar', baton: new Baton(), pins: new PairingPins({ now: () => 1, random: () => 0.5 }), devices, transport: { onConnection: (cb) => { connections.push(cb); return () => {}; } } });
        const pair = inMemoryPair();
        for (const cb of connections) cb(pair.server);
        const heard: Array<(text: string) => void> = [];
        const client: ClientTransport = {
            ...pair.client,
            onMessage: (cb) => { heard.push(cb); return pair.client.onMessage(cb); },
            send: (text) => {
                const m = JSON.parse(text) as { kind: string; id: number; method?: string };
                if (answer === undefined || m.method !== 'agents.olderMessages') { pair.client.send(text); return; }
                queueMicrotask(() => { for (const reply of answer(m.id)) for (const cb of heard) cb(JSON.stringify(reply)); });
            },
        };
        const { code } = host.issuePin();
        const link = connectRemote(client, { kind: 'pin', code, label: 'phone' }, 'phone', { profile: 'mobile', windows: new AgentWindows() });
        expect(await link.ready).toMatchObject({ ok: true });
        const reply = await link.bridge.agents.olderMessages!(A, { before: `${A}:7`, ...PHONE_PAGE });
        link.close();
        await devices.flushed();
        return { reply, asked };
    }

    it('the ask and its bounds reach the host as they were sent', async () => {
        expect(await phone()).toEqual({ reply: { ok: true, rows: [], before: 4 }, asked: [[A, { before: `${A}:7`, ...PHONE_PAGE }]] });
    });

    it('a host too old to be asked is said as that, in either form one answers in', async () => {
        const forms = [(id: number) => [{ kind: 'result', id, ok: false, reason: REFUSAL, code: 'unsupported' }], () => [{ kind: 'refused', reason: REFUSAL }]];
        for (const form of forms) {
            expect((await phone(form)).reply).toEqual({ ok: false, tooOld: true, reason: 'alphar runs an older Genie, which cannot send earlier messages. Update Genie there to see them.' });
        }
    });

    it('CONTROL: any other refusal keeps its own words, and can be tried again', async () => {
        expect((await phone((id) => [{ kind: 'result', id, ok: false, reason: 'the disk said no' }])).reply).toEqual({ ok: false, reason: 'the disk said no' });
    });
});
