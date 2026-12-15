import { HOST_TOOLS, type PackageManager } from '../core/toolchain.js';
import { OFFICIAL_REPOSITORIES, behindRepositories, pacmanVersion, parsePacmanQ, parsePacmanQu, parsePacmanSi, parsePacmanTargets, systemUpdateOffer, upgradedByInstall, type SystemUpdateOffer } from '../core/pacman.js';
import type { CommandRunner, LatestIndex } from './toolchain-prober.js';

/**
 * PACMAN'S SYNC DATABASE, READ WITHOUT ROOT (Tynn #968). Measured on omarchy-genie (jobs 1125-191309-39cf81 and
 * 1125-191913-5de173): the image has no sync databases at all, `pacman -Sy` needs root, and `fakeroot pacman -Sy` is
 * refused by pacman's own sandbox; `checkupdates` (pacman-contrib, on the image) refreshes a copy of its own, at
 * CHECKUPDATES_DB, as the user. Genie keeps that copy in its data folder and reads it with `pacman --dbpath`: what the
 * official repositories have now (`-Si`), and what an install would bring in (`-Sp`). The system's own databases are
 * left as they are until the person's elevated batch runs `pacman -Sy`.
 */

/** How long one refresh stands: a person's Check and an install right after it read the same databases. */
const REFRESH_MS = 30 * 60_000;

export interface PacmanSync {
    /** What the official repositories have for these packages; `null` when the databases could not be refreshed. */
    info(pkgs: readonly string[]): Promise<Map<string, { repository: string; version: string }> | null>;
    /** The transaction `pacman -S --needed <pkgs>` would be, from the same databases; `null` when it cannot be read. */
    targets(pkgs: readonly string[]): Promise<Array<{ name: string; version: string }> | null>;
    /** What is installed (`pacman -Q`). */
    installed(): Promise<Map<string, string>>;
    /** The installed packages the same databases have newer (`pacman -Qu`); `null` when they cannot be read. */
    pending(): Promise<Array<{ name: string; from: string; to: string }> | null>;
}

export function pacmanSync(ports: { run: CommandRunner; dbPath: string; now?: () => number }): PacmanSync {
    const now = ports.now ?? Date.now;
    let refreshed: { at: number; ok: Promise<boolean> } | null = null;
    const refresh = (): Promise<boolean> => {
        if (refreshed && now() - refreshed.at < REFRESH_MS && now() >= refreshed.at) return refreshed.ok;
        // checkupdates: 0 = updates listed, 2 = none; both mean the copy is current. 1 = it failed.
        const ok = ports.run('checkupdates', ['--nocolor'], { env: { CHECKUPDATES_DB: ports.dbPath } }).then((r) => r.exitCode === 0 || r.exitCode === 2, () => false);
        refreshed = { at: now(), ok };
        void ok.then((good) => { if (!good) refreshed = null; });
        return ok;
    };
    const read = async (args: readonly string[]): Promise<string | null> => {
        try {
            // C locale: -Si's field names ("Repository", "Version") are translated in a person's own language.
            return (await ports.run('pacman', args, { env: { LC_ALL: 'C' } })).stdout;
        } catch {
            return null;
        }
    };
    return {
        info: async (pkgs) => {
            if (!(await refresh())) return null;
            const out = await read(['-Si', '--dbpath', ports.dbPath, ...pkgs]);
            return out === null ? null : parsePacmanSi(out);
        },
        targets: async (pkgs) => {
            if (!(await refresh())) return null;
            const out = await read(['-Sp', '--print-format', '%n %v', '--needed', '--dbpath', ports.dbPath, ...pkgs]);
            return out === null ? null : parsePacmanTargets(out);
        },
        installed: async () => parsePacmanQ((await read(['-Q'])) ?? ''),
        // `-Qu` exits 1 when nothing is out of date; its output (none) says so, not its status.
        pending: async () => {
            if (!(await refresh())) return null;
            const out = await read(['-Qu', '--dbpath', ports.dbPath]);
            return out === null ? null : parsePacmanQu(out);
        },
    };
}

/** Where Genie keeps its copy of the sync databases. A Linux path, whatever the host it is planned on. */
export const pacmanDbPath = (dataDir: string): string => `${dataDir.replace(/[\\/]+$/, '')}/pacman-sync`;

/**
 * "LATEST" FOR A PACMAN TOOL: the version the official repositories have, as the tool itself says it (no epoch, no
 * pkgrel), so a card reads up-to-date or offers Update from what this machine could actually install. Every other tool,
 * and every other platform, asks `base` as before.
 */
export function withPacmanLatest(base: LatestIndex, ports: { packageManager: () => Promise<PackageManager | null>; sync: PacmanSync }): LatestIndex {
    return async (tool) => {
        const pkg = HOST_TOOLS.find((t) => t.name === tool)?.packages.pacman;
        if (!pkg || (await ports.packageManager()) !== 'pacman') return base(tool);
        try {
            const hit = (await ports.sync.info([pkg]))?.get(pkg);
            if (hit && OFFICIAL_REPOSITORIES.includes(hit.repository)) return { version: pacmanVersion(hit.version), source: `pacman (${hit.repository})` };
        } catch {
            // the honest unknown, below
        }
        return base(tool);
    };
}

/** One installed package the repositories have newer. */
export type PacmanPending = { readonly name: string; readonly from: string; readonly to: string };

/**
 * What the check came to: refused (with, for an install on a system behind, the offer to update the system first), or go
 * ahead (`behind`: what a whole-system update will move; empty unless it was asked for).
 */
export type PacmanCheck = { readonly refused: string; readonly offer?: SystemUpdateOffer } | { readonly behind: readonly PacmanPending[] };

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * THE CHECK BEFORE ANY PACMAN INSTALL OR UPDATE (the sync rule): the package is in an official repository; no installed
 * package is behind the repositories but `pkg` itself (Tynn #785, the whole-system rule: what a transaction lists is
 * not all it needs, since a library a binary loads may come from no dependency it declares); and the transaction
 * upgrades no installed package but `pkg` itself (an update) — nothing, for an install.
 *
 * An install on a system behind is refused WITH AN OFFER: Genie updates the whole system, then installs (the owner's
 * rule: Genie manages every install and upgrade). Asked with `wholeSystem` (the person confirmed that), what is behind
 * is the plan's, not a refusal.
 */
export async function pacmanCheck(sync: PacmanSync, tool: string, pkgs: readonly string[], verb: 'install' | 'update', wholeSystem = false): Promise<PacmanCheck> {
    const ing = verb === 'install' ? 'installing' : 'updating';
    const nothing = `nothing was ${verb === 'install' ? 'installed' : 'changed'}`;
    const info = await sync.info(pkgs);
    if (info === null) return { refused: `Genie could not read Arch's package databases (checkupdates failed), so it cannot check that ${ing} ${tool} upgrades nothing else; ${nothing}` };
    const missing = pkgs.find((p) => { const hit = info.get(p); return !hit || !OFFICIAL_REPOSITORIES.includes(hit.repository); });
    if (missing !== undefined) {
        return { refused: `${missing} is not in Arch's official repositories here (${OFFICIAL_REPOSITORIES.join(', ')}); Genie does not install from the AUR, so yay is not used` };
    }
    const pending = await sync.pending();
    if (pending === null) return { refused: `Genie could not read which installed packages Arch's repositories have newer, so it cannot check that ${ing} ${tool} is not a partial upgrade; ${nothing}` };
    const own = verb === 'update' ? pkgs : [];
    const behindNow = pending.filter((p) => !own.includes(p.name));
    if (wholeSystem && verb === 'install') return { behind: behindNow };
    if (behindNow.length > 0) {
        if (verb === 'install') {
            return {
                refused: `this system is behind Arch's repositories (${plural(behindNow.length, 'package')}), so installing ${tool} from them alone would be a partial upgrade Arch does not support; Genie can update the whole system first, then install ${tool}`,
                offer: systemUpdateOffer(behindNow),
            };
        }
        const behind = behindRepositories(pending, own);
        const named = behind.length > 3 ? `${behind.slice(0, 3).join(', ')} and ${behind.length - 3} more` : behind.join(', ');
        return { refused: `this system is behind Arch's repositories (${named}), so updating ${tool} from them now would be a partial upgrade Arch does not support; update the whole system first (omarchy-update, or pacman -Syu), then update ${tool}` };
    }
    const targets = await sync.targets(pkgs);
    if (targets === null) return { refused: `Genie could not work out what ${ing} ${tool} with pacman would change; ${nothing}` };
    const moved = upgradedByInstall(targets, await sync.installed(), own);
    if (moved.length > 0) return { refused: `${ing} ${tool} with pacman would also upgrade ${moved.join(', ')}, a partial upgrade Arch does not support; update the whole system first (omarchy-update, or pacman -Syu), then ${verb} ${tool}` };
    return { behind: [] };
}

/** The check as a refusal or `null` (go ahead), for an update. */
export async function pacmanPreflight(sync: PacmanSync, tool: string, pkgs: readonly string[], verb: 'install' | 'update'): Promise<string | null> {
    const r = await pacmanCheck(sync, tool, pkgs, verb);
    return 'refused' in r ? r.refused : null;
}
