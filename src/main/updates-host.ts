import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, isAbsolute } from 'node:path';
import { channelFrom, type UpdateChannel } from '../core/update-channel.js';
import type { AgentId } from '../core/identity.js';
import { installQuit } from '../core/quit.js';
import { readInstallAsk, unsavedThereWords, type InstallAsk, type InstallHeld } from '../core/update-unsaved.js';
import type { UpdateFailedRecord, UpdateFailedSource } from '../core/update-failed.js';
import { recordShutdown, recordThenStopAll } from './shutdown-record.js';
import { AUTO_CHECK, UpdateHost, type DrainAgentsPort, type UpdateHostOptions, type UpdateState, type UpdaterPort } from './updater.js';
import type { HostApiDeps } from './host-api.js';

/**
 * THE UPDATER IN GENIE-HOST (the host split, P5b; plan "P5b build spec").
 *
 * `UpdateHost` — the state machine, the channel, the schedule, the changelog, the drain and the teardown report — runs
 * HERE, unchanged in its rules. Its `UpdaterPort` is a client of the UPDATER HELPER: Genie's own executable started by this
 * host in its `--updater` mode (updater-process.ts), with no window, its own user data and its own token hello. electron-updater
 * needs Electron's `app`, which this host (Electron as Node) does not have; the helper makes the library's calls and nothing
 * else. It is started when a check, a download or an install needs it, and leaves when idle.
 *
 * - The window holds a replica (updates-replica.ts), fed on LOCAL links only, and sends the person's check, download,
 *   install and channel as calls (`engine.updates`).
 * - With no window open this host still checks on its schedule, and downloads what it finds. It never installs by itself:
 *   an install is a person's action from a window (or the tray, which lives in the window's process).
 * - THE INSTALL ORDER: the helper makes the install ready (nothing stopped yet), the agents are drained, what this host
 *   hosts is stopped (P5a.3's order, containers stay), the install directory's teardown scan runs (sparing this host, the
 *   helper and the window that asked), the helper is handed the install, and this host exits. The helper then waits for
 *   every Genie process that maps the install to be gone — bounded, said in words if not — before it runs the installer.
 */

export interface UpdaterConfig {
    readonly allowPrerelease: boolean;
    readonly autoDownload: boolean;
}

/** What the helper waits for before it runs the installer: these pids gone, and nothing else running from the install. */
export interface InstallWait {
    readonly pids: readonly number[];
    readonly installDir: string;
    readonly boundMs: number;
}

export type UpdaterOp = 'check' | 'download' | 'prepare' | 'release' | 'install';

/** Host → helper, on `updater.event`. */
export type UpdaterEvent =
    | { readonly kind: 'configure'; readonly config: UpdaterConfig }
    | { readonly kind: 'request'; readonly id: number; readonly op: UpdaterOp; readonly wait?: InstallWait };

/** How to start Genie's own executable in its updater mode: the window knows its install (and a dev run's app path). */
export interface HelperLaunch {
    readonly file: string;
    readonly args: readonly string[];
}

/** The hello label the helper says: its link is the helper's, never a window's. */
export const UPDATER_HELPER_LABEL = 'genie updater';

/** How long a started helper has to link before what needed it is told, in words. */
export const HELPER_PATIENCE_MS = 30_000;

/** How long the helper waits for every Genie process to be gone before it gives up the install (and says so). */
export const INSTALL_WAIT_MS = 30_000;

export const NO_WINDOW_INSTALL = 'An update is installed from a Genie window or its tray, by the person; never with no window open.';

export interface UpdatesCaller {
    /** A local window asked (its link, never the helper's or a remote's own). */
    readonly window: boolean;
    /** The engine link that asked: a window's, so it can say it is one (`window [pid]`) and be forgotten when it closes. */
    readonly connection?: string;
    /**
     * Genie's launcher asked, on its own link to this host (Tynn #1058 L6: its tray, its Updates window, or `host.update`
     * passed on): it may install with no window open, as the person's own action there.
     */
    readonly launcher?: boolean;
    /** With `launcher`: a person asked through this host (`host.update`), so the launcher has not updated itself for it yet (Tynn #1234). */
    readonly launcherFirst?: boolean;
    /**
     * A remote client asked through genie-host's own answers (Tynn #898 step 2d-2b). It may install, or proceed with a drain,
     * on the terms it always had when a window answered for it: while a Genie window is open on this host.
     */
    readonly remote?: boolean;
}

export interface UpdatesServiceOptions {
    /** `UpdateHost`'s options but its port, its quit delay and the pids it spares, which this service owns. */
    readonly host: Omit<UpdateHostOptions, 'port' | 'defer' | 'spare'>;
    /** Start the helper process (engine-launch.ts `spawnUpdaterProcess`, detached). */
    readonly startHelper: (launch: HelperLaunch) => void;
    /** The helper's launch until a window says its own (a packaged install: this executable, `--updater`). */
    readonly defaultLaunch: HelperLaunch;
    readonly windowConnected: () => boolean;
    /** This host's own end, after the helper has the install. */
    readonly exit: () => void | Promise<void>;
    readonly helperPatienceMs?: number;
    readonly installWaitMs?: number;
    readonly defer?: (fn: () => void, ms: number) => void;
    readonly log?: (line: string) => void;
    /** The update that was not installed, if one was not: said to every local window as it connects, until its Dismiss (Tynn #1361). */
    readonly failed?: UpdateFailedSource;
    /** The helper could not be handed the install (it went): record why and start Genie again. */
    readonly handOverFailed?: (reason: string, launch: HelperLaunch) => void;
    /** Why this host has no updater (P10.1d: plain Node, its image updated by its deployment). Absent = it has one. */
    readonly unavailable?: string;
    /**
     * THE LAUNCHER'S PORT (Tynn #1058 L6, launcher-updates.ts): a host the launcher started gets its updates from it, and
     * never starts the `--updater` helper. Absent = the helper's port (the bridge release, a dev run).
     */
    readonly port?: UpdaterPort;
    /** Under the launcher (L6): open its Updates window (`launcher.openUpdates`). Absent = no launcher here. */
    readonly openLauncher?: () => Promise<boolean>;
}

/** Why the last install did not happen (core/update-failed.ts), as the updater leaves it (update-failed-file.ts reads it). */
export const updateFailedPath = (home: string): string => join(home, 'runtime', 'update-failed.json');

export function writeUpdateFailed(home: string, record: UpdateFailedRecord): void {
    mkdirSync(join(home, 'runtime'), { recursive: true });
    writeFileSync(updateFailedPath(home), JSON.stringify(record));
}

export function clearUpdateFailed(home: string): void {
    rmSync(updateFailedPath(home), { force: true });
}

/**
 * How the updater helper is started: the published launch, without a debugger port or inspector the window was started
 * with (core/launch-flags.ts) — the helper runs BESIDE the window, which still holds them.
 */
export function helperLaunch(launch: HelperLaunch): HelperLaunch {
    return { file: launch.file, args: launch.args.filter((a) => !a.startsWith('--remote-debugging-port=') && !a.startsWith('--inspect=')) };
}
/**
 * How to start Genie again after an install that did not happen: the executable still installed (on Linux the AppImage
 * file itself, whose mount may be gone), the window's own switches and a dev run's app path — never the updater mode.
 */
/**
 * THE UPDATER HELPER STARTS FROM THE INSTALL (#1545): a host materialized under `<home>/host/` runs from a copy, and
 * electron-updater installs over the app it runs from. The window, which runs from the install, names its executable to the
 * host as GENIE_INSTALL_EXEC; with none (a host started in place, a dev run) the host's own executable, as before.
 */
/**
 * THE INSTALL THE UPDATER REPLACES (Tynn #1036 P6-1): the folder of the window's executable (GENIE_INSTALL_EXEC), never the
 * folder this host runs from, which is its own copy under `<home>/host/`. With none (a host started in place, a dev run),
 * the host's own folder.
 */
export function hostInstallDir(env: Readonly<Record<string, string | undefined>>, execPath: string): string {
    const install = env.GENIE_INSTALL_EXEC;
    return dirname(typeof install === 'string' && install.length > 0 ? install : execPath);
}

/** Whether this host runs from its own copy, not from the install an update replaces (Tynn #1036 P6-1). */
export function hostRunsFromCopy(env: Readonly<Record<string, string | undefined>>, execPath: string, caseInsensitive = process.platform === 'win32'): boolean {
    const install = env.GENIE_INSTALL_EXEC;
    if (typeof install !== 'string' || install.length === 0) return false;
    const fold = (p: string) => (caseInsensitive ? p.toLowerCase() : p);
    const inside = relative(fold(dirname(install)), fold(dirname(execPath)));
    // Under the install (or the install itself): not a copy. Anywhere else (its copy under <home>/host/): a copy.
    return !(inside === '' || (!inside.startsWith('..') && !isAbsolute(inside)));
}

export function updaterDefaultLaunch(env: Readonly<Record<string, string | undefined>>, execPath: string): HelperLaunch {
    const install = env.GENIE_INSTALL_EXEC;
    return { file: typeof install === 'string' && install.length > 0 ? install : execPath, args: ['--updater'] };
}

export function relaunchSpec(launch: HelperLaunch, env: NodeJS.ProcessEnv): HelperLaunch {
    const appImage = env['APPIMAGE'];
    return { file: appImage && appImage.length > 0 ? appImage : launch.file, args: launch.args.filter((a) => a !== '--updater') };
}

/** The helper answered an install with a refusal: it records why and starts Genie again itself. */
export class HelperRefusal extends Error {}

interface LinkedHelper {
    readonly connection: string;
    readonly pid: number;
    readonly send: (event: UpdaterEvent) => void;
}

interface Pending {
    readonly resolve: (value: unknown) => void;
    readonly reject: (error: Error) => void;
    readonly progress?: (percent: number) => void;
}

function isLaunch(value: unknown): value is HelperLaunch {
    if (typeof value !== 'object' || value === null) return false;
    const v = value as Partial<HelperLaunch>;
    return typeof v.file === 'string' && v.file.length > 0 && Array.isArray(v.args) && v.args.every((a) => typeof a === 'string');
}

export class UpdatesService {
    readonly #options: UpdatesServiceOptions;
    readonly #host: UpdateHost;
    readonly #listeners = new Set<(state: UpdateState) => void>();
    readonly #failedListeners = new Set<() => void>();
    readonly #pending = new Map<number, Pending>();
    #helper: LinkedHelper | null = null;
    #waiting: Array<{ resolve: (helper: LinkedHelper) => void; reject: (error: Error) => void }> = [];
    #launch: HelperLaunch;
    #config: UpdaterConfig = { allowPrerelease: false, autoDownload: false };
    #nextId = 1;
    #windowPids: number[] = [];
    /** Every local window linked now, by its link, with its pid (Tynn #898): each is spared by the teardown and waited for. */
    readonly #windows = new Map<string, number>();
    /** How many files each of them has only in memory (Tynn #1360). */
    readonly #unsaved = new Map<string, number>();
    /** The launcher's own update, being waited for before an install. */
    #first: Promise<void> | null = null;

    constructor(options: UpdatesServiceOptions) {
        this.#options = options;
        this.#launch = options.defaultLaunch;
        const port: UpdaterPort = {
            configure: (config) => {
                this.#config = { allowPrerelease: config.allowPrerelease, autoDownload: config.autoDownload };
                // Hot-swapped: a running helper is told now; one started later is told when it links.
                this.#helper?.send({ kind: 'configure', config: this.#config });
            },
            check: async () => (await this.#request('check')) as { version: string } | null,
            download: async (onProgress) => { await this.#request('download', onProgress); },
            prepareInstall: async () => { await this.#request('prepare'); },
            // Only a helper that is linked holds a lease; one that is gone has nothing to give back (and is not started for it).
            releaseInstall: async () => { if (this.#helper) await this.#request('release'); },
            quitAndInstall: () => this.#handOver(),
        };
        this.#host = new UpdateHost({
            ...options.host,
            port: options.port ? this.#launcherBacked(options.port) : port,
            spare: () => [...(this.#helper ? [this.#helper.pid] : []), ...this.#allWindowPids()],
            ...(options.defer ? { defer: options.defer } : {}),
        });
        this.#host.onChange((state) => { for (const l of [...this.#listeners]) l(state); });
    }

    /** The launcher's port, with this host's own end after a host update's hand-over (the launcher swaps once it has gone). */
    #launcherBacked(port: UpdaterPort): UpdaterPort {
        return {
            ...port,
            quitAndInstall: async () => {
                const clientOnly = this.#host.clientOnly();
                await port.quitAndInstall();
                this.#log(clientOnly ? 'updater: the launcher has the client update; this host stays' : 'updater: the launcher swaps the host once this one has gone; this host exits');
                if (!clientOnly) { await this.#options.exit(); return; }
                // Installed, and this host goes on: what is on offer now is asked again, or it would say "ready" for good.
                setTimeout(() => { void this.#host.check(false).catch(() => undefined); }, 0);
            },
        };
    }

    /** The launcher's Updates window, asked for by a window's "Updates (N)"; `false` with no launcher. */
    openLauncher(): Promise<boolean> {
        return this.#options.openLauncher ? this.#options.openLauncher().catch(() => false) : Promise.resolve(false);
    }

    get updates(): UpdateHost {
        return this.#host;
    }

    /** How Genie is started, as the last window published it (else this host's default): what a relaunch starts (relaunchSpec). */
    launchSpec(): HelperLaunch {
        return { file: this.#launch.file, args: [...this.#launch.args] };
    }

    dump(): UpdateState {
        return this.#host.state();
    }

    onEvent(listener: (state: UpdateState) => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }

    setChannel(channel: UpdateChannel): void {
        this.#host.setChannel(channel);
    }

    /** The update that was not installed, for a window that connects: until the person puts it away, or it is in. */
    failed(): UpdateFailedRecord | null {
        try { return this.#options.failed?.read() ?? null; } catch (error) { this.#log(`updater: the record of a failed update could not be read: ${error instanceof Error ? error.message : String(error)}`); return null; }
    }

    /** That may have changed while this host runs: the launcher's record of its update did, or one was put away and another is next. */
    onFailedChange(listener: () => void): () => void {
        this.#failedListeners.add(listener);
        const off = this.#options.failed?.onChange?.(listener);
        return () => { this.#failedListeners.delete(listener); off?.(); };
    }

    /** A window's (or, through it, an owner's remote) call. */
    async call(method: string, args: readonly unknown[], caller: UpdatesCaller): Promise<unknown> {
        switch (method) {
            case 'prepareQuit':
                if (!caller.window) throw new Error('Only a local window can prepare a quit.');
                return this.#host.prepareQuit();
            case 'cancelDrain':
                if (!caller.window) throw new Error('Only a local window can abandon its shutdown.');
                this.#host.cancelDrain();
                return true;
            case 'forceDrain':
                if (!this.#mayInstall(caller)) throw new Error(NO_WINDOW_INSTALL);
                return this.#host.forceDrain();
            case 'state':
                return this.#host.state();
            case 'check':
                if (this.#options.unavailable !== undefined) throw new Error(this.#options.unavailable);
                return this.#host.check();
            case 'download':
                if (this.#options.unavailable !== undefined) throw new Error(this.#options.unavailable);
                return this.#host.download();
            case 'notes':
                return this.#host.refreshNotes();
            case 'lastInstall':
                return this.#host.lastInstall();
            case 'clearFailed': {
                if (!caller.window) throw new Error('Only a local window puts a failed update away.');
                const kept = this.failed();
                if (kept === null) return null;
                if (kept.at !== args[0]) throw new Error('A newer update was not installed either, so nothing was put away. Open Genie again to see it.');
                try { await this.#options.failed?.clear(); } catch (error) {
                    throw new Error(`Genie could not put this away: ${error instanceof Error ? error.message : String(error)}. It stays until it can.`, { cause: error });
                }
                for (const listener of [...this.#failedListeners]) listener();
                return null;
            }
            case 'setChannel':
                this.setChannel(channelFrom(args[0]));
                return null;
            case 'window': {
                // A window says it is one, each time it links: only a local window's own link may (never a remote's claim).
                const pid = args[0];
                if (!caller.window || !caller.connection) throw new Error('Only a local window says it is a window.');
                if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) throw new Error('that is not a window’s pid');
                this.#windows.set(caller.connection, pid);
                return null;
            }
            case 'unsaved': {
                const files = args[0];
                if (!caller.window || !caller.connection) throw new Error('Only a local window says what is not saved in it.');
                if (typeof files !== 'number' || !Number.isInteger(files) || files < 0) throw new Error('that is not a number of files');
                this.#unsaved.set(caller.connection, files);
                return null;
            }
            case 'launch':
                if (!isLaunch(args[0])) throw new Error('that is not how to start Genie’s updater');
                this.#launch = { file: args[0].file, args: [...args[0].args] };
                return null;
            case 'install': {
                if (this.#options.unavailable !== undefined) throw new Error(this.#options.unavailable);
                if (!this.#mayInstall(caller)) throw new Error(NO_WINDOW_INSTALL);
                // The launcher asks for the install of what it has ready: checked and "downloaded" here first, if not yet. It is
                // answered once the install has STARTED: the drain can take minutes, and ends in the launcher's own swap
                // (`launcher.apply {track: host, afterPid}`), which is how the launcher hears how it went.
                if (caller.launcher === true) {
                    const own = caller.launcherFirst === true ? this.#launcherFirst() : null;
                    if (own) await own;
                    if (this.#host.state().phase !== 'downloaded') {
                        const checked = await this.#host.check();
                        if (checked.phase !== 'available' && checked.phase !== 'downloaded') throw new Error('There is no update to install.');
                        await this.#host.download();
                    }
                    const started = this.#host.install();
                    if (started === null) throw new Error('The update is not ready to install.');
                    void started;
                    return { installing: true, version: this.#host.state().version };
                }
                // A page of this computer's own window has asked about what is in it, and the number is without what was given up there.
                const ask: InstallAsk = caller.remote === true ? readInstallAsk(args[0]) : { anyway: true };
                const unsaved = ask.anyway === true || !['downloaded', 'error'].includes(this.#host.state().phase) ? 0 : this.unsavedThere();
                if (unsaved > 0) {
                    if (ask.canAsk !== true) throw new Error(`${unsavedThereWords(unsaved)} Save them there first, or update from a newer Genie.`);
                    return { unsaved } satisfies InstallHeld;
                }
                const own = this.#launcherFirst();
                if (own) await own;
                const pid = args[0];
                this.#windowPids = caller.window && typeof pid === 'number' && Number.isInteger(pid) && pid > 0 ? [pid] : [];
                return this.#host.install();
            }
            default:
                throw new Error(`Genie’s updater has no ${method}`);
        }
    }

    /**
     * THE LAUNCHER FIRST (Tynn #1234), before this host says `installing`: from then on the launcher puts its own update off. Not
     * for an update of the window alone, which the launcher has nothing to swap for. Two asks at once wait for the same one. `null`: nothing to wait for.
     */
    #launcherFirst(): Promise<void> | null {
        const first = this.#options.port?.launcherFirst;
        if (first === undefined || this.#host.clientOnly() || this.#host.state().phase === 'installing') return null;
        this.#first ??= first()
            .catch((error: unknown) => { this.#log(`updater: the launcher's own update: ${error instanceof Error ? error.message : String(error)}`); })
            .finally(() => { this.#first = null; });
        return this.#first;
    }

    /** The files that the update on offer would take from this computer's windows, which nobody there was asked about (Tynn #1360). */
    unsavedThere(): number {
        if (installQuit(this.#host.state().scope, this.#options.port !== undefined) === 'stay') return 0;
        return [...this.#unsaved.values()].reduce((sum, files) => sum + files, 0);
    }

    /** A window's link closed: it is no longer spared, waited for, or counted as a window open here. */
    windowDropped(connection: string): void {
        this.#windows.delete(connection);
        this.#unsaved.delete(connection);
    }

    /** A window asked; or a remote client did while a Genie window is open on this host (as when a window answered it). */
    #mayInstall(caller: UpdatesCaller): boolean {
        return caller.window || caller.launcher === true || (caller.remote === true && this.#windows.size > 0);
    }

    /** The windows the install leaves running until the helper sees them gone: every linked one, and the one that asked. */
    #allWindowPids(): number[] {
        return [...new Set([...this.#windows.values(), ...this.#windowPids])];
    }

    /**
     * The host's own checks (`AUTO_CHECK`), window or no window. What a check finds is downloaded on the schedule only when
     * the update CHANNEL's own `autoDownload` says so (updaterConfigFor); otherwise downloading stays a person's click.
     */
    startAutoCheck(schedule: (fn: () => void, ms: number) => () => void, timing: { initialMs: number; intervalMs: number } = AUTO_CHECK): () => void {
        // No updater on this host (P10.1d): no clock, so no helper is ever started by one.
        if (this.#options.unavailable !== undefined) return () => {};
        const off = this.#host.onChange((state) => {
            if (state.phase === 'available' && this.#config.autoDownload) queueMicrotask(() => { void this.#host.download(); });
        });
        const stop = this.#host.startAutoCheck(schedule, timing);
        return () => { off(); stop(); };
    }

    /** The helper said its hello and `register`: it gets the channel of now, and what waited for it goes on. */
    helperLinked(connection: string, pid: number, send: (event: UpdaterEvent) => void): { config: UpdaterConfig } {
        const helper: LinkedHelper = { connection, pid, send };
        this.#helper = helper;
        this.#log(`updater: linked pid=${pid}`);
        for (const w of this.#waiting.splice(0)) w.resolve(helper);
        return { config: this.#config };
    }

    /** The helper's answers: `reply [id, ok, value]` and `progress [id, percent]`, from the linked helper only. */
    helperCall(method: string, args: readonly unknown[], connection: string): unknown {
        if (this.#helper?.connection !== connection) throw new Error('only the linked updater answers');
        const pending = this.#pending.get(Number(args[0]));
        if (method === 'progress') {
            if (pending && typeof args[1] === 'number') pending.progress?.(args[1]);
            return null;
        }
        if (method !== 'reply') throw new Error(`the updater link has no ${method}`);
        if (!pending) return null;
        this.#pending.delete(Number(args[0]));
        if (args[1] === true) pending.resolve(args[2] ?? null);
        else pending.reject(new HelperRefusal(typeof args[2] === 'string' ? args[2] : 'Genie’s updater failed'));
        return null;
    }

    helperDropped(connection: string): void {
        if (this.#helper?.connection !== connection) return;
        this.#helper = null;
        this.#log('updater: its link closed');
        for (const p of this.#pending.values()) p.reject(new Error('Genie’s updater went away before it answered'));
        this.#pending.clear();
    }

    #log(line: string): void {
        this.#options.log?.(line);
    }

    #ensureHelper(): Promise<LinkedHelper> {
        if (this.#helper) return Promise.resolve(this.#helper);
        // Whatever asks, a host with no updater launches no helper (P10.1d).
        if (this.#options.unavailable !== undefined) return Promise.reject(new Error(this.#options.unavailable));
        return new Promise((resolve, reject) => {
            const patience = this.#options.helperPatienceMs ?? HELPER_PATIENCE_MS;
            const waiter = {
                resolve: (helper: LinkedHelper) => { clearTimeout(timer); resolve(helper); },
                reject,
            };
            const timer = setTimeout(() => {
                this.#waiting = this.#waiting.filter((w) => w !== waiter);
                reject(new Error(`Genie’s updater did not start within ${Math.round(patience / 1000)} s (see logs/genie-updater.log)`));
            }, patience);
            timer.unref?.();
            this.#waiting.push(waiter);
            // One start per wait: what else asks meanwhile waits for the same helper.
            if (this.#waiting.length === 1) {
                // The launch the helper really gets (helperLaunch: none of the window's debugger switches), and the line says
                // that one: a log naming switches a process never had costs the next diagnosis (Tynn #1031).
                const launch = helperLaunch(this.#launch);
                this.#log(`updater: starting ${launch.file} ${launch.args.join(' ')}`);
                try {
                    this.#options.startHelper(launch);
                } catch (error) {
                    this.#log(`updater: could not be started: ${error instanceof Error ? error.message : String(error)}`);
                }
            }
        });
    }

    async #request(op: UpdaterOp, onProgress?: (percent: number) => void, wait?: InstallWait): Promise<unknown> {
        const helper = await this.#ensureHelper();
        const id = this.#nextId++;
        return new Promise((resolve, reject) => {
            this.#pending.set(id, { resolve, reject, ...(onProgress ? { progress: onProgress } : {}) });
            helper.send({ kind: 'request', id, op, ...(wait ? { wait } : {}) });
        });
    }

    /** The install's last steps: the helper is handed it, then this host exits (it maps the executable the installer replaces). */
    async #handOver(): Promise<void> {
        // A client-only update (Tynn #413): this host keeps running from its own copy, so the installer waits for the windows only.
        const clientOnly = this.#host.clientOnly();
        const wait: InstallWait = {
            pids: clientOnly ? this.#allWindowPids() : [this.#options.host.ownPid, ...this.#allWindowPids()],
            installDir: this.#options.host.installDir,
            boundMs: this.#options.installWaitMs ?? INSTALL_WAIT_MS,
        };
        try {
            await this.#request('install', undefined, wait);
            this.#log(clientOnly ? 'updater: it has the install; only the window is updated, so this host stays' : 'updater: it has the install; this host exits');
            if (clientOnly) return;
        } catch (error) {
            const why = error instanceof Error ? error.message : String(error);
            // Everything this host ran is already stopped: it exits either way. A person who clicked Install is never left
            // with no Genie — a helper that refused records and relaunches itself; one that is gone cannot, so this host does.
            this.#log(`updater: it did not take the install (${why}); this host exits regardless`);
            if (!(error instanceof HelperRefusal)) {
                try {
                    this.#options.handOverFailed?.(`Genie’s updater could not be handed the install: ${why}.`, this.#launch);
                } catch (failure) {
                    this.#log(`updater: Genie could not be started again: ${failure instanceof Error ? failure.message : String(failure)}`);
                }
            }
        }
        await this.#options.exit();
    }
}

/**
 * The helper's environment, from the host's own — which came from the window that started it, so on Linux it carries the
 * AppImage's: `APPIMAGE` (the file electron-updater replaces), `APPDIR`, `ARGV0`, `OWD`. Not as Node: it is an Electron.
 */
export function updaterHelperEnv(env: NodeJS.ProcessEnv, genieHome: string): NodeJS.ProcessEnv {
    const out: NodeJS.ProcessEnv = { ...env, GENIE_HOME: genieHome };
    delete out['ELECTRON_RUN_AS_NODE'];
    return out;
}

/**
 * The host's drain at an install (`DrainAgentsPort`): who comes back is recorded ON DISK first — every agent with a session,
 * and separately who was mid-turn (shutdown-record.ts) — then every session ends. The next launch restores them once.
 */
export function hostDrainAgents(input: {
    agents: () => readonly { id: string; name: string }[];
    probe: (id: AgentId) => { running: boolean; turnState: string; inTurn?: boolean | undefined } | null;
    /** The saved agents a restore has not started yet (Tynn #754): the record keeps them. */
    readPending?: () => Promise<{ readonly running: readonly string[]; readonly interrupted: readonly string[] }>;
    writeRunningAtQuit: (ids: readonly AgentId[]) => Promise<void>;
    writeInterruptedAtQuit: (ids: readonly AgentId[]) => Promise<void>;
    stopAll: (onLeft?: (left: number) => void) => Promise<void>;
    onRecordError?: (error: unknown) => void;
    waitForSafe?: DrainAgentsPort['waitForSafe'];
    force?: () => boolean;
    release?: () => void;
}): DrainAgentsPort {
    return {
        ...(input.waitForSafe ? { waitForSafe: input.waitForSafe } : {}),
        ...(input.force ? { force: input.force } : {}),
        ...(input.release ? { release: input.release } : {}),
        live: () => input.agents().filter((a) => input.probe(a.id as AgentId)?.running === true).map((a) => ({ id: a.id, name: a.name })),
        stopAll: recordThenStopAll({
            markRecorded: () => {},
            record: () => recordShutdown({
                agents: input.agents,
                probe: input.probe,
                ...(input.readPending ? { pending: input.readPending } : {}),
                markRunningAtQuit: input.writeRunningAtQuit,
                markInterruptedAtQuit: input.writeInterruptedAtQuit,
            }),
            stopAll: input.stopAll,
            ...(input.onRecordError ? { onRecordError: input.onRecordError } : {}),
        }),
    };
}

/**
 * GENIE-HOST'S UPDATER FOR ITS REMOTE CLIENTS (Tynn #898 step 2d-2b): the update actions a phone or another workstation's
 * window asks, answered by this host's updater with no window in between. Checking, downloading and the notes need no
 * window; installing and "proceed now" keep the terms they had when a window answered them (UpdatesService `#mayInstall`).
 */
export function remoteUpdatesPort(service: UpdatesService): NonNullable<HostApiDeps['updates']> {
    const caller: UpdatesCaller = { window: false, remote: true };
    return {
        state: () => service.dump(),
        onChange: (listener) => service.onEvent(listener),
        check: () => service.call('check', [], caller) as Promise<UpdateState>,
        download: async () => (await service.call('download', [], caller)) === true,
        install: (ask) => service.call('install', [ask], caller) as Promise<{ report: string } | InstallHeld>,
        forceDrain: async () => (await service.call('forceDrain', [], caller)) === true,
        notes: () => service.call('notes', [], caller) as Promise<UpdateState | null>,
        openLauncher: () => service.openLauncher(),
    };
}
