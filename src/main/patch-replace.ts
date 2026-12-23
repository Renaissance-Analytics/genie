import { mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { crowdedLines, patchLine, type PatchGroup, type PatchOutcome } from '../core/patch-line.js';
import { exactPin, isExactPin, pickPinned } from '../core/php-versions.js';
import type { DefaultLang } from '../core/toolchain-defaults.js';
import type { RunningProcess } from './upgrade.js';

/**
 * A NEW PATCH TAKES THE OLDER ONE'S PLACE (Tynn #1237), for every language Genie installs. Of one line only the newest patch
 * stays: after an update, and at every update check for what earlier updates left behind. Different lines stay side by side.
 *
 * The older one goes LAST. First each running site on the line is moved to the new patch, one PHP worker at a time, and each has
 * to answer (site-manager.ts `movePhp`), so the site serves all the while. Then the default moves. Then, once nothing runs from
 * the older one, its folder goes. If the new patch does not answer, the sites are put back on the older one and the NEW one goes:
 * the next start of a site would choose it. Which one failed is remembered, so no background pass installs it again.
 *
 * An older patch stays, and its row says why, while: a site is held to exactly it (`=8.4.28`), something still runs from it, or
 * the person installed packages into it that the new one does not have (pip, gem, npm -g, a .NET workload).
 */
export interface PatchSite {
    readonly id: string;
    readonly host: string;
    /** `null` = it runs the default PHP. */
    readonly pin: string | null;
    readonly running: boolean;
}

/** `fault`: whether the new version did not answer, or the site could not be moved for a reason of its own (busy, stopped). */
export type MoveOutcome = { readonly ok: true } | { readonly ok: false; readonly fault: 'version' | 'site'; readonly reason: string };

export interface PatchReplacePorts {
    managed(lang: DefaultLang): ReadonlyArray<{ readonly version: string; readonly dir: string }>;
    remove(lang: DefaultLang, version: string): PatchRemoval | Promise<PatchRemoval>;
    defaultVersion(lang: DefaultLang): string | null;
    setDefault(lang: DefaultLang, version: string): { readonly kind: 'set' | 'cleared' } | { readonly kind: 'refused'; readonly reason: string };
    /** The php sites; `null` while they are not known (host start): then nothing is removed. */
    sites(): readonly PatchSite[] | null;
    /** Move a site's PHP to `to`; back to `back` when it does not answer. */
    moveSite(id: string, to: string, back: string): Promise<MoveOutcome>;
    /** Restart what else Genie runs from those folders (a queue worker, a dev server), and name it: it starts on the default. */
    restartUsers?(dirs: readonly string[]): Promise<readonly string[]>;
    /** What runs from a folder, by name; `null` = could not look. */
    inUse(dir: string): Promise<readonly string[] | null>;
    /** The packages the person added to `older` that `newer` does not have. */
    added(lang: DefaultLang, older: string, newer: string): readonly string[];
    /** The patches that did not serve, kept on disk. */
    readonly failures: { read(): Record<string, string>; write(all: Record<string, string>): void };
    log?(line: string): void;
    /** Between looks at a program that is ending. */
    pause?(ms: number): Promise<void>;
}
export type PatchRemoval = { readonly kind: 'removed'; readonly version: string } | { readonly kind: 'refused'; readonly reason: string };

const LOOKS = 20;
const LOOK_MS = 500;
const names = (all: readonly string[]): string => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}`);
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class PatchReplacer {
    readonly #ports: PatchReplacePorts;
    readonly #kept = new Map<string, string>();
    #tail: Promise<unknown> = Promise.resolve();

    constructor(ports: PatchReplacePorts) { this.#ports = ports; }

    /** Why an older patch is still here, for its row. */
    why(lang: DefaultLang, version: string): string | undefined { return this.#kept.get(`${lang}:${version}`); }

    /** Why a patch was taken away again, or `null`. */
    failure(lang: DefaultLang, version: string): string | null { return this.#ports.failures.read()[`${lang}:${version}`] ?? null; }

    /**
     * Each line of `lang` down to its newest patch. `installed`: that version was just installed, so the sites on its line move to
     * it whatever runs where, and only its line is looked at. One at a time; never rejects.
     */
    replace(lang: DefaultLang, options: { readonly installed?: string } = {}): Promise<PatchOutcome[]> {
        const run = this.#tail.then(() => this.#replace(lang, options));
        this.#tail = run.catch(() => undefined);
        return run.catch((error: unknown) => { this.#ports.log?.(`older patches of ${lang}: ${words(error)}`); return []; });
    }

    async #replace(lang: DefaultLang, { installed }: { readonly installed?: string }): Promise<PatchOutcome[]> {
        const have = this.#ports.managed(lang).map((m) => m.version);
        for (const key of [...this.#kept.keys()]) if (key.startsWith(`${lang}:`) && !have.includes(key.slice(lang.length + 1))) this.#kept.delete(key);
        const groups = crowdedLines(lang, have).filter((g) => installed === undefined || g.newest === installed);
        const out: PatchOutcome[] = [];
        for (const group of groups) out.push(await this.#line(lang, group, installed !== undefined));
        if (installed !== undefined && !out.some((o) => o.failed)) this.#remember(lang, installed, null);
        for (const o of out) {
            for (const version of [o.version, ...o.removed]) this.#kept.delete(`${lang}:${version}`);
            for (const k of o.kept) this.#kept.set(`${lang}:${k.version}`, k.why);
            this.#ports.log?.(`older patches of ${lang} ${o.line}: on ${o.version}; removed ${o.removed.join(', ') || 'none'}; kept ${o.kept.map((k) => `${k.version} (${k.why})`).join(', ') || 'none'}${o.failed ? `; ${o.failed.version} did not serve: ${o.failed.reason}` : ''}`);
        }
        return out;
    }

    async #line(lang: DefaultLang, { line, newest, older }: PatchGroup, fresh: boolean): Promise<PatchOutcome> {
        const p = this.#ports;
        const sites = lang === 'php' ? p.sites() : [];
        const all = p.managed(lang);
        const dirOf = (version: string) => all.find((m) => m.version === version)?.dir ?? null;
        const held = new Map<string, string>();
        for (const version of older) {
            const added = p.added(lang, version, newest);
            const exact = (sites ?? []).filter((s) => s.pin === exactPin(version)).map((s) => s.host);
            if (exact.length > 0) held.set(version, `${names(exact)} ${exact.length === 1 ? 'is' : 'are'} set to exactly this version`);
            else if (added.length > 0) held.set(version, `${added.length > 3 ? `${added.slice(0, 3).join(', ')} and ${added.length - 3} more` : names(added)} ${added.length === 1 ? 'is' : 'are'} installed in it`);
        }

        // The sites first. Pinned to the line (or to a patch of it), or on the default while the default is on the line.
        const before = p.defaultVersion(lang);
        const onLine = (s: PatchSite) => (s.pin === null || s.pin === '' ? before !== null && patchLine(lang, before) === line : !isExactPin(s.pin) && pickPinned(all, s.pin)?.version === newest);
        const moved: Array<{ id: string; host: string }> = [];
        let restarted: readonly string[] = [];
        const stuck: string[] = [];
        if (sites !== null && sites.some((s) => s.running && onLine(s)) && (fresh || await this.#anyInUse(older.map(dirOf)))) {
            const back = older[0]!;
            for (const site of sites.filter((s) => s.running && onLine(s))) {
                const outcome = await p.moveSite(site.id, newest, back).catch((error: unknown): MoveOutcome => ({ ok: false, fault: 'site', reason: words(error) }));
                if (outcome.ok) { moved.push(site); continue; }
                if (outcome.fault === 'site') { stuck.push(`${site.host}: ${outcome.reason}`); continue; }
                return await this.#undo(lang, line, newest, older, before, moved, `${site.host} did not work on it (${outcome.reason})`);
            }
        }

        // Then the default. One that holds the person's packages stays the default: `python` would lose them.
        if (before !== null && older.includes(before) && !(held.has(before) && p.added(lang, before, newest).length > 0)) {
            const set = p.setDefault(lang, newest);
            if (set.kind === 'refused') p.log?.(`older patches of ${lang}: ${newest} could not be made the default: ${set.reason}`);
        }
        const removed: string[] = [];
        const kept: Array<{ version: string; why: string }> = [];
        if (sites === null) return { lang, line, version: newest, removed, kept, moved: [] };
        // Only after an install: a pass in the background stops nothing the person did not touch.
        if (fresh && p.restartUsers) {
            try { restarted = await p.restartUsers(older.filter((v) => !held.has(v)).flatMap((v) => dirOf(v) ?? [])); } catch (error) { p.log?.(`older patches of ${lang}: what runs from them could not be restarted: ${words(error)}`); }
        }

        // Then what is left of the older ones.
        for (const version of older) {
            const why = held.get(version)
                ?? (p.defaultVersion(lang) === version ? 'it is still the default' : null)
                ?? (stuck.length > 0 ? stuck.join('; ') : null)
                ?? await this.#runsFrom(dirOf(version), fresh || moved.length > 0 || restarted.length > 0);
            if (why !== null) { kept.push({ version, why }); continue; }
            const gone = await p.remove(lang, version);
            if (gone.kind === 'removed') removed.push(version);
            else kept.push({ version, why: gone.reason });
        }
        return { lang, line, version: newest, removed, kept, moved: [...moved.map((m) => m.host), ...restarted] };
    }

    /** The new patch does not serve: the sites moved so far go back, the default too, and it is taken away. */
    async #undo(lang: DefaultLang, line: string, newest: string, older: readonly string[], before: string | null, moved: ReadonlyArray<{ readonly id: string; readonly host: string }>, reason: string): Promise<PatchOutcome> {
        const p = this.#ports;
        const back = older[0]!;
        for (const site of moved) await p.moveSite(site.id, back, back).catch((error: unknown) => { p.log?.(`older patches of ${lang}: ${site.host} could not be put back on ${back}: ${words(error)}`); });
        if (before === newest) p.setDefault(lang, back);
        this.#remember(lang, newest, reason);
        const gone = await p.remove(lang, newest);
        if (gone.kind === 'refused') p.log?.(`older patches of ${lang}: ${newest} does not serve and could not be taken away: ${gone.reason}`);
        return { lang, line, version: back, removed: [], kept: [], moved: [], failed: { version: newest, reason } };
    }

    async #anyInUse(dirs: ReadonlyArray<string | null>): Promise<boolean> {
        for (const dir of dirs) if (dir !== null && (await this.#ports.inUse(dir))?.length !== 0) return true;
        return false;
    }

    /** What still runs from it, as the row says it; a program just told to end gets ten seconds. */
    async #runsFrom(dir: string | null, ending: boolean): Promise<string | null> {
        if (dir === null) return null;
        for (let look = 1; ; look += 1) {
            const users = await this.#ports.inUse(dir);
            if (users === null) return 'Genie could not see whether something still runs from it';
            if (users.length === 0) return null;
            if (!ending || look >= LOOKS) return `${names(users)} still ${users.length === 1 ? 'runs' : 'run'} from it`;
            await (this.#ports.pause ?? ((ms: number) => new Promise<void>((r) => { setTimeout(r, ms); })))(LOOK_MS);
        }
    }

    #remember(lang: DefaultLang, version: string, reason: string | null): void {
        const all = this.#ports.failures.read();
        const key = `${lang}:${version}`;
        if ((all[key] ?? null) === reason) return;
        if (reason === null) delete all[key]; else all[key] = reason;
        try { this.#ports.failures.write(all); } catch (error) { this.#ports.log?.(`older patches: what did not serve could not be written down: ${words(error)}`); }
    }
}

/** The failures in a file of Genie's toolchain folder; an unreadable one is none. */
export function patchFailuresFile(path: string): PatchReplacePorts['failures'] {
    return {
        read: () => {
            try {
                const all: unknown = JSON.parse(readFileSync(path, 'utf8'));
                return typeof all === 'object' && all !== null ? Object.fromEntries(Object.entries(all).filter((e): e is [string, string] => typeof e[1] === 'string')) : {};
            } catch { return {}; }
        },
        write: (all) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, `${JSON.stringify(all, null, 2)}\n`, 'utf8'); },
    };
}

const real = (path: string): string => { try { return realpathSync.native(path); } catch { return path; } };

/** The programs running from `dir`, each named once. An empty listing is a look that failed: this process is always in it. */
export function programsUnder(dir: string, processes: readonly RunningProcess[], platform: NodeJS.Platform = process.platform): string[] | null {
    if (processes.length === 0) return null;
    const norm = (path: string) => { const p = path.replace(/[\\/]+/g, '/').replace(/^[/]{1,2}[?][/]/, ''); return platform === 'win32' ? p.toLowerCase() : p; };
    const roots = [...new Set([norm(dir), norm(real(dir))])].map((r) => `${r.replace(/[/]$/, '')}/`);
    const found = processes.filter((p) => roots.some((r) => norm(p.executable).startsWith(r))).map((p) => basename(p.executable.replace(/[\\]/g, '/')).replace(/ [(]deleted[)]$/, '').replace(/[.]exe$/i, ''));
    return [...new Set(found)];
}

/** Which of the processes Genie keeps (`pid` of each) runs a program from one of `dirs`, itself or below it. */
export function keptProcessesUnder(dirs: readonly string[], processes: readonly RunningProcess[], kept: ReadonlyArray<{ readonly id: string; readonly pid: number | null }>, platform: NodeJS.Platform = process.platform): string[] {
    const parents = new Map(processes.map((p) => [p.pid, p.parentPid]));
    const owners = new Map(kept.flatMap((k) => (k.pid === null ? [] : [[k.pid, k.id] as const])));
    const found = new Set<string>();
    for (const p of processes.filter((one) => dirs.some((dir) => (programsUnder(dir, [one], platform) ?? []).length > 0))) {
        const seen = new Set<number>();
        for (let pid: number | null | undefined = p.pid; pid !== null && pid !== undefined && !seen.has(pid); pid = parents.get(pid)) {
            seen.add(pid);
            const id = owners.get(pid);
            if (id !== undefined) { found.add(id); break; }
        }
    }
    return [...found];
}

const entries = (dir: string): string[] => { try { return readdirSync(dir); } catch { return []; } };

/** The packages installed in a version's own folder, by name. A layout Genie does not know has none. */
export function packagesIn(lang: DefaultLang, dir: string): string[] {
    const below = (parent: string, match: RegExp, ...rest: string[]) => entries(parent).filter((n) => match.test(n)).map((n) => join(parent, n, ...rest));
    switch (lang) {
        case 'node':
            return [join(dir, 'node_modules'), join(dir, 'lib', 'node_modules')].flatMap((root) => entries(root).flatMap((n) => (n.startsWith('@') ? entries(join(root, n)).map((m) => `${n}/${m}`) : n.startsWith('.') ? [] : [n])));
        case 'python':
            return [join(dir, 'Lib', 'site-packages'), ...below(join(dir, 'lib'), /^python[0-9.]+$/, 'site-packages')]
                .flatMap(entries).flatMap((n) => { const m = /^(.+?)-[0-9][^-]*[.]dist-info$/.exec(n); return m ? [m[1]!.toLowerCase()] : []; });
        case 'ruby':
            return below(join(dir, 'lib', 'ruby', 'gems'), /^[0-9.]+$/, 'specifications').flatMap(entries).flatMap((n) => { const m = /^(.+?)-[0-9][^/]*[.]gemspec$/.exec(n); return m ? [m[1]!] : []; });
        case 'dotnet':
            return below(join(dir, 'metadata', 'workloads'), /./, 'InstalledWorkloads').flatMap(entries);
        default:
            return [];
    }
}

export function addedPackages(lang: DefaultLang, older: string, newer: string): string[] {
    const have = new Set(packagesIn(lang, newer));
    return [...new Set(packagesIn(lang, older))].filter((name) => !have.has(name)).sort();
}
