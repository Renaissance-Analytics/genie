import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newestSnapshot, type FeatureAction } from '../src/renderer/features.js';
import { CALLER_A, CALLER_B, deferred, presentationFixture, type PresentationFixture } from './helpers/features-host-presentation.js';

/**
 * A REFUSAL IS KEPT BEFORE ITS ANSWER IS BUILT (Tynn #1494). A snapshot is numbered when its build starts, and the window shows the
 * higher number. One that began while the answer was built came from the view before the action, so the reason was never shown.
 */
const REPAIR: FeatureAction = { kind: 'toolchain.repairCli', tool: 'claude-code' };
const REFUSED = [{ tool: 'claude-code', reason: expect.stringContaining('fixture repair refused') }];

let f: PresentationFixture;
beforeEach(async () => {
    f = await presentationFixture();
    // A query of its own: from here only what is built from this caller's view searches; a push for everybody does not.
    await f.answer({ kind: 'knowledge.search', query: 'shop' });
    f.cli.fail = true;
});
afterEach(async () => { await f?.close(); vi.restoreAllMocks(); });

/** The build of the next answer stands still until `go`. */
const heldAnswer = (fails = false) => {
    const real = f.knowledge.search.bind(f.knowledge), started = deferred(), go = deferred();
    f.holds.push(() => go.resolve());
    // The store answers at once; the host awaits it all the same, so a search may stand still here.
    const held = async (...args: Parameters<typeof real>) => {
        started.resolve(); await go.promise;
        if (fails) throw new Error('fixture build unavailable');
        return real(...args);
    };
    vi.spyOn(f.knowledge, 'search').mockImplementationOnce(held as unknown as typeof real);
    return { started: started.promise, go: () => go.resolve() };
};

describe('a snapshot that begins while an action’s answer is built', () => {
    it('is the one the window shows, and has the refusal', async () => {
        const build = heldAnswer(), pending = f.answer(REPAIR);
        await build.started;
        const overtook = await f.snapshot();
        build.go();
        const answer = await pending;
        expect(answer.toolchain?.refusals).toEqual(REFUSED);
        expect(overtook.seq!).toBeGreaterThan(answer.seq!);
        // Whichever lands last: the window keeps the one that began later.
        for (const shown of [newestSnapshot(overtook, answer), newestSnapshot(answer, overtook)]) {
            expect(shown).toBe(overtook);
            expect(shown.toolchain?.refusals).toEqual(REFUSED);
        }
    });

    it('CONTROL: another window has none of it', async () => {
        const build = heldAnswer(), pending = f.answer(REPAIR);
        await build.started;
        expect((await f.snapshot(CALLER_B)).toolchain?.refusals ?? []).toEqual([]);
        build.go();
        await pending;
    });
});

describe('an answer that cannot be built', () => {
    it('leaves the refusal in the view, and the windows are told to look', async () => {
        const changes = f.changes(), build = heldAnswer(true), pending = f.invoke(REPAIR);
        await build.started;
        // Whatever the action itself announced has been sent by now.
        await f.settle();
        const before = changes.snapshots.length;
        build.go();
        expect(await pending).toEqual({ ok: false, reason: 'fixture build unavailable' });
        await f.settle();
        expect(changes.snapshots.length).toBeGreaterThan(before);
        expect((await f.snapshot()).toolchain?.refusals).toEqual(REFUSED);
    });

    it('CONTROL: a window that left meanwhile gets no view back', async () => {
        const build = heldAnswer(true), pending = f.invoke(REPAIR);
        await build.started;
        f.service.releaseCaller(CALLER_A);
        build.go();
        expect(await pending).toMatchObject({ ok: false });
        const after = await f.snapshot();
        expect(after.knowledge.query).toBe('');
        expect(after.toolchain?.refusals ?? []).toEqual([]);
    });
});
