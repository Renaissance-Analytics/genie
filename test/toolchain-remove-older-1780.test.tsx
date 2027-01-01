// @vitest-environment happy-dom
import { existsSync, mkdtempSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OlderVersion, PatchesView } from '../src/core/patch-line.js';
import { applyToolchainCoreFeatureAction, rescanToolchain, toolchainSection } from '../src/main/feature-toolchain.js';
import type { FeaturePorts, FeatureState } from '../src/main/feature-ipc.js';
import { nativeFeatureToolchain } from '../src/main/feature-native-toolchain.js';
import { PatchReplacer, isInside, namedUnder, usersUnder, type PatchMarks, type PatchReplacePorts, type PatchSite } from '../src/main/patch-replace.js';
import type { SetToUse } from '../src/main/set-to-use.js';
import { ProviderHealthBook } from '../src/main/provider-health.js';
import { toolchainTrash } from '../src/main/tree-trash.js';
import { ToolchainSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES, type FeatureAction, type FeatureData } from '../src/renderer/features.js';
import { LAYOUTS, putVersion } from './helpers/toolchain-layouts.js';

/**
 * THE PERSON REMOVES THE OLDER VERSIONS NOTHING USES WITH ONE BUTTON (Tynn #1780; the owner, 2026-12-23: "Updating should remove the
 * previous versions"). An older one is an installed patch with a newer one of its line beside it. What uses one keeps it, and is named.
 */
const site = (id: string, pin: string | null): PatchSite => ({ id, host: `${id}.gen`, pin, running: false });
type Over = Omit<Partial<PatchReplacePorts>, 'marks' | 'failures'>;
function world(over: Over & { have: string[]; marks?: PatchMarks; failures?: Record<string, string> }) {
    const w = { have: [...over.have], did: [] as string[], marks: over.marks ?? { own: [], replaced: [] } as PatchMarks };
    const { have: _have, marks: _marks, failures, ...ports } = over;
    const replacer = new PatchReplacer({
        managed: () => w.have.map((version) => ({ version, dir: `/t/${version}` })),
        remove: (_lang, version) => { w.did.push(version); w.have = w.have.filter((v) => v !== version); return { kind: 'removed', version }; },
        defaultVersion: () => null, setDefault: () => ({ kind: 'set' }), sites: () => [], moveSite: async () => ({ ok: true }), inUse: async () => [], added: () => [],
        failures: { read: () => failures ?? {}, write: () => {} }, marks: { read: () => w.marks, write: (all) => { w.marks = all; } },
        ...ports,
    });
    return { w, replacer };
}
const set = (over: Partial<SetToUse>) => async (): Promise<SetToUse> => ({ sites: [], commands: [], unread: [], ...over });
const uses = async (replacer: PatchReplacer, lang: 'php' | 'node' | 'python') => Object.fromEntries((await replacer.look(lang)).older.map((o) => [o.version, o.uses]));

describe('which ones are offered', () => {
    it('the older patches of each line, newest first, with folder and size; the newest of a line never', async () => {
        const { replacer } = world({ have: ['8.5.13', '8.4.27', '8.4.29', '8.4.28', '8.3.9'], size: async (dir) => (dir.endsWith('27') ? null : 1000) });
        expect((await replacer.look('php')).older).toMatchObject([{ version: '8.4.28', dir: '/t/8.4.28', bytes: 1000, uses: null }, { version: '8.4.27', dir: '/t/8.4.27', bytes: null, uses: null }]);
    });

    it.each<[string, Over, 'php' | 'node' | 'python', string]>([
        ['a site held to exactly it', { sites: () => [site('shop', '=8.4.28'), site('blog', '8.4')] }, 'php', 'shop.gen is set to exactly this version'],
        ['the sites are not known yet', { sites: () => null }, 'php', 'Genie does not know yet which sites use it'],
        ['the default', { defaultVersion: () => '8.4.28' }, 'node', 'it is the default'],
        ['the one found first, with no default', { runs: () => '8.4.28' }, 'node', 'it is the one in use now'],
        ['a site of a sleeping workspace held to exactly it', { set: set({ sites: [{ host: 'shop.gen', pin: '=8.4.28', workspace: 'harbour' }, { host: 'blog.gen', pin: '8.4', workspace: 'harbour' }] }) }, 'php', 'shop.gen in harbour is set to exactly this version'],
        ['a site known both ways, named once', { sites: () => [site('shop', '=8.4.28')], set: set({ sites: [{ host: 'shop.gen', pin: '=8.4.28', workspace: 'harbour' }] }) }, 'php', 'shop.gen is set to exactly this version'],
        ['a process, a flow or a server that names it, running or not', { set: set({ commands: [{ name: 'nightly in shop', command: '/t/8.4.28/bin/node r.js' }, { name: 'queue in shop', command: 'node w.js' }] }) }, 'node', 'nightly in shop is set to use it'],
        ['something that could not be read', { set: set({ unread: ['project.json in shop', 'the flows'] }) }, 'node', 'Genie could not read project.json in shop and the flows, so it does not know what is set to use it'],
        ['the look itself failed', { set: async () => { throw new Error('gone'); } }, 'node', 'gone'],
        ['a program of an agent or a terminal', { inUse: async (dir) => (dir === '/t/8.4.28' ? ['node'] : []) }, 'node', 'node still runs from it'],
        ['nobody could look', { inUse: async () => null }, 'node', 'Genie could not see whether something still runs from it'],
        ['packages of the person', { added: () => ['eslint'] }, 'node', 'eslint is installed in it, and not in 8.4.29 beside it'],
        ['an environment in a workspace', { environments: async () => ({ made: ['.venv in shop'], unread: [] }) }, 'python', '.venv in shop is an environment made from it'],
        ['a folder that could not be looked through', { environments: async () => ({ made: [], unread: ['storage/db in shop'] }) }, 'python', 'Genie could not look through storage/db in shop for environments made from it'],
        ['a folder that is not Genie’s', { ours: () => false }, 'node', 'it leads to a folder that is not Genie’s, so Genie leaves it to you'],
    ])('%s: it is named as what uses it, and the version does not go', async (_what, over, lang, why) => {
        const { w, replacer } = world({ have: ['8.4.29', '8.4.28'], ...over });
        expect(await uses(replacer, lang)).toEqual({ '8.4.28': why });
        expect(await replacer.removeOlder(lang, ['8.4.28'])).toEqual({ removed: [], kept: [{ version: '8.4.28', why }] });
        expect(w.did).toEqual([]);
    });

    it('all that uses it is named, not only the first', async () => {
        const { replacer } = world({ have: ['8.4.29', '8.4.28'], sites: () => [site('shop', '=8.4.28')], inUse: async () => ['php-cgi'] });
        expect(await uses(replacer, 'php')).toEqual({ '8.4.28': 'shop.gen is set to exactly this version; php-cgi still runs from it' });
    });
});

describe('the removal', () => {
    it('takes those the person was shown, and no other', async () => {
        const { w, replacer } = world({ have: ['8.4.29', '8.4.28', '8.4.27', '8.4.26'], marks: { own: ['php:8.4.28'], replaced: [] } });
        expect(await replacer.removeOlder('php', ['8.4.28', '8.4.26', '8.4.26'])).toEqual({ removed: ['8.4.28', '8.4.26'], kept: [] });
        expect(w.have).toEqual(['8.4.29', '8.4.27']);
        expect(w.marks).toEqual({ own: [], replaced: [] });
    });

    it('looks again right before each: one that came into use since stays, and the other goes', async () => {
        let busy = false;
        const { w, replacer } = world({ have: ['8.4.29', '8.4.28', '8.4.27'], inUse: async (dir) => (busy && dir.endsWith('28') ? ['node'] : []) });
        expect(await uses(replacer, 'node')).toEqual({ '8.4.28': null, '8.4.27': null });
        busy = true;
        expect(await replacer.removeOlder('node', ['8.4.28', '8.4.27'])).toEqual({ removed: ['8.4.27'], kept: [{ version: '8.4.28', why: 'node still runs from it' }] });
        expect(w.did).toEqual(['8.4.27']);
    });

    it('the newest of a line, one alone in its line and one that is not here are refused', async () => {
        const { w, replacer } = world({ have: ['8.4.29', '8.4.28', '8.3.9'] });
        const why = 'it is not an older version of its line any more';
        expect(await replacer.removeOlder('php', ['8.4.29', '8.3.9', '8.4.1'])).toEqual({ removed: [], kept: ['8.4.29', '8.3.9', '8.4.1'].map((version) => ({ version, why })) });
        expect(w.did).toEqual([]);
    });

    it('a removal the system refuses, or that fails, is said; the next one is still taken', async () => {
        const { replacer } = world({ have: ['8.4.29', '8.4.28', '8.4.27', '8.4.26'], remove: (_l, version) => { if (version === '8.4.27') throw new Error('disk gone'); return version === '8.4.28' ? { kind: 'refused', reason: 'something still uses its files' } : { kind: 'removed', version }; } });
        expect(await replacer.removeOlder('php', ['8.4.28', '8.4.27', '8.4.26'])).toEqual({ removed: ['8.4.26'], kept: [{ version: '8.4.28', why: 'something still uses its files' }, { version: '8.4.27', why: 'disk gone' }] });
    });
});

describe('a language whose programs do not all show what they run from', () => {
    it('offers none and removes none: only PHP, Node and Python do', async () => {
        for (const lang of ['dotnet', 'go', 'rust', 'ruby', 'java'] as const) {
            const { w, replacer } = world({ have: ['8.4.29', '8.4.28'] });
            expect((await replacer.look(lang)).older).toEqual([]);
            expect(await replacer.removeOlder(lang, ['8.4.28'])).toEqual({ removed: [], kept: [{ version: '8.4.28', why: 'Genie removes older versions together only for PHP, Node and Python' }] });
            expect(w.did).toEqual([]);
        }
    });
});

describe('a new patch that did not serve', () => {
    const failures = { 'php:8.4.29': 'shop.gen did not work on it.', 'node:24.23.0': 'x' };
    it('is said with its reason and what stays in use, until a newer one is here', async () => {
        const failed = async (have: string[]) => (await world({ have, failures }).replacer.look('php')).failed;
        expect(await failed(['8.4.28', '8.5.13'])).toEqual([{ version: '8.4.29', reason: 'shop.gen did not work on it.', stays: '8.4.28' }]);
        expect(await failed(['8.4.30', '8.4.28'])).toEqual([]);
        expect(await failed(['8.5.13'])).toEqual([]);
    });
});

describe('the folder and the commands', () => {
    it('a command that names the folder, in any spelling of Windows, and not one of a version whose name starts the same', () => {
        const all = [{ name: 'queue', command: '"C:/Genie/node/24.22.1/node.exe" work.js' }, { name: 'web', command: 'c:\\genie\\NODE\\24.22.1\\npm.cmd run dev' }, { name: 'other', command: 'C:/Genie/node/24.22.10/node.exe' }, { name: 'plain', command: 'node x.js' }];
        expect(namedUnder('C:\\Genie\\node\\24.22.1', all, 'win32')).toEqual(['queue', 'web']);
        expect(namedUnder('/g/node/24.22.1', [{ name: 'queue', command: 'cd /x && /g/node/24.22.1/bin/node w.js' }], 'linux')).toEqual(['queue']);
    });

    const DIR = '/home/sam/.genie/genie2-toolchain/node-versions/26.14.0', WINDOWS = 'C:\\Users\\sam\\.genie\\genie2-toolchain\\node-versions\\26.14.0';
    it.each<[string, string, NodeJS.Platform]>([
        ['~', '~/.genie/genie2-toolchain/node-versions/26.14.0/bin/node report.js', 'linux'],
        ['$HOME', '"$HOME/.genie/genie2-toolchain/node-versions/26.14.0/bin/node" report.js', 'linux'],
        ['${HOME}', '${HOME}/.genie/genie2-toolchain/node-versions/26.14.0/bin/node report.js', 'linux'],
        ['%USERPROFILE%', '%USERPROFILE%\\.genie\\genie2-toolchain\\Node-Versions\\26.14.0\\node.exe report.js', 'win32'],
        ['the first word of a PATH of Windows', '{"PATH":"C:/Users/sam/.genie/genie2-toolchain/node-versions/26.14.0;C:/Windows"}', 'win32'],
        ['a word of a PATH', 'PATH=/usr/bin:/home/sam/.genie/genie2-toolchain/node-versions/26.14.0:$PATH node x.js', 'linux'],
        ['the folder a command goes to', 'cd /home/sam/.genie/genie2-toolchain/node-versions/26.14.0&& bin/node x.js', 'linux'],
        ['the last thing said', 'node x.js --with /home/sam/.genie/genie2-toolchain/node-versions/26.14.0', 'linux'],
        ['the end of a sentence', 'Use ~/.genie/genie2-toolchain/node-versions/26.14.0.', 'linux'],
    ])('one that means the folder without writing all of it: %s', (_how, command, platform) => {
        expect(namedUnder(platform === 'win32' ? WINDOWS : DIR, [{ name: 'nightly', command }], platform)).toEqual(['nightly']);
    });

    it.each(['26.14.01/bin/node', '26.14.0.1/bin/node', '26.14.0+8/bin/java', '26.14.0-rc1/bin/node', '26.14/bin/node'])('a longer or shorter version is another one: %s', (version) => {
        expect(namedUnder(DIR, [{ name: 'nightly', command: `~/.genie/genie2-toolchain/node-versions/${version} x` }], 'linux')).toEqual([]);
    });

    it('the same version of another language is another one', () => {
        expect(namedUnder(DIR, [{ name: 'nightly', command: '~/.genie/genie2-toolchain/go-versions/26.14.0/bin/go run .' }], 'linux')).toEqual([]);
    });
});

describe('whose program it is', () => {
    const run = (pid: number, parentPid: number | null, executable: string) => ({ pid, parentPid, executable });
    it('the process of Genie’s it belongs to, or its number', () => {
        const all = [run(10, 1, '/bin/sh'), run(11, 10, '/t/24/bin/node'), run(12, 1, '/t/24/bin/node'), run(13, 1, '/t/240/bin/node')];
        expect(usersUnder('/t/24', all, [{ name: 'queue', pid: 10 }], 'linux')).toEqual(['node of queue', 'node (process 12)']);
        expect(usersUnder('/t/25', all, [], 'linux')).toEqual([]);
        expect(usersUnder('/t/24', [], [], 'linux')).toBeNull();
    });
    it('more than three are counted', async () => {
        const { replacer } = world({ have: ['8.4.29', '8.4.28'], inUse: async () => ['a', 'b', 'c', 'd', 'e'] });
        expect(await uses(replacer, 'node')).toEqual({ '8.4.28': 'a, b, c and 2 more still run from it' });
    });
});

describe('on the disk', () => {
    let home: string;
    beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'genie-1780-')); });
    afterEach(async () => { await toolchainTrash.idle(); rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
    const native = (more: Partial<PatchReplacePorts> = {}) => nativeFeatureToolchain({ home, providerHealth: new ProviderHealthBook(async () => { throw new Error('nothing is probed here'); }), busy: () => {}, download: async () => { throw new Error('nothing is fetched here'); }, activity: async () => ({ sessions: [], processes: [], engines: [] }), patches: { sites: () => [], moveSite: async () => ({ ok: true as const }), inUse: async () => [], environments: async () => ({ made: [], unread: [] }), ...more } });
    const PATCHES: Readonly<Record<string, { readonly newer: string; readonly other: string }>> = { php: { newer: '8.4.29', other: '8.5.13' }, node: { newer: '24.23.0', other: '22.23.2' }, python: { newer: '3.14.10', other: '3.13.1' } };

    it.each(LAYOUTS.filter((l) => l.lang in PATCHES))('$name: the older one is offered with its size and goes; the newer and the other line stay', async (layout) => {
        const dir = join(home, 'genie2-toolchain'), { newer, other } = PATCHES[layout.lang]!;
        const old = putVersion(layout, dir, 3), fresh = putVersion({ ...layout, version: newer }, dir), beside = putVersion({ ...layout, version: other }, dir);
        const older = native().older!;
        expect((await older.look!(layout.lang)).older).toMatchObject([{ version: layout.version, dir: old, bytes: 4, uses: null }]);
        expect(await older.removeOlder!(layout.lang, [layout.version])).toEqual({ removed: [layout.version], kept: [] });
        expect([existsSync(old), existsSync(fresh), existsSync(beside)]).toEqual([false, true, true]);
    });

    it('a version folder that leads to one the person has elsewhere is theirs: not offered, not touched', async () => {
        const layout = LAYOUTS.find((l) => l.lang === 'node')!, dir = join(home, 'genie2-toolchain');
        const link = putVersion(layout, dir); putVersion({ ...layout, version: '24.23.0' }, dir);
        const theirs = join(home, 'my-node'); renameSync(link, theirs); symlinkSync(theirs, link, 'junction');
        expect([isInside(dir, link), isInside(dir, join(dir, 'x'))]).toEqual([false, true]);
        const older = native().older!;
        expect((await older.look!('node')).older.map((o) => o.uses)).toEqual(['it leads to a folder that is not Genie’s, so Genie leaves it to you']);
        expect((await older.removeOlder!('node', [layout.version])).removed).toEqual([]);
        expect(existsSync(join(theirs, layout.binary))).toBe(true);
    });
});

describe('what the host keeps and answers', () => {
    const view = (have: readonly string[]) => ({ managed: have.map((version) => ({ version, dir: `/t/${version}` })), system: null, available: [] });
    function host(over: Over = {}) {
        const { w, replacer } = world({ have: ['24.23.0', '24.22.1', '24.22.0'], ...over });
        const ports = { toolchain: { probe: async () => [], update: async () => ({ kind: 'refused', reason: 'n/a' }), now: () => 1, node: { list: async () => view(w.have), install: async () => ({ kind: 'refused', reason: 'n/a' }), remove: (version: string) => { w.did.push(`one ${version}`); w.have = w.have.filter((v) => v !== version); return { kind: 'removed', version }; } },
            older: { kept: () => ({}), runs: () => null, tidy: async () => [], replace: async () => [], chose: async () => {}, left: async () => {}, look: (lang: 'node') => replacer.look(lang), holds: (lang: 'node', version: string, anyway: boolean) => replacer.holds(lang, version, anyway), removeOlder: (lang: 'node', versions: readonly string[]) => replacer.removeOlder(lang, versions) } } } as unknown as FeaturePorts;
        return { w, ports };
    }
    const fresh = (): FeatureState => ({ toolStatuses: [], knowledgeQuery: '', toolchainCheckedAt: 1 });

    it('a scan brings them into the page’s data', async () => {
        const next = fresh(); await rescanToolchain(next, host().ports.toolchain!);
        expect(toolchainSection(next)!.patches!.node!.older.map((o) => o.version)).toEqual(['24.22.1', '24.22.0']);
    });

    it('the action says what went, and of each that stayed why, beside its version; the list is read again', async () => {
        const { ports } = host({ inUse: async (dir) => (dir.endsWith('24.22.1') ? ['node'] : []) });
        const next = fresh();
        await applyToolchainCoreFeatureAction({ sites: { list: () => [] } } as never, { kind: 'toolchain.removeOlder', lang: 'node', versions: ['24.22.1', '24.22.0'] }, fresh(), next, ports);
        expect(next.toolchainResult).toBe('Node 24.22.0 was removed.');
        expect(next.toolchainRefusals).toEqual([{ tool: 'node', version: '24.22.1', reason: 'node still runs from it' }]);
        expect(next.toolchainNode!.managed.map((m) => m.version)).toEqual(['24.23.0', '24.22.1']);
        expect(next.toolchainPatches!.node!.older.map((o) => [o.version, o.uses])).toEqual([['24.22.1', 'node still runs from it']]);
    });

    describe('the Remove of one version looks the same way right before', () => {
        const press = async (over: Over, version = '24.22.1', anyway?: true) => {
            const { w, ports } = host(over), next = fresh();
            await applyToolchainCoreFeatureAction({ sites: { list: () => [] } } as never, { kind: 'toolchain.removeNode', version, ...(anyway ? { anyway } : {}) }, fresh(), next, ports);
            return { did: w.did, refused: next.toolchainRefusals ?? [] };
        };
        const nightly = { set: set({ commands: [{ name: 'nightly in shop', command: '~/t/24.22.1/bin/node r.js' }] }) };
        it('what something is set to use, or runs from, does not go, whatever was pressed', async () => {
            const why = { did: [], refused: [{ tool: 'node', version: '24.22.1', reason: 'nightly in shop is set to use it' }] };
            expect(await press(nightly)).toEqual(why);
            expect(await press(nightly, '24.22.1', true)).toEqual(why);
            expect((await press({ inUse: async () => ['node'] }, '24.22.1', true)).did).toEqual([]);
        });
        it.each<[string, Over, string]>([
            ['the person’s own packages', { added: () => ['eslint'] }, 'eslint is installed in it, and not in 24.23.0 beside it'],
            ['something Genie could not read', { set: set({ unread: ['the folder of away'] }) }, 'Genie could not read the folder of away, so it does not know what is set to use it'],
            ['something Genie could not see', { inUse: async () => null }, 'Genie could not see whether something still runs from it'],
        ])('%s holds it until the person says yes to that', async (_what, over, reason) => {
            expect(await press(over)).toEqual({ did: [], refused: [{ tool: 'node', version: '24.22.1', reason }] });
            expect(await press(over, '24.22.1', true)).toEqual({ did: ['one 24.22.1'], refused: [] });
        });
        it('one nothing uses goes at once, and so does one that is no older patch', async () => {
            expect((await press({})).did).toEqual(['one 24.22.1']);
            expect((await press({ added: () => ['eslint'] }, '24.23.0')).did).toEqual(['one 24.23.0']);
        });
    });
});

describe('the language’s page', () => {
    let root: Root; let box: HTMLElement; let sent: FeatureAction[]; let held: Promise<void> | undefined;
    beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); sent = []; held = undefined; });
    afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); });
    const one = (version: string, more: Partial<OlderVersion> = {}): OlderVersion => ({ version, dir: `/home/genie/node/${version}`, bytes: 100 * 1024 * 1024, uses: null, note: 'you installed it yourself, so Genie removes it only when you ask', ...more });
    const show = (lang: 'php' | 'node' | 'python', have: readonly string[], patches: PatchesView) => act(async () => {
        const views = { managed: have.map((version) => ({ version, dir: `/t/${version}`, usedBy: [] })), system: null, available: [] };
        root.render(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain: { tools: [], checkedAt: Date.now(), [lang]: views, patches: { [lang]: patches } } as FeatureData['toolchain'] }} onAction={(a) => { sent.push(a); return held; }} onNavigate={() => {}} selected={lang} />);
    });
    const button = () => box.querySelector<HTMLButtonElement>('[data-remove-older]'), question = () => box.querySelector('[data-remove-older-question]');
    const press = (selector: string) => act(async () => { box.querySelector<HTMLButtonElement>(selector)!.click(); });

    it.each(['php', 'node', 'python'] as const)('%s: one button; it names each with its folder and size, and one yes removes those', async (lang) => {
        const name = { php: 'PHP', node: 'Node', python: 'Python' }[lang];
        await show(lang, ['9.3.3', '9.3.2', '9.3.1'], { older: [one('9.3.2'), one('9.3.1', { bytes: 50 * 1024 * 1024 })], failed: [] });
        expect(button()!.textContent).toBe('Remove 2 older versions');
        await press('[data-remove-older]');
        // Asked, not done.
        expect(sent).toEqual([]);
        expect([...question()!.querySelectorAll('[data-older-version]')].map((li) => li.textContent)).toEqual([`${name} 9.3.2100 MB/home/genie/node/9.3.2`, `${name} 9.3.150 MB/home/genie/node/9.3.1`]);
        expect(question()!.textContent).toContain('This frees 150 MB.');
        expect(question()!.textContent!.includes('Genie found no environment made from them in your workspaces. It looks five folders deep and follows no links: one that lies deeper, behind a link or somewhere else would stop working.')).toBe(lang === 'python');
        await press('[data-action="remove-older-confirm"]');
        expect(sent).toEqual([{ kind: 'toolchain.removeOlder', lang, versions: ['9.3.2', '9.3.1'] }]);
        await show(lang, ['9.3.3'], { older: [], failed: [] });
        expect([button(), question()]).toEqual([null, null]);
    });

    it('Cancel removes nothing and brings the button back', async () => {
        await show('node', ['9.3.3', '9.3.2'], { older: [one('9.3.2', { bytes: null })], failed: [] });
        expect(button()!.textContent).toBe('Remove 1 older version');
        await press('[data-remove-older]');
        expect(question()!.textContent).toContain('size not known');
        expect(question()!.textContent).not.toContain('This frees');
        await press('[data-action="remove-older-cancel"]');
        expect([sent.length, question(), button() === null]).toEqual([0, null, false]);
    });

    it('one in use is not offered, and its row says what uses it', async () => {
        await show('node', ['9.3.3', '9.3.2', '9.3.1'], { older: [one('9.3.2', { uses: 'node still runs from it' }), one('9.3.1')], failed: [] });
        expect(button()!.textContent).toBe('Remove 1 older version');
        expect(box.querySelector('[data-patch-kept="node:9.3.2"]')!.textContent).toBe('Still here: node still runs from it.');
        expect(box.querySelector('[data-patch-kept="node:9.3.1"]')!.textContent).toBe('Still here: you installed it yourself, so Genie removes it only when you ask.');
        await show('node', ['9.3.3', '9.3.2'], { older: [one('9.3.2', { uses: 'it is the default' })], failed: [] });
        expect(button()).toBeNull();
    });

    const removes = (version: string) => box.querySelector<HTMLButtonElement>(`button[aria-label="Remove Node ${version}"]`)!;
    it('the Remove of a row that something uses is not live, and says so beside it', async () => {
        await show('node', ['9.3.3', '9.3.2', '9.3.1'], { older: [one('9.3.2', { uses: 'nightly in shop is set to use it' }), one('9.3.1')], failed: [] });
        expect([removes('9.3.2').disabled, removes('9.3.1').disabled, removes('9.3.3').disabled]).toEqual([true, false, false]);
        const held = box.querySelector('[data-node-version="9.3.2"] [data-remove-held]')!;
        expect([held.textContent, held.getAttribute('title')]).toEqual(['In use', 'nightly in shop is set to use it']);
        expect(box.querySelector('[data-node-version="9.3.1"] [data-remove-held]')).toBeNull();
    });

    it('one Genie only does not know about asks first; yes says it was asked, no removes nothing', async () => {
        await show('node', ['9.3.3', '9.3.2'], { older: [one('9.3.2', { uses: 'eslint is installed in it, and not in 9.3.3 beside it', unsure: true })], failed: [] });
        const asks = () => box.querySelector('[data-remove-anyway="node:9.3.2"]');
        expect([removes('9.3.2').disabled, asks()]).toEqual([false, null]);
        await act(async () => { removes('9.3.2').click(); });
        expect(sent).toEqual([]);
        expect(asks()!.textContent).toContain('Remove Node 9.3.2 all the same?');
        await press('[data-action="remove-anyway-no"]');
        expect([sent.length, asks()]).toEqual([0, null]);
        await act(async () => { removes('9.3.2').click(); });
        let answered = () => {}; held = new Promise((done) => { answered = done; });
        await press('[data-action="remove-anyway-yes"]');
        // The question is gone; the row's own button says what goes on, until the host has answered.
        const removing = () => box.querySelector('[data-node-version="9.3.2"] [data-removing="9.3.2"]')?.textContent ?? null;
        expect(removing()).toBe('Removing…');
        await act(async () => { answered(); });
        expect(removing()).toBeNull();
        expect(sent).toEqual([{ kind: 'toolchain.removeNode', version: '9.3.2', anyway: true }]);
        expect(asks()).toBeNull();
    });

    it('a new patch that did not serve is said there, with the reason', async () => {
        await show('php', ['8.4.28'], { older: [], failed: [{ version: '8.4.29', reason: 'shop.gen did not work on it', stays: '8.4.28' }] });
        expect(box.querySelector('[data-patch-failed="php:8.4.29"]')!.textContent).toBe('PHP 8.4.29 was taken away again: shop.gen did not work on it. PHP 8.4.28 stays in use.');
    });
});
