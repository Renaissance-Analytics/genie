import { join, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pressOfFeature } from '../src/core/feature-press.js';
import { installPlaywrightBrowsers, type PlaywrightBrowsersPorts } from '../src/main/playwright-browsers.js';
import { ended } from '../src/main/spawn-exec.js';
import { laneToolchain } from '../src/main/toolchain-lanes.js';
import { LAST_LANE, WorkLanes } from '../src/main/work-lanes.js';
import type { FeatureAction } from '../src/renderer/features.js';
import { deferred } from './helpers/features-host-workspace-caller.js';
import { lanedToolchainFixture, type LanedToolchain } from './helpers/laned-toolchain.js';

/**
 * AN INSTALL ENDED IN THE MIDDLE (Tynn #1369): what is half made does not count, the default is as before, no file is left, and the same
 * version installs again right after. The managers, the features and the lanes are real; the disk, the network and the programs are inert.
 */
let f: LanedToolchain;
beforeEach(async () => { f = await lanedToolchainFixture(); await f.act({ kind: 'toolchain.check', force: true }); });
afterEach(async () => { vi.restoreAllMocks(); await f.close(); });
/** A program that goes on until it is ended. */
const untilEnded = () => new Promise<never>((_yes, no) => { f.lanes.signal()!.addEventListener('abort', () => { no(ended()); }, { once: true }); });
const stop = (action: FeatureAction) => f.act({ kind: 'work.end', ...pressOfFeature(action) });
/** The files there are, each written with `/`. */
const left = (pattern: RegExp) => [...f.files].map((file) => file.split(sep).join('/')).filter((file) => pattern.test(file));

describe('a language', () => {
    it('ended while it is unpacked: nothing of it is there, and it installs again', async () => {
        f.seed('node', f.otherVersions.node); await f.act({ kind: 'toolchain.setDefault', lang: 'node', version: f.otherVersions.node });
        const before = f.defaultTarget('node'), half = deferred(), install = f.install('node');
        f.unpacking.node = async (top) => { f.files.add(join(top, 'half')); half.resolve(); await untilEnded(); };
        const installing = f.act(install); await half.promise;
        // CONTROL: the half and its archive are there while it runs.
        expect([left(/[/][.]staging-.*half$/).length, left(/[.]tar[.]gz$/).length]).toEqual([1, 1]);
        await stop(install);
        const seen = (await installing).toolchain;
        expect(seen?.node?.managed.map((v) => v.version)).toEqual([f.otherVersions.node]);
        expect(seen?.refusals?.map((r) => r.reason)).toEqual([`Node ${f.versions.node} was stopped. Nothing was installed`]);
        expect([left(/[/][.]staging|[.]tar[.]gz$|half$/), f.defaultTarget('node')]).toEqual([[], before]);
        f.unpacking.node = null;
        const again = (await f.act(install)).toolchain;
        expect([again?.node?.managed.map((v) => v.version).sort(), again?.refusals ?? []]).toEqual([[f.otherVersions.node, f.versions.node].sort(), []]);
    });
    it('and so another one, with its own words', async () => {
        const begun = deferred(), install = f.install('go');
        f.unpacking.go = async () => { begun.resolve(); await untilEnded(); };
        const installing = f.act(install); await begun.promise; await stop(install);
        expect((await installing).toolchain?.refusals?.map((r) => r.reason)).toEqual([`Go ${f.versions.go} was stopped. Nothing was installed`]);
        expect(left(/[/]go-versions[/]./)).toEqual([]);
    });
});

describe('the Playwright browsers', () => {
    const V = '1.65.1', TC = join('/fixture', 'toolchain'), PW = join(TC, 'playwright'), CLI = join(PW, 'cli', V, 'node_modules', 'playwright', 'cli.js');
    /** `at`: the command that goes on until it is ended, after it has written half of what it makes. */
    function rig() {
        const state = { at: null as 'npm' | 'download' | null }, begun = { npm: deferred(), download: deferred() }, commands: string[] = [], temps: string[] = [];
        const ports: PlaywrightBrowsersPorts = { platform: 'linux', toolchainDir: TC, fs: { ...f.fs, size: () => 0 }, run: async (binary, args, options) => {
            const what = binary === 'npm' ? 'npm' : args.includes('--dry-run') ? 'where' : 'download'; commands.push(what);
            if (what === 'where') return { stdout: '  Install location:    /x/chromium-1194\n', exitCode: 0 };
            const temp = options?.env?.TMPDIR ?? '/tmp', zip = join(temp, 'playwright-download-x', 'chromium.zip'), lock = join(PW, 'browsers', '__dirlock');
            if (what === 'npm') f.files.add(CLI);
            else { temps.push(temp); for (const file of [zip, lock, join(PW, 'browsers', 'chromium-1194', 'chrome')]) f.files.add(file); }
            if (state.at === what) { begun[what].resolve(); await untilEnded(); }
            f.files.delete(lock); f.files.delete(zip);
            return { stdout: '', exitCode: 0 };
        } };
        const service = laneToolchain({ ...f.toolchain, playwright: { list: async () => ({}) as never, install: (version, browsers, consent) => installPlaywrightBrowsers(version, browsers, consent, ports) } }, f.lanes, 'linux');
        Object.assign(f.toolchain, { playwright: service.playwright });
        return { state, begun, commands, temps };
    }
    const INSTALL: FeatureAction = { kind: 'toolchain.installPlaywright', version: V, browsers: ['chromium'], consent: true };
    it.each(['npm', 'download'] as const)('ended in the %s: nothing half made is left or counted, and it installs again', async (at) => {
        const t = rig(); f.files.add(join(PW, 'browsers', 'firefox-1490', 'firefox')); t.state.at = at;
        const installing = f.act(INSTALL); await t.begun[at].promise; await stop(INSTALL);
        expect((await installing).toolchain?.refusals?.map((r) => r.reason)).toEqual([`Playwright ${V} was stopped. Nothing was installed`]);
        // The browser of another version stays; npm's part is whole once the download has begun.
        expect([left(/[/]browsers[/]./), left(/cli[.]js$/).length, left(/playwright-download/), left(/sets[.]json$/)])
            .toEqual([['/fixture/toolchain/playwright/browsers/firefox-1490/firefox'], at === 'npm' ? 0 : 1, [], []]);
        t.state.at = null; t.commands.length = 0;
        expect((await f.act(INSTALL)).toolchain?.result).toContain('are installed');
        // npm's half was not taken for the whole.
        expect(t.commands).toEqual(at === 'npm' ? ['npm', 'download', 'where'] : ['download', 'where']);
        expect([left(/playwright-download/), JSON.parse(f.fs.readText!(join(PW, 'sets.json'))!).sets]).toEqual([[], { [V]: ['chromium'] }]);
    });
    it('its download is kept in a folder of Genie\'s own, never in the machine\'s', async () => {
        const t = rig(); await f.act(INSTALL);
        expect(t.temps.map((temp) => temp.startsWith(PW))).toEqual([true]);
    });
});

describe('what a Stop does not cut', () => {
    it('an installer of the system inside an install goes on to its end; the next command does not begin', async () => {
        const lanes = new WorkLanes(), seen: (AbortSignal | undefined)[] = [];
        await lanes.run({ lanes: ['lang php'], says: 'the PHP install', endable: true, run: async () => {
            seen.push(lanes.signal()); await lanes.run({ lanes: [LAST_LANE], says: 'the runtime', run: () => { seen.push(lanes.signal()); } }); seen.push(lanes.signal());
        } });
        expect(seen.map((signal) => signal !== undefined)).toEqual([true, false, true]);
    });
});
