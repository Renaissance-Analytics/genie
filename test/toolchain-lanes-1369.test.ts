import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { PatchOutcome } from '../src/core/patch-line.js';
import type { FeaturePorts } from '../src/main/feature-ipc.js';
import { eachLanguage, laneToolchain, langLane, PACKAGES } from '../src/main/toolchain-lanes.js';
import { WorkLanes, type LaneSays } from '../src/main/work-lanes.js';

/** WHICH OF THE TOOLCHAIN'S WORK WAITS FOR WHICH (Tynn #1369), at the one place every door to it meets. */
type Toolchain = NonNullable<FeaturePorts['toolchain']>;
const steps = async () => { for (let i = 0; i < 20; i += 1) await new Promise<void>((done) => { setImmediate(done); }); };

/** Each thing it does waits until it is let; `log` is the order they began. */
function held(platform: 'linux' | 'win32' = 'win32') {
    const log: string[] = [], gates = new Map<string, (value?: unknown) => void>(), says: LaneSays[] = [], lanes = new WorkLanes((one) => { says.push(one); });
    const work = (name: string, answer: unknown = { kind: 'installed', version: name }) => { log.push(name); return new Promise((yes) => { gates.set(name, () => { yes(answer); }); }); };
    const versions = (lang: string) => ({ list: async () => ({ managed: [] }), install: (v: string) => work(`${lang} ${v}`), remove: (v: string) => work(`remove ${lang} ${v}`) });
    const native = {
        probe: async () => [], now: () => 0, update: (tool: string, version?: string) => work(`update ${tool}${version ? ` ${version}` : ''}`), install: (tool: string) => work(`install ${tool}`), repairCli: (p: string) => work(`repair ${p}`), repair: () => work('repair'),
        startDocker: () => work('start docker'), php: { ...versions('php'), installVcRuntime: () => work('vc') }, node: versions('node'), rust: versions('rust'), playwright: { list: async () => ({}), install: (v: string | null) => work(`playwright ${v}`) },
        defaults: { list: () => ({ node: null, php: null }), set: (lang: string, v: string) => { log.push(`default ${lang} ${v}`); return { kind: 'set', version: v }; } },
        machinePath: { status: async () => ({}), apply: () => work('path on'), remove: () => work('path off') },
        composer: { view: async () => ({}), removeAlias: (_file: string, text: string, yes: boolean) => work(`alias ${text}${yes ? '' : ' unasked'}`), pass: () => work('pass') },
    } as unknown as Toolchain;
    return { log, says, lanes, native, tc: laneToolchain(native, lanes, platform), let: async (name: string) => { await vi.waitFor(() => { expect(gates.has(name)).toBe(true); }); gates.get(name)!(); await steps(); } };
}

describe('side by side, or one after the other', () => {
    it.each<[string, (tc: Toolchain) => unknown, (tc: Toolchain) => unknown, boolean]>([
        ['two languages', (tc) => tc.php!.install('8.4', true), (tc) => tc.node!.install('24', true), true],
        ['two versions of one language', (tc) => tc.php!.install('8.4', true), (tc) => tc.php!.install('8.5', true), false],
        ['a language and its update', (tc) => tc.node!.install('24', true), (tc) => tc.update('node', '26'), false],
        ['a language and its removal', (tc) => tc.node!.install('24', true), (tc) => tc.node!.remove('22'), false],
        ['a language and another one\'s update', (tc) => tc.php!.install('8.4', true), (tc) => tc.update('node', '26'), true],
        ['two tools of the system\'s package manager', (tc) => tc.install!('git', true), (tc) => tc.update('docker'), false],
        ['a tool of the package manager and a language', (tc) => tc.install!('git', true), (tc) => tc.php!.install('8.4', true), true],
        ['the Visual C++ runtime and a tool of the package manager', (tc) => tc.php!.installVcRuntime!('8.4'), (tc) => tc.install!('git', true), false],
        ['two agent CLIs', (tc) => tc.update('claude-code'), (tc) => tc.update('codex'), true],
        ['one agent CLI, updated and repaired', (tc) => tc.update('claude-code'), (tc) => tc.repairCli!('claude', () => {}), false],
        ['rustup and Genie\'s own Rust', (tc) => tc.update('cargo'), (tc) => tc.rust!.install('1.90', true), false],
        ['Docker installed and started', (tc) => tc.install!('docker', true), (tc) => tc.startDocker!(), false],
        ['Genie’s own Composer and a tool of the package manager', (tc) => tc.install!('composer', true), (tc) => tc.install!('git', true), true],
        ['Composer asked for, and Genie’s own look for a newer one', (tc) => tc.composer!.pass!(), (tc) => tc.update('composer'), false],
        ['an old Composer line taken out, and the PATH', (tc) => tc.composer!.removeAlias('/h/.bashrc', 'a', true), (tc) => tc.machinePath!.apply(true), false],
        ['Playwright and the package manager', (tc) => tc.playwright!.install('1.65.1', [], true), (tc) => tc.install!('git', true), true],
    ])('%s', async (_what, first, second, together) => {
        const t = held(); void first(t.tc); void second(t.tc); await steps();
        expect(t.log).toHaveLength(together ? 2 : 1);
        await t.let(t.log[0]!); expect(t.log).toHaveLength(2);
    });
    it('without the person\'s yes nothing is waited for', async () => {
        const t = held(); void t.tc.node!.install('24', true); void t.tc.node!.install('26', false); void t.tc.install!('git', false); void t.tc.machinePath!.apply(true); void t.tc.composer!.removeAlias('/h/.bashrc', 'a', false); await steps();
        expect(t.log).toEqual(['node 24', 'node 26', 'install git', 'path on', 'alias a unasked']);
    });
    it('a look at what is there waits for nothing', async () => {
        const t = held(); void t.tc.node!.install('24', true); void t.tc.install!('git', true);
        await Promise.all([t.tc.probe(), t.tc.node!.list(), t.tc.php!.list([])]);
        expect(t.tc.defaults!.list()).toMatchObject({ node: null });
        expect([t.tc.defaults!.free!('node'), t.tc.defaults!.free!('php')]).toEqual([false, true]);
    });
    it('the same install, whoever asks for it, is one install with one answer each', async () => {
        const t = held(), asked = [t.tc.node!.install('24', true), t.tc.node!.install('24', true)], browsers = [t.tc.playwright!.install(null, [], true), t.tc.playwright!.install('1.65.1', ['chromium'], true)]; await steps();
        expect(t.log).toEqual(['node 24', 'playwright null']);
        await t.let('node 24'); await t.let('playwright null');
        expect((await Promise.all([...asked, ...browsers])).map((a) => (a as { version: string }).version)).toEqual(['node 24', 'node 24', 'playwright null', 'playwright null']);
    });
    it('the sites that hold a PHP are read when its removal\'s turn comes', async () => {
        const t = held(), pins = vi.fn(() => []); void t.tc.php!.install('8.4', true); void t.tc.php!.remove('8.3', pins); await steps();
        expect(pins).not.toHaveBeenCalled(); await t.let('php 8.4'); expect(pins).toHaveBeenCalledTimes(1);
    });
});

describe('work inside of work', () => {
    it('an install that itself updates, repairs, sets the default and needs the package manager ends', async () => {
        const lanes = new WorkLanes(), log: string[] = [], tc: Toolchain = laneToolchain({
            probe: async () => [], now: () => 0,
            update: async () => { log.push('update'); await tc.defaults!.set('node', '24'); return { kind: 'unchanged', reason: '' }; },
            repair: async () => { log.push('repair'); await lanes.run({ lanes: [langLane('node')], says: 'x', run: async () => { log.push('node repaired'); } }); return { findings: [], checkedAt: 0 }; },
            node: { list: async () => ({}) as never, remove: (() => ({})) as never, install: async () => { await tc.update('node', '24'); await tc.repair!(); await lanes.run({ lanes: [PACKAGES], says: 'x', run: async () => { log.push('packages'); } }); return { kind: 'installed', version: '24' } as never; } },
            defaults: { list: () => ({}) as never, set: () => { log.push('default'); return { kind: 'set', version: '24' } as never; } },
        } as unknown as Toolchain, lanes, 'win32');
        expect(await Promise.race([tc.node!.install('24', true), new Promise((done) => { setTimeout(() => { done('it waits for itself'); }, 1_000); })])).toMatchObject({ kind: 'installed' });
        expect(log).toEqual(['update', 'default', 'repair', 'node repaired', 'packages']);
    });
    it('a pass over every language holds one at a time, and none that nobody changes', async () => {
        const t = held(), seen: string[] = []; void t.tc.node!.install('24', true); await steps();
        const all = eachLanguage<PatchOutcome>(t.lanes, async (lang) => { seen.push(lang); return []; }); await steps();
        // It has come to the one an install holds: the others are free meanwhile.
        void t.tc.php!.install('8.4', true); await steps();
        expect(t.log).toEqual(['node 24', 'php 8.4']);
        await t.let('node 24'); await t.let('php 8.4'); await all;
        expect([...seen].sort()).toEqual(['dotnet', 'go', 'java', 'node', 'php', 'python', 'ruby', 'rust']);
    });
});

describe('wired in genie-host', () => {
    const host = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
    it('both toolchains it builds are in the same lanes, and each lane is said to the windows', () => {
        expect([host.match(/= nativeFeatureToolchain\(\{/g)?.length, host.match(/= nativeFeatureToolchain\(\{ home, lanes: toolLanes,/g)?.length]).toEqual([2, 2]);
        expect(host).toContain('new WorkLanes((says) => { hostFeatures?.laneSays(says); }, (line) => { lifecycleLog(line); })');
    });
    it('what an agent asks of the Playwright tool goes through that toolchain, never past it', () => {
        expect(host).toContain('(await toolchainBuilt).playwright!.install(version, browsers, true)');
        expect(host).toContain('toolchainReady(nativeToolchain);');
        expect(host).not.toMatch(/installPlaywrightBrowsers/);
    });
    it('Tailscale and the keyring wait for the package manager of the system too', () => {
        expect(host.match(/toolLanes\.run\(\{ lanes: \[PACKAGES\]/g)).toHaveLength(2);
    });
});
