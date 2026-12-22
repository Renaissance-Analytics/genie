import { posix, win32 } from 'node:path';

/**
 * WHICH COPY OF A PROVIDER'S CLI GENIE RUNS (Tynn #1155) — the one rule, for every provider CLI Genie manages.
 *
 * A machine can hold several: npm's, the vendor's own install, one left by an older Genie. PATH order used to pick the one
 * that ran, while an update always ran the vendor's installer, which writes ONE place. With an npm copy first on PATH each
 * host start updated a Codex no agent ran, measured the npm one, and said nothing had changed, for three weeks.
 *
 * THE RULE: 1. the program the person chose; 2. the copy in the place the vendor's installer writes ("Genie's copy"),
 * whatever PATH says; 3. the first on PATH, until the first update makes 2.
 *
 * Why this, and not "update whichever copy PATH finds, the way it was installed": there is no one such way (npm, pnpm, bun,
 * Volta, Scoop, each with its own prefix, and Genie's npm has another prefix than the person's); npm 12 leaves Claude Code
 * a placeholder; and it would change a person's own install. The vendor's place is the same for every CLI, needs no package
 * manager, and what Genie updates there is by construction what its agents run. Every other copy is left alone.
 */

/** `chosen`: the person's choice; `genie`: the vendor's place; else found by PATH: `npm`'s, or any other. */
export type CopyUsed = 'chosen' | 'genie' | 'npm' | 'path';

export interface ProviderCopy {
    readonly using: CopyUsed;
    readonly path: string;
    /** The other copies on this machine, in PATH order. */
    readonly others: readonly string[];
}

export interface CopyPorts {
    readonly platform: NodeJS.Platform;
    /** An environment variable, by the platform's own rule for its name's case. */
    readonly variable: (name: string) => string | undefined;
    readonly isFile: (path: string) => boolean;
    readonly readText: (path: string) => string;
    readonly realpath?: ((path: string) => string) | undefined;
    /** What a link names, whether or not that is there; `null` when it is no link. Absent = a link whose target is gone is not seen. */
    readonly linkTarget?: ((path: string) => string | null) | undefined;
}

/** Where each vendor's installer puts its program (read from the installers: install.ps1, install.sh). */
export function vendorPlace(provider: string, ports: Pick<CopyPorts, 'platform' | 'variable'>): { readonly dir: string; readonly file: string } | null {
    const win = ports.platform === 'win32';
    const at = (dir: string | null | undefined) => (dir ? { dir, file: win ? win32.join(dir, `${provider}.exe`) : posix.join(dir, provider) } : null);
    const home = ports.variable(win ? 'USERPROFILE' : 'HOME');
    const localBin = home ? (win ? `${home}\\.local\\bin` : `${home}/.local/bin`) : null;
    if (provider === 'claude') return at(localBin);
    if (provider === 'codex') {
        const local = ports.variable('LOCALAPPDATA');
        return at(ports.variable('CODEX_INSTALL_DIR')?.trim() || (win ? (local ? `${local}\\Programs\\OpenAI\\Codex\\bin` : null) : localBin));
    }
    return null;
}

export const inNodeModules = (path: string): boolean => /[\\/]node_modules[\\/]/.test(path);
/** The vendors' own version folders, which their installers link the program to. */
const VENDOR_STORE = /\/claude\/versions\/|\/packages\/(?:standalone|app-server-daemon)\//;

/**
 * Genie's copy, when it is there. On Linux the vendor's place is `~/.local/bin`, where a person's npm (prefix ~/.local) or
 * their own wrapper script can sit under the same name: that is theirs, `occupied`, and never replaced without asking.
 */
export function genieCopy(provider: string, ports: CopyPorts): { readonly file: string; readonly ours: boolean } | null {
    const place = vendorPlace(provider, ports);
    if (place === null || !ports.isFile(place.file)) return null;
    const real = ports.realpath?.(place.file) ?? place.file;
    const ours = !inNodeModules(real) && (ports.platform === 'win32' || VENDOR_STORE.test(real) || (real === place.file && !ports.readText(real).startsWith('#!')));
    return { file: place.file, ours };
}

/**
 * What sits in the vendor's place and is not Genie's (an npm link, a person's script): its installer would replace it. Asked
 * before every run of that installer (an update, a repair, an install; Tynn #1185), whether or not PATH leads there, and also
 * of a link whose target is gone: it is still the person's, unless it leads to the vendor's own version folders.
 */
export function occupiedPlace(provider: string, ports: CopyPorts): string | null {
    const copy = genieCopy(provider, ports);
    if (copy !== null) return copy.ours ? null : copy.file;
    const place = vendorPlace(provider, ports);
    const target = place === null ? null : ports.linkTarget?.(place.file) ?? null;
    return target === null || (VENDOR_STORE.test(target) && !inNodeModules(target)) ? null : place!.file;
}

/** Every copy of the CLI here: the first in each PATH folder (`onPath`, in order), then the vendor's place. One file is one copy. */
export function otherCopies(provider: string, used: string, onPath: readonly string[], ports: CopyPorts): string[] {
    const key = (path: string) => { const real = ports.realpath?.(path) ?? path; return ports.platform === 'win32' ? real.toLowerCase() : real; };
    const seen = new Set([key(used)]);
    const place = genieCopy(provider, ports);
    return [...onPath, ...(place ? [place.file] : [])].filter((path) => {
        const k = key(path);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
    });
}
