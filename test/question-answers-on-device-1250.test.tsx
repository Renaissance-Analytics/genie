// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckItem, SignalState } from '../src/core/deck.js';
import type { QuestionDraft, QuestionDrafts } from '../src/core/question-drafts.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { ANSWERS_KEY, browserAnswers } from '../src/renderer/kept-answers-device.js';
import type { AnswersPort } from '../src/renderer/kept-answers.js';
import { pressOn, typeKeys } from './helpers/typing.js';

/**
 * THE DASHBOARD'S AND THE PHONE'S HALF (Tynn #1250, point 5): what is typed goes to this device as it is typed, and is in the
 * question again after a reload. Each "Genie opened again" is the modules loaded afresh, as a reload does.
 */
registerAppIcons();
const q = (id: string, over: Partial<DeckItem> = {}): DeckItem => ({
    id, source: 'agent-question', agentId: 'agent_kai', agentName: 'kai', workspaceId: 'ws_1', workspaceName: 'orbit-api', title: 'Engine', blocking: true, priority: 'normal', at: 10,
    answer: { kind: 'form', fields: 1, questions: [{ header: 'Engine', question: 'Which engine?', options: [{ label: 'Postgres' }, { label: 'SQLite' }] }] }, forwardedFrom: null, ...over,
} as DeckItem);
const QUIET = { flowsRunning: 0, uncollectedMail: 0, githubBlocked: false, osAgentWorking: false } as SignalState;
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root | null = null;
let host: HTMLDivElement;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); window.localStorage.clear(); });
afterEach(() => { if (root) act(() => root!.unmount()); root = null; document.body.innerHTML = ''; vi.resetModules(); });
const note = () => document.querySelector<HTMLTextAreaElement>('[data-question-note="0"]')!;

/** A window that has just opened: nothing of the last one in memory. */
async function opened() {
    if (root) act(() => root!.unmount());
    vi.resetModules();
    const kept = await import('../src/renderer/kept-answers.js');
    const { DeckOnDashboard } = await import('./helpers/deck-on-dashboard.js');
    (await import('../src/renderer/icons.js')).registerAppIcons();
    const Deck = ({ items }: { items: DeckItem[] }) => <DeckOnDashboard items={kept.useWithLeftAnswers(items) ?? []} signals={QUIET} answering={null} onAnswer={() => {}} onOpenItem={() => {}} onDismiss={() => {}} onAnswerForm={() => {}} />;
    const mine = createRoot(host);
    root = mine;
    return { kept, draw: (items: DeckItem[]) => act(() => mine.render(<Deck items={items} />)) };
}
/** Main's store, as the preload hands it over. */
function device(): AnswersPort & { held: Record<string, Record<string, QuestionDraft>>; calls: Array<QuestionDraft | null> } {
    const held: Record<string, Record<string, QuestionDraft>> = {};
    const calls: Array<QuestionDraft | null> = [];
    return { held, calls, load: async () => structuredClone(held) as Record<string, QuestionDrafts>,
        save: (where, id, draft) => { calls.push(draft); const of = (held[where] ??= {}); if (draft) of[id] = { ...(of[id]?.images ? { images: of[id].images } : {}), ...draft }; else delete of[id]; } };
}

describe('the Dashboard, reloaded', () => {
    it('what was typed is in the question again, though the question was drawn before the device answered', async () => {
        const disk = device();
        const first = await opened();
        await act(async () => { await first.kept.keepAnswersWith(disk); });
        first.draw([q('q_1')]);
        act(() => note().focus());
        typeKeys(note(), 'use the fast one');
        const again = await opened();
        again.draw([q('q_1')]);
        expect(note().value).toBe('');
        await act(async () => { await again.kept.keepAnswersWith(disk); });
        expect(note().value).toBe('use the fast one');
        act(() => note().focus());
        typeKeys(note(), '!');
        expect(note().value).toBe('use the fast one!');
        expect(disk.held['']?.q_1?.notes).toEqual(['use the fast one!']);
    });

    it('withdrawn meanwhile: it is still there to read, and closed it is gone from the device', async () => {
        const disk = device();
        disk.held[''] = { q_1: { selections: [[]], notes: ['use the fast one'], revision: 0, item: q('q_1') } };
        const again = await opened();
        await act(async () => { await again.kept.keepAnswersWith(disk); });
        again.draw([]);
        expect(document.querySelector('[data-question-left]')).not.toBeNull();
        expect(note().value).toBe('use the fast one');
        pressOn(document.querySelector('[data-action="question-let-go"]'));
        expect(disk.held['']).toEqual({});
    });

    it('sent, it leaves the device; refused, it stays; emptied, it leaves', async () => {
        const disk = device();
        const { kept } = await opened();
        await kept.keepAnswersWith(disk);
        const draft: QuestionDraft = { selections: [['SQLite']], notes: [''], revision: 0, item: q('q_1') };
        kept.keepAnswer('q_1', draft);
        kept.answerGoing('q_1')(false);
        expect(Object.keys(disk.held['']!)).toEqual(['q_1']);
        kept.answerGoing('q_1')(true);
        expect(disk.held['']).toEqual({});
        kept.keepAnswer('q_1', draft);
        kept.keepAnswer('q_1', { selections: [[]], notes: [''], revision: 0 });
        expect(disk.held['']).toEqual({});
    });

    it('an image’s bytes are handed over once, not with every key', async () => {
        const disk = device();
        const { kept } = await opened();
        await kept.keepAnswersWith(disk);
        const images = [{ question: 0, name: 'shot.png', bytes: new Uint8Array([1, 2]) }];
        kept.keepAnswer('q_1', { selections: [[]], notes: [''], item: q('q_1'), images });
        kept.keepAnswer('q_1', { selections: [[]], notes: ['s'], item: q('q_1'), images });
        kept.keepAnswer('q_1', { selections: [[]], notes: ['se'], item: q('q_1'), images });
        expect(disk.calls.map((d) => d?.images?.length)).toEqual([1, undefined, undefined]);
        expect(disk.held['']?.q_1?.images).toEqual(images);
    });
});

describe('a browser, on a phone or another computer', () => {
    const draft: QuestionDraft = { selections: [['SQLite']], notes: ['from the train'], revision: 1, item: q('q_1', { revision: 1 }), images: [{ question: 0, name: 'shot.png', bytes: new Uint8Array([0, 255, 7]) }] };

    it('its own storage gives it back, image and all', async () => {
        const one = browserAnswers(window.localStorage, 5);
        one.save('', 'q_1', draft);
        one.flush();
        expect((await browserAnswers(window.localStorage).load())['']?.q_1).toEqual(draft);
    });

    it('when the image does not fit, the words are kept', async () => {
        const small = { getItem: (k: string) => window.localStorage.getItem(k), setItem: (k: string, v: string) => { if (v.includes('shot.png')) throw new Error('QuotaExceededError'); window.localStorage.setItem(k, v); } } as unknown as Storage;
        const one = browserAnswers(small, 5);
        one.save('', 'q_1', draft);
        one.flush();
        const back = (await browserAnswers(window.localStorage).load())['']?.q_1;
        expect(back?.notes).toEqual(['from the train']);
        expect(back?.images).toBeUndefined();
    });

    it('storage somebody else wrote over is no draft, and nothing breaks', async () => {
        window.localStorage.setItem(ANSWERS_KEY, 'not json');
        expect(await browserAnswers(window.localStorage).load()).toEqual({});
    });
});
