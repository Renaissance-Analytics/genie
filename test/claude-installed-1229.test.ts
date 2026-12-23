import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { planCliRepair, planCliUpdate } from '../src/core/cli-repair.js';
import { cliAnswers, judgeProviderHealth, type ProviderHealth } from '../src/core/provider-health.js';
import { notInstalledWords, ownCopies } from '../src/core/provider-own-copies.js';
import { opensDesktopApp, resolveProviderProgram } from '../src/core/provider-program.js';
import { startupTasks } from '../src/core/startup-updates.js';
import { withProviderHealth, type ToolStatus } from '../src/core/toolchain.js';
import { diagnoseAgent } from '../src/core/workspace-model.js';
import { diagnose, switchDriver, type AgentOpsPorts } from '../src/main/agent-ops-host.js';
import { runCliRepair } from '../src/main/cli-repair.js';
import { type ComposedServices } from '../src/main/compose.js';
import { handleFeatureAction, type FeaturePorts, type FeatureState } from '../src/main/feature-ipc.js';
import { ProviderHealthBook, checkProviderHealth, realProviderHealthPorts, type ProviderHealthPorts } from '../src/main/provider-health.js';
import type { PtyPort } from '../src/main/terminal-host.js';
import type { FeatureAction } from '../src/renderer/features.js';
import { composeServices } from './helpers/compose-alone.js';

/*
 * "CLAUDE CODE IS NOT INSTALLED" IS ONLY SAID WHEN IT IS TRUE (Tynn #1229). A person whose Claude desktop and VS Code both
 * worked read "Not installed" and had no way to tell why. Said over: a Claude Code that is there and did not answer in time;
 * one another installer put off this process's PATH; one installed since the last reading. And when it IS true, the reason
 * was missing: those apps keep a copy of their own.
 */

const HOME = 'C:\\Users\\client';
const ROAMING = `${HOME}\\AppData\\Roaming`;
const LOCAL = `${HOME}\\AppData\\Local`;
const VENDOR = `${HOME}\\.local\\bin\\claude.exe`;
const NPM = `${ROAMING}\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`;
const ALIAS = `${LOCAL}\\Microsoft\\WindowsApps\\claude.exe`;
const EXTENSION = `${HOME}\\.vscode\\extensions\\anthropic.claude-code-2.1.300-win32-x64\\resources\\native-binary\\claude.exe`;
const DESKTOP = `${ROAMING}\\Claude\\claude-code\\2.1.301\\claude.exe`;
const PACKAGED = `${LOCAL}\\Packages\\Claude_pzs8sxrjxfjjc\\LocalCache\\Roaming\\Claude\\claude-code\\2.1.301\\claude.exe`;

type Said = string | { code: string };

/** A Windows machine with these files; `answers` by program (its `--version`), the rest say 2.1.300. */
function windows(files: readonly string[], over: { path?: string; answers?: Record<string, Said>; platform?: 'win32' | 'linux'; env?: Record<string, string> } = {}) {
    const platform = over.platform ?? 'win32';
    const sep = platform === 'win32' ? '\\' : '/';
    const key = (p: string) => (platform === 'win32' ? p.toLowerCase() : p);
    const disk = new Set(files.map(key));
    const env: Record<string, string | undefined> = over.env ?? { PATH: over.path ?? 'C:\\Windows', PATHEXT: '.COM;.EXE;.BAT;.CMD', USERPROFILE: HOME, APPDATA: ROAMING, LOCALAPPDATA: LOCAL, ProgramFiles: 'C:\\Program Files' };
    const ran: Array<{ program: string; args: readonly string[]; timeoutMs: number | undefined }> = [];
    const ports: ProviderHealthPorts = {
        platform, arch: 'x64', env, now: () => 7,
        isFile: (p) => disk.has(key(p)),
        readText: () => '',
        readHead: () => null,
        realpath: (p) => p,
        linkTarget: () => null,
        chosen: () => null,
        names: (dir) => [...new Set(files.filter((f) => key(f).startsWith(key(`${dir}${sep}`))).map((f) => f.slice(dir.length + 1).split(sep)[0]!))],
        run: async (program, args, options) => {
            ran.push({ program, args, timeoutMs: options?.timeoutMs });
            const said = over.answers?.[program] ?? '2.1.300 (Claude Code)';
            if (typeof said !== 'string') throw Object.assign(new Error(said.code), said);
            return { exitCode: 0, stdout: args.includes('--version') ? said : '' };
        },
    };
    return { ports, ran, env, add: (file: string) => { disk.add(key(file)); } };
}
const check = (m: ReturnType<typeof windows>) => checkProviderHealth('claude', m.ports);

describe('a Claude Code another installer put here, off this process\'s PATH', () => {
    it.each([
        ['npm', NPM],
        ['WinGet, for this person', `${LOCAL}\\Microsoft\\WinGet\\Links\\claude.exe`],
        ['WinGet, for everyone', 'C:\\Program Files\\WinGet\\Links\\claude.exe'],
        ['WinGet, where it may make no link', `${LOCAL}\\Microsoft\\WinGet\\Packages\\Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe\\claude.exe`],
    ])('%s: it is installed, and its own path is what runs', async (_who, file) => {
        const m = windows([file]);
        expect(resolveProviderProgram('claude', m.ports)).toEqual({ kind: 'found', path: file, using: 'path' });
        expect(await check(m)).toMatchObject({ installed: true, version: '2.1.300', program: file, fault: null });
        expect(m.ran[0]).toMatchObject({ program: file, args: ['--version'] });
    });

    it('CONTROL: the vendor\'s place comes before them, and what PATH has before them too', () => {
        expect(resolveProviderProgram('claude', windows([NPM, VENDOR]).ports)).toMatchObject({ kind: 'found', path: VENDOR, using: 'genie' });
        expect(resolveProviderProgram('claude', windows([NPM, 'C:\\tools\\claude.exe'], { path: 'C:\\tools' }).ports)).toEqual({ kind: 'default' });
    });

    it('CONTROL: a script that needs node, with no command on PATH, is not taken for an installed program', () => {
        expect(resolveProviderProgram('claude', windows([`${ROAMING}\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js`]).ports)).toEqual({ kind: 'default' });
    });
});

describe('Claude desktop\'s own `claude` command (an older one) opens that app', () => {
    const WINDOWS_APPS = ALIAS.slice(0, ALIAS.lastIndexOf('\\'));

    it('it is no Claude Code: alone on PATH it reads as not installed, and it is never run', async () => {
        const m = windows([ALIAS], { path: WINDOWS_APPS });
        expect(opensDesktopApp('claude', m.ports)).toBe(true);
        expect(await check(m)).toMatchObject({ installed: false, fault: 'missing' });
        expect(m.ran).toEqual([]);
    });

    it('ahead of a real one on PATH, the real one\'s path is passed instead of the bare name', async () => {
        const real = 'C:\\tools\\claude.exe';
        const m = windows([ALIAS, real], { path: `${WINDOWS_APPS};C:\\tools` });
        expect(resolveProviderProgram('claude', m.ports)).toEqual({ kind: 'found', path: real, using: 'path' });
        expect(await check(m)).toMatchObject({ installed: true, program: real });
        expect(m.ran.map((r) => r.program)).not.toContain(ALIAS);
    });

    it('CONTROL: behind the real one it changes nothing', () => {
        const m = windows([ALIAS, 'C:\\tools\\claude.exe'], { path: `C:\\tools;${WINDOWS_APPS}` });
        expect(opensDesktopApp('claude', m.ports)).toBe(false);
        expect(resolveProviderProgram('claude', m.ports)).toEqual({ kind: 'default' });
    });
});

describe('"not installed" is said after a second look', () => {
    it('the PATH this machine has now is read, and what is found on it is installed', async () => {
        const m = windows(['D:\\apps\\claude.exe']);
        let looks = 0;
        const ports = { ...m.ports, refreshPath: async () => { looks += 1; m.env['PATH'] = 'C:\\Windows;D:\\apps'; } };
        expect(await checkProviderHealth('claude', ports)).toMatchObject({ installed: true, program: 'D:\\apps\\claude.exe' });
        expect(looks).toBe(1);
        // Found at the first look: no second one.
        await checkProviderHealth('claude', ports);
        expect(looks).toBe(1);
    });

    it('CONTROL: still nowhere is not installed', async () => {
        const m = windows([]);
        expect(await checkProviderHealth('claude', { ...m.ports, refreshPath: async () => undefined })).toMatchObject({ installed: false, fault: 'missing' });
    });

    it('Genie\'s own checks have it, for the environment its agents start with; any other environment is left as it is', () => {
        const run: ProviderHealthPorts['run'] = async () => ({ exitCode: 0, stdout: '' });
        expect(realProviderHealthPorts(run).refreshPath).toBeTypeOf('function');
        expect(realProviderHealthPorts(run).names).toBeTypeOf('function');
        expect(realProviderHealthPorts(run, { PATH: '/x' }).refreshPath).toBeUndefined();
    });
});

describe('the copies other apps keep for themselves', () => {
    it.each([
        ['the VS Code extension', EXTENSION, 'Claude Code is not installed: VS Code keeps its own copy, and Genie needs Claude Code itself'],
        ['the same extension in Cursor', EXTENSION.replace('.vscode', '.cursor'), 'Claude Code is not installed: Cursor keeps its own copy, and Genie needs Claude Code itself'],
        ['Claude desktop', DESKTOP, 'Claude Code is not installed: Claude desktop keeps its own copy, and Genie needs Claude Code itself'],
        ['Claude desktop, installed as a Windows package', PACKAGED, 'Claude Code is not installed: Claude desktop keeps its own copy, and Genie needs Claude Code itself'],
    ])('only %s has one: said in one sentence, and that copy is never run', async (_app, file, words) => {
        const m = windows([file]);
        expect(await check(m)).toMatchObject({ installed: false, fault: 'missing', words });
        expect(m.ran).toEqual([]);
    });

    it('both have one: both are named, each once, whatever number of versions they keep', async () => {
        const m = windows([DESKTOP, PACKAGED, DESKTOP.replace('2.1.301', '2.1.302'), EXTENSION, EXTENSION.replace('2.1.300', '2.1.299')]);
        expect((await check(m)).words).toBe('Claude Code is not installed: Claude desktop and VS Code keep their own copies, and Genie needs Claude Code itself');
    });

    it('said only when the program was really found: a folder left behind by an uninstall says nothing', async () => {
        const left = windows([`${HOME}\\.vscode\\extensions\\anthropic.claude-code-2.1.300-win32-x64\\package.json`, `${ROAMING}\\Claude\\claude-code\\2.1.301\\claude.exe.zst`]);
        expect((await check(left)).words).toBe('Claude Code is not installed on this machine');
    });

    it('another publisher\'s extension is not it', async () => {
        expect((await check(windows([EXTENSION.replace('anthropic.', 'someone.')]))).words).toBe('Claude Code is not installed on this machine');
    });

    it('Claude Code itself is installed: they are not mentioned', async () => {
        expect(await check(windows([VENDOR, EXTENSION, DESKTOP]))).toMatchObject({ installed: true, words: null, program: VENDOR });
    });

    it('on Linux too', async () => {
        const file = '/home/client/.vscode/extensions/anthropic.claude-code-2.1.300-linux-x64/resources/native-binary/claude';
        const m = windows([file], { platform: 'linux', env: { PATH: '/usr/bin', HOME: '/home/client' } });
        expect((await check(m)).words).toBe('Claude Code is not installed: VS Code keeps its own copy, and Genie needs Claude Code itself');
        expect(ownCopies('claude', { platform: 'linux', variable: (n) => m.env[n], isFile: m.ports.isFile, names: m.ports.names! })).toEqual([{ app: 'VS Code', file }]);
        const desktop = windows(['/home/client/.config/Claude/claude-code/2.1.301/claude'], { platform: 'linux', env: { PATH: '/usr/bin', HOME: '/home/client' } });
        expect((await check(desktop)).words).toContain('Claude desktop keeps its own copy');
    });

    it('Codex has none of these', () => {
        const { ports, env } = windows([EXTENSION, DESKTOP]);
        expect(ownCopies('codex', { platform: 'win32', variable: (n) => env[n], isFile: ports.isFile, names: ports.names! })).toEqual([]);
        expect(notInstalledWords('Codex')).toBe('Codex is not installed on this machine');
    });
});

describe('there, and it did not answer in time', () => {
    const slow = () => windows([VENDOR], { answers: { [VENDOR]: { code: 'ETIMEDOUT' } } });

    it('it is installed, with words that say so: never "not installed", never "cannot run"', async () => {
        const health = await check(slow());
        expect(health).toMatchObject({ installed: true, fault: 'no-answer', version: null, signedIn: null, words: 'Claude Code is installed and did not answer in time' });
        expect(cliAnswers(health)).toBe(false);
    });

    it('its sign-in is not asked after that: one wait, not two', async () => {
        const m = slow();
        await check(m);
        expect(m.ran.map((r) => r.args)).toEqual([['--version']]);
    });

    it('it is given a minute: a first run after an install or a restart is read whole by the virus scanner', async () => {
        const m = slow();
        await check(m);
        expect(m.ran[0]!.timeoutMs).toBe(60_000);
    });

    it('CONTROL: one that is there and fails is still "does not run", and one that is not there is still missing', () => {
        const program = { path: VENDOR, exists: true, head: null };
        const at = { provider: 'claude', arch: 'x64', status: null, checkedAt: 1 };
        const failed = judgeProviderHealth({ ...at, program, version: { exitCode: 1, output: 'boom' } });
        expect(failed).toMatchObject({ installed: false, fault: 'not-runnable' });
        expect(cliAnswers(failed)).toBe(false);
        expect(judgeProviderHealth({ ...at, program: null, version: null })).toMatchObject({ installed: false, fault: 'missing' });
        expect(cliAnswers(judgeProviderHealth({ ...at, program, version: { exitCode: 0, output: '2.1.300' } }))).toBe(true);
    });
});

const row = (over: Partial<ToolStatus> = {}): ToolStatus => ({ tool: 'claude-code', installed: '2.1.300', latest: '2.1.300', tone: 'up-to-date', source: null, ...over });
const health = (over: Partial<ProviderHealth> = {}): ProviderHealth => ({ provider: 'claude', ok: true, installed: true, signedIn: true, version: '2.1.300', program: VENDOR, fault: null, words: null, checkedAt: 1, ...over });
const missing = health({ ok: false, installed: false, signedIn: null, version: null, program: null, fault: 'missing', words: 'Claude Code is not installed on this machine' });
const silent = health({ signedIn: null, version: null, fault: 'no-answer', words: 'Claude Code is installed and did not answer in time' });
const broken = health({ ok: false, installed: false, signedIn: null, version: null, fault: 'not-runnable', words: 'Claude Code is installed but does not run' });

describe('the Toolchain row', () => {
    it('no answer in time: the program is here, no version is claimed, and it is not broken', () => {
        // Not even the other copy's version that the row's own probe read on PATH.
        expect(withProviderHealth([row()], [silent])).toEqual([row({ installed: null, tone: 'unknown', present: true, unanswered: true, problem: silent.words! })]);
    });

    it('there and not running: broken, and here; nowhere: broken, and not here', () => {
        expect(withProviderHealth([row({ installed: null, tone: 'not-installed' })], [broken])[0]).toMatchObject({ tone: 'broken', installed: null, present: true });
        expect(withProviderHealth([row({ installed: null, tone: 'not-installed' })], [missing])[0]).not.toHaveProperty('present');
    });
});

describe('the last reading is not the answer once something changed', () => {
    const deferred = () => { let answer!: (h: ProviderHealth) => void; const wait = new Promise<ProviderHealth>((ok) => { answer = ok; }); return { wait, answer }; };

    it('a check that began before an install no longer counts: the next one measures anew, and its late answer changes nothing', async () => {
        const first = deferred();
        let checks = 0;
        const book = new ProviderHealthBook(async () => { checks += 1; return checks === 1 ? first.wait : health(); });
        const before = book.refresh('claude');
        book.outdated('claude');
        const after = book.refresh('claude');
        first.answer(missing);
        expect((await after)?.installed).toBe(true);
        expect((await before)?.installed).toBe(true);
        expect(book.installed('claude')).toBe(true);
        expect(checks).toBe(2);
    });

    it('…and the reading the install itself takes stands over it too', async () => {
        const first = deferred();
        const book = new ProviderHealthBook(async (_provider, own) => (own ? health() : first.wait));
        const before = book.refresh('claude');
        await book.measureNow('claude');
        first.answer(missing);
        await before;
        expect(book.installed('claude')).toBe(true);
    });

    it('CONTROL: two asks at once are still one check', async () => {
        const first = deferred();
        let checks = 0;
        const book = new ProviderHealthBook(async () => { checks += 1; return first.wait; });
        const both = [book.refresh('claude'), book.refresh('claude')];
        first.answer(health());
        await Promise.all(both);
        expect(checks).toBe(1);
    });

    it('asked why an agent cannot run, it reads again first: installed meanwhile, there is no problem', async () => {
        const answers = [missing, health(), health()];
        let checks = 0;
        const book = new ProviderHealthBook(async () => answers[checks++]!);
        await book.refresh('claude');
        expect(book.installed('claude')).toBe(false);
        expect(await book.problem('claude')).toBeNull();
        expect(book.installed('claude')).toBe(true);
        // One that can run is not measured again.
        await book.problem('claude');
        expect(checks).toBe(2);
    });

    it('still not there: the words of the check, which name what was found', async () => {
        const words = 'Claude Code is not installed: VS Code keeps its own copy, and Genie needs Claude Code itself';
        const book = new ProviderHealthBook(async () => ({ ...missing, words }));
        await book.refresh('claude');
        expect(await book.problem('claude')).toBe(words);
    });
});

describe('an agent on it', () => {
    const input = { threadId: 's1', lastUsedAt: 't', session: null, providerInstalled: false, signedIn: true, provider: 'claude' };

    it('Diagnose says what the check found; without one, the plain words', () => {
        expect(diagnoseAgent({ ...input, providerProblem: broken.words })).toMatchObject({ state: 'broken', cause: broken.words, repair: { action: 'install-provider' } });
        expect(diagnoseAgent(input)).toMatchObject({ cause: 'claude is not installed' });
    });

    const ops = (problem: string | null, installed = false) => {
        const asked: string[] = [];
        const record = { id: 'a1', workspaceId: 'w', provider: 'claude', name: 'atlas', instructions: 'x', threadId: null };
        const ports = {
            registry: { find: () => record },
            workspacePathFor: () => '/w', cwdFor: () => '/w', readManifest: async () => null,
            providerProblem: async (provider: string) => { asked.push(provider); return problem; },
            providerInstalled: () => installed, signedIn: () => false, host: { probe: () => null },
        } as unknown as AgentOpsPorts;
        return { ports, asked };
    };

    it('Diagnose reads it again before it answers', async () => {
        const there = ops(broken.words);
        expect(await diagnose(there.ports, 'a1')).toMatchObject({ ok: true, diagnosis: { state: 'broken', cause: broken.words } });
        expect(there.asked).toEqual(['claude']);
    });

    it('a switch reads it again, and is refused in the check\'s words: Install one that is not there, Repair one that is', async () => {
        const gone = ops('Codex is not installed on this machine');
        expect(await switchDriver(gone.ports, 'a1', 'codex')).toEqual({ ok: false, reason: 'Codex is not installed on this machine, so atlas cannot switch to it. Install it, then switch again.' });
        expect(gone.asked).toEqual(['codex']);
        expect(await switchDriver(ops('Codex is installed but does not run').ports, 'a1', 'codex')).toEqual({ ok: false, reason: 'Codex is installed but does not run, so atlas cannot switch to it. Repair it, then switch again.' });
    });

    it('genie-host answers both from the health book, through both of its doors', () => {
        const code = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
        expect(code('src/main/genie-host.ts')).toContain('providerProblem: (provider) => providerHealth.problem(provider)');
        expect(code('src/main/host-alone-api.ts')).toContain('providerProblem: ports.providerProblem');
        expect(code('src/main/agent-ops-api.ts')).toContain('providerProblem: wiring.providerProblem');
        // And an install makes a check that began before it count for nothing.
        expect(code('src/main/feature-native-toolchain.ts')).toMatch(/installTool\(tool[\s\S]{0,300}providerHealth\.outdated\(provider\)/);
        // The row's own version probe never opens Claude desktop.
        expect(code('src/main/feature-native-toolchain.ts')).toMatch(/opensDesktopApp\(provider[\s\S]{0,300}opens \? \{ stdout: '', exitCode: 1 \}/);
    });
});

describe('Update and Repair on one that did not answer', () => {
    it('Update does not run over a version nobody read; Repair is allowed', () => {
        expect(planCliUpdate({ provider: 'claude', platform: 'win32', health: silent })).toEqual({ refused: 'Claude Code did not answer in time, so its version is not known. Check it again, then update it' });
        expect(planCliRepair({ provider: 'claude', platform: 'win32', health: silent })).toBeInstanceOf(Array);
        expect(planCliRepair({ provider: 'claude', platform: 'win32', health: health() })).toEqual({ refused: 'Claude Code runs; there is nothing to repair' });
    });

    it('a repair after which it does not answer is not called repaired', async () => {
        const answers = [broken, silent];
        const outcome = await runCliRepair('claude', {
            platform: 'win32', env: { get: () => undefined, set: () => undefined }, isFile: () => false,
            run: async () => ({ exitCode: 0, stdout: '' }), refreshPath: async () => undefined,
            check: async () => answers.shift() ?? silent, progress: () => undefined,
        });
        expect(outcome).toEqual({ kind: 'failed', reason: 'The steps ran, but Claude Code is installed and did not answer in time' });
    });

    it('the start says what was found of each, not "is not installed" of one that is there', async () => {
        const start = async (found: ProviderHealth) => {
            const said: string[] = [];
            await startupTasks({ providers: [{ provider: 'claude', label: 'Claude Code', npmPackage: '@anthropic-ai/claude-code' }], check: async () => found, latest: async () => '2.2.0', update: async () => ({ kind: 'repaired', from: 'a', to: 'b' }), log: (line) => said.push(line) });
            return said;
        };
        expect(await start(broken)).toEqual(['startup updates: Claude Code is installed but does not run']);
        expect(await start(silent)).toEqual(['startup updates: Claude Code\'s version could not be read']);
        expect(await start(missing)).toEqual(['startup updates: Claude Code is not installed on this machine']);
    });

    it('one whose update a host died in, and that does not answer, is repaired', async () => {
        const tasks = await startupTasks({ providers: [{ provider: 'claude', label: 'Claude Code', npmPackage: '@anthropic-ai/claude-code' }], check: async () => silent, latest: async () => null, update: async () => ({ kind: 'repaired', from: 'a', to: 'b' }), interrupted: () => ['claude'], repair: async () => 'ok' });
        expect(tasks).toHaveLength(1);
    });
});

describe('the Toolchain reads it again (Claude Code installed outside Genie)', () => {
    const pty: PtyPort = {
        open: (o) => ({ id: 'term_1', pid: 1, shell: o.command ?? 'sh', scrollback: '' }),
        write: () => true, resize: () => true, kill: () => true, scrollback: () => '', onData: () => () => {}, onExit: () => () => {},
    };
    const HOUR = 3_600_000;
    let dir: string;
    let services: ComposedServices;
    let asked: string[];
    let scans: number;
    let steps: Array<string | null>;
    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'genie2-1229-'));
        services = await composeServices({ userData: dir, pty, v1Settings: () => null, caddyBin: null, frontDoorPort: 0, roster: () => [] });
        asked = []; scans = 0; steps = [];
    });
    afterEach(async () => { await services.shutdown(); await rm(dir, { recursive: true, force: true }); });

    const ports = (): FeaturePorts => ({
        toolchain: {
            probe: async () => { scans += 1; return [row()]; },
            probeTool: async (tool: string) => { asked.push(tool); return row({ tool }); },
            updating: (u: { tool: string; step: string } | null) => { steps.push(u && `${u.tool}: ${u.step}`); },
            now: () => 2 * HOUR,
            activity: async () => ({ sessions: [], processes: [], engines: [] }),
        },
    } as unknown as FeaturePorts);
    const git = row({ tool: 'git', installed: '2.56.0' }), rust = row({ tool: 'rustc', installed: null, tone: 'not-installed' });
    const state = (claude: ToolStatus): FeatureState => ({ toolStatuses: [git, claude, rust], knowledgeQuery: '', toolchainCheckedAt: HOUR });
    const act = (kind: string, claude: ToolStatus) => handleFeatureAction(services, { kind } as FeatureAction, state(claude), ports());
    const gone = row({ installed: null, tone: 'broken', problem: missing.words! });

    it('opening the page an hour after a scan that found none reads that row again, and only that row', async () => {
        const next = await act('toolchain.check', gone);
        expect(asked).toEqual(['claude-code']);
        expect(scans).toBe(0);
        expect(next.toolStatuses).toEqual([git, row(), rust]);
        expect(steps).toEqual(['claude-code: Checking', null]);
    });

    it('so does one that did not answer', async () => {
        const next = await act('toolchain.check', row({ installed: null, tone: 'unknown', present: true, unanswered: true, problem: silent.words! }));
        expect(asked).toEqual(['claude-code']);
        expect(next.toolStatuses).toEqual([git, row(), rust]);
    });

    it('CONTROL: with nothing broken, the last scan stands for its six hours', async () => {
        await act('toolchain.check', row());
        expect(asked).toEqual([]);
        expect(scans).toBe(0);
        expect(steps).toEqual([]);
    });

    it('CONTROL: one being repaired is left to its repair, which reads the row itself', async () => {
        let finish!: () => void;
        const wait = new Promise<void>((ok) => { finish = ok; });
        const during = ports();
        Object.assign(during.toolchain!, { repairCli: async () => { await wait; return { kind: 'repaired', version: '2.1.300', signedIn: true, words: 'ok' }; } });
        const repair = handleFeatureAction(services, { kind: 'toolchain.repairCli', tool: 'claude-code' } as FeatureAction, state(gone), during);
        await act('toolchain.check', gone);
        const meanwhile = [...asked];
        finish();
        await repair;
        expect(meanwhile).toEqual([]);
        expect(scans).toBe(1);
    });

    it('Check for updates asks it too, and still leaves out a tool that is not installed', async () => {
        const next = await act('toolchain.checkUpdates', gone);
        expect(asked).toEqual(['git', 'claude-code']);
        expect(next.toolStatuses?.find((t) => t.tool === 'claude-code')).toEqual(row());
    });
});
