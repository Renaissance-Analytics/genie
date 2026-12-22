import { execFile } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProviderHealth } from '../src/core/provider-health.js';
import { startupTasks } from '../src/core/startup-updates.js';
import { withProviderHealth, type ToolStatus } from '../src/core/toolchain.js';
import { runCliRepair, runCliUpdate } from '../src/main/cli-repair.js';
import { checkProviderHealth, realProviderHealthPorts, type ProviderHealthPorts } from '../src/main/provider-health.js';
import { providerBinary } from '../src/main/session-host.js';

/*
 * Tynn #1155 (issue #842): GENIE UPDATED ONE CODEX AND RAN ANOTHER. Three copies on one machine: npm's (0.163.0, first on
 * PATH), Codex's own standalone install (which every update moved: 0.169 … 0.179), and an old one in Genie 1's toolchain.
 * Each host start ran the standalone installer, measured the npm copy, and said "exited 0 but codex still reports 0.163.0".
 *
 * THE RULE: Genie runs the copy it keeps updated, the one in the place the vendor's own installer uses, whatever PATH
 * says; a program the person chose comes first. Every other copy is left alone.
 *
 * Fake machines for Windows and Linux (decided by strings and file checks, so each holds on any runner), and on Linux the
 * same layout again with real files, links and stand-in programs run by the real shell.
 */

const HOME_W = 'C:\\Users\\dev';
const NPM_W = `${HOME_W}\\AppData\\Roaming\\npm`;
const CODEX_W = `${HOME_W}\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin`;
const OLD_W = `${HOME_W}\\AppData\\Roaming\\genie\\toolchain\\npm-global`;
const NATIVE_W = `${HOME_W}\\.local\\bin`;
const HOME_L = '/home/dev';
const NPM_L = '/usr/lib/node_modules';
const STORE_L = `${HOME_L}/.codex/packages/standalone/current/bin/codex`;

interface Machine {
    readonly ports: ProviderHealthPorts;
    /** Each copy's version, by the file it is. */
    readonly versions: Map<string, string>;
    readonly ran: Array<[string, readonly string[]]>;
    readonly program: (provider: string) => string | undefined;
    /** The version of the program a new agent's session is started with. */
    readonly agentRuns: (provider: string) => Promise<string>;
    readonly update: (provider: string, version?: string | null) => ReturnType<typeof runCliUpdate>;
    readonly repair: (provider: string) => ReturnType<typeof runCliRepair>;
    readonly check: (provider: string) => Promise<ProviderHealth>;
}

const PACKAGE: Record<string, { pkg: string; entry: string }> = { claude: { pkg: '@anthropic-ai/claude-code', entry: 'cli.js' }, codex: { pkg: '@openai/codex', entry: 'bin/codex.js' } };
const shim = (provider: string) => `@ECHO off\r\nSET dp0=%~dp0\r\nSET "_prog=node"\r\n"%_prog%" "%dp0%\\node_modules\\${PACKAGE[provider]!.pkg.replace('/', '\\')}\\${PACKAGE[provider]!.entry.replace('/', '\\')}" %*\r\n`;
const npmFile = (dir: string, provider: string) => `${dir}\\node_modules\\${PACKAGE[provider]!.pkg.replace('/', '\\')}\\${PACKAGE[provider]!.entry.replace('/', '\\')}`;

function machine(platform: 'win32' | 'linux', opts: { path: string[]; texts?: Record<string, string>; versions: Record<string, string>; links?: Record<string, string>; chosen?: string; newest?: string; env?: Record<string, string> }): Machine {
    const win = platform === 'win32';
    const key = (p: string) => (win ? p.toLowerCase() : p);
    const versions = new Map(Object.entries(opts.versions).map(([p, v]) => [key(p), v]));
    const texts = new Map(Object.entries(opts.texts ?? {}).map(([p, t]) => [key(p), t]));
    const links = new Map(Object.entries(opts.links ?? {}));
    const real = (p: string): string => links.get(p) ?? p;
    const env: Record<string, string | undefined> = win
        ? { PATH: opts.path.join(';'), PATHEXT: '.COM;.EXE;.BAT;.CMD', USERPROFILE: HOME_W, LOCALAPPDATA: `${HOME_W}\\AppData\\Local`, APPDATA: `${HOME_W}\\AppData\\Roaming`, ...opts.env }
        : { PATH: opts.path.join(':'), HOME: HOME_L, ...opts.env };
    const ran: Array<[string, readonly string[]]> = [];
    /** What a file answers `--version` with, a batch shim through the program it names. */
    const versionOf = (file: string): string | undefined => {
        const batch = texts.get(key(file));
        const provider = /codex/i.test(file) ? 'codex' : 'claude';
        return batch !== undefined && /\.cmd$/i.test(file) ? versions.get(key(npmFile(file.slice(0, file.lastIndexOf('\\')), provider))) : versions.get(key(real(file)));
    };
    const slot = (provider: string) => (win ? `${provider === 'codex' ? CODEX_W : NATIVE_W}\\${provider}.exe` : provider === 'codex' ? STORE_L : `${HOME_L}/.local/share/claude/versions/now`);
    const install = (provider: string, version: string) => {
        versions.set(key(slot(provider)), version);
        if (!win) links.set(`${HOME_L}/.local/bin/${provider}`, slot(provider));
    };
    const run: ProviderHealthPorts['run'] = async (binary, args) => {
        const line = args.join(' ');
        const vendor = /chatgpt\.com\/codex/.test(line) ? 'codex' : /claude\.ai\/install/.test(line) ? 'claude' : null;
        if (vendor) { ran.push([`${vendor} installer`, []]); install(vendor, opts.newest ?? '9.9.9'); return { exitCode: 0, stdout: '' }; }
        const file = binary === 'cmd.exe' ? args.find((a) => /\.cmd$/i.test(a)) ?? args[3]! : binary;
        if (args.at(-1) === '--version') {
            const v = versionOf(file);
            return v === undefined ? { exitCode: 1, stdout: '' } : { exitCode: 0, stdout: `${v}\n` };
        }
        if (/status$/.test(line)) return { exitCode: 0, stdout: '{}' };
        ran.push([file, args]);
        // `claude install <version>` and `claude update` put the version in the native install's place, whichever copy ran it.
        if (args[0] === 'install' || args[0] === 'update') install('claude', args[1] ?? opts.newest ?? '9.9.9');
        return { exitCode: 0, stdout: '' };
    };
    const isFile = (p: string) => versions.has(key(real(p))) || texts.has(key(p));
    const ports: ProviderHealthPorts = {
        platform, arch: 'x64', env, isFile, readText: (p) => texts.get(key(p)) ?? texts.get(key(real(p))) ?? '',
        readHead: () => null, realpath: real, chosen: () => opts.chosen ?? null, now: () => 1, run,
    };
    const check = (provider: string) => checkProviderHealth(provider, ports);
    const cli = {
        platform, env: { get: (n: string) => env[n], set: (n: string, v: string) => { env[n] = v; } }, isFile,
        run, refreshPath: async () => undefined, check, progress: () => undefined,
    };
    const program = (provider: string) => providerBinary(provider, env, ports);
    /** The driver's own search, for a start Genie hands no path: the first on PATH. */
    const driver = (provider: string) => (env['PATH'] ?? '').split(win ? ';' : ':').flatMap((d) => (win ? ['.exe', '.cmd'].map((e) => `${d}\\${provider}${e}`) : [`${d}/${provider}`])).find(isFile) ?? '';
    return {
        ports, versions, ran, program, check,
        agentRuns: async (provider) => versionOf(program(provider) ?? driver(provider)) ?? 'nothing',
        update: (provider, version = null) => runCliUpdate(provider, cli, version),
        repair: (provider) => runCliRepair(provider, cli),
    };
}

const windowsThree = (over: Partial<Parameters<typeof machine>[1]> = {}) => machine('win32', {
    path: ['C:\\Windows', NPM_W, CODEX_W, OLD_W],
    texts: { [`${NPM_W}\\codex.cmd`]: shim('codex'), [`${OLD_W}\\codex.cmd`]: shim('codex') },
    versions: { [npmFile(NPM_W, 'codex')]: '0.163.0', [`${CODEX_W}\\codex.exe`]: '0.177.4', [npmFile(OLD_W, 'codex')]: '0.160.0' },
    newest: '0.179.0',
    ...over,
});
const linuxThree = (over: Partial<Parameters<typeof machine>[1]> = {}) => machine('linux', {
    path: ['/usr/bin', `${HOME_L}/.local/bin`, '/opt/genie1/npm-global/bin'],
    versions: { [`${NPM_L}/@openai/codex/bin/codex.js`]: '0.163.0', [STORE_L]: '0.177.4', '/opt/genie1/npm-global/lib/node_modules/@openai/codex/bin/codex.js': '0.160.0' },
    links: { '/usr/bin/codex': `${NPM_L}/@openai/codex/bin/codex.js`, [`${HOME_L}/.local/bin/codex`]: STORE_L, '/opt/genie1/npm-global/bin/codex': '/opt/genie1/npm-global/lib/node_modules/@openai/codex/bin/codex.js' },
    newest: '0.179.0',
    ...over,
});

describe.each([['Windows', windowsThree], ['Linux', linuxThree]])('three copies of Codex on %s', (_os, three) => {
    it('an agent runs the copy Genie keeps updated, and the health check measures that same copy', async () => {
        const m = three();
        expect(await m.agentRuns('codex')).toBe('0.177.4');
        expect(await m.check('codex')).toMatchObject({ installed: true, version: '0.177.4' });
    });

    it('an update moves that copy: the outcome, the row and a new agent session all read the new version', async () => {
        const m = three();
        expect(await m.update('codex', '0.179.0')).toMatchObject({ kind: 'repaired', from: '0.177.4', to: '0.179.0' });
        expect(await m.agentRuns('codex')).toBe('0.179.0');
        expect(await m.check('codex')).toMatchObject({ version: '0.179.0' });
    });

    it('no other copy is touched, and no package manager runs', async () => {
        const m = three();
        await m.update('codex', '0.179.0');
        expect(m.ran.map(([b]) => b)).toEqual(['codex installer']);
        expect([...m.versions.values()].sort()).toEqual(['0.160.0', '0.163.0', '0.179.0']);
    });

    it('after the update nothing is due at the next start', async () => {
        const m = three();
        const tasks = () => startupTasks({ providers: [{ provider: 'codex', label: 'Codex', npmPackage: '@openai/codex' }], check: m.check, latest: async () => '0.179.0', update: (p, _s, v) => m.update(p, v) });
        const [task] = await tasks();
        expect(await task!.run(() => {})).toBe('Codex 0.177.4 → 0.179.0');
        expect(await tasks()).toEqual([]);
    });

    it('the row says which copy is used and how many others there are', async () => {
        const m = three();
        const health = await m.check('codex');
        expect(health.copy).toMatchObject({ using: 'genie' });
        expect(health.copy!.others).toHaveLength(2);
        const row: ToolStatus = { tool: 'codex', installed: '0.163.0', latest: '0.179.0', tone: 'update-available', source: 'npm' };
        expect(withProviderHealth([row], [health])[0]).toMatchObject({ installed: '0.177.4', copies: { using: 'genie', others: health.copy!.others } });
    });
});

describe('the same rule for Claude Code', () => {
    it.each([
        ['Windows', () => machine('win32', { path: [NPM_W, NATIVE_W], texts: { [`${NPM_W}\\claude.cmd`]: shim('claude') }, versions: { [npmFile(NPM_W, 'claude')]: '2.1.261', [`${NATIVE_W}\\claude.exe`]: '2.1.340' }, newest: '2.1.347' })],
        ['Linux', () => machine('linux', { path: ['/usr/bin', `${HOME_L}/.local/bin`], versions: { [`${NPM_L}/@anthropic-ai/claude-code/cli.js`]: '2.1.261', [`${HOME_L}/.local/share/claude/versions/now`]: '2.1.340' }, links: { '/usr/bin/claude': `${NPM_L}/@anthropic-ai/claude-code/cli.js`, [`${HOME_L}/.local/bin/claude`]: `${HOME_L}/.local/share/claude/versions/now` }, newest: '2.1.347' })],
    ])('%s: the native install is run and updated, not the npm copy ahead of it on PATH', async (_os, make) => {
        const m = make();
        expect(await m.agentRuns('claude')).toBe('2.1.340');
        expect(await m.update('claude', '2.1.347')).toMatchObject({ kind: 'repaired', from: '2.1.340', to: '2.1.347' });
        expect(await m.agentRuns('claude')).toBe('2.1.347');
        expect(m.ran).toHaveLength(1);
        expect(m.ran[0]![1]).toEqual(['install', '2.1.347']);
        expect([...m.versions.values()].sort()).toEqual(['2.1.261', '2.1.347']);
    });
});

describe('when Genie’s copy is not there yet', () => {
    it.each([
        ['Windows', () => machine('win32', { path: [NPM_W], texts: { [`${NPM_W}\\codex.cmd`]: shim('codex') }, versions: { [npmFile(NPM_W, 'codex')]: '0.163.0' }, newest: '0.179.0' })],
        ['Linux', () => machine('linux', { path: ['/usr/bin'], versions: { [`${NPM_L}/@openai/codex/bin/codex.js`]: '0.163.0' }, links: { '/usr/bin/codex': `${NPM_L}/@openai/codex/bin/codex.js` }, newest: '0.179.0' })],
    ])('%s, npm only: it runs until the first update, which makes Genie’s copy; the npm copy stays', async (_os, make) => {
        const m = make();
        expect(await m.agentRuns('codex')).toBe('0.163.0');
        expect((await m.check('codex')).copy).toMatchObject({ using: 'npm', others: [] });
        expect(await m.update('codex', '0.179.0')).toMatchObject({ kind: 'repaired', from: '0.163.0', to: '0.179.0' });
        expect(await m.agentRuns('codex')).toBe('0.179.0');
        expect(m.ran.map(([b]) => b)).toEqual(['codex installer']);
        expect([...m.versions.values()].sort()).toEqual(['0.163.0', '0.179.0']);
    });

    it('a broken npm copy is repaired by installing Genie’s copy; the npm package is not removed without asking', async () => {
        const m = machine('win32', { path: [NPM_W], texts: { [`${NPM_W}\\codex.cmd`]: shim('codex') }, versions: {}, newest: '0.179.0' });
        expect(await m.repair('codex')).toMatchObject({ kind: 'repaired', version: '0.179.0' });
        expect(m.ran.map(([b]) => b)).toEqual(['codex installer']);
        expect(await m.agentRuns('codex')).toBe('0.179.0');
    });

    it('CODEX_INSTALL_DIR, which the vendor’s installer obeys, is where Genie looks', async () => {
        const dir = 'D:\\tools\\codex';
        const m = windowsThree({ env: { CODEX_INSTALL_DIR: dir }, versions: { [npmFile(NPM_W, 'codex')]: '0.163.0', [`${dir}\\codex.exe`]: '0.178.0' } });
        expect(m.program('codex')).toBe(`${dir}\\codex.exe`);
    });
});

describe('the person’s own copies', () => {
    const chosen = 'D:\\mine\\codex.exe';
    const withChoice = () => windowsThree({ chosen, versions: { [npmFile(NPM_W, 'codex')]: '0.163.0', [`${CODEX_W}\\codex.exe`]: '0.177.4', [npmFile(OLD_W, 'codex')]: '0.160.0', [chosen]: '0.150.0' } });

    it('a program the person chose is run, and Genie does not update it or another in its name', async () => {
        const m = withChoice();
        expect(await m.agentRuns('codex')).toBe('0.150.0');
        expect((await m.check('codex')).copy).toMatchObject({ using: 'chosen' });
        expect(await m.update('codex', '0.179.0')).toMatchObject({ kind: 'refused', reason: expect.stringContaining(chosen) });
        expect(m.ran).toEqual([]);
        const said: string[] = [];
        expect(await startupTasks({ providers: [{ provider: 'codex', label: 'Codex', npmPackage: '@openai/codex' }], check: m.check, latest: async () => '0.179.0', update: (p, _s, v) => m.update(p, v), log: (l) => { said.push(l); } })).toEqual([]);
        expect(said.join()).toMatch(/you chose/);
    });

    it.each([
        ['an npm link', { versions: { [`${HOME_L}/.local/lib/node_modules/@openai/codex/bin/codex.js`]: '0.163.0' }, links: { [`${HOME_L}/.local/bin/codex`]: `${HOME_L}/.local/lib/node_modules/@openai/codex/bin/codex.js` } }],
        ['a script of their own', { versions: { [`${HOME_L}/.local/bin/codex`]: '0.163.0' }, texts: { [`${HOME_L}/.local/bin/codex`]: '#!/bin/bash\nexec npx @openai/codex "$@"\n' } }],
    ])('Linux: %s where the installer would write is not replaced: the update is refused with why', async (_what, disk) => {
        const m = machine('linux', { path: [`${HOME_L}/.local/bin`], ...disk, newest: '0.179.0' } as Parameters<typeof machine>[1]);
        expect(await m.update('codex', '0.179.0')).toMatchObject({ kind: 'refused', reason: expect.stringContaining(`${HOME_L}/.local/bin/codex`) });
        expect(m.ran).toEqual([]);
    });

    it('Windows: a link into an npm package where the installer would write is not replaced either', async () => {
        const program = `${NPM_W}\\node_modules\\@openai\\codex\\vendor\\codex.exe`;
        const m = machine('win32', { path: [CODEX_W], versions: { [program]: '0.163.0' }, links: { [`${CODEX_W}\\codex.exe`]: program }, newest: '0.179.0' });
        expect(await m.check('codex')).toMatchObject({ version: '0.163.0' });
        expect(await m.update('codex', '0.179.0')).toMatchObject({ kind: 'refused', reason: expect.stringContaining(`${CODEX_W}\\codex.exe`) });
        expect(m.ran).toEqual([]);
    });

    it('CONTROL: GENIE2_CODEX_BINARY still wins over every copy', () => {
        const m = windowsThree({ env: { GENIE2_CODEX_BINARY: 'E:\\pinned\\codex.exe' } });
        expect(m.program('codex')).toBe('E:\\pinned\\codex.exe');
    });
});

// The Linux layout with real files, links, the real shell and the installer's own command line; only curl is a stand-in.
describe.skipIf(process.platform !== 'linux')('three real copies on Linux', () => {
    const dirs: string[] = [];
    afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
    const program = (file: string, version: string) => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, `#!/bin/sh\necho codex-cli ${version}\n`); chmodSync(file, 0o755); };

    it('the update runs, a new session’s program answers the new version, and the other two files are as they were', async () => {
        const root = mkdtempSync(join(tmpdir(), 'genie-1155-')); dirs.push(root);
        const home = join(root, 'home');
        const npm = join(root, 'npm', 'lib', 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
        const old = join(root, 'genie1', 'lib', 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
        const store = join(home, '.codex', 'packages', 'standalone');
        program(npm, '0.163.0'); program(old, '0.160.0'); program(join(store, 'releases', '0.177.4', 'bin', 'codex'), '0.177.4');
        for (const d of [join(root, 'npm', 'bin'), join(root, 'genie1', 'bin'), join(home, '.local', 'bin'), join(root, 'fake')]) mkdirSync(d, { recursive: true });
        symlinkSync(npm, join(root, 'npm', 'bin', 'codex'));
        symlinkSync(old, join(root, 'genie1', 'bin', 'codex'));
        symlinkSync(join(store, 'releases', '0.177.4'), join(store, 'current'));
        symlinkSync(join(store, 'current', 'bin', 'codex'), join(home, '.local', 'bin', 'codex'));
        // The stand-in download: an installer that adds a release and moves `current` to it, as the vendor's does.
        const installer = ['set -eu', 'S="$HOME/.codex/packages/standalone"', 'mkdir -p "$S/releases/0.179.0/bin"', `printf '#!/bin/sh\\necho codex-cli 0.179.0\\n' > "$S/releases/0.179.0/bin/codex"`, 'chmod +x "$S/releases/0.179.0/bin/codex"', 'ln -sfn "$S/releases/0.179.0" "$S/current"'].join('\n');
        writeFileSync(join(root, 'installer.sh'), installer);
        writeFileSync(join(root, 'fake', 'curl'), `#!/bin/sh\nwhile [ $# -gt 0 ]; do if [ "$1" = "-o" ]; then cp "${root}/installer.sh" "$2"; fi; shift; done\n`);
        chmodSync(join(root, 'fake', 'curl'), 0o755);
        const env: Record<string, string> = { HOME: home, PATH: [join(root, 'fake'), join(root, 'npm', 'bin'), join(home, '.local', 'bin'), join(root, 'genie1', 'bin'), '/usr/bin', '/bin'].join(':') };
        const run: ProviderHealthPorts['run'] = (binary, args) => new Promise((ok) => {
            execFile(binary, [...args], { env, encoding: 'utf8' }, (error, stdout, stderr) => ok({ exitCode: error ? Number((error as { code?: unknown }).code) || 1 : 0, stdout, streams: { stdout, stderr } }));
        });
        const ports = realProviderHealthPorts(run, env);
        const check = (p: string) => checkProviderHealth(p, ports);
        const outcome = await runCliUpdate('codex', { platform: 'linux', env: { get: (n) => env[n], set: (n, v) => { env[n] = v; } }, isFile: ports.isFile, run, refreshPath: async () => undefined, check, progress: () => undefined }, '0.179.0');
        expect(outcome).toMatchObject({ kind: 'repaired', from: '0.177.4', to: '0.179.0' });
        const session = providerBinary('codex', env, ports);
        expect((await run(session!, ['--version'])).stdout.trim()).toBe('codex-cli 0.179.0');
        expect((await check('codex')).copy).toMatchObject({ using: 'genie', others: [join(root, 'npm', 'bin', 'codex'), join(root, 'genie1', 'bin', 'codex')] });
        expect(readFileSync(npm, 'utf8')).toContain('0.163.0');
        expect(readFileSync(old, 'utf8')).toContain('0.160.0');
    });
});
