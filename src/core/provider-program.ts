import { posix, win32 } from 'node:path';
import { genieCopy, inNodeModules, occupiedPlace, otherCopies, type CopyPorts, type CopyUsed, type ProviderCopy } from './provider-copies.js';
import { findProgram } from './program-lookup.js';
import { providerLogin } from './provider-login.js';
import { PROVIDER_PROGRAM_PROBLEM, isProviderProgramProblem, providerOfProgramProblem } from './provider-program-words.js';

export { isProviderProgramProblem, providerOfProgramProblem };

/**
 * WHICH PROGRAM A PROVIDER RUNS AS ON WINDOWS (Tynn #577). The driver finds a provider on PATH itself and takes an .exe or
 * an npm shim. Any other batch file it refuses, rightly: running one needs cmd.exe, which interprets its arguments. People
 * have those (pnpm, Volta, Scoop, a hand-made wrapper), so Genie finds the program behind the wrapper and passes its whole
 * path. It reads the wrapper and never runs it, and it never answers with a batch file.
 *
 * Before any of that, on every platform: which COPY, when a machine has several (Tynn #1155, the rule in provider-copies.ts).
 */
export interface ProviderProgramPorts {
    readonly platform: NodeJS.Platform;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly isFile: (path: string) => boolean;
    /** Whether it is a file, or leads to one, that may be run. Asked on Linux and macOS only. */
    readonly runs?: (path: string) => boolean;
    readonly readText: (path: string) => string;
    /** The program the person chose for this provider, or `null`. */
    readonly chosen: (provider: string) => string | null;
    /** Where a link leads (the path itself when it is not one). Absent = no link is followed. */
    readonly realpath?: (path: string) => string;
    /** What a link names, there or not; `null` when it is no link (provider-copies.ts `occupiedPlace`). */
    readonly linkTarget?: (path: string) => string | null;
    /** Why a path `isFile` says no to could not be looked at, when its folder does name it; `null` when it is just not there. */
    readonly barred?: (path: string) => string | null;
}

export type ProviderProgram =
    | { kind: 'default' }
    | { kind: 'found'; path: string; using: CopyUsed }
    | { kind: 'wrapper'; file: string };

const WHOLE = /^[A-Za-z]:[\\/]|^\\\\/;
const NPM_SHIM = /"%_prog%"\s+"%dp0%\\([^"%\r\n]+)"\s+%\*\s*$/m;
const RUNNABLE = /\.(exe|com|js|mjs|cjs)$/i;
const PROGRAM = /\.(exe|com)$/i;
/** What a start knows what to do with; a name with no ending is looked up by Windows itself. */
const STARTED = /\.(exe|com|js|mjs|cjs|cmd|bat)$|[\\/][^\\/.]+$/i;
export type ProviderStartPorts = Pick<ProviderProgramPorts, 'platform' | 'env' | 'isFile' | 'readText'>;
/** A tool whose absence a refusal is about: whoever shows it leads to where it is installed. */
export type NeedsTool = 'node';
/** `itself`: the program and its first words, to start with no shell at all; `null` where only a shell can (a batch file, a bare name, Linux and macOS). `refused`: why nothing may be started, with no full stop. */
export type ProviderStart =
    | { readonly words: readonly string[]; readonly file: string; readonly itself: readonly string[] | null; readonly refused?: undefined }
    | { readonly refused: string; /** What is missing that Genie's Toolchain installs (Tynn #1767). */ readonly needs?: NeedsTool };
/** What a wrapper starts the real program WITH. Never the answer. */
const INTERPRETERS = new Set(['node', 'nodejs', 'cmd', 'powershell', 'pwsh', 'bash', 'sh', 'wscript', 'cscript', 'volta', 'npx', 'npm', 'pnpm', 'conhost', 'where']);
const PACKAGES: Readonly<Record<string, { name: string; entries: readonly string[] }>> = {
    claude: { name: '@anthropic-ai\\claude-code', entries: ['bin\\claude.exe', 'cli.js'] },
    codex: { name: '@openai\\codex', entries: ['bin\\codex.js'] },
};
/** The folder WinGet unpacks a package to when it may not make a link: the package, then its source. */
const WINGET_PACKAGES: Readonly<Record<string, string>> = { claude: 'Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe' };
/**
 * An older Claude desktop puts a `Claude.exe` of its own among the Store apps' commands, ahead of Claude Code on PATH
 * (code.claude.com/docs/en/troubleshoot-install). It opens that app, so it is no Claude Code (Tynn #1229).
 */
const DESKTOP_APP = /[\\/]Microsoft[\\/]WindowsApps[\\/]claude\.exe$/i;

function variable(env: ProviderProgramPorts['env'], name: string): string | undefined {
    const lower = name.toLowerCase();
    return Object.entries(env).find(([key]) => key.toLowerCase() === lower)?.[1];
}

const copyPorts = (ports: ProviderProgramPorts): CopyPorts => ({
    platform: ports.platform, isFile: ports.isFile, readText: ports.readText, realpath: ports.realpath, linkTarget: ports.linkTarget,
    variable: (name) => (ports.platform === 'win32' ? variable(ports.env, name) : ports.env[name]),
});

/**
 * THERE, AND NOT TO BE OPENED (Tynn #1259): `look` found no program. The first place it asked about whose folder names one that this
 * computer would not let Genie look at, with why. `null`: there really is none.
 */
export function barredProgram(look: (ports: ProviderProgramPorts) => unknown, ports: ProviderProgramPorts): { readonly path: string; readonly why: string } | null {
    if (!ports.barred) return null;
    const not = new Set<string>();
    look({ ...ports, isFile: (path) => { const yes = ports.isFile(path); if (!yes) not.add(path); return yes; } });
    for (const path of not) {
        const why = DESKTOP_APP.test(path) ? null : ports.barred(path);
        if (why !== null) return { path, why };
    }
    return null;
}

/** What the driver would find for this name in each PATH folder, as it searches: absolute entries only, by PATHEXT on Windows. */
function* everyOnPath(provider: string, ports: ProviderProgramPorts): Generator<string> {
    if (ports.platform !== 'win32') {
        for (const directory of (ports.env['PATH'] ?? '').split(':')) {
            if (directory.startsWith('/') && ports.isFile(posix.join(directory, provider))) yield posix.join(directory, provider);
        }
        return;
    }
    const extensions = (variable(ports.env, 'pathext') ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
    for (const raw of (variable(ports.env, 'path') ?? '').split(';')) {
        const directory = raw.replace(/^"(.*)"$/, '$1');
        if (!WHOLE.test(directory)) continue;
        for (const extension of extensions) {
            const candidate = win32.join(directory, `${provider}${extension.toLowerCase()}`);
            if (ports.isFile(candidate)) { yield candidate; break; }
        }
    }
}

/** The same, without Claude desktop's own command. */
function* onPath(provider: string, ports: ProviderProgramPorts): Generator<string> {
    for (const file of everyOnPath(provider, ports)) if (!DESKTOP_APP.test(file)) yield file;
}

/** Whether `<provider>` by its bare name would open Claude desktop: the driver and cmd.exe take the first on PATH. */
export function opensDesktopApp(provider: string, ports: Pick<ProviderProgramPorts, 'platform' | 'env' | 'isFile'>): boolean {
    for (const file of everyOnPath(provider, ports as ProviderProgramPorts)) return DESKTOP_APP.test(file);
    return false;
}

function firstOnPath(provider: string, ports: ProviderProgramPorts): string | null {
    for (const file of onPath(provider, ports)) return file;
    return null;
}

/** What `<provider>` on PATH is (on Windows an .exe or a shim), as the driver searches; `null` when nothing is. */
export function providerOnPath(provider: string, ports: Pick<ProviderProgramPorts, 'platform' | 'env' | 'isFile'>): string | null {
    return firstOnPath(provider, ports as ProviderProgramPorts);
}

/** Which copy `used` is, and the others here. `path` is the file that runs; `used` the name that led to it. */
export function providerCopy(provider: string, using: CopyUsed, used: string, path: string, ports: ProviderProgramPorts): ProviderCopy {
    const at = copyPorts(ports);
    return {
        using: using === 'path' && inNodeModules(path) ? 'npm' : using, path: used,
        others: otherCopies(provider, used, [...onPath(provider, ports)], at),
    };
}

/** The file in the vendor's place that is not Genie's, or `null` (provider-copies.ts). */
export const occupiedBy = (provider: string, ports: ProviderProgramPorts): string | null => occupiedPlace(provider, copyPorts(ports));

/** The program or script a wrapper names, read from its text: the first that exists and is not an interpreter or a batch file. */
function namedByWrapper(file: string, text: string, ports: ProviderProgramPorts): string | null {
    const own = `${win32.dirname(file)}\\`;
    const tokens = [...text.matchAll(/"([^"\r\n]+)"|(?:^|[\s@(])((?:[A-Za-z]:[\\/]|%~dp0|%dp0%|%[A-Za-z_]+%)[^\s"()&|<>]*)/gm)].map((m) => m[1] ?? m[2] ?? '');
    for (const token of tokens) {
        let unknown = false;
        const expanded = token
            .replace(/%~dp0\\?|%dp0%\\?/gi, () => own)
            .replace(/%([A-Za-z_]+)%/g, (_all, name: string) => { const value = variable(ports.env, name); if (value === undefined) unknown = true; return value ?? ''; });
        if (unknown || !WHOLE.test(expanded) || !RUNNABLE.test(expanded)) continue;
        const path = win32.normalize(expanded);
        if (INTERPRETERS.has(win32.parse(path).name.toLowerCase())) continue;
        if (ports.isFile(path)) return path;
    }
    return null;
}

/** Where the common installers keep it, whatever the wrapper or PATH says. `programs`: only what starts by itself. */
function installed(provider: string, ports: ProviderProgramPorts, programs = false): string | null {
    const home = variable(ports.env, 'userprofile'), local = variable(ports.env, 'localappdata');
    const roaming = variable(ports.env, 'appdata'), shared = variable(ports.env, 'programfiles');
    const scoop = variable(ports.env, 'scoop') ?? (home ? `${home}\\scoop` : undefined);
    const pnpm = variable(ports.env, 'pnpm_home') ?? (local ? `${local}\\pnpm` : undefined);
    const known = PACKAGES[provider];
    const inPackage = (...roots: string[]): string[] => (known ? roots.flatMap((root) => known.entries.map((entry) => `${root}\\${known.name}\\${entry}`)) : []);
    const winget = [...(local ? [`${local}\\Microsoft\\WinGet`] : []), ...(shared ? [`${shared}\\WinGet`] : [])];
    const unpacked = WINGET_PACKAGES[provider];
    const candidates = [
        ...(scoop ? [`${scoop}\\apps\\${provider}\\current\\${provider}.exe`, `${scoop}\\apps\\${provider}-code\\current\\${provider}.exe`] : []),
        ...(known && local ? inPackage(`${local}\\Volta\\tools\\image\\packages\\${known.name}\\node_modules`, `${local}\\Volta\\tools\\image\\packages`) : []),
        ...(pnpm ? inPackage(`${pnpm}\\global\\5\\node_modules`) : []),
        ...winget.map((root) => `${root}\\Links\\${provider}.exe`),
        ...(unpacked ? winget.map((root) => `${root}\\Packages\\${unpacked}\\${provider}.exe`) : []),
        ...(roaming ? inPackage(`${roaming}\\npm\\node_modules`) : []),
    ];
    return candidates.find((path) => (!programs || PROGRAM.test(path)) && ports.isFile(path)) ?? null;
}

/**
 * What to run for a provider: the person's choice, then Genie's copy (provider-copies.ts), then what PATH has, then the
 * person's own copy in the vendor's place, then where npm and WinGet put it. The check and an agent's start both ask this.
 * `default`: leave it to the driver (not Windows, an .exe or npm shim comes first on PATH, or
 * nothing is there, which the driver says in its own words). `wrapper`: a batch file Genie found nothing behind.
 */
export function resolveProviderProgram(provider: string, ports: ProviderProgramPorts): ProviderProgram {
    const win = ports.platform === 'win32';
    const mine = genieCopy(provider, copyPorts(ports));
    const chosen = win ? ports.chosen(provider) : null;
    if (chosen !== null && WHOLE.test(chosen) && PROGRAM.test(chosen) && ports.isFile(chosen)) return { kind: 'found', path: chosen, using: mine?.file.toLowerCase() === chosen.toLowerCase() ? 'genie' : 'chosen' };
    if (mine?.ours) return { kind: 'found', path: mine.file, using: 'genie' };
    const first = firstOnPath(provider, ports);
    // The person's own in the vendor's place, and none on PATH: that one, by its whole path, as the driver would not find it.
    if (mine !== null && first === null) return { kind: 'found', path: mine.file, using: 'path' };
    if (!win) return { kind: 'default' };
    if (first === null) {
        const off = installed(provider, ports, true);
        return off === null ? { kind: 'default' } : { kind: 'found', path: off, using: 'path' };
    }
    // Left to the driver only when it would find this one: with Claude desktop's command ahead of it, its path is passed.
    const app = opensDesktopApp(provider, ports);
    if (!/\.(cmd|bat)$/i.test(first)) return app ? { kind: 'found', path: first, using: 'path' } : { kind: 'default' };
    const text = ports.readText(first);
    if (NPM_SHIM.test(text) && !app) return { kind: 'default' };
    const home = variable(ports.env, 'userprofile');
    const native = home ? `${home}\\.local\\bin\\${provider}.exe` : null;
    if (native !== null && ports.isFile(native)) return { kind: 'found', path: native, using: 'path' };
    const path = namedByWrapper(first, text, ports) ?? installed(provider, ports);
    return path !== null ? { kind: 'found', path, using: 'path' } : { kind: 'wrapper', file: first };
}

/** npm's batch shim names its target relative to itself, in both of its shapes (with a `%_prog%` interpreter, or none). */
const SHIM_TARGET = /"%dp0%\\([^"%\r\n]+)"/;
/**
 * The file an npm shim runs, read the way cmd runs it. The shim's `IF EXIST "%dp0%\node.exe" (SET "_prog=%dp0%\node.exe")
 * ELSE (SET "_prog=node")` is a PROBE for an optional interpreter, not the target: without that node.exe beside it cmd
 * runs `node` from PATH (Tynn #712). So conditionals and assignments are skipped, and the target is the first
 * `"%dp0%\..."` on a line that runs something.
 */
export function npmShimTarget(shimText: string): string | undefined {
    for (const line of shimText.split(/\r?\n/)) {
        if (/^\s*(?:IF\s|SET\s|\))/i.test(line)) continue;
        const target = SHIM_TARGET.exec(line)?.[1];
        if (target) return target;
    }
    return undefined;
}

/**
 * WHAT A TERMINAL STARTS FOR A PROVIDER (Tynn #1303): the words, and the file Windows runs for them. npm's `claude` is a batch file,
 * and Windows hands a batch file's arguments to cmd, which reads `&` and `%` in a folder's name as its own. So the program behind
 * it is started instead, as a session's driver does: the .exe, or the script with the node the shim would take. A wrapper nothing
 * can be read from stays as it is.
 *
 * THE ONE PLACE THAT DECIDES HOW A PROVIDER'S FILE IS STARTED (Tynn #1730): Take Over, the sign-in window, the check after it, a held
 * sign-in and who is signed in all ask here. pnpm's and other wrappers hide a script, and Windows does not run a script by its name:
 * it asks the person which app opens it, or gives a .js to its own script host. So a script always gets a node; with none, or with
 * a file nobody knows how to start, it is `refused`, never handed over.
 */
export function terminalProgram(provider: string, configured: string | undefined, ports: ProviderStartPorts): ProviderStart {
    const own = configured ?? provider;
    if (ports.platform !== 'win32') return { words: [own], file: own, itself: null };
    const file = configured ?? providerOnPath(provider, ports) ?? provider;
    const asItIs: ProviderStart = { words: [own], file, itself: PROGRAM.test(file) ? [file] : null };
    if (WHOLE.test(file) && !STARTED.test(file) && ports.isFile(file)) return { refused: `Genie does not know how to start ${file}. Choose ${providerLogin(provider)?.name ?? provider}’s own program` };
    const batch = /\.(cmd|bat)$/i.test(file);
    const behind = batch ? npmShimTarget(ports.readText(file)) : undefined;
    const target = behind === undefined ? file : win32.join(win32.dirname(file), behind);
    if ((batch && behind === undefined) || !RUNNABLE.test(target) || (batch && !ports.isFile(target))) return asItIs;
    if (PROGRAM.test(target)) return batch ? { words: [target], file: target, itself: [target] } : asItIs;
    const beside = win32.join(win32.dirname(file), 'node.exe');
    const node = batch && ports.isFile(beside) ? beside : findProgram('node', { platform: 'win32', env: { ...ports.env }, isFile: ports.isFile });
    // npm's batch file would only print cmd's words for it and end, and a script alone would go to Windows (Tynn #1767).
    if (node === null) return { refused: `${providerLogin(provider)?.name ?? provider} needs Node.js, and Genie found none on this computer. Install Node.js, then try again`, needs: 'node' };
    return { words: [node, target], file: node, itself: [node, target] };
}

/** One word of a terminal's command line (fancy-term-host `parseCommandLine`), or `null`: it cannot be written as one. */
export function commandWord(text: string): string | null {
    // One the person gave in quotes already is a word (GENIE2_CLAUDE_BINARY).
    if (/^"[^"]+"$/.test(text) || (text !== '' && !/\s/.test(text) && !text.startsWith('"'))) return text;
    return text.includes('"') ? null : `"${text}"`;
}

/** What is wrong when a wrapper hides the program, naming the file; `null` when nothing is. Ends without a full stop: callers go on. */
export function providerProgramProblem(provider: string, ports: ProviderProgramPorts): string | null {
    const program = resolveProviderProgram(provider, ports);
    return program.kind === 'wrapper' ? `${provider} on PATH ${PROVIDER_PROGRAM_PROBLEM}: ${program.file}. Choose ${provider}'s .exe` : null;
}
