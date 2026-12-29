import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { McpServer } from '@particle-academy/prism-acp';
import { parseCommandLine } from '@particle-academy/fancy-term-host';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findBatchFile, findProgram, unsafeBatchArgument } from '../src/core/program-lookup.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import { TakeOverHost } from '../src/main/take-over-host.js';
import { clearTakeOverLeftovers, takeOverFilesGone, takeOverLaunch, type TakeOverLaunch, type TakeOverLaunchPorts } from '../src/main/take-over-launch.js';
import { TakeOverService } from '../src/main/take-over-service.js';
import type { TerminalOptions } from '../src/main/terminal-host.js';

/**
 * TAKE OVER HAS THE AGENT'S OWN TYNN (Tynn #1230). A workspace's `.mcp.json` may hold a `tynn` entry with a key several people
 * share, and Claude Code in a Take Over used it: Genie handed it nothing. Now it is given Genie's own entry with the agent's own
 * key, as a session is, or the name is denied. The key is in one private file, never in the command line, and goes with the TUI.
 *
 * A folder name costs nobody Take Over: npm's `claude` is a batch file, which reads `&` and `%` in an argument as its own, so the
 * program behind it is started instead. What the real Claude Code does is measured in test/live/take-over-tynn-1230.live.ts.
 */
const KEY = 'synthetic-agent-key';
const TYNN: McpServer = { type: 'http', name: 'tynn', url: 'https://tynn.example/mcp/tynn', headers: [{ name: 'Authorization', value: `Bearer ${KEY}` }] };
const ODD = 'R&D 100% (a ^ b)!';

let dir: string;
beforeEach(() => { dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'take-over-'))); });
afterEach(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

const agent = (provider: 'claude' | 'codex' = 'claude'): AgentRecord => agentRecord({ id: mintAgentId(), workspaceId: 'fixture', provider, name: 'fixture' });
const files = (map: Readonly<Record<string, string>>): Pick<TakeOverLaunchPorts['lookup'], 'isFile' | 'readText'> => ({ isFile: (path) => path in map, readText: (path) => map[path] ?? '' });
const LINUX: TakeOverLaunchPorts['lookup'] = { platform: 'linux', env: { PATH: '/usr/bin' }, ...files({ '/usr/bin/claude': '' }) };
const ports = (over: Partial<TakeOverLaunchPorts> = {}): TakeOverLaunchPorts => ({ configured: () => undefined, lookup: LINUX, tynn: async () => ({ server: TYNN, why: null }), places: [join(dir, 'genie')], restrict: async () => {}, ...over });

async function launched(over: Partial<TakeOverLaunchPorts> = {}, record = agent()) {
    const got = await takeOverLaunch(record, ports(over));
    if (!got.ok) throw new Error(got.reason);
    const { command: program, args } = parseCommandLine(got.command);
    const after = (flag: string) => { const at = args.indexOf(flag); return at < 0 ? null : args[at + 1] ?? null; };
    const json = (file: string | null): unknown => (file === null ? null : JSON.parse(readFileSync(file, 'utf8')));
    return { got, program, args, settingsFile: after('--settings'), mcpFile: after('--mcp-config'), settings: json(after('--settings')), mcp: json(after('--mcp-config')) };
}
const everything = (folder: string): string[] => (existsSync(folder) ? readdirSync(folder, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)) : []);

describe('the agent’s own key', () => {
    it('is handed over as a session’s is: Genie’s whole entry in a file of its own, named on the command line and not written there', async () => {
        const restricted: Array<[string, readonly string[]]> = [];
        const t = await launched({ restrict: async (folder) => { restricted.push([folder, readdirSync(folder)]); } });
        expect(t.program).toBe('claude');
        expect(t.mcp).toEqual({ mcpServers: { tynn: { type: 'http', url: 'https://tynn.example/mcp/tynn', headers: { Authorization: `Bearer ${KEY}` } } } });
        expect(t.settings, 'the denial by name would take Genie’s own server away too').toEqual({ attribution: { commit: '', pr: '' } });
        expect(t.got.command).not.toContain(KEY);
        expect(restricted, 'the folder is only this user’s before anything is in it').toEqual([[dirname(t.mcpFile!), []]]);
        expect(everything(dir).filter((file) => readFileSync(file, 'utf8').includes(KEY)), 'one file holds it').toEqual([t.mcpFile]);
        if (process.platform !== 'win32') expect([statSync(t.mcpFile!).mode & 0o777, statSync(dirname(t.mcpFile!)).mode & 0o777]).toEqual([0o600, 0o700]);
    });

    it('goes with the TUI: nothing of this Take Over is left, and another one’s files stay', async () => {
        const one = await launched(), two = await launched();
        one.got.ended(); one.got.ended();
        expect(everything(dir).sort()).toEqual([two.mcpFile, two.settingsFile].sort());
        two.got.ended();
        expect(readdirSync(join(dir, 'genie'))).toEqual([]);
    });

    it('something else in its folder: the key has gone at once all the same, and the rest goes after it', async () => {
        const t = await launched(), folder = dirname(t.mcpFile!);
        mkdirSync(join(folder, 'more')); writeFileSync(join(folder, 'more', 'notes.txt'), 'notes');
        t.got.ended();
        expect([existsSync(t.mcpFile!), existsSync(folder)]).toEqual([false, true]);
        await takeOverFilesGone();
        expect(existsSync(folder)).toBe(false);
    });

    it.runIf(process.platform === 'win32')('its folder still in use, as Windows has it for a program that ends: nothing waits for it, the key has gone, and it goes once it is free', async () => {
        const t = await launched(), folder = dirname(t.mcpFile!);
        const program = spawn(process.execPath, ['-e', 'console.log(1); setInterval(() => {}, 1000)'], { cwd: folder, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
        const over = new Promise((done) => { program.once('exit', done); });
        await new Promise((up) => { program.stdout.once('data', up); });
        const from = performance.now();
        t.got.ended();
        const held = performance.now() - from;
        const left = [existsSync(t.mcpFile!), existsSync(folder)];
        program.kill(); await over;
        expect(left, 'CONTROL: the folder was in use').toEqual([false, true]);
        expect(held).toBeLessThan(200);
        await takeOverFilesGone();
        expect(existsSync(folder)).toBe(false);
    });

    it.each([['is not linked to Tynn', async () => ({ server: null, why: null }), undefined], ['has none now', async () => ({ server: null, why: 'offline' as const }), 'offline'], ['could not be read', async () => { throw new Error('refused'); }, 'failed']])('%s: the name tynn is denied, so no other entry is used in its place, and why goes with it', async (_name, tynn, why) => {
        const t = await launched({ tynn });
        expect(t.got.noTynn).toBe(why);
        expect(t.mcpFile).toBeNull();
        expect(t.settings).toEqual({ attribution: { commit: '', pr: '' }, deniedMcpServers: [{ serverName: 'tynn' }] });
    });

    it('a folder that cannot be made private gets no key: nothing opens, nothing is left, and the reason is said', async () => {
        const got = await takeOverLaunch(agent(), ports({ restrict: async () => { throw new Error('no permission'); } }));
        expect(got).toMatchObject({ ok: false, reason: expect.stringMatching(/no permission/) });
        expect(everything(dir)).toEqual([]);
    });
});

describe('a folder name does not cost a person Take Over', () => {
    const PLACE = () => join(dir, ODD, 'genie');
    /** npm's shim as npm writes it for a script, and for a program. */
    const script = '@ECHO off\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n)\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n';
    const program = '@ECHO off\r\n"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n';
    const NPM = `C:\\Users\\${ODD}\\npm`, CLI = `${NPM}\\node_modules\\@anthropic-ai\\claude-code`, NODE = 'C:\\Program Files\\nodejs\\node.exe';
    const windows = (map: Readonly<Record<string, string>>): TakeOverLaunchPorts['lookup'] => ({ platform: 'win32', env: { PATH: `${NPM};C:\\Program Files\\nodejs`, PATHEXT: '.COM;.EXE;.BAT;.CMD' }, ...files(map) });
    /** What the terminal says of this command line (fancy-term-port.ts), with the same lookup. */
    const refusedByTheTerminal = (t: { program: string; args: readonly string[] }, lookup: TakeOverLaunchPorts['lookup']): string | null => {
        const at = { platform: lookup.platform, env: lookup.env as NodeJS.ProcessEnv, isFile: lookup.isFile };
        const file = findProgram(t.program, at) ?? findBatchFile(t.program, at);
        return file === null ? 'not found' : unsafeBatchArgument(file, t.args);
    };

    it.each([
        ['npm’s script, with node on PATH', { [`${NPM}\\claude.cmd`]: script, [`${CLI}\\cli.js`]: '', [NODE]: '' }, [NODE, `${CLI}\\cli.js`]],
        ['npm’s script, with a node beside it', { [`${NPM}\\claude.cmd`]: script, [`${CLI}\\cli.js`]: '', [`${NPM}\\node.exe`]: '', [NODE]: '' }, [`${NPM}\\node.exe`, `${CLI}\\cli.js`]],
        ['npm’s program', { [`${NPM}\\claude.cmd`]: program, [`${CLI}\\bin\\claude.exe`]: '' }, [`${CLI}\\bin\\claude.exe`]],
    ])('%s: started itself, with the settings and the key', async (_name, map, words) => {
        const lookup = windows(map);
        const t = await launched({ lookup, places: [PLACE()] });
        expect([t.program, ...t.args.slice(0, words.length - 1)]).toEqual(words);
        expect(t.settingsFile).toContain(ODD); expect(t.mcpFile).toContain(ODD);
        expect(refusedByTheTerminal(t, lookup)).toBeNull();
    });

    it('CONTROL: the batch file itself would be refused with such a path', () => {
        expect(refusedByTheTerminal({ program: 'claude', args: ['--settings', `C:\\Users\\${ODD}\\s.json`] }, windows({ [`${NPM}\\claude.cmd`]: script }))).toContain(ODD);
    });

    it('a batch file nothing can be read from: the files go to a folder with a plain name, just as private', async () => {
        const lookup = windows({ [`${NPM}\\claude.cmd`]: '@call something %*\r\n' });
        const restricted: string[] = [];
        const t = await launched({ lookup, places: [PLACE(), join(dir, 'plain')], restrict: async (folder) => { restricted.push(folder); } });
        expect(t.program).toBe('claude');
        expect(dirname(dirname(t.mcpFile!))).toBe(join(dir, 'plain'));
        expect(restricted).toEqual([dirname(t.mcpFile!)]);
        expect(refusedByTheTerminal(t, lookup)).toBeNull();
        t.got.ended();
        expect(everything(dir)).toEqual([]);
    });

    it('a click after the cause is gone opens it', async () => {
        writeFileSync(join(dir, 'in-the-way'), '');
        const places = [join(dir, 'in-the-way', 'genie')];
        expect(await takeOverLaunch(agent(), ports({ places }))).toMatchObject({ ok: false, reason: expect.stringContaining(places[0]!) });
        rmSync(join(dir, 'in-the-way'));
        const again = await launched({ places });
        expect(again.mcpFile).toContain(places[0]!);
    });

    it('no folder will do: refused in plain words that name the folder, and nothing is left', async () => {
        const got = await takeOverLaunch(agent(), ports({ lookup: windows({ [`${NPM}\\claude.cmd`]: '@call something %*\r\n' }), places: [PLACE()] }));
        expect(got.ok).toBe(false);
        expect(got.ok === false && got.reason).toContain(ODD);
        expect(everything(dir)).toEqual([]);
    });

    it.each(['claude', 'codex'] as const)('%s in a folder with a space is one program, not two words', async (provider) => {
        const file = `/home/a person/.local/bin/${provider}`;
        expect((await launched({ configured: () => file }, agent(provider))).program).toBe(file);
    });

    // The whole way on a real Windows: a folder with that name, npm's own kind of shim, and the terminal engine's own split.
    it.runIf(process.platform === 'win32')('on Windows: the program behind the shim gets each path whole', async () => {
        const npm = join(dir, ODD, 'npm'), cli = join(npm, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
        mkdirSync(dirname(cli), { recursive: true });
        writeFileSync(cli, 'process.stdout.write(JSON.stringify(process.argv.slice(2)))');
        writeFileSync(join(npm, 'claude.cmd'), script);
        const lookup: TakeOverLaunchPorts['lookup'] = { platform: 'win32', env: { PATH: `${npm};${dirname(process.execPath)}`, PATHEXT: '.COM;.EXE;.BAT;.CMD' }, isFile: (path) => { try { return statSync(path).isFile(); } catch { return false; } }, readText: (path) => readFileSync(path, 'utf8') };
        const t = await launched({ lookup, places: [PLACE()] });
        expect(refusedByTheTerminal(t, lookup)).toBeNull();
        expect(JSON.parse(execFileSync(t.program, t.args, { encoding: 'utf8' }))).toEqual(['--settings', t.settingsFile, '--mcp-config', t.mcpFile]);
    });
});

describe('one click, one Take Over, and its files go when it does', () => {
    function rig(over: { launchFor?: () => Promise<TakeOverLaunch>; open?: () => never } = {}) {
        const state = { ended: 0, launches: 0, untrusted: false, opened: [] as TerminalOptions[] };
        let exit: (id: string, code: number) => void = () => {};
        const host = new TakeOverHost({
            terminals: {
                open: (o: TerminalOptions) => { over.open?.(); state.opened.push(o); return { id: `term_${state.opened.length}`, pid: 1, shell: '', scrollback: '' }; },
                close: () => true, onData: () => () => {}, onExit: (l) => { exit = l; return () => {}; },
            },
            openWindow: () => {},
        });
        const record = agent();
        const service = new TakeOverService({
            host, find: () => record, workspacePath: () => '/work', untrustedNow: () => state.untrusted, onChange: () => {},
            launchFor: async () => { state.launches += 1; return over.launchFor ? over.launchFor() : { ok: true, command: 'claude', ended: () => { state.ended += 1; } }; },
        });
        return { state, host, service, record, exit: (id: string) => exit(id, 0) };
    }

    it('without the agent’s Tynn: every click on it is told why, the one that finds it open too', async () => {
        const r = rig({ launchFor: async () => ({ ok: true, command: 'claude', noTynn: 'offline', ended: () => {} }) });
        expect(await r.service.start(r.record.id)).toMatchObject({ ok: true, started: true, noTynn: 'offline' });
        expect(await r.service.start(r.record.id)).toMatchObject({ ok: true, started: false, noTynn: 'offline' });
    });

    it('two clicks at once open one TUI, and the second is told it did not start it', async () => {
        const r = rig();
        expect(await Promise.all([r.service.start(r.record.id), r.service.start(r.record.id)])).toEqual([{ ok: true, terminalId: 'term_1', started: true }, { ok: true, terminalId: 'term_1', started: false }]);
        expect([r.state.opened.length, r.state.launches]).toEqual([1, 1]);
    });

    it('trust taken away while it was being prepared: nothing opens and its files go', async () => {
        const r = rig({ launchFor: async () => { r.state.untrusted = true; return { ok: true, command: 'claude', ended: () => { r.state.ended += 1; } }; } });
        expect(await r.service.start(r.record.id)).toMatchObject({ ok: false, reason: expect.stringMatching(/not trusted/) });
        expect([r.state.opened.length, r.state.ended]).toEqual([0, 1]);
    });

    it.each([['the TUI ends by itself', (r: ReturnType<typeof rig>) => { r.exit('term_1'); }], ['its window closes', (r: ReturnType<typeof rig>) => { r.service.ended('term_1'); r.exit('term_1'); }], ['Genie shuts down', (r: ReturnType<typeof rig>) => { r.host.shutDown(); expect(r.state.ended, 'before the terminal’s end is heard, which it may never be').toBe(1); r.exit('term_1'); }]])('%s: they go, once', async (_name, end) => {
        const r = rig(); await r.service.start(r.record.id);
        expect(r.state.ended).toBe(0);
        end(r);
        expect(r.state.ended).toBe(1);
    });

    it('a terminal that does not open leaves none, and the click is answered with why', async () => {
        const r = rig({ open: () => { throw new Error('no terminal'); } });
        expect(await r.service.start(r.record.id)).toEqual({ ok: false, reason: expect.stringMatching(/no terminal/) });
        expect(r.state.ended).toBe(1);
        expect((await r.service.start(r.record.id)).ok, 'and the next click tries again').toBe(false);
        expect(r.state.launches).toBe(2);
    });
});

describe('what a Genie that was cut off left', () => {
    it('is cleared at the next start, in every place; a running Genie’s own files and anything else stay', async () => {
        const places = [join(dir, 'one'), join(dir, 'two'), join(dir, 'not there')];
        for (const place of places.slice(0, 2)) for (const name of ['take-over-41-aaaaaa', 'take-over-42-bbbbbb', 'settings.json.d', 'take-over-notes']) {
            mkdirSync(join(place, name), { recursive: true }); writeFileSync(join(place, name, 'mcp.json'), KEY);
        }
        await clearTakeOverLeftovers(places, (pid) => pid === 42);
        for (const place of places.slice(0, 2)) expect(readdirSync(place).sort()).toEqual(['settings.json.d', 'take-over-42-bbbbbb', 'take-over-notes']);
    });

    it('and that is how this one names its own', async () => {
        const t = await launched();
        await clearTakeOverLeftovers([join(dir, 'genie')], (pid) => pid === process.pid);
        expect(existsSync(t.mcpFile!)).toBe(true);
        await clearTakeOverLeftovers([join(dir, 'genie')], () => false);
        expect(existsSync(t.mcpFile!)).toBe(false);
    });
});

describe('the wiring', () => {
    const host = readFileSync('src/main/genie-host.ts', 'utf8');
    it('genie-host gives it the agent’s own key, its own private folder, and one outside the profile', () => {
        const wired = host.slice(host.indexOf('launchFor: (record, caller, ownSettingsOnly) => takeOverLaunch('), host.indexOf('untrustedNow: (record)'));
        expect(wired).toMatch(/tynn: \(agent\) => agentKeys\.takeOver\(agent\)/);
        expect(wired).toMatch(/places: takeOverPlaces\b/);
        expect(wired).toMatch(/restrict: \(folder\) => restrictPrivateDirectories\(\[folder\]\)/);
    });
    it('what a Genie that was cut off left is cleared at the start, and what is open goes at the end', () => {
        expect(host).toMatch(/clearTakeOverLeftovers\(takeOverPlaces\)/);
        const end = host.slice(host.indexOf('async function shutdown('));
        expect(end.indexOf('takeOverHost.shutDown();')).toBeGreaterThan(0);
        expect(end.indexOf('await takeOverFilesGone();'), 'one that was in use has its second try before Genie ends').toBeGreaterThan(end.indexOf('takeOverHost.shutDown();'));
        expect(end.indexOf('process.exit(0)')).toBeGreaterThan(end.indexOf('await takeOverFilesGone();'));
    });
});
