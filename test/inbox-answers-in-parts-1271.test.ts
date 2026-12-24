import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HUMAN } from '../src/core/inbox.js';
import { pairKey } from '../src/core/inbox-threads.js';
import { remoteOffer, type ProtocolOffer } from '../src/core/protocol-version.js';
import { FRAME_TOO_LARGE } from '../src/core/remote-frame.js';
import type { AttentionStore } from '../src/main/attention-store.js';
import type { InboxStore } from '../src/main/inbox-store.js';
import { E2E_REST_TEXT_MAX_BYTES } from '../src/main/relay-e2e.js';
import type { FeatureData } from '../src/renderer/features.js';
import type { RemoteOptions } from '../src/renderer/remote-bridge.js';
import { groupTwoContext, groupTwoFixture, type GroupTwoFixture } from './helpers/features-host-group2.js';
import { genies, GUEST_OF_TYNN, OWNER, settle, type Genies } from './support/relay-genies.js';

/**
 * WHAT THE INBOX WAS ASKED FOR REACHES ANOTHER MACHINE, HOWEVER LARGE (Tynn #1271). A thread, a search in one, a decided question
 * and a file are in the reply to the action that asked, never in the features a revision has the window read (Tynn #861). That
 * reply also holds all the host's features, so on a host in daily use even a thread of five mails was over a frame, and the
 * window had an empty thread, "no matches", a question that is gone, a download that did nothing. The host's own features and
 * stores here, behind the real relay.
 */
const words = (n: number) => 'The change is on the branch and two rows are left to look at. '.repeat(Math.ceil(n / 62)).slice(0, n);
const atlas = `agent_${'a'.repeat(32)}`;
const KEY = pairKey(HUMAN, atlas as never);
const FILE = randomBytes(1024 * 1024), HUGE = randomBytes(13 * 1024 * 1024);
const without = (offer: ProtocolOffer): ProtocolOffer => ({ ...offer, capabilities: offer.capabilities.filter((c) => !c.startsWith('answer-parts@')) });

let f: GroupTwoFixture;
let questionId: string, fileId: string, hugeId: string;
beforeAll(async () => {
    f = await groupTwoFixture();
    const { inbox, attention } = (f.service as unknown as { ports: { inbox: InboxStore; attention: AttentionStore } }).ports;
    for (let i = 0; i < 300; i += 1) await inbox.send({ from: (i % 2 ? HUMAN : atlas) as never, to: (i % 2 ? atlas : HUMAN) as never, text: `${i} ${words(1_500)}` });
    const asked = await attention.ask({ agentId: atlas as never, agentName: 'atlas', workspaceId: 'work', questions: [{ header: 'Ship', question: 'Ship it?', options: [{ label: 'Yes' }, { label: 'No' }] }] }, { userActive: true });
    questionId = asked.questionId;
    await attention.answer(questionId, { selections: [['Yes']], note: '' });
    const attach = async (bytes: Buffer) => (await inbox.send({ from: HUMAN, to: atlas as never, text: 'a file', files: [{ name: 'photo.png', bytes }] })).attachments[0]!.id;
    fileId = await attach(FILE);
    hugeId = await attach(HUGE);
}, 120_000);
afterAll(async () => { await f?.close(); });

let g: Genies | undefined;
beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); });
afterEach(() => { g?.end(); g = undefined; vi.useRealTimers(); });

async function ask(action: unknown, over: { grant?: Record<string, unknown>; options?: RemoteOptions; protocol?: ProtocolOffer; act?: (action: unknown) => unknown } = {}): Promise<FeatureData> {
    g = await genies({ agents: [], act: over.act ?? ((asked) => f.api.invoke('features.act', [asked], groupTwoContext)), ...(over.protocol ? { protocol: over.protocol } : {}) });
    const client = await g.connect(over.grant ?? OWNER, { drive: true, ...over.options });
    await settle();
    g.received.length = 0; g.reads.length = 0;
    let done = false;
    const asking = client.bridge.features!.act(action as never).finally(() => { done = true; });
    asking.catch(() => {});
    // The host's stores answer in real time, the relay on the faked clock.
    for (let i = 0; i < 20_000 && !done; i += 1) { await vi.advanceTimersByTimeAsync(i % 50 === 49 ? 1 : 0); await new Promise<void>((r) => { setImmediate(r); }); }
    if (!done) throw new Error('the window was never answered');
    return asking;
}
const inParts = () => g!.received.join('\n').includes('"answerParts"');

const THREAD = { kind: 'inbox.thread', key: KEY, limit: 5 } as const;
const cases: Array<[string, () => unknown, (inbox: NonNullable<FeatureData['inbox']>) => void]> = [
    ['a thread', () => THREAD, (inbox) => { expect(inbox.thread?.messages).toHaveLength(5); expect(inbox.thread?.key).toBe(KEY); }],
    ['a search in a thread', () => ({ kind: 'inbox.search', key: KEY, query: 'branch' }), (inbox) => { expect(inbox.search?.total).toBe(300); expect(inbox.search?.hits).toHaveLength(200); }],
    ['a decided question', () => ({ kind: 'inbox.question', questionId }), (inbox) => { expect(inbox.question?.record).toMatchObject({ outcome: 'answered', selections: [['Yes']] }); }],
    ['a file of 1 MB', () => ({ kind: 'inbox.attachment', attachmentId: fileId }), (inbox) => { expect(inbox.servedAttachment?.name).toBe('photo.png'); expect(Buffer.from(inbox.servedAttachment!.base64, 'base64').equals(FILE)).toBe(true); }],
];

it('CONTROL: with nothing asked for, the features of a host in daily use are already more than one frame', async () => {
    expect(Buffer.byteLength(JSON.stringify(await f.api.invoke('features.snapshot', [], groupTwoContext)))).toBeGreaterThan(E2E_REST_TEXT_MAX_BYTES);
});

describe('two Genies of this release', () => {
    it.each(cases)('%s arrives whole, in frames no larger than they may be, and the features are not read for it', async (_name, action, whole) => {
        const answer = await ask(action());
        whole(answer.inbox!);
        expect(inParts()).toBe(true);
        expect(Math.max(...g!.received.map((t) => Buffer.byteLength(t)))).toBeLessThanOrEqual(E2E_REST_TEXT_MAX_BYTES);
        expect(g!.reads).toEqual(['features.act']);
    });

    it('a file too large even in parts is refused in words, never answered with nothing', async () => {
        await expect(ask({ kind: 'inbox.attachment', attachmentId: hugeId })).rejects.toThrow(FRAME_TOO_LARGE);
        expect(inParts()).toBe(false);
    });

    it('an action whose answer the features hold is still a revision (Tynn #861)', async () => {
        await ask({ kind: 'settings.set', key: 'theme', value: 'light' });
        expect(inParts()).toBe(false);
        expect(g!.reads).toEqual(['features.act', 'features.snapshot']);
    });
});

describe('an older Genie on one side cannot take it in parts: it is told so in words', () => {
    it.each(cases)('an old host: %s', async (_name, action) => {
        await expect(ask(action(), { protocol: without(remoteOffer('host')) })).rejects.toThrow(FRAME_TOO_LARGE);
    });
    it.each(cases)('an old window: %s', async (_name, action) => {
        await expect(ask(action(), { options: { protocol: without(remoteOffer('client')) } })).rejects.toThrow(FRAME_TOO_LARGE);
        expect(inParts()).toBe(false);
    });
});

describe('who gets it is as it was', () => {
    const PIN = 'invented-pin-4821', DEVICE = 'invented-device', LARGE = 'word '.repeat(200_000);
    const reply = () => ({ inbox: { thread: { key: KEY, messages: [{ text: LARGE }] } }, remote: { enabled: true, pin: PIN, devices: [{ id: DEVICE }], connections: [], pairRequests: [{ id: DEVICE }] } });
    const guestOfAll = { sub: 'guest_1', aud_role: GUEST_OF_TYNN.aud_role, src: 'share', share_origin: 'link', cap: 'control', scope: ['host:all'] };

    it('a guest of the whole workstation: the thread, without that machine’s PIN and devices', async () => {
        const answer = await ask(THREAD, { grant: guestOfAll, act: reply });
        expect(answer.inbox?.thread?.messages[0]?.text === LARGE).toBe(true);
        expect(JSON.stringify(answer)).not.toMatch(new RegExp(`${PIN}|${DEVICE}`));
    });
    it('the owner: no pairing request in it, those are answered on that machine’s own screen', async () => {
        expect((await ask(THREAD, { act: reply })).remote).toMatchObject({ pin: PIN, pairRequests: [] });
    });
    it('a guest of one workspace: refused before the host is asked', async () => {
        const act = vi.fn(reply);
        await expect(ask(THREAD, { grant: GUEST_OF_TYNN, act })).rejects.toThrow(/full control/);
        expect(act).not.toHaveBeenCalled();
        expect(g!.received.join('\n')).not.toContain('word word');
    });
    it('a phone: told that it was done, and sent none of it', async () => {
        await ask(THREAD, { options: { profile: 'mobile' }, act: reply });
        expect(inParts()).toBe(false);
        expect(g!.received.join('\n')).toContain('"revision"');
        expect(g!.received.join('\n')).not.toContain('word word');
    });
});
