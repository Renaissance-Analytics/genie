import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseCommandLine } from '@particle-academy/fancy-term-host';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { realProgramPorts } from '../src/main/session-host.js';
import { startSpawnHost } from '../src/main/spawn-host-client.js';
import { takeOverLaunch, type TakeOverLaunchPorts } from '../src/main/take-over-launch.js';
import { TerminalHost } from '../src/main/terminal-host.js';

/**
 * TAKE OVER AND NPM'S BATCH FILE (Tynn #1303). npm puts `claude.cmd` and `codex.cmd` on PATH, and Windows hands a batch file's
 * arguments to cmd, which reads `&` and `%` in a folder's name as its own: such a start is refused, so with a user name that holds
 * one, Take Over left out the settings Genie starts Claude Code with. The program BEHIND the batch file is started instead, as a
 * session's driver does.
 */
const HOME = 'C:/Users/a&b %x%'.replaceAll('/', '\\');
const NPM = `${HOME}\\AppData\\Roaming\\npm`;
/** What npm writes for a package's program (cmd-shim): `%_prog%` is the node beside it, or the one on PATH. */
const shim = (target: string): string => [
    '@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', '',
    'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ') ELSE (', '  SET "_prog=node"', '  SET PATHEXT=%PATHEXT:;.JS;=;%', ')', '',
    `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${target}" %*`, '',
].join('\r\n');
/** npm's for a package whose program is an .exe. */
const exeShim = (target: string): string => ['@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', `"%dp0%\\${target}"   %*`, ''].join('\r\n');

const machine = (files: Record<string, string>, platform: NodeJS.Platform = 'win32') => ({
    platform, env: { PATH: `${NPM};C:\\node`, SystemRoot: 'C:\\Windows' },
    isFile: (path: string) => path in files, readText: (path: string) => files[path] ?? '',
});
let temporary: string, place: string;
beforeEach(() => { temporary = mkdtempSync(join(tmpdir(), 'batch-')); place = join(temporary, 'a&b %x%'); });
afterEach(() => { rmSync(temporary, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
/** The words Take Over's command line is for the terminal, with SETTINGS for the settings file in `place`. */
const SETTINGS = '(the settings file)';
const started = async (provider: 'claude' | 'codex', configured: string | undefined, lookup: TakeOverLaunchPorts['lookup'], more: Partial<TakeOverLaunchPorts> = {}) => {
    const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider, name: 'fixture' });
    const launch = await takeOverLaunch(record, { configured: () => configured, lookup, tynn: async () => ({ server: null, why: null }), places: [place], restrict: async () => {}, ...more });
    if (!launch.ok) throw new Error(launch.reason);
    const { command: program, args } = parseCommandLine(launch.command);
    return [program, ...args].map((word) => (word.startsWith(place) && existsSync(word) ? SETTINGS : word));
};

/** A Linux or macOS machine with these programs on its PATH. */
const unix = (...programs: string[]): TakeOverLaunchPorts['lookup'] => ({ platform: 'linux', env: { PATH: '/usr/local/bin:/usr/bin' }, isFile: (path) => programs.includes(path), readText: () => '' });

describe('what Take Over starts on Windows, and with what', () => {
    it('npm’s claude, an .exe behind the batch file: that .exe, with the settings, whatever the folder is called', async () => {
        const exe = `${NPM}\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`;
        const ports = machine({ [`${NPM}\\claude.cmd`]: exeShim('node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe'), [exe]: '' });
        expect(await started('claude', undefined, ports)).toEqual([exe, '--settings', SETTINGS]);
    });

    it('a script behind it: the node the batch file would take, the one beside it first', async () => {
        const script = `${NPM}\\node_modules\\@anthropic-ai\\claude-code\\cli.js`;
        const files = { [`${NPM}\\claude.cmd`]: shim('node_modules\\@anthropic-ai\\claude-code\\cli.js'), [script]: '', 'C:\\node\\node.exe': '' };
        expect(await started('claude', undefined, machine(files))).toEqual(['C:\\node\\node.exe', script, '--settings', SETTINGS]);
        expect((await started('claude', undefined, machine({ ...files, [`${NPM}\\node.exe`]: '' })))[0]).toBe(`${NPM}\\node.exe`);
    });

    it('the program Genie found or the person chose is one word, a space in its path or not', async () => {
        const own = `${HOME}\\.local\\bin\\claude.exe`;
        expect(await started('claude', own, machine({ [own]: '' }))).toEqual([own, '--settings', SETTINGS]);
    });

    it('with the person’s settings only: said before the files, so each file keeps its option, whatever the program is and is called', async () => {
        const own = `${HOME}\\my tools\\claude.exe`, script = `${NPM}\\node_modules\\@anthropic-ai\\claude-code\\cli.js`, ONLY = ['--setting-sources', 'user', '--settings', SETTINGS];
        expect(await started('claude', own, machine({ [own]: '' }), { ownSettingsOnly: true })).toEqual([own, ...ONLY]);
        // A node and its script: two words.
        expect(await started('claude', undefined, machine({ [`${NPM}\\claude.cmd`]: shim('node_modules\\@anthropic-ai\\claude-code\\cli.js'), [script]: '', 'C:\\node\\node.exe': '' }), { ownSettingsOnly: true })).toEqual(['C:\\node\\node.exe', script, ...ONLY]);
        // The list of servers takes every word after it: it stays last.
        expect(await started('claude', '/opt/my tools/claude', machine({}, 'linux'), { ownSettingsOnly: true, genie: () => 'http://127.0.0.1:9/mcp' })).toEqual(['/opt/my tools/claude', ...ONLY, '--mcp-config', SETTINGS]);
        expect(await started('codex', undefined, unix('/usr/bin/codex'), { ownSettingsOnly: true })).toEqual(['codex']);
    });

    it.each([
        ['a batch file nothing can be read from', { [`${NPM}\\claude.cmd`]: '@echo off\r\nsomething %*' }],
        ['its program is not there', { [`${NPM}\\claude.cmd`]: exeShim('node_modules\\gone.exe') }],
    ])('%s: it is started as it was, with the settings from a folder it can be given', async (_what, files) => {
        await expect(started('claude', undefined, machine(files))).rejects.toThrow(/has a character that cannot be given to/);
        place = join(temporary, 'plain');
        expect(await started('claude', undefined, machine(files))).toEqual(['claude', '--settings', SETTINGS]);
    });

    it('a script, and no node: it is not opened, and says what is missing (Tynn #1767)', async () => {
        await expect(started('claude', undefined, machine({ [`${NPM}\\claude.cmd`]: shim('cli.js'), [`${NPM}\\cli.js`]: '' }))).rejects.toThrow('Claude Code needs Node.js, and Genie found none on this computer.');
        expect(existsSync(place)).toBe(false);
    });

    it('elsewhere there is no batch file: the name, or the path, as it is', async () => {
        expect(await started('codex', undefined, unix('/usr/bin/codex'))).toEqual(['codex']);
        expect(await started('codex', '/home/a person/bin/codex', machine({}, 'linux'))).toEqual(['/home/a person/bin/codex']);
    });

    it.each(['claude', 'codex'] as const)('elsewhere, with no %s on the machine: it is not opened, and says so in the words Windows has', async (provider) => {
        await expect(started(provider, undefined, unix('/usr/bin/other'))).rejects.toThrow(`Take Over did not open: "${provider}" was not found on this machine's PATH, so nothing was started.`);
        expect(existsSync(place)).toBe(false);
        expect((await started(provider, undefined, unix(`/usr/local/bin/${provider}`)))[0]).toBe(provider);
    });

    it('wired: genie-host asks it for Take Over', () => {
        expect(readFileSync('src/main/genie-host.ts', 'utf8')).toMatch(/launchFor: [(]record, caller, ownSettingsOnly[)] => takeOverLaunch[(]record, [{][^}]*lookup: realProgramPorts[(]process[.]env[)]/);
    });
});

describe.runIf(process.platform === 'win32')('for real, in a folder whose name holds & and %', () => {
    it('npm’s batch file for a script: the script is given the settings path whole, in the workspace’s folder', async () => {
        const root = mkdtempSync(join(tmpdir(), 'take-over-')), home = join(root, 'a&b %PATH%'), npm = join(home, 'npm'), workspace = join(home, 'work & play');
        const client = startSpawnHost({ entry: resolve('src/main/spawn-host.ts'), execArgv: ['--import', 'tsx'] });
        try {
            mkdirSync(join(npm, 'pkg'), { recursive: true });
            mkdirSync(workspace);
            writeFileSync(join(npm, 'claude.cmd'), shim('pkg\\cli.cjs'));
            writeFileSync(join(npm, 'pkg', 'cli.cjs'), `require('fs').writeFileSync('told.json', JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }));`);
            const env = { ...process.env, PATH: `${npm};${process.env['PATH'] ?? process.env['Path'] ?? ''}` };
            const told = join(workspace, 'told.json');
            place = join(home, '.genie');
            const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'fixture' });
            const launch = await takeOverLaunch(record, { configured: () => undefined, lookup: realProgramPorts(env), tynn: async () => ({ server: null, why: null }), places: [place], restrict: async () => {} });
            if (!launch.ok) throw new Error(launch.reason);
            const command = launch.command;
            const opened = await new TerminalHost(client.ptyPort()).openReady({ workspaceId: 'w', cwd: workspace, command });
            expect(opened.pid).toBeGreaterThan(0);
            for (const end = Date.now() + 20_000; Date.now() < end && !existsSync(told);) await new Promise((r) => setTimeout(r, 50));
            await new Promise((r) => setTimeout(r, 200));
            const said = JSON.parse(readFileSync(told, 'utf8')) as { args: string[]; cwd: string };
            expect(said).toEqual({ args: ['--settings', expect.any(String)], cwd: workspace });
            expect(said.args[1]!.startsWith(place) && existsSync(said.args[1]!), said.args[1]).toBe(true);
        } finally {
            await client.stop();
            rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
        }
    }, 60_000);
});
