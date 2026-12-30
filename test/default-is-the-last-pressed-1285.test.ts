import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pressOfFeature } from '../src/core/feature-press.js';
import type { CallContext } from '../src/core/remote-protocol.js';
import type { FeatureAction } from '../src/renderer/features.js';
import { CALLER_A, CALLER_B, deferred } from './helpers/features-host-workspace-caller.js';
import { lanedToolchainFixture, type LanedToolchain } from './helpers/laned-toolchain.js';

/**
 * WHICH VERSION WAS PRESSED IS PART OF THE PRESS (Tynn #1285): known by its language alone, every row of it said that it waits. Two
 * versions are two presses, done in the order they were asked; the last one is the default, on the page and on disk.
 */
const choose = (version: string | null): FeatureAction => ({ kind: 'toolchain.setDefault', lang: 'node', version });
const mark = (action: unknown) => pressOfFeature(action as FeatureAction).of;

describe('a press is known by all that was pressed', () => {
    it('each version, and the system’s own, which is neither a version nor a press without one', () => {
        const presses = [choose('24.1.0'), choose('22.1.0'), choose(null), choose(''), choose('system'), choose('null'), { kind: 'toolchain.setDefault', lang: 'node' }, { kind: 'toolchain.setDefault', lang: 'go', version: null }];
        expect(new Set(presses.map(mark)).size).toBe(presses.length);
        expect(mark(choose(null))).toBe(mark(choose(null)));
    });
    it('the PATH, put on and taken off', () => {
        const on = mark({ kind: 'toolchain.machinePath', apply: true, consent: true }), off = mark({ kind: 'toolchain.machinePath', apply: false });
        expect(on).not.toBe(off); expect(mark({ kind: 'toolchain.machinePath', apply: true })).toBe(on);
    });
    it.each(['Php', 'VcRuntime', 'Node', 'Go', 'Python', 'Dotnet', 'Rust', 'Ruby', 'Java'])('an install of %s, and the version it takes the place of', (lang) => {
        const install = (more: object) => mark({ kind: `toolchain.install${lang}`, version: '3.2.1', consent: true, ...more });
        expect(new Set([install({}), install({ replaces: '3.2.0' }), install({ replaces: '3.1.0' })]).size).toBe(3);
    });
});

describe('two versions pressed', () => {
    let f: LanedToolchain, sets: Array<string | null>, refuses: string | null, A: string, B: string;
    beforeEach(async () => {
        f = await lanedToolchainFixture(); A = f.versions.node; B = f.otherVersions.node; f.seed('node', A); f.seed('node', B);
        sets = []; refuses = null;
        const set = f.defaults.set;
        Object.assign(f.defaults, { set: (lang: 'node', version: string | null) => { sets.push(version); return version !== null && version === refuses ? { kind: 'refused', reason: `fixture: ${version} could not be set` } : set(lang, version); } });
        // What Genie notes of a choice takes the language's lane again, after the choice itself, as in the app.
        Object.assign(f.toolchain, { older: { kept: () => ({}), runs: () => null, chose: (lang: string) => f.lanes.run({ lanes: [`lang ${lang}`], says: 'the note of it', run: async () => {} }) } });
        await f.act({ kind: 'toolchain.check', force: true });
    });
    afterEach(async () => { vi.restoreAllMocks(); await f.close(); });

    const steps = async () => { for (let i = 0; i < 40; i += 1) await new Promise<void>((done) => { setImmediate(done); }); };
    /** Pressed one after the other while an install has the language, and then let go. */
    const pressed = async (presses: ReadonlyArray<readonly [string | null, CallContext]>, meanwhile: () => Promise<void> = steps) => {
        const gate = deferred(), hold = f.lanes.run({ lanes: ['lang node'], says: 'the Node install', run: () => gate.promise }), asked: Array<Promise<unknown>> = [];
        for (const [version, caller] of presses) { asked.push(f.act(choose(version), caller)); await steps(); }
        expect(sets).toEqual([]); await meanwhile(); gate.resolve(); await hold; await Promise.all(asked); await f.settle();
    };
    /** The default on the page of each window, and where the link on disk points. */
    const now = async () => [...await Promise.all([CALLER_A, CALLER_B].map(async (caller) => (await f.snapshot(caller)).toolchain?.defaults?.node ?? null)), f.defaultTarget('node')?.split(/[\\/]/).at(-1) ?? null];
    const name = (which: 'one' | 'other' | 'system') => (which === 'one' ? A : which === 'other' ? B : null);

    it.each([['one', 'other'], ['other', 'one'], ['one', 'system'], ['system', 'one']] as const)('%s, then %s: in that order, and the last one is the default', async (first, last) => {
        await pressed([[name(first), CALLER_A], [name(last), CALLER_A]]);
        expect(sets).toEqual([name(first), name(last)]);
        expect(await now()).toEqual([name(last), name(last), name(last)]);
        const said = (await f.snapshot()).toolchain?.result;
        expect(said).toContain(last === 'system' ? 'the one on your PATH again' : `Node ${name(last)} is now the default`);
    });
    it('the same one twice while it waits, in one window or in two: once', async () => {
        await pressed([[A, CALLER_A], [A, CALLER_A], [A, CALLER_B]]);
        expect(sets).toEqual([A]); expect(await now()).toEqual([A, A, A]);
    });
    it('one, the other, and the first again: the first is the last one pressed', async () => {
        await pressed([[A, CALLER_A], [B, CALLER_B], [A, CALLER_A]]);
        expect(sets).toEqual([A, B, A]); expect(await now()).toEqual([A, A, A]);
    });
    it('one in each of two windows: both windows hear of both, and end the same', async () => {
        await pressed([[A, CALLER_A], [B, CALLER_B]], async () => {
            for (const caller of [CALLER_A, CALLER_B]) await vi.waitFor(async () => {
                const waits = (await f.snapshot(caller)).atWork?.filter((one) => one.waits !== undefined).map((one) => one.of);
                expect(waits).toEqual([mark(choose(A)), mark(choose(B))]);
            });
        });
        expect(await now()).toEqual([B, B, B]);
    });
    it('the last one fails: the page has the one that is the default, and says why for the one pressed', async () => {
        refuses = B; await pressed([[A, CALLER_A], [B, CALLER_A]]);
        expect(await now()).toEqual([A, A, A]);
        expect((await f.snapshot()).toolchain?.refusals).toEqual([{ tool: 'node-default', version: B, reason: `fixture: ${B} could not be set` }]);
    });
});
