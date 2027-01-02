import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PIN_BACK_MS, PIN_LIMITS, PIN_TOLD_AFTER_MS, holdPins, messageTitle, pinMark, pinOfMessage, pinsFresh, pinsShown, stepsMarkdown, type PinView } from '../src/core/pins.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { inMemoryPair, type PreAuth, type ServerConnection, type WireMessage } from '../src/core/remote-protocol.js';
import type { LocalFramePort } from '../src/core/local-frame.js';
import { GENIE_SKILLS } from '../src/main/agent-skills.js';
import { buildHostApi } from '../src/main/host-api.js';
import type { Caller } from '../src/main/mcp-tools.js';
import { pinTools } from '../src/main/mcp-tools-pin.js';
import { PinStore, pinsOwnAnswers, type PinStorePorts } from '../src/main/pin-store.js';
import { hostRemoteApi } from '../src/main/remote-access-host.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost } from '../src/main/remote-host.js';
import { localSession } from '../src/renderer/local-session.js';
import { AgentWindows, connectRemote, type RemoteOptions } from '../src/renderer/remote-bridge.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';
import { protocolContractDeps } from './support/protocol-contract-deps.js';

/** WHAT IS PINNED FOR THE PERSON (Tynn #1611): kept by the host, an agent's own to change, the person's to take off. */
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
const A = { agentId: 'agent-a', workspaceId: 'shop' }, B = { agentId: 'agent-b', workspaceId: 'billing' };
const AGENTS: Record<string, { name: string; workspaceId: string }> = { 'agent-a': { name: 'atlas', workspaceId: 'shop' }, 'agent-b': { name: 'wren', workspaceId: 'billing' } };
const INFO = { title: 'Answers to your three questions', text: '**1.** Yes.\n\n**2.** For 30 days.' };
const TODO = { title: 'Switch on the live payments', steps: ['Open the [dashboard](https://pay.example.com).', 'Press Activate.'] };

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1611-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

async function rig(over: Partial<PinStorePorts> = {}) {
    let now = Date.UTC(2026, 11, 30, 9);
    const told: [string, string][] = [], waits: { ms: number; run: () => void }[] = [], logged: string[] = [];
    const ports: PinStorePorts = { home: dir, agent: (id) => AGENTS[id] ?? null, workspaceName: (id) => ({ shop: 'storefront', billing: 'billing-api' })[id] ?? null, tell: async (id, text) => { told.push([id, text]); }, now: () => now, later: (ms, run) => { waits.push({ ms, run }); }, log: (line) => { logged.push(line); }, ...over };
    const store = await PinStore.open(ports);
    const added = async (by: typeof A, kind: 'info' | 'todo', given: object) => { const r = await store.add(by, kind, given); if (!r.ok) throw new Error(r.reason); return r.pin; };
    return { store, ports, told, waits, logged, added, pass: (ms: number) => { now += ms; }, reopen: () => PinStore.open(ports), late: async () => { for (const w of waits.splice(0)) w.run(); await store.act({ kind: 'see', id: 'none' }); } };
}
const message = (over: object = {}) => ({ kind: 'message', agentId: 'agent-a', who: 'agent', at: 1000, text: 'The staging copy runs.\nMore of it.', ...over });

describe('the host keeps them', () => {
    it('a text with its title and whole Markdown, a to-do with its steps, each with its agent and workspace', async () => {
        const { store, added } = await rig();
        await added(A, 'info', INFO);
        await added(B, 'todo', TODO);
        expect(store.list().pins).toMatchObject([
            { kind: 'info', ...INFO, agentName: 'atlas', workspaceName: 'storefront', rev: 1, seen: 0 },
            { kind: 'todo', ...TODO, text: '', agentName: 'wren', workspaceName: 'billing-api' },
        ]);
        expect(store.list().pins[0]).not.toHaveProperty('steps');
        expect(stepsMarkdown(['One\nand more', 'Two'])).toBe('1. One\n   and more\n2. Two');
    });

    it('A RESTART LEAVES THEM AS THEY ARE, in one file of this machine that names no account', async () => {
        const { store, added, reopen } = await rig();
        await added(A, 'info', INFO); await added(A, 'todo', TODO); await store.act(message());
        const was = store.list();
        expect(was.pins).toHaveLength(3);
        expect((await reopen()).list()).toEqual(was);
        const kept = await readFile(join(dir, 'runtime', 'pins.json'), 'utf8');
        expect(kept).not.toMatch(/account/i);
    });

    it('a file that cannot be read is left as it is, and said', async () => {
        const first = await rig();
        await first.added(A, 'info', INFO);
        const file = join(dir, 'runtime', 'pins.json');
        await writeFile(file, '{"v":1,"pins":[{"id":7}]}');
        const { store, logged } = await rig();
        expect(store.list()).toMatchObject({ pins: [], problem: expect.stringContaining('left as it is') });
        expect(await store.add(A, 'info', INFO)).toMatchObject({ ok: false, reason: expect.stringContaining('nothing was changed') });
        expect(await readFile(file, 'utf8')).toBe('{"v":1,"pins":[{"id":7}]}');
        expect(logged).toHaveLength(1);
    });

    it('a to-do may begin with Do; a question is still refused, with its mark or without', async () => {
        const { store } = await rig();
        expect(await store.add(A, 'todo', { ...TODO, title: 'Do the DNS change' })).toMatchObject({ ok: true });
        for (const title of ['Do you want the DNS change?', 'Should I merge it', 'Which port']) expect(await store.add(A, 'todo', { ...TODO, title }), title).toMatchObject({ ok: false, reason: expect.stringContaining('ForceTheQuestion') });
    });

    it('steps that are no list of texts make the file unreadable too, rather than break the page', async () => {
        const first = await rig();
        await first.added(A, 'todo', { title: 'Do it', steps: ['One'] });
        const file = join(dir, 'runtime', 'pins.json'), whole = JSON.parse(await readFile(file, 'utf8'));
        expect((await rig()).store.list().pins).toHaveLength(1);
        for (const steps of ['One', [1], { 0: 'One' }, null]) {
            await writeFile(file, JSON.stringify({ ...whole, pins: [{ ...whole.pins[0], steps }] }));
            expect((await rig()).store.list(), JSON.stringify(steps)).toMatchObject({ pins: [], problem: expect.stringContaining('left as it is') });
        }
    });

    it('A FULL LIST REFUSES THE NEW ONE, says what to do, and drops nothing: an agent’s own, and the person’s messages', async () => {
        const { store, added } = await rig();
        for (let i = 0; i < PIN_LIMITS.agent; i++) await added(A, 'info', { title: `Text ${i}`, text: 'x' });
        const no = await store.add(A, 'info', INFO);
        expect(no).toMatchObject({ ok: false, reason: expect.stringMatching(/10 pins.*Nothing was pinned.*change one of yours.*ask the person/) });
        expect(store.listFor('agent-a').map((p) => p.title)).toEqual(Array.from({ length: PIN_LIMITS.agent }, (_, i) => `Text ${i}`));
        // Its own limit: another agent has room.
        await added(B, 'info', INFO);
        for (let i = 0; i < PIN_LIMITS.person; i++) expect(await store.act(message({ text: `Message ${i}` }))).toMatchObject({ ok: true });
        expect(await store.act(message({ text: 'One more' }))).toMatchObject({ ok: false, reason: expect.stringMatching(/100 messages are pinned.*Nothing was dropped.*Take one off/) });
        expect(store.list().pins).toHaveLength(PIN_LIMITS.agent + 1 + PIN_LIMITS.person);
    });

    it('changes asked for at once are made one after the other, and none is lost', async () => {
        const { store, reopen } = await rig();
        await Promise.all(Array.from({ length: 8 }, (_, i) => store.add(A, 'info', { title: `Text ${i}`, text: 'x' })));
        expect((await reopen()).list().pins).toHaveLength(8);
    });

    it('it names them as they are called now, and as they were once they are gone', async () => {
        const agents: Record<string, { name: string; workspaceId: string }> = { 'agent-a': { name: 'atlas', workspaceId: 'shop' } };
        const { store, added } = await rig({ agent: (id) => agents[id] ?? null });
        await added(A, 'info', INFO);
        agents['agent-a'] = { name: 'atlas-two', workspaceId: 'shop' };
        expect(store.list().pins[0]!.agentName).toBe('atlas-two');
        delete agents['agent-a'];
        expect(store.list().pins[0]!.agentName).toBe('atlas');
    });
});

describe('an agent and its own pins', () => {
    it('NEVER CHANGES, TAKES OFF OR LISTS ANOTHER AGENT’S, NOR A MESSAGE THE PERSON PINNED from its own chat', async () => {
        const { store, added } = await rig();
        const theirs = await added(B, 'info', INFO), pinned = await store.act(message());
        const was = store.list();
        for (const id of [theirs.id, pinned.ok ? pinned.id : '']) {
            expect(await store.change(A, id, { title: 'Mine now' })).toMatchObject({ ok: false, reason: expect.stringContaining('none of your pins') });
            expect(await store.withdraw(A, id)).toMatchObject({ ok: false, reason: expect.stringContaining('none of your pins') });
        }
        expect(store.listFor('agent-a')).toEqual([]);
        expect(store.list()).toEqual(was);
    });

    it('A TEXT IT CHANGED AFTER THE PERSON SAW IT is marked changed, until it is seen as it is now', async () => {
        const { store, added } = await rig();
        const { id } = await added(A, 'info', INFO);
        const now = () => store.list().pins[0]!;
        expect(pinMark(now())).toBe('new');
        await store.act({ kind: 'see', id, rev: 1 });
        expect([pinMark(now()), pinsFresh(store.list().pins)]).toEqual([null, false]);
        await store.change(A, id, { text: 'Now it is 60 days.' });
        expect(now()).toMatchObject({ title: INFO.title, text: 'Now it is 60 days.', rev: 2, seen: 1 });
        expect([pinMark(now()), pinsFresh(store.list().pins)]).toEqual(['changed', true]);
        // What was seen is what was drawn: an older revision does not take the mark off the newer text.
        await store.act({ kind: 'see', id, rev: 1 });
        expect(pinMark(now())).toBe('changed');
        await store.act({ kind: 'see', id, rev: 2 });
        expect(pinMark(now())).toBeNull();
        // The same text again is no change.
        await store.change(A, id, { text: 'Now it is 60 days.' });
        expect(pinMark(now())).toBeNull();
    });

    it('ONE IT TAKES OFF DOES NOT DISAPPEAR: the person still has it, marked, and puts it away', async () => {
        const { store, added, reopen } = await rig();
        const { id } = await added(A, 'info', INFO);
        await store.act({ kind: 'see', id, rev: 1 });
        expect(await store.withdraw(A, id)).toMatchObject({ ok: true });
        expect((await reopen()).list().pins.map((p) => [p.id, pinMark(p)])).toEqual([[id, 'withdrawn']]);
        // Changed, it is pinned again.
        await store.change(A, id, { text: 'After all.' });
        expect(pinMark(store.list().pins[0]!)).toBe('changed');
        await store.withdraw(A, id);
        await store.act({ kind: 'off', id });
        expect(store.list().pins).toEqual([]);
    });

    it('what is not a pin is refused in words, and nothing is pinned', async () => {
        const { store } = await rig();
        for (const [kind, given, why] of [
            ['info', { text: 'x' }, /`title` is needed/], ['info', { title: 'x' }, /`text` is needed/], ['info', { ...INFO, steps: ['a'] }, /`steps` is for a to-do/],
            ['info', { title: 'x', text: 'y'.repeat(20_001) }, /at most 20000/], ['info', { title: 'z'.repeat(121), text: 'y' }, /at most 120/],
            ['todo', { title: 'x' }, /`steps` is needed/], ['todo', { title: 'x', steps: 'a' }, /list of texts/], ['todo', { title: 'x', steps: Array.from({ length: 21 }, () => 'a') }, /at most 20/],
            ['todo', { title: 'Which colour do you want?', steps: ['Say it'] }, /ForceTheQuestion/],
        ] as const) expect(await store.add(A, kind, given), JSON.stringify(given).slice(0, 60)).toMatchObject({ ok: false, reason: expect.stringMatching(why) });
        expect(store.list().pins).toEqual([]);
        const r = await store.add(A, 'todo', { title: 'x', steps: ['1. First', ' 2) Second ', ''] });
        expect(r).toMatchObject({ ok: true, pin: { steps: ['First', 'Second'] } });
    });
});

describe('the person', () => {
    it('A CLICK PINS A MESSAGE, THE SAME AGAIN PINS NOTHING TWICE, and it is known after a restart though its id is new', async () => {
        const { store, reopen } = await rig();
        const a = await store.act(message({ who: 'peer', from: 'wren → atlas' })), again = await store.act(message({ who: 'peer', from: 'wren → atlas' }));
        expect(a).toEqual(again);
        expect(store.list().pins).toMatchObject([{ kind: 'message', title: 'The staging copy runs.', text: 'The staging copy runs.\nMore of it.', who: 'peer', from: 'wren → atlas', agentName: 'atlas', workspaceName: 'storefront', at: 1000 }]);
        const pins = (await reopen()).list().pins, said = { agentId: 'agent-a', who: 'peer', at: 1400, text: 'The staging copy runs.\nMore of it.' } as const;
        expect(pinOfMessage(pins, said)?.id).toBe(a.ok ? a.id : '');
        for (const other of [{ agentId: 'agent-b' }, { who: 'agent' as const }, { text: 'Other' }, { at: 60_000 }]) expect(pinOfMessage(pins, { ...said, ...other })).toBeNull();
        expect(messageTitle('## **Staging** `runs`')).toBe('Staging runs');
    });

    it('TAKES ONE OFF AND PUTS IT BACK, as it was; after a week it is really gone', async () => {
        const { store, added, reopen, pass } = await rig();
        const { id } = await added(A, 'info', INFO), was = store.list();
        await store.act({ kind: 'off', id });
        expect(store.list().pins).toEqual([]);
        expect(store.listFor('agent-a')).toEqual([]);
        expect(await store.change(A, id, { text: 'x' })).toMatchObject({ ok: false, reason: expect.stringContaining('the person took this pin off') });
        expect(await (await reopen()).act({ kind: 'back', id })).toEqual({ ok: true, id });
        expect((await reopen()).list()).toEqual(was);
        await store.act({ kind: 'off', id });
        pass(PIN_BACK_MS + 1);
        await store.act(message());
        expect(await store.act({ kind: 'back', id })).toMatchObject({ ok: false });
        expect(await readFile(store.file, 'utf8')).not.toContain(id);
    });

    it('TICKS A TO-DO, and its agent is told once; undone in time, nobody is told; undone later, the agent hears that too', async () => {
        const { store, added, told, waits, late, reopen } = await rig();
        const { id } = await added(B, 'todo', TODO);
        await store.act({ kind: 'off', id });
        expect(told).toEqual([]);
        expect(waits.map((w) => w.ms)).toEqual([PIN_TOLD_AFTER_MS]);
        await store.act({ kind: 'back', id });
        await late();
        expect(told).toEqual([]);
        await store.act({ kind: 'off', id });
        await late();
        expect(told).toEqual([['agent-b', expect.stringContaining(`Done: ${TODO.title}`)]]);
        await store.act({ kind: 'back', id });
        expect(told[1]).toEqual(['agent-b', expect.stringContaining('Not done after all')]);
        // Ticked, and Genie stops before the word went out: the next start sends it.
        await store.act({ kind: 'off', id });
        waits.length = 0;
        await reopen();
        expect(waits).toHaveLength(1);
    });

    it('a text taken off tells no agent, and neither does a to-do its agent took off first', async () => {
        const { store, added, waits } = await rig();
        const info = await added(A, 'info', INFO), todo = await added(A, 'todo', TODO);
        await store.withdraw(A, todo.id);
        for (const { id } of [info, todo]) await store.act({ kind: 'off', id });
        expect(waits).toEqual([]);
    });

    it('nothing else a window sends does anything', async () => {
        const { store, added } = await rig();
        const { id } = await added(A, 'info', INFO), was = store.list();
        for (const bad of [null, 'off', {}, { kind: 'off' }, { kind: 'drop', id }, { kind: 'see', id, rev: 9 }, { kind: 'see', id, rev: 'x' }, message({ who: 'system' }), message({ at: 'now' }), message({ text: ' ' }), message({ agentId: 'nobody' })]) await store.act(bad);
        expect(store.list()).toEqual(was);
    });
});

describe('the list while it is looked at', () => {
    const pin = (id: string, pinnedAt: number, over: Partial<PinView> = {}): PinView => ({ id, kind: 'info', title: id, text: 'x', agentId: 'a', agentName: 'atlas', workspaceId: 'shop', workspaceName: 'storefront', at: pinnedAt, pinnedAt, rev: 1, seen: 1, ...over });
    it('opens newest first; from then on WHAT COMES GOES BELOW AND WHAT GOES KEEPS ITS PLACE', () => {
        const first = holdPins(null, [pin('one', 1), pin('three', 3), pin('two', 2)]);
        expect(first.map((h) => h.pin.id)).toEqual(['three', 'two', 'one']);
        const then = holdPins(first, [pin('one', 1), pin('three', 3, { title: 'Three, changed' }), pin('five', 5), pin('four', 4)]);
        expect(then.map((h) => [h.pin.title, h.off])).toEqual([['Three, changed', false], ['two', true], ['one', false], ['four', false], ['five', false]]);
        expect(holdPins(then, [pin('two', 2)]).filter((h) => !h.off).map((h) => h.pin.id)).toEqual(['two']);
    });
    it('a hibernated workspace’s are out of sight', () => {
        expect(pinsShown([pin('a', 1), pin('b', 2, { workspaceId: 'asleep' })], new Set(['asleep'])).map((p) => p.id)).toEqual(['a']);
    });
});

describe('the `pin` tool', () => {
    const CALLERS: Record<string, Caller> = Object.fromEntries([['key-a', A, 'atlas'], ['key-b', B, 'wren']].map(([key, who, name]) => [key as string, { ...(who as typeof A), agentName: name as string, workspaceName: 'x' } as unknown as Caller]));
    const tool = async () => {
        const r = await rig(), [t] = pinTools({ resolveCaller: (key) => CALLERS[key] ?? null, pins: r.store });
        const as = (key: string) => async (args: Record<string, unknown>) => { const a = await t!.handler(args as never, { server: 'genie', tool: 'pin', headers: { 'genie-session': key } }); return { ...JSON.parse(a.text), isError: a.isError }; };
        return { ...r, a: as('key-a'), b: as('key-b'), nobody: as('key-z'), definition: t!.definition };
    };
    it('pins, lists, changes and takes off the caller’s own, whoever it says it is', async () => {
        const { a, b, store } = await tool();
        const r = await a({ action: 'add', kind: 'info', ...INFO });
        expect(r).toMatchObject({ ok: true, isError: false, pin: { ...INFO, seen: false } });
        expect((await b({ action: 'list' })).pins).toEqual([]);
        expect(await b({ action: 'change', id: r.pin.id, title: 'Mine' })).toMatchObject({ ok: false, isError: true });
        expect(await b({ action: 'remove', id: r.pin.id })).toMatchObject({ ok: false, isError: true });
        expect(await b({ action: 'remove', id: r.pin.id, agentId: 'agent-a' })).toMatchObject({ ok: false, error: expect.stringContaining('`agentId` is not something') });
        expect(await a({ action: 'change', id: r.pin.id, title: 'Four answers' })).toMatchObject({ ok: true, pin: { title: 'Four answers', text: INFO.text } });
        expect(await a({ action: 'remove', id: r.pin.id })).toMatchObject({ ok: true, what_now: expect.stringContaining('The person sees that you took it off') });
        expect((await a({ action: 'list' })).pins).toMatchObject([{ id: r.pin.id, taken_off: expect.any(String) }]);
        expect(store.list().pins).toHaveLength(1);
    });
    it('refuses who it does not know, what it does not take, and one too many, in words', async () => {
        const { a, nobody } = await tool();
        expect(await nobody({ action: 'list' })).toMatchObject({ ok: false });
        expect(await a({ action: 'tick', id: 'x' })).toMatchObject({ ok: false, error: expect.stringContaining('add, change, remove, list') });
        expect(await a({ action: 'add', title: 'x' })).toMatchObject({ ok: false, error: expect.stringContaining('`kind`') });
        expect(await a({ action: 'add', kind: 'message', title: 'x' })).toMatchObject({ ok: false, error: expect.stringContaining('info') });
        for (let i = 0; i < PIN_LIMITS.agent; i++) await a({ action: 'add', kind: 'info', title: `${i}`, text: 'x' });
        expect(await a({ action: 'add', kind: 'todo', ...TODO })).toMatchObject({ ok: false, isError: true, error: expect.stringContaining('Nothing was pinned, and nothing was dropped') });
    });
    it('ITS TEXT AND THE GUIDE SAY WHEN TO PIN: when the person asks, answers they asked for, to-dos for them; a question goes to ForceTheQuestion', async () => {
        const { definition } = await tool();
        const guide = (name: string) => GENIE_SKILLS.find((s) => s.name === name)!.body;
        const attention = guide('genie-attention').split('\n').find((l) => l.startsWith('- Use `pin`'))!;
        for (const [what, text] of [['tool', definition.description], ['guide', attention]] as const) {
            expect(text, what).toMatch(/person asks (you )?to pin something/);
            expect(text, what).toMatch(/answer they asked for/);
            expect(text, what).toMatch(/to-do only they can do/);
            expect(text, what).toMatch(/question/);
            expect(text, what).toMatch(/password/);
        }
        expect(definition.description).toContain('ask it with ForceTheQuestion');
        expect(guide('genie')).toMatch(/^- `pin` to pin a text or a to-do/m);
    });
});

describe('who may, over the one protocol', () => {
    let devices: DeviceStore;
    const closes: (() => void)[] = [];
    beforeEach(async () => { let seq = 0; devices = await DeviceStore.open(dir, { now: Date.now, random: () => `w1611-${++seq}` }); });
    afterEach(async () => { for (const close of closes.splice(0)) close(); await tick(); await devices.flushed(); });
    async function served() {
        const r = await rig(), { id } = await r.added(A, 'info', INFO);
        const api = hostRemoteApi({ hostName: 'pin-host', own: pinsOwnAnswers(() => r.store), alone: buildHostApi(protocolContractDeps(dir)), pins: r.store });
        let accept!: (connection: ServerConnection) => void;
        const host = new RemoteHost({ api, hostName: 'pin-host', baton: new Baton(), devices, pins: new PairingPins({ now: Date.now }), confirm: allowEveryPairing, transport: { onConnection: (listener) => { accept = listener; return () => {}; } } });
        const LOCAL: PreAuth = { kind: 'local', label: 'local', isOwner: true, workspaceId: null, readonly: false };
        const window = async (paired: boolean, drive = true, over: RemoteOptions = {}) => {
            const pair = inMemoryPair();
            accept(paired ? pair.server : { ...pair.server, preAuth: LOCAL });
            const client = connectRemote(pair.client, paired ? { kind: 'pin', code: host.issuePin().code } : { kind: 'local' }, 'a window', { ...(paired && drive ? { drive: true } : {}), ...over }); closes.push(() => client.close());
            expect(await client.ready).toEqual({ ok: true });
            await settle();
            return client.bridge.pins!;
        };
        /** Genie's own window as it really is: its session over the frame port. */
        const ownWindow = () => {
            const listeners = new Set<Parameters<LocalFramePort['onFrame']>[0]>(), open = new Map<string, ReturnType<typeof inMemoryPair>['client']>();
            return localSession({
                onFrame: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
                send: (action, handle, text) => {
                    if (action === 'frame') { open.get(handle)?.send(text); return; }
                    if (action === 'close') { open.get(handle)?.close(); open.delete(handle); return; }
                    const pair = inMemoryPair();
                    pair.client.onMessage((back) => { for (const l of listeners) l('frame', handle, back); });
                    open.set(handle, pair.client);
                    accept({ ...pair.server, preAuth: LOCAL });
                },
            }).pins;
        };
        const guest = async (over: Partial<PreAuth>) => {
            const pair = inMemoryPair(), frames: WireMessage[] = [];
            pair.client.onMessage((text) => { frames.push(JSON.parse(text) as WireMessage); });
            accept({ ...pair.server, preAuth: { kind: 'relay', label: 'pat', isOwner: false, workspaceId: null, readonly: false, ...over } as PreAuth }); closes.push(() => pair.client.close());
            let n = 0;
            const send = async (frame: unknown) => { const from = frames.length; pair.client.send(JSON.stringify(frame)); return vi.waitFor(() => { const said = frames.slice(from).filter((f) => f.kind !== 'event').at(-1); if (!said) throw new Error('no answer yet'); return said as unknown as { ok: boolean; value?: any; reason?: string }; }, 5000); };
            await send({ kind: 'hello', auth: { kind: 'relay' } });
            return { call: (method: string, ...args: unknown[]) => send({ kind: 'call', id: ++n, method, args }), told: () => frames.filter((f) => f.kind === 'event' && (f as { channel?: string }).channel === 'pins').length };
        };
        return { ...r, id, window, ownWindow, guest };
    }
    it.each([['this machine’s own window', false], ['the owner’s window on another machine', true]])('%s reads and changes them, and every other one hears it', async (_who, paired) => {
        const { store, id, window, ownWindow } = await served();
        const mine = paired ? await window(true) : ownWindow(), other = await window(!paired);
        let heard = 0;
        other.subscribe(() => { heard += 1; });
        await settle();
        expect(heard).toBe(1);
        expect((await mine.list())!.pins).toMatchObject([{ id, ...INFO }]);
        expect(await mine.act({ kind: 'off', id })).toEqual({ ok: true, id });
        await vi.waitFor(() => expect(heard).toBe(2));
        expect((await other.list())!.pins).toEqual([]);
        expect(await mine.act({ kind: 'back', id: 'pin_none' })).toEqual({ ok: false, reason: 'That pin is not here any more' });
        expect(store.list().pins).toEqual([]);
    });
    it('A WINDOW THAT ONLY LOOKS reads them and changes nothing: one that does not drive, and a guest with View', async () => {
        const { store, id, window, guest } = await served();
        const was = store.list();
        expect(await (await window(true, false)).act({ kind: 'off', id })).toMatchObject({ ok: false, reason: expect.stringContaining('Nobody is driving') });
        const pat = await guest({ readonly: true });
        expect((await pat.call('pins.list')).value.pins).toHaveLength(1);
        expect(await pat.call('pins.act', { kind: 'off', id })).toMatchObject({ ok: false });
        await pat.call('baton.take');
        expect(await pat.call('pins.act', { kind: 'off', id })).toMatchObject({ ok: false });
        expect(store.list()).toEqual(was);
        await store.act(message());
        await vi.waitFor(() => expect(pat.told()).toBe(1));
    });
    it('THE OWNER’S PHONE reads them, ticks one off, puts it back and hears each change; one that does not drive changes nothing', async () => {
        const { store, id, window } = await served();
        const phone = await window(true, true, { profile: 'mobile', windows: new AgentWindows() }), looks = await window(true, false, { profile: 'mobile', windows: new AgentWindows() });
        let heard = 0;
        phone.subscribe(() => { heard += 1; });
        await settle();
        expect((await phone.list())!.pins).toMatchObject([{ id, ...INFO }]);
        await store.act(message());
        await vi.waitFor(() => expect(heard).toBe(2));
        expect((await looks.list())!.pins).toHaveLength(2);
        expect(await looks.act({ kind: 'off', id })).toMatchObject({ ok: false });
        expect(await phone.act({ kind: 'off', id })).toEqual({ ok: true, id });
        expect(store.list().pins.some((p) => p.id === id)).toBe(false);
        expect(await phone.act({ kind: 'back', id })).toEqual({ ok: true, id });
        expect(store.list().pins.some((p) => p.id === id)).toBe(true);
    });
    it('A LINK TO ONE WORKSPACE is shown none, not even of that workspace, and hears nothing of them', async () => {
        const { store, id, guest } = await served();
        const pat = await guest({ workspaceId: 'shop' });
        expect(await pat.call('pins.list')).toMatchObject({ ok: false, reason: expect.stringContaining('not part of the workspace this link shares') });
        await pat.call('baton.take');
        expect(await pat.call('pins.act', { kind: 'off', id })).toMatchObject({ ok: false });
        await store.act(message());
        await settle();
        expect(pat.told()).toBe(0);
        expect(store.list().pins).toHaveLength(2);
    });
});
