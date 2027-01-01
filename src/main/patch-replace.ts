import { mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { crowdedLines, newestFirst, patchLine, REMOVED_TOGETHER, type FailedPatch, type KeptPatch, type OlderRemoval, type OlderVersion, type PatchesView, type PatchGroup, type PatchOutcome } from '../core/patch-line.js';
import { exactPin, isExactPin, pickPinned } from '../core/php-versions.js';
import type { DefaultLang } from '../core/toolchain-defaults.js';
import type { Environments } from './python-environments.js';
import type { SetToUse } from './set-to-use.js';
import type { RunningProcess } from './upgrade.js';

/**
 * A NEW PATCH TAKES THE OLDER ONE'S PLACE (Tynn #1237), for every language Genie installs. An update removes the version it
 * replaced; one that was still in use then goes at a later update check. Nothing else is removed: not a version the person
 * installed themselves, not one of a Genie before this whose origin is not known, and never a Python (a project's environment
 * points at its folder). Their rows say why and offer Remove. Different lines stay side by side.
 *
 * The older one goes LAST. First each running site on the line is moved to the new patch, one PHP worker at a time, and each has
 * to answer (site-manager.ts `movePhp`), so the site serves all the while. Then the default moves. Then, once nothing runs from
 * the older one, its folder goes. If the new patch does not answer, the sites are put back on the older one and the NEW one goes:
 * the next start of a site would choose it. Which one failed is remembered, so no background pass installs it again.
 *
 * An older patch stays, and its row says why, while: a site of any workspace is held to exactly it (`=8.4.28`), a process, a flow or an
 * agent's server is set to start from it (main/set-to-use.ts), Genie could not read all of those, something still runs from it, or
 * the person installed packages into it that the new one does not have (pip, gem, npm -g, a .NET workload).
 */
export interface PatchSite {
    readonly id: string;
    readonly host: string;
    /** `null` = it runs the default PHP. */
    readonly pin: string | null;
    readonly running: boolean;
}

/**
 * By `<lang>:<version>`. `own`: the person installed it beside the others, or made it the default. `replaced`: an update took its
 * place and could not take it away yet. One in neither is of a Genie before this, and is left alone.
 */
export interface PatchMarks { readonly own: readonly string[]; readonly replaced: readonly string[] }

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
    /** Whose each version is, kept on disk. */
    readonly marks: { read(): PatchMarks; write(all: PatchMarks): void };
    /** Whether the folder is Genie's own: one that leads somewhere else is the person's, and stays. Absent = not looked at. */
    ours?(dir: string): boolean;
    /** The version `<lang>` runs now without being the default (Windows' Node, found by PATH). */
    runs?(lang: DefaultLang): string | null;
    /** What is set to use a version, whether it runs now or not, in every workspace. The sites of `sites` are those in hand: these are all. */
    set?(): Promise<SetToUse>;
    /** The Python environments in the workspaces made from that folder. */
    environments?(dir: string): Promise<Environments>;
    /** How big a folder is; `null` = not counted. */
    size?(dir: string): Promise<number | null>;
    log?(line: string): void;
    /** Between looks at a program that is ending. */
    pause?(ms: number): Promise<void>;
}
export type PatchRemoval = { readonly kind: 'removed'; readonly version: string } | { readonly kind: 'refused'; readonly reason: string };

const LOOKS = 20;
const LOOK_MS = 500;
const names = (all: readonly string[]): string => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}`);
/** A venv's `pyvenv.cfg` and its programs name the folder of the Python it was made from, and it breaks without it. */
const PYTHON_STAYS = 'projects may have their own environment made from it, so Genie removes it only when you ask';
const NOT_SEEN = 'Genie could not see whether something still runs from it';
const upToThree = (all: readonly string[]): string => (all.length > 3 ? `${all.slice(0, 3).join(', ')} and ${all.length - 3} more` : names(all));
const runFrom = (users: readonly string[]): string => `${upToThree(users)} still ${users.length === 1 ? 'runs' : 'run'} from it`;
const exactly = (hosts: readonly string[]): string => `${names(hosts)} ${hosts.length === 1 ? 'is' : 'are'} set to exactly this version`;
const installedIn = (added: readonly string[], newest: string): string => `${upToThree(added)} ${added.length === 1 ? 'is' : 'are'} installed in it, and not in ${newest} beside it`;
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** What keeps a version, in words. `unsure`: none of it is known to use it (Genie could not look, or the person's packages are in it). */
interface Uses { readonly why: string; readonly unsure: boolean }

/** An update from `replaces` to `installed`, just installed. */
export interface PatchUpdate { readonly installed: string; readonly replaces: string; readonly unattended?: true }

export class PatchReplacer {
    readonly #ports: PatchReplacePorts;
    readonly #kept = new Map<string, KeptPatch>();
    #tail: Promise<unknown> = Promise.resolve();

    constructor(ports: PatchReplacePorts) { this.#ports = ports; }

    /** Why an older patch is still here, for its row. */
    why(lang: DefaultLang, version: string): KeptPatch | undefined { return this.#kept.get(`${lang}:${version}`); }

    /** Why a patch was taken away again, or `null`. */
    failure(lang: DefaultLang, version: string): string | null { return this.#ports.failures.read()[`${lang}:${version}`] ?? null; }

    /**
     * `installed` with `replaces`: an update from one to the other has just been installed, and the older one goes. Without them:
     * a check, for what earlier updates left. `unattended`: nobody clicked it (a security patch Genie installed by itself), so nothing
     * the person runs is restarted: what still runs from the older one keeps it, and a later check takes it. One at a time; never rejects.
     */
    replace(lang: DefaultLang, update?: PatchUpdate): Promise<PatchOutcome[]> {
        const run = this.#tail.then(() => this.#replace(lang, update));
        this.#tail = run.catch(() => undefined);
        return run.catch((error: unknown) => { this.#ports.log?.(`older patches of ${lang}: ${words(error)}`); return []; });
    }

    /** The person installed this version beside the others, or made it the default: it is theirs, and no check takes it away. */
    chose(lang: DefaultLang, version: string): Promise<void> {
        return this.#then(lang, () => {
            const have = this.#ports.managed(lang).map((m) => m.version);
            this.#prune(lang, have.filter((v) => v !== version));
            this.#mark(lang, version, 'own');
            for (const group of crowdedLines(lang, have)) for (const older of group.older) this.#kept.set(`${lang}:${older}`, this.#theirs(lang, older));
        });
    }

    /** An update went past this version and left it in use ("Update only"): a later check takes it away. */
    left(lang: DefaultLang, version: string): Promise<void> { return this.#then(lang, () => { this.#mark(lang, version, 'replaced'); }); }

    /** What the language's page says of its older patches (Tynn #1780): each with what uses it, and the new ones that did not serve. */
    async look(lang: DefaultLang): Promise<PatchesView> {
        const have = this.#ports.managed(lang).map((m) => m.version), marks = this.#ports.marks.read();
        const older = await Promise.all((REMOVED_TOGETHER.has(lang) ? this.#olderOf(lang) : []).map(async ({ version, dir, newest }): Promise<OlderVersion> => {
            const [found, bytes] = await Promise.all([this.#usesOf(lang, version, dir, newest).catch((error: unknown): Uses => ({ why: words(error), unsure: true })), this.#ports.size?.(dir).catch(() => null) ?? null]);
            return { version, dir, bytes, uses: found?.why ?? null, ...(found !== null ? (found.unsure ? { unsure: true as const } : {}) : { note: marks.replaced.includes(`${lang}:${version}`) ? 'an update left it, and Genie takes it away at a later check' : this.#theirs(lang, version).why }) };
        }));
        const failed = Object.entries(this.#ports.failures.read()).flatMap(([key, reason]): FailedPatch[] => {
            if (!key.startsWith(`${lang}:`)) return [];
            const version = key.slice(lang.length + 1);
            const stays = have.filter((v) => patchLine(lang, v) === patchLine(lang, version)).sort(newestFirst)[0];
            // One that is here again serves, and one a newer has gone past is no news.
            return stays === undefined || newestFirst(version, stays) >= 0 ? [] : [{ version, reason, stays }];
        });
        return { older, failed };
    }

    /**
     * The person's "Remove 2 older versions": those they were shown, and no other. Each is looked at again right before it goes, because
     * something may have begun to use it since. One they installed themselves goes too: they asked for it.
     */
    removeOlder(lang: DefaultLang, versions: readonly string[]): Promise<OlderRemoval> {
        const run = this.#tail.then(async (): Promise<OlderRemoval> => {
            const removed: string[] = [], kept: Array<OlderRemoval['kept'][number]> = [];
            for (const version of new Set(versions)) {
                const why = await this.#removeOne(lang, version).catch(words);
                if (why === null) removed.push(version); else kept.push({ version, why });
            }
            return { removed, kept };
        });
        this.#tail = run.catch(() => undefined);
        return run;
    }

    /**
     * Why the Remove of this one version waits, looked at right before it goes; `null`: it may go. `anyway`: the person was told that Genie
     * does not know all that uses it, or what is installed in it, and said yes. What is known to use it holds it all the same.
     */
    async holds(lang: DefaultLang, version: string, anyway: boolean): Promise<string | null> {
        const one = REMOVED_TOGETHER.has(lang) ? this.#olderOf(lang).find((o) => o.version === version) : undefined;
        if (one === undefined) return null;
        const found = await this.#usesOf(lang, version, one.dir, one.newest).catch((error: unknown): Uses => ({ why: words(error), unsure: true }));
        return found === null || (anyway && found.unsure) ? null : found.why;
    }

    async #removeOne(lang: DefaultLang, version: string): Promise<string | null> {
        if (!REMOVED_TOGETHER.has(lang)) return 'Genie removes older versions together only for PHP, Node and Python';
        const one = this.#olderOf(lang).find((o) => o.version === version);
        if (one === undefined) return 'it is not an older version of its line any more';
        const uses = await this.#usesOf(lang, version, one.dir, one.newest);
        if (uses !== null) return uses.why;
        const gone = await this.#ports.remove(lang, version);
        if (gone.kind === 'refused') return gone.reason;
        this.#mark(lang, version, null);
        this.#kept.delete(`${lang}:${version}`);
        return null;
    }

    #olderOf(lang: DefaultLang): Array<{ readonly version: string; readonly dir: string; readonly newest: string }> {
        const all = this.#ports.managed(lang);
        return crowdedLines(lang, all.map((m) => m.version)).flatMap((g) => g.older.map((version) => ({ version, dir: all.find((m) => m.version === version)!.dir, newest: g.newest })));
    }

    /** Everything that uses it, in words; also when Genie could not look. `null`: nothing does. */
    async #usesOf(lang: DefaultLang, version: string, dir: string, newest: string): Promise<Uses | null> {
        const p = this.#ports, found: string[] = [], open: string[] = [];
        if (p.ours?.(dir) === false) return { why: 'it leads to a folder that is not Genie’s, so Genie leaves it to you', unsure: false };
        const sites = lang === 'php' ? p.sites() : [];
        if (sites === null) open.push('Genie does not know yet which sites use it');
        const set = (await this.#setOn(lang, sites))(version, dir);
        found.push(...set.uses); open.push(...set.unread);
        if (p.defaultVersion(lang) === version) found.push('it is the default');
        else if (p.runs?.(lang) === version) found.push('it is the one in use now');
        const added = p.added(lang, version, newest);
        if (added.length > 0) open.push(installedIn(added, newest));
        if (lang === 'python' && p.environments) {
            const { made, unread } = await p.environments(dir);
            if (made.length > 0) found.push(`${names(made)} ${made.length === 1 ? 'is an environment' : 'are environments'} made from it`);
            if (unread.length > 0) open.push(`Genie could not look through ${upToThree(unread)} for environments made from it`);
        }
        const users = await p.inUse(dir);
        if (users === null) open.push(NOT_SEEN); else if (users.length > 0) found.push(runFrom(users));
        const all = [...found, ...open];
        return all.length > 0 ? { why: all.join('; '), unsure: found.length === 0 } : null;
    }

    /** What is set to use one of them, in words, whether it runs or not; and, apart, that Genie could not read all of it. Read once for all of them. */
    async #setOn(lang: DefaultLang, sites: readonly PatchSite[] | null): Promise<(version: string, dir: string) => { readonly uses: string[]; readonly unread: string[] }> {
        let set: SetToUse = { sites: [], commands: [], unread: [] };
        try { set = await this.#ports.set?.() ?? set; } catch (error) { const why = words(error); return () => ({ uses: [], unread: [why] }); }
        return (version, dir) => {
            const on = (s: { readonly pin: string | null }) => lang === 'php' && s.pin === exactPin(version);
            const awake = (sites ?? []).filter(on).map((s) => s.host), others = set.sites.filter((s) => on(s) && !awake.includes(s.host));
            const exact = [...awake, ...others.map((s) => `${s.host} in ${s.workspace}`)], named = namedUnder(dir, set.commands);
            return { uses: [
                ...(exact.length > 0 ? [exactly(exact)] : []),
                ...(named.length > 0 ? [`${names(named)} ${named.length === 1 ? 'is' : 'are'} set to use it`] : []),
            ], unread: [
                ...(set.unread.length > 0 ? [`Genie could not read ${upToThree(set.unread)}, so it does not know what is set to use it`] : []),
            ] };
        };
    }

    #then(lang: DefaultLang, what: () => void): Promise<void> {
        const run = this.#tail.then(what).catch((error: unknown) => { this.#ports.log?.(`older patches of ${lang}: ${words(error)}`); });
        this.#tail = run;
        return run;
    }

    async #replace(lang: DefaultLang, update: PatchUpdate | undefined): Promise<PatchOutcome[]> {
        const have = this.#ports.managed(lang).map((m) => m.version);
        for (const key of [...this.#kept.keys()]) if (key.startsWith(`${lang}:`) && !have.includes(key.slice(lang.length + 1))) this.#kept.delete(key);
        if (update !== undefined) this.#mark(lang, update.installed, null);
        this.#prune(lang, have);
        const out: PatchOutcome[] = [];
        for (const group of crowdedLines(lang, have).filter((g) => update === undefined || g.newest === update.installed)) out.push(await this.#line(lang, group, update));
        if (update !== undefined && !out.some((o) => o.failed)) this.#remember(lang, update.installed, null);
        for (const o of out) {
            for (const version of [o.version, ...o.removed]) this.#kept.delete(`${lang}:${version}`);
            for (const k of o.kept) this.#kept.set(`${lang}:${k.version}`, { why: k.why, ...(k.use !== undefined ? { use: k.use } : {}) });
            if (o.moved.length > 0 || o.removed.length > 0 || o.failed || o.kept.some((k) => !k.quiet)) this.#ports.log?.(`older patches of ${lang} ${o.line}: on ${o.version}; removed ${o.removed.join(', ') || 'none'}; kept ${o.kept.map((k) => `${k.version} (${k.why})`).join(', ') || 'none'}${o.failed ? `; ${o.failed.version} did not serve: ${o.failed.reason}` : ''}`);
        }
        return out;
    }

    async #line(lang: DefaultLang, { line, newest, older }: PatchGroup, update: PatchUpdate | undefined): Promise<PatchOutcome> {
        const p = this.#ports;
        const replaces = update?.replaces;
        const fresh = replaces !== undefined;
        const clicked = fresh && update?.unattended !== true;
        const marks = p.marks.read();
        /** What an update replaced: the only versions this moves anything from or takes away. */
        const targets = older.filter((v) => v === replaces || (lang !== 'python' && marks.replaced.includes(`${lang}:${v}`)));
        const sites = lang === 'php' ? p.sites() : [];
        const all = p.managed(lang);
        const dirOf = (version: string) => all.find((m) => m.version === version)?.dir ?? null;
        const nothing = { lang, line, version: newest, removed: [], moved: [] };
        // Not known who runs on it yet: a check waits for the next one.
        if (sites === null && !fresh) return { ...nothing, kept: [] };
        const held = new Map<string, KeptPatch>(), setOn = await this.#setOn(lang, sites);
        for (const version of older) {
            const added = p.added(lang, version, newest), set = setOn(version, dirOf(version)!), why = [...set.uses, ...set.unread, ...(added.length > 0 ? [installedIn(added, newest)] : [])];
            // `use` whatever else holds it: that is what keeps it the default below.
            if (why.length > 0) held.set(version, { why: why.join('; '), ...(added.length > 0 ? { use: newest } : {}) });
        }
        const notTouched = older.filter((v) => !targets.includes(v)).map((version) => ({ version, ...(held.get(version) ?? this.#theirs(lang, version)), quiet: true as const }));
        if (targets.length === 0) return { ...nothing, kept: notTouched };

        // The sites first. Pinned to the line (or to a patch of it), or on the default while the default moves.
        const before = p.defaultVersion(lang);
        const defaultMoves = before !== null && (before === newest || targets.includes(before));
        const onLine = (s: PatchSite) => (s.pin === null || s.pin === '' ? defaultMoves : !isExactPin(s.pin) && pickPinned(all, s.pin)?.version === newest);
        const back = targets[0]!;
        const backOf = (s: PatchSite) => (s.pin !== null && s.pin !== '' ? older[0]! : before !== null && before !== newest ? before : back);
        const moved: PatchSite[] = [];
        let restarted: readonly string[] = [];
        const stuck: string[] = [];
        if (sites !== null && sites.some((s) => s.running && onLine(s)) && (fresh || await this.#anyInUse(targets.map(dirOf)))) {
            for (const site of sites.filter((s) => s.running && onLine(s))) {
                const outcome = await p.moveSite(site.id, newest, backOf(site)).catch((error: unknown): MoveOutcome => ({ ok: false, fault: 'site', reason: words(error) }));
                if (outcome.ok) { moved.push(site); continue; }
                if (outcome.fault === 'site') { stuck.push(`${site.host}: ${outcome.reason}`); continue; }
                return await this.#undo(lang, line, newest, back, before, moved.map((s) => ({ ...s, back: backOf(s) })), `${site.host} did not work on it (${outcome.reason})`);
            }
        }
        // It serves: from here on the older one is what an update left, however long something still holds it.
        for (const version of targets) this.#mark(lang, version, 'replaced');

        // Then the default. One that holds the person's packages stays the default: `python` would lose them.
        if (before !== null && targets.includes(before) && held.get(before)?.use === undefined) {
            const set = p.setDefault(lang, newest);
            if (set.kind === 'refused') p.log?.(`older patches of ${lang}: ${newest} could not be made the default: ${set.reason}`);
        } else if (before === newest && replaces !== undefined && held.get(replaces)?.use !== undefined) p.setDefault(lang, replaces); // the card's Update had moved it
        const removed: string[] = [];
        const kept: Array<PatchOutcome['kept'][number]> = [];
        if (sites === null) return { ...nothing, kept };
        // Only after an update the person clicked: nothing else stops what they run. An older Python stays, so what runs from it may too.
        if (clicked && lang !== 'python' && p.restartUsers) {
            try { restarted = await p.restartUsers(targets.filter((v) => !held.has(v)).flatMap((v) => dirOf(v) ?? [])); } catch (error) { p.log?.(`older patches of ${lang}: what runs from them could not be restarted: ${words(error)}`); }
        }

        // Then what is left of the older ones.
        for (const version of targets) {
            const why = held.get(version)
                ?? (lang === 'python' ? { why: PYTHON_STAYS } : null)
                ?? (p.defaultVersion(lang) === version ? { why: 'it is still the default' } : null)
                ?? (stuck.length > 0 ? { why: stuck.join('; ') } : null)
                ?? await this.#runsFrom(dirOf(version), clicked || moved.length > 0 || restarted.length > 0);
            if (why !== null) { kept.push({ version, ...why }); continue; }
            const gone = await p.remove(lang, version);
            if (gone.kind === 'removed') { removed.push(version); this.#mark(lang, version, null); }
            else kept.push({ version, why: gone.reason });
        }
        return { ...nothing, removed, kept: [...kept, ...notTouched], moved: [...moved.map((m) => m.host), ...restarted] };
    }

    /** Why a version no update replaced is left alone. */
    #theirs(lang: DefaultLang, version: string): KeptPatch {
        if (lang === 'python') return { why: PYTHON_STAYS };
        return { why: this.#ports.marks.read().own.includes(`${lang}:${version}`) ? 'you installed it yourself, so Genie removes it only when you ask' : 'Genie cannot tell whether you installed it yourself, so it removes it only when you ask' };
    }

    /** The new patch does not serve: the sites moved so far go back, the default too, and it is taken away. */
    async #undo(lang: DefaultLang, line: string, newest: string, back: string, before: string | null, moved: ReadonlyArray<PatchSite & { readonly back: string }>, reason: string): Promise<PatchOutcome> {
        const p = this.#ports;
        for (const site of moved) await p.moveSite(site.id, site.back, site.back).catch((error: unknown) => { p.log?.(`older patches of ${lang}: ${site.host} could not be put back on ${site.back}: ${words(error)}`); });
        if (before === newest) p.setDefault(lang, back);
        this.#remember(lang, newest, reason);
        const gone = await p.remove(lang, newest);
        if (gone.kind === 'refused') p.log?.(`older patches of ${lang}: ${newest} does not serve and could not be taken away: ${gone.reason}`);
        // The one in use again is nobody's leftover.
        this.#mark(lang, newest, null);
        this.#prune(lang, p.managed(lang).map((m) => m.version).filter((v) => v !== newest));
        return { lang, line, version: back, removed: [], kept: [], moved: [], failed: { version: newest, reason } };
    }

    async #anyInUse(dirs: ReadonlyArray<string | null>): Promise<boolean> {
        for (const dir of dirs) if (dir !== null && (await this.#ports.inUse(dir))?.length !== 0) return true;
        return false;
    }

    /** What still runs from it, as the row says it; a program just told to end gets ten seconds. */
    async #runsFrom(dir: string | null, ending: boolean): Promise<KeptPatch | null> {
        if (dir === null) return null;
        for (let look = 1; ; look += 1) {
            const users = await this.#ports.inUse(dir);
            if (users === null) return { why: NOT_SEEN };
            if (users.length === 0) return null;
            if (!ending || look >= LOOKS) return { why: runFrom(users) };
            await (this.#ports.pause ?? ((ms: number) => new Promise<void>((r) => { setTimeout(r, ms); })))(LOOK_MS);
        }
    }

    /** Whose a version is: the person's `own`, `replaced` by an update, or `null` for neither. */
    #mark(lang: DefaultLang, version: string, as: 'own' | 'replaced' | null): void {
        const key = `${lang}:${version}`;
        const now = this.#ports.marks.read();
        this.#write(now, { own: [...now.own.filter((k) => k !== key), ...(as === 'own' ? [key] : [])], replaced: [...now.replaced.filter((k) => k !== key), ...(as === 'replaced' && lang !== 'python' ? [key] : [])] });
    }

    /** A mark goes with its version; and the newest of its line is no leftover, whatever it was before. */
    #prune(lang: DefaultLang, have: readonly string[]): void {
        const now = this.#ports.marks.read();
        const older = new Set(crowdedLines(lang, have).flatMap((g) => g.older));
        const ours = (key: string) => key.startsWith(`${lang}:`);
        this.#write(now, { own: now.own.filter((k) => !ours(k) || have.includes(k.slice(lang.length + 1))), replaced: now.replaced.filter((k) => !ours(k) || older.has(k.slice(lang.length + 1))) });
    }

    #write(now: PatchMarks, next: PatchMarks): void {
        if (JSON.stringify([...now.own].sort()) === JSON.stringify([...next.own].sort()) && JSON.stringify([...now.replaced].sort()) === JSON.stringify([...next.replaced].sort())) return;
        try { this.#ports.marks.write(next); } catch (error) { this.#ports.log?.(`older patches: what an update left could not be written down: ${words(error)}`); }
    }

    #remember(lang: DefaultLang, version: string, reason: string | null): void {
        const all = this.#ports.failures.read();
        const key = `${lang}:${version}`;
        if ((all[key] ?? null) === reason) return;
        if (reason === null) delete all[key]; else all[key] = reason;
        try { this.#ports.failures.write(all); } catch (error) { this.#ports.log?.(`older patches: what did not serve could not be written down: ${words(error)}`); }
    }
}

/** Whose each version is, in a file of Genie's toolchain folder; one that cannot be read says nothing, and nothing is removed. */
export function patchMarksFile(path: string): PatchReplacePorts['marks'] {
    const keys = (value: unknown): string[] => (Array.isArray(value) ? value.filter((k): k is string => typeof k === 'string') : []);
    return {
        read: () => {
            try {
                const all: unknown = JSON.parse(readFileSync(path, 'utf8'));
                return typeof all === 'object' && all !== null ? { own: keys('own' in all ? all.own : null), replaced: keys('replaced' in all ? all.replaced : null) } : { own: [], replaced: [] };
            } catch { return { own: [], replaced: [] }; }
        },
        write: (all) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, `${JSON.stringify(all, null, 2)}\n`, 'utf8'); },
    };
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
    const keeper = keeperOf(processes, kept);
    return [...new Set(processes.filter((one) => dirs.some((dir) => (programsUnder(dir, [one], platform) ?? []).length > 0)).flatMap((p) => keeper(p.pid)?.id ?? []))];
}

/** Which of the processes Genie keeps one runs in, itself or below it. */
function keeperOf<K extends { readonly pid: number | null }>(processes: readonly RunningProcess[], kept: readonly K[]): (pid: number) => K | undefined {
    const parents = new Map(processes.map((p) => [p.pid, p.parentPid])), owners = new Map(kept.map((k) => [k.pid, k]));
    return (of) => {
        const seen = new Set<number>();
        for (let pid: number | null | undefined = of; pid !== null && pid !== undefined && !seen.has(pid); pid = parents.get(pid)) {
            seen.add(pid);
            const owner = owners.get(pid);
            if (owner !== undefined) return owner;
        }
        return undefined;
    };
}

/** The programs that run from `dir`, each with the process of Genie's it belongs to, or its number: that is what a person can end. */
export function usersUnder(dir: string, processes: readonly RunningProcess[], kept: ReadonlyArray<{ readonly name: string; readonly pid: number | null }>, platform: NodeJS.Platform = process.platform): string[] | null {
    if (processes.length === 0) return null;
    const keeper = keeperOf(processes, kept);
    return [...new Set(processes.flatMap((p) => {
        const [program] = programsUnder(dir, [p], platform) ?? [];
        if (program === undefined) return [];
        const owner = keeper(p.pid);
        return [owner ? `${program} of ${owner.name}` : `${program} (process ${p.pid})`];
    }))];
}

/**
 * What is set to start a program of `dir`, by name. Its command says the folder in full or in short (`~/…`, `%USERPROFILE%/…`), or ends a word of
 * its PATH with it: so the last two parts count (`node-versions/26.14.0`), whatever stands before them, and nothing that makes it a longer version.
 */
export function namedUnder(dir: string, commands: ReadonlyArray<{ readonly name: string; readonly command: string }>, platform: NodeJS.Platform = process.platform): string[] {
    const norm = (text: string) => { const t = text.replace(/[\\/]+/g, '/'); return platform === 'win32' ? t.toLowerCase() : t; };
    const ends = [...new Set([dir, real(dir)].map((d) => norm(d).split('/').filter(Boolean).slice(-2).join('/')))].map((end) => new RegExp(`${end.replace(/[^0-9A-Za-z/_-]/g, '[$&]')}(?![0-9A-Za-z_+-]|[.][0-9A-Za-z])`));
    return [...new Set(commands.filter((c) => ends.some((end) => end.test(norm(c.command)))).map((c) => c.name))];
}

/** Whether `dir`, wherever it leads, is inside `root`. */
export function isInside(root: string, dir: string, platform: NodeJS.Platform = process.platform): boolean {
    const norm = (path: string) => { const p = real(path).replace(/[\\/]+/g, '/').replace(/[/]$/, ''); return platform === 'win32' ? p.toLowerCase() : p; };
    return norm(dir).startsWith(`${norm(root)}/`);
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
