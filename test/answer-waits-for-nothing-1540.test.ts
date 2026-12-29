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

    describe('and the tools were never read', () => {
        const update = { kind: 'toolchain.update', tool: 'git' } as unknown as FeatureAction;
        /** An update held open, with its read of the tools counted; `broken`: the first one fails. */
        const started = async (broken = false) => {
            const reads = { count: 0 }, own = f.toolchain.probe;
            Object.assign(f.toolchain, { probe: async () => { const nth = ++reads.count; const tools = await own(); if (broken && nth === 1) throw new Error('fixture read failed'); return tools; } });
            const changes = f.changes(), work = f.invoke(update); await vi.waitFor(() => { expect(reads.count).toBe(1); });
            // That something is at work is told a little later, and brings the tools along if they are there by then: what is told of the read comes after it.
            await vi.waitFor(() => { expect(changes.snapshots.at(-1)?.atWork ?? []).not.toEqual([]); }); await f.settle();
            return { reads, changes, work };
        };
        it('until they are read a window hears that they are not, never that none is there', async () => {
            const { changes, work } = await started();
            for (const caller of [CALLER_A, CALLER_B]) expect((await f.snapshot(caller)).toolchain).toBeNull();
            expect(changes.snapshots.filter((data) => data.toolchain !== null)).toEqual([]);
            read.resolve(); updated.resolve(); await work;
        });
        it('they are read once, and every window has them while the update still runs', async () => {
            const { reads, changes, work } = await started(); await Promise.all([f.snapshot(CALLER_A), f.snapshot(CALLER_B)]);
            read.resolve();
            await vi.waitFor(() => { expect(changes.snapshots.at(-1)?.toolchain?.tools.some((t) => t.tool === 'git')).toBe(true); });
            for (const caller of [CALLER_A, CALLER_B]) expect((await f.snapshot(caller)).toolchain).toMatchObject({ updating: { tool: 'git' } });
            expect(reads.count).toBe(1); updated.resolve(); await work;
        });
        it('a read that fails is told once, refuses nobody, and is not tried again and again', async () => {
            const { reads, changes, work } = await started(true); await f.settle(); const before = changes.snapshots.length;
            read.resolve();
            await vi.waitFor(() => { expect(changes.snapshots.length).toBeGreaterThan(before); }); await f.settle();
            for (const caller of [CALLER_A, CALLER_B]) expect((await f.snapshot(caller)).toolchain).toBeNull();
            await f.settle(); expect(reads.count).toBe(1); updated.resolve(); expect(await work).toMatchObject({ ok: true });
        });
        it('a look for newer versions finds nothing to look at, and does not make that "nothing is installed"', async () => {
            read.resolve();
            Object.assign(f.toolchain, { probeTool: async (tool: string) => (await f.toolchain.probe()).find((t) => t.tool === tool)! });
            expect(await f.invoke({ kind: 'toolchain.checkUpdates' } as FeatureAction)).toMatchObject({ ok: true });
            const { toolchain } = await f.snapshot(CALLER_B); expect(toolchain === null || toolchain.tools.length > 0).toBe(true);
        });
    });
});
