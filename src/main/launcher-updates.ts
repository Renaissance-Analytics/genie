import type { HostUpdateAnswer } from '../core/protocol-version.js';
import type { UpdateScope } from '../core/update-kind.js';
import type { LauncherAnswer } from './launcher-control.js';
import type { NotesTrack } from '../core/update-notes.js';
import type { UpdaterPort } from './updater.js';

/**
 * THE HOST'S UPDATES FROM ITS LAUNCHER (Tynn #1058 L6; the spec's "What leaves the host"). A host the launcher started
 * keeps `UpdateHost` — its state machine, its drain, its replica, so the Updates UI does not change — and gets what is on
 * offer from the launcher, which reads the feed, downloads and verifies (native/launcher/src/updates.rs). The `--updater`
 * helper is never started by such a host: it stays only in the bridge release, for the Genie that installs the bridge.
 *
 * - `check`: `launcher.check`. A ready host is a host update (it comes with its client: the launcher swaps both); with no
 *   host ready, a ready client (or browser) is client-only, and this host keeps running through it.
 * - `download`: nothing; the launcher made the build ready at its check.
 * - `prepareInstall`: the offer is still ready (`launcher.updates`), before anything is stopped.
 * - `handOver`: a host update asks `launcher.apply {track: host, afterPid}` — the launcher waits for this pid, points,
 *   starts the new host, and goes back if it does not answer — and only then are agents and sites stopped (Tynn #1146), do the
 *   windows leave and does this host exit (UpdatesService); a client-only one asks for its track alone.
 * - `beforeExit` (Tynn #1146): a launcher can end between its yes and this host's end, and then nobody would start a host. Right
 *   before it ends, this host asks again: the launcher that took it has one swap of both asks, one started since takes it here,
 *   and with none running this host starts it.
 *
 * - `launcherFirst` (Tynn #1234): the launcher updates before the host, since it is the launcher that swaps the host. Asked
 *   for before anything of this host stops, and waited for: a new launcher answers, or the old one says why it was kept. Either
 *   way the host's update goes on, with the launcher there is.
 *
 * THE LAUNCHER MAY BE REPLACING ITSELF (Tynn #1129): for a few seconds its endpoint is the old one's, nobody's, then the
 * new one's. The two questions an install cannot lose (`prepareInstall`, `handOver`) are asked again through that, for up
 * to LAUNCHER_HAND_OVER_MS; a refusal in the launcher's own words is final and is asked once.
 */
export type LauncherCall = (method: string, args?: readonly unknown[]) => Promise<LauncherAnswer>;

/** How long, and how often, an install asks a launcher that is not answering as itself. Its hand-over is bounded at 30 s. */
export const LAUNCHER_HAND_OVER_MS = 45_000;
const LAUNCHER_ASK_AGAIN_MS = 500;
/** Not an answer to what was asked: no launcher there, its link cut, its token already the next one's, or it said it is leaving. */
const NOT_ANSWERED: ReadonlySet<string> = new Set(['no-launcher', 'unreachable', 'closed', 'refused', 'handing-over']);

/** `call`, asked again while the launcher is between two of itself; the last answer when it never comes back. */
function throughHandOver(call: LauncherCall, wait: LauncherWait): LauncherCall {
    return async (method, args) => {
        const until = Date.now() + (wait.waitMs ?? LAUNCHER_HAND_OVER_MS);
        for (;;) {
            const answer = await call(method, args);
            if (answer.ok || answer.code === undefined || !NOT_ANSWERED.has(answer.code) || Date.now() >= until) return answer;
            await new Promise((r) => setTimeout(r, wait.everyMs ?? LAUNCHER_ASK_AGAIN_MS));
        }
    };
}

export interface LauncherWait {
    readonly waitMs?: number;
    readonly everyMs?: number;
    /** Starts the launcher, for `beforeExit`; `false` = its program is not here. */
    readonly start?: () => boolean;
}
/** How long `beforeExit` holds the end of a host whose launcher does not answer, in all. */
export const LAUNCHER_BEFORE_EXIT_MS = 30_000;
/** How long it waits for the word that Genie's window opens: the launcher opens it after the swap, and answers then. */
const OPEN_ASKED_MS = 1_000;

interface Row {
    readonly track?: unknown;
    readonly current?: unknown;
    readonly state?: unknown;
    readonly offer?: { readonly build?: unknown } | null;
    /** Why its last update did not happen; `at` counts up with each (native/launcher/src/updates.rs `apply_failed`). */
    readonly applyFailed?: { readonly at?: unknown } | null;
    readonly why?: unknown;
}

interface Offered {
    readonly track: 'host' | 'client' | 'browser';
    readonly build: string;
}

async function rows(call: LauncherCall, method: 'launcher.check' | 'launcher.updates'): Promise<Row[]> {
    // Its tracks only (L7): the launcher's list also carries this host's tools, which it would ask this host for while
    // this host waits on it.
    const answer = await call(method, [{ tools: false }]);
    if (!answer.ok) throw new Error(answer.reason);
    const tracks = (answer.value as { tracks?: unknown } | null)?.tracks;
    return Array.isArray(tracks) ? (tracks as Row[]) : [];
}

function ready(list: readonly Row[]): Offered | null {
    for (const track of ['host', 'client', 'browser'] as const) {
        const row = list.find((r) => r.track === track && r.state === 'ready');
        const build = row?.offer?.build;
        if (typeof build === 'string' && build !== '') return { track, build };
    }
    return null;
}

/** Whose release notes an offer has, and since which build here: a host update brings its client (Tynn #1129). */
function notesOf(list: readonly Row[], offered: Offered): NotesTrack[] {
    const tracks = offered.track === 'host' ? (['host', 'client'] as const) : [offered.track];
    return tracks.flatMap((track) => {
        const from = list.find((r) => r.track === track)?.current;
        return typeof from === 'string' && from !== '' ? [{ track, from }] : [];
    });
}

/** The launcher's row in its own list, or null when it does not answer. */
async function launcherRow(call: LauncherCall): Promise<Row | null> {
    try {
        return (await rows(call, 'launcher.updates')).find((r) => r.track === 'launcher') ?? null;
    } catch {
        return null;
    }
}

const failureOf = (row: Row): string => JSON.stringify([row.applyFailed?.at ?? null, row.why ?? null]);

/** The launcher's own update, when it has one ready, and its end: see `launcherFirst` above. */
async function updateLauncherFirst(call: LauncherCall, wait: LauncherWait): Promise<void> {
    const before = await launcherRow(call);
    if (before === null || before.state !== 'ready') return;
    const pidNow = async (): Promise<unknown> => {
        const answer = await call('launcher.status');
        return answer.ok ? (answer.value as { launcher?: { pid?: unknown } } | null)?.launcher?.pid : undefined;
    };
    const old = await pidNow();
    const answer = await call('launcher.apply', [{ track: 'launcher' }]);
    // Refused, or put off for a host update already under way: nothing to wait for.
    if (old === undefined || !answer.ok || (answer.value as { handingOver?: unknown } | null)?.handingOver !== true) return;
    const until = Date.now() + (wait.waitMs ?? LAUNCHER_HAND_OVER_MS);
    while (Date.now() < until) {
        await new Promise((r) => setTimeout(r, wait.everyMs ?? LAUNCHER_ASK_AGAIN_MS));
        const pid = await pidNow();
        if (pid === undefined) continue;
        if (pid !== old) return;
        const row = await launcherRow(call);
        if (row !== null && failureOf(row) !== failureOf(before)) return;
    }
}

export function launcherUpdaterPort(call: LauncherCall, ownPid: number, wait: LauncherWait = {}): UpdaterPort & { handOver(): Promise<void>; launcherFirst(): Promise<void> } {
    let offered: Offered | null = null;
    const patient = throughHandOver(call, wait);
    const beforeExit = async (windows: boolean): Promise<boolean> => {
        const ask = [{ track: 'host', afterPid: ownPid }];
        if ((await call('launcher.apply', ask)).ok) return true;
        // Between two of itself (its own update), or gone. It is started only when none is there at all.
        if ((await call('launcher.status')).ok) return (await patient('launcher.apply', ask)).ok;
        if (wait.start?.() !== true || !(await patient('launcher.apply', ask)).ok) return false;
        // The one that is gone knew that Genie was open, and would have opened it again.
        if (windows) await Promise.race([call('launcher.openWindow'), new Promise((r) => setTimeout(r, wait.waitMs ?? OPEN_ASKED_MS))]);
        return true;
    };
    return {
        // The channel is the launcher's (state.json, `launcher.channel`); the host's own setting is told to it.
        configure: (config) => { void call('launcher.channel', [{ channel: config.allowPrerelease ? 'dev' : 'stable' }]); },
        check: async () => {
            const list = await rows(call, 'launcher.check');
            offered = ready(list);
            if (offered === null) return null;
            // How many the launcher has ready (its Updates window's "N ready"): the title bar's "Updates (N)".
            const launcher = { ready: list.filter((r) => r.state === 'ready').length };
            const scope: UpdateScope = offered.track === 'host'
                ? { kind: 'full', why: 'a host update (it comes with its client)' }
                : { kind: 'client-only' };
            return { version: offered.build, scope, launcher, notes: notesOf(list, offered) };
        },
        download: async (onProgress) => { onProgress(100); },
        launcherFirst: () => updateLauncherFirst(call, wait),
        prepareInstall: async () => {
            const still = ready(await rows(patient, 'launcher.updates'));
            if (offered === null || still === null || still.track !== offered.track || still.build !== offered.build) {
                throw new Error('That update is no longer ready here; check for updates again');
            }
        },
        handOver: async () => {
            if (offered === null) throw new Error('There is no update to install');
            const args = offered.track === 'host' ? [{ track: 'host', afterPid: ownPid }] : [{ track: offered.track }];
            const answer = await patient('launcher.apply', args);
            if (!answer.ok) throw new Error(`Genie’s launcher did not take the update: ${answer.reason}`);
        },
        beforeExit: (windows) => Promise.race([
            beforeExit(windows).catch(() => false),
            new Promise<boolean>((r) => { setTimeout(() => r(false), wait.waitMs === undefined ? LAUNCHER_BEFORE_EXIT_MS : wait.waitMs * 4).unref(); }),
        ]),
        // Handed over already: what is left is this host's own end (UpdatesService).
        quitAndInstall: () => {},
    };
}

export interface UpdatesCalls {
    call(method: string, args: readonly unknown[], caller: { window: boolean; launcher?: boolean; launcherFirst?: boolean }): Promise<unknown>;
}

/**
 * `host.update` from a paired owner (Tynn #894; the stub's place): the launcher's check, then this host's install through
 * its own drain, which ends in the launcher's swap. Answered as soon as the install has started; the drain takes a while.
 */
export function launcherHostUpdate(service: UpdatesCalls, hostName: string): (who: { label: string; connectionId: string }) => Promise<HostUpdateAnswer> {
    const caller = { window: false, launcher: true } as const;
    return async () => {
        let state: { phase?: unknown; version?: unknown } | null;
        try {
            state = (await service.call('check', [], caller)) as typeof state;
        } catch (error) {
            return { started: false, reason: `${hostName} could not check for updates: ${error instanceof Error ? error.message : String(error)}` };
        }
        const version = typeof state?.version === 'string' ? state.version : null;
        if ((state?.phase !== 'available' && state?.phase !== 'downloaded') || version === null) {
            return { started: false, reason: `${hostName} is up to date: there is no host update to install.` };
        }
        // Asked by a person elsewhere, not by the launcher: its own update comes first (Tynn #1234).
        void service.call('install', [], { ...caller, launcherFirst: true }).catch(() => undefined);
        return { started: true, reason: `${hostName} is updating to ${version}: its agents pause at a safe moment and come back after.` };
    };
}
