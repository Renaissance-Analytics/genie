import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PLAYWRIGHT_BROWSERS_ENV, PLAYWRIGHT_STABLE, PLAYWRIGHT_VERSION_ENV, playwrightDirs } from '../src/core/playwright-managed.js';
import { PlaywrightHost } from '../src/main/playwright-host.js';
import { listPlaywrightBrowsers, type PlaywrightBrowsersFs } from '../src/main/playwright-browsers.js';
import { restoreHostEnvironment } from '../src/main/feature-native-toolchain.js';
import type { PlaywrightServerPorts } from '../src/main/playwright-server.js';

/**
 * PLAYWRIGHT_BROWSERS_PATH WENT MISSING AFTER A RESTART (beta.67, 2026-11-28..30). Since Launcher L4 (229df0f21) the launcher
 * starts genie-host, not the client; before, the client spawned it with its own process.env, which `restoreToolchainEnv` had
 * filled at the client's boot. genie-host never restored the toolchain env itself, so a host started by the launcher had no
 * PLAYWRIGHT_BROWSERS_PATH, and everything it started without a window's engine.start (restored agents, inbox wakes,
 * kept processes, flows) launched Playwright against its default folder. GENIE_PLAYWRIGHT_VERSION survived because
 * PlaywrightHost.envFor reads it from disk at each start; the path was only ever process.env.
 *
 * The rule now: the path is handed out at each start from the SAME ready read that names GENIE_PLAYWRIGHT_VERSION (and that
 * the `playwright` tool's status reports), and the host restores its own toolchain env at boot.
 */

const TC = join('/data', 'genie2-toolchain');
const DIRS = playwrightDirs(TC);
const n = (p: string): string => p.replace(/^[A-Za-z]:/, '').replace(/[\\]/g, '/');
const lock = (version: string) => JSON.stringify({ packages: { 'node_modules/@playwright/test': { version } } });

function memoryFs(files: Record<string, string>): PlaywrightBrowsersFs & { files: Record<string, string> } {
    const own: Record<string, string> = {};
    for (const [k, v] of Object.entries(files)) own[n(k)] = v;
    return {
        files: own,
        exists: (p: string) => n(p) in own || Object.keys(own).some((f) => f.startsWith(n(p) + '/')),
        list: (d: string) => [...new Set(Object.keys(own).filter((f) => f.startsWith(n(d) + '/')).map((f) => f.slice(n(d).length + 1).split('/')[0]!))],
        mkdirp: () => {}, writeText: (p: string, c: string) => { own[n(p)] = c; }, writeBytes: () => {}, rename: () => {}, removeTree: () => {},
        readText: (p: string) => own[n(p)] ?? null,
        size: () => 0,
    };
}

const serverPorts: PlaywrightServerPorts = {
    supervisor: {
        start: (spec) => ({ id: spec.id, workspaceId: spec.workspaceId, name: spec.name, state: 'running', pid: 1, exitCode: null, restarts: 0, since: 0 }),
        stop: () => true,
        status: (id) => ({ id, workspaceId: 'w', name: 'n', state: 'stopped', pid: 1, exitCode: null, restarts: 0, since: 0 }),
    },
    workspaceId: 'genie', cwd: TC, cliDir: (v) => join(TC, 'cli', v), allocatePort: () => 3001, mintToken: () => 'z'.repeat(40), now: () => 1, connections: async () => 0, idleMs: 600_000,
};

function hostOver(fs: PlaywrightBrowsersFs, optIn = true): PlaywrightHost {
    return new PlaywrightHost({ toolchainDir: TC, server: serverPorts, workspacePath: (id) => (id === 'ws' ? '/work/app' : null), optIn: () => optIn, fs, platform: 'linux', link: () => {} });
}

/** The owner's real sets.json and browsers folder on 2026-12-13: 1.65.1 recorded without folders, 1.60.0 with them. */
const OWNER_DISK: Record<string, string> = {
    [DIRS.manifest]: JSON.stringify({ sets: { '1.65.1': ['chromium', 'webkit'], '1.60.0': ['chromium'] }, folders: { '1.60.0': ['chromium-1223', 'ffmpeg-1011', 'chromium_headless_shell-1223', 'ffmpeg-1011', 'winldd-1007'] } }),
    ...Object.fromEntries(['chromium-1223', 'chromium-1255', 'chromium_headless_shell-1223', 'chromium_headless_shell-1255', 'ffmpeg-1011', 'ffmpeg-1013', 'webkit-2388', 'winldd-1007']
        .map((d) => [join(DIRS.browsers, d, 'INSTALLATION_COMPLETE'), ''])),
};

describe('every start Genie hands GENIE_PLAYWRIGHT_VERSION also gets PLAYWRIGHT_BROWSERS_PATH', () => {
    it('a workspace with no Playwright lockfile, on the owner’s real disk: the version AND the path', () => {
        const env = hostOver(memoryFs(OWNER_DISK)).envFor('ws');
        expect(env[PLAYWRIGHT_VERSION_ENV]).toBe(PLAYWRIGHT_STABLE);
        expect(env[PLAYWRIGHT_BROWSERS_ENV]).toBe(DIRS.browsers);
    });

    it('a project pinning an installed version with Genie’s server switched off: the path still comes with the version', () => {
        const env = hostOver(memoryFs({ ...OWNER_DISK, '/work/app/package-lock.json': lock('1.65.1') }), false).envFor('ws');
        expect(env[PLAYWRIGHT_VERSION_ENV]).toBe('1.65.1');
        expect(env[PLAYWRIGHT_BROWSERS_ENV]).toBe(DIRS.browsers);
    });

    it('no set ready: neither (a recorded set whose folders are gone is not ready)', () => {
        const env = hostOver(memoryFs({ [DIRS.manifest]: JSON.stringify({ sets: { '1.65.1': ['chromium'] } }) })).envFor('ws');
        expect(env[PLAYWRIGHT_VERSION_ENV]).toBeUndefined();
        expect(env[PLAYWRIGHT_BROWSERS_ENV]).toBeUndefined();
    });

    it('agrees with the playwright tool’s status: the path is handed out exactly when status reports a ready set', async () => {
        for (const disk of [OWNER_DISK, { [DIRS.manifest]: JSON.stringify({ sets: { '1.65.1': ['chromium'] } }) }, {}]) {
            const fs = memoryFs(disk);
            const status = await listPlaywrightBrowsers({ platform: 'linux', toolchainDir: TC, fs, run: async () => ({ exitCode: 1, stdout: '', stderr: '' }) });
            const anyReady = status.sets.some((s) => s.ready);
            expect(hostOver(fs).envFor('ws')[PLAYWRIGHT_BROWSERS_ENV] === status.browsersPath).toBe(anyReady);
            expect(hostOver(fs).browsersEnv()[PLAYWRIGHT_BROWSERS_ENV] === status.browsersPath).toBe(anyReady);
        }
    });
});

describe('what a kept process or flow step is given (no server, no install: only the folder)', () => {
    it('is the folder once a set is ready, and is read again at each start (a set that becomes ready later counts)', () => {
        const fs = memoryFs({ [DIRS.manifest]: JSON.stringify({ sets: { '1.65.1': ['chromium'] } }) });
        const host = hostOver(fs);
        expect(host.browsersEnv()).toEqual({});
        fs.files[n(join(DIRS.browsers, 'chromium-1255', 'INSTALLATION_COMPLETE'))] = '';
        expect(host.browsersEnv()).toEqual({ [PLAYWRIGHT_BROWSERS_ENV]: DIRS.browsers });
    });
});

describe('genie-host restores its own toolchain environment at boot', () => {
    const made: string[] = [];
    afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

    it('sets PLAYWRIGHT_BROWSERS_PATH in the host’s env from a ready set on disk, with no window', () => {
        const home = mkdtempSync(join(tmpdir(), 'genie-host-env-'));
        made.push(home);
        const dirs = playwrightDirs(join(home, 'genie2-toolchain'));
        mkdirSync(join(dirs.browsers, 'chromium-1255'), { recursive: true });
        writeFileSync(dirs.manifest, JSON.stringify({ sets: { '1.65.1': ['chromium'] } }));
        const target: NodeJS.ProcessEnv = { PATH: '/usr/bin' };
        restoreHostEnvironment(home, target, 'linux');
        expect(target[PLAYWRIGHT_BROWSERS_ENV]).toBe(dirs.browsers);
    });

    it('a workspace that sets its own PLAYWRIGHT_BROWSERS_PATH keeps it for its kept processes and flows: Genie’s folder goes FIRST', () => {
        // Users set the rules: Genie's folder is the default under the workspace's own service variables, never over them.
        const src = readFileSync(join(__dirname, '..', 'src', 'main', 'genie-host.ts'), 'utf8');
        const lines = src.match(/envFor: \(\w+(: string)?\) => \(\{ \.\.\.[^}]*\}\)/g) ?? [];
        const withFolder = lines.filter((l) => l.includes('playwrightHost.browsersEnv()'));
        expect(withFolder).toHaveLength(2);
        for (const l of withFolder) expect(l.indexOf('playwrightHost.browsersEnv()')).toBeLessThan(l.indexOf('engine.serviceEnvFor('));
        // What that shape does: the workspace's value wins, and Genie's folder fills in only when the workspace has none.
        const folder = { [PLAYWRIGHT_BROWSERS_ENV]: DIRS.browsers };
        expect({ ...folder, ...{ [PLAYWRIGHT_BROWSERS_ENV]: '/work/own-browsers' } }[PLAYWRIGHT_BROWSERS_ENV]).toBe('/work/own-browsers');
        expect({ ...folder, ...{ DB_URL: 'x' } }[PLAYWRIGHT_BROWSERS_ENV]).toBe(DIRS.browsers);
    });

    it('is called in genie-host before anything is spawned, and kept processes and flows get the browsers folder', () => {
        const src = readFileSync(join(__dirname, '..', 'src', 'main', 'genie-host.ts'), 'utf8');
        const restore = src.indexOf('restoreHostEnvironment(home');
        expect(restore).toBeGreaterThan(0);
        expect(restore).toBeLessThan(src.indexOf('new ProcessSupervisor('));
        expect(restore).toBeLessThan(src.indexOf('new SessionEngineServer('));
        expect(restore).toBeLessThan(src.indexOf('relay = startSpawnRelay('));
        expect(src.match(/envFor: \(\w+(: string)?\) => \(\{ \.\.\.playwrightHost\.browsersEnv\(\), \.\.\.engine\.serviceEnvFor\(\w+\) \}\)/g) ?? []).toHaveLength(2);
    });
});
