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
/**
 * Claude desktop's data folders: `Claude`, and `Claude-3p` when a company's gateway answers it instead of an account (Tynn #1531).
 * On Windows the ordinary one is today a folder in `%LOCALAPPDATA%/Claude-Data`, by the package's name.
 * MEASURED (2026-12-29, the real app): `claude-code/<version>/<build id>/claude` directly in `Claude-3p`, which is in `~/.config` on
 * Linux (18.57950.1 and 20.3155.2) and in `%LOCALAPPDATA%` on Windows (20.3155.2); and, with nobody signed in, that the app on
 * Windows has `Claude-Data/claude_pzs8sxrjxfjjc` as its data folder.
 * NOT MEASURED: `claude-code` in the ordinary data folder, which the app fills only once somebody has signed in: taken to be as in
 * `Claude-3p`. The other places of `Claude-3p` on Windows are the vendor's words (claude.com/docs/third-party/claude-desktop/data-storage).
 */
const DESKTOP_DATA = ['Claude', 'Claude-3p'];

/** One copy per app, and only a program that is really there. */
export function ownCopies(provider: string, ports: OwnCopyPorts): OwnCopy[] {
    if (provider !== 'claude') return [];
    const win = ports.platform === 'win32';
    const { join } = win ? win32 : posix;
    const program = win ? 'claude.exe' : 'claude';
    const home = ports.variable(win ? 'USERPROFILE' : 'HOME');
    const local = win ? ports.variable('LOCALAPPDATA') : undefined;
    const parents = [
        win ? ports.variable('APPDATA') : home && join(home, '.config'),
        ...(local ? [local, join(local, DESKTOP_PACKAGE, 'Roaming'), join(local, DESKTOP_PACKAGE, 'Local')] : []),
    ].filter((dir) => dir !== undefined && dir !== '') as string[];
    const data = [...parents.flatMap((dir) => DESKTOP_DATA.map((name) => join(dir, name))), ...(local ? ports.names(join(local, 'Claude-Data')).map((name) => join(local, 'Claude-Data', name)) : [])];
    const found: OwnCopy[] = [];
    const add = (app: string, files: readonly string[]): void => {
        const file = found.some((copy) => copy.app === app) ? undefined : files.find((path) => ports.isFile(path));
        if (file !== undefined) found.push({ app, file });
    };
    // `claude-code/<version>/<build id>/claude`; without the build's folder too, as it was looked for before.
    for (const dir of data) {
        const versions = join(dir, 'claude-code');
        add('Claude desktop', ports.names(versions).flatMap((version) => {
            const own = join(versions, version);
            return [join(own, program), ...ports.names(own).map((build) => join(own, build, program))];
        }));
    }
    // `~/.vscode/extensions/anthropic.claude-code-<version>-<platform>/resources/native-binary/claude`.
    if (!home) return found;
    for (const [app, folder] of EDITORS) {
        const extensions = join(home, folder, 'extensions');
        add(app, ports.names(extensions).filter((name) => /^anthropic\.claude-code-\d/i.test(name)).map((name) => join(extensions, name, 'resources', 'native-binary', program)));
    }
    return found;
}
