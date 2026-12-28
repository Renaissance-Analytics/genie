import type { HostRecord } from '../core/engine-protocol.js';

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

export function launcherProgram(_ports: LauncherPlacePorts): string | null {
    return null;
}

export function launcherOwnsHost(_ports: LauncherPlacePorts, _host: HostRecord | null): boolean {
    return false;
}
