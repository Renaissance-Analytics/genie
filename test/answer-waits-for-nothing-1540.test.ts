import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FEATURE_PRESSES, lanesOf } from '../src/core/feature-press.js';
import type { FeatureAction } from '../src/renderer/features.js';
import { CALLER_A, item, presentationFixture, type PresentationFixture } from './helpers/features-host-presentation.js';
import { CALLER_B, deferred, RECIPIENT } from './helpers/features-host-workspace-caller.js';

/**
 * AN ANSWER OF THE PERSON WAITS FOR NO SLOW WORK (Tynn #1540): "Don't save", pressed while the same window checks its tools or
 * updates one, is carried out and answered at once.
 */
const ANSWERS = ['deck.answer', 'deck.answerForm', 'deck.dismiss', 'deck.dismissStale', 'deck.dismissOlder', 'remote.answerPair', 'hangNotice.dismiss', 'rendererNotice.dismiss'] as const;
const some = (kind: string) => ({ kind, id: 'x', item: { id: 'x' }, workspaceId: 'x', serviceId: 'x', lang: 'node', tool: 'node', form: { workspaceId: 'x' } }) as unknown as FeatureAction;
const things = (kind: string) => lanesOf(some(kind), 'window').map((lane) => lane.split(' ')[0]!);
const long = Object.entries(FEATURE_PRESSES).filter(([, row]) => (row as { long?: boolean }).long === true).map(([kind]) => kind);

describe('the lanes', () => {
    it('there is long work to compare with, and it is in lanes', () => {
        expect(long).toEqual(expect.arrayContaining(['toolchain.check', 'toolchain.update', 'services.create']));
        expect(things('services.create')).not.toEqual([]);
    });
    it.each(ANSWERS)('%s shares none with long work', (kind) => {
        const mine = things(kind); expect(mine).not.toEqual([]);
        expect(long.filter((other) => things(other).some((lane) => mine.includes(lane)))).toEqual([]);
    });
});

describe('a question answered while the tools are busy', () => {
    let f: PresentationFixture, read: ReturnType<typeof deferred<void>>, updated: ReturnType<typeof deferred<void>>;
    beforeEach(async () => {
        f = await presentationFixture(); read = deferred(); updated = deferred();
        const own = { ...f.toolchain };
        Object.assign(f.toolchain, { probe: async () => { await read.promise; return own.probe(); }, update: async (...asked: Parameters<typeof own.update>) => { await updated.promise; return own.update(...asked); } });
    });
    afterEach(async () => { read.resolve(); updated.resolve(); await f.close(); vi.restoreAllMocks(); });

    const question = async () => {
        const made = await f.attention.ask({ agentId: RECIPIENT, agentName: 'fixture', workspaceId: 'work',
            questions: [{ header: 'Choice', question: 'Save it?', options: [{ label: 'Save' }, { label: 'Drop' }] }] }, { userActive: true });
        const asked = item({ id: made.questionId, answer: { kind: 'inline', options: [{ id: 'Drop', label: 'Drop', tone: 'neutral' }] } });
        f.deckItems.push(structuredClone(asked)); return asked;
    };
    const slow = { 'a tool check': { kind: 'toolchain.check', force: true }, 'an update asked before the tools were ever read': { kind: 'toolchain.update', tool: 'git' } } as unknown as Record<string, FeatureAction>;
    it.each(Object.keys(slow).flatMap((name) => [[name, 'the same window', CALLER_A], [name, 'another one', CALLER_B]] as const))('during %s, from %s: carried out, and the window hears so', async (name, _from, caller) => {
        const asked = await question();
        let working = true; const work = f.invoke(slow[name]!).finally(() => { working = false; });
        await new Promise<void>((done) => { setTimeout(done, 100); }); expect(working).toBe(true);
        let heard: unknown = 'nothing yet'; const answer = f.invoke({ kind: 'deck.answer', item: asked, optionId: 'Drop' }, caller).then((said) => { heard = said.ok; });
        await vi.waitFor(() => { expect(f.attention.pending().some((q) => q.id === asked.id)).toBe(false); });
        await vi.waitFor(() => { expect(heard).toBe(true); }); expect(working).toBe(true);
        read.resolve(); updated.resolve(); await Promise.all([work, answer]);
    });
});
