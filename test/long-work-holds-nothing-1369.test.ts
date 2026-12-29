import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pressOfFeature } from '../src/core/feature-press.js';
import type { CallContext } from '../src/core/remote-protocol.js';
import { WORK_SHOWN_AFTER_MS } from '../src/main/features-host.js';
import { PlaywrightInstaller, playwrightToolPort } from '../src/main/playwright-auto.js';
import { playwrightTools } from '../src/main/mcp-tools-playwright.js';
import { laneToolchain } from '../src/main/toolchain-lanes.js';
import type { FeatureAction } from '../src/renderer/features.js';
import { siteForm } from './helpers/features-host-group2.js';
import { lanedToolchainFixture, type LanedToolchain } from './helpers/laned-toolchain.js';
import { CALLER_A, CALLER_B, deferred } from './helpers/features-host-workspace-caller.js';

/**
 * A LONG INSTALL HOLDS UP NOTHING ELSE (Tynn #1369). What a window asks begins at once; only what is about the same thing waits, says for
 * what, and can be taken back. The host's features, version managers, sites and books are real; disk, network and programs are inert.
 */
let f: LanedToolchain;
beforeEach(async () => { f = await lanedToolchainFixture(); await f.act({ kind: 'toolchain.check', force: true }); });
afterEach(async () => { vi.restoreAllMocks(); await f.close(); });

const shown = () => new Promise<void>((done) => { setTimeout(done, WORK_SHOWN_AFTER_MS + 50); });
const steps = async () => { for (let i = 0; i < 40; i += 1) await new Promise<void>((done) => { setImmediate(done); }); };
/** What is listed for it now, in this window. */
const at = async (action: FeatureAction, caller: CallContext = CALLER_A) => { const work = pressOfFeature(action); return (await f.snapshot(caller)).atWork?.find((one) => one.action === work.action && one.of === work.of); };
const letGo = (kind: 'work.takeBack' | 'work.end', action: FeatureAction, caller: CallContext = CALLER_A) => f.act({ kind, ...pressOfFeature(action) }, caller);
const refusals = async () => (await f.snapshot()).toolchain?.refusals ?? [];

describe('while an install runs', () => {
    it('a site started in the same window starts at once', async () => {
        const { id } = await f.seedSite(), stopped = await f.act({ kind: 'hosting.stopSite', siteId: id });
        const state = (data: typeof stopped) => data.hosting?.sites.find((s) => s.id === id)?.state;
        const release = f.hold('node'), installing = f.act(f.install('node')); await vi.waitFor(() => { expect(f.calls).toHaveLength(1); });
        const answer = await f.act({ kind: 'hosting.startSite', siteId: id });
        // Its server is not Genie's: up, it reads "external".
        expect([state(stopped), state(answer)]).toEqual(['stopped', 'external']);
        release(); expect((await installing).toolchain?.result).toContain('is installed');
    });
    it('another language installs beside it, and each keeps what it did in the view, whichever ends first', async () => {
        const node = f.hold('node'), go = f.hold('go'), first = f.act(f.install('node')), second = f.act(f.install('go'));
        await vi.waitFor(() => { expect(f.calls).toHaveLength(2); });
        go(); await second; node(); const last = await first;
        expect([last.toolchain?.node?.managed.map((v) => v.version), last.toolchain?.go?.managed.map((v) => v.version)]).toEqual([[f.versions.node], [f.versions.go]]);
        const now = await f.snapshot(CALLER_B);
        expect([now.toolchain?.node?.managed.length, now.toolchain?.go?.managed.length]).toEqual([1, 1]);
    });
    it('the host names every tool at work, with the press it is', async () => {
        const node = f.hold('node'), go = f.hold('go'), both = [f.act(f.install('node')), f.act(f.install('go'))];
        await vi.waitFor(() => { expect(f.calls).toHaveLength(2); });
        expect((await f.snapshot()).toolchain?.running?.map((r) => [r.tool, r.version, r.work])).toEqual([['node', f.versions.node, pressOfFeature(f.install('node'))], ['go', f.versions.go, pressOfFeature(f.install('go'))]]);
        node(); go(); await Promise.all(both);
        expect((await f.snapshot()).toolchain?.running).toEqual([]);
    });
    it('and for how long, the same to every window that asks', async () => {
        const start = performance.now(), clock = vi.spyOn(performance, 'now').mockReturnValue(start);
        const release = f.hold('node'), installing = f.act(f.install('node')); await vi.waitFor(() => { expect(f.calls).toHaveLength(1); });
        const ran = async (caller?: CallContext) => (await f.snapshot(caller)).toolchain?.running?.map((r) => r.ran);
        clock.mockReturnValue(start + 45_000);
        expect([await ran(CALLER_A), await ran(CALLER_B)]).toEqual([[45_000], [45_000]]);
        release(); await installing;
    });
    it('a scan waits for nothing', async () => {
        const release = f.hold('node'), installing = f.act(f.install('node')); await vi.waitFor(() => { expect(f.calls).toHaveLength(1); });
        expect((await f.act({ kind: 'toolchain.check', force: true })).toolchain?.tools.length).toBeGreaterThan(0);
        release(); await installing;
    });
    it('a refused action still says why, and changes nothing of what the others did', async () => {
        const release = f.hold('node'), installing = f.act(f.install('node'));
        await expect(f.act({ kind: 'hosting.startSite', siteId: 'no-such-site' })).rejects.toThrow();
        release(); expect((await installing).toolchain?.node?.managed).toHaveLength(1);
    });
});

describe('two that change the same language', () => {
    it('the second waits, says for what in every window, and goes on when the first is over', async () => {
        f.seed('node', f.otherVersions.node);
        const release = f.hold('node'), installing = f.act(f.install('node')); await vi.waitFor(() => { expect(f.calls).toHaveLength(1); });
        const remove: FeatureAction = { kind: 'toolchain.removeNode', version: f.otherVersions.node }, removing = f.act(remove); await shown();
        expect([await at(remove, CALLER_A), await at(remove, CALLER_B)]).toEqual([1, 2].map(() => ({ ...pressOfFeature(remove), waits: 'the Node install', back: true })));
        expect(f.calls).toEqual([`install node ${f.versions.node}`]);
        release(); await installing;
        expect((await removing).toolchain?.node?.managed.map((v) => v.version)).toEqual([f.versions.node]);
        expect(await at(remove)).toBeUndefined();
    });
    it('taken back, from any window, it is never done and nothing is refused', async () => {
        f.seed('node', f.otherVersions.node);
        const release = f.hold('node'), installing = f.act(f.install('node')); await vi.waitFor(() => { expect(f.calls).toHaveLength(1); });
        const remove: FeatureAction = { kind: 'toolchain.removeNode', version: f.otherVersions.node }, removing = f.act(remove); await shown();
        await letGo('work.takeBack', remove, CALLER_B);
        expect((await removing).atWork?.some((w) => w.of === pressOfFeature(remove).of)).toBe(false);
        release(); await installing; await steps();
        expect([f.calls, await refusals()]).toEqual([[`install node ${f.versions.node}`], []]);
        expect((await f.act({ kind: 'toolchain.check', force: true })).toolchain?.node?.managed).toHaveLength(2);
    });
    it('what runs is not taken back', async () => {
        const release = f.hold('node'), installing = f.act(f.install('node')); await vi.waitFor(() => { expect(f.calls).toHaveLength(1); });
        await letGo('work.takeBack', f.install('node')); release();
        expect((await installing).toolchain?.node?.managed).toHaveLength(1);
    });
    it('someone who only looks takes nothing back', async () => {
        const looks: CallContext = { ...CALLER_B, connectionId: 'looks', origin: 'relay', isOwner: false, readonly: true };
        await expect(letGo('work.takeBack', f.install('node'), looks)).rejects.toThrow();
    });
    it('a version made the default while its removal waits is not removed', async () => {
        f.seed('node'); f.seed('node', f.otherVersions.node);
        const gate = deferred(), hold = f.lanes.run({ lanes: ['lang node'], says: 'the Node install', run: () => gate.promise });
        const choosing = f.act({ kind: 'toolchain.setDefault', lang: 'node', version: f.otherVersions.node }), removing = f.act({ kind: 'toolchain.removeNode', version: f.otherVersions.node }, CALLER_B);
        await steps(); gate.resolve(); await hold; await choosing;
        expect((await removing).toolchain?.refusals?.map((r) => r.reason).join()).toMatch(/is the default; make another version the default/);
        expect(f.calls).toEqual([]);
    });
});

describe('the same install asked for twice', () => {
    it('by two windows: one install, and both have its answer', async () => {
        const release = f.hold('node'), one = f.act(f.install('node'), CALLER_A), two = f.act(f.install('node'), CALLER_B); await steps(); release();
        const answers = await Promise.all([one, two]);
        expect([f.calls, answers.map((a) => a.toolchain?.result)]).toEqual([[`install node ${f.versions.node}`], [1, 2].map(() => `Node ${f.versions.node} is installed in Genie's toolchain.`)]);
        expect(f.downloads).toHaveLength(1);
    });
    it('by a window and by an agent with its playwright tool: one install, two answers', async () => {
        const gate = deferred(), installs: string[] = [];
        const native = { list: async () => ({ versions: [] }) as never, install: async (version: string | null, browsers: readonly string[]) => { installs.push(`${version} ${browsers.join()}`); await gate.promise; return { kind: 'installed' as const, version: version!, browsers: ['chromium'] }; } };
        const service = laneToolchain({ ...f.toolchain, playwright: native }, f.lanes, 'linux');
        Object.assign(f.toolchain, { playwright: service.playwright });
        const installer = new PlaywrightInstaller({ install: (version, browsers) => service.playwright!.install(version, browsers, true), ready: () => [], enabled: () => true, onInstalled: () => {}, now: () => 0 });
        const port = playwrightToolPort({ toolchainDir: '/fixture/toolchain', fs: f.fs, installer, workspacePath: () => null });
        const tool = playwrightTools({ port, resolveCaller: (session: string) => (session === 'its session' ? { workspaceId: 'work' } : null), approve: async () => 'allowed' } as never)[0]!, version = '1.65.1';
        const window = f.act({ kind: 'toolchain.installPlaywright', version, consent: true });
        const agent = tool.handler({ action: 'install', version } as never, { headers: { 'genie-session': 'its session' } } as never);
        await steps(); gate.resolve();
        const [seen, told] = await Promise.all([window, agent]);
        expect(installs).toHaveLength(1);
        expect(seen.toolchain?.result ?? (await f.snapshot()).toolchain?.result).toContain(version);
        expect(JSON.stringify(told)).toContain(version);
    });
});

describe('what one window asks one after the other', () => {
    it('two settings both stay, and the view shows both, also when the first takes longer', async () => {
        const entered = deferred(), finish = deferred(), set = f.settings.set.bind(f.settings);
        vi.spyOn(f.settings, 'set').mockImplementationOnce(async (key, value) => { entered.resolve(); await finish.promise; return set(key, value); });
        const first = f.act({ kind: 'settings.set', key: 'publisher_checks_off', value: true }); await entered.promise;
        await f.act({ kind: 'settings.set', key: 'mcp_sync_cursor', value: false }); finish.resolve();
        const values = (await first).settings.values;
        expect([values?.publisher_checks_off, values?.mcp_sync_cursor]).toEqual([true, false]);
    });
    it('two sites are added in the order they were asked', async () => {
        const order: string[] = [], original = f.hosting.envelopeSites.create.bind(f.hosting.envelopeSites), gate = deferred();
        vi.spyOn(f.hosting.envelopeSites, 'create').mockImplementation(async (...args) => { const name = JSON.stringify(args).includes('second') ? 'second' : 'first'; order.push(`${name} begins`); if (name === 'first') await gate.promise; try { return await original(...args); } finally { order.push(`${name} ends`); } });
        const create = (name: string, hostPort: number): FeatureAction => ({ kind: 'hosting.createSite', workspaceId: 'work', repoPath: f.workspace, form: { ...siteForm, name, hostPort } });
        const one = f.act(create('first', 43201)), two = f.act(create('second', 43202)); await steps();
        expect(order).toEqual(['first begins']); gate.resolve(); await Promise.all([one, two]);
        expect(order).toEqual(['first begins', 'first ends', 'second begins', 'second ends']);
    });
});

describe('what has gone on for too long', () => {
    it('is said to have not answered, and its Stop ends it; what waited goes on', async () => {
        const begun = vi.fn(); f.seed('node', f.otherVersions.node);
        // An install that never answers, and ends with its signal.
        Object.assign(f.toolchain, { node: laneToolchain({ ...f.toolchain, node: { ...f.managers.node, install: () => new Promise((_yes, no) => { begun(); f.lanes.signal()!.addEventListener('abort', () => { no(new Error('it was stopped')); }); }) } }, f.lanes, 'linux').node });
        const installing = f.act(f.install('node')).then(() => 'done', (error: Error) => error.message); await vi.waitFor(() => { expect(begun).toHaveBeenCalled(); });
        const removing = f.act({ kind: 'toolchain.removeNode', version: f.otherVersions.node }, CALLER_B); await shown();
        expect(await at(f.install('node'))).toMatchObject({ stops: true });
        await letGo('work.end', f.install('node'));
        expect(await installing).toBe('done');
        expect((await refusals()).map((r) => r.reason)).toContain(`Node ${f.versions.node} was stopped. Nothing was installed`);
        expect((await removing).toolchain?.node?.managed).toEqual([]);
    });
});
