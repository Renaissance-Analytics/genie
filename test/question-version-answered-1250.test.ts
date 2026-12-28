import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deckItemsFrom } from '../src/core/deck-sources.js';
import type { DeckItem } from '../src/core/deck.js';
import { mintAgentId } from '../src/core/identity.js';
import type { QuestionDraft } from '../src/core/question-drafts.js';
import { AttentionStore } from '../src/main/attention-store.js';
import { answerDeck, type DeckAnswerAction, type DeckAnswerPorts } from '../src/main/deck-answer.js';
import { applyDeckFeatureAction, type DeckFeatureServices } from '../src/main/feature-deck.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { QuestionWindow, type QuestionView } from '../src/main/question-window.js';
import { rmHome } from './helpers/mail.js';

/**
 * AN ANSWER TO AN OLDER VERSION IS SENT AS THAT, AND A DRAFT OUTLIVES ITS QUESTION IN MAIN (Tynn #1250). The host keeps what a
 * question asked before each update, checks the answer against the version the person read, and tells the agent which wording
 * was answered. Main's side of the question window keeps a question that left while the person was writing in it.
 */
const V0 = [{ header: 'Engine', question: 'Which engine for the build?', options: [{ label: 'Postgres' }, { label: 'SQLite' }] }];
const V1 = [{ header: 'Store', question: 'Which engine for the build and the tests?', options: [{ label: 'Postgres' }, { label: 'MySQL' }] }];
const kai = mintAgentId();
const owner = { agentId: kai, workspaceId: 'ws' };
let dir: string;
let inbox: InboxStore;
let attention: AttentionStore;
let id: string;
beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie-version-1250-'));
    inbox = await InboxStore.open(dir);
    attention = await AttentionStore.open(dir, inbox);
    id = (await attention.ask({ ...owner, agentName: 'kai', questions: V0 }, { userActive: true })).questionId;
    await attention.update({ ...owner, questionId: id, questions: V1 });
});
afterEach(async () => { await rmHome(dir, { recursive: true, force: true }); });

const items = (): DeckItem[] => deckItemsFrom({ questions: attention.pending(), userList: [], unreadDms: [], agents: {} });
const ports = () => ({ deckItems: items, attention, approvals: { resolve: () => true }, inbox }) as unknown as DeckAnswerPorts & DeckFeatureServices;
const answer = (revision: number | undefined, label: string, note = '') =>
    answerDeck({ kind: 'deck.answerForm', item: { id, ...(revision === undefined ? {} : { revision }) }, selections: [[label]], notes: [note], note: '' } as unknown as DeckAnswerAction, ports());
const mail = () => inbox.unread(kai).map((m) => m.text);

describe('an answer to the version before an update', () => {
    it('is taken, and the agent is told which wording was answered', async () => {
        await answer(0, 'SQLite', 'small and local');
        expect(attention.pending()).toEqual([]);
        expect(mail()).toHaveLength(1);
        expect(mail()[0]).toMatch(/^Answer to version 1 of your question q_\S+, which is at version 2 now\./);
        expect(mail()[0]).toContain('Which engine for the build?\n  → SQLite\n  Note: small and local');
        expect(mail()[0]).not.toContain('and the tests');
        // The record the inbox opens shows what the person read, too.
        expect(attention.asked(id)?.questions).toEqual(V0);
    });

    it('is checked against that version’s options, not the current ones', async () => {
        await expect(answer(0, 'MySQL')).rejects.toThrow(/"MySQL" is not one of the options/);
        expect(attention.pending()).toHaveLength(1);
        expect(mail()).toEqual([]);
    });

    it('a version nobody ever asked is refused in words, and nothing is sent', async () => {
        await expect(answer(7, 'Postgres')).rejects.toThrow(/changed since you opened it/);
        expect(mail()).toEqual([]);
    });

    it('it survives a restart of the host', async () => {
        attention = await AttentionStore.open(dir, inbox);
        await answer(0, 'SQLite');
        expect(mail()[0]).toContain('Answer to version 1');
    });

    it('CONTROL: an answer to the current version says no version', async () => {
        await answer(1, 'MySQL');
        expect(mail()[0]).toMatch(/^Answer to your question q_\S+:/);
        expect(mail()[0]).toContain('and the tests');
    });

    it('a Dismiss from it tells each note under the question it was written for', async () => {
        await applyDeckFeatureAction(ports(), { kind: 'deck.dismiss', item: { ...items()[0]!, revision: 0 }, notes: ['not now'] });
        expect(mail()[0]).toContain('Note on Engine: not now');
        expect(mail()[0]).not.toContain('Note on Store');
    });
});

const q = (qid: string, at: number, over: Partial<DeckItem> = {}): DeckItem => ({
    id: qid, source: 'agent-question', agentId: 'agent_kai', agentName: 'kai', workspaceId: 'ws', title: 'Engine', blocking: true, priority: 'normal', at,
    answer: { kind: 'form', fields: 1, questions: V0 }, forwardedFrom: null, ...over,
} as DeckItem);
const wrote = (item: DeckItem, note = 'use the fast one'): QuestionDraft => ({ selections: [[]], notes: [note], revision: 0, item });

function harness(initial: DeckItem[], dnd = false) {
    let now = initial;
    let off = dnd;
    const log: string[] = [];
    const views: QuestionView[] = [];
    const ctl = new QuestionWindow({
        items: () => now, dnd: () => off,
        open: () => { log.push('open'); return { show: (v) => { views.push(v); }, close: () => { log.push('close'); } }; },
        answer: async (item) => { now = now.filter((i) => i.id !== item.id); ctl.changed(); }, dismiss: async () => {},
    });
    ctl.changed();
    return { ctl, log, views, last: () => views.at(-1)!, set: (next: DeckItem[]) => { now = next; ctl.changed(); }, setDnd: (on: boolean) => { off = on; ctl.changed(); } };
}

describe('main keeps a question that left while the person was writing in it', () => {
    const a = q('q_a', 10), b = q('q_b', 20);

    it('it stays on screen, marked, with its draft; the window does not close; closing it shows the next', () => {
        const h = harness([a, b]);
        h.ctl.draft('q_a', wrote(a));
        h.set([b]);
        expect(h.ctl.showing).toBe('q_a');
        expect(h.last().item.stale).toBe('no-longer-asked');
        expect(h.last().queue.map((i) => i.id)).toEqual(['q_a', 'q_b']);
        expect(h.last().drafts.q_a?.notes).toEqual(['use the fast one']);
        h.ctl.done('q_a');
        expect(h.ctl.showing).toBe('q_b');
        expect(h.last().queue.map((i) => i.id)).toEqual(['q_b']);
        expect(h.last().drafts).toEqual({});
    });

    it('one put off with Later comes back up for its text, and only for that', () => {
        const h = harness([a]);
        h.ctl.draft('q_a', wrote(a));
        h.ctl.later();
        expect(h.ctl.showing).toBeNull();
        h.set([]);
        expect(h.ctl.showing).toBe('q_a');
        const empty = harness([a]);
        empty.ctl.later();
        empty.set([]);
        expect(empty.ctl.showing).toBeNull();
    });

    it('another machine’s does not come up by itself: it may only be disconnected; back again, it is an ordinary question', () => {
        const r = q('remote:7:q_a', 10);
        const h = harness([r]);
        h.ctl.draft(r.id, wrote(r));
        h.ctl.later();
        h.set([]);
        expect(h.ctl.showing).toBeNull();
        h.set([r, b]);
        const mine = h.last().queue.find((i) => i.id === r.id)!;
        expect(mine.stale).toBeUndefined();
        expect(h.last().drafts[r.id]?.notes).toEqual(['use the fast one']);
    });

    it('the first character was on its way when the question left: it is shown after all', () => {
        const h = harness([a]);
        h.set([]);
        expect(h.log).toEqual(['open', 'close']);
        h.ctl.draft('q_a', wrote(a, 'u'));
        expect(h.ctl.showing).toBe('q_a');
        expect(h.last().drafts.q_a?.notes).toEqual(['u']);
    });

    it('an answer the page sent itself is no loss, whichever comes first: the host’s word or the page’s', () => {
        const first = harness([a, b]);
        first.ctl.draft('q_a', wrote(a));
        first.ctl.done('q_a');
        first.set([b]);
        expect(first.last().queue.map((i) => i.id)).toEqual(['q_b']);
        const after = harness([a, b]);
        after.ctl.draft('q_a', wrote(a));
        after.set([b]);
        after.ctl.done('q_a');
        expect(after.last().queue.map((i) => i.id)).toEqual(['q_b']);
    });

    it('Do Not Disturb holds it back until it is off', () => {
        const h = harness([a]);
        h.ctl.draft('q_a', wrote(a));
        h.ctl.later();
        h.setDnd(true);
        h.set([]);
        expect(h.ctl.showing).toBeNull();
        h.setDnd(false);
        expect(h.ctl.showing).toBe('q_a');
    });

    it('an agent removed while its question is not on screen: what was written in it is still in the window', () => {
        const h = harness([a, b]);
        h.ctl.draft('q_a', wrote(a));
        h.ctl.select('q_b');
        h.set([{ ...a, stale: 'agent-gone' }, b]);
        expect(h.last().queue.map((i) => i.id)).toEqual(['q_a', 'q_b']);
        expect(h.last().drafts.q_a?.notes).toEqual(['use the fast one']);
    });

    it('its images are kept though they are handed over once, and go when the person removes them', () => {
        const h = harness([a]);
        const image = { question: 0, name: 'shot.png', bytes: new Uint8Array([1]) };
        h.ctl.draft('q_a', { ...wrote(a), images: [image] });
        h.ctl.draft('q_a', wrote(a, 'more'));
        h.ctl.changed();
        expect(h.last().drafts.q_a?.images).toEqual([image]);
        h.ctl.draft('q_a', { ...wrote(a), images: [] });
        h.ctl.changed();
        expect(h.last().drafts.q_a?.images).toEqual([]);
    });

    it('CONTROL: withdrawn with nothing written, the window closes as before', () => {
        const h = harness([a]);
        h.set([]);
        expect(h.log).toEqual(['open', 'close']);
        expect(h.ctl.showing).toBeNull();
    });
});
