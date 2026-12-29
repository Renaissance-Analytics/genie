import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, posix, win32 } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { composeServices } from './helpers/compose-alone.js';
import { markupText } from './helpers/markup-text.js';
import type { ComposedServices } from '../src/main/compose.js';
import { composerDirs, type ComposerView } from '../src/core/php-composer.js';
import type { ToolStatus } from '../src/core/toolchain.js';
import { applyMachinePath, machinePathStatus, removeMachinePath, type MachinePathPorts } from '../src/main/machine-path.js';
import { composerStarterPath } from '../src/main/composer-tool.js';
import { handleFeatureAction, type FeaturePorts, type FeatureState } from '../src/main/feature-ipc.js';
import { restoreHostEnvironment } from '../src/main/feature-native-toolchain.js';
import type { PtyPort } from '../src/main/terminal-host.js';
import { ToolchainSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES, type FeatureData } from '../src/renderer/features.js';
import { toolchainProblems } from '../src/renderer/toolchain-view.js';
import { trackTreeProblems } from '../scripts/track-packages.mjs';
import { packagePlan } from '../scripts/win-sign-plan.mjs';
import { required } from '../scripts/packed-tree-check.mjs';

/** GENIE'S COMPOSER, FROM THE HOST TO THE PAGE (Tynn #1396): its folder on every PATH, what the Toolchain says, and what is packed and signed. */
const row = (over: Partial<ToolStatus> = {}): ToolStatus => ({ tool: 'composer', installed: '2.11.4', latest: '2.11.4', source: 'getcomposer.org', tone: 'up-to-date', ...over } as ToolStatus);
const ALIAS = { file: '/h/.bashrc', line: 12, text: 'alias composer="composer.bat"', copy: '/h/.bashrc.before-genie', removable: true };
const view = (over: Partial<ComposerView> = {}): ComposerView => ({ version: '2.11.4', newest: '2.11.4', others: [], aliases: [], ...over });
const render = (toolchain: FeatureData['toolchain']) => renderToStaticMarkup(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain }} onAction={() => {}} onNavigate={() => {}} selected="composer" />);
const words = (html: string) => markupText(html, ' ').replaceAll('"', "'").replace(/\s+/g, ' ');

describe('its folder is on the PATH of everything Genie starts', () => {
    it('at every start, even before there is a Composer, so one that comes later is found without a restart', () => {
        const target: NodeJS.ProcessEnv = { PATH: '/usr/bin' };
        const platform = process.platform as 'win32' | 'linux', home = join(tmpdir(), 'no-genie-here-1396');
        const bin = composerDirs(join(home, 'genie2-toolchain'), platform).bin;
        // Twice is once.
        for (const time of ['first', 'second']) {
            restoreHostEnvironment(home, target, platform);
            expect(target['PATH']!.split(delimiter), time).toEqual([bin, '/usr/bin']);
        }
    });
});

describe('the person\'s own PATH', () => {
    const LANG = '/h/tc/current/php', BIN = '/h/tc/composer/bin';
    const machine = (platform: 'win32' | 'linux', files: Record<string, string>, reg = '') => {
        const disk = new Map(Object.entries(files)); let value = reg;
        const p: MachinePathPorts = { platform, home: '/h', entries: [LANG, BIN], later: [BIN],
            fs: { exists: (f) => disk.has(f.replaceAll(win32.sep, '/')), readText: (f) => disk.get(f.replaceAll(win32.sep, '/')) ?? null, writeText: (f, t) => { disk.set(f.replaceAll(win32.sep, '/'), t); } },
            run: async (_b, args) => {
                const set = /-Value '([^']*)'/.exec(args.join(' '));
                if (set) { value = set[1]!; return { stdout: '', exitCode: 0 }; }
                return { stdout: `${value}\n`, exitCode: 0 };
            } };
        return { p, disk, value: () => value };
    };
    it('turned on by an earlier Genie: still on, Composer\'s folder said to be missing, and nothing written until the press', async () => {
        const block = `# >>> genie toolchain defaults >>>\nexport PATH="${LANG}:$PATH"\n# <<< genie toolchain defaults <<<\n`;
        const nix = machine('linux', { '/h/.profile': block });
        expect(await machinePathStatus(nix.p)).toMatchObject({ applied: true, missing: [BIN] });
        expect(nix.disk.get('/h/.profile')).toBe(block);
        await applyMachinePath(true, nix.p);
        expect(nix.disk.get('/h/.profile')).toContain(`${LANG}:${BIN}:$PATH`);
        expect(await machinePathStatus(nix.p)).not.toHaveProperty('missing');
        const win = machine('win32', {}, `${LANG};C:/x`);
        expect(await machinePathStatus(win.p)).toMatchObject({ applied: true, missing: [BIN] });
        await applyMachinePath(true, win.p);
        expect(win.value()).toBe(`${BIN};${LANG};C:/x`);
        await removeMachinePath(win.p);
        expect(win.value()).toBe('C:/x');
    });
    it('off is off: no folder is called missing', async () => {
        expect(await machinePathStatus(machine('linux', { '/h/.profile': 'a\n' }).p)).toEqual({ applied: false, where: [] });
    });
    it('the card offers it with one button', () => {
        const mp = { applied: true, where: ['/h/.profile'], entries: [LANG, BIN], targets: ['/h/.profile'] };
        expect(render({ tools: [], checkedAt: 1, machinePath: { ...mp, missing: [BIN] } })).toContain('data-machine-path-add');
        expect(render({ tools: [], checkedAt: 1, machinePath: mp })).not.toContain('data-machine-path-add');
    });
});

describe('what the Toolchain says of Composer', () => {
    it('Genie\'s: installed by Genie, kept new by Genie, and no Update when nothing newer is known', () => {
        const html = render({ tools: [row()], checkedAt: 1, composer: view() });
        expect(words(html)).toMatch(/Installed by Genie/);
        expect(words(html)).toMatch(/keeps it new/);
        expect(html).not.toContain('data-action="toolchain-update"');
        expect(render({ tools: [row({ latest: '2.12.0', tone: 'update-available' })], checkedAt: 1, composer: view({ newest: '2.12.0' }) })).toContain('data-version="2.12.0"');
    });
    it('another copy is named by its folder, and said to be left as it is', () => {
        const html = render({ tools: [row()], checkedAt: 1, composer: view({ others: ['/usr/bin/composer'] }) });
        expect(html).toContain('data-composer-other="/usr/bin/composer"');
        expect(words(html)).toMatch(/Genie runs its own first; this one is left as it is[.]/);
    });
    it('only another copy here, on their own PHP: one button gets Genie\'s, and it is not called installed by Genie', () => {
        const html = render({ tools: [row({ installed: '2.8.1', latest: '2.8.1' })], checkedAt: 1, composer: view({ version: null, others: ['/usr/bin/composer'] }) });
        expect(html).toContain('data-composer-install');
        expect(words(html)).not.toMatch(/Installed by Genie/);
        expect(words(html)).toMatch(/This one is left as it is[.]/);
        expect(render({ tools: [row()], checkedAt: 1, composer: view() })).not.toContain('data-composer-install');
    });
    it('the alias: said among the problems, then one card with file, line, where the copy goes and one button each', () => {
        const tc = { tools: [row()], checkedAt: 1, composer: view({ aliases: [ALIAS, { ...ALIAS, file: '/h/.zshrc', line: 3, copy: '/h/.zshrc.before-genie', removable: false }] }) };
        expect(toolchainProblems(tc).filter((p) => p.key === 'composer-alias')).toEqual([expect.objectContaining({ card: 'composer', action: null })]);
        expect(toolchainProblems({ ...tc, composer: view() })).toEqual([]);
        const html = render(tc);
        expect(html.match(/data-composer-aliases/g)).toHaveLength(1);
        expect(html.match(/data-composer-alias-remove/g)).toHaveLength(1);
        for (const said of ['/h/.bashrc', 'line 12', "alias composer='composer.bat'", '/h/.bashrc.before-genie', '/h/.zshrc', 'line 3']) expect(words(html)).toContain(said);
    });
});

const pty: PtyPort = {
    open: (o) => ({ id: 'term_x', pid: 1, shell: o.command ?? 'sh', scrollback: '' }),
    write: () => true, resize: () => true, kill: () => true, scrollback: () => '', onData: () => () => {}, onExit: () => () => {},
};
describe('through the feature actions', () => {
    let dir: string; let services: ComposedServices; let asked: string[]; let now: ComposerView;
    const ports = (): FeaturePorts => ({ toolchain: {
        probe: async () => [row()], probeTool: async () => row(), update: async () => ({ kind: 'refused', reason: 'n/a' }), now: () => 5,
        composer: {
            view: async () => now,
            removeAlias: async (file: string, text: string, consent: boolean) => {
                asked.push(`${file} ${text} ${consent}`);
                if (!consent) return { kind: 'refused', reason: 'Genie changes this file only with your go-ahead.' };
                now = view(); return { kind: 'removed', copy: ALIAS.copy };
            },
        },
    } } as unknown as FeaturePorts);
    const scanned = (): FeatureState => ({ toolStatuses: [row()], knowledgeQuery: '', toolchainCheckedAt: 1 });
    beforeEach(async () => { asked = []; now = view({ aliases: [ALIAS] }); dir = await mkdtemp(join(tmpdir(), 'composer-1396-')); services = await composeServices({ userData: dir, pty, v1Settings: () => null, caddyBin: null, frontDoorPort: 0, roster: () => [] }); });
    afterEach(async () => { await services.shutdown(); await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
    it('Check for updates looks at the startup files again', async () => {
        const seen = await handleFeatureAction(services, { kind: 'toolchain.checkUpdates' }, { ...scanned(), toolchainComposer: view() }, ports());
        expect(seen.toolchain!.composer!.aliases).toEqual([ALIAS]);
    });
    it('a scan carries it; the line goes only with the yes, and the page is told where the copy is', async () => {
        expect((await handleFeatureAction(services, { kind: 'toolchain.check', force: true }, scanned(), ports())).toolchain!.composer!.aliases).toEqual([ALIAS]);
        const no = await handleFeatureAction(services, { kind: 'toolchain.composerAlias', file: ALIAS.file, text: ALIAS.text, consent: false }, scanned(), ports());
        expect(no.toolchain!.refusals).toEqual([{ tool: 'composer', reason: expect.stringMatching(/go-ahead/) }]);
        const yes = await handleFeatureAction(services, { kind: 'toolchain.composerAlias', file: ALIAS.file, text: ALIAS.text, consent: true }, scanned(), ports());
        expect(yes.toolchain!.composer!.aliases).toEqual([]);
        expect(yes.toolchain!.result).toContain(ALIAS.copy);
        expect(asked).toEqual([`${ALIAS.file} ${ALIAS.text} false`, `${ALIAS.file} ${ALIAS.text} true`]);
    });
});

describe('composer.exe is packed with the host and signed', () => {
    const EXE = 'resources/bin/composer.exe';
    const yaml = readFileSync('electron-builder.yml', 'utf8').replace(/\r\n/g, '\n');
    it('where Genie finds it: the install\'s resources, else what this tree built; nowhere off Windows', () => {
        const at = posix.join('/r', 'bin', 'composer.exe');
        const find = (platform: NodeJS.Platform, have: string) => composerStarterPath({ platform, resources: [undefined, '/r'], devRoot: '/src', exists: (p) => p.replaceAll(win32.sep, '/') === have })?.replaceAll(win32.sep, '/');
        expect(find('win32', at)).toBe(at);
        expect(find('win32', '/src/build/win-composer/composer.exe')).toBe('/src/build/win-composer/composer.exe');
        expect(find('win32', '/elsewhere')).toBeUndefined();
        expect(find('linux', at)).toBeUndefined();
    });
    it('it is built by the app\'s build, taken into resources/bin, and a tree without it fails the build', () => {
        expect(JSON.parse(readFileSync('package.json', 'utf8')).scripts['build:main']).toContain('scripts/build-win-composer.mjs');
        expect(yaml).toMatch(/from: build\/win-composer\n\s+to: bin\n\s+filter: \['composer\.exe'\]/);
        expect(required()).toContain(EXE);
        expect(trackTreeProblems({ track: 'host', platform: 'win32', arch: 'x64', files: [] }).map((p: { file: string }) => p.file)).toContain(EXE);
        expect(trackTreeProblems({ track: 'host', platform: 'linux', arch: 'x64', files: [] }).map((p: { file: string }) => p.file)).not.toContain(EXE);
        expect(trackTreeProblems({ track: 'client', platform: 'win32', arch: 'x64', files: [EXE] }).map((p: { file: string }) => p.file)).toContain(EXE);
    });
    it('both signings: the plan signs it, and the check that everything is signed fails without it', () => {
        expect(packagePlan([EXE], /signExts: \[(.*)\]/.exec(yaml)![1]!.split(',').map((s) => s.trim().replace(/'/g, '')))).toEqual([EXE]);
        expect(readFileSync('scripts/verify-windows-signatures.ps1', 'utf8')).toContain(`'${EXE}'`);
        expect(readFileSync('scripts/verify-track-signatures.ps1', 'utf8')).toContain(`'host${win32.sep}${EXE.replaceAll('/', win32.sep)}'`);
    });
});
