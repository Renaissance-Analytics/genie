import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseCommandLine } from '@particle-academy/fancy-term-host';
import { describe, expect, it } from 'vitest';
import { terminalCommand } from '../src/core/provider-program.js';
import { withClaudeLaunchSettings } from '../src/main/claude-launch-settings.js';
import { realProgramPorts } from '../src/main/session-host.js';
import { startSpawnHost } from '../src/main/spawn-host-client.js';
import { TerminalHost } from '../src/main/terminal-host.js';

/**
 * TAKE OVER AND NPM'S BATCH FILE (Tynn #1303). npm puts `claude.cmd` and `codex.cmd` on PATH, and Windows hands a batch file's
 * arguments to cmd, which reads `&` and `%` in a folder's name as its own: such a start is refused, so with a user name that holds
 * one, Take Over left out the settings Genie starts Claude Code with. The program BEHIND the batch file is started instead, as a
 * session's driver does.
 */
const HOME = 'C:/Users/a&b %x%'.replaceAll('/', '\\');
const NPM = `${HOME}\\AppData\\Roaming\\npm`;
const SETTINGS = `${HOME}\\.genie\\settings.json`;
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
const started = (command: string) => { const { command: program, args } = parseCommandLine(withClaudeLaunchSettings(command, SETTINGS)); return [program, ...args]; };

describe('what Take Over starts on Windows, and with what', () => {
    it('npm’s claude, an .exe behind the batch file: that .exe, with the settings, whatever the folder is called', () => {
        const exe = `${NPM}\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`;
        const ports = machine({ [`${NPM}\\claude.cmd`]: exeShim('node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe'), [exe]: '' });
        expect(started(terminalCommand('claude', undefined, ports))).toEqual([exe, '--settings', SETTINGS]);
    });

    it('a script behind it: the node the batch file would take, the one beside it first', () => {
        const script = `${NPM}\\node_modules\\@anthropic-ai\\claude-code\\cli.js`;
        const files = { [`${NPM}\\claude.cmd`]: shim('node_modules\\@anthropic-ai\\claude-code\\cli.js'), [script]: '', 'C:\\node\\node.exe': '' };
        expect(started(terminalCommand('claude', undefined, machine(files)))).toEqual(['C:\\node\\node.exe', script, '--settings', SETTINGS]);
        expect(started(terminalCommand('claude', undefined, machine({ ...files, [`${NPM}\\node.exe`]: '' })))[0]).toBe(`${NPM}\\node.exe`);
    });

    it('the program Genie found or the person chose is one word, a space in its path or not', () => {
        const own = `${HOME}\\.local\\bin\\claude.exe`;
        expect(started(terminalCommand('claude', own, machine({ [own]: '' })))).toEqual([own, '--settings', SETTINGS]);
    });

    it.each([
        ['a batch file nothing can be read from', { [`${NPM}\\claude.cmd`]: '@echo off\r\nsomething %*' }],
        ['its program is not there', { [`${NPM}\\claude.cmd`]: exeShim('node_modules\\gone.exe') }],
        ['a script, and no node', { [`${NPM}\\claude.cmd`]: shim('cli.js'), [`${NPM}\\cli.js`]: '' }],
    ])('%s: it is started as it was, without the settings it could not be given', (_what, files) => {
        expect(started(terminalCommand('claude', undefined, machine(files)))).toEqual(['claude']);
    });

    it('elsewhere there is no batch file: the name, or the path, as it is', () => {
        expect(terminalCommand('codex', undefined, machine({}, 'linux'))).toBe('codex');
        expect(terminalCommand('codex', '/home/a person/bin/codex', machine({}, 'linux'))).toBe('"/home/a person/bin/codex"');
    });

    it('wired: genie-host asks it for Take Over', () => {
        expect(readFileSync('src/main/genie-host.ts', 'utf8')).toContain('tuiFor: (record) => terminalCommand(record.provider, providerBinary(record.provider), realProgramPorts(process.env))');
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
            const settings = join(home, '.genie', 'settings.json'), told = join(workspace, 'told.json');
            const command = withClaudeLaunchSettings(terminalCommand('claude', undefined, realProgramPorts(env)), settings);
            const opened = await new TerminalHost(client.ptyPort()).openReady({ workspaceId: 'w', cwd: workspace, command });
            expect(opened.pid).toBeGreaterThan(0);
            for (const end = Date.now() + 20_000; Date.now() < end && !existsSync(told);) await new Promise((r) => setTimeout(r, 50));
            await new Promise((r) => setTimeout(r, 200));
            expect(JSON.parse(readFileSync(told, 'utf8'))).toEqual({ args: ['--settings', settings], cwd: workspace });
        } finally {
            await client.stop();
            rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
        }
    }, 60_000);
});
