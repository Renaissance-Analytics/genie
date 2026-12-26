import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { startsByName } from '../src/core/program-lookup.js';
import { takeOverEnv } from '../src/core/take-over-env.js';
import { realProgramPorts } from '../src/main/session-host.js';
import { startSpawnHost, type SpawnHostClient } from '../src/main/spawn-host-client.js';
import { takeOverLaunch, type TakeOverLaunchPorts } from '../src/main/take-over-launch.js';
import { TerminalHost } from '../src/main/terminal-host.js';

/**
 * TAKE OVER WITH NO SUCH PROGRAM ON LINUX AND MACOS (Tynn #1345): it says so, as on Windows, and opens no window. It asks exactly
 * what the terminal's own start (`execvp`) asks: the same PATH, name and folder. One that would start is never said to be missing.
 */
const record = (provider: 'claude' | 'codex' = 'claude') => agentRecord({ id: mintAgentId(), workspaceId: 'w', provider, name: 'fixture' });
const NOT_THERE = (name: string): string => `Take Over did not open: "${name}" was not found on this machine's PATH, so nothing was started.`;
const unix = (path: string | undefined, runs: readonly string[], files: readonly string[] = runs): TakeOverLaunchPorts['lookup'] =>
    ({ platform: 'linux', env: { PATH: path }, isFile: (p) => files.includes(p), runs: (p) => runs.includes(p), readText: () => '' });
const answer = async (lookup: TakeOverLaunchPorts['lookup'], over: Partial<TakeOverLaunchPorts> = {}, provider: 'claude' | 'codex' = 'codex') => {
    const got = await takeOverLaunch(record(provider), { configured: () => undefined, lookup, folder: () => '/work', tynn: async () => ({ server: null, why: null }), places: [], restrict: async () => {}, ...over });
    return got.ok ? got.command : got.reason;
};

describe('what it asks', () => {
    it.each([
        ['on the PATH', '/a:/b', ['/b/codex'], true],
        ['nowhere on it', '/a:/b', ['/c/codex'], false],
        ['a file that cannot be run', '/a:/b', [], false],
        ['one that cannot be run, and one after it that can', '/a:/b', ['/b/codex'], true],
        ['a folder on the PATH named from the workspace', '/a:tools', ['/work/tools/codex'], true],
        ['an empty place on the PATH, which is the workspace', '/a:', ['/work/codex'], true],
        ['no PATH at all: the system’s own places', undefined, ['/usr/bin/codex'], true],
    ] as const)('%s', async (_what, path, runs, there) => {
        expect(await answer(unix(path, runs, ['/a/codex', ...runs]))).toBe(there ? 'codex' : NOT_THERE('codex'));
    });

    it('the name it would be started by: the person’s own, in quotes or not', async () => {
        const lookup = unix('/a', ['/a/codex-next']);
        expect(await answer(lookup, { configured: () => 'codex-next' })).toBe('codex-next');
        expect(await answer(lookup, { configured: () => '"codex-next"' })).toBe('"codex-next"');
        expect(await answer(lookup, { configured: () => 'codex-old' })).toBe(NOT_THERE('codex-old'));
    });

    it('a program given by its path is not looked for on the PATH', async () => {
        for (const own of ['/opt/codex', '"/opt/my tools/codex"', './codex']) expect(await answer(unix('/a', []), { configured: () => own })).toBe(own);
    });

    it('nothing Genie gives the window beside it changes its PATH', () => {
        expect(Object.keys(takeOverEnv({ mcpUrl: 'http://127.0.0.1:1', token: 't', terminalId: 'x' }))).not.toContain('PATH');
    });

    it('wired: genie-host asks with the folder the window opens in', () => {
        expect(readFileSync('src/main/genie-host.ts', 'utf8')).toMatch(/lookup: realProgramPorts[(]process[.]env[)],\s+folder: [(]agent[)] => hostRegistry[.]workspace[(]agent[.]workspaceId[)]/);
    });
});

describe.runIf(process.platform !== 'win32')('the same answer as the terminal, for real', () => {
    let root: string, work: string, client: SpawnHostClient;
    beforeEach(() => {
        root = realpathSync(mkdtempSync(join(tmpdir(), 'not-there-')));
        work = join(root, 'work');
        for (const folder of ['a', 'b', 'work', 'work/tools']) mkdirSync(join(root, folder));
        client = startSpawnHost({ entry: resolve('src/main/spawn-host.ts'), execArgv: ['--import', 'tsx'] });
    });
    afterEach(async () => { await client.stop(); rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
    /** A program that leaves a mark in the folder it runs in. */
    const program = (at: string, mode = 0o755): string => { const file = join(root, at); writeFileSync(file, '#!/bin/sh\n: > ran\n'); chmodSync(file, mode); return file; };
    const lookup = (path: string) => realProgramPorts({ PATH: path });
    /** Whether a terminal given this PATH and this name runs it. Its end is waited for, so a "no" is one too. */
    const runs = async (name: string, path: string): Promise<boolean> => {
        const host = new TerminalHost(client.ptyPort()), ended = new Set<string>();
        host.onExit((id) => { ended.add(id); });
        const opened = await host.openReady({ workspaceId: 'w', cwd: work, command: name, env: { PATH: path } });
        for (const end = Date.now() + 20_000; Date.now() < end && !ended.has(opened.id);) await new Promise((r) => setTimeout(r, 20));
        expect(ended.has(opened.id)).toBe(true);
        return existsSync(join(work, 'ran'));
    };

    it.each([
        ['a program on the PATH', () => { program('b/codex'); }, 'A:B', true],
        ['none', () => {}, 'A:B', false],
        ['a file with no right to run', () => { program('a/codex', 0o644); }, 'A:B', false],
        ['that one, and a program after it', () => { program('a/codex', 0o644); program('b/codex'); }, 'A:B', true],
        ['a link to a program', () => { symlinkSync(program('b/real'), join(root, 'a/codex')); }, 'A', true],
        ['a link to a file with no right to run', () => { symlinkSync(program('b/real', 0o644), join(root, 'a/codex')); }, 'A', false],
        ['a link to nothing', () => { symlinkSync(join(root, 'gone'), join(root, 'a/codex')); }, 'A', false],
        ['a folder of that name', () => { mkdirSync(join(root, 'a/codex')); }, 'A', false],
        ['a place named from the workspace', () => { program('work/tools/codex'); }, 'A:tools', true],
        ['an empty place', () => { program('work/codex'); }, 'A:', true],
    ] as const)('%s', async (_what, make, places, there) => {
        make();
        const path = places.split(':').map((place) => (place === 'A' ? join(root, 'a') : place === 'B' ? join(root, 'b') : place)).join(':');
        expect(startsByName('codex', { env: { PATH: path }, folder: work, runs: lookup(path).runs! })).toBe(there);
        expect(await runs('codex', path)).toBe(there);
    }, 60_000);

    it('asked again it looks again: found right after it is put there, and gone right after it is taken away', async () => {
        const path = join(root, 'a'), ask = () => answer(lookup(path), { folder: () => work });
        expect(await ask()).toBe(NOT_THERE('codex'));
        const file = program('a/codex', 0o644);
        expect(await ask()).toBe(NOT_THERE('codex'));
        chmodSync(file, 0o755);
        expect(await ask()).toBe('codex');
        unlinkSync(file);
        expect(await ask()).toBe(NOT_THERE('codex'));
    });
});
