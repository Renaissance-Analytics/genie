import { join, posix, win32 } from 'node:path';
import type { HostRecord } from '../core/engine-protocol.js';
import { clientBuildOf } from '../core/launcher-link.js';
import { parseTrackBuild } from '../core/protocol-version.js';

/*
 * WHERE THE LAUNCHER IS, AND WHICH HOST IT LOOKS AFTER (Tynn #1456), for a process no launcher started. The launcher says
 * its own place in `<data root>/runtime/launcher.json` (`exe`); a launcher from before that is looked for where its
 * installer puts it.
 */

/** What finding the launcher needs, behind ports so it is tested with no files. */
export interface LauncherPlacePorts {
    readonly runtimeDir: string;
    readonly execPath: string;
    readonly platform: NodeJS.Platform;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly home: string;
    readonly read: (file: string) => string | null;
    readonly exists: (file: string) => boolean;
    readonly alive: (pid: number) => boolean;
}

interface LauncherRecord {
    readonly pid: number | null;
    readonly exe: string | null;
}

/** The record the launcher left in this data root; `null` when none ever ran here (or it cannot be read). */
function launcherRecord(ports: LauncherPlacePorts): LauncherRecord | null {
    const text = ports.read(join(ports.runtimeDir, 'launcher.json'));
    if (text === null) return null;
    try {
        const said = JSON.parse(text) as { pid?: unknown; exe?: unknown } | null;
        if (said === null || typeof said !== 'object') return null;
        return { pid: typeof said.pid === 'number' && said.pid > 0 ? said.pid : null, exe: typeof said.exe === 'string' ? said.exe : null };
    } catch {
        return null;
    }
}

/** A launcher by its whole path, ending in `Genie.exe` or `genie`. A bare name would be looked up in the working folder. */
function isLauncherPath(file: string, platform: NodeJS.Platform): boolean {
    return platform === 'win32' ? /^[A-Za-z]:[\\/](?:.*[\\/])?Genie\.exe$/i.test(file) : /^\/(?:.*\/)?genie$/.test(file);
}

/** The launcher's program, or `null` when none is installed here. */
export function launcherProgram(ports: LauncherPlacePorts): string | null {
    const local = ports.env.LOCALAPPDATA;
    const installed = ports.platform !== 'win32' ? posix.join(ports.home, '.local', 'bin', 'genie') : local ? win32.join(local, 'Programs', 'Genie', 'Genie.exe') : null;
    for (const file of [launcherRecord(ports)?.exe ?? null, installed]) {
        if (file !== null && isLauncherPath(file, ports.platform) && ports.exists(file)) return file;
    }
    return null;
}

/**
 * Whether a launcher looks after the host of this data root: this process is a client's own program, or the running host
 * is one of a launcher's builds, or a launcher ran in this data root and still runs or is still installed. An installed
 * launcher that never ran here is another data root's; the record of a launcher that is gone is nobody's.
 */
export function launcherOwnsHost(ports: LauncherPlacePorts, host: HostRecord | null): boolean {
    if (clientBuildOf(ports.execPath) !== null) return true;
    if (host !== null && !host.build.includes('+') && parseTrackBuild(host.build) !== null && ports.alive(host.pid)) return true;
    const launcher = launcherRecord(ports);
    return launcher !== null && ((launcher.pid !== null && ports.alive(launcher.pid)) || launcherProgram(ports) !== null);
}
