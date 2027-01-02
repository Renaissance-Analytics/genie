import type { DeckItem } from '../core/deck.js';
import type { HostUpdateAnswer } from '../core/protocol-version.js';
import { randomBytes } from 'node:crypto';
import { PairApprovals, type PairConfirm } from '../core/pair-confirm.js';
import type { DriveMode } from '../core/connected-here.js';
import type { MachineLockView } from '../core/machine-lock.js';
import { Baton, PairingPins, type PinEnded } from '../core/remote.js';
import { ACCOUNTS_EVENT, ACTIVITY_LOG_EVENT, COMPLIANCE_EVENT, COUNCILS_EVENT, DEPLOY_EVENT, LOCAL_EVENTS, MODEL_SERVERS_EVENT, PINS_EVENT, type CallContext, type RemoteMethod, type ServerTransport } from '../core/remote-protocol.js';
import type { LocalUploads } from './local-uploads.js';
import type { DevicesUnread } from '../core/paired-devices-notice.js';
import { DeviceStore, type Device } from './remote-devices.js';
import { GuestMailOff } from './guest-mail-off.js';
import { RemoteHost, type ContactMailPort, type CrossStationPort, type GuestMailPort, type HostApi } from './remote-host.js';
import type { ProtocolOffer } from '../core/protocol-version.js';
import { HOST_WORKSPACE_READ_METHODS } from './host-alone-api.js';

/**
 * REMOTE ACCESS'S HOST SIDE, IN GENIE-HOST (Tynn #409, host split P5d.1). A phone (over the tailnet) and a client (over the
 * Tynn relay) reach THIS machine's genie-host, which runs whether a window is open or not. There is ONE of each thing that
 * says who drives: the paired devices (runtime/remote-devices.json, one writer), the PIN, the "Pair this device?" prompts,
 * the baton and the owner's lock. A window reads and drives them through its replica; its own protocol door (local
 * authentication) stays the window's.
 *
 * genie-host answers every remote method itself, for every client, whether or not a window is connected (client/host
 * split step 2d, Tynn #898). Since step 2d-2b no remote method is sent to a window: the engine link's reverse call for it
 * (`client.remoteInvoke`) is gone.
 */

/** What genie-host answers for its remote connections. */
export interface HostRemoteApiPorts {
    readonly hostName: string;
    /** Methods genie-host performs itself, ahead of its built answers. */
    /** Answered here, with who called (RemoteHost's CallContext; absent from an in-process caller). */
    readonly own: Partial<Record<RemoteMethod, (args: unknown[], context?: CallContext) => Promise<unknown>>>;
    /**
     * GENIE-HOST'S OWN ANSWERS (Tynn #551, #666, #898; host-alone-api.ts): every method, and every event, come from here
     * whether or not a window is connected. A getter: genie-host builds it once its session host is up; until then a call
     * is told to try again in a moment, and a connected window's events are passed on.
     */
    readonly alone?: HostApi | (() => HostApi | null);
    readonly onAloneReady?: (listener: () => void) => () => void;
    /** A client's Take Over window closed: the TUI it started goes with it, whoever else is connected. */
    readonly takeOverEnded?: (terminalId: string) => void;
    /** The workspace an agent is in (a guest is held to its own), from the host's roster. */
    readonly workspaceOfAgent?: (agentId: string) => string | null;
    /** The workspace a terminal is in (Tynn #691): a guest reaches its own workspace's terminals and no other. Absent = none. */
    readonly workspaceOfTerminal?: (terminalId: string) => string | null;
    /** Each workspace's folder (Tynn #691): how far a guest may browse. Absent = a guest browses nothing. */
    readonly workspacePaths?: () => Readonly<Record<string, string>>;
    /** A workspace's name: what the question about a guest calls it (Tynn #1117). */
    readonly workspaceName?: (workspaceId: string) => string | null;
    /**
     * GENIE-HOST'S REGISTRY, FROM THE START (Tynn #1007, 2g-4e; registry-protocol.ts hostRegistryAnswers): what main's own
     * client says registry.read and registry.watch for, and the local-registry event, ahead of the built answers (main's
     * registry loads before they are). Absent = refused.
     */
    readonly registry?: { read(method: import('./registry-protocol.js').RegistryRead): Promise<unknown>; readonly watch: import('./registry-protocol.js').RegistryFeed };
    /**
     * GENIE-HOST'S FRONT DOOR, FROM THE START (Tynn #1046, 2g-4d-D1; core/front-door-watch.ts): what main's own client says
     * frontdoor.watch for, and the local-frontdoor event, ahead of the built answers. Absent = nothing.
     */
    readonly frontdoor?: { now(): import('../core/front-door-watch.js').FrontDoorWatchView; subscribe(listener: (view: import('../core/front-door-watch.js').FrontDoorWatchView) => void): () => void };
    /**
     * genie-host's settings, for main's own client saying settings.watch, from this host's start (P6-3, Tynn #1501): the store is
     * open long before the host's own answers are built, and the window's boot reads start minimised and the login item from it.
     */
    readonly settings?: { now(): import('./settings-watch.js').SettingsWatchView; subscribe(listener: (view: import('./settings-watch.js').SettingsWatchView) => void): () => void };
    /**
     * WHAT GENIE-HOST RUNS, FROM ITS START (Tynn #953; P6-3 follow-up): what main's own client says summary.watch for, and the
     * local-summary event. Its feed is open before the host's own answers are built, and the window's tray, its quit and its
     * Tynn account read it at boot. Absent = the built answers' (null until they are).
     */
    readonly summary?: { now(): import('../core/host-summary.js').HostSummary; subscribe(listener: (summary: import('../core/host-summary.js').HostSummary) => void): () => void };
    /**
     * WHO IS AT THIS MACHINE, FROM ITS START (Tynn #997; P6-3 follow-up): what main's own client says remote.watch for, and the
     * local-remote event: who is connected and who asks to pair, which the window's notifications read at boot. Absent = null.
     */
    readonly remote?: { now(): import('../core/remote-watch.js').RemoteWatchView; subscribe(listener: (view: import('../core/remote-watch.js').RemoteWatchView) => void): () => void };
    /**
     * GENIE-HOST'S ACTIVITY HISTORY, FROM ITS START (Tynn #1139; main/activity-log-host.ts): that it changed, said to every
     * window (`activity-log` to another machine's, `local-activity-log` to this machine's), which reads it again. A signal:
     * no rows ride on it, and each caller's read answers its own person's seen state.
     */
    readonly activityLog?: { onChange(listener: () => void): () => void };
    /** That something of the councils changed (Tynn #867): each client reads them again. */
    readonly councils?: { onChange(listener: () => void): () => void };
    /** That the contacts of this machine changed (Tynn #1555): its own window reads them again. */
    readonly contacts?: { onChange(listener: () => void): () => void };
    /** That something was pinned, changed or taken off (Tynn #1611): each client reads the pins again. */
    readonly pins?: { onChange(listener: () => void): () => void };
    /** That a model server changed, or what is seen of it (Tynn #1610). */
    readonly modelServers?: { onChange(listener: () => void): () => void };
    /** That the accounts changed (Tynn #1285): a window on another machine reads them again; this machine's windows hear it as an action. */
    readonly accounts?: { onChange(listener: () => void): () => void };
    /** The reviews of this host's workspaces (Tynn #520): that one started, went on or ended, by its workspace, from the start too. */
    readonly complianceRuns?: { onChange(listener: (workspaceId: string) => void): () => void };
    /** The deployments of this host's workspaces (Tynn #883): that something of one's changed. */
    readonly deployments?: { onChange(listener: (workspaceId: string) => void): () => void };
}

export function hostRemoteApi(ports: HostRemoteApiPorts): HostApi {
    const alone = (): HostApi | null => (typeof ports.alone === 'function' ? ports.alone() : ports.alone ?? null);
    const featureEvent = (channel: string): boolean => channel === 'features' || channel === LOCAL_EVENTS.features;
    const api: HostApi = {
        get ownsFeatures() { return alone()?.ownsFeatures === true; },
        releaseCaller: context => alone()?.releaseCaller?.(context),
        // What this host runs, for this machine's tray and quit (Tynn #953): from this host's start when it gives the feed (P6-3
        // follow-up: summary.watch answered null until the answers were built, and the window read nothing running).
        hostSummary: () => (ports.summary ? ports.summary.now() : alone()?.hostSummary?.() ?? null),
        // THE PORTS RemoteHost READS OFF THE API (Tynn #898 step 2d-3a): genie-host's own, once its answers are built.
        marketplace: () => alone()?.marketplace?.() ?? null,
        gapps: (context) => alone()?.gapps?.(context) ?? null,
        invoke: async (method, args, context) => {
            const own = ports.own[method];
            if (own) return own(args, context);
            const owned = alone();
            // These reads and writes share the host's store (Tynn #666); the rest are genie-host's too (Tynn #898).
            if (!owned) {
                if (HOST_WORKSPACE_READ_METHODS.has(method)) throw new Error(`${ports.hostName}'s workspace services are still starting; try again in a moment`);
                throw new Error(`${ports.hostName}'s services are still starting; try again in a moment`);
            }
            return owned.invoke(method, args, context);
        },
        // GENIE-HOST'S OWN EVENTS (Tynn #898): every event comes from its answers, once built; what a client types among them
        // (Tynn #730), published to every client of this host, this machine's window included (it is one, since 2d-4b).
        onEvent: (listener, options) => {
            let offAlone: (() => void) | null = null;
            const bind = () => { if (!offAlone) offAlone = alone()?.onEvent(listener, options) ?? null; };
            const offReady = ports.onAloneReady?.(bind); bind();
            // genie-host's registry is said from the start, not once its answers are built (Tynn #1007).
            const offRegistry = ports.registry?.watch.subscribe((view) => listener(LOCAL_EVENTS.registry, view));
            // genie-host's front door too, from the start (Tynn #1046).
            const offFrontDoor = ports.frontdoor?.subscribe((view) => listener(LOCAL_EVENTS.frontdoor, view));
            // genie-host's settings too, from the start (P6-3).
            const offSettings = ports.settings?.subscribe((view) => listener(LOCAL_EVENTS.settings, view));
            // What it runs, and who is at it, too (P6-3 follow-up).
            const offSummary = ports.summary?.subscribe((view) => listener(LOCAL_EVENTS.summary, view));
            const offRemote = ports.remote?.subscribe((view) => listener(LOCAL_EVENTS.remote, view));
            // The activity history (Tynn #1139), from the start too: that it changed, to every window, which reads it again.
            let revision = 0;
            const offActivityLog = ports.activityLog?.onChange(() => { revision += 1; listener(ACTIVITY_LOG_EVENT, { revision }); listener(LOCAL_EVENTS.activityLog, { revision }); });
            const offPins = ports.pins?.onChange(() => { revision += 1; listener(PINS_EVENT, { revision }); listener(LOCAL_EVENTS.pins, { revision }); });
            const offServers = ports.modelServers?.onChange(() => { revision += 1; listener(MODEL_SERVERS_EVENT, { revision }); listener(LOCAL_EVENTS.modelServers, { revision }); });
            const offCouncils = ports.councils?.onChange(() => { revision += 1; listener(COUNCILS_EVENT, { revision }); listener(LOCAL_EVENTS.councils, { revision }); });
            const offContacts = ports.contacts?.onChange(() => { revision += 1; listener(LOCAL_EVENTS.contacts, { revision }); });
            // The accounts (Tynn #1285): to other machines' windows only, a counter of its own and nothing else.
            let accountsRevision = 0;
            const offAccounts = ports.accounts?.onChange(() => { accountsRevision += 1; listener(ACCOUNTS_EVENT, { revision: accountsRevision }); });
            // A review of a workspace (Tynn #520): which workspace, and nothing of what it found.
            const offCompliance = ports.complianceRuns?.onChange((workspaceId) => { listener(COMPLIANCE_EVENT, { workspaceId }); listener(LOCAL_EVENTS.compliance, { workspaceId }); });
            const offDeployments = ports.deployments?.onChange((workspaceId) => { listener(DEPLOY_EVENT, { workspaceId }); listener(LOCAL_EVENTS.deploy, { workspaceId }); });
            return () => { offServers?.(); offDeployments?.(); offPins?.(); offCouncils?.(); offContacts?.(); offAccounts?.(); offReady?.(); offCompliance?.(); offAlone?.(); offRegistry?.(); offFrontDoor?.(); offSettings?.(); offSummary?.(); offRemote?.(); offActivityLog?.(); };
        },
        workspaceOfAgent: (agentId) => ports.workspaceOfAgent?.(agentId) ?? null,
        ...(ports.registry ? { registryRead: (method: string) => ports.registry!.read(method as import('./registry-protocol.js').RegistryRead), registryWatch: () => ports.registry!.watch.now() } : {}),
        ...(ports.frontdoor ? { frontDoorWatch: () => ports.frontdoor!.now() } : {}),
        ...(ports.settings ? { settingsWatch: () => ports.settings!.now() } : {}),
        // remote.watch answered null: hostRemoteApi never carried remoteWatch (P6-3 follow-up), so the window's boot heard nobody.
        ...(ports.remote ? { remoteWatch: () => ports.remote!.now() } : {}),
        ...(ports.workspaceOfTerminal ? { workspaceOfTerminal: ports.workspaceOfTerminal } : {}),
        ...(ports.workspacePaths ? { workspacePaths: ports.workspacePaths } : {}),
        ...(ports.workspaceName ? { workspaceName: ports.workspaceName } : {}),
        ...(ports.takeOverEnded ? { takeOverEnded: ports.takeOverEnded } : {}),
    };
    // Read when RemoteHost asks, so a port genie-host builds after this API (at boot) is the one it gets; absent until then.
    for (const key of ['filesWatch', 'tynnWatch', 'localTerminals', 'localAgents'] as const) {
        Object.defineProperty(api, key, { get: () => alone()?.[key], enumerable: true });
    }
    return api;
}

/** What Settings → Workstation shows of remote access, read from the host. */
export interface RemoteAccessStatus {
    readonly host: string;
    readonly url: string | null;
    readonly unavailable: string | null;
    readonly locked: boolean;
    /** A cloud machine, which is never locked (Tynn #1323); absent = it can be. */
    readonly neverLocks?: boolean;
    /** Remote access cannot be turned off here (Tynn #1567): a machine nobody sits at. Absent = the setting decides. */
    readonly alwaysOn?: boolean;
    /** This machine is locked at Tynn (Tynn #1351): no paired device is let in. Absent = it is not. */
    readonly machineLock?: MachineLockView;
    /** Said with a lock: this genie-host can ask Tynn about it at once (Tynn #1355). */
    readonly asksLock?: boolean;
    /** `replaces`: the paired device it is for; absent = a new one, or an older host. */
    readonly pin: { code: string; expiresAt: number; replaces?: string | undefined } | null;
    /** Why the last PIN went without pairing (Tynn #751); absent from an older host = not said. */
    readonly pinEnded?: PinEnded | null;
    /** Why the list of paired devices cannot be read now (Tynn #1733); absent = it is known. */
    readonly devicesUnread?: DevicesUnread;
    readonly devices: Device[];
    readonly connections: ReturnType<RemoteHost['connections']>;
    readonly pairRequests: ReturnType<PairApprovals['requests']>;
}

export interface RemoteAccessHostOptions {
    /** Genie's root: the paired devices are `runtime/remote-devices.json` under it. */
    readonly home: string;
    readonly hostName: string;
    readonly api: HostApi;
    /** Where remote connections come from: the tailnet listener and the Tynn relay host. */
    readonly transport: ServerTransport;
    readonly now?: () => number;
    readonly confirm?: PairConfirm & Pick<PairApprovals, 'requests' | 'answer' | 'onChange'>;
    readonly build?: string;
    /** This host's protocol offer, read at each hello (Tynn #894); absent = this build's, with no catalog elements. */
    readonly protocol?: () => ProtocolOffer;
    /** `host.update` from an owner (Tynn #894): the launcher's (L6, launcher-updates.ts); absent = RemoteHost's stub. */
    readonly requestUpdate?: (who: { label: string; connectionId: string }) => Promise<HostUpdateAnswer>;
    /**
     * Where a local connection stages what it uploads (a draft's file, a file to write; Tynn #898 step 2d-3b): one
     * registry per connection, over this host's staging area. Absent = "local staging is not configured on this host".
     */
    readonly createLocalUploads?: () => LocalUploads | Promise<LocalUploads>;
    /** What one of this machine's windows adds to its own snapshot (its renderer notice); null = nothing. Never a remote connection's. */
    readonly localSnapshot?: (connectionId: string) => Readonly<Record<string, unknown>> | null;
    /** What this host survived (Tynn #1362), as a window here or elsewhere is told it; RemoteHost asks who may see it. */
    readonly hostErrors?: (here: boolean) => readonly DeckItem[];
    /** Mail between the owner's workstations (P9): given to the RemoteHost as it is made, so no call finds it missing. */
    readonly crossStation?: CrossStationPort;
    /** Mail from the agents of a contact (Tynn #1556), given as `crossStation` is. */
    readonly contactMail?: ContactMailPort;
    /** Mail from a share link's guests' agents (Tynn #1268), given as `crossStation` is. */
    readonly guestMail?: GuestMailPort;
    /** The host's lifecycle log: a window that does not read what was sent to it (Tynn #1629). */
    readonly log?: (line: string) => void;
}

export class RemoteAccessHost {
    readonly remote: RemoteHost;
    readonly pairing: PairConfirm & Pick<PairApprovals, 'requests' | 'answer' | 'onChange'>;
    readonly #devices: DeviceStore;

    private constructor(remote: RemoteHost, pairing: RemoteAccessHost['pairing'], devices: DeviceStore) {
        this.remote = remote;
        this.pairing = pairing;
        this.#devices = devices;
    }

    static async open(options: RemoteAccessHostOptions): Promise<RemoteAccessHost> {
        const now = options.now ?? Date.now;
        const devices = await DeviceStore.open(options.home, { now, random: () => randomBytes(24).toString('base64url') });
        // A correct PIN raises "Pair this device?" here; only Allow pairs (q_8c07b142). P5d.6 raises it through the tray.
        const pairing = options.confirm ?? new PairApprovals({ host: options.hostName, now });
        const remote = new RemoteHost({
            api: options.api,
            hostName: options.hostName,
            baton: new Baton(),
            pins: new PairingPins({ now }),
            devices,
            confirm: pairing,
            transport: options.transport,
            now,
            ...(options.build ? { build: options.build } : {}),
            ...(options.protocol ? { protocol: options.protocol } : {}),
            ...(options.requestUpdate ? { requestUpdate: options.requestUpdate } : {}),
            ...(options.createLocalUploads ? { createLocalUploads: options.createLocalUploads } : {}),
            ...(options.localSnapshot ? { localSnapshot: options.localSnapshot } : {}),
            ...(options.hostErrors ? { hostErrors: options.hostErrors } : {}),
            ...(options.log ? { log: options.log } : {}),
            ...(options.crossStation ? { crossStation: options.crossStation } : {}),
            ...(options.contactMail ? { contactMail: options.contactMail } : {}),
            ...(options.guestMail ? { guestMail: options.guestMail, guestMailOff: await GuestMailOff.open(options.home) } : {}),
        });
        return new RemoteAccessHost(remote, pairing, devices);
    }

    status(): RemoteAccessStatus {
        const r = this.remote;
        return { host: r.hostName, url: r.url(), unavailable: r.unavailable(), locked: r.locked(), ...(r.neverLocks() ? { neverLocks: true } : {}), ...(r.alwaysOn() ? { alwaysOn: true } : {}), ...(r.machineLock() ? { machineLock: r.machineLock()! } : {}), ...(r.asksLock() ? { asksLock: true } : {}), pin: r.activePin(), pinEnded: r.pinEnded(), devices: r.devices(), connections: r.connections(), ...(r.devicesUnread() ? { devicesUnread: r.devicesUnread()! } : {}), pairRequests: [...this.pairing.requests()] };
    }

    issuePin(options: { replaces?: string } = {}): { code: string; expiresAt: number } {
        return this.remote.issuePin(options);
    }

    revokeDevice(id: string): boolean {
        return this.remote.revokeDevice(id);
    }

    lock(): void {
        this.remote.lock();
    }

    unlock(): void {
        this.remote.unlock();
    }

    /** Watch only, or full control, for one connected person (Tynn #732). */
    setMode(label: string, mode: DriveMode): void {
        this.remote.setMode(label, mode);
    }

    /** Take or refuse mail from the agents of the person behind that connection (Tynn #1268). */
    setAgentMail(connectionId: string, on: boolean): Promise<void> {
        return this.remote.setAgentMail(connectionId, on);
    }

    answerPair(id: string, allow: boolean): { ok: true } | { ok: false; reason: string } {
        return this.pairing.answer(id, allow);
    }

    onChange(listener: () => void): () => void {
        const offRemote = this.remote.onChange(listener);
        const offPairing = this.pairing.onChange(listener);
        return () => { offRemote(); offPairing(); };
    }

    /** The store's writes are done. */
    async close(): Promise<void> {
        await this.#devices.flushed();
    }
}

/** Tynn's word on whether this is a cloud machine, given to the lock (Tynn #1323). Not known (`null`) lifts nothing and refuses nothing. */
export function cloudNeverLocks(access: RemoteAccessHost, cloud: boolean | null, log: (message: string) => void): void {
    if (cloud === null) return;
    if (access.remote.setNeverLocks(cloud)) log(`remote: changes are allowed on ${access.remote.hostName} again: Tynn says it is a cloud machine, where they are never blocked`);
}

/** What genie-host tells its local windows about remote access. */
export type RemoteAccessEvent = { readonly kind: 'status'; readonly status: RemoteAccessStatus };

export interface RemoteAccessServicePorts {
    /** The listener's switch (remote-access.ts): applied when `remote_access` changes, Restart from Settings. */
    readonly switch: { apply(): Promise<void>; restart(): Promise<void>; stop(): Promise<void> };
    /** To one window (`owner`), or every local window (`null`). */
    readonly send: (owner: string | null, event: RemoteAccessEvent) => void;
}

/**
 * REMOTE ACCESS, AS THE WINDOW DRIVES IT (Tynn #409): the engine link's `engine.remoteAccess`, from a LOCAL window only
 * (session-engine-server.ts). Settings → Workstation's remote section reads the status and drives the PIN, the devices,
 * the lock and the pair answers.
 */
const CHANGES_STATUS = new Set(['issuePin', 'revokeDevice', 'lock', 'unlock', 'setMode', 'setAgentMail', 'answerPair', 'apply', 'restart', 'start', 'stop']);

export class RemoteAccessService {
    readonly #access: RemoteAccessHost;
    readonly #ports: RemoteAccessServicePorts;

    constructor(access: RemoteAccessHost, ports: RemoteAccessServicePorts) {
        this.#access = access;
        this.#ports = ports;
        access.onChange(() => this.pushStatus());
    }

    pushStatus(): void {
        this.#ports.send(null, { kind: 'status', status: this.#access.status() });
    }

    async call(owner: string, method: string, args: unknown[]): Promise<unknown> {
        const value = await this.#perform(owner, method, args);
        // What the person changed is what every window shows next (RemoteHost does not say so for a PIN).
        if (CHANGES_STATUS.has(method)) this.pushStatus();
        return value;
    }

    async #perform(owner: string, method: string, args: unknown[]): Promise<unknown> {
        const a = this.#access;
        switch (method) {
            case 'status': return a.status();
            case 'issuePin': return a.issuePin(typeof (args[0] as { replaces?: unknown } | null)?.replaces === 'string' ? { replaces: (args[0] as { replaces: string }).replaces } : {});
            case 'revokeDevice': return a.revokeDevice(String(args[0]));
            case 'readDevices': await a.remote.readDevicesAgain(); return true;
            case 'lock': a.lock(); return true;
            case 'unlock': a.unlock(); return true;
            case 'askLock': await a.remote.askLock(); return true;
            case 'setMode': {
                const [label, mode] = args;
                if (typeof label !== 'string' || (mode !== 'view' && mode !== 'control')) throw new Error('setMode names a person and view or control');
                a.setMode(label, mode);
                return true;
            }
            case 'setAgentMail': {
                const [id, on] = args;
                if (typeof id !== 'string' || typeof on !== 'boolean') throw new Error('setAgentMail names a connection and on or off');
                await a.setAgentMail(id, on);
                return true;
            }
            case 'answerPair': return a.answerPair(String(args[0]), args[1] === true);
            case 'apply': await this.#ports.switch.apply(); return a.status();
            // The handlers genie.remote-access's catalog payload names (genie-catalog.ts): start follows the setting.
            case 'start': await this.#ports.switch.apply(); return a.status();
            case 'stop': await this.#ports.switch.stop(); return a.status();
            case 'health': { const s = a.status(); return { host: s.host, listening: s.url !== null, why: s.unavailable }; }
            case 'restart': await this.#ports.switch.restart(); return a.status();
            default: throw new Error(`remote access has no ${method}`);
        }
    }
}
