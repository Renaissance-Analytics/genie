import { renameOver } from '../core/atomic-rename.js';
import { StopMarks, stoppedFirst } from './stop-marks.js';
import { RecordStays } from './trust-record.js';
import { rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { insideOrRoot } from './workspace-confine.js';
import { readPersonsFile } from './persons-file.js';
import { changeProjectJson, type ChangeProjectJson } from './project-json.js';
import { nodeSaveFolders, type SaveFolders } from './workspace-save-folders.js';
import { editedSiteEntry, firstStartWords, formatLike, parseTrustBook, readEnvelopeSites, siteEntryFor, siteKeyFor, siteRunFingerprint, withSiteEntry, type ServableSite, type TrustBook } from '../core/envelope-sites.js';
import type { CreateSiteInput, SiteInfo, SiteManager } from './site-manager.js';

/**
 * A WORKSPACE'S SITES COME FROM ITS ENVELOPE (§6.6) — the main-process half over `core/envelope-sites.ts`.
 *
 * The regression this closes: Genie 2's site manager kept sites in memory only, so Hosting started empty on
 * every launch and a site added in Genie 2 vanished on restart — while every `.agi` envelope's project.json
 * still declared the sites Genie 1 hosted.
 *
 * - **Listed.** Every registered workspace's declared sites are known to the site manager — servable ones as
 *   sites, the rest as `unservable` rows carrying the reason.
 * - **Started by Genie 1's boot rule** (`resumeEnabledSites`, genie#190/#407/#672): an `enabled` site in an
 *   AWAKE workspace is started, unless the person stopped it. A disabled site, or any site of a hibernating
 *   workspace, is listed and not started; a waking workspace brings its enabled sites up.
 * - **The person's Stop is machine-local** (genie#407): `enabled` lives in the git-tracked envelope — the
 *   project's fact — while "I stopped it" is one person's decision on one machine, kept under Genie's own
 *   data. A Start lifts it. Hibernation is not a person's stop and leaves no mark.
 * - **The first start on a machine is the person's.** A site runs by that rule only once the person has started it here,
 *   with what it runs now (`TrustBook`, kept under Genie's own data, never in a repo). Until then it is listed, stopped,
 *   and its row names what a Start runs. Only the person's own Start, Restart or Edit gets past that (`{ person: true }`);
 *   an agent's call is refused. A site made here through Genie is recorded as it is made. The workspaces already
 *   registered when the record is first written carry over once, so an upgrade stops none of a person's own sites.
 * - **Created and removed sites are written back** to the envelope's `sites` key — atomically, every other
 *   key carried through, in the file's own indentation and line endings. A workspace with no project.json
 *   is told to convert first, the same refusal the repo operations give.
 */

/** How long until a record of trust that could not be read is tried again by itself. */
const TRUST_AGAIN_MS = 30_000;

export interface EnvelopeSitesPorts {
    readonly fs: {
        /** The file's text, or `null` when it does not exist. */
        readText(path: string): Promise<string | null>;
        /** The workspace's project.json, changed where it is written (project-json.ts, Tynn #1370). */
        readonly changeProjectJson: ChangeProjectJson;
        exists(path: string): Promise<boolean>;
    };
    /** The person's machine-local stops, as `<workspaceId>/<key>` ids. */
    readonly runState: { load(): Promise<readonly string[]>; save(stopped: readonly string[]): Promise<void> };
    /** The record of what the person has let run on this machine. `load`: `null` when there is none yet; throws when it cannot be read, `RecordStays` when it must not be written over either. */
    readonly trust: { load(): Promise<unknown>; save(book: TrustBook): Promise<void>; /** Absent = `TRUST_AGAIN_MS`. */ readonly againMs?: number };
    /** The workspace's service env (its engines + the shared ones), for every process of its sites. */
    readonly envFor: (workspaceId: string) => Readonly<Record<string, string>>;
    readonly log?: (line: string) => void;
    /** SAFE MODE (Tynn #386): while on, no site is started by a launch or a wake; each is told to `held`. */
    readonly safeMode?: () => boolean;
    readonly held?: (siteId: string) => void;
}

let tmpCounter = 0;

/**
 * The real filesystem for {@link EnvelopeSitesPorts.fs}. The write is a temp file beside the target, then
 * a rename over it — atomic on NTFS and POSIX — with the rename retried briefly when Windows refuses it
 * because an indexer or an editor holds the file for a moment (the rule `store.ts` learned in the VM).
 */
export function nodeEnvelopeFs(): EnvelopeSitesPorts['fs'] & SaveFolders & { writeTextAtomic(path: string, text: string): Promise<void> } {
    return {
        ...nodeSaveFolders(),
        // The person's files (project.json, .env, AGENT.md): one that is no UTF-8 text would be written back with its letters broken.
        readText: async (path) => (await readPersonsFile(path)).text,
        writeTextAtomic: async (path, text) => {
            const tmp = `${path}.${process.pid}.${++tmpCounter}.tmp`;
            await writeFile(tmp, text, 'utf8');
            await renameOver(tmp, path);
        },
        changeProjectJson,
        exists: async (path) => { try { await stat(path); return true; } catch { return false; } },
    };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const sitesOf = (manifest: Record<string, unknown>): Record<string, unknown> => (typeof manifest.sites === 'object' && manifest.sites !== null ? manifest.sites as Record<string, unknown> : {});
/** The manifest in project.json's text; thrown, with why nothing was changed, when there is none in it. */
function manifestIn(path: string, text: string | null): Record<string, unknown> {
    if (text === null) throw new Error('this workspace has no project.json; a site is kept in the workspace’s envelope — convert it to an envelope first');
    let manifest: unknown;
    try { manifest = JSON.parse(text); } catch (error) { throw new Error(`${path} is not valid JSON and was not touched (${error instanceof Error ? error.message : String(error)})`); }
    if (!isObject(manifest)) throw new Error(`${path} is not a JSON object and was not touched`);
    return manifest;
}

export interface WorkspaceRef {
    readonly id: string;
    readonly path: string;
    readonly asleep?: boolean;
    /** The env file its sites' service connection is written to (WorkspaceRecord.envFile); absent = `.env`. */
    readonly envFile?: string;
}

interface Tracked {
    readonly workspaceId: string;
    readonly key: string;
    readonly enabled: boolean;
    readonly servable: boolean;
    /** What it runs, for recording the person's first start. `null`: nothing Genie 2 would run. */
    readonly fingerprint: string | null;
}

/** Whose call this is. Absent is not the person: the wait for a first start refuses it. */
export interface SiteActor {
    readonly person?: boolean;
}

/** The manifest as it was when the entry was set, and what was set (null = taken out). */
interface ChangedSite { readonly manifest: Record<string, unknown>; readonly key: string; readonly entry: Record<string, unknown> | null }

export class EnvelopeSites {
    readonly #sites: SiteManager;
    readonly #ports: EnvelopeSitesPorts;
    /** site id → where it is declared. */
    readonly #tracked = new Map<string, Tracked>();
    /** workspace id → what was seen of it at the last sync. */
    readonly #workspaces = new Map<string, { path: string; asleep: boolean }>();
    /** Which sites were stopped while they were being started (Tynn #1285). */
    readonly #stopMarks = new StopMarks();
    #stopped: Set<string> | null = null;
    #trust: TrustBook | null = null;
    /** Why the record could not be read and must not be written over: `#trust` is this run's alone until it can be (Tynn #1847). */
    #trustStays: RecordStays | null = null;
    /** Workspaces removed while it could not be: what it says of them is not taken over. */
    readonly #removed = new Set<string>();
    #trustBack: () => void = () => {};
    /** Workspace yeses being saved, with what each said before. */
    readonly #unsaved = new Map<string, string | undefined>();
    #queue: Promise<void> = Promise.resolve();

    constructor(sites: SiteManager, ports: EnvelopeSitesPorts) {
        this.#sites = sites;
        this.#ports = ports;
    }

    /** Told once a record of trust that could not be read has been read after all: every verdict read from it is to be read again. */
    onTrustBack(listener: () => void): void { this.#trustBack = listener; }

    /**
     * Bring the site manager in line with the registered workspaces: load the sites of a workspace seen for
     * the first time (starting its enabled ones when it is awake), start the enabled sites of a workspace that
     * woke, and forget the sites of a workspace no longer registered (its envelope untouched). Serialised:
     * a second call waits for the first.
     */
    sync(workspaces: readonly WorkspaceRef[]): Promise<void> {
        const run = this.#queue.then(() => this.#sync(workspaces));
        this.#queue = run.catch(() => undefined);
        return run;
    }

    async #sync(workspaces: readonly WorkspaceRef[]): Promise<void> {
        const stopped = await this.#stops();
        await this.#openTrust(workspaces);
        const seen = new Set<string>();
        for (const w of workspaces) {
            seen.add(w.id);
            const asleep = w.asleep === true;
            const before = this.#workspaces.get(w.id);
            if (asleep) {
                this.#workspaces.set(w.id, { path: w.path, asleep });
                // Keep only the workspace's identity while asleep. The global trust/run records remain intact.
                for (const [siteId, tracked] of [...this.#tracked]) {
                    if (tracked.workspaceId !== w.id) continue;
                    this.#sites.remove(siteId);
                    this.#tracked.delete(siteId);
                }
                continue;
            }
            if (!before || before.asleep) {
                this.#workspaces.set(w.id, { path: w.path, asleep });
                await this.#load(w, asleep, stopped);
            } else if (before.asleep !== asleep) {
                this.#workspaces.set(w.id, { path: w.path, asleep });
            }
        }
        for (const id of [...this.#workspaces.keys()]) {
            if (seen.has(id)) continue;
            this.#workspaces.delete(id);
            for (const [siteId, t] of [...this.#tracked]) {
                if (t.workspaceId !== id) continue;
                this.#sites.remove(siteId);
                this.#tracked.delete(siteId);
            }
            await this.#forgetWorkspace(id);
        }
    }

    /**
     * Read the record once. None at all is the first launch with this rule: every workspace registered right now carries
     * over, and the record is written at once, so nothing added after this moment ever does. One that cannot be believed
     * carries nothing: each row asks, which a person can see and answer, instead of running what nobody can vouch for.
     */
    async #openTrust(workspaces: readonly WorkspaceRef[]): Promise<void> {
        if (this.#trust !== null) return;
        const empty = (carried: readonly string[]): TrustBook => ({ version: 1, carried: [...carried], pendingCarry: [...carried], sites: {}, workspaces: {} });
        let loaded: unknown;
        try {
            loaded = await this.#ports.trust.load();
        } catch (error) {
            this.#ports.log?.(`[sites] the record of sites started here could not be read; each site waits for its first start: ${error instanceof Error ? error.message : String(error)}`);
            this.#trust = empty([]);
            if (error instanceof RecordStays) { this.#trustStays = error; this.#trustAgain(); return; }
            await this.#saveTrust();
            return;
        }
        if (loaded === null) {
            this.#trust = empty(workspaces.map((w) => w.id));
            await this.#saveTrust();
            return;
        }
        const book = parseTrustBook(loaded);
        if (book === null) {
            this.#ports.log?.('[sites] the record of sites started here could not be believed; each site waits for its first start');
            this.#trust = empty([]);
            await this.#saveTrust();
            return;
        }
        this.#trust = book;
    }

    /**
     * Before anything is saved: a record that could not be read is tried again, and what was let run meanwhile is added to what it says.
     * Throws while it still cannot be.
     */
    async #wholeTrust(): Promise<void> {
        if (this.#trustStays === null) return;
        let loaded: unknown = null;
        try { loaded = await this.#ports.trust.load(); }
        // Set aside now, whole: what this run knows is the new record.
        catch (error) { if (error instanceof RecordStays) { this.#trustStays = error; throw error; } this.#ports.log?.(`[sites] the record of sites started here could not be read: ${error instanceof Error ? error.message : String(error)}`); }
        // Another save was first.
        if (this.#trustStays === null) return;
        this.#trustStays = null;
        const was = parseTrustBook(loaded), book = this.#trust!, removed = [...this.#removed];
        this.#removed.clear();
        if (was === null) return;
        const here = (id: string): boolean => !removed.some((gone) => id === gone || id.startsWith(`${gone}/`));
        const of = (all: Readonly<Record<string, string>>) => Object.fromEntries(Object.entries(all).filter(([id]) => here(id)));
        book.carried = was.carried.filter(here);
        book.pendingCarry = was.pendingCarry.filter(here);
        book.sites = { ...of(was.sites), ...book.sites };
        book.workspaces = { ...of(was.workspaces), ...book.workspaces };
        // Whoever asked goes first: what the person trusts is trusted, and its sites start as at a launch.
        this.#later(0, async () => {
            for (const id of this.#workspaces.keys()) if (this.#workspaceTrusted(id)) await this.approveSites(id);
            this.#trustBack();
        });
    }

    /** Nobody saves anything, and the file is free again: it is read, and the record written at once. */
    #trustAgain(): void {
        this.#later(this.#ports.trust.againMs ?? TRUST_AGAIN_MS, async () => {
            if (this.#trustStays === null) return;
            try { await this.#wholeTrust(); } catch { this.#trustAgain(); return; }
            await this.#saveTrust();
        });
    }

    /** After `ms`, in its turn with the syncs. */
    #later(ms: number, job: () => Promise<void>): void {
        const timer = setTimeout(() => {
            this.#queue = this.#queue.then(job).catch((error: unknown) => { this.#ports.log?.(`[sites] ${error instanceof Error ? error.message : String(error)}`); });
        }, ms);
        timer.unref?.();
    }

    async #saveTrust(): Promise<void> {
        try {
            await this.#wholeTrust();
            await this.#ports.trust.save(this.#trust!);
        } catch (error) {
            this.#ports.log?.(`[sites] the record of sites started here could not be saved: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /** A workspace waiting to carry over, once its project.json has been read: what it declares enabled now is what it had been running. */
    async #carryOver(workspaceId: string, sites: readonly ServableSite[]): Promise<void> {
        const book = this.#trust!;
        if (!book.pendingCarry.includes(workspaceId)) return;
        for (const site of sites) {
            if (site.enabled) book.sites[`${workspaceId}/${site.key}`] = siteRunFingerprint(site);
        }
        book.pendingCarry = book.pendingCarry.filter((id) => id !== workspaceId);
        await this.#saveTrust();
    }

    async #forgetWorkspace(workspaceId: string): Promise<void> {
        if (this.#trustStays !== null) this.#removed.add(workspaceId);
        const book = this.#trust!;
        const prefix = `${workspaceId}/`;
        const kept = Object.entries(book.sites).filter(([id]) => !id.startsWith(prefix));
        if (kept.length === Object.keys(book.sites).length && !book.pendingCarry.includes(workspaceId) && book.workspaces[workspaceId] === undefined) return;
        book.sites = Object.fromEntries(kept);
        book.pendingCarry = book.pendingCarry.filter((id) => id !== workspaceId);
        delete book.workspaces[workspaceId];
        await this.#saveTrust();
    }

    async #record(workspaceId: string, key: string, fingerprint: string | null): Promise<void> {
        if (fingerprint === null || this.#trust === null) return;
        this.#trust.sites[`${workspaceId}/${key}`] = fingerprint;
        await this.#saveTrust();
    }

    /** The person's own action on a site waiting for its first start: it is recorded, and nothing refuses it now. */
    async #lift(siteId: string, by: SiteActor): Promise<void> {
        if (by.person !== true || this.#sites.get(siteId)?.firstStart === undefined) return;
        const t = this.#tracked.get(siteId);
        this.#sites.setFirstStart(siteId, null);
        if (t) await this.#record(t.workspaceId, t.key, t.fingerprint);
    }

    /** ...and a Stop that came while that was written is the later word: the start goes no further. */
    async #liftUnlessStopped(siteId: string, by: SiteActor): Promise<void> {
        const stopped = this.#stopMarks.since(siteId);
        await this.#lift(siteId, by);
        if (stopped()) throw new Error(stoppedFirst(this.#sites.get(siteId)?.host ?? 'It'));
    }

    /** What a site written to `manifest` under `key` runs, read the way the next launch will read it. */
    #declaredAs(manifest: Record<string, unknown>, key: string, entry: Record<string, unknown>): ServableSite | null {
        const site = readEnvelopeSites({ ...manifest, sites: { [key]: entry } })[0];
        return site?.ok ? site : null;
    }

    async #load(w: WorkspaceRef, asleep: boolean, stopped: Set<string>): Promise<void> {
        const path = join(w.path, 'project.json');
        let manifest: unknown;
        try {
            const text = await this.#ports.fs.readText(path);
            if (text === null) {
                // A folder that is here with no project.json has nothing to carry; a folder that is away may yet.
                if (await this.#ports.fs.exists(w.path)) await this.#carryOver(w.id, []);
                return;
            }
            manifest = JSON.parse(text);
        } catch (error) {
            this.#ports.log?.(`[sites] ${path} could not be read; its sites are not listed: ${error instanceof Error ? error.message : String(error)}`);
            return;
        }
        const declared = readEnvelopeSites(manifest);
        await this.#carryOver(w.id, declared.filter((site): site is ServableSite => site.ok));
        for (const site of declared) {
            const repoPath = site.repoDir === null ? w.path : site.repoDir === '.' ? w.path : join(w.path, ...site.repoDir.split('/'));
            const unservable = (host: string, reason: string) => {
                const info = this.#sites.declareUnservable({ workspaceId: w.id, name: site.name, host, repoPath, reason, key: site.key });
                this.#tracked.set(info.id, { workspaceId: w.id, key: site.key, enabled: site.enabled, servable: false, fingerprint: null });
            };
            if (!site.ok) { unservable(site.host, site.reason); continue; }
            const host = `${site.name}.gen`;
            if (site.repoDir !== '.' && !(await this.#ports.fs.exists(repoPath))) { unservable(host, `its folder ${site.repoDir} does not exist in the workspace`); continue; }
            // The site's own port variables only: the workspace's service env is read at every start (site-manager.ts).
            const env = { ...(site.portEnv ?? {}) };
            const input: CreateSiteInput = {
                name: site.name,
                workspaceId: w.id,
                repoPath,
                serve: site.serve,
                ...(site.devServer ? { devServer: site.devServer } : {}),
                ...(site.hostPort !== undefined ? { hostPort: site.hostPort } : {}),
                ...(Object.keys(env).length > 0 ? { env } : {}),
            };
            let info: SiteInfo;
            try {
                info = this.#sites.declare(input);
            } catch (error) {
                // Two declarations of one name (in two workspaces): the second is listed, with why.
                unservable(host, error instanceof Error ? error.message : String(error));
                continue;
            }
            const fingerprint = siteRunFingerprint(site);
            this.#tracked.set(info.id, { workspaceId: w.id, key: site.key, enabled: site.enabled, servable: true, fingerprint });
            const recorded = this.#trust!.sites[`${w.id}/${site.key}`];
            if (recorded !== fingerprint) {
                // A TRUSTED WORKSPACE'S SITES NEVER WAIT (Tynn #618; the owner: "I should not have to keep re-trusting it
                // every time it adds a new service or site"): new or changed, it is recorded and follows the usual rule.
                if (!this.#workspaceTrusted(w.id)) {
                    this.#sites.setFirstStart(info.id, { ...firstStartWords(site), changed: recorded !== undefined });
                    continue;
                }
                await this.#record(w.id, site.key, fingerprint);
            }
            if (site.enabled && !asleep && !stopped.has(`${w.id}/${site.key}`)) this.#tryStart(info.id);
        }
    }

    /** A boot/wake start that is refused (no Caddy, a root outside the repo) is kept on the site as its problem; the others still start. */
    #tryStart(siteId: string): void {
        // SAFE MODE (Tynn #386): a launch or a wake starts no site; it is named as held, and the person's Start serves it. safe mode holds
        if (this.#ports.safeMode?.() === true) {
            this.#ports.held?.(siteId);
            return;
        }
        try {
            this.#sites.start(siteId);
        } catch (error) {
            this.#ports.log?.(`[sites] ${siteId} was not started: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    async #stops(): Promise<Set<string>> {
        if (this.#stopped === null) {
            try {
                this.#stopped = new Set(await this.#ports.runState.load());
            } catch (error) {
                this.#ports.log?.(`[sites] the stopped-sites record could not be read; nothing counts as stopped: ${error instanceof Error ? error.message : String(error)}`);
                this.#stopped = new Set();
            }
        }
        return this.#stopped;
    }

    async #remember(siteId: string, stopped: boolean): Promise<void> {
        const t = this.#tracked.get(siteId);
        if (!t) return;
        const set = await this.#stops();
        const id = `${t.workspaceId}/${t.key}`;
        if (stopped === set.has(id)) return;
        if (stopped) set.add(id);
        else set.delete(id);
        await this.#ports.runState.save([...set].sort());
    }

    /**
     * A site its workspace declares `enabled: false`: listed, never started at boot, and not CONFIGURED for the hosts
     * file. A site Hosting created, or one Genie does not track, is not disabled.
     */
    disabled(siteId: string): boolean {
        const t = this.#tracked.get(siteId);
        return t !== undefined && !t.enabled;
    }

    /** The record's part the workspace verdict reads (workspace-trust-host.ts). Nothing yet read is nothing trusted. */
    trustRecord(): { readonly carried: readonly string[]; readonly workspaces: Readonly<Record<string, string>> } {
        const book = this.#trust;
        if (book === null) return { carried: [], workspaces: {} };
        if (this.#unsaved.size === 0) return book;
        // A yes still being saved has not been said yet: a verdict read in that moment would keep it, whatever the save then did.
        const workspaces = { ...book.workspaces };
        for (const [id, before] of this.#unsaved) {
            if (before === undefined) delete workspaces[id];
            else workspaces[id] = before;
        }
        return { carried: book.carried, workspaces };
    }

    /** The person's yes to a workspace, or its carry at the upgrade (core/workspace-trust.ts `trustVerdict`, less the nothing-would-run case). */
    #workspaceTrusted(workspaceId: string): boolean {
        const book = this.trustRecord();
        return book.workspaces[workspaceId] !== undefined || book.carried.includes(workspaceId);
    }

    /** The person's Untrust: the workspace's yes is gone, carried or said. Its sites' own records stay: what already runs here keeps running. Throws when it can't be kept, and it stays trusted. */
    async forgetWorkspaceTrust(workspaceId: string): Promise<void> {
        if (this.#trust === null) throw new Error('the record of what runs here has not been read yet');
        await this.#wholeTrust();
        const book = this.#trust;
        const before = { hash: book.workspaces[workspaceId], carried: book.carried };
        delete book.workspaces[workspaceId];
        book.carried = book.carried.filter((id) => id !== workspaceId);
        try {
            await this.#ports.trust.save(book);
        } catch (error) {
            if (before.hash !== undefined) book.workspaces[workspaceId] = before.hash;
            book.carried = before.carried;
            throw error;
        }
    }

    /** The person's yes to a workspace: being recorded here is the yes. Throws when it can't be kept: the person is told, and it stays as it was. */
    async recordWorkspace(workspaceId: string, hash: string): Promise<void> {
        if (this.#trust === null) throw new Error('the record of what runs here has not been read yet');
        await this.#wholeTrust();
        const book = this.#trust;
        const before = book.workspaces[workspaceId];
        // In the book at once, so any other save made meanwhile keeps it; hidden from readers until it is on disk.
        book.workspaces[workspaceId] = hash;
        this.#unsaved.set(workspaceId, before);
        try {
            await this.#ports.trust.save(book);
        } catch (error) {
            // Not saved, so not said yes to: the next read of the verdict must not find it here.
            if (before === undefined) delete book.workspaces[workspaceId];
            else book.workspaces[workspaceId] = before;
            throw error;
        } finally {
            this.#unsaved.delete(workspaceId);
        }
    }

    /** The person trusted the workspace: nothing of it waits for a first start now, and what the usual rule starts, starts. */
    async approveSites(workspaceId: string): Promise<void> {
        const stopped = await this.#stops();
        for (const [siteId, t] of [...this.#tracked]) {
            if (t.workspaceId !== workspaceId || this.#sites.get(siteId)?.firstStart === undefined) continue;
            await this.#lift(siteId, { person: true });
            if (t.servable && t.enabled && !stopped.has(`${workspaceId}/${t.key}`) && !this.#workspaces.get(workspaceId)?.asleep) this.#tryStart(siteId);
        }
    }

    /** The person's Stop: the processes end and the stop is remembered on this machine through the next launch. */
    async stop(siteId: string): Promise<boolean> {
        this.#stopMarks.stopped(siteId);
        if (!this.#sites.stop(siteId)) return false;
        await this.#remember(siteId, true);
        return true;
    }

    /** Start: lifts a remembered stop, and starts it (throws the reason when it cannot be served, or when it waits for the person's first start and this is not the person). */
    async start(siteId: string, by: SiteActor = {}): Promise<SiteInfo> {
        await this.#liftUnlessStopped(siteId, by);
        const info = this.#sites.start(siteId);
        await this.#remember(siteId, false);
        return info;
    }

    /**
     * The person's (or an agent's) Restart: the processes run again, and — since it is now running — a remembered Stop is
     * lifted. A second Restart while the first is still in its first answer window JOINS it (genie#1393: a double click, or
     * a person and an agent at once, never starts two).
     */
    async restart(siteId: string, by: SiteActor = {}): Promise<SiteInfo> {
        await this.#liftUnlessStopped(siteId, by);
        const info = this.#sites.restart(siteId, { join: true });
        await this.#remember(siteId, false);
        return info;
    }

    /**
     * The workspace's NAME, for a site's default `<site>.<workspace>` (Genie 1 used the project's name): its project.json
     * `name`, else its folder's name. `null` for a workspace this does not know.
     */
    async workspaceName(workspaceId: string): Promise<string | null> {
        const w = this.#workspaces.get(workspaceId);
        if (!w || w.asleep) return null;
        try {
            const text = await this.#ports.fs.readText(join(w.path, 'project.json'));
            const manifest: unknown = text === null ? null : JSON.parse(text);
            const name = typeof manifest === 'object' && manifest !== null ? (manifest as Record<string, unknown>).name : undefined;
            if (typeof name === 'string' && name.trim() !== '') return name;
        } catch { /* an unreadable manifest names nothing; the folder does */ }
        return basename(w.path.replace(/[\\/]+$/, '')) || null;
    }

    /** A registered workspace's folder, or `null`. */
    workspacePath(workspaceId: string): string | null {
        const workspace = this.#workspaces.get(workspaceId);
        return workspace && !workspace.asleep ? workspace.path : null;
    }

    /** The workspace a known site is declared in, and its folder — for scoping an Edit to the site's own workspace. */
    declaredIn(siteId: string): { workspaceId: string; workspacePath: string } | null {
        const t = this.#tracked.get(siteId);
        const w = t ? this.#workspaces.get(t.workspaceId) : undefined;
        return t && w ? { workspaceId: t.workspaceId, workspacePath: w.path } : null;
    }

    /**
     * EDIT a site (name, folder, mode, root, port, command): its project.json entry is rewritten — what was edited
     * replaced, everything else it carries kept (core/envelope-sites.ts `editedSiteEntry`), under the SAME key, so the
     * person's machine-local Stop still applies — and the site manager's declaration is replaced. It comes back up when
     * it was up.
     *
     * Nothing changes until everything is known to work: the name is checked against every other site and the entry
     * built BEFORE the write, and the write happens BEFORE the running site is touched. A refused name, a folder that is
     * not one of the workspace's repos, or a write that fails leaves the site exactly as it was.
     */
    async update(siteId: string, input: CreateSiteInput, by: SiteActor = {}): Promise<SiteInfo> {
        const t = this.#tracked.get(siteId);
        if (!t) throw new Error(`${siteId} is not a site a workspace declares; only a site kept in a project.json can be edited`);
        if (!t.servable) throw new Error(`${siteId} is listed with the reason Genie 2 cannot serve it; edit it in its project.json`);
        if (input.workspaceId !== t.workspaceId) throw new Error(`a site stays in its own workspace (${t.workspaceId})`);
        const before = this.#sites.get(siteId);
        if (!before) throw new Error(`no site ${siteId}`);
        // An edit recorded as allowed would be a way around the wait. The person's edit keeps waiting, naming what it now runs.
        const waiting = before.firstStart;
        if (waiting !== undefined && by.person !== true) throw new Error(`${before.host} was not changed: it has not run on this machine yet, so the person edits and starts it from Hosting`);
        this.#sites.assertNameFree(input.name, siteId);
        const m = await this.#manifest(t.workspaceId);
        const { manifest, key, entry } = await this.#changeSite(m, (now) => {
            const existing = sitesOf(now)[t.key], built = this.#entryFor(m, now, input);
            return { key: t.key, entry: isObject(existing) ? editedSiteEntry(existing, built) : built };
        });
        const wasUp = before.state === 'running' || before.state === 'starting' || before.state === 'restarting' || before.state === 'external';
        const declared = this.#declaredAs(manifest, key, entry!);
        const fingerprint = declared ? siteRunFingerprint(declared) : null;
        if (waiting === undefined) await this.#record(t.workspaceId, t.key, fingerprint);
        // Tracked under the new id from here on, with the same key: the remembered Stop and the next launch agree.
        this.#tracked.delete(siteId);
        try {
            const info = this.#sites.replace(siteId, input, { start: wasUp });
            if (waiting === undefined || declared === null) return info;
            this.#sites.setFirstStart(info.id, { ...firstStartWords(declared), changed: waiting.changed });
            return this.#sites.get(info.id) ?? info;
        } catch (error) {
            // The edit IS kept (project.json was written, the site is listed as edited with the reason); only its start failed.
            throw new Error(`${input.name.toLowerCase()}.gen was saved to ${m.path}, but did not start: ${error instanceof Error ? error.message : String(error)}`);
        } finally {
            const now = this.#sites.list(t.workspaceId).find((s) => s.host === `${input.name.toLowerCase()}.gen`);
            if (now) this.#tracked.set(now.id, { ...t, fingerprint });
        }
    }

    /** What project.json is to say of the site `input` describes. Thrown, and nothing is written, when it cannot be one. */
    #entryFor(m: { readonly workspacePath: string }, manifest: Record<string, unknown>, input: CreateSiteInput): Record<string, unknown> {
        // The SHARED lexical check (genie#1354, workspace-confine.ts): `..shop` is a folder inside, `../shop` is not. An agent's
        // folder was already confined after links where it named it (mcp-tools-hosting.ts `folderIn`).
        const inside = insideOrRoot(m.workspacePath, input.repoPath);
        if (inside === null) throw new Error(`a site serves a folder inside its workspace; ${input.repoPath} is outside it`);
        const rel = relative(m.workspacePath, inside).replace(/\\/g, '/');
        const built = siteEntryFor(manifest, {
            name: input.name.toLowerCase(),
            repoDir: rel === '' ? '.' : rel,
            serve: input.serve,
            ...(input.devServer ? { devServer: input.devServer } : {}),
            ...(input.hostPort !== undefined ? { hostPort: input.hostPort } : {}),
        });
        if (!built.ok) throw new Error(built.reason);
        return built.entry;
    }

    /**
     * One entry of the workspace's `sites`, set as `pick` says of the manifest as it is at the write (null = taken out), so a site or a
     * colour written at the same moment stays (Tynn #1370). Thrown when nothing was written.
     */
    async #changeSite(m: { readonly path: string; readonly workspacePath: string }, pick: (now: Record<string, unknown>) => { key: string; entry: Record<string, unknown> | null }): Promise<ChangedSite> {
        let did: ChangedSite | null = null;
        const written = await this.#ports.fs.changeProjectJson(m.workspacePath, (text) => {
            const manifest = manifestIn(m.path, text), { key, entry } = pick(manifest);
            did = { manifest, key, entry };
            const changed = entry !== null || key in sitesOf(manifest);
            return { ok: true, text: changed ? formatLike(text!, withSiteEntry(manifest, key, entry)) : text!, changed, backup: null };
        });
        if (!written.ok) throw new Error(written.reason);
        return did!;
    }

    async #manifest(workspaceId: string): Promise<{ path: string; manifest: Record<string, unknown>; workspacePath: string }> {
        const w = this.#workspaces.get(workspaceId);
        if (!w) throw new Error(`no workspace ${workspaceId}`);
        if (w.asleep) throw new Error('workspace is hibernated; redock it first');
        const path = join(w.path, 'project.json');
        return { path, manifest: manifestIn(path, await this.#ports.fs.readText(path)), workspacePath: w.path };
    }

    /**
     * Create a site from Hosting, and keep it: the entry is written to the workspace's project.json `sites`.
     * Refused with nothing started or written when the workspace has no envelope or the folder is not one of
     * its repos; when the write itself fails, the site is removed again and the failure is thrown.
     */
    async create(input: CreateSiteInput): Promise<SiteInfo> {
        const m = await this.#manifest(input.workspaceId);
        // Refused before anything starts, and worked out again at the write, on what the file says then.
        this.#entryFor(m, m.manifest, input);

        const info = this.#sites.create(input);
        let kept: ChangedSite;
        try {
            kept = await this.#changeSite(m, (now) => {
                let key = siteKeyFor(input.workspaceId, input.name);
                for (let n = 2; key in sitesOf(now); n++) key = siteKeyFor(input.workspaceId, `${input.name}#${n}`);
                return { key, entry: this.#entryFor(m, now, input) };
            });
        } catch (error) {
            this.#sites.remove(info.id);
            throw new Error(`${input.name}.gen was not kept: ${m.path} could not be written (${error instanceof Error ? error.message : String(error)})`);
        }
        const { key } = kept, declared = this.#declaredAs(kept.manifest, key, kept.entry!);
        const fingerprint = declared ? siteRunFingerprint(declared) : null;
        this.#tracked.set(info.id, { workspaceId: input.workspaceId, key, enabled: true, servable: true, fingerprint });
        await this.#record(input.workspaceId, key, fingerprint);
        return info;
    }

    /**
     * Remove a site: stopped, forgotten, and — for a site a workspace declares — deleted from its project.json.
     * The envelope is written FIRST: a write that fails leaves the site exactly as it was, still listed.
     */
    async remove(siteId: string): Promise<boolean> {
        const t = this.#tracked.get(siteId);
        if (t) {
            await this.#changeSite(await this.#manifest(t.workspaceId), () => ({ key: t.key, entry: null }));
            await this.#remember(siteId, false);
            this.#tracked.delete(siteId);
            if (this.#trust !== null && `${t.workspaceId}/${t.key}` in this.#trust.sites) {
                delete this.#trust.sites[`${t.workspaceId}/${t.key}`];
                await this.#saveTrust();
            }
        }
        return this.#sites.remove(siteId);
    }
}
