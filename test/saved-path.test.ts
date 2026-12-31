import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { providerOnPath } from '../src/core/provider-program.js';
import type { SessionDriverFactory } from '../src/core/session.js';
import { checkProviderHealth, realProviderHealthPorts, type ProviderHealthPorts } from '../src/main/provider-health.js';
import { SAVED_PATH_EVERY_MS, SAVED_PATH_LIMIT_MS, SavedPath } from '../src/main/saved-path.js';
import { SessionEngineServer } from '../src/main/session-engine-server.js';
import { listModelsOptionsFor, providerBinary, realDriverFor, SessionHost, type DriverFor } from '../src/main/session-host.js';
import { execFileRunner } from '../src/main/toolchain-runner.js';
import { until } from './helpers/until.js';

/**
 * A CLI INSTALLED WHILE GENIE'S HOST RUNS (a customer's Claude Code "keeps showing as not installed"): the host kept the PATH it
 * began with, so what npm, Scoop or winget added since was never seen. When a CLI is found nowhere, and only then, the PATH
 * Windows has saved is read again, and the agents start on that same PATH.
 */

const NPM = 'C:\\Users\\someone\\AppData\\Roaming\\npm';
const SHIM = '@ECHO off\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n)\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n';
const TARGET = win32.join(NPM, 'node_modules\\@openai\\codex\\bin\\codex.js');

/** A Windows machine: its files, the PATH it has saved, and this process's own. */
function machine(over: { saved?: string; files?: Record<string, string>; reads?: () => Promise<void> } = {}) {
    const files: Record<string, string> = { [win32.join(NPM, 'codex.cmd')]: SHIM, [TARGET]: '#!/usr/bin/env node', ...over.files };
    const env: Record<string, string | undefined> = { PATH: 'C:\\Windows', PATHEXT: '.COM;.EXE;.BAT;.CMD', USERPROFILE: 'C:\\Users\\someone', LOCALAPPDATA: 'C:\\Users\\someone\\AppData\\Local' };
    const asked: { binary: string; timeoutMs: number | undefined }[] = [];
    let clock = 1_000_000;
    const ports: ProviderHealthPorts = {
        platform: 'win32', arch: 'x64', env, now: () => clock, chosen: () => null, realpath: (p) => p,
        isFile: (p) => p in files, readText: (p) => files[p] ?? '', readHead: (p) => (p in files ? new TextEncoder().encode(files[p]) : null),
        run: async (_binary, args) => ({ exitCode: 0, stdout: args.join(' ').includes('--version') ? 'codex-cli 0.171.0' : 'Logged in' }),
    };
    const saved = new SavedPath({
        platform: 'win32', now: () => clock,
        env: { get: (name) => env[name], set: (name, value) => { env[name] = value; } },
        run: async (binary, _args, options) => { asked.push({ binary, timeoutMs: options?.timeoutMs }); await over.reads?.(); return { exitCode: 0, stdout: `C:\\Windows\r\n${over.saved ?? NPM}\r\n` }; },
    });
    const check = () => saved.check(() => checkProviderHealth('codex', ports), (h) => h.fault === 'missing');
    return { env, ports, asked, saved, check, later: (ms: number) => { clock += ms; } };
}

describe('the PATH Windows has saved', () => {
    it('finds a CLI installed since Genie started, and agents look for it on the same PATH', async () => {
        const m = machine();
        expect((await checkProviderHealth('codex', m.ports)).fault).toBe('missing');
        const found = await m.check();
        expect(found).toMatchObject({ installed: true, version: '0.171.0', fault: null });
        expect(m.env['PATH']).toBe(`C:\\Windows;${NPM}`);
        // The driver's own search, and what the model list is asked of: this environment, not one of the check's own.
        expect(providerOnPath('codex', m.ports)).toBe(win32.join(NPM, 'codex.cmd'));
        expect(listModelsOptionsFor('codex', m.env, { execPath: 'C:\\genie\\node.exe', electron: false }, m.ports).binary).toBeUndefined();
    });

    it('is not read for a CLI that is there (control)', async () => {
        const m = machine();
        m.env['PATH'] = NPM;
        expect((await m.check()).installed).toBe(true);
        expect(m.asked).toEqual([]);
    });

    it('is read once for looks close together, and again later; each read has a limit', async () => {
        const m = machine({ saved: 'C:\\Elsewhere' });
        for (let i = 0; i < 5; i++) expect((await m.check()).fault).toBe('missing');
        expect(m.asked).toEqual([{ binary: 'powershell.exe', timeoutMs: SAVED_PATH_LIMIT_MS }]);
        m.later(SAVED_PATH_EVERY_MS);
        await m.check();
        expect(m.asked).toHaveLength(2);
    });

    it('two CLIs looked for at once wait for one read, and both see it', async () => {
        const m = machine({ reads: () => new Promise((r) => setTimeout(r, 20)) });
        const [a, b] = await Promise.all([m.check(), m.check()]);
        expect([a.installed, b.installed]).toEqual([true, true]);
        expect(m.asked).toHaveLength(1);
    });

    it('is a thing of Windows: elsewhere nothing is run', async () => {
        const ran: string[] = [];
        const saved = new SavedPath({ platform: 'linux', now: () => 1, env: { get: () => '/usr/bin', set: () => {} }, run: async (binary) => { ran.push(binary); return { exitCode: 0, stdout: '' }; } });
        expect(await saved.check(async () => 'missing', () => true)).toBe('missing');
        expect(ran).toEqual([]);
    });
});

/**
 * ONE IN THE FOLDER THE INSTALLERS WRITE (`~/.local/bin`), WHICH THE HOST'S PATH LACKS: npm with that prefix, or a script of the
 * person's. Linux adds that folder to a PATH at the next sign-in, so "Genie found no `claude` program" was said with one there,
 * and Install refused, as it is not Genie's.
 */
describe('a CLI in the folder the installers write, and no other', () => {
    const PLACE = '/home/dev/.local/bin/claude', LINKED = '/home/dev/.local/lib/node_modules/@anthropic-ai/claude-code/cli.js';
    const linux = (files: Record<string, string>, links: Record<string, string> = {}, path = '/usr/bin') => {
        const real = (p: string) => links[p] ?? p;
        const ran: string[] = [];
        const ports: ProviderHealthPorts = {
            platform: 'linux', arch: 'x64', env: { PATH: path, HOME: '/home/dev' }, now: () => 1, chosen: () => null, realpath: real, linkTarget: (p) => links[p] ?? null,
            isFile: (p) => real(p) in files, readText: (p) => files[real(p)] ?? '', readHead: (p) => (real(p) in files ? new TextEncoder().encode(files[real(p)]) : null),
            run: async (binary) => { ran.push(binary); return { exitCode: 0, stdout: '2.1.300 (Claude Code)' }; },
        };
        return { ports, ran };
    };

    it.each([
        ['a script of the person’s', { [PLACE]: '#!/bin/sh\n' }, {}],
        ['npm’s link', { [LINKED]: '#!/usr/bin/env node\n' }, { [PLACE]: LINKED }],
    ])('%s is found where the PATH lacks that folder, and an agent runs that file', async (_name, files, links) => {
        const m = linux(files, links);
        expect(await checkProviderHealth('claude', m.ports)).toMatchObject({ installed: true, version: '2.1.300', fault: null, occupied: PLACE });
        expect(new Set(m.ran)).toEqual(new Set([PLACE]));
        expect(providerBinary('claude', m.ports.env, m.ports)).toBe(PLACE);
    });

    it('one the PATH has still comes first, and with neither it is not installed (control)', async () => {
        const both = linux({ [PLACE]: '#!/bin/sh\n', '/usr/bin/claude': '#!/bin/sh\n' });
        await checkProviderHealth('claude', both.ports);
        expect(new Set(both.ran)).toEqual(new Set(['/usr/bin/claude']));
        expect(providerBinary('claude', both.ports.env, both.ports)).toBeUndefined();
        expect((await checkProviderHealth('claude', linux({}).ports)).fault).toBe('missing');
    });

    it.skipIf(process.platform === 'win32')('with real files: the check runs it', async () => {
        const home = mkdtempSync(join(tmpdir(), 'local-bin-')), place = join(home, '.local', 'bin', 'claude');
        mkdirSync(join(place, '..'), { recursive: true });
        writeFileSync(place, '#!/bin/sh\necho "2.1.300 (Claude Code)"\n');
        chmodSync(place, 0o755);
        const env = { HOME: home, PATH: '/nowhere' };
        expect(await checkProviderHealth('claude', realProviderHealthPorts(execFileRunner, env))).toMatchObject({ installed: true, version: '2.1.300' });
        expect(providerBinary('claude', env)).toBe(place);
        rmSync(home, { recursive: true, force: true });
    });
});

describe('an agent that starts', () => {
    it('waits for that look before its provider is started', async () => {
        const order: string[] = [];
        const home = mkdtempSync(join(tmpdir(), 'saved-path-'));
        const driverFor: DriverFor = () => {
            order.push('provider');
            const factory: SessionDriverFactory = () => ({ start: () => {}, prompt: () => {}, kill: () => {}, get cliSessionId() { return null; } });
            return factory;
        };
        const server = new SessionEngineServer({ token: 'a'.repeat(64), build: 'test', providerReady: async (provider) => { await new Promise((r) => setTimeout(r, 20)); order.push(`looked for ${provider}`); } });
        const host = new SessionHost({ userData: home, driverFor, processTree: { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) }, ...server.hostOptions() });
        server.attach(host);
        const agent = agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'codex', name: 'atlas' });
        expect(host.start(agent, home)).toEqual({ ok: true });
        await until(() => order.includes('provider'));
        expect(order).toEqual(['looked for codex', 'provider']);
        await host.stopAll();
        rmSync(home, { recursive: true, force: true });
    });

    it('genie-host looks with the one SavedPath, for both checks and for each start', () => {
        const src = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
        expect(src.match(/new SavedPath\(/g)).toHaveLength(1);
        expect(src.match(/checkProviderHealth\(/g)).toHaveLength(1);
        expect(src).toMatch(/const measureProvider = .*savedPath\.check\(\(\) => checkProviderHealth\(/);
        expect(src).toMatch(/providerReady: /);
        // Found by a start: its row and its agents' health are read again. Every other tool is looked for on it too.
        expect(src).toMatch(/void providerHealth\.refresh\(provider\);\s+hostFeatures\?\.toolFound\(/);
        expect(src).toMatch(/nativeFeatureToolchain\(\{[^}]*providerHealth, savedPath,/);
        const native = readFileSync(new URL('../src/main/feature-native-toolchain.ts', import.meta.url), 'utf8');
        // One reader of a row, for a look at all of them and for one tool (Tynn #984).
        expect(native.match(/onSavedPath\(\(\) => probeTool/g)).toHaveLength(1);
        // The look at all of them, the check of all and one tool by itself read it, and nothing else does (Tynn #1769).
        expect(native.match(/\browOf\(.*?\)/g)).toEqual(['rowOf(name, latest, signal)', 'rowOf(name, newest.fully)']);
        expect(native.match(/\browOrWhy\(.*?\)/g)).toEqual(['rowOrWhy(name, newest.soon, signal)', 'rowOrWhy(name, newest.fully, signal)']);
    });
});

/** The real thing, only where a job says it may write the machine's saved PATH: a test VM. */
describe.skipIf(process.platform !== 'win32' || process.env['GENIE_TEST_SAVED_PATH'] !== '1')('on a real Windows', () => {
    it('how long a start waits for a CLI that is really not there: the first, and one after it', async () => {
        const took: number[] = [];
        for (let i = 0; i < 3; i++) {
            const saved = new SavedPath({ platform: 'win32', now: Date.now, env: { get: () => process.env['PATH'], set: () => {} }, run: execFileRunner });
            for (let look = 0; look < 2; look++) {
                const at = performance.now();
                await saved.check(() => null, () => true);
                took.push(Math.round(performance.now() - at));
            }
        }
        console.log(`FACT a start waits, first and next look, three times: ${took.join(' ')} ms`);
        expect(Math.max(...took)).toBeLessThan(SAVED_PATH_LIMIT_MS + 2_000);
        expect(Math.max(took[1]!, took[3]!, took[5]!)).toBeLessThan(50);
    }, 60_000);

    it('a CLI whose folder is only in the saved PATH is found, and the real driver starts it on that PATH', async () => {
        const home = mkdtempSync(join(tmpdir(), 'saved-path-real-')), bin = join(home, 'bin'), said = join(home, 'said.json');
        const script = join(bin, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
        mkdirSync(join(script, '..'), { recursive: true });
        writeFileSync(join(bin, 'codex.cmd'), SHIM.replace('@ECHO off\r\n', '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n'));
        writeFileSync(script, `if (process.argv.includes('--version')) { console.log('codex-cli 0.171.0'); process.exit(0); }\nif (process.argv.includes('status')) process.exit(0);\nrequire('node:fs').writeFileSync(${JSON.stringify(said)}, JSON.stringify({ path: process.env.PATH, argv: process.argv }));\n`);
        const ps = (command: string) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', env: { ...process.env, ADD: bin } }).trim();
        const was = ps("[Environment]::GetEnvironmentVariable('Path','User')"), own = process.env['PATH'];
        try {
            ps("[Environment]::SetEnvironmentVariable('Path', ([Environment]::GetEnvironmentVariable('Path','User') + ';' + $env:ADD), 'User')");
            const ports = realProviderHealthPorts(execFileRunner);
            expect((await checkProviderHealth('codex', ports)).fault).toBe('missing');
            const saved = new SavedPath({ platform: 'win32', now: Date.now, env: { get: (n) => process.env[n], set: (n, v) => { process.env[n] = v; } }, run: execFileRunner });
            expect(await saved.check(() => checkProviderHealth('codex', ports), (h) => h.fault === 'missing')).toMatchObject({ installed: true, version: '0.171.0' });
            const agent = agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'codex', name: 'atlas' });
            const driver = realDriverFor(agent, home, null, { mcpServers: [] })!({ cwd: home, events: {} });
            driver.start();
            await until(() => existsSync(said));
            expect((JSON.parse(readFileSync(said, 'utf8')) as { path: string }).path.toLowerCase()).toContain(bin.toLowerCase());
            driver.kill();
        } finally {
            if (own !== undefined) process.env['PATH'] = own;
            execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "[Environment]::SetEnvironmentVariable('Path', $env:WAS, 'User')"], { env: { ...process.env, WAS: was } });
        }
    }, 120_000);
});
