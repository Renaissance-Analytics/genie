import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * NO PROCESS IS CREATED ON ELECTRON MAIN'S THREAD (genie#1397). Windows creates a process synchronously on the calling
 * thread, and on the owner's machine that held main 600 s in one session (the Docker CLI) and 20 s more (supervised
 * ptys). Every `execFileRunner` call and every supervised pty is made by the spawn host (main/spawn-host*.ts).
 *
 * This guard holds the line. A main-process module may import `node:child_process` only if it is:
 *  - the spawn host's own implementation (`spawn-exec.ts`: what the child runs; in main only as the logged fallback
 *    when the child cannot start), or the client that forks the child (`spawn-host-client.ts`: one spawn, at boot);
 *  - the launcher of the agent host (`engine-launch.ts`, the host split #1387: one DETACHED spawn of genie-host at boot,
 *    again only when the host was lost; on Windows through genie-launch.exe, asynchronously, #1628 — test/host-spawn-async
 *    holds that no synchronous child start is ever made there). It cannot go through the spawn host: that child ends every process it made
 *    when the window ends, and genie-host must outlive the window;
 *  - on the KNOWN list below: modules that still spawn on main, each with its reason and owner. The list may only
 *    SHRINK. A new module that spawns goes through `execFileRunner` (or the spawn host) instead.
 *
 * `main.ts` and `toolchain-runner.ts` — Electron main itself and the runner every Docker call goes through — are on
 * neither list, on purpose.
 */

// `spawn-relay.ts` runs in genie-host, never in Electron main: it forks the spawn host's children there (the host split,
// P2.1), which is what takes process creation out of the window entirely.
// `spawn-host.ts` is the spawn host itself: since Tynn #532 it creates genie-host's git there.
// `linux-elevation.ts` runs in genie-host only (Tynn #973): the sudo of an elevated step the person allowed; main never imports it.
// `cloud-sign-in.ts` runs in genie-host only (Tynn #752): a cloud provider's own sign-in program, which is typed to while it runs and
// ended with what it started. That genie-host alone starts it is held below.
// `legacy-host-start.ts` is engine-launch.ts's own host start, moved there by Tynn #1058 L4 (the single-app install's, until
// the bridge, L9, deletes it): the same one detached spawn of genie-host, through genie-launch.exe on Windows.
// `windows-meter.ts` runs in genie-host only (Tynn #1439): the launcher's counter, one child for the host's whole life; main never imports it.
// `through-launcher-process.ts` is no Genie window (Tynn #1456): a client opened past its launcher starts the launcher, once,
// and ends. No window of its own waits on that thread, and the launcher must outlive it.
const SPAWN_HOST = new Set(['src/main/windows-meter.ts', 'src/main/spawn-exec.ts', 'src/main/spawn-host-client.ts', 'src/main/engine-launch.ts', 'src/main/legacy-host-start.ts', 'src/main/spawn-relay.ts', 'src/main/spawn-host.ts', 'src/main/linux-elevation.ts', 'src/main/cloud-sign-in.ts', 'src/main/through-launcher-process.ts']);

/** Still spawning on main, by name. Remove a line when its module moves; never add one. */
const KNOWN: Readonly<Record<string, string>> = {
    'src/core/process-tree.ts': 'agent spawn tracking and process trees: the agent engine, moving to genie-host (#1387 P1)',
    'src/main/prism-supervisor.ts': "the agents' prism-acp supervisor build: the agent engine (#1387 P1)",
    'src/main/private-credentials.ts': "agents' private credential helper: the agent engine (#1387 P1/P3)",
    'src/main/leftover-sweep.ts': 'boot-time leftover provider sweep (asynchronous listing since #1390)',
    'src/main/process-list.ts': 'the OS process table, read off the loop since #1390',
    // git-ports.ts and repo-git.ts create no process themselves since Tynn #532: git-exec.ts does, where it is routed.
    'src/main/git-exec.ts': 'repo panel git calls in the window (files host, #1387 P2); genie-host routes them to its spawn host (Tynn #532)',
    'src/main/service-exec.ts': "a person's or an agent's `services exec` command, streamed (#1387 P5)",
    'src/main/plugin-runner.ts': 'plugin processes (#1387 P3)',
    'src/main/tailscale-cli.ts': 'Tailscale install/up, on a person\'s click (#1387 P5)',
    'src/main/remote-firewall.ts': 'the Windows firewall rule, elevated, on a person\'s click',
    'src/main/linux-password-store.ts': 'Linux keyring reads (#1387 P3, keychain in the host)',
};

const IMPORT = /(?:from\s+|require\()\s*['"](?:node:)?child_process['"]/;

function files(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name).replaceAll('\\', '/')] : []));
}

it('the Windows helper is never started on Electron main, and spawns nothing of its own', () => {
    expect(readFileSync('src/main/windows-helper.ts', 'utf8')).not.toMatch(/node:child_process/);
    expect(readFileSync('src/main/private-credentials.ts', 'utf8')).toMatch(/\.type === 'browser' \? null : windowsHelper\(\)/);
});

describe('no process is created on Electron main (genie#1397)', () => {
    const spawning = [...files('src/main'), ...files('src/core')].filter((f) => IMPORT.test(readFileSync(f, 'utf8')));

    it('only the spawn host and the KNOWN list import node:child_process', () => {
        const unexpected = spawning.filter((f) => !SPAWN_HOST.has(f) && !(f in KNOWN));
        expect(unexpected, 'spawn through execFileRunner or the spawn host instead').toEqual([]);
    });

    it('a cloud provider’s sign-in program is started by genie-host alone (Tynn #752)', () => {
        const users = (module: string) => [...files('src/main'), ...files('src/core')].filter((f) => new RegExp(`^import (?!type ).*[/]${module}[.]js'`, 'm').test(readFileSync(f, 'utf8')));
        // The AWS profile is written by the same program, given to it by genie-host, which alone uses it too (Tynn #1462).
        expect(users('cloud-sign-in')).toEqual(['src/main/aws-profile.ts', 'src/main/genie-host.ts']);
        expect(users('aws-profile')).toEqual(['src/main/genie-host.ts']);
        expect(readFileSync('src/main/aws-profile.ts', 'utf8')).not.toMatch(/cloudProgramStarter|startCloudProgram/);
    });

    it('Electron main itself and the runner every Docker call goes through spawn nothing', () => {
        expect(spawning).not.toContain('src/main/main.ts');
        expect(spawning).not.toContain('src/main/toolchain-runner.ts');
    });

    it('the KNOWN list only shrinks: every entry still spawns (a moved module is taken off it)', () => {
        expect(Object.keys(KNOWN).filter((f) => !spawning.includes(f))).toEqual([]);
    });

    it('CONTROL: the scan finds a child_process import where one is (the spawn host\'s own exec)', () => {
        expect(spawning).toContain('src/main/spawn-exec.ts');
    });

    it('main.ts routes execFileRunner through the spawn host, and makes no pty of its own (the supervisor is genie-host’s: Tynn #1043)', () => {
        const main = readFileSync('src/main/main.ts', 'utf8');
        expect(main).toMatch(/routeExecThroughSpawnHost\(spawnHostNow\);/);
        expect(main).not.toMatch(/processPty|realFancyTermPort/);
    });
});
