/**
 * PACMAN'S OUTPUT, READ (Tynn #968) — pure parsers over what pacman prints, captured on omarchy-genie, and the
 * partial-upgrade rule. Nothing here runs a process; main/pacman.ts asks pacman and hands the text here.
 */

/** The repositories Genie installs from: Arch's official ones. Never the AUR, never a third-party repository. */
export const OFFICIAL_REPOSITORIES: readonly string[] = ['core', 'extra', 'multilib'];

/** `pacman -Q`: `<name> <version>` per line. Warnings and errors (on any stream) are skipped. */
export function parsePacmanQ(output: string): Map<string, string> {
    const out = new Map<string, string>();
    for (const line of output.split(/\r?\n/)) {
        const m = /^([a-z0-9@._+-]+) (\S+)$/.exec(line.trim());
        if (m && !/^(warning|error):?$/.test(m[1]!)) out.set(m[1]!, m[2]!);
    }
    return out;
}

/** A pacman version as the tool itself reports it: `1:29.9.2-1` → `29.9.2` (no epoch, no pkgrel). */
export function pacmanVersion(version: string): string {
    return version.replace(/^\d+:/, '').replace(/-[^-]+$/, '');
}

/** `pacman -Si`: each package block's repository and version, by name. */
export function parsePacmanSi(output: string): Map<string, { repository: string; version: string }> {
    const out = new Map<string, { repository: string; version: string }>();
    for (const block of output.split(/\r?\n\s*\r?\n/)) {
        const field = (key: string) => new RegExp(`^${key}\\s*:\\s*(\\S+)`, 'm').exec(block)?.[1];
        const name = field('Name');
        const repository = field('Repository');
        const version = field('Version');
        if (name && repository && version) out.set(name, { repository, version });
    }
    return out;
}

/** `pacman -Sp --print-format '%n %v'`: the packages a transaction would install. */
export function parsePacmanTargets(output: string): Array<{ name: string; version: string }> {
    const out: Array<{ name: string; version: string }> = [];
    for (const line of output.split(/\r?\n/)) {
        const m = /^([a-z0-9@._+-]+) (\S+)$/.exec(line.trim());
        if (m && !/^(warning|error|::)/.test(line)) out.push({ name: m[1]!, version: m[2]! });
    }
    return out;
}

/**
 * `pacman -Qu`: each installed package the sync databases have newer, `name old -> new`. A line pacman marks
 * `[ignored]` is a package the person holds in pacman.conf (IgnorePkg); `pacman -Syu` leaves it too, so it is theirs
 * and not counted.
 */
export function parsePacmanQu(output: string): Array<{ name: string; from: string; to: string }> {
    const out: Array<{ name: string; from: string; to: string }> = [];
    for (const line of output.split(/\r?\n/)) {
        const m = /^([a-z0-9@._+-]+) (\S+) -> (\S+)$/.exec(line.trim());
        if (m) out.push({ name: m[1]!, from: m[2]!, to: m[3]! });
    }
    return out;
}

/**
 * THE WHOLE-SYSTEM RULE (Tynn #785). Installing from sync databases newer than the installed system is a partial
 * upgrade, whatever the transaction lists: Arch's php 8.5.13 links libssl.so.4 and declares no openssl dependency, so
 * `pacman -Sp php` is php alone while the machine still has openssl 3 — pacman installs it and it cannot start
 * (job 1214-083311-fdb1ea). Package metadata does not say every library a binary loads, so the only check that holds
 * is that nothing installed is behind: the installed packages the repositories have newer, other than `own` (an
 * update moves its own package), as `name old → new`.
 */
export function behindRepositories(pending: ReadonlyArray<{ readonly name: string; readonly from: string; readonly to: string }>, own: readonly string[]): string[] {
    return pending.filter((p) => !own.includes(p.name)).map((p) => `${p.name} ${p.from} → ${p.to}`);
}

/**
 * What "Update system, then install/update" would update (Tynn #785): `name old → new` each, the kernels among them,
 * and what follows the system update (the install, or the update, the person asked for).
 */
export interface SystemUpdateOffer {
    readonly packages: readonly string[];
    readonly kernel: readonly string[];
    readonly verb: 'install' | 'update';
}

/**
 * The kernels among what updates: a kernel package (`linux`, `linux-lts`, Omarchy's `linux-omarchy`), never its headers,
 * docs, firmware or the API headers. A new kernel is loaded only by a restart.
 */
export function kernelPackages(pending: ReadonlyArray<{ readonly name: string }>): string[] {
    return pending.map((p) => p.name).filter((n) => /^linux(-[a-z0-9]+)?$/.test(n) && !/^linux-(firmware|api|docs|headers|tools)$/.test(n));
}

export function systemUpdateOffer(pending: ReadonlyArray<{ readonly name: string; readonly from: string; readonly to: string }>, verb: 'install' | 'update'): SystemUpdateOffer {
    return { packages: pending.map((p) => `${p.name} ${p.from} → ${p.to}`), kernel: kernelPackages(pending), verb };
}

/** The prompt's first item for a whole-system update: how many packages, and whether the kernel is among them. */
export function systemUpdateItem(pending: ReadonlyArray<{ readonly name: string }>): string {
    const n = pending.length;
    return `update ${n} system package${n === 1 ? '' : 's'}${kernelPackages(pending).length > 0 ? ', the kernel among them' : ''}`;
}

/** What the result says when a kernel was updated: only a restart loads it. `null` when none was. */
export function kernelRestartNote(pending: ReadonlyArray<{ readonly name: string }>): string | null {
    const k = kernelPackages(pending);
    return k.length > 0 ? `the kernel was updated (${k.join(', ')}): restart the computer to load it` : null;
}

/**
 * Why an install or update alone is not run on a system behind its repositories, in plain words (Tynn #785: a normal
 * state, said as a notice, not an error). The card says it in its own words from the offer; this is what an agent reads.
 */
export function behindWords(count: number, verb: 'install' | 'update', tool: string): string {
    return `Your system is ${count} package${count === 1 ? '' : 's'} behind Arch; ${verb === 'install' ? 'installing' : 'updating'} ${tool} on its own could leave it unable to start`;
}

/**
 * THE PARTIAL-UPGRADE RULE. The installed packages a transaction would upgrade, other than the ones asked for (`own`:
 * an update moves its own package), as `name old → new`. Empty = the transaction only adds packages, so refreshing
 * the sync database for it upgrades nothing behind the person's back. Arch does not support a partial upgrade; an
 * install that would make one is refused by these names.
 */
export function upgradedByInstall(targets: ReadonlyArray<{ readonly name: string; readonly version: string }>, installed: ReadonlyMap<string, string>, own: readonly string[]): string[] {
    return targets
        .filter((t) => !own.includes(t.name) && installed.has(t.name) && installed.get(t.name) !== t.version)
        .map((t) => `${t.name} ${installed.get(t.name)} → ${t.version}`);
}
