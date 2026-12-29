import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pressOfFeature } from '../src/core/feature-press.js';
import type { FeatureAction } from '../src/renderer/features.js';
import { CALLER_A, CALLER_B, deferred } from './helpers/features-host-workspace-caller.js';
import { lanedToolchainFixture, type LanedToolchain } from './helpers/laned-toolchain.js';

/**
 * WHAT WAITS FOR ITS TURN WHEN AN UPDATE BEGINS (Tynn #1535, with the lanes of #1369) does not start in the middle of it, and is not
 * lost without a word: called off, it goes on; with the new host, a notice names what was not started. The host's features, version
 * managers and lanes are real; disk, network and programs are inert.
 */
type Hold = { hold(...args: unknown[]): void; release(): void };
const parts = (): Partial<Hold>[] => [f.lanes as Partial<Hold>, f.service as Partial<Hold>];
let f: LanedToolchain, dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1535-')); f = await lanedToolchainFixture(); await f.act({ kind: 'toolchain.check', force: true }); });
afterEach(async () => { vi.restoreAllMocks(); await f.close(); await rm(dir, { recursive: true, force: true }); });

const steps = async () => { for (let i = 0; i < 40; i += 1) await new Promise<void>((done) => { setImmediate(done); }); };
const remove = (): FeatureAction => ({ kind: 'toolchain.removeNode', version: f.otherVersions.node });
const begins = () => { for (const part of parts()) part.hold?.(() => {}); };
const calledOff = () => { for (const part of parts()) part.release?.(); };

/** An install runs, and the removal of another version of the same language waits for it. */
async function oneWaits() {
    f.seed('node', f.otherVersions.node);
    const release = f.hold('node'), installing = f.act(f.install('node'));
    await vi.waitFor(() => { expect(f.calls).toHaveLength(1); });
    const removing = f.act(remove()); void removing.catch(() => {}); await steps();
    return { finish: async () => { release(); await installing; await steps(); }, removing };
}
const ran = () => f.calls.filter((call) => call.startsWith('remove'));

describe('an action that waits in a lane when an update begins', () => {
    it('does not start in the middle of the update, when what it waited for is over', async () => {
        const w = await oneWaits(); begins(); await w.finish();
        expect(ran()).toEqual([]);
    });
    it('goes on by itself when the update is called off', async () => {
        const w = await oneWaits(); begins(); await w.finish(); expect(ran()).toEqual([]);
        calledOff(); await w.removing;
        expect(ran()).toEqual([`remove node ${f.otherVersions.node}`]);
    });
});
void [pressOfFeature, CALLER_A, CALLER_B, deferred];
