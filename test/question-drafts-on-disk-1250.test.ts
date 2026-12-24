import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import type { QuestionDraft } from '../src/core/question-drafts.js';
import { QuestionDraftStore } from '../src/main/question-draft-store.js';
import { QuestionWindow, type QuestionView } from '../src/main/question-window.js';
import { RemoteQuestions } from '../src/main/remote-questions.js';

/**
 * WHAT IS WRITTEN IN A QUESTION IS THERE WHEN GENIE OPENS AGAIN (Tynn #1250, point 5): the real store over a real folder, and the
 * question window's own controller, closed and opened again over the same file.
 */
let home: string;
const said: string[] = [];
const open = () => QuestionDraftStore.open(home, { log: (line) => said.push(line), delayMs: 5 });
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'genie-drafts-1250-')); said.length = 0; });
afterEach(() => { rmSync(home, { recursive: true, force: true }); });

const q = (id: string, at = 10, over: Partial<DeckItem> = {}): DeckItem => ({
    id, source: 'agent-question', agentId: 'agent_kai', agentName: 'kai', workspaceId: 'ws', title: 'Engine', blocking: true, priority: 'normal', at,
    answer: { kind: 'form', fields: 1, questions: [{ header: 'Engine', question: 'Which engine?', options: [{ label: 'Postgres' }, { label: 'SQLite' }] }] }, forwardedFrom: null, ...over,
} as DeckItem);
const wrote = (item: DeckItem, note = 'use the fast one'): QuestionDraft => ({ selections: [['SQLite']], notes: [note], revision: 0, item });
const image = (n: number) => ({ question: 0, name: `shot-${n}.png`, bytes: new Uint8Array([137, 80, 78, 71, n]) });
const images = () => { try { return readdirSync(join(home, 'question-drafts')); } catch { return []; } };

describe('the store', () => {
    it('gives back what was written, picks, note, question and images, after Genie was closed', () => {
        const store = open();
        store.save('window', 'q_1', { ...wrote(q('q_1')), images: [image(1)] });
        store.save('dashboard:', 'q_1', wrote(q('q_1'), 'on the board'));
        store.flush();
        const again = open();
        expect(again.of('window').q_1).toEqual({ ...wrote(q('q_1')), images: [image(1)] });
        expect(again.under('dashboard:')).toEqual({ '': { q_1: wrote(q('q_1'), 'on the board') } });
    });

    it('is written by itself a moment after the typing pauses', async () => {
        open().save('window', 'q_1', wrote(q('q_1')));
        await expect.poll(() => open().of('window').q_1?.notes).toEqual(['use the fast one']);
    });

    it('let go, or emptied, it is gone from the disk with its images; an image another draft names stays', () => {
        const store = open();
        store.save('window', 'q_1', { ...wrote(q('q_1')), images: [image(1), image(2)] });
        store.save('window', 'q_2', { ...wrote(q('q_2')), images: [image(2)] });
        store.flush();
        expect(images()).toHaveLength(2);
        store.save('window', 'q_1', null);
        store.flush();
        expect(images()).toHaveLength(1);
        store.save('window', 'q_2', { selections: [[]], notes: [''], revision: 0, images: [] });
        store.flush();
        expect(images()).toEqual([]);
        expect(open().of('window')).toEqual({});
    });

    it('a draft that says nothing of its images keeps the ones it had', () => {
        const store = open();
        store.save('window', 'q_1', { ...wrote(q('q_1')), images: [image(1)] });
        store.save('window', 'q_1', wrote(q('q_1'), 'more'));
        store.flush();
        expect(open().of('window').q_1?.images).toEqual([image(1)]);
    });

    it.skipIf(process.platform === 'win32')('is the owner’s alone to read', () => {
        const store = open();
        store.save('window', 'q_1', { ...wrote(q('q_1')), images: [image(1)] });
        store.flush();
        expect(statSync(join(home, 'question-drafts.json')).mode & 0o777).toBe(0o600);
        expect(statSync(join(home, 'question-drafts', images()[0]!)).mode & 0o777).toBe(0o600);
    });

    it('a file that cannot be read is set aside, never written over', () => {
        writeFileSync(join(home, 'question-drafts.json'), '{ "format": 1, "drafts": { "window": ');
        const store = open();
        store.save('window', 'q_1', wrote(q('q_1')));
        store.flush();
        const aside = readdirSync(home).find((n) => n.includes('unreadable'))!;
        expect(readFileSync(join(home, aside), 'utf8')).toBe('{ "format": 1, "drafts": { "window": ');
        expect(open().of('window').q_1?.notes).toEqual(['use the fast one']);
        expect(said.join()).toContain('could not be read');
    });
});

/** The question window over the store, as main.ts puts them together. */
function genie(initial: { items?: DeckItem[]; known?: boolean; remote?: RemoteQuestions } = {}) {
    const store = open();
    let items = initial.items ?? [];
    let known = initial.known ?? true;
    const views: QuestionView[] = [];
    const log: string[] = [];
    const ctl = new QuestionWindow({
        items: () => [...items, ...(initial.remote?.items() ?? [])],
        open: () => { log.push('open'); return { show: (v) => { views.push(v); }, close: () => { log.push('close'); } }; },
        answer: async () => {}, dismiss: async () => {},
        kept: { all: () => store.of('window'), save: (name, draft) => store.save('window', name, draft), nameOf: (id) => initial.remote?.keyOf(id) ?? null, known: () => known },
    });
    ctl.changed();
    return { ctl, views, log, last: () => views.at(-1)!, say: (next: DeckItem[]) => { items = next; known = true; ctl.changed(); }, changed: () => ctl.changed(), quit: () => store.flush() };
}

describe('the question window, Genie closed and opened again', () => {
    it('the question still asked: the text, the pick and the image are in it', () => {
        const first = genie({ items: [q('q_1')] });
        first.ctl.draft('q_1', { ...wrote(q('q_1')), images: [image(1)] });
        first.quit();
        const again = genie({ known: false });
        expect(again.log).toEqual([]);
        again.say([q('q_1')]);
        expect(again.last().drafts.q_1).toEqual({ ...wrote(q('q_1')), images: [image(1)] });
        expect(again.last().item.stale).toBeUndefined();
    });

    it('updated while Genie was closed: the version begun on is with the text', () => {
        const first = genie({ items: [q('q_1')] });
        first.ctl.draft('q_1', wrote(q('q_1')));
        first.quit();
        const again = genie({ items: [q('q_1', 10, { revision: 2, title: 'Store' })] });
        expect(again.last().item.revision).toBe(2);
        expect(again.last().drafts.q_1?.item?.title).toBe('Engine');
    });

    it('withdrawn while Genie was closed: it is shown for its words, but only once the host has said what it asks', () => {
        const first = genie({ items: [q('q_1')] });
        first.ctl.draft('q_1', wrote(q('q_1')));
        first.quit();
        const again = genie({ known: false });
        again.changed();
        expect(again.views).toEqual([]);
        again.say([]);
        expect(again.last().item).toMatchObject({ id: 'q_1', stale: 'no-longer-asked' });
        expect(again.last().drafts.q_1?.notes).toEqual(['use the fast one']);
        again.ctl.done('q_1');
        again.quit();
        expect(genie().views).toEqual([]);
    });

    it('answered, it does not come back', () => {
        const first = genie({ items: [q('q_1')] });
        first.ctl.draft('q_1', wrote(q('q_1')));
        first.ctl.done('q_1');
        first.quit();
        expect(genie({ items: [q('q_1')] }).last().drafts).toEqual({});
    });

    it('another machine’s: its text waits, listed but not brought up, and is in the question again when that machine is connected', () => {
        const far = () => new RemoteQuestions({ send: () => true });
        const one = far();
        one.report(7, 'studio', [q('q_far')]);
        const first = genie({ remote: one });
        first.ctl.draft('remote:7:q_far', wrote({ ...q('q_far'), id: 'remote:7:q_far' }));
        first.quit();
        const two = far();
        const again = genie({ remote: two });
        expect(again.views).toEqual([]);
        again.say([q('q_1', 20)]);
        expect(again.last().item.id).toBe('q_1');
        expect(again.last().queue.map((i) => i.id)).toEqual(['remote:@studio:q_far', 'q_1']);
        two.report(3, 'studio', [q('q_far')]);
        again.changed();
        expect(again.last().queue.map((i) => i.id)).toEqual(['remote:3:q_far', 'q_1']);
        expect(again.last().drafts['remote:3:q_far']?.notes).toEqual(['use the fast one']);
        expect(again.last().drafts['remote:3:q_far']?.item?.id).toBe('remote:3:q_far');
    });
});
