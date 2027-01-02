import { readdir, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import type { TrustList } from '../core/workspace-trust.js';
import type { GitRunsAt, Withheld } from '../core/withheld.js';
import type { EnvelopeSites, WorkspaceRef } from './envelope-sites-host.js';
import { closeGitReadPolicy, fileIsTracked, folderGitConfig, GitDidNotAnswer, heldAt, hookFolderOf, notesWaitAt, onPushHeld, repositoryAt, setGitReadPolicy, trustAwarePolicy, type HeldAt } from './git-read-policy.js';
import { TRUST_PASS_MS, TrustWatch, watchOneFolder } from './trust-watch.js';
import { TrustReadInterrupted, WorkspaceTrust, type TrustView } from './workspace-trust-host.js';

/**
 * WHAT EACH WORKSPACE'S OWN FILES SAY WOULD RUN, AND WHETHER THE PERSON HAS SAID YES TO IT (genie#1519), AS THE HOSTING
 * HOLDS IT. THE HOST OWNS TRUST (the host split): the record and the verdicts live beside the hosting stack in genie-host,
 * which already reads `runtime/workspace-trust.json` for the sites, and sets its own git read policy from them. A window
 * reads no verdict of its own (2g-4d E2b, Tynn #955: the hosting replica is gone): the person's Trust and Untrust reach
 * genie-host over the protocol (features.act workspace.trust/untrust), and the trust steps come in features.snapshot.
 */

/** What waits for the person's yes in a workspace. */
export interface LeftOut { readonly workspaceId: string; readonly what: readonly Withheld[]; /** What the yes lets git run there, by repository (absent = nothing). */ readonly runs?: readonly GitRunsAt[] }

/** One workspace's verdict as the host last read it: what a window's synchronous checks read. */
export interface TrustEntry {
    readonly workspaceId: string;
    readonly path: string;
    readonly trusted: boolean;
    readonly changed: boolean;
    readonly list: TrustList;
}

export interface TrustApi {
    /** As last read. A folder in no workspace read yet, or in one not trusted, is not trusted. */
    isTrustedPath(path: string): boolean;
    /** The person's own yes, as it is now (Tynn #364): the record's, which only their Untrust ends. No reading of files. */
    durable(workspaceId: string): boolean;
    /** `durable`, for the workspace holding `path`. */
    durablePath(path: string): boolean;
    /**
     * THE VERDICT NOW (Tynn #364), for what acts on it: the person's own yes stands as it is; anything else (trusted only
     * because nothing would run, or not trusted) is read again, so a file that arrived since the last read counts.
     */
    current(workspaceId: string): Promise<boolean>;
    /** As last read, without reading. `null` = not read yet. */
    view(workspaceId: string): TrustView | null;
    /** Every workspace read, with its verdict. */
    entries(): TrustEntry[];
    /** Read the workspace's files again and answer. */
    refresh(workspaceId: string, purpose?: 'redock'): Promise<TrustView | null>;
    /** The person's yes to what the workspace says now. Recorded first: a save that fails leaves it untrusted. */
    trust(workspaceId: string): Promise<TrustView | null>;
    /** The person takes the yes back: the only thing that ends a workspace's trust (Tynn #618). */
    untrust(workspaceId: string): Promise<TrustView | null>;
    /** Told each time the person says yes to a workspace (Tynn #756, PR9b): what waited for the trust is restored. Absent on a view that only reads. */
    onTrusted?(listener: (workspaceId: string) => void): () => void;
    /** A registered workspace's folder takes Genie's files only once trusted. A folder that is no workspace is not this rule's. */
    mayWriteInto(folder: string): Promise<boolean>;
    /** Told when a read that had failed succeeded (Tynn #1231), whether or not the verdict moved. Absent on a view that only reads. */
    onReadAgain?(listener: (workspaceId: string) => void): () => void;
    /** A verdict moved. Fired after the record and the views are updated, so a reader then reads the new verdict. */
    onVerdict(listener: (workspaceId: string) => void): () => void;
    /** The workspaces without the person's yes that hold repositories Genie does not look into (git-read-policy.ts), as last looked. Absent on a view that only reads. */
    leavingOut?(): readonly LeftOut[];
    /** Told when {@link leavingOut} has changed. */
    onLeavingOut?(listener: () => void): () => void;
    /** Runs what is done while a workspace is moved: it is asleep, and `folder`, its new one, is no workspace's yet. The yes it has counts there until this is over. Absent on a view that only reads. */
    whileMoved?<T>(workspaceId: string, folder: string, run: () => Promise<T>): Promise<T>;
}

/** Whether `path` is `root` or inside it. */
export function insideFolder(root: string, path: string): boolean {
    const rel = relative(root, path);
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** The verdict `entries` give `path`: the first workspace holding it, and no workspace is no trust. */
export function trustedPathIn(entries: readonly TrustEntry[], path: string): boolean {
    for (const entry of entries) if (insideFolder(entry.path, path)) return entry.trusted;
    return false;
}

/**
 * HOW LONG UNTIL A READ THAT FAILED IS TRIED AGAIN (Tynn #955), by how many in a row have failed: 1 s, 2 s, 4 s … and
 * never more than a minute. What could not be read is not trusted, and must not sit unread until a file happens to change.
 */
export function trustRetryDelayMs(failures: number): number {
    return Math.min(60_000, 1_000 * 2 ** Math.min(Math.max(failures, 1) - 1, 16));
}

export interface OwnTrustInput {
    readonly workspaces: () => readonly WorkspaceRef[];
    readonly envelopeSites: Pick<EnvelopeSites, 'trustRecord' | 'recordWorkspace' | 'approveSites' | 'forgetWorkspaceTrust'>;
    readonly readText: (path: string) => Promise<string | null>;
    /** The slow pass over what a verdict reads. Absent = `TRUST_PASS_MS`. */
    readonly everyMs?: number | undefined;
    /** False = no folder watchers, the slow pass alone. Absent = watch. */
    readonly watchFolders?: boolean | undefined;
    /** Also told when a verdict moved (after the record). */
    readonly verdictMoved?: ((workspaceId: string) => void) | undefined;
    /** How long until a failed read is tried again, by how many in a row have failed. Absent = `trustRetryDelayMs`. */
    readonly retryMs?: ((failures: number) => number) | undefined;
}

export interface OwnTrust {
    readonly api: TrustApi;
    /** Metadata-only teardown before a workspace sync; it starts no refresh or new folder read. */
    suspendHidden(): void;
    /** Every workspace read again (after a workspace change), and the watchers follow. */
    workspacesChanged(): void;
    /** No pass starts from here; the one in flight is waited for, and from then on this process starts no git in a folder. */
    close(): Promise<void>;
}

/**
 * The trust of the process that composes the hosting: genie-host's (or a test's composition's). Sets this process's git
 * read policy (git-read-policy.ts) from its own verdicts.
 */
export function ownTrust(input: OwnTrustInput): OwnTrust {
    const listeners = new Set<(workspaceId: string) => void>();
    const readAgain = new Set<(workspaceId: string) => void>();
    const workspaceTrust = new WorkspaceTrust({
        readText: input.readText,
        gitConfig: folderGitConfig,
        isTracked: fileIsTracked,
        // `.flows/` and `.processes/` (Tynn #756, PR9b): what a clone would create, listed on the step before anything is.
        listDir: async (dir) => (await readdir(dir, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name),
        workspaces: input.workspaces,
        record: () => input.envelopeSites.trustRecord(),
        recordWorkspace: (id, hash) => input.envelopeSites.recordWorkspace(id, hash),
        forgetWorkspace: (id) => input.envelopeSites.forgetWorkspaceTrust(id),
        approveSites: (id) => input.envelopeSites.approveSites(id),
        // Fired from inside WorkspaceTrust once its view is kept: the record first, then whoever is told.
        verdictMoved: (id) => {
            input.verdictMoved?.(id);
            for (const l of [...listeners]) { try { l(id); } catch { /* one listener never costs another */ } }
        },
    });
    // GIT READS THE VERDICT NOW (Tynn #364): the person's own yes lets git run as git does; anywhere else the folder's
    // config is read at each call (trustAwarePolicy), so a key that arrived since the last verdict is seen before git runs.
    const mine = trustAwarePolicy((path) => workspaceTrust.durablePath(path));
    setGitReadPolicy(mine);
    // One pass at a time, and a quit waits for the one in flight: it reads through git in the workspace's folder and writes the record.
    let pass: Promise<unknown> = Promise.resolve();
    let closed = false;
    const say = (id: string | null, error: unknown) => console.error(`[trust] ${id === null ? '' : `${id} could not be read: `}${error instanceof Error ? error.message : String(error)}`);
    // A READ THAT FAILED IS TRIED AGAIN (Tynn #955): after a while, a longer while each time (`trustRetryDelayMs`), until
    // it is read or the workspace is gone or asleep. One wait for each workspace; a read that succeeds ends it.
    const retries = new Map<string, { failures: number; timer: ReturnType<typeof setTimeout> | null }>();
    const here = (id: string): boolean => input.workspaces().some((w) => w.id === id && !w.asleep);
    const wasRead = (id: string): void => {
        const retry = retries.get(id);
        if (!retry) return;
        if (retry.timer) clearTimeout(retry.timer);
        retries.delete(id);
        if (closed || !here(id)) return;
        for (const l of [...readAgain]) { try { l(id); } catch { /* one listener never costs another */ } }
    };
    const notRead = (id: string, error: unknown): void => {
        // An interrupted read is the interrupter's to finish (a redock reads it itself).
        if (error instanceof TrustReadInterrupted) return;
        notWhole(id);
    };
    const notWhole = (id: string): void => {
        if (closed) return;
        if (!here(id)) { wasRead(id); return; }
        const retry = retries.get(id) ?? { failures: 0, timer: null };
        retries.set(id, retry);
        if (retry.timer) return;
        retry.failures++;
        retry.timer = setTimeout(() => {
            retry.timer = null;
            if (closed || !here(id)) { retries.delete(id); return; }
            pass = pass.then(() => read(id).catch((again: unknown) => say(id, again)));
        }, (input.retryMs ?? trustRetryDelayMs)(retry.failures));
        retry.timer.unref?.();
    };
    /** Every read of a verdict here goes through this: the one guarded read (WorkspaceTrust.refresh), and its failure is tried again. */
    const read = (id: string, purpose?: 'redock'): Promise<TrustView | null> => workspaceTrust.refresh(id, purpose).then(
        // Git settings that could not be read may be mended where no file changes that the watch looks at.
        (view) => { if (view?.list.unread) notWhole(id); else wasRead(id); lookInside(id); return view; },
        (error: unknown) => { notRead(id, error); throw error; },
    );
    // WHAT GIT DOES NOT LOOK INTO THERE, never waited for by a verdict: the workspace's own folder, each one in `repos/`, and the repositories in those. A folder is asked about again only where its list, its config or its checks have changed on disk.
    const left = new Map<string, Omit<LeftOut, 'workspaceId'>>(), leftListeners = new Set<() => void>(), looked = new Map<string, Map<string, { readonly now: string; readonly held: HeldAt }>>();
    let looks: Promise<void> = Promise.resolve();
    const changed = (file: string): Promise<string> => stat(file).then((s) => `${s.mtimeMs}:${s.size}`, () => '');
    /** The checks of a repository: a file added, taken away, or made one git starts. */
    const checksOf = async (dir: string): Promise<readonly string[]> => {
        const names = await readdir(dir).then((all) => all.filter((name) => !name.endsWith('.sample')), () => []);
        return Promise.all(names.map((name) => stat(join(dir, name)).then((s) => `${name}:${s.mode}`, () => name)));
    };
    /** What a look at a folder depends on; '' where no repository begins there. Its files are where its `.git` says: that is a file in a repository inside another one, and in a worktree. */
    const stateOf = async (folder: string): Promise<string> => {
        const dot = await changed(join(folder, '.git')), at = dot === '' ? null : await repositoryAt(folder);
        return at === null ? '' : JSON.stringify([dot, ...await Promise.all([join(at.own, 'index'), join(at.own, 'logs', 'HEAD'), join(at.common, 'config'), join(at.own, 'config.worktree')].map(changed)), await checksOf(hookFolderOf(folder) ?? join(at.common, 'hooks'))]);
    };
    /** While another git writes there, this one can be refused or get the half of it, and that is no finding. So a look counts where nothing changed under it. Where something did, it is looked at once more; what goes on changing is left for the next look, and what was said stays until then. */
    const lookAt = async (folder: string, seen: Map<string, { readonly now: string; readonly held: HeldAt }>): Promise<HeldAt | null> => {
        let now = await stateOf(folder);
        if (now === '') { seen.delete(folder); return null; }
        for (let turn = 0; turn < 2 && seen.get(folder)?.now !== now; turn++) {
            const held = await heldAt(folder).then((found) => ({ found }), (error: unknown) => ({ error })), then = await stateOf(folder);
            if (then !== now) { now = then; continue; }
            // Git did not answer: the next look asks again.
            if ('error' in held) throw held.error;
            seen.set(folder, { now, held: held.found });
        }
        return seen.get(folder)?.held ?? null;
    };
    const lookOnce = async (id: string): Promise<void> => {
        const w = closed ? undefined : input.workspaces().find((x) => x.id === id), found = new Set<Withheld>(), runs: GitRunsAt[] = [];
        if (w && !w.asleep && !workspaceTrust.durable(id)) {
            const repos = await readdir(join(w.path, 'repos'), { withFileTypes: true }).then((all) => all.filter((e) => e.isDirectory()).map((e) => join(w.path, 'repos', e.name)).sort(), () => []);
            const own = [w.path, ...repos], seen = looked.get(id) ?? new Map<string, { readonly now: string; readonly held: HeldAt }>(), done = new Set<string>();
            looked.set(id, seen);
            // The repositories inside those are not looked into, and their own settings and checks are what the yes lets run.
            const all = own.map((folder) => ({ folder, inside: false }));
            for (const { folder, inside } of all) {
                if (done.has(folder)) continue;
                done.add(folder);
                const name = relative(w.path, folder).split(sep).join('/') || '.';
                const held = await lookAt(folder, seen).catch((error: unknown) => {
                    if (!inside) throw error;
                    if (error instanceof GitDidNotAnswer) runs.push({ folder: name, hooks: [], settings: [], unread: true }); else say(id, error);
                    return null;
                });
                if (held === null) continue;
                if (!inside) for (const what of held.what) if (what !== 'first-commit' || folder === w.path) found.add(what);
                if (held.hooks.length + held.settings.length > 0) runs.push({ folder: name, hooks: held.hooks, settings: held.settings });
                all.push(...held.inside.map((at) => ({ folder: join(folder, ...at.split('/')), inside: true })));
            }
            for (const folder of [...seen.keys()]) if (!done.has(folder)) seen.delete(folder);
            if (own.some(notesWaitAt)) found.add('notes');
        } else looked.delete(id);
        const what = { what: [...found].sort(), ...(runs.length > 0 ? { runs } : {}) };
        if (closed || JSON.stringify(what) === JSON.stringify(left.get(id) ?? { what: [] })) return;
        if (what.what.length + runs.length > 0) left.set(id, what); else left.delete(id);
        for (const l of [...leftListeners]) { try { l(); } catch { /* one listener never costs another */ } }
    };
    /** One look at a time for each workspace. Asked for while it waits its turn, it is that one; while it goes on, one more follows it, however often it was asked for. */
    const looking = new Map<string, { begun: boolean; again: boolean }>();
    const lookInside = (id: string): void => {
        const now = looking.get(id);
        if (now !== undefined) { now.again ||= now.begun; return; }
        const one = { begun: false, again: false };
        looking.set(id, one);
        looks = looks.then(() => { one.begun = true; return lookOnce(id); }).catch((error: unknown) => say(id, error)).then(() => { looking.delete(id); if (one.again && !closed) lookInside(id); });
    };
    const lookEverywhere = (): void => { for (const w of input.workspaces()) lookInside(w.id); };
    onPushHeld(lookEverywhere);
    const refreshAll = () => {
        if (closed) return;
        pass = pass.then(() => Promise.all(input.workspaces().map((w) => read(w.id).catch((error: unknown) => say(w.id, error)))));
    };
    // A pull while an agent runs: nobody asks for the verdict, so what it reads is watched (trust-watch.ts).
    const watch = new TrustWatch({
        workspaces: input.workspaces,
        readText: input.readText,
        fingerprint: async (path) => {
            const info = await stat(path).catch(() => null);
            return info ? `${info.mtimeMs}:${info.size}` : null;
        },
        listDir: (dir) => readdir(dir),
        watchFolder: (folder, changed) => (input.watchFolders === false ? null : watchOneFolder(folder, changed)),
        refresh: (id) => {
            if (closed) return;
            pass = pass.then(() => read(id).catch((error: unknown) => say(id, error)));
        },
        settleMs: 500,
    });
    const watchPass = (): Promise<void> => watch.pass().catch((error: unknown) => say(null, error));
    // THE WATCH'S FIRST READINGS, THEN THE VERDICT (Tynn #955). The watch reads a verdict again only when a file's reading
    // differs from the one before. Were the verdict read first, a file arriving before the watch's first readings would
    // be in them already: no difference, ever, and "trusted, nothing would run" would stand over it. This way round, a
    // file that arrives between the two is either read by the verdict or differs at the next pass.
    const readingsThenVerdicts = () => { void watchPass().then(refreshAll); };
    readingsThenVerdicts();
    // A repository put into git's list since then changes no file a verdict reads.
    const timer = setInterval(() => { void watchPass(); lookEverywhere(); }, input.everyMs ?? TRUST_PASS_MS);
    timer.unref();
    const entries = (): TrustEntry[] => input.workspaces().flatMap((w) => {
        const view = workspaceTrust.view(w.id);
        return view === null ? [] : [{ workspaceId: w.id, path: w.path, trusted: view.trusted, changed: view.changed, list: view.list }];
    });
    const api: TrustApi = {
        isTrustedPath: (path) => workspaceTrust.isTrustedPath(path),
        durable: (id) => workspaceTrust.durable(id),
        durablePath: (path) => workspaceTrust.durablePath(path),
        current: async (id) => {
            if (workspaceTrust.durable(id)) return true;
            const workspace = input.workspaces().find((w) => w.id === id);
            if (!workspace || workspace.asleep) return false;
            return (await read(id).catch(() => null))?.trusted === true;
        },
        view: (id) => workspaceTrust.view(id),
        entries,
        refresh: (id, purpose) => read(id, purpose),
        // A Trust or an Untrust whose own read failed leaves the workspace unread: tried again, as any read is.
        trust: (id) => workspaceTrust.trust(id).then((view) => { lookInside(id); return view; }).catch((error: unknown) => { notRead(id, error); throw error; }),
        untrust: (id) => workspaceTrust.untrust(id).then((view) => { lookInside(id); return view; }).catch((error: unknown) => { notRead(id, error); throw error; }),
        onTrusted: (listener) => workspaceTrust.onTrusted(listener),
        mayWriteInto: async (folder) => {
            const workspace = input.workspaces().find((w) => w.path === folder);
            if (!workspace) return true;
            if (workspace.asleep) return false;
            return (await read(workspace.id))?.trusted === true;
        },
        onReadAgain: (listener) => { readAgain.add(listener); return () => { readAgain.delete(listener); }; },
        onVerdict: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
        leavingOut: () => input.workspaces().flatMap((w) => {
            const now = workspaceTrust.durable(w.id) ? undefined : left.get(w.id);
            return now === undefined ? [] : [{ ...now, workspaceId: w.id }];
        }),
        whileMoved: (id, folder, run) => workspaceTrust.whileMoved(id, folder, run),
        onLeavingOut: (listener) => { leftListeners.add(listener); return () => { leftListeners.delete(listener); }; },
    };
    return {
        api,
        suspendHidden: () => watch.suspendHidden(),
        workspacesChanged: () => { readingsThenVerdicts(); },
        close: async () => {
            onPushHeld(null);
            closed = true;
            clearInterval(timer);
            for (const retry of retries.values()) if (retry.timer) clearTimeout(retry.timer);
            retries.clear();
            watch.stop();
            // What is under way still asks who is trusted; nothing that comes after it gets a git.
            await pass;
            await looks;
            closeGitReadPolicy(mine);
        },
    };
}

/** The workspaces read and not trusted, with what would run: the person's trust step. */
export function trustSteps(entries: readonly TrustEntry[]): { readonly workspaceId: string; readonly changed: boolean; readonly list: TrustList }[] {
    return entries.filter((e) => !e.trusted).map((e) => ({ workspaceId: e.workspaceId, changed: e.changed, list: e.list }));
}
