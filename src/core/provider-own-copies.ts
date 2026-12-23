/** The copies of Claude Code other apps keep for themselves (Tynn #1229): not looked for yet. */
export interface OwnCopy {
    /** The app, as its person knows it. */
    readonly app: string;
    readonly file: string;
}

export interface OwnCopyPorts {
    readonly platform: NodeJS.Platform;
    /** An environment variable, by the platform's own rule for its name's case. */
    readonly variable: (name: string) => string | undefined;
    readonly isFile: (path: string) => boolean;
    /** The names in a folder; none when it is not there. */
    readonly names: (dir: string) => readonly string[];
}

export function ownCopies(_provider: string, _ports: OwnCopyPorts): OwnCopy[] {
    return [];
}

export function notInstalledWords(name: string, _apps: readonly string[] = []): string {
    return `${name} is not installed on this machine`;
}
