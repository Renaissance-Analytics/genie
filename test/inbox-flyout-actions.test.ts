import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentRecord, type AgentRecord } from '../src/core/identity.js';
import { HUMAN } from '../src/core/inbox.js';
import { pairKey } from '../src/core/inbox-threads.js';
import { composeServices } from './helpers/compose-alone.js';
import { type ComposedServices } from '../src/main/compose.js';
import { featureSnapshot, handleFeatureAction } from '../src/main/feature-ipc.js';
import type { PtyPort } from '../src/main/terminal-host.js';

/**
 * WHAT THE AGENTINBOX FLYOUT ASKS MAIN FOR (beta.33 item 19), through the real stores: every thread (agent-to-agent too),
 * a thread's history by its key or by a message in it (a chat's mail row), an attachment's bytes in any thread (Genie 1
 * let the person download from every thread), Mark all read, and Delete thread — which must never let a seq be given
 * twice, or the next message would read as already read.
 */
const pty: PtyPort = {
    open: (o) => ({ id: 'term_x', pid: 1, shell: o.command ?? 'sh', scrollback: '' }),
    write: () => true, resize: () => true, kill: () => true, scrollback: () => '', onData: () => () => {}, onExit: () => () => {},
};
let dir: string;
let services: ComposedServices;
let roster: AgentRecord[];
const state = { toolStatuses: null, knowledgeQuery: '' };
/** This test's compose, so afterEach closes what it opened even when it outlived its hook. */
let composing: Promise<ComposedServices> | null = null;

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie2-inbox-flyout-'));
    roster = [
        agentRecord({ id: 'agent_atlas' as never, workspaceId: 'tynn', provider: 'claude', name: 'atlas' }),
        agentRecord({ id: 'agent_wren' as never, workspaceId: 'tynn', provider: 'claude', name: 'wren' }),
    ];
    composing = composeServices({ userData: dir, pty, v1Settings: () => null, caddyBin: null, frontDoorPort: 0, roster: () => roster, docker: async () => ({ stdout: '', exitCode: 1 }), portFree: async () => true });
    services = await composing;
});
/*
 * A compose can outlive its hook (Tynn #660): on a Windows test VM in one of the suite's disk bursts a durable write took 0.7-3 s
 * (measured, 2026-11-13), and composing makes several. Vitest then runs afterEach while that compose is still opening stores; it
 * used to shut down `services` (the PREVIOUS test's, or undefined) and remove the folder under the new compose's open
 * knowledge.db (EBUSY), and the stores' late writes landed in a folder already gone. So afterEach waits for THIS test's compose,
 * closes what it opened, then removes the folder, retrying while Windows still holds a handle that was just closed.
 */
afterEach(async () => {
    const composed = await composing?.catch(() => null);
    composing = null;
    await composed?.shutdown();
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});

describe('the snapshot', () => {
    it('lists every thread — the person’s and agent-to-agent — by name, and the mail agents have not collected', async () => {
        await services.inbox.send({ from: HUMAN, to: 'agent_atlas' as never, text: 'hi atlas' });
        await services.inbox.send({ from: 'agent_atlas' as never, to: 'agent_wren' as never, text: 'over to you' });
        const data = await featureSnapshot(services, state);
        expect(data.inbox!.threads!.map((t) => [t.key, t.aName, t.bName, t.withHuman])).toEqual([
            [pairKey('agent_atlas', 'agent_wren'), 'atlas', 'wren', false],
            [pairKey('agent_atlas', HUMAN), 'atlas', 'you', true],
        ]);
        expect(data.inbox!.uncollected).toBe(2);
        // A pushed snapshot never carries a thread or an attachment: those are answers.
        expect(data.inbox!.thread).toBeNull();
        expect(data.inbox!.servedAttachment).toBeNull();
        expect(data.inbox!.peers.map((p) => p.agentId)).toEqual(['agent_atlas', 'agent_wren']);
    });
});

describe('a thread', () => {
    it('by its key: the newest `limit`, and whether there are more; by a message in it: the same thread, that message marked', async () => {
        const sent = [];
        for (let i = 0; i < 4; i++) sent.push(await services.inbox.send({ from: i % 2 ? 'agent_atlas' as never : HUMAN, to: i % 2 ? HUMAN : 'agent_atlas' as never, text: `#${i}` }));
        await services.inbox.send({ from: HUMAN, to: 'agent_wren' as never, text: 'other' });
        const key = pairKey(HUMAN, 'agent_atlas');
        const a = (await handleFeatureAction(services, { kind: 'inbox.thread', key, limit: 3 }, state)).inbox!.thread!;
        expect([a.key, a.messages.map((m) => m.text), a.more, a.focus]).toEqual([key, ['#1', '#2', '#3'], true, null]);
        const b = (await handleFeatureAction(services, { kind: 'inbox.thread', messageId: sent[0]!.id, limit: 50 }, state)).inbox!.thread!;
        expect([b.key, b.messages.length, b.more, b.focus]).toEqual([key, 4, false, sent[0]!.id]);
        await expect(handleFeatureAction(services, { kind: 'inbox.thread', messageId: 'msg_nope', limit: 50 }, state)).rejects.toThrow('no message msg_nope');
    });
});

describe('attachments', () => {
    it('the person downloads one from an agent-to-agent thread too (Genie 1’s rule); an unknown id is refused by name', async () => {
        const file = join(dir, 'plan.md');
        await writeFile(file, '# the plan');
        const msg = await services.inbox.send({ from: 'agent_atlas' as never, to: 'agent_wren' as never, text: 'see attached', attachments: [file], workspaceRoot: dir });
        const served = (await handleFeatureAction(services, { kind: 'inbox.attachment', attachmentId: msg.attachments[0]!.id }, state)).inbox!.servedAttachment!;
        expect(served.name).toBe('plan.md');
        expect(Buffer.from(served.base64, 'base64').toString('utf8')).toBe('# the plan');
        await expect(handleFeatureAction(services, { kind: 'inbox.attachment', attachmentId: 'att_nope' }, state)).rejects.toThrow('no attachment att_nope');
    });
    it('a file that is not on the disk any more says so by its name, and names no path (Tynn #1285)', async () => {
        const file = join(dir, 'plan.md');
        await writeFile(file, '# the plan');
        const msg = await services.inbox.send({ from: 'agent_atlas' as never, to: 'human' as never, text: 'see attached', attachments: [file], workspaceRoot: dir });
        await rm(services.inbox.attachmentsDir, { recursive: true, force: true });
        await expect(handleFeatureAction(services, { kind: 'inbox.attachment', attachmentId: msg.attachments[0]!.id }, state)).rejects.toThrow(/^plan[.]md is not on this machine any more[.]$/);
    });
});

describe('read and delete', () => {
    it('Mark all read reads every message to the person (positive control: two were unread)', async () => {
        await services.inbox.send({ from: 'agent_atlas' as never, to: HUMAN, text: 'one' });
        await services.inbox.send({ from: 'agent_wren' as never, to: HUMAN, text: 'two' });
        expect(services.inbox.unread(HUMAN)).toHaveLength(2);
        await handleFeatureAction(services, { kind: 'inbox.markAllRead' }, state);
        expect(services.inbox.unread(HUMAN)).toHaveLength(0);
    });

    it('Delete thread removes that pair’s mail only — and the next message is NEW, never read by a seq given twice', async () => {
        await services.inbox.send({ from: HUMAN, to: 'agent_wren' as never, text: 'keep me' });
        await services.inbox.send({ from: HUMAN, to: 'agent_atlas' as never, text: 'a' });
        await services.inbox.send({ from: HUMAN, to: 'agent_atlas' as never, text: 'b' });
        // atlas reads its two: its cursor reaches the newest seq.
        await services.inbox.receive({ participant: 'agent_atlas' as never });
        await handleFeatureAction(services, { kind: 'inbox.deleteThread', key: pairKey(HUMAN, 'agent_atlas') }, state);
        expect(services.inbox.all().map((m) => m.text)).toEqual(['keep me']);
        // The next message to atlas must be unread for atlas: a reused seq would sit at or under its cursor.
        await services.inbox.send({ from: HUMAN, to: 'agent_atlas' as never, text: 'after the delete' });
        expect(services.inbox.unread('agent_atlas' as never).map((m) => m.text)).toEqual(['after the delete']);
        await expect(handleFeatureAction(services, { kind: 'inbox.deleteThread', key: 'not-a-thread' }, state)).rejects.toThrow('not a thread');
    });
});

/**
 * SORT, PAGING AND SEARCH, AND THE FTQ RECORD (the owner, 2026-11-01): the flyout pages a thread by seq (older BEFORE the
 * oldest it holds; a live refresh FROM the oldest it holds), searches the thread's STORED mail host-side — so history
 * not loaded yet is found — and reads back the questions an FTQ answer answered, from the attention store.
 */
describe('paging by seq', () => {
    it('`beforeSeq` serves the page older than the window; `fromSeq` the window and everything after; `newer` when cut', async () => {
        const key = pairKey(HUMAN, 'agent_atlas');
        for (let i = 0; i < 8; i++) await services.inbox.send({ from: HUMAN, to: 'agent_atlas' as never, text: `#${i}` });
        const first = (await handleFeatureAction(services, { kind: 'inbox.thread', key, limit: 3 }, state)).inbox!.thread!;
        expect([first.messages.map((m) => m.text), first.more, first.newer]).toEqual([['#5', '#6', '#7'], true, false]);
        const older = (await handleFeatureAction(services, { kind: 'inbox.thread', key, limit: 3, beforeSeq: first.messages[0]!.seq }, state)).inbox!.thread!;
        expect([older.messages.map((m) => m.text), older.more, older.newer]).toEqual([['#2', '#3', '#4'], true, true]);
        const from = (await handleFeatureAction(services, { kind: 'inbox.thread', key, limit: 4, fromSeq: older.messages[0]!.seq }, state)).inbox!.thread!;
        expect([from.messages.map((m) => m.text), from.newer]).toEqual([['#2', '#3', '#4', '#5'], true]);
    });
});

describe('search, host-side', () => {
    it('finds a message far older than any loaded page, by text, by sender name, by question id — this thread only', async () => {
        const key = pairKey(HUMAN, 'agent_atlas');
        await services.inbox.send({ from: 'agent_atlas' as never, to: HUMAN, text: 'the needle is here' });
        for (let i = 0; i < 120; i++) await services.inbox.send({ from: HUMAN, to: 'agent_atlas' as never, text: `filler ${i}` });
        await services.inbox.send({ from: HUMAN, to: 'agent_wren' as never, text: 'another needle, another thread' });
        // Positive control: the newest page does not hold it.
        const page = (await handleFeatureAction(services, { kind: 'inbox.thread', key, limit: 50 }, state)).inbox!.thread!;
        expect(page.messages.some((m) => m.text.includes('needle'))).toBe(false);
        const found = (await handleFeatureAction(services, { kind: 'inbox.search', key, query: 'NEEDLE' }, state)).inbox!.search!;
        expect([found.key, found.query, found.total, found.hits.map((m) => m.text)]).toEqual([key, 'NEEDLE', 1, ['the needle is here']]);
        const byName = (await handleFeatureAction(services, { kind: 'inbox.search', key, query: 'atlas' }, state)).inbox!.search!;
        expect(byName.hits.map((m) => m.text)).toEqual(['the needle is here']);
        // An answer, not a push.
        expect((await featureSnapshot(services, state)).inbox!.search ?? null).toBeNull();
    });
});

describe('the questions an FTQ answer answered', () => {
    const questions = [
        { header: 'Deploy', question: 'Ship **now**?', options: [{ label: 'Yes', description: 'Deploy at once' }, { label: 'No', description: 'Wait for Monday' }] },
        { header: 'Notify', question: 'Who hears?', multiSelect: true, options: [{ label: 'Team' }, { label: 'Owner', description: 'Only the owner' }, { label: 'Nobody' }] },
    ];

    it('after an answer: every question with ALL its options, what was chosen and the notes — read back by the id in the mail', async () => {
        const asked = await services.attention.ask({ agentId: 'agent_atlas' as never, agentName: 'atlas', workspaceId: 'tynn', questions }, { userActive: true });
        await services.attention.answer(asked.questionId, { selections: [['Yes'], ['Team', 'Owner']], notes: ['', 'cc me'], note: 'thanks' });
        const mail = services.inbox.all().find((m) => m.text.startsWith('Answer to your question'))!;
        expect(mail.text).toContain(asked.questionId);
        const served = (await handleFeatureAction(services, { kind: 'inbox.question', questionId: asked.questionId }, state)).inbox!.question!;
        expect(served.id).toBe(asked.questionId);
        expect(served.record).toMatchObject({
            id: asked.questionId, agentName: 'atlas', outcome: 'answered',
            questions, selections: [['Yes'], ['Team', 'Owner']], notes: ['', 'cc me'], note: 'thanks',
        });
        // An answer, not a push.
        expect((await featureSnapshot(services, state)).inbox!.question ?? null).toBeNull();
    });

    it('a dismissal is kept the same way, with its notes', async () => {
        const asked = await services.attention.ask({ agentId: 'agent_atlas' as never, agentName: 'atlas', workspaceId: 'tynn', questions }, { userActive: true });
        await services.attention.dismiss(asked.questionId, ['not now']);
        const served = (await handleFeatureAction(services, { kind: 'inbox.question', questionId: asked.questionId }, state)).inbox!.question!;
        expect(served.record).toMatchObject({ outcome: 'dismissed', selections: [], notes: ['not now', ''], note: '' });
    });

    it('an id with no record (answered before records were kept, or never asked) is said plainly: `record: null`', async () => {
        const served = (await handleFeatureAction(services, { kind: 'inbox.question', questionId: 'q_00000000-0000-4000-8000-000000000000' }, state)).inbox!.question!;
        expect(served).toEqual({ id: 'q_00000000-0000-4000-8000-000000000000', record: null });
    });

    it('the record survives a restart (it is in the attention store’s file)', async () => {
        const asked = await services.attention.ask({ agentId: 'agent_atlas' as never, agentName: 'atlas', workspaceId: 'tynn', questions }, { userActive: true });
        await services.attention.answer(asked.questionId, { selections: [['No'], ['Nobody']], note: '' });
        const { AttentionStore } = await import('../src/main/attention-store.js');
        const reopened = await AttentionStore.open(dir, services.inbox);
        expect(reopened.asked(asked.questionId)).toMatchObject({ outcome: 'answered', selections: [['No'], ['Nobody']] });
    });
});
