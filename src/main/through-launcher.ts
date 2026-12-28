export function handedArgs(_argv: readonly string[]): string[] {
    return [];
}

export interface ThroughLauncherPorts {
    /** The launcher's program, or `null` when none is installed here. */
    readonly program: () => string | null;
    /** Starts it; answers its exit code, `running` when it has not ended within the wait, or `failed` when it could not start. */
    readonly start: (program: string, args: readonly string[]) => Promise<number | 'running' | 'failed'>;
    readonly log: (line: string) => void;
}

export async function openThroughLauncher(_ports: ThroughLauncherPorts, _argv: readonly string[]): Promise<string | null> {
    return null;
}
