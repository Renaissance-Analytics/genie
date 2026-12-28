import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { REMOTE_QUESTION_PREFIX } from '../src/core/remote-question-id.js';
import { actOnRemoteQuestion, RemoteQuestions, type RemoteQuestionRequest } from '../src/main/remote-questions.js';
import { questionBridge, type QuestionProtocol } from '../src/renderer/question-bridge.js';

/*
 * EVERY HOP CARRIES THE IMAGES (Tynn #1105). The question window's answer goes, for THIS machine's question, over its own
 * protocol (`features.act`, where the bridge stages the bytes); for ANOTHER computer's question (the #2245 path) through
 * main (`question:remote` → actOnRemoteQuestion → QuestionWindow.answer → main.ts's remoteQuestions.act) to the window
 * driving that computer, whose bridge stages them on that host. A hop that drops `images` loses the screenshot without a
 * word; a hop that takes anything but bytes would let a page name a file. Both are pinned here.
 */

const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
const remoteId = `${REMOTE_QUESTION_PREFIX}7:q_far`;
const question = (id: string): DeckItem => ({
    id, source: 'agent-question', agentId: 'atlas', agentName: 'atlas', workspaceId: 'ws_a', title: 'Which layout?', blocking: true,
    priority: 'high', at: 1, forwardedFrom: null, revision: 3,
    answer: { kind: 'form', questions: [{ header: 'Layout', question: 'Which layout?', options: [{ label: 'Cards' }, { label: 'Table' }] }] },
} as unknown as DeckItem);

function harness() {
    const acts: unknown[] = [];
    const remote: unknown[] = [];
    const view = { item: question('q_1'), waiting: 1, queue: [question('q_1'), question(remoteId)] };
    const connect = (): QuestionProtocol => ({
        ready: Promise.resolve({ ok: true }),
        bridge: { features: { act: async (a: unknown) => { acts.push(a); return {} as never; } }, questions: {} },
        close: () => {},
    }) as unknown as QuestionProtocol;
    const preload = { current: async () => view, later: async () => {}, onShow: () => () => {}, remote: async (r: unknown) => { remote.push(r); return { ok: true }; } };
    return { acts, remote, bridge: questionBridge(preload as never, connect) };
}

describe('the question window\'s bridge hands the images on, for both kinds of question', () => {
    const images = [{ question: 0, name: 'image.png', bytes: PNG }];

    it('this machine\'s question: features.act carries them (the bridge under it stages the bytes)', async () => {
        const h = harness();
        await h.bridge.current();
        expect(await h.bridge.answer([['Cards']], ['see this'], 'q_1', images)).toEqual({ ok: true });
        expect(h.acts).toEqual([{ kind: 'deck.answerForm', item: { id: 'q_1', revision: 3 }, selections: [['Cards']], notes: ['see this'], note: '', images }]);
    });

    it('another computer\'s question: question:remote carries them', async () => {
        const h = harness();
        await h.bridge.current();
        expect(await h.bridge.answer([['Cards']], [''], remoteId, images)).toEqual({ ok: true });
        expect(h.remote).toEqual([{ kind: 'answer', id: remoteId, selections: [['Cards']], notes: [''], images }]);
    });

    it('CONTROL: an answer without images is the action it always was', async () => {
        const h = harness();
        await h.bridge.current();
        await h.bridge.answer([['Cards']], [''], 'q_1');
        expect(h.acts).toEqual([{ kind: 'deck.answerForm', item: { id: 'q_1', revision: 3 }, selections: [['Cards']], notes: [''], note: '' }]);
    });
});

describe('main takes another computer\'s answer with its images as BYTES, and nothing else', () => {
    const ports = () => {
        const answered: unknown[][] = [];
        return { answered, ports: { owns: () => true, answer: async (...a: unknown[]) => { answered.push(a); return { ok: true as const }; }, dismiss: async () => ({ ok: true as const }), visuals: async () => ({ posts: [] }) } };
    };

    it('the bytes reach the window\'s controller, with the question they belong to; the page\'s name is not kept', async () => {
        const p = ports();
        expect(await actOnRemoteQuestion({ kind: 'answer', id: remoteId, selections: [['Cards']], notes: [''], images: [{ question: 0, name: '/home/someone/secret.png', bytes: PNG }] }, p.ports as never)).toEqual({ ok: true });
        expect(p.answered).toEqual([[[['Cards']], [''], remoteId, [{ question: 0, bytes: PNG }]]]);
    });

    it.each([
        ['a path', [{ question: 0, path: '/etc/passwd' }]],
        ['a list of numbers', [{ question: 0, bytes: [...PNG] }]],
        ['no question', [{ bytes: PNG }]],
        ['not a list', 'image.png'],
    ])('an image given as %s is refused in words, and nothing is answered', async (_what, images) => {
        const p = ports();
        const r = await actOnRemoteQuestion({ kind: 'answer', id: remoteId, selections: [['Cards']], notes: [''], images }, p.ports as never);
        expect(r.ok).toBe(false);
        expect((r as { reason: string }).reason).toMatch(/image/);
        expect(p.answered).toEqual([]);
    });

    it('CONTROL: an answer with no images reaches the controller as before, with none', async () => {
        const p = ports();
        await actOnRemoteQuestion({ kind: 'answer', id: remoteId, selections: [['Cards']], notes: ['ok'] }, p.ports as never);
        expect(p.answered).toEqual([[[['Cards']], ['ok'], remoteId, []]]);
    });
});

describe('main asks the window driving that computer to answer WITH the images (RemoteQuestions)', () => {
    it('the request to the driving window is deck.answerForm with the host\'s own item and the images', async () => {
        const sent: Array<{ sender: number; request: RemoteQuestionRequest }> = [];
        const remote = new RemoteQuestions({ send: (sender, request) => { sent.push({ sender, request }); return true; }, timeoutMs: 1_000 });
        remote.report(7, 'far-box', [question('q_far')]);
        const shown = remote.items()[0]!;
        const done = remote.act(shown, { kind: 'deck.answerForm', selections: [['Cards']], notes: [''], images: [{ question: 0, bytes: PNG }] });
        expect(sent).toHaveLength(1);
        expect(sent[0]!.request.action).toEqual({ kind: 'deck.answerForm', item: question('q_far'), selections: [['Cards']], notes: [''], note: '', images: [{ question: 0, bytes: PNG }] });
        remote.settle(7, sent[0]!.request.id, { ok: true });
        await done;
    });

    it('CONTROL: without images the request is as it always was', () => {
        const sent: Array<{ sender: number; request: RemoteQuestionRequest }> = [];
        const remote = new RemoteQuestions({ send: (sender, request) => { sent.push({ sender, request }); return true; }, timeoutMs: 1_000 });
        remote.report(7, 'far-box', [question('q_far')]);
        void remote.act(remote.items()[0]!, { kind: 'deck.answerForm', selections: [['Cards']], notes: [''] }).catch(() => {});
        expect(sent[0]!.request.action).toEqual({ kind: 'deck.answerForm', item: question('q_far'), selections: [['Cards']], notes: [''], note: '' });
    });
});

describe('the hops between them pass the images on (their wiring)', () => {
    const strip = (p: string) => readFileSync(p, 'utf8').split(/\r?\n/).map((l) => l.replace(/\/\/.*$/, '')).join('\n');

    it('question-window-electron.ts: main\'s handler hands the images to the window\'s controller', () => {
        expect(strip('src/main/question-window-electron.ts')).toMatch(/answer: \(selections, notes, id, images, revision\) => ctl\.answer\(selections, notes, id, images, revision\)/);
    });

    it('question-window.ts: the controller hands them to main\'s answer', () => {
        expect(strip('src/main/question-window.ts')).toMatch(/this\.#deps\.answer\(revision === undefined \? item : \{ \.\.\.item, revision \}, selections, notes, images\)/);
    });

    it('main.ts: another computer\'s answer goes to the window driving it as deck.answerForm WITH the images', () => {
        expect(strip('src/main/main.ts')).toMatch(/answer: \(item, selections, notes, images\) => remoteQuestions\.act\(item, \{ kind: 'deck\.answerForm', selections, notes, images \}\)/);
    });

    it('question-main.tsx: the window\'s page sends the images with the answer', () => {
        expect(strip('src/renderer/question-main.tsx')).toMatch(/bridge\.answer\(selections, notes, id, images, revision\)/);
    });

    it('App.tsx / deck-answer.ts: the Deck\'s form sends them too', () => {
        expect(strip('src/renderer/deck-answer.ts')).toMatch(/images/);
        expect(strip('src/renderer/App.tsx')).toMatch(/answerDeckForm\([^)]*images/);
    });
});
