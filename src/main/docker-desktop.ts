import { statSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import { findProgram } from '../core/program-lookup.js';
import { execFileRunner } from './toolchain-runner.js';

/**
 * STARTING DOCKER OUTSIDE EVERY PROCESS GENIE ENDS (Tynn #1156; the rules are core/docker-keeper.ts).
 *
 * WINDOWS: Docker Desktop.exe is handed to the person's own desktop shell, as a double click is. `explorer.exe <file>` passes
 * the file to the running shell and ends, so Docker is a child of nothing of Genie's, is in no job of Genie's, holds none of
 * Genie's handles and has none of Genie's environment. A child of a Genie process would share all four.
 *
 * LINUX: Docker Desktop is a systemd user service, started as one. The distro's engine is a system service and starting it
 * needs a password, so it is never started by itself: the person's Start (main/docker-engine.ts) does. Both run under systemd,
 * outside every agent's tree. macOS: `open`, which hands it to launchd.
 *
 * Nothing is exempted from any agent's containment: what an agent starts still ends with it.
 */
export interface DockerApp {
    readonly canStart: () => Promise<boolean>;
    readonly start: () => Promise<void>;
    /** The keeper's waits; the real clock when absent. */
    readonly sleep?: (ms: number) => Promise<void>;
}

export interface DockerAppPorts {
    readonly platform: NodeJS.Platform;
    readonly env: NodeJS.ProcessEnv;
    /** The `docker` command's whole path, or null. */
    readonly dockerCli: () => string | null;
    readonly isFile: (path: string) => boolean;
    readonly run: (binary: string, args: readonly string[]) => Promise<{ readonly exitCode: number; readonly stdout: string }>;
}

const UNIT = 'docker-desktop';

export function dockerApp(ports: DockerAppPorts = realPorts()): DockerApp {
    if (ports.platform === 'win32') {
        const exe = (): string | null => {
            const cli = ports.dockerCli();
            const at = [
                // <install>\resources\bin\docker.exe beside <install>\Docker Desktop.exe
                ...(cli ? [win32.resolve(win32.dirname(cli), '..', '..')] : []),
                win32.join(ports.env['ProgramFiles'] ?? 'C:\\Program Files', 'Docker', 'Docker'),
                ...(ports.env['LOCALAPPDATA'] ? [win32.join(ports.env['LOCALAPPDATA'], 'Programs', 'DockerDesktop')] : []),
            ];
            return at.map((dir) => win32.join(dir, 'Docker Desktop.exe')).find(ports.isFile) ?? null;
        };
        return {
            canStart: async () => exe() !== null,
            start: async () => {
                const found = exe();
                if (found === null) throw new Error('Docker Desktop was not found on this machine');
                // Its exit code says nothing (1 on success): what is believed is Docker answering.
                await ports.run(win32.join(ports.env['SystemRoot'] ?? 'C:\\Windows', 'explorer.exe'), [found]);
            },
        };
    }
    if (ports.platform === 'darwin') {
        const app = posix.join('/Applications', 'Docker.app');
        return {
            canStart: async () => ports.isFile(posix.join(app, 'Contents', 'Info.plist')),
            start: async () => { must(await ports.run('open', ['-g', app]), 'open'); },
        };
    }
    return {
        canStart: async () => (await ports.run('systemctl', ['--user', 'cat', UNIT])).exitCode === 0,
        start: async () => { must(await ports.run('systemctl', ['--user', 'start', UNIT]), 'systemctl'); },
    };
}

function must(r: { readonly exitCode: number; readonly stdout: string }, what: string): void {
    if (r.exitCode !== 0) throw new Error(r.stdout.trim().split(/\r?\n/)[0] || `${what} exited ${r.exitCode}`);
}

function realPorts(): DockerAppPorts {
    return {
        platform: process.platform,
        env: process.env,
        dockerCli: () => findProgram('docker', { platform: process.platform, env: process.env }),
        isFile: (path) => { try { return statSync(path).isFile(); } catch { return false; } },
        run: (binary, args) => execFileRunner(binary, args, { timeoutMs: 60_000 }),
    };
}
