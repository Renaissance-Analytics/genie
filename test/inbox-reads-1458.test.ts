import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HUMAN } from '../src/core/inbox.js';
import { pairKey } from '../src/core/inbox-threads.js';
import type { CallContext } from '../src/core/remote-protocol.js';
import type { AttentionStore } from '../src/main/attention-store.js';
import { HostFeatures, type HostFeaturesPorts } from '../src/main/features-host.js';
import type { InboxStore } from '../src/main/inbox-store.js';
import type { FeatureAction, FeatureData } from '../src/renderer/features.js';
import { groupTwoFixture, type GroupTwoFixture } from './helpers/features-host-group2.js';
import { settle } from './inbox-genie-mail-1135.fixtures.js';

/**
 * THE AGENTINBOX IS READ AT ONCE, WHATEVER ELSE GENIE IS DOING (Tynn #1458). A thread, a search in one, a question that was answered
 * and a file waited for every action the window had asked for before, as Genie Mail did before Tynn #1447.
 */
const owner: CallContext = Object.freeze({ connectionId: 'owner-1458', origin: 'local-window', profile: 'desktop', isOwner: true, workspaceId: null, readonly: false, label: 'fixture owner' });
const HELD: FeatureAction = { kind: 'settings.set', key: 'publisher_checks_off', value: true };
const atlas = `agent_${'a'.repeat(32)}` as never;
const KEY = pairKey(HUMAN, atlas);
const FILE = Buffer.from('the bytes of an invented file');
const KINDS = ['inbox.thread', 'inbox.search', 'inbox.question', 'inbox.attachment'] as const;
type Kind = (typeof KINDS)[number];

let f: GroupTwoFixture, inbox: InboxStore, service: HostFeatures | null, release: () => void, READS: Record<Kind, FeatureAction>;
beforeEach(async () => {
    release = () => {};
    f = await groupTwoFixture();
    const ports = f.service.ports as unknown as { inbox: InboxStore; attention: AttentionStore };
    inbox = ports.inbox;
    for (const text of ['the branch is ready', 'thank you']) await inbox.send({ from: atlas, to: HUMAN, text });
    const sent = await inbox.send({ from: HUMAN, to: atlas, text: 'a file', files: [{ name: 'photo.png', bytes: FILE }] });
    const { questionId } = await ports.attention.ask({ agentId: atlas, agentName: 'atlas', workspaceId: 'work', questions: [{ header: 'Ship', question: 'Ship it?', options: [{ label: 'Yes' }, { label: 'No' }] }] }, { userActive: true });
    await ports.attention.answer(questionId, { selections: [['Yes']], note: '' });
    READS = {
        'inbox.thread': { kind: 'inbox.thread', key: KEY, limit: 50 },
        'inbox.search': { kind: 'inbox.search', key: KEY, query: 'branch' },
        'inbox.question': { kind: 'inbox.question', questionId },
        'inbox.attachment': { kind: 'inbox.attachment', attachmentId: sent.attachments[0]!.id },
    };
});
afterEach(async () => { release(); await settle(); service?.close(); service = null; await f.close(); });
/** The same host. `HELD` takes until `release()`. */
function make(over: Partial<HostFeaturesPorts> = {}): HostFeatures {
    const held = new Promise<void>((done) => { release = done; });
    service = new HostFeatures({ ...f.service.ports, refreshPlugins: () => held, ...over });
    return service;
}
const alone = (kind: Kind) => ({ ...READS[kind], alone: true }) as FeatureAction;
/** What it came to by now; `'waits'` = not answered. */
async function byNow<T>(work: Promise<T>): Promise<T | 'waits'> {
    work.catch(() => {});
    return Promise.race([work, new Promise<'waits'>((r) => { setTimeout(() => { r('waits'); }, 400); })]);
}
/** What was asked for is in the answer, and nothing of the other three. */
function holds(kind: Kind, answer: FeatureData | 'waits'): void {
    expect(answer).not.toBe('waits');
    const { thread, search, question, servedAttachment } = (answer as FeatureData).inbox!;
    if (kind === 'inbox.thread') { expect(thread?.key).toBe(KEY); expect(thread!.messages.some((m) => m.text === 'the branch is ready')).toBe(true); }
    if (kind === 'inbox.search') expect(search?.hits.map((m) => m.text)).toEqual(['the branch is ready']);
    if (kind === 'inbox.question') expect(question?.record).toMatchObject({ outcome: 'answered', selections: [['Yes']] });
    if (kind === 'inbox.attachment') expect(Buffer.from(servedAttachment!.base64, 'base64').equals(FILE)).toBe(true);
    expect([thread, search, question, servedAttachment].filter((part) => part != null)).toHaveLength(1);
}

describe('reading the AgentInbox while another action of the same window runs', () => {
    it.each(KINDS)('%s is answered; it does not wait for it', async (kind) => {
        const host = make();
        const other = host.act(HELD, owner);
        expect(await byNow(other)).toBe('waits');
        holds(kind, await byNow(host.act(alone(kind), owner)));
        expect(await byNow(other)).toBe('waits');
        release();
        await other;
    });

    it('CONTROL: what is about the same thing still takes its turn, and marking all read is about another (Tynn #1369)', async () => {
        const host = make();
        const other = host.act(HELD, owner);
        expect(inbox.unread(HUMAN).length).toBeGreaterThan(0);
        const same = host.act({ ...HELD, value: false }, owner);
        expect(await byNow(same)).toBe('waits');
        expect(await byNow(host.act({ kind: 'inbox.markAllRead' }, owner))).not.toBe('waits');
        expect(inbox.unread(HUMAN)).toHaveLength(0);
        expect(await byNow(same)).toBe('waits');
        release();
        await Promise.all([other, same]);
    });
});

describe('the answer', () => {
    it.each(KINDS)('%s asked for alone: it and nothing else, and no other part is built for it', async (kind) => {
        const parts: string[] = [];
        const host = make({ slowPart: { ms: 0, log: (part) => { parts.push(part); } } });
        f.hostingCalls.engineStatuses.mockClear();
        const answer = await host.act(alone(kind), owner);
        holds(kind, answer);
        expect(Object.keys(answer).sort()).toEqual(['inbox', 'seq']);
        expect(Object.keys(answer.inbox!).sort()).toEqual(['question', 'search', 'servedAttachment', 'thread']);
        expect(parts).toEqual([]);
        expect(f.hostingCalls.engineStatuses).not.toHaveBeenCalled();
        // CONTROL: this host does build them, and says so.
        await host.snapshot(owner);
        expect(parts).toContain('hosting/services');
        expect(f.hostingCalls.engineStatuses).toHaveBeenCalled();
    });

    it.each(KINDS)('%s asked for by a window of an older Genie: at once too, with everything, and nothing of it is kept', async (kind) => {
        const host = make();
        const other = host.act(HELD, owner);
        const answer = await byNow(host.act(READS[kind], owner));
        holds(kind, answer);
        expect(answer).toMatchObject({ services: { instances: [] }, settings: {}, inbox: { threads: [{ key: KEY }], peers: [] } });
        expect((await host.snapshot(owner)).inbox).toMatchObject({ thread: null, search: null, question: null, servedAttachment: null });
        release();
        await other;
    });

    it('what another action of that window had found is still there after a read, and is in a whole answer', async () => {
        const host = make();
        await host.act({ kind: 'knowledge.search', query: 'invented' }, owner);
        await host.act(alone('inbox.thread'), owner);
        expect((await host.act(READS['inbox.thread'], owner)).knowledge.query).toBe('invented');
        expect((await host.snapshot(owner)).knowledge.query).toBe('invented');
    });

    it('newer than every answer before it', async () => {
        const host = make();
        const before = (await host.snapshot(owner)).seq!;
        expect((await host.act(alone('inbox.thread'), owner)).seq!).toBeGreaterThan(before);
    });
});

describe('what may be read, as before', () => {
    it.each([true, undefined])('the mail of a hibernated workspace is not shown, nor its file (alone: %s)', async (only) => {
        // The host shows no mail of a workspace that sleeps, as the store it is given then does.
        const asleep = new Proxy(inbox, { get: (target, key) => {
            if (key === 'all') return () => [];
            const value: unknown = Reflect.get(target, key, target);
            return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
        } });
        const host = make({ inbox: asleep as never });
        const answer = await host.act({ ...READS['inbox.attachment'], ...(only ? { alone: only } : {}) } as FeatureAction, owner);
        expect(answer.inbox!.servedAttachment).toBeNull();
        expect(JSON.stringify(answer)).not.toContain(FILE.toString('base64'));
        // CONTROL: awake, it is.
        service!.close();
        holds('inbox.attachment', await make().act(alone('inbox.attachment'), owner));
    });

    it('a caller that was not let in is refused; what there is not is refused in words', async () => {
        const host = make();
        await expect(host.act(alone('inbox.thread'), { ...owner, connectionId: '' })).rejects.toThrow(/admitted caller/);
        await expect(host.act({ kind: 'inbox.thread', limit: 5, alone: true }, owner)).rejects.toThrow('which thread?');
        await expect(host.act({ kind: 'inbox.search', key: 'none', query: 'x', alone: true }, owner)).rejects.toThrow('none is not a thread');
    });

    it('answered or refused, one that ended is no longer counted; 32 that have not ended are the most', async () => {
        const host = make();
        for (let i = 0; i < 40; i++) await host.act({ kind: 'inbox.thread', limit: 5, alone: true }, owner).catch((e: Error) => { expect(e.message).toBe('which thread?'); });
        for (let i = 0; i < 40; i++) await host.act(alone('inbox.thread'), owner);
        const asks = [host.act(HELD, owner), ...Array.from({ length: 31 }, () => host.act({ kind: 'knowledge.search', query: '' }, owner))];
        await expect(host.act(alone('inbox.thread'), owner)).rejects.toThrow(/too many pending/);
        release();
        await Promise.all(asks);
        holds('inbox.thread', await host.act(alone('inbox.thread'), owner));
    });
});
