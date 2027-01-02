import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { readAccountIdentity } from '../src/main/account-identity.js';
import { LoginHost, statusCommandFor } from '../src/main/login-host.js';
import type { ProviderHealthPorts } from '../src/main/provider-health.js';
import { takeOverLaunch } from '../src/main/take-over-launch.js';

/**
 * A PROVIDER WHOSE FILE IS A SCRIPT (Tynn #1730). pnpm's and other wrappers hide a `codex.js`, and Genie passes that file's own path.
 * Windows does not run a script by its name: it asks which app opens it, or gives a .js to its own script host. The node a wrapper
 * would take starts it, in the sign-in window, in the check after it, where a held sign-in is looked at and in Take Over.
 */
const HOME = 'C:/Users/a&b %x% c'.replaceAll('/', '\\');
const NODE = 'C:\\node\\node.exe';
const script = `${HOME}\\pnpm\\global\\@openai\\codex\\bin\\codex.js`;
const machine = (files: Record<string, string>, platform: NodeJS.Platform = 'win32') => ({
    platform, env: { PATH: 'C:\\npm;C:\\node', SystemRoot: 'C:\\Windows' } as Record<string, string>,
    isFile: (path: string) => path in files, readText: (path: string) => files[path] ?? '',
});
const withNode = (file: string) => machine({ [file]: '', [NODE]: '' });

let scratch: string;
beforeEach(() => { scratch = mkdtempSync(join(tmpdir(), 'script-start-')); });
afterEach(() => { rmSync(scratch, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });

/** One whole sign-in: what its window starts, and what is asked once that has ended. */
async function signIn(binary: string | null, lookup: ReturnType<typeof machine>) {
    const opened: Array<{ command?: string; shell?: boolean }> = [], asked: unknown[] = [];
    let exit: (id: string) => void = () => {};
    const logins = new LoginHost({
        terminals: { open: (o: { command?: string; shell?: boolean }) => { opened.push(o); return { id: 't1', pid: 1, shell: '' }; }, onExit: (l: (id: string) => void) => { exit = l; return () => {}; }, close: () => true } as never,
        openWindow: () => {}, onSignedIn: () => {}, scratch: () => scratch, binaryFor: () => binary, lookup,
        runStatus: async (run) => { asked.push(run); return 1; },
    });
    const said = logins.start('codex');
    exit('t1');
    await new Promise((r) => setTimeout(r, 5));
    return { said, opened: opened.map(({ command, shell }) => ({ command, shell: shell === true })), asked };
}

describe('Codex as a script, on Windows', () => {
    it.each(['.js', '.mjs', '.cjs'])('a %s: the sign-in window and the check after it start node with it, and no shell', async (end) => {
        const file = script.replace(/[.]js$/, end), r = await signIn(file, withNode(file));
        expect(r.said).toMatchObject({ ok: true });
        expect(r.opened).toEqual([{ command: `${NODE} "${file}" login`, shell: false }]);
        expect(r.asked).toEqual([{ file: NODE, args: [file, 'login', 'status'], shell: false }]);
    });

    it('where a held sign-in is looked at: the same', () => {
        expect(statusCommandFor('codex', script, withNode(script))).toEqual({ file: NODE, args: [script, 'login', 'status'], shell: false });
    });

    it('with no Node to start it: refused in words, and nothing is handed to Windows', async () => {
        const r = await signIn(script, machine({ [script]: '' }));
        expect(r.said).toEqual({ ok: false, reason: `The Codex login could not start: Codex needs Node.js, and Genie found none on this computer. Install Node.js, then try again.`, needs: 'node' });
        expect([r.opened, r.asked]).toEqual([[], []]);
        expect(statusCommandFor('codex', script, machine({ [script]: '' }))).toBeNull();
    });

    /** What `npm install -g` leaves: its batch file beside the package, which takes the node beside it or the one on PATH. */
    const npm = `${HOME}\\npm`, npms = `${npm}\\node_modules\\@openai\\codex\\bin\\codex.js`;
    const shim = ['@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', '', 'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ') ELSE (', '  SET "_prog=node"', '  SET PATHEXT=%PATHEXT:;.JS;=;%', ')', '', 'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*', ''].join('\r\n');
    const npmMachine = (more: Record<string, string> = {}) => { const m = machine({ [`${npm}\\codex.cmd`]: shim, [npms]: '', ...more }); return { ...m, env: { ...m.env, PATH: `${npm};${m.env['PATH']}` } }; };
    const MISSING = 'Codex needs Node.js, and Genie found none on this computer. Install Node.js, then try again.';

    it('npm’s own codex and no Node.js: the sign-in is refused and leads to it, and no terminal opens on cmd’s words', async () => {
        const r = await signIn(null, npmMachine());
        expect(r.said).toEqual({ ok: false, reason: `The Codex login could not start: ${MISSING}`, needs: 'node' });
        expect([r.opened, r.asked]).toEqual([[], []]);
    });
    it('npm’s own codex and no Node.js: Take Over too; with one, on PATH or beside it, it opens', async () => {
        const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'codex', name: 'fixture' });
        const launch = (lookup: ReturnType<typeof machine>) => takeOverLaunch(record, { configured: () => undefined, lookup, tynn: async () => ({ server: null, why: null }), places: [scratch], restrict: async () => {} });
        expect(await launch(npmMachine())).toEqual({ ok: false, reason: `Take Over did not open: ${MISSING}`, needs: 'node' });
        expect(await launch(npmMachine({ [NODE]: '' }))).toMatchObject({ ok: true, command: `${NODE} "${npms}"` });
        expect(await launch(npmMachine({ [`${npm}\\node.exe`]: '' }))).toMatchObject({ ok: true, command: `"${npm}\\node.exe" "${npms}"` });
    });

    it('a file Genie does not know how to start: refused in words', async () => {
        const file = 'C:\\tools\\codex.ps1', r = await signIn(file, withNode(file));
        expect(r.said).toEqual({ ok: false, reason: `The Codex login could not start: Genie does not know how to start ${file}. Choose Codex’s own program.` });
        expect(r.opened).toEqual([]);
    });

    it('Take Over: the node and the script; refused in the same words without one', async () => {
        const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'codex', name: 'fixture' });
        const launch = (lookup: ReturnType<typeof machine>) => takeOverLaunch(record, { configured: () => script, lookup, tynn: async () => ({ server: null, why: null }), places: [scratch], restrict: async () => {} });
        expect(await launch(withNode(script))).toMatchObject({ ok: true, command: `${NODE} "${script}"` });
        expect(await launch(machine({ [script]: '' }))).toEqual({ ok: false, reason: `Take Over did not open: Codex needs Node.js, and Genie found none on this computer. Install Node.js, then try again.`, needs: 'node' });
    });

    it('who is signed in is read from the file Genie found, not from another copy on PATH', async () => {
        const ran: Array<[string, readonly string[]]> = [];
        const wrapper = 'C:\\npm\\codex.cmd', script = 'D:\\pnpm store\\@openai\\codex\\bin\\codex.js';
        const files: Record<string, string> = { [wrapper]: `@echo off\r\n"C:\\node\\node.exe" "${script}" %*\r\n`, [script]: '', [NODE]: '' };
        const ports = {
            ...machine(files), arch: 'x64', now: () => 5, chosen: () => null, readHead: () => new Uint8Array(), realpath: (p: string) => p,
            run: async (file: string, args: readonly string[]) => { ran.push([file, args]); return { exitCode: 0, stdout: '' }; },
        } as unknown as ProviderHealthPorts;
        await readAccountIdentity({ provider: 'codex' } as never, ports);
        expect(ran).toEqual([[NODE, [script, 'app-server', '--listen', 'stdio://']]]);
    });
});

describe('CONTROL: everything else starts as it did', () => {
    it('an .exe, whatever its folder is called', async () => {
        const file = `${HOME}\\codex.exe`, r = await signIn(file, withNode(file));
        expect(r.opened).toEqual([{ command: `"${file}" login`, shell: false }]);
        expect(r.asked).toEqual([{ file, args: ['login', 'status'], shell: false }]);
    });
    it('a batch file nothing can be read from, and no file at all: through cmd', async () => {
        const file = 'C:\\my tools\\codex.cmd', r = await signIn(file, withNode(file));
        expect(r.opened).toEqual([{ command: `"${file}" login`, shell: true }]);
        expect(r.asked).toEqual([{ file: `"${file}" login status`, args: [], shell: true }]);
        expect((await signIn(null, machine({}))).opened).toEqual([{ command: 'codex login', shell: true }]);
    });
    it('Linux and macOS: through the person’s shell, a script too; & and % in a folder’s name are only its name', async () => {
        const file = '/home/x/a&b %x% c/codex.js', r = await signIn(file, machine({ [file]: '' }, 'linux'));
        expect(r.opened).toEqual([{ command: `"${file}" login`, shell: true }]);
        expect(r.asked).toEqual([{ file: `"${file}" login status`, args: [], shell: true }]);
    });
});
