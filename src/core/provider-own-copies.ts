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
 * MEASURED (2026-12-29, the real app 18.57950.1 and 20.3155.2): Linux, `~/.config/Claude-3p/claude-code/<version>/<build id>/claude`.
 * DOCUMENTED, not measured: that layout on Windows and in the ordinary folder, which the app fills only once somebody has signed in
 * (claude.com/docs/third-party/claude-desktop/installation-troubleshooting, "Endpoint security software"); the places of `Claude-3p`
 * on Windows (/data-storage, "Where data lives"); and `Claude-Data` as a data folder (code.claude.com/docs/en/desktop, "Run the Code
 * tab on Windows virtual desktops"), where `claude-code` directly in it is taken from its neighbours.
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
    const data = [...parents.flatMap((dir) => DESKTOP_DATA.map((name) => join(dir, name))), ...(local ? [join(local, 'Claude-Data')] : [])];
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
