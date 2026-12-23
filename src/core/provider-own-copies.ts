import { posix, win32 } from 'node:path';

/**
 * THE COPIES OTHER APPS KEEP FOR THEMSELVES (Tynn #1229). Claude desktop and the VS Code extension each bring a Claude Code
 * of their own, so Claude works in both on a machine where Claude Code is not installed. They are looked for only then, to say
 * so beside Install, and are never run: each app downloads, replaces and removes its copy when it likes, and the vendor says
 * what else needs `claude` installs Claude Code itself (code.claude.com/docs/en/vs-code-settings, "Run the Claude Code CLI
 * with VS Code": the extension's copy "is for the chat panel"; /desktop, "Claude Code version in the Code tab").
 */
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

const EDITORS: ReadonlyArray<readonly [app: string, folder: string]> = [['VS Code', '.vscode'], ['VS Code', '.vscode-insiders'], ['Cursor', '.cursor']];
/** Claude desktop's package on Windows, whose writes to AppData Windows keeps in the package's own folder. */
const DESKTOP_PACKAGE = 'Packages\\Claude_pzs8sxrjxfjjc\\LocalCache';

/** One copy per app, and only a program that is really there. */
export function ownCopies(provider: string, ports: OwnCopyPorts): OwnCopy[] {
    if (provider !== 'claude') return [];
    const win = ports.platform === 'win32';
    const { join } = win ? win32 : posix;
    const program = win ? 'claude.exe' : 'claude';
    const home = ports.variable(win ? 'USERPROFILE' : 'HOME');
    const local = win ? ports.variable('LOCALAPPDATA') : undefined;
    const data = [
        win ? ports.variable('APPDATA') : home && join(home, '.config'),
        ...(local ? [local, join(local, DESKTOP_PACKAGE, 'Roaming'), join(local, DESKTOP_PACKAGE, 'Local')] : []),
    ];
    const found: OwnCopy[] = [];
    const add = (app: string, files: readonly string[]): void => {
        const file = found.some((copy) => copy.app === app) ? undefined : files.find((path) => ports.isFile(path));
        if (file !== undefined) found.push({ app, file });
    };
    // `<data>/Claude/claude-code/<version>/claude`: one folder per version.
    for (const dir of data) {
        if (!dir) continue;
        const versions = join(dir, 'Claude', 'claude-code');
        add('Claude desktop', ports.names(versions).map((version) => join(versions, version, program)));
    }
    // `~/.vscode/extensions/anthropic.claude-code-<version>-<platform>/resources/native-binary/claude`.
    if (!home) return found;
    for (const [app, folder] of EDITORS) {
        const extensions = join(home, folder, 'extensions');
        add(app, ports.names(extensions).filter((name) => /^anthropic\.claude-code-\d/i.test(name)).map((name) => join(extensions, name, 'resources', 'native-binary', program)));
    }
    return found;
}

/** Not installed, in one sentence: with the apps that have a copy of their own, when there are any. */
export function notInstalledWords(name: string, apps: readonly string[] = []): string {
    if (apps.length === 0) return `${name} is not installed on this machine`;
    const who = apps.length === 1 ? apps[0] : `${apps.slice(0, -1).join(', ')} and ${apps.at(-1)}`;
    return `${name} is not installed: ${who} ${apps.length === 1 ? 'keeps its own copy' : 'keep their own copies'}, and Genie needs ${name} itself`;
}
