import type { BoardLiveSignal } from '../core/tynn-board.js';
import { isSecurityItem, issueWatchSecurityAlerts, issueWatchSoundKinds, PANEL_RECENT, type IssueWatchSummary, type IwEntry, type IwEvent, type WatchedReposView } from '../core/issue-watch.js';
import type { IssueWatchSoundKind } from '../core/issue-watch-signal.js';
import { securityAlertOf, type HandEvent, type SecurityAlert } from '../core/security-notices.js';
import { IssueWatchDelivery, type IssueWatchDeliveryPorts } from './issue-watch-delivery.js';
import { IssueWatchClient, type SocketLike } from './issue-watch-client.js';
import { TynnBoardLive, type TynnLiveFeed } from './tynn-board-live.js';
import type { TynnResponse } from './tynn-account.js';

/**
 * ISSUEWATCH AND THE LIVE BOARD, IN GENIE-HOST (the host split, P5c). They were built in the window's main, so with no
 * window nobody listened to Tynn: a GitHub change waited for the next window, and no agent was told. The host holds the
 * Tynn account (P3.4), the agents and their one wake (P3.2), so it listens here:
 *
 *  - `IssueWatchService`: the client on the host's account (started at boot, started over when the account changes), the
 *    delivery queue the host's mail wake reads as its second source (host-mail-wake.ts), and the state the host's own
 *    features and tools read — the latest entry, when it arrived, what happened lately and the repo switches, per Tynn
 *    project. Refresh, a repo load and a repo switch are calls (the feature machine's, and `checkIssues`'s refresh). A
 *    batch's sounds are events the host says to its open windows as tool signals (issue-watch-tools.ts): with no window
 *    nothing plays and nothing is kept for later. Nothing of it rides the engine link (Tynn #934 task #1474).
 *  - `TynnBoardHub`: one `TynnBoardLive` (one socket for every board) followed per VIEW, as the file watcher is: an
 *    owner's views watch a workspace, its rings and states go to the owner watching it, and the socket closes with the
 *    last view. The owner is genie-host's own (host-local-watches.ts): RemoteHost releases a closing connection's views.
 *
 * Tynn answers every unauthorized call with 404; the client reads that as signed out with the sign-in kept, and so does
 * the host (issue-watch-client.ts, tynn-account.ts). Everything outside is a port: the whole life is tested with a fake
 * Tynn.
 */

/** The signed-in Tynn the host holds (its TynnAccount): the person's id (null = signed out) and session-bound requests. */
export interface HostTynn {
    userId(): string | null;
    request(path: string, init: { method: 'GET' | 'POST'; body?: unknown }): Promise<TynnResponse>;
}

/** One Tynn project's IssueWatch, as the host holds it. */
export interface IssueWatchProject {
    readonly entry?: IwEntry;
    /** When its latest entry arrived. */
    readonly deliveredAt?: number;
    /** What happened lately, newest first, capped (PANEL_RECENT). */
    readonly recent: readonly IwEvent[];
    /** Tynn's repo switches for it, once read. */
    readonly watched?: WatchedReposView;
}

/** The host's IssueWatch state, whole: what a local window's features read. */
export interface IssueWatchDump {
    readonly state: IssueWatchSummary['state'];
    readonly reason?: string;
    readonly projects: Readonly<Record<string, IssueWatchProject>>;
}

export type IssueWatchSound = IssueWatchSoundKind;

/** What the service says: the state changed (whole), or a sound to play now (never kept for later). */
export type IssueWatchHostEvent =
    | { readonly kind: 'dump'; readonly dump: IssueWatchDump }
    /** `alerts`: a `ghsecurity` sound's NEW security alerts (Tynn #1118): its notice and what its chip shows. `workspaceId`: the workspace here of the project it is about (Tynn #1693). */
    | { readonly kind: 'sound'; readonly sound: IssueWatchSound; readonly alerts?: readonly SecurityAlert[]; readonly workspaceId?: string };

/** Where the security alerts are kept (main/security-alerts-host.ts), told what is heard and who was handed it (Tynn #1195). */
export interface IssueWatchSecurity {
    /** New alerts: told BEFORE the delivery, so each is known when an agent is queued for it. */
    heard(alerts: readonly SecurityAlert[]): void;
    /** Alerts that left Tynn's list: closed on GitHub, most likely. */
    gone(keys: readonly string[]): void;
    hand(event: HandEvent): void;
    /** The open alerts no agent has. */
    unheld(): ReadonlySet<string>;
    /** What Tynn lists as open now for a project: whose each is, and one that was closed is read from GitHub again. */
    listed(projectId: string, keys: readonly string[]): void;
    /** The project has an awake workspace here: only then is anything of it said here (Tynn #1662). */
    here(projectId: string): boolean;
    /** Projects whose workspace woke. */
    onWoke(listener: (projectIds: readonly string[]) => void): () => void;
    /** The agents were offered what is on that list and nobody had. */
    offered(keys: readonly string[]): void;
    /** GitHub says one it had closed is open again: news, as a new one is. */
    onReopened(listener: (key: string) => void): () => void;
}

export interface IssueWatchServicePorts {
    /** The host's Tynn account, once it is open; null = not open yet, or signed out. */
    readonly tynn: () => HostTynn | null;
    readonly socket: (url: string) => SocketLike;
    readonly schedule: (fn: () => void, ms: number) => () => void;
    /** A workspace's Tynn project (its project.json `tynn.projectId`); null = not linked. */
    readonly projectFor: (workspaceId: string) => string | null;
    readonly delivery: IssueWatchDeliveryPorts;
    readonly security?: IssueWatchSecurity;
    readonly now?: () => number;
    readonly log?: (line: string) => void;
    /** Tynn answers again after its line was down (Tynn #1277). */
    readonly onBack?: () => void;
}

type Change = { enabled?: boolean; includeUpstream?: boolean };

export class IssueWatchService {
    readonly #ports: IssueWatchServicePorts;
    readonly #delivery: IssueWatchDelivery;
    readonly #client: IssueWatchClient;
    #state: IssueWatchSummary['state'] = 'stopped';
    #reason: string | undefined;
    #wasLive = false;
    readonly #latest = new Map<string, IwEntry>();
    readonly #delivered = new Map<string, number>();
    readonly #recent = new Map<string, IwEvent[]>();
    readonly #watched = new Map<string, WatchedReposView>();
    readonly #listeners = new Set<(event: IssueWatchHostEvent) => void>();

    constructor(ports: IssueWatchServicePorts) {
        this.#ports = ports;
        this.#delivery = new IssueWatchDelivery(ports.delivery);
        this.#delivery.onHand((event) => { ports.security?.hand(event); });
        this.#client = new IssueWatchClient({
            // The signed-in Tynn SESSION: the person's id and session-bound requests.
            tynn: () => {
                const account = ports.tynn();
                const userId = account?.userId() ?? null;
                if (!account || userId === null) return null;
                return { userId, request: (path, init) => account.request(path, init) };
            },
            socket: (url) => ports.socket(url),
            schedule: (fn, ms) => ports.schedule(fn, ms),
            onEvents: (projectId, events) => { this.#news(projectId, events); },
            onEntry: (entry) => {
                this.#latest.set(entry.projectId, entry);
                this.#delivered.set(entry.projectId, this.#now());
                // The project's repo switches, read once when its first entry arrives (then after changes and Refresh).
                if (!this.#watched.has(entry.projectId)) void this.#loadRepos(entry.projectId);
                ports.security?.listed(entry.projectId, entry.items.filter(isSecurityItem).map((i) => i.key));
                this.#offer(entry);
                this.#changed();
            },
            onState: (state) => {
                if (state.kind === 'live' && this.#state !== 'live' && this.#wasLive) ports.onBack?.();
                if (state.kind === 'live') this.#wasLive = true;
                this.#state = state.kind;
                this.#reason = 'reason' in state ? state.reason : undefined;
                this.#changed();
                ports.log?.(`issuewatch: ${state.kind}${'reason' in state && state.reason ? ` — ${state.reason}` : ''}`);
            },
        });
        // A workspace woke: what its project has open goes to its agents, as when it is listed.
        ports.security?.onWoke((projectIds) => {
            for (const id of projectIds) { const entry = this.#latest.get(id); if (entry) this.#offer(entry); }
        });
        // Opened again on GitHub, it is news to every project that lists it, as when it was new.
        ports.security?.onReopened((key) => {
            for (const [projectId, entry] of this.#latest) {
                const item = entry.items.find((i) => i.key === key);
                if (item) this.#news(projectId, [{ kind: 'security.new', item }]);
            }
        });
    }

    /** Alerts still open that no agent has: kept from before a restart or a sleep, or an agent that hears them only now. */
    #offer(entry: IwEntry): void {
        const security = this.#ports.security;
        if (!security?.here(entry.projectId)) return;
        const alerts = entry.items.filter(isSecurityItem), unheld = security.unheld();
        if (unheld.size > 0) this.#delivery.offer(entry.projectId, alerts.filter((i) => unheld.has(i.key)));
        security.offered(alerts.map((i) => i.key));
    }

    /** What changed in a project: kept, given to its agents, and heard. */
    #news(projectId: string, events: readonly IwEvent[]): void {
        this.#recent.set(projectId, [...[...events].reverse(), ...(this.#recent.get(projectId) ?? [])].slice(0, PANEL_RECENT));
        this.#sayAlerts(projectId, events);
        this.#delivery.onEvents(projectId, events);
        this.#changed();
        // Of a project with no awake workspace here nothing is heard; it stands in the list when that workspace wakes (Tynn #1662).
        if (!(this.#ports.security?.here(projectId) ?? true)) return;
        // The person's GitHub sound rows (core/alerts.ts): one per kind per batch, for a window open NOW to play.
        // A security sound carries the alerts it is for (Tynn #1118), so they are a notice to act on, not only a sound.
        const alerts = issueWatchSecurityAlerts(events).map((item) => securityAlertOf(item, this.#now()));
        const workspaceId = this.#ports.delivery.workspaceFor(projectId)?.id, where = workspaceId === undefined ? {} : { workspaceId };
        for (const sound of issueWatchSoundKinds(events)) this.#emit({ kind: 'sound', sound, ...(sound === 'ghsecurity' && alerts.length > 0 ? { alerts } : {}), ...where });
    }

    /** The delivery queue the host's push reads (host-mail-wake.ts). */
    get delivery(): IssueWatchDelivery {
        return this.#delivery;
    }

    start(): void {
        this.#client.start();
    }

    stop(): void {
        this.#client.stop();
    }

    /** Signed in or out, or another Tynn: started over with what is set now. */
    restart(): void {
        this.#client.stop();
        this.#client.start();
    }

    dump(): IssueWatchDump {
        const projects: Record<string, IssueWatchProject> = {};
        const ids = new Set([...this.#latest.keys(), ...this.#recent.keys(), ...this.#watched.keys()]);
        for (const id of ids) {
            const entry = this.#latest.get(id);
            const deliveredAt = this.#delivered.get(id);
            const watched = this.#watched.get(id);
            projects[id] = {
                ...(entry ? { entry } : {}),
                ...(deliveredAt !== undefined ? { deliveredAt } : {}),
                recent: [...(this.#recent.get(id) ?? [])],
                ...(watched ? { watched } : {}),
            };
        }
        return { state: this.#state, ...(this.#reason !== undefined ? { reason: this.#reason } : {}), projects };
    }

    onEvent(listener: (event: IssueWatchHostEvent) => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }

    /** A call of the host's features or tools: `refresh` [workspaceId], `loadRepos` [workspaceId], `setRepo` [workspaceId, owner, repo, change]. */
    async call(method: string, args: readonly unknown[]): Promise<unknown> {
        const workspaceId = typeof args[0] === 'string' ? args[0] : '';
        const projectId = workspaceId === '' ? null : this.#ports.projectFor(workspaceId);
        switch (method) {
            case 'refresh': {
                if (projectId === null) return { ok: false, reason: 'this workspace is not linked to a Tynn project' };
                const answer = await this.#client.refresh(projectId);
                void this.#loadRepos(projectId);
                return answer;
            }
            case 'loadRepos':
                if (projectId === null) return { ok: false, reason: 'this workspace is not linked to a Tynn project' };
                await this.#loadRepos(projectId);
                return { ok: true };
            case 'setRepo': {
                if (projectId === null) return { ok: false, reason: 'IssueWatch is not running for this workspace' };
                const owner = typeof args[1] === 'string' ? args[1] : '';
                const repo = typeof args[2] === 'string' ? args[2] : '';
                const raw = (args[3] ?? {}) as { enabled?: unknown; includeUpstream?: unknown };
                const change: Change = {
                    ...(typeof raw.enabled === 'boolean' ? { enabled: raw.enabled } : {}),
                    ...(typeof raw.includeUpstream === 'boolean' ? { includeUpstream: raw.includeUpstream } : {}),
                };
                const r = await this.#client.setWatchedRepo(projectId, owner, repo, change);
                await this.#loadRepos(projectId);
                return r;
            }
            default:
                throw new Error(`IssueWatch has no ${method}`);
        }
    }

    async #loadRepos(projectId: string): Promise<void> {
        const r = await this.#client.watchedRepos(projectId);
        this.#watched.set(projectId, r.ok ? { state: 'ok', ...r.repos } : { state: 'unavailable', reason: r.reason });
        this.#changed();
    }

    #sayAlerts(projectId: string, events: readonly IwEvent[]): void {
        const alerts = issueWatchSecurityAlerts(events).map((item) => securityAlertOf(item, this.#now(), projectId));
        if (alerts.length > 0) this.#ports.security?.heard(alerts);
        const gone = events.flatMap((e) => e.closedAlerts ?? []);
        if (gone.length > 0) this.#ports.security?.gone(gone);
    }

    #now(): number {
        return this.#ports.now?.() ?? Date.now();
    }

    #changed(): void {
        this.#emit({ kind: 'dump', dump: this.dump() });
    }

    #emit(event: IssueWatchHostEvent): void {
        for (const l of [...this.#listeners]) l(event);
    }
}

/** A board's live signal, for a workspace a connection's view watches. */
export interface TynnBoardHubEvent {
    readonly workspaceId: string;
    readonly signal: BoardLiveSignal;
}

export interface TynnBoardHubPorts {
    /** A page's own channel and events; omitted for the board. */
    readonly feed?: TynnLiveFeed;
    readonly tynn: () => HostTynn | null;
    readonly socket: (url: string) => SocketLike;
    readonly schedule: (fn: () => void, ms: number) => () => void;
    readonly projectFor: (workspaceId: string) => string | null;
    /** To the connection (`owner`) whose views watch that workspace. */
    readonly send: (owner: string, event: TynnBoardHubEvent) => void;
    readonly log?: (line: string) => void;
}

export class TynnBoardHub {
    readonly #ports: TynnBoardHubPorts;
    readonly #live: TynnBoardLive;
    /** Each connection's views: viewId → its workspace, project and how to stop following. */
    readonly #views = new Map<string, Map<string, { workspaceId: string; projectId: string; stop: () => void }>>();

    constructor(ports: TynnBoardHubPorts) {
        this.#ports = ports;
        this.#live = new TynnBoardLive({
            ...(ports.feed ? { feed: ports.feed } : {}),
            tynn: () => {
                const account = ports.tynn();
                if (!account || account.userId() === null) return null;
                return { request: (path, init) => account.request(path, init) };
            },
            socket: (url) => ports.socket(url),
            schedule: (fn, ms) => ports.schedule(fn, ms),
            onRing: (projectId, ring) => { this.#signal(projectId, { ring }); },
            onState: (projectId, state) => { this.#signal(projectId, { state }); },
            onFailure: (reason) => { ports.log?.(`tynn board live: ${reason}`); },
        });
    }

    /** A connection's view follows a workspace's board; false = the workspace is not linked to a Tynn project. */
    watch(owner: string, viewId: string, workspaceId: string): boolean {
        const projectId = this.#ports.projectFor(workspaceId);
        if (projectId === null) return false;
        // The same view watching again (a reconnect sends it again): the old watch goes first.
        this.unwatch(owner, viewId);
        let views = this.#views.get(owner);
        if (!views) { views = new Map(); this.#views.set(owner, views); }
        // Recorded BEFORE the live client is told: it says what it knows of the board at once, to this view too.
        const view = { workspaceId, projectId, stop: () => {} };
        views.set(viewId, view);
        view.stop = this.#live.watch(projectId);
        return true;
    }

    unwatch(owner: string, viewId: string): void {
        const views = this.#views.get(owner);
        const view = views?.get(viewId);
        if (!views || !view) return;
        views.delete(viewId);
        if (views.size === 0) this.#views.delete(owner);
        view.stop();
    }

    /** A project's ring or state: once to each connection, for each workspace of its views on that project. */
    #signal(projectId: string, signal: BoardLiveSignal): void {
        for (const [owner, views] of this.#views) {
            const workspaces = new Set([...views.values()].filter((v) => v.projectId === projectId).map((v) => v.workspaceId));
            for (const workspaceId of workspaces) this.#ports.send(owner, { workspaceId, signal });
        }
    }
}
