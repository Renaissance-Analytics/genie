import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { LAUNCH_FAILED } from '../src/core/claude-start-failure.js';
import { planCliRepair, planCliUpdate } from '../src/core/cli-repair.js';
import { cliAnswers, judgeProviderHealth, type ProviderHealth } from '../src/core/provider-health.js';
import { ownCopies } from '../src/core/provider-own-copies.js';
import { opensDesktopApp, resolveProviderProgram } from '../src/core/provider-program.js';
import { startupTasks } from '../src/core/startup-updates.js';
import { isHere, withProviderHealth, type ToolStatus } from '../src/core/toolchain.js';
import { diagnose, switchDriver, type AgentOpsPorts } from '../src/main/agent-ops-host.js';
import { runCliRepair } from '../src/main/cli-repair.js';
import { nativeFeatureToolchain } from '../src/main/feature-native-toolchain.js';
import { ProviderHealthBook, checkProviderHealth, realProviderHealthPorts, type ProviderHealthPorts } from '../src/main/provider-health.js';
import { execFileRunner, setExecRoute } from '../src/main/toolchain-runner.js';
import { missingCli, providerBinary, providerStartProblem } from '../src/main/session-host.js';

/*
 * "CLAUDE CODE IS NOT INSTALLED" IS ONLY SAID WHEN IT IS TRUE (Tynn #1229), beside what 69.1 has for it (saved-path.test.ts,
 * start-not-installed.test.tsx). Held here: one that did not answer in time; Claude desktop's own command; one in npm's or
 * WinGet's folder that no PATH names; a reading older than an install; and, when it is true, the apps that keep a copy of their own.
 */

const HOME = 'C:\\Users\\client';
const ROAMING = `${HOME}\\AppData\\Roaming`;
const LOCAL = `${HOME}\\AppData\\Local`;
const VENDOR = `${HOME}\\.local\\bin\\claude.exe`;
const NPM = `${ROAMING}\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`;
const ALIAS = `${LOCAL}\\Microsoft\\WindowsApps\\claude.exe`;
const EXTENSION = `${HOME}\\.vscode\\extensions\\anthropic.claude-code-2.1.300-win32-x64\\resources\\native-binary\\claude.exe`;
/** `<version>/<build id>/claude`, as the real app lays it out: measured on Linux and on Windows (Tynn #1531). */
const IN_BUILD = 'claude-code\\2.1.358\\b6c7bb2d1f4e\\claude.exe';
const PACKAGE = `${LOCAL}\\Packages\\Claude_pzs8sxrjxfjjc\\LocalCache`;
const DESKTOP = `${ROAMING}\\Claude\\${IN_BUILD}`;
const PACKAGED = `${PACKAGE}\\Roaming\\Claude\\${IN_BUILD}`;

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

describe('a Claude Code in npm\'s or WinGet\'s own folder, on no PATH', () => {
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
        // An agent starts with that same copy, and is not told it is missing.
        expect(providerBinary('claude', m.env, m.ports)).toBe(file);
        expect(missingCli('claude', m.env, m.ports)).toBeNull();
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

    it('a start does not open it either: it ends as one with no Claude Code does, which offers Install', () => {
        const m = windows([ALIAS], { path: WINDOWS_APPS });
        expect(providerStartProblem('claude', m.env, m.ports)).toMatch(LAUNCH_FAILED);
        expect(missingCli('claude', m.env, m.ports)).toBe('claude-code');
        // CONTROL: with nothing on PATH the driver says it itself, and with a real one there is no problem.
        expect(providerStartProblem('claude', {}, windows([]).ports)).toBeNull();
        expect(providerStartProblem('claude', {}, windows([ALIAS, VENDOR], { path: WINDOWS_APPS }).ports)).toBeNull();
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

describe('the copies other apps keep for themselves', () => {
    it.each([
        ['the VS Code extension', EXTENSION, ['VS Code']],
        ['the same extension in Cursor', EXTENSION.replace('.vscode', '.cursor'), ['Cursor']],
        ['Claude desktop', DESKTOP, ['Claude desktop']],
        ['Claude desktop, installed as a Windows package', PACKAGED, ['Claude desktop']],
        ['Claude desktop as it is today, with its data in Claude-Data', `${LOCAL}\\Claude-Data\\claude_pzs8sxrjxfjjc\\${IN_BUILD}`, ['Claude desktop']],
        ['Claude desktop on a company\'s gateway', `${LOCAL}\\Claude-3p\\${IN_BUILD}`, ['Claude desktop']],
        ['the same, on Windows 10', `${PACKAGE}\\Local\\Claude-3p\\${IN_BUILD}`, ['Claude desktop']],
        ['the same, from an older version, in its package', `${PACKAGE}\\Roaming\\Claude-3p\\${IN_BUILD}`, ['Claude desktop']],
        ['the same, from an older version', `${ROAMING}\\Claude-3p\\${IN_BUILD}`, ['Claude desktop']],
        ['Claude desktop with no folder for the build', `${ROAMING}\\Claude\\claude-code\\2.1.301\\claude.exe`, ['Claude desktop']],
    ])('only %s has one: it is named, and that copy is never run', async (_app, file, apps) => {
        const m = windows([file]);
        expect(await check(m)).toMatchObject({ installed: false, fault: 'missing', ownCopies: apps });
        expect(m.ran).toEqual([]);
    });

    it('both have one: both are named, each once, whatever number of versions they keep', async () => {
        const m = windows([DESKTOP, PACKAGED, DESKTOP.replace('2.1.358', '2.1.337'), EXTENSION, EXTENSION.replace('2.1.300', '2.1.299')]);
        expect((await check(m)).ownCopies).toEqual(['Claude desktop', 'VS Code']);
    });

    it('said only when the program was really found: a folder left behind by an uninstall says nothing', async () => {
        const left = windows([`${HOME}\\.vscode\\extensions\\anthropic.claude-code-2.1.300-win32-x64\\package.json`, `${DESKTOP}.zst`, `${ROAMING}\\Claude\\claude-code\\2.1.358\\b6c7bb2d1f4e\\older\\claude.exe`]);
        expect(await check(left)).not.toHaveProperty('ownCopies');
    });

    it('another publisher\'s extension is not it', async () => {
        expect(await check(windows([EXTENSION.replace('anthropic.', 'someone.')]))).not.toHaveProperty('ownCopies');
    });

    it('Claude Code itself is installed: they are not mentioned', async () => {
        const health = await check(windows([VENDOR, EXTENSION, DESKTOP]));
        expect(health).toMatchObject({ installed: true, words: null, program: VENDOR });
        expect(health).not.toHaveProperty('ownCopies');
    });

    it('on Linux too', async () => {
        const file = '/home/client/.vscode/extensions/anthropic.claude-code-2.1.300-linux-x64/resources/native-binary/claude';
        const m = windows([file], { platform: 'linux', env: { PATH: '/usr/bin', HOME: '/home/client' } });
        expect((await check(m)).ownCopies).toEqual(['VS Code']);
        expect(ownCopies('claude', { platform: 'linux', variable: (n) => m.env[n], isFile: m.ports.isFile, names: m.ports.names! })).toEqual([{ app: 'VS Code', file }]);
        // Where the real app put it (2.1.358 of Claude desktop 20.3155.2, on a gateway), and the same under its ordinary folder.
        for (const folder of ['Claude-3p', 'Claude']) {
            const own = `/home/client/.config/${folder}/claude-code/2.1.358/b6c7bb2d1f4e/claude`;
            const desktop = windows([own], { platform: 'linux', env: { PATH: '/usr/bin', HOME: '/home/client' } });
            expect((await check(desktop)).ownCopies, folder).toEqual(['Claude desktop']);
            expect(desktop.ran).toEqual([]);
        }
    });

    it('Genie\'s own checks look for them, and the row carries them', () => {
        expect(realProviderHealthPorts(async () => ({ exitCode: 0, stdout: '' })).names).toBeTypeOf('function');
        expect(withProviderHealth([row()], [{ ...missing, ownCopies: ['VS Code'] }])[0]).toMatchObject({ missing: true, ownCopies: ['VS Code'] });
        expect(withProviderHealth([row()], [missing])[0]).not.toHaveProperty('ownCopies');
    });

    it('Codex has none of these', () => {
        const { ports, env } = windows([EXTENSION, DESKTOP]);
        expect(ownCopies('codex', { platform: 'win32', variable: (n) => env[n], isFile: ports.isFile, names: ports.names! })).toEqual([]);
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
        expect(withProviderHealth([row()], [silent])).toEqual([row({ installed: null, tone: 'unknown', unanswered: true, problem: silent.words! })]);
    });

    it('there, whether it runs, fails or did not answer; not there only when the check found none', () => {
        const none = row({ installed: null, tone: 'not-installed' });
        for (const found of [health(), broken, silent]) expect(isHere(withProviderHealth([none], [found])[0]!), found.fault ?? 'runs').toBe(true);
        expect(isHere(withProviderHealth([none], [missing])[0]!)).toBe(false);
        expect(isHere(none)).toBe(false);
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

    it('asked before an agent is told it cannot run, it reads again: installed meanwhile, it can', async () => {
        const answers = [missing, health(), health()];
        let checks = 0;
        const book = new ProviderHealthBook(async () => answers[checks++]!);
        await book.refresh('claude');
        expect(book.installed('claude')).toBe(false);
        await book.again('claude');
        expect(book.installed('claude')).toBe(true);
        // One that can run is not measured again.
        await book.again('claude');
        expect(checks).toBe(2);
    });
});

describe('an agent on it', () => {
    /** The last reading says it is not there; `now` is what a new one finds. */
    const ops = (now: { installed: boolean; problem?: string }) => {
        const asked: string[] = [];
        let read = { installed: false, problem: undefined as string | undefined };
        const ports = {
            registry: { find: () => ({ id: 'a1', workspaceId: 'w', provider: 'claude', name: 'atlas', instructions: 'x', threadId: null }) },
            workspacePathFor: () => '/w', cwdFor: () => '/w', readManifest: async () => null,
            providerAgain: async (provider: string) => { asked.push(provider); read = { installed: now.installed, problem: now.problem }; },
            providerInstalled: () => read.installed, providerProblem: () => read.problem ?? null, signedIn: () => false, host: { probe: () => null },
        } as unknown as AgentOpsPorts;
        return { ports, asked };
    };

    it('Diagnose reads it again before it answers: installed meanwhile, it is not called missing', async () => {
        const there = ops({ installed: true });
        expect(await diagnose(there.ports, 'a1')).toMatchObject({ ok: true, diagnosis: { state: 'signed-out' } });
        expect(there.asked).toEqual(['claude']);
        expect(await diagnose(ops({ installed: false }).ports, 'a1')).toMatchObject({ ok: true, diagnosis: { state: 'broken', repair: { action: 'install-provider' } } });
    });

    it('so does a switch: installed meanwhile, it is not refused for that', async () => {
        const there = ops({ installed: true });
        expect(await switchDriver(there.ports, 'a1', 'codex')).toMatchObject({ ok: false, reason: expect.stringContaining('is not signed in on this machine') });
        expect(there.asked).toEqual(['codex']);
        expect(await switchDriver(ops({ installed: false }).ports, 'a1', 'codex')).toMatchObject({ ok: false, reason: expect.stringContaining('is not installed on this machine') });
        expect(await switchDriver(ops({ installed: false, problem: broken.words! }).ports, 'a1', 'codex')).toMatchObject({ ok: false, reason: expect.stringContaining('repair Codex') });
    });

    it('genie-host reads the health book again for both, through both of its doors', () => {
        const code = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
        expect(code('src/main/genie-host.ts')).toContain('providerAgain: (provider) => providerHealth.again(provider)');
        expect(code('src/main/host-alone-api.ts')).toContain('providerAgain: ports.providerAgain');
        expect(code('src/main/agent-ops-api.ts')).toContain('providerAgain: wiring.providerAgain');
        // And an install makes a check that began before it count for nothing.
        expect(code('src/main/feature-native-toolchain.ts')).toMatch(/installTool\(tool[\s\S]{0,300}providerHealth\.outdated\(provider\)/);
        // The row's own version probe never opens Claude desktop.
        expect(code('src/main/feature-native-toolchain.ts')).toMatch(/opensDesktopApp\(provider[\s\S]{0,300}opens \? \{ stdout: '', exitCode: 1/);
    });
});

describe('Check for updates goes tool by tool', () => {
    // Each of them waited for every agent CLI, so one that does not answer cost a minute for each tool on the machine.
    it.each([['git', []], ['codex', ['codex']], ['claude-code', ['claude']]] as const)('the check of %s asks the agent CLIs %j', async (tool, clis) => {
        const home = mkdtempSync(join(tmpdir(), 'genie-1229-')), asked: string[] = [];
        try {
            const tc = nativeFeatureToolchain({
                home, providerHealth: new ProviderHealthBook(async (provider) => { asked.push(provider); return health({ provider } as never); }), busy: () => {},
                activity: async () => ({ agents: [], processes: [], services: [] }) as never, download: async () => { throw new Error('offline'); },
            });
            await tc.probeTool!(tool);
            expect(asked).toEqual(clis);
        } finally { rmSync(home, { recursive: true, force: true }); }
    }, 60_000);
});

/** Tynn #1769: a Codex that never answered held the check for up to 161 seconds. */
describe('a check of many waits a few seconds for each', () => {
    it('one that takes longer is let go, comes by itself, and an older answer never comes over a newer one', async () => {
        const home = mkdtempSync(join(tmpdir(), 'genie-1769-')), answers: Array<(h: ProviderHealth) => void> = [], came: string[] = [];
        try {
            const tc = nativeFeatureToolchain({
                home, providerHealth: new ProviderHealthBook((provider) => new Promise((r) => { answers.push((h) => r({ ...h, provider })); })), busy: () => {}, newestCame: (tool) => { came.push(tool); },
                activity: async () => ({ agents: [], processes: [], services: [] }) as never, download: async () => { throw new Error('offline'); },
            });
            const at = Date.now();
            expect(await tc.checkTool!('codex')).toBeNull();
            expect(Date.now() - at).toBeLessThan(15_000);
            expect(answers).toHaveLength(1);
            // Pressed again meanwhile: it is asked anew, and that answer is the one that counts.
            const again = tc.checkTool!('codex');
            await vi.waitFor(() => expect(answers).toHaveLength(2), 5_000);
            answers[1]!(health({ provider: 'codex', version: '0.180.0' } as never));
            expect(await again).toMatchObject({ tool: 'codex', installed: '0.180.0' });
            answers[0]!(silent);
            await new Promise((r) => setTimeout(r, 300));
            expect(came).toEqual([]);
            // One let go and answered later is told once, and its row is that answer.
            expect(await tc.checkTool!('codex')).toBeNull();
            answers.at(-1)!(silent);
            await vi.waitFor(() => expect(came).toEqual(['codex']), 5_000);
            expect(await tc.probeTool!('codex')).toMatchObject({ tool: 'codex', installed: null, unanswered: true });
        } finally { rmSync(home, { recursive: true, force: true }); }
    }, 60_000);

    // Each press asks anew, and `codex --version` may take a minute: without an end to the one before, ten of them ran side by side.
    it('pressed again and again, one silent program runs once at a time, not once for each press', async () => {
        const home = mkdtempSync(join(tmpdir(), 'genie-1769-'));
        let running = 0, most = 0, started = 0;
        setExecRoute({
            exec: (binary, args, options) => {
                if (!/codex/.test([binary, ...args].join(' '))) return Promise.reject(Object.assign(new Error(`spawn ${binary} ENOENT`), { code: 'ENOENT' }));
                if (options?.signal?.aborted) return Promise.reject(Object.assign(new Error('ended'), { code: 'ABORT_ERR' }));
                running += 1; started += 1; most = Math.max(most, running);
                return new Promise((_, reject) => {
                    const end = (code: string) => { clearTimeout(timer); running -= 1; reject(Object.assign(new Error(code), { code })); };
                    const timer = setTimeout(() => end('ETIMEDOUT'), options?.timeoutMs ?? 20_000);
                    options?.signal?.addEventListener('abort', () => end('ABORT_ERR'), { once: true });
                });
            },
            stream: () => ({ stop: () => {} }),
        });
        try {
            const book = new ProviderHealthBook(async (provider, _own, signal) => { await execFileRunner('codex', ['--version'], { timeoutMs: 60_000, ...(signal ? { signal } : {}) }).catch(() => null); return { ...silent, provider }; });
            const tc = nativeFeatureToolchain({
                home, providerHealth: book, busy: () => {}, activity: async () => ({ agents: [], processes: [], services: [] }) as never, download: async () => { throw new Error('offline'); },
            });
            for (let i = 0; i < 5; i++) expect(await tc.checkTool!('codex')).toBeNull();
            expect({ most, running, started: started >= 5 }).toEqual({ most: 1, running: 1, started: true });
            // The health check's own question ends the same way.
            void book.refresh('claude');
            await Promise.resolve();
            const before = running;
            book.askAnew('claude');
            expect(running).toBe(before - 1);
        } finally { setExecRoute(null); rmSync(home, { recursive: true, force: true }); }
    }, 60_000);

    // Genie looks after its Composer by itself, half a minute after its start: that says nothing of Codex, which was then asked for a second minute.
    it.skipIf(process.platform === 'darwin')('one that is silent is asked once, also when Genie saw to its Composer meanwhile', async () => {
        const home = mkdtempSync(join(tmpdir(), 'genie-1769-')), answers: Array<(h: ProviderHealth) => void> = [];
        try {
            const tc = nativeFeatureToolchain({
                home, providerHealth: new ProviderHealthBook((provider) => new Promise((r) => { answers.push((h) => r({ ...h, provider })); })), busy: () => {},
                activity: async () => ({ agents: [], processes: [], services: [] }) as never, download: async () => { throw new Error('offline'); },
            });
            const row = tc.probeTool!('codex');
            await vi.waitFor(() => expect(answers).toHaveLength(1), 20_000);
            await tc.composer!.pass!().catch(() => null);
            answers[0]!(silent);
            const said = await Promise.race([row, vi.waitFor(() => { if (answers.length < 2) throw new Error('not yet'); return 'asked again'; }, 20_000)]);
            expect(said).toMatchObject({ tool: 'codex', installed: null, unanswered: true });
        } finally { rmSync(home, { recursive: true, force: true }); }
    }, 60_000);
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
