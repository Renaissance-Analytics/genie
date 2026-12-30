import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOT_DURING_UPDATE } from '../src/core/at-work.js';
import { resolveDeckAnswer } from '../src/core/deck-resolve.js';
import { pressOfFeature } from '../src/core/feature-press.js';
import { WORK_SHOWN_AFTER_MS } from '../src/main/features-host.js';
import { askedFor, NotStarted } from '../src/main/not-started.js';
import { PlaywrightInstaller } from '../src/main/playwright-auto.js';
import { LAST_LANE, NOT_DURING_UPDATE_TOLD, WorkLanes } from '../src/main/work-lanes.js';
import type { FeatureAction } from '../src/renderer/features.js';
import { CALLER_A, CALLER_B, deferred } from './helpers/features-host-workspace-caller.js';
import { lanedToolchainFixture, type LanedToolchain } from './helpers/laned-toolchain.js';

/**
 * WHAT WAITS FOR ITS TURN WHEN AN UPDATE BEGINS (Tynn #1535, with the lanes of #1369) does not start in the middle of it, and is not
 * lost without a word: called off, it goes on; with the new host, a notice names what was not started. The host's features, version
 * managers and lanes are real; disk, network and programs are inert.
 */
let f: LanedToolchain, dir: string, before: NotStarted;
/** One host's record of it: the old and the new one share only the folder. */
const host = () => new NotStarted(join(dir, 'not-started.json'), () => 1_000);
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1535-')); before = host(); f = await lanedToolchainFixture(); await f.act({ kind: 'toolchain.check', force: true }); });
afterEach(async () => { vi.restoreAllMocks(); await f.close(); await rm(dir, { recursive: true, force: true }); });

const shown = () => new Promise<void>((done) => { setTimeout(done, WORK_SHOWN_AFTER_MS + 50); });
const steps = async () => { for (let i = 0; i < 40; i += 1) await new Promise<void>((done) => { setImmediate(done); }); };
const remove = (): FeatureAction => ({ kind: 'toolchain.removeNode', version: f.otherVersions.node });
const begins = () => { f.lanes.hold(true); f.service.hold((what) => { before.waiting(what); }); };
const calledOff = () => { f.lanes.release(); f.service.release(); };
const told = () => host().items().map((item) => item.title);
const named = () => `Not started: Remove Node ${f.otherVersions.node}`;

/** An install runs, and the removal of another version of the same language waits for it. */
async function oneWaits() {
    f.seed('node', f.otherVersions.node);
    const release = f.hold('node'), installing = f.act(f.install('node'));
    await vi.waitFor(() => { expect(f.calls).toHaveLength(1); });
    const removing = f.act(remove()); void removing.catch(() => {}); await steps();
    return { finish: async () => { release(); const answer = await installing; await steps(); return answer; }, removing };
}
const ran = () => f.calls.filter((call) => call.startsWith('remove'));

describe('an action that waits in a lane when an update begins', () => {
    it('does not start in the middle of the update, when what it waited for is over', async () => {
        const w = await oneWaits(); begins(); await w.finish();
        expect(ran()).toEqual([]);
    });
    it('goes on by itself when the update is called off, and nothing is said of it', async () => {
        const w = await oneWaits(); begins(); await w.finish(); expect(ran()).toEqual([]);
        calledOff(); await w.removing;
        expect([ran(), told()]).toEqual([[`remove node ${f.otherVersions.node}`], []]);
    });
    it('is named by the new host until the person puts it away', async () => {
        const w = await oneWaits(); begins(); expect(before.items()).toEqual([]);
        await w.finish();
        const next = host(), item = next.items()[0]!; let changed = 0; next.onChange(() => { changed += 1; });
        expect([next.items().length, item.title, item.notice]).toEqual([1, named(), 'action']);
        expect(item.detail).toBe('Genie stopped, for an update or because it was closed, while this still waited for its turn. Nothing was changed. Ask again for what you still want.');
        expect(resolveDeckAnswer(item, 'dismiss')).toEqual({ kind: 'dismiss-not-started', id: item.id });
        expect([next.dismiss('something else'), next.dismiss(item.id), next.items(), told(), changed]).toEqual([false, true, [], [], 1]);
    });
    it('is named too when its window went before the host did', async () => {
        const w = await oneWaits(); begins();
        f.service.releaseCaller(CALLER_A); await steps(); await w.finish().catch(() => {}); await steps();
        expect([ran(), told()]).toEqual([[], [named()]]);
    });
    it('is not named when the person took it back', async () => {
        const w = await oneWaits(); begins(); expect(told()).toEqual([named()]);
        await f.act({ kind: 'work.takeBack', ...pressOfFeature(remove()) }, CALLER_B);
        await w.removing; await w.finish();
        expect([ran(), told()]).toEqual([[], []]);
    });
    it('asked during the update it waits in the same way, and what runs goes on', async () => {
        f.seed('node', f.otherVersions.node);
        const release = f.hold('node'), installing = f.act(f.install('node')); await vi.waitFor(() => { expect(f.calls).toHaveLength(1); });
        begins(); void f.act(remove()).catch(() => {}); await steps();
        release(); expect((await installing).toolchain?.node?.managed).toHaveLength(2);
        await steps();
        expect([ran(), told()]).toEqual([[], [named()]]);
    });
    it('a change of a tool that waits for nothing does not start either: held at its button, taken back or named', async () => {
        begins();
        const asked = [f.install('go'), f.install('node')], going = asked.map((action) => f.act(action)); for (const one of going) void one.catch(() => {});
        await shown();
        expect(f.calls).toEqual([]);
        const listed = (await f.snapshot(CALLER_B)).atWork?.filter((one) => asked.some((action) => pressOfFeature(action).of === one.of));
        expect(listed?.map((one) => [one.waits, one.back])).toEqual([1, 2].map(() => [NOT_DURING_UPDATE, true]));
        expect(told()).toEqual(['2 things you asked for were not started']);
        await f.act({ kind: 'work.takeBack', ...pressOfFeature(asked[0]!) }); await going[0];
        expect(told()).toEqual([`Not started: Install Node ${f.versions.node}`]);
        calledOff(); expect((await going[1])?.toolchain?.node?.managed).toHaveLength(1);
        expect([f.calls, told()]).toEqual([[`install node ${f.versions.node}`], []]);
    });
    it('a tool that has no lane in the Toolchain is held at its press', async () => {
        const update = vi.spyOn(f.toolchain, 'update').mockResolvedValue({ kind: 'refused', reason: 'inert' } as never);
        begins(); const going = f.act({ kind: 'toolchain.update', tool: 'cloud-program' }); void going.catch(() => {}); await steps();
        expect([update.mock.calls.length, told()]).toEqual([0, ['Not started: Update cloud-program']]);
        calledOff(); await going; expect(update).toHaveBeenCalledTimes(1);
    });
    it('a short press that waits for nothing, a look and a stop begin as before', async () => {
        const { id } = await f.seedSite(); begins();
        expect((await f.act({ kind: 'hosting.stopSite', siteId: id })).hosting?.sites.find((s) => s.id === id)?.state).toBe('stopped');
        await f.act({ kind: 'settings.set', key: 'theme', value: 'dark' } as never);
        await f.act({ kind: 'toolchain.check', force: true });
        expect(told()).toEqual([]);
    });
    it('several are one item that lists them, with those of an update before', () => {
        before.waiting(['Install PHP 8.4.15']);
        const second = host(); second.waiting(['An action on a site', 'Update Codex']);
        const [item, ...more] = host().items();
        expect([item?.title, more]).toEqual(['3 things you asked for were not started', []]);
        expect(item?.detail?.split('\n').slice(1)).toEqual(['', '- Install PHP 8.4.15', '- An action on a site', '- Update Codex']);
    });
});

describe('the lanes while Genie stops', () => {
    it('a stop goes, so does the work inside of running work, and what waited keeps its order', async () => {
        const lanes = new WorkLanes(), done: string[] = [], first = deferred(), other = deferred();
        const work = (name: string, more: { first?: boolean } = {}) => lanes.run({ lanes: ['a'], says: name, run: () => { done.push(name); }, ...more });
        const packages = lanes.run({ lanes: [LAST_LANE], says: 'packages', run: () => other.promise });
        const running = lanes.run({ lanes: ['a'], says: 'running', run: async () => { await first.promise; await lanes.run({ lanes: [LAST_LANE], says: 'inside', run: () => { done.push('inside'); } }); } });
        const b = work('b'), c = work('c'); await steps();
        lanes.hold(true); first.resolve(); await steps(); other.resolve(); await Promise.all([packages, running]); await work('stop', { first: true }); await steps();
        expect(done).toEqual(['inside', 'stop']);
        lanes.release(); await Promise.all([b, c]);
        expect(done).toEqual(['inside', 'stop', 'b', 'c']);
    });
});

describe('an agent that asks for browsers during an update', () => {
    const installer = (lanes: WorkLanes, ran: string[], gate: Promise<unknown> = Promise.resolve()) => new PlaywrightInstaller({
        install: (version) => lanes.answerNow(NOT_DURING_UPDATE_TOLD, () => lanes.run({ lanes: ['playwright'], says: 'browsers', run: async () => { ran.push(version); await gate; return { kind: 'installed' as const, version, browsers: ['chromium'] } as never; } })),
        ready: () => [], enabled: () => true, onInstalled: () => {}, now: () => 0, held: () => lanes.held });
    const refused = { kind: 'refused', reason: 'Genie is updating, so this was not started. Ask again once Genie is back' };
    it('is told at once that it was not started and why; nothing is installed, and no failure is reported', async () => {
        const lanes = new WorkLanes(), ran: string[] = [], one = installer(lanes, ran); lanes.hold(true);
        expect(await one.ensure('1.65.1')).toEqual(refused);
        expect([ran, one.items()]).toEqual([[], []]);
        lanes.release(); expect((await one.ensure('1.65.1')).kind).toBe('installed');
    });
    it('is told so too when it already waited in the lane', async () => {
        const lanes = new WorkLanes(), ran: string[] = [], one = installer(lanes, ran), first = deferred();
        const before = lanes.run({ lanes: ['playwright'], says: 'the install of a window', run: () => first.promise });
        const waits = one.ensure('1.65.1'); await steps(); lanes.hold(true);
        expect([await waits, ran, one.items()]).toEqual([refused, [], []]);
        first.resolve(); await before;
    });
    it('an install that runs goes on to its answer', async () => {
        const lanes = new WorkLanes(), ran: string[] = [], going = deferred(), runs = installer(lanes, ran, going.promise).ensure('1.66.0');
        await steps(); lanes.hold(true); going.resolve();
        expect((await runs).kind).toBe('installed');
    });
});

describe('what a press is called later', () => {
    it.each([
        [{ kind: 'toolchain.installPhp', version: '8.4.15', consent: true }, 'Install PHP 8.4.15'],
        [{ kind: 'toolchain.update', tool: 'codex' }, 'Update Codex'],
        [{ kind: 'toolchain.repairCli', tool: 'claude-code' }, 'Repair Claude Code'],
        [{ kind: 'toolchain.setDefault', lang: 'node', version: '22.23.2' }, 'Change which version of a language is the default'],
        [{ kind: 'hosting.startSite', siteId: 's1' }, 'An action on a site'],
        [{ kind: 'settings.set', key: 'theme', value: 'dark' }, 'A change of a setting'],
    ])('%o', (action, words) => { expect(askedFor(action as never)).toBe(words); });
});

describe('the host', () => {
    const source = readFileSync('src/main/genie-host.ts', 'utf8');
    it('holds what waits as it asks its agents to stop and as it stops, and lets it go on when that is called off', () => {
        for (const line of ['updateHold.begin(reason); holdWaiting(); return agentShutdown.begin(', 'toolLanes.hold(true)', 'toolLanes.answerNow(NOT_DURING_UPDATE_TOLD', 'held: () => toolLanes.held', 'updateHold.over(); releaseWaiting(); }']) expect(source).toContain(line);
        expect(source).toMatch(/shuttingDown = true;\s+try \{\s+hangWatchdog\.shuttingDown\(\);\s+holdWaiting\(\);/);
    });
});
