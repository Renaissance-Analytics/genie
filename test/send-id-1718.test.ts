import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatThreadFrom } from '../src/core/chat-view.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { remoteOffer } from '../src/core/protocol-version.js';
import type { DriverEvents } from '../src/core/session.js';
import { SessionHost } from '../src/main/session-host.js';
import { resourceDoor } from './support/local-resource-door.js';

/**
 * THE HOST WRITES THE WINDOW'S ID INTO THE MESSAGE'S ROW (Tynn #1718), whatever became of the message there: the window waits for that row
 * and for no other. A host from before that is never sent the id, for it reads the place as files and refuses the message.
 */
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });
const ID = '5f0c1a52-made-up-1718', NEXT = '6a1d2b63-made-up-1718';

async function open(provider: 'claude' | 'codex' = 'claude') {
    const dir = await mkdtemp(join(tmpdir(), 'genie-send-id-'));
    let events: DriverEvents = {}, busy = false;
    const host = new SessionHost({
        userData: dir, processTree: { snapshot: () => [], killTree: () => ({ killed: 0, refused: false }) },
        driverFor: () => (options) => {
            events = options.events;
            return { start() {}, kill() { busy = false; }, cancel() {}, cliSessionId: null, prompt() { if (provider === 'codex' && busy) throw new Error('a turn runs'); busy = true; } };
        },
    });
    const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', name: 'worker', provider });
    expect(host.start(record, dir)).toEqual({ ok: true });
    cleanups.push(async () => { host.stopAll(); await host.settled(); await rm(dir, { recursive: true, force: true }); });
    const thread = () => chatThreadFrom({ agent: { ...record, fidelity: 'declared' }, session: host.probe(record.id), rows: host.ledgerFor(record.id) } as never, record.id, [], Date.now);
    const send = (text: string, sendId?: string) => (host.promptWith as (...a: unknown[]) => unknown)(record.id, text, [], 'you', sendId);
    return { host, record, thread, send, end: () => { busy = false; events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: null }); } };
}

describe('in the row', () => {
    it('handed over at once', async () => {
        const s = await open();
        expect(s.send('hello', ID)).toEqual({ ok: true });
        expect(s.thread().messages.filter((m) => m.who === 'you').map((m) => [m.text, (m as { sendId?: string }).sendId])).toEqual([['hello', ID]]);
    });
    it('queued behind a turn, and still so once it has gone', async () => {
        const s = await open('codex');
        s.send('first', ID);
        s.send('second', NEXT);
        const yours = () => s.thread().messages.filter((m) => m.who === 'you').map((m) => [m.text, (m as { sendId?: string }).sendId]);
        expect(yours()).toEqual([['first', ID], ['second', NEXT]]);
        s.end();
        expect(yours()).toEqual([['first', ID], ['second', NEXT]]);
    });
    it('CONTROL: from an older window it has none', async () => {
        const s = await open();
        s.send('hello');
        expect('sendId' in s.thread().messages.find((m) => m.who === 'you')!).toBe(false);
    });
});

describe('over the wire', () => {
    const prompted = async (host: Record<string, unknown> = {}) => {
        const promptWith = vi.fn((..._a: unknown[]) => ({ ok: true as const }));
        const f = await resourceDoor(cleanups, {}, { host: { start: () => ({ ok: true }), stop: () => true, cancel: () => ({ ok: true }), resumeLimit: () => {}, prompt: () => true, answerApproval: () => ({ ok: false }), resolvePrompt: async () => ({ ok: false }), subscribe: () => () => {}, promptWith, ...host } });
        return { f, promptWith };
    };
    it('this computer’s window: the id reaches the host', async () => {
        const { f, promptWith } = await prompted(), c = await f.client();
        expect(await (c.bridge.prompt as (...a: unknown[]) => Promise<unknown>)('agent_a', 'hello', undefined, ID)).toMatchObject({ ok: true });
        expect(promptWith.mock.calls).toEqual([['agent_a', 'hello', [], 'you', ID]]);
    });
    it('an older host: never sent the id, so the message is taken as before', async () => {
        const { f, promptWith } = await prompted();
        // What it says of itself has no word of this.
        f.rewrite.frame = (text) => { const m = JSON.parse(text) as { kind: string; capabilities?: string[] }; return m.kind === 'welcome' ? JSON.stringify({ ...m, capabilities: (m.capabilities ?? []).filter((c) => !c.startsWith('send-id@')) }) : text; };
        const c = await f.client();
        expect(await (c.bridge.prompt as (...a: unknown[]) => Promise<unknown>)('agent_a', 'hello', undefined, ID)).toMatchObject({ ok: true });
        expect(f.calls.filter((x) => x.method === 'prompt').map((x) => x.args)).toEqual([['agent_a', 'hello']]);
        expect(promptWith.mock.calls).toEqual([['agent_a', 'hello', [], 'you']]);
    });
    it('an older window: its message is taken, with no id', async () => {
        const { f, promptWith } = await prompted(), raw = await f.raw();
        expect(await raw.call('prompt', ['agent_a', 'hello'])).toMatchObject({ ok: true });
        expect(promptWith.mock.calls).toEqual([['agent_a', 'hello', [], 'you']]);
    });
    it('both say so', () => { for (const track of ['host', 'client'] as const) expect(remoteOffer(track).capabilities.some((c) => c.startsWith('send-id@'))).toBe(true); });
    it('what is no id is none', async () => {
        const { f, promptWith } = await prompted(), raw = await f.raw();
        for (const bad of [7, '', 'a b', 'x'.repeat(65), { id: ID }]) expect(await raw.call('prompt', ['agent_a', 'hello', null, bad])).toMatchObject({ ok: true });
        for (const call of promptWith.mock.calls) expect(call).toEqual(['agent_a', 'hello', [], 'you']);
    });
});
