import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCliRepair, runCliUpdate } from '../src/main/cli-repair.js';
import { checkProviderHealth, realProviderHealthPorts, type ProviderHealthPorts } from '../src/main/provider-health.js';
import { installTool, type ToolchainOpsPorts } from '../src/main/toolchain-ops.js';

/*
 * REPAIR NEVER REPLACES WHAT IS NOT GENIE'S (Tynn #1185, issue #856). The vendor's installer writes one place, and a
 * person's own script or an npm link can sit there. Update refused then; Repair, which runs the same installer, did not
 * look. Nor did either see it when that file is not on Genie's PATH, or is a link whose target is gone.
 */
const NPM = '/home/dev/npm/lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe';
const PLACE = '/home/dev/.local/bin/claude';
const PLACE_W = 'C:\\Users\\dev\\.local\\bin\\claude.exe';
const NPM_W = 'C:\\Users\\dev\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe';

/** A machine whose Claude Code does not answer. `files`: each file's text; `links`: where each link points, there or not. */
function machine(platform: 'win32' | 'linux', opts: { files?: Record<string, string>; links?: Record<string, string>; path?: string }) {
    const files = opts.files ?? {};
    const links = opts.links ?? {};
    const real = (p: string) => (links[p] !== undefined && files[links[p]!] !== undefined ? links[p]! : p);
    const env: Record<string, string | undefined> = platform === 'win32'
        ? { PATH: opts.path ?? 'C:\\Users\\dev\\.local\\bin', PATHEXT: '.EXE;.CMD', USERPROFILE: 'C:\\Users\\dev', LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local' }
        : { PATH: opts.path ?? '/usr/bin:/home/dev/.local/bin', HOME: '/home/dev' };
    const installers: string[] = [];
    let works = false;
    const run: ProviderHealthPorts['run'] = async (_binary, args) => {
        if (/claude\.ai\/install/.test(args.join(' '))) { installers.push('claude'); works = true; if (files[real(PLACE)] === undefined) files[PLACE] = ''; return { exitCode: 0, stdout: '' }; }
        return works ? { exitCode: 0, stdout: '2.1.400\n' } : { exitCode: 1, stdout: 'broken' };
    };
    const ports: ProviderHealthPorts = {
        platform, arch: 'x64', env, isFile: (p) => files[real(p)] !== undefined, readText: (p) => files[real(p)] ?? '', readHead: () => null,
        realpath: real, linkTarget: (p) => links[p] ?? null, chosen: () => null, now: () => 1, run,
    };
    const cli = {
        platform, env: { get: (n: string) => env[n], set: (n: string, v: string) => { env[n] = v; } }, isFile: ports.isFile,
        run, refreshPath: async () => undefined, check: (p: string) => checkProviderHealth(p, ports), progress: () => undefined,
    };
    return { installers, repair: () => runCliRepair('claude', cli), update: () => runCliUpdate('claude', cli), check: () => checkProviderHealth('claude', ports) };
}

describe('Repair with something that is not Genie’s where the installer writes', () => {
    const theirs: ReadonlyArray<readonly [string, string, ReturnType<typeof machine>]> = [
        ['Linux: their own script, broken', PLACE, machine('linux', { files: { [PLACE]: '#!/bin/sh\nexec /opt/gone "$@"\n' } })],
        ['Linux: an npm link that does not run', PLACE, machine('linux', { files: { [NPM]: '#!/bin/sh\nexit 1\n' }, links: { [PLACE]: NPM } })],
        ['Linux: an npm link whose target is gone', PLACE, machine('linux', { links: { [PLACE]: '../../npm/lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe' } })],
        ['Linux: their own script, in a folder Genie’s PATH lacks', PLACE, machine('linux', { files: { [PLACE]: '#!/bin/sh\nexit 1\n' }, path: '/usr/bin' })],
        ['Windows: an npm link that does not run', PLACE_W, machine('win32', { files: { [NPM_W]: '' }, links: { [PLACE_W]: NPM_W } })],
        ['Windows: an npm link whose target is gone', PLACE_W, machine('win32', { links: { [PLACE_W]: NPM_W } })],
    ];
    it.each(theirs)('%s: refused with the file and the reason, and no installer runs', async (_name, place, m) => {
        const outcome = await m.repair();
        expect(outcome).toMatchObject({ kind: 'refused' });
        const reason = (outcome as { reason: string }).reason;
        expect(reason).toContain(`${place} is not Genie’s, and Claude Code’s installer would replace it`);
        expect(reason).toMatch(/remove it and press Repair/);
        expect(m.installers).toEqual([]);
        // Update, on the same machine, still changes nothing.
        expect((await m.update()).kind).toBe('refused');
        expect(m.installers).toEqual([]);
    });

    it.each([
        ['nothing is there', machine('linux', {})],
        ['only an npm copy elsewhere is broken', machine('linux', { files: { [NPM]: '#!/bin/sh\nexit 1\n' }, links: { '/usr/bin/claude': NPM } })],
        ['Genie’s own copy lost its version folder', machine('linux', { links: { [PLACE]: '/home/dev/.local/share/claude/versions/2.1.300' } })],
        ['Genie’s own copy does not run', machine('linux', { files: { '/home/dev/.local/share/claude/versions/2.1.300': '' }, links: { [PLACE]: '/home/dev/.local/share/claude/versions/2.1.300' } })],
    ])('CONTROL: it is repaired when %s', async (_name, m) => {
        expect((await m.check()).installed).toBe(false);
        expect((await m.repair()).kind).toBe('repaired');
        expect(m.installers).toEqual(['claude']);
    });
});

it('Install, which runs the same installer, refuses in the same words and runs nothing', async () => {
    const ran: string[] = [];
    const ports = {
        platform: 'linux', env: { get: () => undefined, set: () => {} }, packageManager: async () => null,
        run: async (binary: string, args: readonly string[]) => { ran.push([binary, ...args].join(' ')); throw Object.assign(new Error('not there'), { code: 'ENOENT' }); },
        occupied: async (tool: string) => (tool === 'claude-code' ? `${PLACE} is not Genie’s` : null),
    } as unknown as ToolchainOpsPorts;
    expect(await installTool('claude-code', true, ports)).toEqual({ kind: 'refused', reason: `${PLACE} is not Genie’s` });
    expect(ran.filter((line) => line.includes('install.sh'))).toEqual([]);
    expect(readFileSync('src/main/feature-native-toolchain.ts', 'utf8')).toMatch(/occupied: async \(tool\) => /);
});

// Real files and links; the installer's own command line, with a stand-in curl that would replace the file.
describe.skipIf(process.platform !== 'linux')('real files on Linux', () => {
    const dirs: string[] = [];
    afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

    it.each(['script', 'dangling link'])('their %s is byte for byte what it was', async (kind) => {
        const home = mkdtempSync(join(tmpdir(), 'genie-1185-')); dirs.push(home);
        const bin = join(home, '.local', 'bin');
        const place = join(bin, 'claude');
        mkdirSync(bin, { recursive: true });
        const script = '#!/bin/sh\nexit 3\n';
        const target = '../lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe';
        if (kind === 'script') { writeFileSync(place, script); chmodSync(place, 0o755); } else symlinkSync(target, place);
        const env: Record<string, string> = { HOME: home, PATH: `${bin}:/usr/bin:/bin` };
        const ran: string[] = [];
        const run: ProviderHealthPorts['run'] = async (binary, args) => {
            ran.push([binary, ...args].join(' '));
            if (/install\.sh/.test(args.join(' '))) { rmSync(place, { force: true }); writeFileSync(place, 'replaced'); return { exitCode: 0, stdout: '' }; }
            return { exitCode: 3, stdout: '' };
        };
        const ports = realProviderHealthPorts(run, env);
        const outcome = await runCliRepair('claude', { platform: 'linux', env: { get: (n) => env[n], set: (n, v) => { env[n] = v; } }, isFile: ports.isFile, run, refreshPath: async () => undefined, check: (p) => checkProviderHealth(p, ports), progress: () => undefined });
        expect(outcome).toMatchObject({ kind: 'refused' });
        expect(ran.filter((line) => line.includes('install.sh'))).toEqual([]);
        if (kind === 'script') expect(readFileSync(place, 'utf8')).toBe(script);
        else { expect(lstatSync(place).isSymbolicLink()).toBe(true); expect(readlinkSync(place)).toBe(target); }
    });
});
