import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PARTS_MAX_BYTES } from '../src/core/answer-parts.js';
import { remoteOffer, type ProtocolOffer } from '../src/core/protocol-version.js';
import { FRAME_TOO_LARGE } from '../src/core/remote-frame.js';
import { E2E_REST_TEXT_MAX_BYTES } from '../src/main/relay-e2e.js';
import type { RemoteOptions } from '../src/renderer/remote-bridge.js';
import { genies, GUEST_OF_TYNN, OWNER, settle, type Genies } from './support/relay-genies.js';

/**
 * WHAT A MAIL ACTION WAS ANSWERED REACHES ANOTHER MACHINE, HOWEVER LARGE (Tynn #1247). An action's reply over a frame came back
 * as "read the snapshot again" (Tynn #861). But a mail that was asked for is in that reply alone, never in the snapshot, so the
 * window had nothing. Between two Genies that read answers in parts (Tynn #1260) that reply now arrives whole. Any other action's
 * is as it was (deck-answer-ids-only-861.test.ts). Who may ask and what a guest is not told
 * are as they were. Where it cannot be sent (an older Genie on one side, more than parts hold) the window is told in words (Tynn #1271).
 */
const PIN = 'invented-pin-4821', DEVICE = 'invented-device';
const LARGE = 'word '.repeat(200_000);
const reply = (text: string) => ({ seq: 1, mail: { unread: 0, available: true, changed: 0, message: { id: 'm2', text } }, remote: { enabled: true, pin: PIN, devices: [{ id: DEVICE }], connections: [], pairRequests: [{ id: DEVICE }] } });
const without = (offer: ProtocolOffer): ProtocolOffer => ({ ...offer, capabilities: offer.capabilities.filter((c) => !c.startsWith('answer-parts@')) });
const guestOfAll = (cap: 'control' | 'readonly') => ({ sub: 'guest_1', aud_role: GUEST_OF_TYNN.aud_role, src: 'share', share_origin: 'link', cap, scope: ['host:all'] });

let g: Genies;
let acted: unknown[];
beforeEach(() => { acted = []; vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); });
afterEach(() => { (g as Genies | undefined)?.end(); vi.useRealTimers(); });
const host = async (text: string, protocol?: ProtocolOffer) => { g = await genies({ agents: [], act: (action) => { acted.push(action); return reply(text); }, ...(protocol ? { protocol } : {}) }); };
type Answer = { mail?: { message?: { text: string } }; remote?: { pin: unknown; devices: unknown[]; pairRequests: unknown[] } };
const READ = { kind: 'mail.read', id: 'm2' } as const;
/** From a window that drives, as an action takes; what is counted after that is the action's alone. */
async function ask(grant: Record<string, unknown>, options: RemoteOptions = {}, action: unknown = READ): Promise<Answer> {
    const client = await g.connect(grant, { drive: true, ...options });
    await settle();
    g.received.length = 0;
    g.reads.length = 0;
    const asking = client.bridge.features!.act(action as never);
    asking.catch(() => {});
    await settle(600);
    return await asking as unknown as Answer;
}
const wire = () => g.received.join('\n');
const inParts = () => wire().includes('"answerParts"');

it('CONTROL: the reply is more than one frame of the relay', () => { expect(Buffer.byteLength(LARGE)).toBeGreaterThan(2 * E2E_REST_TEXT_MAX_BYTES); });

describe('a host and a window of this release', () => {
    it('it arrives whole, in frames no larger than they may be, and the snapshot is not read for it', async () => {
        await host(LARGE);
        const answer = await ask(OWNER);
        expect(answer.mail?.message?.text === LARGE).toBe(true);
        expect(Math.max(...g.received.map((t) => Buffer.byteLength(t)))).toBeLessThanOrEqual(E2E_REST_TEXT_MAX_BYTES);
        expect(g.reads).toEqual(['features.act']);
        // Pairing is allowed on that machine's own screen only: no request in it.
        expect(answer.remote?.pairRequests).toEqual([]);
    });

    it.each(['mail.list', 'mail.read', 'mail.pictures', 'mail.whose', 'mail.source', 'mail.file', 'mail.delete', 'mail.readAll'])('%s is answered whole; another action’s large reply is still a revision', async (kind) => {
        await host(LARGE);
        expect((await ask(OWNER, {}, { kind, id: 'm2', urls: [] })).mail?.message?.text === LARGE).toBe(true);
        g.end();
        await host(LARGE);
        expect((await ask(OWNER, {}, { kind: 'knowledge.search', query: 'x' })).mail).toBeUndefined();
        expect(inParts()).toBe(false);
        expect(g.reads).toEqual(['features.act', 'features.snapshot']);
    });

    it('CONTROL: one that fits a frame is sent in one, as before', async () => {
        await host('short');
        expect((await ask(OWNER)).mail?.message?.text).toBe('short');
        expect(inParts()).toBe(false);
        expect(g.reads).toEqual(['features.act']);
    });

    it('one that is too large even in parts is refused in words, never answered with nothing (Tynn #1271)', async () => {
        await host('x'.repeat(PARTS_MAX_BYTES));
        await expect(ask(OWNER)).rejects.toThrow(FRAME_TOO_LARGE);
        expect(inParts()).toBe(false);
        expect(g.reads).toEqual(['features.act']);
    });
});

describe('an older Genie on one side', () => {
    it('a host that sends no parts: the window is told in words (Tynn #1271)', async () => {
        await host(LARGE, without(remoteOffer('host')));
        await expect(ask(OWNER)).rejects.toThrow(FRAME_TOO_LARGE);
        expect(inParts()).toBe(false);
        expect(g.reads).toEqual(['features.act']);
    });

    it('a new host with an old window: it is told in words, and is sent no parts it cannot read (Tynn #1271)', async () => {
        await host(LARGE);
        await expect(ask(OWNER, { protocol: without(remoteOffer('client')) })).rejects.toThrow(FRAME_TOO_LARGE);
        expect(inParts()).toBe(false);
        expect(wire()).not.toContain('word word');
        expect(g.reads).toEqual(['features.act']);
    });
});

describe('a guest', () => {
    it('who may only look: refused before the host is asked; not a part of the reply is sent', async () => {
        await host(LARGE);
        await expect(ask(guestOfAll('readonly'))).rejects.toThrow(/read-only/);
        expect(acted).toEqual([]);
        expect(inParts()).toBe(false);
        expect(wire()).not.toContain('word word');
        expect(Buffer.byteLength(wire())).toBeLessThan(2_000);
    });

    it('of the whole workstation, with Control: the reply whole, without that machine’s PIN and devices', async () => {
        await host(LARGE);
        const answer = await ask(guestOfAll('control'));
        expect(answer.mail?.message?.text === LARGE).toBe(true);
        expect(answer.remote).toMatchObject({ pin: null, devices: [], pairRequests: [] });
        expect(JSON.stringify(answer)).not.toMatch(new RegExp(`${PIN}|${DEVICE}`));
    });

    it('of one workspace: may read no mail; the host is not asked', async () => {
        await host(LARGE);
        await expect(ask(GUEST_OF_TYNN)).rejects.toThrow(/full control/);
        expect(acted).toEqual([]);
        expect(wire()).not.toContain('word word');
    });

    // A small reply would fit the frame: only the rule for this guest keeps it from them.
    it.each([['large', LARGE], ['small', 'word word']])('of one workspace: its answer to a question is told as done, never with the reply (%s)', async (_size, text) => {
        g = await genies({ agents: [{ id: 'agent_a', name: 'atlas', workspaceId: 'tynn', rows: [] }], act: (action) => { acted.push(action); return reply(text); } });
        const item = { id: 'q_1', source: 'agent-question', agentId: 'agent_a' };
        const before = g.snapshot;
        g.snapshot = () => ({ ...(before() as object), deckItems: [item] });
        const answer = await ask(GUEST_OF_TYNN, {}, { kind: 'deck.answer', item, optionId: 'yes' });
        expect(acted).toHaveLength(1);
        expect(answer.mail?.message).toBeUndefined();
        expect(inParts()).toBe(false);
        expect(wire()).toContain('"revision"');
        expect(wire()).not.toContain('word word');
    });
});
