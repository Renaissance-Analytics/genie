import { guestMailRefusal, GUEST_MAIL_EVENT, isGuestMailMethod, type GuestMailMethod } from '../core/guest-mail.js';
import type { GuestMailLink } from './guest-mail-host.js';
import type { GuestMailOff } from './guest-mail-off.js';
import { guestSiteRefusal, SHARED_SITES_EVENT, sharedSites, type RouteFact, type SharedSitesAnswer, type SiteFact } from '../core/shared-sites.js';
import { LatestPush } from '../core/latest-push.js';
import { isGenieOwnScratch } from './scratch-terminal.js';
import { readRegistryRead } from './registry-protocol.js';
import { randomBytes } from 'node:crypto';
import { LOCAL_FRAME_LIMIT_BYTES } from '../core/local-frame.js';
import { REMOTE_FRAME_MAX_BYTES, fitRemoteFrame } from '../core/remote-frame.js';
import { deferLargeVisuals } from '../core/question-visual-parts.js';
import { AgentPush } from './agent-push.js';
import { mailOf, mailOnce } from '../core/mail-once.js';
import { hasFullControl, needsFullControl, ownersAlone, type ControlHolder } from '../core/full-control.js';
import { cardsOf, isOwnersCard, withoutOwnersCards } from '../core/owners-cards.js';
import { mayUseOwnersTynn, ownersTynnOnly, tynnUse, withoutOwnersTynn, withoutTynnCards } from '../core/owners-tynn.js';
import { CAP_HOST_ERRORS } from '../core/host-errors.js';
import { BATON_REFUSAL, CHANGES_BLOCKED, type Baton, type PairingPins, type PinEnded } from '../core/remote.js';
import { isLocalTerminalMethod } from '../core/local-terminals.js';
import { LocalTerminalServer } from './local-terminal-server.js';
import type { NativeTerminalPort } from './local-terminal-native.js';
import {
    AGENT_SCOPED_METHODS,
    BATON_EVENT,
    COMPANION_EVENT,
    WORKSPACE_SCOPED_METHODS,
    LOCAL_EVENTS as LOCAL_EVENT_CHANNELS,
    TYNN_EVENT,
    TYPING_EVENT,
    capabilityOf,
    filterSnapshotForWorkspace,
    parseMessage,
    REMOTE_PROTOCOL,
    CONTROL_METHODS as CONTROL_METHOD_LIST,
    ACCOUNTS_METHODS,
    ACTIVITY_LOG_EVENT,
    COMPLIANCE_EVENT,
    DEPLOY_EVENT,
    ACCOUNTS_EVENT,
    COUNCILS_EVENT,
    MODEL_SERVERS_EVENT,
    MODEL_SERVERS_METHODS,
    PINS_EVENT,
    PINS_METHODS,
    COUNCILS_METHODS,
    DEPLOY_METHODS,
    SIGN_IN_METHODS,
    type BatonEvent,
    type CallContext,
    type CompanionEvent,
    type ControlMethod,
    type RemoteMethod,
    type ServerConnection,
    type ServerTransport,
    type WireMessage,
    type PreAuth,
} from '../core/remote-protocol.js';
import { AnswerParts } from '../core/answer-parts.js';
import { fitDetail, roomForRows } from '../core/window-fit.js';
import { CAP_AGENT_WINDOW, CAP_ANSWER_PARTS, CAP_MAIL_ONCE, CAP_UNSUPPORTED_RESULT, SUPPORT_WINDOW_DAYS, negotiate, offerOf, remoteOffer, supports, type HostUpdateAnswer, type Negotiated, type ProtocolOffer } from '../core/protocol-version.js';
import { CAP_ELEVATION_PROMPT, CAP_IDENTITY_PROMPT, type ELEVATION_EVENT } from '../core/elevation.js';
import type { Device, DeviceStore } from './remote-devices.js';
import { devicesUnreadToDevice, devicesUnreadWords, type DevicesLost, type DevicesUnread } from '../core/paired-devices-notice.js';
import { COMES_BACK_MS, asksToComeIn, guestRefusal, pairRefusal, waitsForAllow, type PairConfirm, type PairRequest } from '../core/pair-confirm.js';
import type { DriveMode } from '../core/connected-here.js';
import { DEVICE_EXPIRY_DAYS } from '../core/device-expiry.js';
import { UploadStaging, nextWindow, openWindow, widenWindow, type WatchOptions, type WindowState, type WireRow } from '../core/mobile-wire.js';
import type { BlobOpener } from '../core/local-blobs.js';
import { LocalBlobs } from './local-blobs.js';
import type { PageOpener } from '../core/local-content.js';
import { LocalUploads } from './local-uploads.js';
import { LocalPages, NoRoomError } from './local-pages.js';
import { LocalFilesContent } from './local-files-content.js';

import { lockedWords, noPairingWords, type MachineLockView } from '../core/machine-lock.js';
import { isLocalFilesMethod } from '../core/local-files.js';
import { repoCallNeedsOwner } from '../core/release-tag.js';
import { localFilesArguments } from './local-files-arguments.js';
import { isLocalDraftMethod } from '../core/local-drafts.js';
import { localDraftArguments } from './local-drafts-api.js';
import { isLocalArtboardMethod } from '../core/local-artboard.js';
import { localArtboardArguments } from './local-artboard-api.js';
import { LocalFilesWatches, type FilesWatchPort } from './local-files-watches.js';
import { isTynnWatchKind, type TynnWatchEvent, type TynnWatchKind, type TynnWatchPort } from '../core/local-tynn-watch.js';
import type { FilesHubEvent } from './files-watch-hub.js';
import { isMarketplaceMethod, type MarketplaceApi } from '../core/marketplace.js';
import { isGappMethod, type GAppsApi } from '../core/gapps.js';
import { dispatchGapps } from './gapps-api.js';
import { MarketplaceSession } from './marketplace-session.js';
import { CAP_CROSS_STATION, DefiniteRefusal, deliveryAdmission, isCrossStationMethod, NotNow, type CrossStationMethod } from '../core/cross-station.js';

/** Where an admitted `xstation.*` call goes (main/cross-station-host.ts `handle`), with the station the grant proved. */
export interface CrossStationPort {
    handle(method: CrossStationMethod, arg: unknown, from: { readonly station: string }): Promise<unknown>;
}

/** Where the same calls go when a contact's workstation makes them (main/contact-mail.ts, Tynn #1556): never to the one above. */
export interface ContactMailPort {
    handle(method: CrossStationMethod, arg: unknown, from: { readonly station: string; readonly relationship: string }): Promise<unknown>;
}

/** Where a guest's `guestmail.*` goes (main/guest-mail-host.ts), with the connection it came by; `left`: that one ended. */
export interface GuestMailPort {
    handle(method: GuestMailMethod, arg: unknown, link: GuestMailLink): Promise<unknown>;
    left(connectionId: string): void;
}

/**
 * WHICH AGENTS' DETAILS A LISTENER WANTS (genie#1346, Tynn #662, Tynn #862).
 *  - `wantsAgent`: whether an agent's detail is wanted now. A change to one nobody wants is not even built — so it is
 *    LOST for anyone who comes to want it later.
 *  - `onAgentsWanted`: what makes up for that. The host registers a listener; the side that knows the wants calls it with
 *    the agents that just became wanted, and the host pushes each one's detail as it is now. A phone opening a chat is
 *    the case (Tynn #862): its watch's own detail read starts the ledger's read, and the ledger can land before the
 *    watch is wanted — dropped, and nothing sent it again until the agent next changed (the person's own send).
 */
export interface AgentEventOptions {
    readonly wantsAgent?: (agentId: string) => boolean;
    readonly onAgentsWanted?: (listener: (agentIds: readonly string[]) => void) => () => void;
}

/**
 * The most one kept image's reply may be, as JSON, for another device (Tynn #642): 512 KB, so it fits one frame. This
 * machine's window has no such cap (it takes the image as a blob, up to the 5 MB a sent image can be).
 */
const REMOTE_ATTACHMENT_MAX_BYTES = 512 * 1024;

/**
 * THE REMOTE HOST (§6.8) — another machine (or a phone) drives THIS Genie over a transport.
 *
 * A connection says hello with a PIN read off this screen (pairs a device of the OWNER's and mints
 * a durable token), a token from an earlier pairing, or — on the Tynn relay only — the relay's own proof (the
 * owner, or a GUEST a Tynn share link admitted, scoped as its grant says).
 * Then every call is gated by the one table in core/remote-protocol.ts: a read is never
 * gated, a write needs the baton, an upgrade needs ownership, a host-only method is refused with
 * where to do it. Events reach every connection; a guest's are filtered to its workspace. The
 * transport is a port — fancy-ws on a real socket, an in-memory pair in tests.
 */

/** An agent's detail as the host builds it: its rows, and whatever else the window shows. */
export type LocalAgentDetail = { readonly rows: readonly unknown[] };

export interface HostApi {
    /** The owned aggregator is supplied; its reads and events must not be answered by a window replica (Tynn #720). */
    readonly ownsFeatures?: boolean;
    /** What this host runs, for a connection that says summary.watch (core/host-summary.ts; Tynn #953). Absent = nothing. */
    hostSummary?(): unknown;
    /** Who is at this machine, for main's own client saying remote.watch (core/remote-watch.ts; Tynn #997). Absent = nothing. */
    remoteWatch?(): unknown;
    /** genie-host's settings, for main's own client saying settings.watch (settings-watch.ts; Tynn #998). Absent = nothing. */
    settingsWatch?(): unknown;
    /** genie-host's registry, for main's own client saying registry.watch (registry-protocol.ts; Tynn #1007). Absent = nothing. */
    registryWatch?(): unknown;
    /** One read of genie-host's registry, for main's own client saying registry.read (Tynn #1007). Absent = refused. */
    registryRead?(method: string): Promise<unknown>;
    /** genie-host's front door, for main's own client saying frontdoor.watch (core/front-door-watch.ts; Tynn #1046). Absent = nothing. */
    frontDoorWatch?(): unknown;
    /** Release transient view state for this admitted connection; never an invocation from the wire. */
    releaseCaller?(context: CallContext): void;
    readonly marketplace?: () => MarketplaceApi | null;
    /** The GApp book; an app's window opens in the caller's own window (`context`, Tynn #898 step 2d-4b). */
    readonly gapps?: (context?: CallContext) => GAppsApi | null;
    readonly filesWatch?: FilesWatchPort;
    /** Following the Tynn tab (P4 family 12, Tynn #561): one view per local window's watch. Absent = no live tab here. */
    readonly tynnWatch?: TynnWatchPort;
    readonly localTerminals?: NativeTerminalPort;
    /** Perform a bridge method on this host. Throws → the caller gets the message as a refusal. */
    invoke(method: RemoteMethod, args: unknown[], context?: CallContext): Promise<unknown>;
    /**
     * Everything the host pushes: `snapshot`, `agent:<id>`, `features`, `updates`, `terminal-data`, `terminal-exit`.
     * `wantsAgent`: whether anyone listening wants an agent's detail now — one nobody wants is not built (genie#1346).
     * `onAgentsWanted`: told when agents BECOME wanted, the host pushes each one's detail as it is now (Tynn #862).
     */
    onEvent(listener: (channel: string, payload: unknown) => void, options?: AgentEventOptions): () => void;
    workspaceOfAgent(agentId: string): string | null;
    /** The workspace a terminal is in — what decides whether a guest receives its output. Absent = a guest receives none. */
    workspaceOfTerminal?(terminalId: string): string | null;
    /** Each workspace's folder on this host — how far a guest may browse (Tynn #835). Absent = a guest browses nothing. */
    workspacePaths?(): Readonly<Record<string, string>>;
    /** A workspace's name, as its person reads it. Absent or null = it is called by its folder. */
    workspaceName?(workspaceId: string): string | null;
    /** What this machine's own windows watch per view (Tynn #564): a detail is built only for an agent a view shows. */
    readonly localAgents?: { detailFor(agentId: string): LocalAgentDetail | null; onChanged(listener: (agentId: string) => void): () => void };
    /** A TUI started for another machine's Take Over window is done with: its window closed, or never came (Tynn #529 A). */
    takeOverEnded?(terminalId: string): void;
}

/** The calls whose answer depends on whose act they are: an agent made, mounted or deleted, and the list for bringing them in (Tynn #1832). */
type WhoseAct = 'addAgent' | 'workspaces.adoptAgent' | 'workspaces.importedAgents' | 'agents.previewDelete' | 'agents.delete';

/** The host's answers as genie-host itself asks for them: for those calls it says whose act it is, or it does not compile. Without that the call was nobody's, and refused as a stranger's. */
export interface AskedHostApi extends Omit<HostApi, 'invoke'> {
    invoke(method: Exclude<RemoteMethod, WhoseAct>, args: unknown[], context?: CallContext): Promise<unknown>;
    invoke(method: RemoteMethod, args: unknown[], context: CallContext): Promise<unknown>;
}

/** The largest payload a local event may carry: room left in one door frame for its envelope (P4 family 11). */
const LOCAL_EVENT_MAX_BYTES = LOCAL_FRAME_LIMIT_BYTES - 4 * 1024;

/** How long a Take over ticket waits for its window (Tynn #529 part A). */
const TICKET_TTL_MS = 30_000;
const TICKET_SPENT = 'this Take Over ticket was used already, or has expired';
const TICKET_FOREIGN = 'this Take Over ticket belongs to another window';
const COMPANION_ONLY = 'this Take Over window types only into its own terminal';
const COMPANION_DOES_NOT_DRIVE = 'a Take Over window does not drive; the window it was opened from does';
const COMPANION_TERMINAL_METHODS: readonly string[] = ['terminals.write', 'terminals.resize', 'terminals.close'];

// 'workspaces.create' too: New can create a repository under the host owner's GitHub and declare it on their Tynn (Add workspace parity 11).
/**
 * The host's OWNER alone, whatever a guest was given: who else its links let in. The lock is the other one (host.lock,
 * and the same two asked through the settings). And an API key for an account (Tynn #1452): it says who pays for the agents here.
 */
const HOST_OWNER_ONLY: readonly string[] = ['tynnNetwork.shares.list', 'tynnNetwork.shares.mint', 'tynnNetwork.shares.revoke', 'accounts.keepKey',
    // What agents on such a server read and write goes to its address (Tynn #1610).
    'modelServers.save', 'modelServers.try', 'modelServers.act',
    // Deployment (Tynn #883): it is built with the owner's accounts, and paid by them. What is asked for a form is asked there as the owner too.
    'deploy.ask', 'deploy.act'];
const neverLocked = (hostName: string): string => `${hostName} runs in the cloud and is only reached from somewhere else, so changes to it are never blocked. To keep somebody out, take their access away.`;
const isLock = (args: unknown[]): boolean => { const kind = (args[0] as { kind?: unknown } | null | undefined)?.kind; return kind === 'remote.lock' || kind === 'remote.unlock'; };
/** What takes FULL CONTROL of the host (core/full-control.ts): it adds to or changes the host itself (Tynn #835). */
const FULL_CONTROL_ONLY: readonly string[] = ['workspaces.previewAdd', 'workspaces.confirmAdd', 'workspaces.create', 'workspaces.previewAddFromGit', 'workspaces.confirmAddFromGit', 'workspaces.readSource', 'workspaces.stageFromGit', 'workspaces.registerExisting', 'workspaces.buildEnvelope', 'workspaces.discardStaged', 'workspaces.githubRepos', 'workspaces.importedAgents', 'workspaces.adoptAgent', 'workspaces.restoreAgent', 'workspaces.settleLeaving', 'workspaces.savePreview', 'workspaces.save', 'workspaces.cloneOffers', 'workspaces.applyOffer', 'host.mkdir', 'crashReport.draft', 'crashReport.send', 'providers.chooseProgram',
    // Something opened on the host's own screen (Tynn #912, 2f-1).
    'files.openExternal', 'files.reveal', ...ACCOUNTS_METHODS,
    // The answer to an elevation's password prompt (Tynn #973): only the connection that was asked may answer (its broker).
    'elevation.answer',
    // A council's decisions, members and rules (Tynn #867).
    'councils.act',
    // What is pinned for this host's person (Tynn #1611).
    'pins.act',
    'modelServers.list',
    // Where a workspace's folder is (host split P7): it points the workspace at any folder of the host's disk, as
    // adding a folder does. Never a one-workspace link's, the shared workspace's own included.
    'workspaces.relocate',
    // Moving a workspace (Tynn #1133) copies its folder across the host's disk and trashes the original,
    // its preview (the host's free space) and its progress too.
    'workspaces.movePreview', 'workspaces.move', 'workspaces.moveStatus', 'workspaces.moveCancel',
    // An agent's app wake cap (Tynn #1053): how often an app may spend the owner's turns.
    'agents.setAppWakeCap',
    // A new Tynn key for an agent (Tynn #1289), made with this host's own pairing: the asker hears only that it was made. Its owner's
    // alone besides, as is choosing between this host's value of a setting and Tynn's (core/owners-tynn.ts).
    'agents.renewTynnKey',
    // A yes to what came for a shared agent from elsewhere (Tynn #1005): it may widen what an agent does here.
    'agents.settleTynnSync',
    // Claude Code's own settings file on this machine (Tynn #1226): every Claude Code on that account reads it.
    'agents.repairClaudeConfig',
    // A file Codex takes its orders from (Tynn #1246).
    'agents.switchOffCodexEntry', 'agents.putBackCodexEntry'];
/** One of the sign-ins (Tynn #896), checked in one place: #signInRefusal. */
const isSignIn = (method: string): boolean => (SIGN_IN_METHODS as readonly string[]).includes(method);

/** What a guest of ONE workspace may never do, whichever workspace it names: the workstation's roster (Tynn #688). */
const GUEST_ROSTER_METHODS: readonly string[] = ['workspaces.hibernate', 'workspaces.wake', 'workspaces.remove', 'workspaces.setGoverns'];
/** Methods whose FIRST argument is a terminal id: a guest of one workspace reaches only its own terminals (Tynn #688). */
const GUEST_TERMINAL_ID_METHODS: readonly string[] = ['terminals.write', 'terminals.resize', 'terminals.close'];

/** `/`-separated, `..` resolved — so `/w/tynn/../fancy` is judged as `/w/fancy`. */
function normalizedPath(p: string): string {
    const out: string[] = [];
    for (const seg of p.replace(/\\/g, '/').split('/')) {
        if (seg === '' || seg === '.') continue;
        if (seg === '..') out.pop();
        else out.push(seg);
    }
    const drive = /^[A-Za-z]:$/.test(out[0] ?? '');
    return drive ? `${out.join('/')}` : `/${out.join('/')}`;
}

/**
 * Is `path` the folder `root` or inside it (not a sibling that merely starts with its name)? Case is ignored only on a
 * Windows drive path: on Linux `/w/TYNN` is a different folder, and treating it as `/w/tynn` would let a guest out.
 */
function within(path: string, root: string): boolean {
    const windows = /^[A-Za-z]:/.test(normalizedPath(root));
    const fold = (s: string) => (windows ? s.toLowerCase() : s);
    const p = fold(normalizedPath(path));
    const r = fold(normalizedPath(root)).replace(/\/$/, '');
    return p === r || p.startsWith(`${r}/`);
}

/** This host's sites, read at each question (Tynn #1261). */
export interface SharedSitesPort {
    sites(): readonly SiteFact[];
    routes(): readonly RouteFact[];
    onChange(listener: () => void): () => void;
}

interface Connection {
    readonly id: string;
    readonly socket: ServerConnection;
    auth: { label: string; isOwner: boolean; workspaceId: string | null; readonly: boolean } | null;
    /** The paired device this connection is (PIN or token) — what removing it in Settings closes. */
    deviceId: string | null;
    /** The "Pair this device?" prompt this connection is waiting on (q_8c07b142); withdrawn if it hangs up. */
    pendingPair: string | null;
    /** What somebody who waits to come in was last told (Tynn #1117), to tell them when it changes. */
    waits: { readonly expiresAt: number; readonly nobodyThere: boolean } | null;
    /** `mobile`: a phone (genie#1346) — the snapshot and its watched agents only, no terminals. */
    profile: 'mobile' | null;
    /** Only the local frame door proves this; a hello alone never does. */
    local: boolean;
    /** The agents this window's views show, and the rows it holds of each (Tynn #564). */
    agentPush: AgentPush<LocalAgentDetail, unknown> | null;
    /** The windows of a phone, or of a window of another machine, on the agents it watches (core/mobile-wire.ts). */
    readonly watching: Map<string, WindowState<WireRow>>;
    /** The mail it holds of each agent it watches (Tynn #1718, core/mail-once.ts). */
    readonly watchedMail: Map<string, ReturnType<typeof mailOf>>;
    /** Its answers that were larger than a frame, waiting to be read in parts (Tynn #1260). */
    parts: AnswerParts | null;
    /** Independent activity views belonging to this admitted local window. */
    readonly activityViews: Set<string>;
    filesViews: LocalFilesWatches | null;
    /** This local window's Tynn-tab watches (P4 family 12): by watch id, its kind, workspace and the host's view id. */
    readonly tynnWatches: Map<number, { kind: TynnWatchKind; workspaceId: string; viewId: string }>;
    blobs: LocalBlobs | null;
    uploads: LocalUploads | null;
    uploadOpening: Promise<LocalUploads> | null;
    pages: LocalPages | null;
    content: LocalFilesContent | null;
    /** This window asked to be told who drives (`baton.watch`, Tynn #529). */
    batonWatch: boolean;
    /**
     * A DECK-ONLY CONNECTION (`deck.watch`, Tynn #941 2f-2): main's own client, for its question window and tray. It hears the
     * host's Deck (`local-deck`) when it changes, and no estate snapshot or other local push. `deckSent`: the Deck it last heard.
     */
    deckOnly: boolean;
    /**
     * A STATION LINK (P9; the review of #2180, finding 6): another of the owner's workstations' HOST, here only to hand over
     * agent mail (its hello offers `cross-station`). Not a person: it is not listed among the connections, hears no host
     * event, and may make no call but `xstation.*` and `host.version`.
     */
    stationLink: boolean;
    deckSent: string | null;
    /**
     * A SUMMARY-ONLY CONNECTION (`summary.watch`, Tynn #953 2g-2): main's own client, for its tray and quit. It hears what
     * genie-host runs (`local-summary`) when it changes, and nothing else; no other connection hears it.
     */
    summaryOnly: boolean;
    /**
     * A REMOTE-ONLY CONNECTION (`remote.watch`, Tynn #997 2g-4a): main's own client, for its desktop notifications. It hears
     * who is at this machine (`local-remote`) when it changes, and nothing else; no other connection hears it.
     */
    remoteOnly: boolean;
    /**
     * A SETTINGS-ONLY CONNECTION (`settings.watch`, Tynn #998 2g-4b1): main's own client, for the settings it reads. It hears
     * genie-host's settings (`local-settings`) when they change, and nothing else; no other connection hears them.
     */
    settingsOnly: boolean;
    /**
     * A REGISTRY-ONLY CONNECTION (`registry.watch`, Tynn #1007 2g-4e): main's own client, for its window registry. It hears
     * that genie-host's registry was written (`local-registry`), and nothing else; no other connection hears it.
     */
    registryOnly: boolean;
    /**
     * A FRONT-DOOR-ONLY CONNECTION (`frontdoor.watch`, Tynn #1046 2g-4d-D1): main's own client, for its browser. It hears
     * genie-host's front door (`local-frontdoor`) when it changes, and nothing else; no other connection hears it.
     */
    frontdoorOnly: boolean;
    /**
     * A TAKE OVER WINDOW (Tynn #529 part A): the window it was opened from, its one terminal, whether its click started the
     * TUI, and, once its window lost the baton or left, why it may type no more.
     */
    companion: { parentId: string; terminalId: string; started: boolean; revoked: string | null } | null;
    /** What this connection and this host agreed in hello/welcome (Tynn #894); `null` until then, or outside the window. */
    negotiated: Negotiated | null;
    /**
     * Outside the support window (Tynn #894): why, in words naming both schemas. The connection is UPDATE-ONLY: it may read
     * `host.version` and ask `host.update`, and every other call is refused with this reason and `code: 'version'`.
     */
    outside: string | null;
}

/** The host-update port's stand-in until the launcher step wires it (Tynn #894). */
const stubHostUpdate = (hostName: string) => async (): Promise<HostUpdateAnswer> => ({ started: false, stub: true, reason: `${hostName} cannot update itself from here yet: host updates are wired to the launcher in a later step` });

/** What a phone may never call: it has no terminals (the owner, 2026-10-11; Genie 1 streamed them to the phone). */
const PHONE_REFUSES = (method: string): boolean => method.startsWith('terminals.');

/** The host's Deck in a snapshot (registry.ts `deckItems`; `null` until loaded = none yet). */
const deckItemsOf = (snapshot: unknown): readonly unknown[] => {
    const items = (snapshot as { deckItems?: unknown } | null)?.deckItems;
    return Array.isArray(items) ? items : [];
};

/** Extended only when a family moves. Unmoved local views retain their existing subscriptions. */
const LOCAL_EVENTS = new Set<string>(['workspace-settings-changed', ...Object.values(LOCAL_EVENT_CHANNELS)]);

/** Whether an event is for this host's LOCAL connections only (the window's own doors), never a remote one. */
export function isLocalEvent(channel: string): boolean {
    return LOCAL_EVENTS.has(channel);
}

/** A push a connection does not receive. */
const NOT_SENT = Symbol('not sent');

/** A feature snapshot for a non-owner: the remote section's secrets emptied, its shape kept (the window still renders). How many people wait to be let in is its owner's to know. */
function withoutRemoteSecrets(value: unknown): unknown {
    if (typeof value !== 'object' || value === null || !('remote' in value)) return value;
    const remote = (value as { remote: unknown }).remote;
    if (typeof remote !== 'object' || remote === null) return value;
    const own = (remote as { tynnWorkstation?: unknown }).tynnWorkstation;
    const { notLetIn: _owners, adding: _adding, addingSaid: _said, ...tynnWorkstation } = (typeof own === 'object' && own !== null ? own : {}) as Record<string, unknown>;
    return { ...value, remote: { ...remote, ...(typeof own === 'object' && own !== null ? { tynnWorkstation } : {}), pin: null, devices: [], connections: [], pairRequests: [] } };
}

/**
 * A feature snapshot for a remote connection: no "Pair this device?" requests. Allow is given on this machine's own
 * screen (q_8c07b142) — a device already paired does not get to let another one in. `kept`: the one exception, for the
 * owner of a machine nobody sits at (`#answersHere`), who sees whoever came through Tynn and waits.
 */
function withPairRequests(value: unknown, kept: boolean): unknown {
    if (typeof value !== 'object' || value === null || !('remote' in value)) return value;
    const remote = (value as { remote: unknown }).remote;
    if (typeof remote !== 'object' || remote === null) return value;
    const requests = (remote as { pairRequests?: unknown }).pairRequests;
    return { ...value, remote: { ...remote, pairRequests: kept && Array.isArray(requests) ? (requests as PairRequest[]).filter(asksToComeIn) : [] } };
}

/**
 * The same for one that may only look (Tynn #1522): the tools, and neither how a missing one would be installed nor what a switch would
 * change in the person's own files. Both are for whoever may press them.
 */
function withoutToolOffers(value: unknown): unknown {
    const toolchain = (value as { toolchain?: unknown } | null)?.toolchain;
    if (typeof toolchain !== 'object' || toolchain === null) return value;
    const { installs: _installs, machinePath: _machinePath, ...rest } = toolchain as Record<string, unknown>;
    return { ...(value as object), toolchain: rest };
}

/** What these ask for is in the reply alone (features-host.ts), never in the features a revision has the window read. */
const ANSWERED_ALONE: readonly unknown[] = ['inbox.thread', 'inbox.search', 'inbox.question', 'inbox.attachment', 'mail.list', 'mail.read', 'mail.pictures', 'mail.whose', 'mail.source', 'mail.file', 'mail.delete', 'mail.readAll'];

const isSetMode = (args: unknown[]): boolean => typeof args[0] === 'object' && args[0] !== null && (args[0] as { kind?: unknown }).kind === 'remote.setMode';
const isSetAgentMail = (args: unknown[]): boolean => typeof args[0] === 'object' && args[0] !== null && (args[0] as { kind?: unknown }).kind === 'remote.setAgentMail';
const isAskLock = (args: unknown[]): boolean => typeof args[0] === 'object' && args[0] !== null && (args[0] as { kind?: unknown }).kind === 'remote.askLock';
const isAnswerPair = (args: unknown[]): boolean => typeof args[0] === 'object' && args[0] !== null && (args[0] as { kind?: unknown }).kind === 'remote.answerPair';

/** What a link of another workstation's host is told of any other call. */
const STATION_LINK_ONLY = "a link from another workstation's host carries agent mail only; nothing else is taken from it";

export class RemoteHost {
    readonly #featurePushes = new Map<string, LatestPush<unknown>>();
    readonly #api: HostApi;
    readonly #openBlob: BlobOpener | undefined;
    readonly #openPage: PageOpener | undefined;
    readonly #createLocalUploads: (() => LocalUploads | Promise<LocalUploads>) | undefined;
    readonly #localSnapshot: ((connectionId: string) => Readonly<Record<string, unknown>> | null) | undefined;
    readonly #hostErrors: ((here: boolean) => readonly unknown[]) | undefined;
    readonly #hostName: string;
    /** This Genie's build, said in `welcome` with the wire's protocol (P10.1e). */
    readonly #build: string;
    /**
     * This host's track, build, schema, window floor and capabilities, said in `welcome` and negotiated with each hello
     * (Tynn #894). Read at each hello: the catalog's elements are capabilities, and a plugin turned on adds one.
     */
    readonly #offer: () => ProtocolOffer;
    /** Asks for this host's update (Tynn #894): a stub until the launcher step wires it. */
    readonly #requestUpdate: (who: { label: string; connectionId: string }) => Promise<HostUpdateAnswer>;
    /** CONFERENCE MODE: several owners asking at once start one update, and every one of them hears its answer. */
    #updating: Promise<HostUpdateAnswer> | null = null;
    readonly #baton: Baton;
    readonly #pins: PairingPins;
    readonly #devices: DeviceStore;
    readonly #confirm: PairConfirm;
    readonly #changeListeners = new Set<() => void>();
    /** Re-pair: the device the PIN on screen was issued to replace, if any. */
    #pinReplaces: string | null = null;
    readonly #connections = new Map<string, Connection>();
    readonly #marketplaces = new WeakMap<Connection, MarketplaceSession>();
    #localTerminals: LocalTerminalServer | null = null;
    readonly #transport: ServerTransport;
    readonly #now: () => number;
    /** Bytes a connection sent ahead of the call that uses them (genie#1346). */
    readonly #staging: UploadStaging;
    #pin: { code: string; expiresAt: number; replaces?: string | undefined } | null = null;
    /** Locked at Tynn (Tynn #1351): no paired device is let in, and nobody pairs. Not `#locked`, which refuses changes and lets people look. */
    #machineLock: MachineLockView | null = null;
    #lockAsk: (() => Promise<boolean>) | null = null;
    /** Why the last PIN went without pairing, for Settings (Tynn #751). */
    #pinEnded: PinEnded | null = null;
    /** Ends the PIN on screen at its expiry (Tynn #751): a lapse is told, never found out from the device. */
    #cancelPinClock: (() => void) | null = null;
    #next = 0;
    #tynnWatchSeq = 0;
    #locked = false;
    /** A cloud machine (Tynn #1323): only ever reached from somewhere else, so a lock would leave nobody a way to change it. */
    #neverLocks = false;
    /** The own devices let in by Allow, by the key each proved (Tynn #1117): `until` is null while it is connected. In memory only. */
    readonly #letIn = new Map<string, { readonly readonly: boolean; until: number | null }>();
    /** A cloud workstation (Tynn #1567): reached through Tynn whatever the `remote_access` setting says. Known before anybody can ask. */
    #alwaysOn = false;
    /**
     * WHO MAY ONLY WATCH (Tynn #732), by person (label), as the person at THIS machine set it. Kept for this run, not per
     * connection: leaving and coming back does not undo it.
     */
    readonly #viewOnly = new Set<string>();
    #sharedSites: SharedSitesPort | null = null;
    #offSharedSites: (() => void) | null = null;
    readonly #siteAccessListeners = new Set<() => void>();
    /**
     * The host API's events, listened to ONLY while an authenticated connection exists (genie#1200). Listening builds an
     * agent's whole detail on every update of every agent (host-api.ts), and with no one connected #broadcast sent it to
     * no one — main at 78–98 % of a core for seconds on the owner's machine with many agents.
     */
    #stopListening: (() => void) | null = null;
    /** The host API's listeners for agents that became wanted (Tynn #862, `AgentEventOptions.onAgentsWanted`). */
    readonly #agentsWanted = new Set<(agentIds: readonly string[]) => void>();
    /** Take over tickets not yet presented (Tynn #529 part A): by ticket, the window that asked and its terminal. */
    readonly #tickets = new Map<string, { parentId: string; terminalId: string; started: boolean; expiresAt: number; cancel: () => void }>();
    readonly #schedule: (ms: number, fn: () => void) => () => void;
    readonly #log: (line: string) => void;
    #stopLocalAgents: (() => void) | null = null;
    #snapshotRevision = 0;
    #featuresRevision = 0;
    #crossStation: CrossStationPort | null = null;
    readonly #contactMail: ContactMailPort | null;
    readonly #guestMail: GuestMailPort | null;
    /** The people whose agents' mail the person here turned off (Tynn #1268), by who their grant proves. Absent = everybody's is. */
    readonly #mailOff: GuestMailOff | null;
    /** Connections that made a call other than agent mail between workstations: a person's window (P9 `personFrom`). */
    readonly #persons = new WeakSet<Connection>();

    /**
     * `confirm`: the desktop's "Pair this device?" (core/pair-confirm.ts). Required — a correct PIN pairs nothing until the
     * person presses Allow on this machine (q_8c07b142; Genie 1's confirmPair).
     */
    constructor(deps: { api: HostApi; hostName: string; baton: Baton; pins: PairingPins; devices: DeviceStore; confirm: PairConfirm; transport: ServerTransport; now?: () => number; build?: string; openBlob?: BlobOpener; openPage?: PageOpener; createLocalUploads?: () => LocalUploads | Promise<LocalUploads>; localSnapshot?: (connectionId: string) => Readonly<Record<string, unknown>> | null; hostErrors?: (here: boolean) => readonly unknown[]; schedule?: (ms: number, fn: () => void) => () => void; protocol?: ProtocolOffer | (() => ProtocolOffer); requestUpdate?: (who: { label: string; connectionId: string }) => Promise<HostUpdateAnswer>; crossStation?: CrossStationPort; contactMail?: ContactMailPort; guestMail?: GuestMailPort; guestMailOff?: GuestMailOff; log?: (line: string) => void }) {
        this.#log = deps.log ?? (() => {});
        this.#api = deps.api;
        // Given at construction (the review of #2180, finding 1): no call can arrive before it is here.
        this.#crossStation = deps.crossStation ?? null;
        this.#contactMail = deps.contactMail ?? null;
        this.#guestMail = deps.guestMail ?? null;
        this.#mailOff = deps.guestMailOff ?? null;
        const protocol = deps.protocol;
        const build = deps.build ?? 'dev';
        this.#offer = typeof protocol === 'function' ? protocol : protocol ? () => protocol : () => remoteOffer('host', build);
        this.#requestUpdate = deps.requestUpdate ?? stubHostUpdate(deps.hostName);
        this.#openBlob = deps.openBlob;
        this.#hostName = deps.hostName;
        this.#build = deps.build ?? 'dev';
        this.#baton = deps.baton;
        this.#pins = deps.pins;
        this.#devices = deps.devices;
        this.#confirm = deps.confirm;
        this.#transport = deps.transport;
        this.#now = deps.now ?? Date.now;
        this.#openPage = deps.openPage;
        this.#createLocalUploads = deps.createLocalUploads;
        this.#localSnapshot = deps.localSnapshot;
        this.#hostErrors = deps.hostErrors;
        this.#staging = new UploadStaging({ now: this.#now });
        this.#schedule = deps.schedule ?? ((ms, fn) => { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t); });
        deps.transport.onConnection((socket) => this.#accept(socket));
    }

    /** Someone is connected and known: hear the host API (once, however many connect). */
    #listen(): void {
        if (![...this.#connections.values()].some((connection) => connection.auth !== null && !connection.stationLink)) return;
        this.#stopListening ??= this.#api.onEvent((channel, payload) => this.#broadcast(channel, payload), {
            wantsAgent: (agentId) => this.#wantsAgent(agentId),
            // Tynn #862: told when a phone's watch is recorded, the host API pushes that agent as it is now.
            onAgentsWanted: (listener) => {
                this.#agentsWanted.add(listener);
                return () => { this.#agentsWanted.delete(listener); };
            },
        });
    }

    /** The most one frame to this connection may hold: the transport's own cap when it has a smaller one (the relay's). */
    #frameBytes(c: Connection): number {
        return Math.min(REMOTE_FRAME_MAX_BYTES, c.socket.maxFrameBytes ?? REMOTE_FRAME_MAX_BYTES);
    }

    /** Hears only the agents it watches, as patches that fit (Tynn #1260): a phone, and a window that says it can. Never this machine's own. */
    #windowed(c: Connection): boolean {
        return !c.local && (c.profile === 'mobile' || supports(c.negotiated, CAP_AGENT_WINDOW));
    }

    /** Someone wants this agent's detail: one that hears every agent (an older Genie's window), or one watching it. */
    #wantsAgent(agentId: string): boolean {
        for (const c of this.#connections.values()) {
            if (c.auth === null || c.local || c.stationLink) continue;
            if (!this.#windowed(c) || c.watching.has(agentId)) return true;
        }
        return false;
    }

    /**
     * AN EVENT FOR ONE CONNECTION ALONE (Tynn #941, 2f-2): what its device link channels to another machine say. Only an
     * admitted local connection hears one; `false` = it is not here (any more).
     */
    eventTo(connectionId: string, channel: string, payload: unknown): boolean {
        const c = this.#connections.get(connectionId);
        if (!c || c.auth === null || !c.local) return false;
        this.#send(c, { kind: 'event', channel, payload });
        return true;
    }

    /**
     * A PROMPT FOR ONE CONNECTION ALONE (Tynn #973): the elevation password prompt, to the client the person clicked from,
     * this machine's window or another machine's. Only an admitted connection that is not a workstation link hears it, and
     * only on the one channel the prompt uses; `false` = it is not here (any more).
     */
    promptTo(connectionId: string, channel: typeof ELEVATION_EVENT, payload: unknown): boolean {
        const c = this.#connections.get(connectionId);
        if (!c || c.auth === null || c.stationLink || c.outside !== null) return false;
        this.#send(c, { kind: 'event', channel, payload });
        return true;
    }

    /** Whether that connection can show Genie's password prompt: it said so in its hello, and it is not a phone (Tynn #973); for a check of who the person is, that it can say so (Tynn #1193). */
    canPrompt(connectionId: string, purpose?: 'identity'): boolean {
        const c = this.#connections.get(connectionId);
        return !!c && c.auth !== null && !c.stationLink && c.profile !== 'mobile' && c.outside === null && supports(c.negotiated, purpose === 'identity' ? CAP_IDENTITY_PROMPT : CAP_ELEVATION_PROMPT);
    }

    /**
     * THIS MACHINE'S OWN WINDOW THAT CAN SHOW THE PROMPT (Tynn #973), the newest: what the hosting's elevation asks (the
     * hosts file, the trust store), which a window on this machine always asked. `null` = none is open.
     */
    localPromptConnection(): string | null {
        let found: string | null = null;
        for (const c of this.#connections.values()) if (c.local && this.canPrompt(c.id)) found = c.id;
        return found;
    }

    /** A connection left: with no authenticated connection remaining, stop hearing the host API. */
    #drop(connection: Connection): void {
        this.#featurePushes.delete(connection.id);
        connection.agentPush?.stop();
        connection.agentPush = null;
        const marketplace = this.#marketplaces.get(connection);
        if (marketplace) { this.#marketplaces.delete(connection); void marketplace.close().catch(() => console.warn('[genie] Marketplace review cleanup failed')); }
        this.#localTerminals?.dropOwner(connection.id);
        connection.filesViews?.dispose();
        connection.content?.dispose();
        connection.blobs?.dispose();
        connection.pages?.dispose();
        // Disposal marks the connection closed synchronously, then drains any pending disk operation.
        if (connection.uploads) void connection.uploads.dispose().catch(() => console.warn('[genie] a local upload area could not be released'));
        connection.activityViews.clear();
        // Its Tynn-tab watches go with it (P4 family 12).
        for (const w of connection.tynnWatches.values()) this.#api.tynnWatch?.unwatch(w.kind, w.viewId);
        connection.tynnWatches.clear();
        if (connection.pendingPair !== null) {
            this.#confirm.cancel(connection.pendingPair);
            connection.pendingPair = null;
        }
        const was = this.#connections.delete(connection.id);
        this.#guestMail?.left(connection.id);
        if (was && connection.auth !== null) {
            try { this.#api.releaseCaller?.(this.#callContext(connection)); }
            catch { console.warn('[genie] feature caller cleanup failed'); }
        }
        if (was && connection.auth !== null && !connection.local && !connection.stationLink) this.#changed();
        if ([...this.#connections.values()].some((c) => c.auth !== null && !c.stationLink)) return;
        this.#stopListening?.();
        this.#stopListening = null;
        this.#stopLocalAgents?.();
        this.#stopLocalAgents = null;
    }

    /**
     * The six digits shown on THIS screen for a device to type. `replaces`: a Re-pair — the device that pairs with this PIN
     * (and is allowed) takes the place of that one.
     */
    issuePin(options: { replaces?: string } = {}): { code: string; expiresAt: number; replaces?: string | undefined } {
        if (this.#machineLock) throw new Error(noPairingWords(this.#hostName, this.#machineLock.tynn));
        const unread = this.#devices.unread();
        if (unread) throw new Error(`${devicesUnreadWords(this.#hostName, unread.why)} Until that is put right, no device can be paired.`);
        // Said with the PIN, so a window never shows it beside another device (Tynn #1547).
        const pin = { ...this.#pins.issue(), ...(options.replaces !== undefined ? { replaces: options.replaces } : {}) };
        this.#pin = pin;
        this.#pinReplaces = options.replaces ?? null;
        this.#pinEnded = null;
        this.#cancelPinClock?.();
        this.#cancelPinClock = this.#schedule(Math.max(0, pin.expiresAt - this.#now()) + 1, () => {
            this.#cancelPinClock = null;
            if (this.#pin === pin) this.#endPin('expired');
        });
        this.#changed();
        return pin;
    }

    /**
     * The PIN on screen goes (Tynn #751): `used` by a device that paired (nothing went wrong, so nothing is said), or
     * `expired` / `cancelled` (said, with New PIN, carrying a Re-pair's device). `tell` = redraw Settings now.
     */
    #endPin(reason: 'used' | PinEnded['reason'], tell = true): void {
        if (!this.#pin) return;
        this.#cancelPinClock?.();
        this.#cancelPinClock = null;
        this.#pin = null;
        const replaces = this.#pinReplaces;
        if (reason !== 'used') {
            this.#pinReplaces = null;
            this.#pinEnded = { reason, at: this.#now(), ...(replaces ? { replaces } : {}) };
        }
        if (tell) this.#changed();
    }

    /** Connections, devices or a pairing changed: Settings and the prompt redraw. */
    onChange(listener: () => void): () => void {
        this.#changeListeners.add(listener);
        return () => { this.#changeListeners.delete(listener); };
    }

    #changed(): void {
        this.#tellWhoWaits();
        for (const l of this.#changeListeners) l();
    }

    get hostName(): string {
        return this.#hostName;
    }

    /** Why the last PIN went without pairing (Tynn #751); null while one is good, after a pairing, or before any. */
    pinEnded(): PinEnded | null {
        this.activePin();
        return this.#pinEnded;
    }

    /** The PIN on this screen, while it is still good. */
    activePin(): { code: string; expiresAt: number; replaces?: string | undefined } | null {
        // Read after its time, before its clock ran (a busy event loop): the same ending, said on this read.
        if (this.#pin && this.#now() > this.#pin.expiresAt) this.#endPin('expired', false);
        return this.#pin;
    }

    /** Where a device connects; `null` until a transport actually listens. */
    url(): string | null {
        return this.#transport.address?.() ?? null;
    }

    /** Why devices cannot connect, in the transport's own words; `null` while the socket listens. */
    unavailable(): string | null {
        if (this.url() !== null) return null;
        return this.#transport.unavailable?.() ?? `nothing is listening on ${this.#hostName}`;
    }

    locked(): boolean {
        return this.#locked;
    }

    machineLock(): MachineLockView | null { return this.#machineLock; }
    /** Who asks Tynn now whether this machine is still locked (Tynn #1355); `false` = Tynn did not answer. */
    setLockAsk(ask: () => Promise<boolean>): void { this.#lockAsk = ask; }
    /** There is a lock to ask about, and somebody who asks. */
    asksLock(): boolean { return this.#machineLock !== null && this.#lockAsk !== null; }
    async askLock(): Promise<void> {
        if (!this.#lockAsk || !(await this.#lockAsk())) throw new Error('Tynn did not answer');
    }

    /**
     * THIS MACHINE IS LOCKED, OR NOT ANY MORE (Tynn #1351). Everybody who came in with a PIN is cut off: their windows, Take Over
     * windows and the sites open through them; the PIN on screen and a "Pair this device?" go. Their pairings stay, so they come
     * back by themselves after the unlock. This computer's own windows go on, and connections through Tynn are Tynn's to end.
     */
    setMachineLock(lock: MachineLockView | null): void {
        const before = this.#machineLock;
        this.#machineLock = lock;
        if (lock !== null) this.forgetLetIn();
        if (lock !== null && before === null) {
            this.#pins.cancel();
            this.#endPin('used', false);
            this.#pinReplaces = null;
            for (const c of [...this.#connections.values()]) {
                if (c.deviceId === null && (c.pendingPair === null || c.socket.preAuth)) continue;
                if (this.#baton.connectionLost(c.id)) this.#batonChanged(c.id, null);
                this.#keepOut(c, lock);
            }
        }
        this.#changed();
    }

    /** Told why, and where it is unlocked; an older Genie there reads the same words. */
    #keepOut(connection: Connection, lock: MachineLockView): void {
        this.#refuse(connection, lockedWords(this.#hostName, lock.tynn), true, { code: 'locked', unlockAt: lock.url });
    }

    devices(): Device[] {
        return this.#devices.list();
    }

    /** Why the list of paired devices is not known now, and a damaged one the person is still to be told of (Tynn #1733). */
    devicesUnread(): DevicesUnread | null { return this.#devices.unread(); }
    devicesLost(): DevicesLost | null { return this.#devices.lost(); }

    /** "Try again": said in words when the list still cannot be read. */
    async readDevicesAgain(): Promise<void> {
        const unread = await this.#devicesRead(() => this.#devices.readAgain());
        if (unread) throw new Error(`Genie tried again. ${devicesUnreadWords(this.#hostName, unread.why)}`);
    }

    async #devicesRead(read: () => Promise<void>): Promise<DevicesUnread | null> {
        const before = this.#devices.unread();
        await read();
        const unread = this.#devices.unread();
        if (unread !== before) this.#changed();
        return unread;
    }

    async dismissDevicesLost(): Promise<boolean> {
        const gone = await this.#devices.dismissLost();
        if (gone) this.#changed();
        return gone;
    }

    /** Remove a paired device — and end its live connections NOW, not at its next reconnect (genie#1346). */
    revokeDevice(id: string): boolean {
        if (!this.#devices.revoke(id)) return false;
        for (const c of [...this.#connections.values()]) {
            if (c.deviceId !== id) continue;
            if (this.#baton.connectionLost(c.id)) this.#batonChanged(c.id, null);
            this.#refuse(c, `this device is not paired with ${this.#hostName} any more`, true);
        }
        this.#changed();
        return true;
    }

    /**
     * MAIL BETWEEN THE OWNER'S OWN WORKSTATIONS (P9, main/cross-station-host.ts): where `xstation.*` calls go once admitted.
     * Absent = this host carries no such mail, and says so.
     */
    setCrossStation(port: CrossStationPort | null): void {
        this.#crossStation = port;
    }

    /** Whether a PERSON is connected here from that workstation of the owner's: a window, not only its host's mail link. */
    personFrom(station: string): boolean {
        for (const c of this.#connections.values()) {
            if (c.auth?.isOwner === true && c.socket.preAuth?.station === station && this.#persons.has(c)) return true;
        }
        return false;
    }

    /** This host's sites, as its own registry and front door hold them (Tynn #1261); null = it serves none. */
    setSharedSites(port: SharedSitesPort | null): void {
        this.#offSharedSites?.();
        this.#sharedSites = port;
        this.#offSharedSites = port?.onChange(() => {
            for (const l of [...this.#siteAccessListeners]) l();
            for (const c of this.#connections.values()) {
                if (c.auth !== null && !c.local && !c.auth.isOwner && !c.stationLink && c.outside === null) this.#send(c, { kind: 'event', channel: SHARED_SITES_EVENT, payload: {} });
            }
        }) ?? null;
    }

    /**
     * WHY THIS CONNECTION MAY NOT OPEN A STREAM TO `host`, or null (Tynn #1261, SECURITY). The one place it is decided, from
     * what this host knows of the connection now, never from what the other end says. Deny by default: only somebody let in
     * here, with control, whom the person here did not set to view only. The owner, and a link with control of the whole
     * workstation, then browse everything the front door answers; a link to one workspace, only a site this host's own registry places in what its link shares.
     */
    siteRefusal(socket: ServerConnection, host: string): string | null {
        const connection = [...this.#connections.values()].find((c) => c.socket === socket);
        // The relay admits a guest before the person here pressed Allow (Tynn #731): until then nothing opens.
        if (!connection || connection.auth === null) return `${this.#hostName} has not let this connection in`;
        const none = this.#noSites(connection);
        if (none !== null) return none;
        if (this.#fullControl(connection)) return null;
        const port = this.#sharedSites!;
        return guestSiteRefusal({ host, workspaceId: connection.auth.workspaceId, hostName: this.#hostName, sites: port.sites(), routes: port.routes() });
    }

    /** Why an admitted connection opens no site at all, whichever it asks for; null = it may open some. */
    #noSites(connection: Connection): string | null {
        const auth = connection.auth!;
        if (connection.outside !== null) return connection.outside;
        if (connection.stationLink) return `a link from another workstation's host carries agent mail only`;
        if (auth.readonly) return `${auth.label} has read-only access to ${this.#hostName}`;
        const view = this.#viewOnlyRefusal(connection);
        if (view !== null) return view;
        // Blocked changes stop everybody else at once, whatever their link gives; only the owner passes.
        if (this.#locked && !auth.isOwner) return `changes are blocked on ${this.#hostName}, so it opens no site`;
        if (this.#fullControl(connection)) return null;
        return this.#sharedSites === null ? `${this.#hostName} serves no sites` : null;
    }

    /** Who may open which site may have changed (a person's mode, the lock, a site): every open stream is judged again. */
    onSiteAccess(listener: () => void): () => void {
        const off = this.onChange(listener);
        this.#siteAccessListeners.add(listener);
        return () => { off(); this.#siteAccessListeners.delete(listener); };
    }

    connections(): Array<{ id: string; label: string; isOwner: boolean; workspaceId: string | null; driving: boolean; mode: DriveMode; agentMail?: boolean }> {
        const driver = this.#baton.holder()?.connectionId ?? null;
        return [...this.#connections.values()]
            .filter((c) => c.auth !== null && !c.local && !c.stationLink)
            .map((c) => ({ id: c.id, label: c.auth!.label, isOwner: c.auth!.isOwner, workspaceId: c.auth!.workspaceId, driving: c.id === driver, mode: this.#viewOnly.has(c.auth!.label) ? 'view' as const : 'control' as const, ...this.#agentMail(c) }));
    }

    /**
     * Watch only, or full control, for one person (Tynn #732), set by the person at THIS machine (the banner's switch; a
     * remote connection is refused upstream). To view only: their baton comes back at once, which also stops their Take
     * Over windows (#batonChanged), and every change they send is refused from then on. Their windows are told either way.
     */
    setMode(label: string, mode: DriveMode): void {
        if (mode === 'view') this.#viewOnly.add(label);
        else this.#viewOnly.delete(label);
        if (mode === 'view') {
            for (const c of this.#connections.values()) if (c.auth !== null && !c.local && c.auth.label === label) this.#baton.release(c.id);
        }
        this.#batonChanged(null, null);
        this.#mayPressChanged(label);
    }

    /** Whether a guest's agents may message those here (Tynn #1268); nothing for a connection that never carries such mail. */
    #agentMail(connection: Connection): { agentMail?: boolean } {
        const guest = connection.socket.preAuth?.guest;
        return this.#guestMail === null || guest === undefined || connection.auth!.isOwner || connection.auth!.readonly ? {} : { agentMail: !this.#mailIsOff(guest) };
    }

    #mailIsOff(guest: string): boolean {
        return this.#mailOff === null || this.#mailOff.has(guest);
    }

    /**
     * Take or refuse agent mail from the person behind that connection, on every one of theirs; set at THIS machine, as
     * `setMode` is. In force at once, and kept over a restart (guest-mail-off.ts): rejects, in words, when it could not be.
     */
    async setAgentMail(connectionId: string, on: boolean): Promise<void> {
        const guest = this.#connections.get(connectionId)?.socket.preAuth?.guest;
        if (guest === undefined || this.#mailOff === null) return;
        const kept = this.#mailOff.set(guest, !on);
        this.#changed();
        await kept;
    }

    /** Why this connection carries no agent mail now, or null. */
    #guestMailRefusal(connection: Connection): string | null {
        const auth = connection.auth;
        if (auth === null || this.#connections.get(connection.id) !== connection) return `${this.#hostName} has not let this connection in`;
        if (connection.outside !== null) return connection.outside;
        const guest = connection.socket.preAuth?.guest ?? null;
        return guestMailRefusal({
            isOwner: auth.isOwner, local: connection.local, readonly: auth.readonly, viewOnly: this.#viewOnlyRefusal(connection) !== null, locked: this.#locked,
            workspaceId: auth.workspaceId, guest, mailOff: guest !== null && this.#mailIsOff(guest),
        }, this.#hostName);
    }

    #guestMailLink(connection: Connection): GuestMailLink {
        const refusal = () => this.#guestMailRefusal(connection);
        return {
            id: connection.id, guest: connection.socket.preAuth?.guest ?? '', person: connection.auth!.label, workspaceId: connection.auth!.workspaceId, refusal,
            check: async () => {
                const now = refusal();
                if (now !== null) return now;
                const recheck = connection.socket.recheck;
                if (!recheck) return `${this.#hostName} cannot ask whether this connection may still send agent mail`;
                // Asked, then looked at again: the person here may have changed their mind meanwhile.
                return (await recheck()) ?? refusal();
            },
            push: (payload) => { this.#send(connection, { kind: 'event', channel: GUEST_MAIL_EVENT, payload }); },
        };
    }

    /** Why this connection may change nothing, when the person here set it to view only (Tynn #732); null otherwise. */
    #viewOnlyRefusal(connection: Connection): string | null {
        const auth = connection.auth;
        if (connection.local || auth === null || auth.readonly || !this.#viewOnly.has(auth.label)) return null;
        return `${this.#hostName} set ${auth.label} to view only`;
    }

    /**
     * WHO ANSWERS FOR A MACHINE NOBODY SITS AT (Tynn #1117, #384), a cloud workstation: its owner with full control, from one
     * of their registered computers. On any other machine nobody but its own window does.
     */
    #answersHere(connection: Connection): boolean {
        const pre = connection.socket.preAuth;
        return this.#alwaysOn && !connection.local && connection.auth !== null && connection.auth.isOwner && pre !== undefined && !waitsForAllow(pre) && pre.mail !== true
            && this.#fullControl(connection) && !connection.stationLink && !connection.deckOnly && connection.companion === null && connection.profile !== 'mobile' && connection.outside === null;
    }

    /** A cloud workstation with nobody connected who could answer who waits. */
    #nobodyThere(): boolean {
        return this.#alwaysOn && ![...this.#connections.values()].some((c) => this.#answersHere(c));
    }

    /** Who waits to come in hears when somebody who could let them in comes, or the last one goes. */
    #tellWhoWaits(): void {
        const waiting = [...this.#connections.values()].filter((c) => c.pendingPair !== null && c.waits !== null);
        if (waiting.length === 0) return;
        const nobodyThere = this.#nobodyThere();
        for (const c of waiting) if (c.waits!.nobodyThere !== nobodyThere) this.#sayWaits(c, c.waits!.expiresAt, nobodyThere);
    }

    #sayWaits(connection: Connection, expiresAt: number, nobodyThere: boolean): void {
        connection.waits = { expiresAt, nobodyThere };
        this.#send(connection, { kind: 'pairing', host: this.#hostName, expiresAt, guest: true, ...(nobodyThere ? { nobodyThere: true as const } : {}) });
    }

    /**
     * THE SAME CONNECTION, BACK AFTER A MOMENT (Tynn #1117): an own device that Allow let in, proving the same key again while it
     * is still here or soon after it was lost. A guest has no such key here (relay-host.ts), and is not one whatever they say.
     */
    #cameBack(pre: PreAuth): boolean {
        const was = pre.isOwner && pre.key !== undefined ? this.#letIn.get(pre.key) : undefined;
        if (!was || was.readonly !== pre.readonly || (was.until !== null && this.#now() > was.until)) return false;
        was.until = null;
        return true;
    }

    /** Nobody who was let in comes back without another Allow: this computer was locked, or is signed out of Tynn. */
    forgetLetIn(): void {
        this.#letIn.clear();
    }

    /** One that was let in went. Lost, it may come back for a moment; ended, it may not. */
    #letInLeft(connection: Connection, ended: boolean): void {
        const key = connection.socket.preAuth?.key, was = key === undefined ? undefined : this.#letIn.get(key);
        if (key === undefined || !was || (connection.auth === null && !ended)) return;
        for (const [k, w] of this.#letIn) if (w.until !== null && this.#now() > w.until) this.#letIn.delete(k);
        if (ended) this.#letIn.delete(key);
        else if (![...this.#connections.values()].some((c) => c !== connection && c.auth !== null && c.socket.preAuth?.key === key)) was.until = this.#now() + COMES_BACK_MS;
    }

    /** Full control of this host (core/full-control.ts), as it stands NOW: a person put on View loses it at once. */
    #fullControl(connection: Connection): boolean {
        return hasFullControl(this.#control(connection));
    }

    /** What this connection was let in with, as it stands now; one that is not let in yet holds nothing. */
    #control(connection: Connection): ControlHolder {
        const auth = connection.auth;
        return auth === null ? { isOwner: false, workspaceId: '', readonly: true } : { ...auth, viewOnly: !connection.local && this.#viewOnly.has(auth.label) };
    }

    /** Whether `accounts.list` would be answered to this window now: to the owner's own on View too, as reading is. A Take Over window has its terminal alone. */
    #hearsOfAccounts(connection: Connection): boolean {
        return (connection.auth?.isOwner === true || this.#fullControl(connection)) && connection.companion === null && connection.outside === null;
    }

    /** The owner's kill-switch: every write refused for everyone until unlocked; reads still answer. */
    lock(except: string | null = null): void {
        if (this.#neverLocks) throw new Error(neverLocked(this.#hostName));
        this.#locked = true;
        this.#baton.lock();
        this.#batonChanged(except, null);
        this.#mayPressChanged(null);
    }

    unlock(except: string | null = null): void {
        this.#locked = false;
        this.#baton.unlock();
        this.#batonChanged(except, null);
        this.#mayPressChanged(null);
    }

    neverLocks(): boolean { return this.#neverLocks; }
    alwaysOn(): boolean { return this.#alwaysOn; }
    setAlwaysOn(): void { this.#alwaysOn = true; this.#changed(); }

    /** A lock set before this was known is lifted; true = there was one. */
    setNeverLocks(on: boolean): boolean {
        if (on === this.#neverLocks) return false;
        this.#neverLocks = on;
        const lifted = on && this.#locked;
        if (lifted) this.unlock(); else this.#changed();
        return lifted;
    }

    /** A window lost the baton or left: its unused tickets go (and the TUIs they started), its Take Over windows are told why. */
    #companionsOf(parentId: string, reason: string): void {
        for (const [ticket, t] of this.#tickets) {
            if (t.parentId !== parentId) continue;
            this.#tickets.delete(ticket);
            t.cancel();
            if (t.started) this.#api.takeOverEnded?.(t.terminalId);
        }
        for (const c of this.#connections.values()) {
            if (c.companion?.parentId !== parentId || c.companion.revoked !== null) continue;
            c.companion.revoked = reason;
            const payload: CompanionEvent = { revoked: reason };
            this.#send(c, { kind: 'event', channel: COMPANION_EVENT, payload });
        }
    }

    /** Take over answered: a ticket for the window that asked, good once, for that terminal, for 30 s. */
    #issueTicket(parentId: string, terminalId: string, started: boolean): string {
        const ticket = randomBytes(24).toString('base64url');
        const cancel = this.#schedule(TICKET_TTL_MS, () => {
            if (!this.#tickets.delete(ticket)) return;
            if (started) this.#api.takeOverEnded?.(terminalId);
        });
        this.#tickets.set(ticket, { parentId, terminalId, started, expiresAt: this.#now() + TICKET_TTL_MS, cancel });
        return ticket;
    }

    /**
     * The OWN Take Over window of somebody who was asked about: its live ticket was handed to a connection of the same person
     * that has full control and was let in at this machine, so the person here is not asked a second time. Any other ticket says nothing.
     */
    #ownWindow(ticket: string | undefined, pre: PreAuth): boolean {
        const t = ticket === undefined ? undefined : this.#tickets.get(ticket);
        if (!t || this.#now() > t.expiresAt) return false;
        const parent = this.#connections.get(t.parentId);
        return parent?.auth != null && parent.deviceId === null && parent.auth.isOwner === pre.isOwner && parent.socket.preAuth?.station === pre.station && this.#fullControl(parent)
            && parent.auth.label === pre.label && pre.workspaceId === null && !pre.readonly;
    }

    /** A Take Over window's hello: the ticket must be live, its window's, and from the same device or Tynn identity. */
    #redeem(connection: Connection, ticket: string): string | null {
        const t = this.#tickets.get(ticket);
        if (!t || this.#now() > t.expiresAt) return TICKET_SPENT;
        const parent = this.#connections.get(t.parentId);
        const auth = connection.auth!;
        const same = parent?.auth != null && auth.isOwner === parent.auth.isOwner && this.#fullControl(parent) && this.#fullControl(connection) && auth.workspaceId === null
            && (parent.deviceId !== null ? connection.deviceId === parent.deviceId : connection.deviceId === null && parent.auth.label === auth.label);
        if (!same) return TICKET_FOREIGN;
        this.#tickets.delete(ticket);
        t.cancel();
        connection.companion = { parentId: t.parentId, terminalId: t.terminalId, started: t.started, revoked: null };
        return null;
    }

    /**
     * Who drives changed by something `except` did not do itself: every OTHER remote window that asked is told at once,
     * and by whom (`by`; `null` when it was released or lost). The window that did it learns from its own answer.
     */
    #batonChanged(except: string | null, by: string | null): void {
        // Who drives is part of the connections (beta.61): genie-host pushes its status on a change, and a status kept from
        // hello said nobody drove while the client did.
        this.#changed();
        const holder = this.#baton.holder();
        // Every ticket, and every Take Over window, of a window that no longer drives stops here (Tynn #529 part A).
        const parents = new Set([...this.#tickets.values()].map((t) => t.parentId));
        for (const c of this.#connections.values()) if (c.companion) parents.add(c.companion.parentId);
        for (const parentId of parents) {
            if (holder?.connectionId === parentId) continue;
            this.#companionsOf(parentId, holder ? `${holder.label} took control of ${this.#hostName}` : `nobody is driving ${this.#hostName} now`);
        }
        for (const c of this.#connections.values()) {
            if (c.auth === null || c.local || !c.batonWatch || c.id === except) continue;
            const payload: BatonEvent = { driver: holder?.label ?? null, mine: holder?.connectionId === c.id, locked: this.#locked, by, ...(this.#viewOnly.has(c.auth.label) ? { viewOnly: true as const } : {}) };
            this.#send(c, { kind: 'event', channel: BATON_EVENT, payload });
        }
    }

    #accept(socket: ServerConnection): void {
        const connection: Connection = { id: `conn_${++this.#next}`, socket, auth: null, deviceId: null, pendingPair: null, waits: null, profile: null, local: false, agentPush: null, watching: new Map(), watchedMail: new Map(), parts: null, activityViews: new Set(), tynnWatches: new Map(), filesViews: null, blobs: null, uploads: null, uploadOpening: null, pages: null, content: null, batonWatch: false, deckOnly: false, stationLink: false, deckSent: null, summaryOnly: false, remoteOnly: false, settingsOnly: false, registryOnly: false, frontdoorOnly: false, companion: null, negotiated: null, outside: null };
        this.#connections.set(connection.id, connection);
        socket.onMessage((text) => { void this.#onFrame(connection, text); });
        socket.onClose((ended) => {
            this.#letInLeft(connection, ended === true);
            const held = this.#baton.connectionLost(connection.id);
            this.#staging.dropOwner(connection.id);
            this.#drop(connection);
            this.#companionsOf(connection.id, 'the window this was taken over from closed');
            // A Take Over window closed: the TUI its click started goes with it, as a local one's does.
            if (connection.companion?.started) this.#api.takeOverEnded?.(connection.companion.terminalId);
            // The driver left: nobody drives now, and every window left is told (Tynn #529).
            if (held) this.#batonChanged(null, null);
        });
    }

    /** One first-use preparation per connection; a registry that arrives after close never gets to stage bytes. */
    async #uploads(connection: Connection): Promise<LocalUploads> {
        if (connection.uploads) return connection.uploads;
        if (connection.uploadOpening) return connection.uploadOpening;
        const create = this.#createLocalUploads;
        if (!create) throw new Error('local staging is not configured on this host');
        const opening = (async () => {
            const uploads = await create();
            if (this.#connections.get(connection.id) !== connection) {
                await uploads.dispose();
                throw new Error('the local upload connection closed');
            }
            connection.uploads = uploads;
            return uploads;
        })();
        connection.uploadOpening = opening;
        try { return await opening; }
        finally { if (connection.uploadOpening === opening) connection.uploadOpening = null; }
    }

    #send(connection: Connection, message: WireMessage): void {
        const text = JSON.stringify(message);
        // Another device (Tynn #579): a frame over the cap ends its connection at the transport, so it is a refusal or not sent.
        if (connection.local) return connection.socket.send(text);
        const max = this.#frameBytes(connection);
        const fit = fitRemoteFrame(text, max);
        if (fit.text === null) {
            console.warn(`[genie] ${message.kind === 'event' ? `the event ${message.channel}` : `a ${message.kind}`} to another device was over ${max} bytes and was not sent`);
            return;
        }
        connection.socket.send(fit.text);
    }

    #refuse(connection: Connection, reason: string, close: boolean, more: { readonly code: 'locked'; readonly unlockAt: string } | null = null): void {
        this.#send(connection, { kind: 'refused', reason, ...(more ?? {}) });
        if (close) {
            this.#letInLeft(connection, true);
            this.#drop(connection);
            connection.socket.close();
        }
    }

    async #onFrame(connection: Connection, text: string): Promise<void> {
        const parsed = parseMessage(text);
        if (!parsed.ok) {
            /*
             * A CALL THIS HOST DOES NOT KNOW (Tynn #894) is answered with its id, so the caller's promise settles: a newer
             * client asking an older host. A client that did not negotiate `unsupported-result` (an older Genie) hears the
             * connection-level refusal it already reads first (its own skew check), then the result.
             */
            if (connection.auth !== null && parsed.code === 'unsupported' && parsed.id !== undefined) {
                if (!supports(connection.negotiated, CAP_UNSUPPORTED_RESULT)) this.#refuse(connection, parsed.reason, false);
                this.#send(connection, { kind: 'result', id: parsed.id, ok: false, reason: parsed.reason, code: 'unsupported' });
                return;
            }
            this.#refuse(connection, parsed.reason, connection.auth === null);
            return;
        }
        const message = parsed.message;
        if (connection.auth === null) {
            if (message.kind !== 'hello') {
                this.#refuse(connection, 'say hello first', false);
                return;
            }
            await this.#hello(connection, message);
            return;
        }
        if (message.kind === 'hello') return this.#refuse(connection, 'this connection has already said hello', false);
        if (message.kind !== 'call') return; // A client sends calls; anything else is noise, not an error worth a frame.
        // A CALL IS ALWAYS ANSWERED (P6-3 follow-up): a control whose answer threw (deck.watch read the snapshot while
        // genie-host's own answers were still being built) was left unanswered, so main's own client waited on it for good
        // and the window's Deck stayed empty. Refused instead, with why, as a method's own throw is: the caller asks again.
        let answer: WireMessage;
        try { answer = await this.#call(connection, message.id, message.method, message.args); } catch (error) { answer = { kind: 'result', id: message.id, ok: false, reason: error instanceof Error ? error.message : String(error) }; }
        this.#send(connection, this.#inParts(connection, answer));
    }

    /** An answer larger than a frame, to a connection that reads parts (Tynn #1260): held for it, and named. Anything else as it is. */
    #inParts(connection: Connection, answer: WireMessage): WireMessage {
        if (connection.local || answer.kind !== 'result' || !answer.ok || !supports(connection.negotiated, CAP_ANSWER_PARTS)) return answer;
        const max = this.#frameBytes(connection);
        if (Buffer.byteLength(JSON.stringify(answer)) <= max) return answer;
        const ref = (connection.parts ??= new AnswerParts()).hold(JSON.stringify(answer.value), max);
        return ref === null ? answer : { ...answer, value: ref };
    }

    async #hello(connection: Connection, message: Extract<WireMessage, { kind: 'hello' }>): Promise<void> {
        const auth = message.auth;
        const label = auth.label ?? message.label ?? 'a device';
        let token: string | undefined;
        if (connection.pendingPair !== null) return this.#refuse(connection, `this device is already waiting for Allow on ${this.#hostName}`, false);
        const pre = connection.socket.preAuth;
        if (auth.kind === 'local' && pre?.kind !== 'local') return this.#refuse(connection, 'local authentication is available only on this Genie window’s protocol door', true);
        if (pre?.kind === 'local' && auth.kind !== 'local') return this.#refuse(connection, 'this local window connection accepts only local authentication', true);
        /*
         * SECURITY (pairing vs share link, H1): a connection the Tynn relay admitted is already somebody, proved by its Tynn
         * grant; that grant is its only way in. A PIN or a device token are tailnet hellos: said over the relay they would
         * let a guest admitted by a link pair as the owner. Refused before anything is redeemed, so a
         * refused hello spends no PIN try and raises no "Pair this device?".
         */
        if (pre && pre.kind !== 'local' && auth.kind !== 'relay') return this.#refuse(connection, `this connection came through the Tynn relay: its Tynn grant admits it, never a PIN or a device token`, true);
        if (auth.kind === 'local') {
            connection.local = true;
            connection.auth = { label: pre!.label, isOwner: true, workspaceId: null, readonly: false };
        } else if (auth.kind === 'pin') {
            // Before the PIN is looked at: nobody pairs with a locked machine, nor learns whether a PIN is right.
            if (this.#machineLock) return this.#keepOut(connection, this.#machineLock);
            const r = this.#pins.redeem(auth.code);
            if (!r.ok) {
                // No tries left: the PIN on screen is dead, ran out or cancelled by wrong tries (Tynn #751).
                if (r.attemptsLeft === 0 && this.#pin) this.#endPin(this.#now() > this.#pin.expiresAt ? 'expired' : 'cancelled');
                return this.#refuse(connection, r.reason, true);
            }
            // THE CONFIRM (q_8c07b142; Genie 1's confirmPair): the right PIN only raises "Pair this device?" on this screen.
            const replacing = this.#pinReplaces === null ? undefined : this.#devices.list().find((d) => d.id === this.#pinReplaces);
            this.#pinReplaces = null;
            // Spent: the code is not left on screen as if it still worked (Tynn #751).
            this.#endPin('used');
            const asked = this.#confirm.ask({ label, from: connection.socket.remoteAddress, replaces: replacing ? { id: replacing.id, label: replacing.label } : null });
            connection.pendingPair = asked.id;
            this.#send(connection, { kind: 'pairing', host: this.#hostName, expiresAt: asked.expiresAt });
            const answer = await asked.answer.catch(() => 'deny' as const);
            connection.pendingPair = null;
            if (answer === 'gone' || !this.#connections.has(connection.id)) return;
            if (answer !== 'allow') return this.#refuse(connection, pairRefusal(answer, this.#hostName), true);
            const paired = this.#devices.pair(label);
            token = paired.token;
            connection.deviceId = paired.device.id;
            connection.auth = { label, isOwner: true, workspaceId: null, readonly: false };
            // A Re-pair: the old pairing goes, and any socket still using it is closed.
            if (replacing) this.revokeDevice(replacing.id);
        } else if (auth.kind === 'token') {
            // Read again first: nobody need be at this machine for a list that was held for a moment only (Tynn #1733).
            if (this.#devices.unread() !== null) {
                const unread = await this.#devicesRead(() => this.#devices.readForDevice());
                if (!this.#connections.has(connection.id)) return;
                if (unread) return this.#refuse(connection, devicesUnreadToDevice(this.#hostName, unread.why), true);
            }
            const checked = this.#devices.check(auth.token);
            if (!checked.ok) {
                return this.#refuse(connection, checked.expired
                    ? `this device is not paired with ${this.#hostName} any more: it had not connected for ${DEVICE_EXPIRY_DAYS} days. Pair it again.`
                    : `this device is not paired with ${this.#hostName}`, true);
            }
            // Known here, so its pairing stays: it comes in again after the unlock.
            if (this.#machineLock) return this.#keepOut(connection, this.#machineLock);
            const device = checked.device;
            connection.deviceId = device.id;
            connection.auth = { label: auth.label ?? message.label ?? device.label, isOwner: true, workspaceId: null, readonly: false };
        } else {
            // The transport proved who this is (a Tynn grant and its key); without that proof there is nothing to take.
            const pre = connection.socket.preAuth;
            if (!pre) return this.#refuse(connection, 'this connection did not come through the Tynn relay', true);
            // A mail grant is another host's link whatever the hello says (Tynn #426).
            connection.stationLink = pre.mail === true || (message.capabilities ?? []).some((c) => c.split('@')[0] === CAP_CROSS_STATION);
            /*
             * ANOTHER WORKSTATION'S HOST THAT IS NOT THE OWNER (the review of #2180, finding 7): it came only to hand over
             * mail, which this host takes only from its owner's own workstations, so it is refused here, before any "Allow
             * guest?" card: a person at this machine is never asked to let in a host that cannot be let in.
             */
            if (connection.stationLink && waitsForAllow(pre)) return this.#refuse(connection, pre.isOwner ? `${this.#hostName} takes agent mail only from its owner’s registered computers, and this is not one of them`
                : `${this.#hostName} is signed in to another Tynn account: it would admit this workstation, but not as its owner, so it takes no agent mail from it`, true);
            /*
             * WHO WAITS AT THE DOOR (Tynn #731, #1117): anyone but one of the owner's own registered computers gets in only
             * when the person at THIS machine presses Allow. Until then `auth` stays null, so every
             * call is refused ("say hello first"), no event is sent, and the connection is not listed. Deny, no answer
             * within the prompt's life, or the guest hanging up ends it. The answer is given on this machine's own screen:
             * the request is stripped from what a remote connection sees, and answering it from one is refused; but where
             * nobody sits, its connected owner answers (#answersHere). An own device whose connection was lost for a moment goes on
             * without being asked about again (#cameBack). The Take Over window of somebody already let in is not
             * asked about again (#ownWindow).
             */
            if (waitsForAllow(pre) && !this.#ownWindow(message.companion, pre) && !this.#cameBack(pre)) {
                const asked = this.#confirm.ask({ label: pre.label, from: connection.socket.remoteAddress, ...(pre.isOwner ? { own: true as const } : { guest: { workspace: this.#workspaceName(pre.workspaceId), readonly: pre.readonly, ...(pre.given ? { given: true as const } : {}) } }) });
                connection.pendingPair = asked.id;
                this.#sayWaits(connection, asked.expiresAt, this.#nobodyThere());
                const answer = await asked.answer.catch(() => 'deny' as const);
                connection.pendingPair = null;
                if (answer === 'gone' || !this.#connections.has(connection.id)) return;
                if (answer !== 'allow') return this.#refuse(connection, guestRefusal(answer, this.#hostName, this.#nobodyThere()), true);
                if (pre.isOwner && pre.key !== undefined) this.#letIn.set(pre.key, { readonly: pre.readonly, until: null });
            }
            connection.auth = { label: pre.label, isOwner: pre.isOwner, workspaceId: pre.workspaceId, readonly: pre.readonly };
        }
        if (!connection.local && message.profile === 'mobile') connection.profile = 'mobile';
        if (typeof message.companion === 'string') {
            const refused = connection.local ? TICKET_FOREIGN : this.#redeem(connection, message.companion);
            if (refused !== null) { connection.auth = null; connection.deviceId = null; return this.#refuse(connection, refused, true); }
        }
        /*
         * THE VERSIONS, BOTH WAYS (Tynn #894), once the connection is somebody: this host's offer against the client's.
         * Outside the fixed window the connection is still admitted, UPDATE-ONLY, so the client can read the host's version
         * and trigger its update (the owner, 2026-11-18); nothing else answers it. Per connection: several people connected
         * at once each negotiate for themselves.
         */
        const offer = this.#offer();
        const agreed = negotiate(offer, offerOf(message));
        connection.negotiated = agreed.ok ? agreed.negotiated : null;
        connection.outside = agreed.ok ? null : `${this.#hostName}: ${agreed.reason}`;
        this.#send(connection, {
            kind: 'welcome',
            connectionId: connection.id,
            host: this.#hostName,
            isOwner: connection.auth.isOwner,
            workspaceId: connection.auth.workspaceId,
            // What the window may offer (Tynn #688): read-only is the host's word, from the grant, never the client's.
            readonly: connection.auth.readonly,
            ...(!connection.local && connection.socket.preAuth?.mail ? { mail: true as const } : {}),
            // The mode the person here set (Tynn #732): a window that comes back on view only takes no baton.
            ...(!connection.local && this.#viewOnly.has(connection.auth.label) ? { viewOnly: true as const } : {}),
            ...(token ? { token } : {}),
            // The version handshake (P10.1e), additive: an old client reads the fields above as it always has. Both ways
            // since Tynn #894: the host's floor and capabilities too, so the client negotiates the same answer.
            protocol: REMOTE_PROTOCOL,
            build: this.#build,
            ...(offer.track ? { track: offer.track } : {}),
            schema: offer.schema,
            minSchema: offer.minSchema,
            capabilities: offer.capabilities,
            ...(connection.outside !== null ? { compatible: false as const, code: 'version' as const, reason: connection.outside } : {}),
        });
        this.#listen();
        if (!connection.local && !connection.stationLink) this.#changed();
    }

    async #call(connection: Connection, id: number, method: RemoteMethod | ControlMethod, args: unknown[]): Promise<WireMessage> {
        connection.content?.heard(method.startsWith('blob.') || method.startsWith('page.') || method === 'content.release');
        const auth = connection.auth!;
        const ok = (value: unknown): WireMessage => ({ kind: 'result', id, ok: true, value });
        const refuse = (reason: string): WireMessage => ({ kind: 'result', id, ok: false, reason });
        // UPDATE-ONLY outside the support window (Tynn #894): the version and the update, nothing else. The update is
        // `host.update` (the launcher's, later) or this host's own updater today (`updates.*`, the upgrade class, Tynn #822).
        const updating = method === 'host.version' || method === 'host.update' || (!(CONTROL_METHOD_LIST as readonly string[]).includes(method) && capabilityOf(method as RemoteMethod) === 'upgrade');
        if (connection.outside !== null && !updating) return { kind: 'result', id, ok: false, reason: connection.outside, code: 'version' };

        if (connection.local && (method === 'baton.take' || method === 'host.lock' || method === 'host.unlock')) return refuse(`this Genie window already has control of ${this.#hostName}`);

        // A TAKE OVER WINDOW (Tynn #529 part A): reads as any window; types into its one terminal while its window drives.
        const companion = connection.companion;
        if (companion) {
            if (method === 'baton.take' || method === 'baton.release' || method === 'host.lock' || method === 'host.unlock') return refuse(COMPANION_DOES_NOT_DRIVE);
            if (COMPANION_TERMINAL_METHODS.includes(method)) {
                if (String(args[0] ?? '') !== companion.terminalId) return refuse(COMPANION_ONLY);
                if (companion.revoked !== null) return refuse(companion.revoked);
                if (this.#locked) return refuse(CHANGES_BLOCKED);
                const view = this.#viewOnlyRefusal(connection);
                if (view) return refuse(view);
                try { return ok(await this.#api.invoke(method as RemoteMethod, args, this.#callContext(connection))); } catch (error) { return refuse(error instanceof Error ? error.message : String(error)); }
            }
            const read = method === 'baton.status' || method === 'answer.part' || method === 'agent.watch' || method === 'agent.unwatch'
                || (!(CONTROL_METHOD_LIST as readonly string[]).includes(method) && capabilityOf(method as RemoteMethod) === 'read');
            if (!read) return refuse(COMPANION_ONLY);
        }

        /*
         * MAIL BETWEEN THE OWNER'S OWN WORKSTATIONS (P9): taken only from the owner, with control, on a grant that names which
         * of the owner's workstations it is (`src_ws`, PreAuth `station`); that station, never anything the caller says, is
         * whom the mail is from. Not on the baton: another host's mail does not take control from the person driving.
         */
        if (isCrossStationMethod(method)) {
            const station = connection.socket.preAuth?.station ?? null;
            const refusal = connection.local ? "agent mail between workstations comes from another workstation's host, not from a window" : deliveryAdmission({ isOwner: auth.isOwner, readonly: auth.readonly, station, mail: connection.socket.preAuth?.mail === true });
            if (refusal) return refuse(refusal);
            // Changes blocked (the owner's kill-switch): mail and receipts are writes, refused like every other; not definite, so
            // the sender keeps them until changes are allowed again (the review of #2180).
            if (this.#locked && method !== 'xstation.roster') return refuse(`changes are blocked on ${this.#hostName}: it takes no agent mail until they are allowed again`);
            // Not definite either: the sender keeps the mail (the review of #2180, finding 1).
            const relationship = connection.socket.preAuth?.relationship;
            const own = this.#crossStation;
            const contacts = this.#contactMail;
            const take = relationship === undefined ? own && (() => own.handle(method, args[0], { station: station! })) : contacts && (() => contacts.handle(method, args[0], { station: station!, relationship }));
            if (!take) return refuse(`${this.#hostName} carries no agent mail between workstations yet`);
            try { return ok(await take()); } catch (error) {
                // Only a DEFINITE refusal, and one for this message alone, carries its code; anything else (a disk error, too much mail) the sender retries.
                if (error instanceof DefiniteRefusal || error instanceof NotNow) return { kind: 'result', id, ok: false, reason: error.message, code: error.code };
                return refuse(error instanceof Error ? error.message : String(error));
            }
        }
        // Another station's link, and with it every mail grant (Tynn #426): agent mail, answered above, and which Genie this is.
        if (connection.stationLink && method !== 'host.version') return refuse(STATION_LINK_ONLY);
        /*
         * MAIL FROM A SHARE LINK'S GUEST'S AGENTS (Tynn #1268): whether it may is decided here for every call, from this
         * connection as it stands and its grant asked about again. Not on the baton, as the owner's own mail is not.
         */
        if (isGuestMailMethod(method)) {
            const port = this.#guestMail;
            if (!port) return refuse(`${this.#hostName} takes no agent mail from other people`);
            const link = this.#guestMailLink(connection);
            // `took` only ends a wait of this host's own: what it answers has already gone.
            const refusal = method === 'guestmail.took' && !connection.local && !auth.isOwner ? null : await link.check();
            if (refusal !== null) return refuse(refusal);
            try { return ok(await port.handle(method, args[0], link)); } catch (error) {
                if (error instanceof DefiniteRefusal) return { kind: 'result', id, ok: false, reason: error.message, code: error.code };
                return refuse(error instanceof Error ? error.message : String(error));
            }
        }
        if (method !== 'host.version') this.#persons.add(connection);

        switch (method) {
            // FOLLOWING THE TYNN TAB (P4 family 12, Tynn #561), by subscription: this machine's windows, and its owner's on another computer (Tynn #1832).
            case 'tynn.watch': {
                if (tynnUse(this.#control(connection)) === 'none') return refuse(ownersTynnOnly(this.#hostName));
                const port = this.#api.tynnWatch;
                const [kind, workspaceId] = args;
                if (!port) return ok(null);
                if (!isTynnWatchKind(kind) || typeof workspaceId !== 'string' || workspaceId === '') return refuse('tynn.watch names board, issues or features, and a workspace');
                const id = ++this.#tynnWatchSeq;
                const viewId = `${connection.id}:tynn-${kind}-${id}`;
                if (!(await port.watch(kind, viewId, workspaceId))) return ok(null);
                // The window left while its watch was being opened: nothing is kept for it.
                if (!this.#connections.has(connection.id)) { port.unwatch(kind, viewId); return ok(null); }
                connection.tynnWatches.set(id, { kind, workspaceId, viewId });
                return ok(id);
            }
            case 'tynn.unwatch': {
                const watch = typeof args[0] === 'number' ? connection.tynnWatches.get(args[0]) : undefined;
                if (!watch) return ok({ unwatched: false });
                connection.tynnWatches.delete(args[0] as number);
                this.#api.tynnWatch?.unwatch(watch.kind, watch.viewId);
                return ok({ unwatched: true });
            }
            // THE SITES A SHARE LINK SHARES (Tynn #1261), for its guest's window: which workspace is the grant's, never the caller's.
            case 'sites.shared': {
                if (connection.local) return refuse(`${method} is for a window on another machine`);
                const refusal = this.#noSites(connection);
                const port = this.#sharedSites;
                const answer: SharedSitesAnswer = { refusal, sites: port ? sharedSites({ workspaceId: auth.workspaceId, sites: port.sites(), routes: port.routes(), refusal }) : [] };
                return ok(answer);
            }
            case 'files.watch':
            case 'files.unwatch':
            case 'files.watchState': {
                if (!connection.local) return refuse(this.#ownWindowOnly());
                if (!this.#connections.has(connection.id)) return refuse('the Files watch connection closed');
                const views = connection.filesViews ??= new LocalFilesWatches(this.#api.filesWatch);
                try {
                    if (method === 'files.watch') return ok(await views.watch(args[0], args[1], args[2]));
                    if (method === 'files.unwatch') return ok(views.unwatch(args[0]));
                    return ok(this.#content(connection).capture(views.state(args[0]), 'workspace-tree', false, method));
                } catch (error) { return refuse(error instanceof Error ? error.message : String(error)); }
            }
            case 'content.release': {
                if (!connection.local) return refuse(this.#ownWindowOnly());
                return ok(await connection.content?.releaseAndWait(args[0]) ?? { released: false });
            }
            case 'localUpload.begin':
            case 'localUpload.chunk':
            case 'localUpload.abort': {
                if (!connection.local) return refuse(this.#ownWindowOnly());
                if (!this.#connections.has(connection.id)) return refuse('the local upload connection closed');
                if (!this.#createLocalUploads) return refuse('local staging is not configured on this host');
                try {
                    const uploads = await this.#uploads(connection);
                    if (method === 'localUpload.begin') return ok(await uploads.begin(args[0]));
                    if (method === 'localUpload.chunk') return ok(await uploads.chunk(args[0], args[1], args[2]));
                    return ok(await uploads.abort(args[0]));
                } catch (error) { return refuse(error instanceof Error ? error.message : String(error)); }
            }
            case 'page.open':
            case 'page.next':
            case 'page.close': {
                if (!connection.local) return refuse(this.#ownWindowOnly());
                if (!this.#connections.has(connection.id)) return refuse('the list connection closed');
                const pages = connection.pages ??= this.#content(connection).pages;
                try {
                    if (method === 'page.open') return ok(await pages.open(args[0], args[1]));
                    if (method === 'page.next') return ok(await pages.next(args[0]));
                    return ok(await pages.close(args[0]));
                } catch (error) { return refuse(error instanceof Error ? error.message : String(error)); }
            }
            case 'blob.open':
            case 'blob.read':
            case 'blob.close': {
                if (!connection.local) return refuse(this.#ownWindowOnly());
                if (!this.#connections.has(connection.id)) return refuse('the blob connection closed');
                const blobs = connection.blobs ??= this.#content(connection).blobs;
                try {
                    if (method === 'blob.open') return ok(await blobs.open(args[0], args[1]));
                    if (method === 'blob.read') return ok(await blobs.read(args[0], args[1], args[2]));
                    return ok(await blobs.close(args[0]));
                } catch (error) { return refuse(error instanceof Error ? error.message : String(error)); }
            }
            case 'baton.take': {
                // Holding the baton would keep everyone who CAN change things from doing so.
                if (auth.readonly) return refuse(`${auth.label} has read-only access to ${this.#hostName}`);
                const view = this.#viewOnlyRefusal(connection);
                if (view) return refuse(view);
                // `{ force: true }` is Take control (Tynn #529): full control takes it from anyone; anyone else, from anyone without it.
                const force = (args[0] as { force?: unknown } | undefined)?.force === true;
                const before = this.#baton.holder()?.connectionId ?? null;
                const r = this.#baton.take(connection.id, auth.label, { force, fullControl: this.#fullControl(connection) });
                if (!r.ok) return refuse(r.fullControlHolds ? `${r.driverLabel} is driving ${this.#hostName}, and only someone with full control of it can take control from them` : `${r.driverLabel} is driving ${this.#hostName}`);
                if (before !== connection.id) this.#batonChanged(connection.id, auth.label);
                return ok({ driver: auth.label, mine: true });
            }
            case 'baton.release': {
                const released = this.#baton.release(connection.id);
                if (released) this.#batonChanged(connection.id, null);
                return ok({ released });
            }
            case 'baton.watch':
                connection.batonWatch = true;
                return ok({ watching: true });
            // The host's Deck, and nothing else of the estate (Tynn #941, 2f-2): main's question window and tray, this machine's.
            case 'deck.watch': {
                // main's own client only (the coordinator, Tynn #998: security), as remote.watch: never a page in a window.
                if (!connection.local || connection.socket.preAuth?.own !== true) return refuse(`the Deck is watched from ${this.#hostName}'s own Genie only`);
                const items = deckItemsOf(await this.#api.invoke('snapshot', [], this.#callContext(connection)));
                connection.deckOnly = true;
                connection.deckSent = JSON.stringify(items);
                return ok(items);
            }
            // What genie-host runs, and nothing else (Tynn #953, 2g-2): main's tray and quit, this machine's.
            case 'summary.watch':
                if (!connection.local || connection.socket.preAuth?.own !== true) return refuse(`what ${this.#hostName} runs is watched from its own Genie only`);
                connection.summaryOnly = true;
                return ok(this.#api.hostSummary?.() ?? null);
            // Who is at this machine, and nothing else (Tynn #997, 2g-4a): main's own client only, as keychain.adoptLegacy. A
            // pair request names who asks and from where, so neither a page in a window nor another machine hears it.
            case 'remote.watch':
                if (!connection.local || connection.socket.preAuth?.own !== true) return refuse(`who is at ${this.#hostName} is watched by its own Genie only`);
                connection.remoteOnly = true;
                return ok(this.#api.remoteWatch?.() ?? null);
            // genie-host's settings, and nothing else (Tynn #998, 2g-4b1): main's own client only.
            case 'settings.watch':
                if (!connection.local || connection.socket.preAuth?.own !== true) return refuse(`${this.#hostName}'s settings are watched by its own Genie only`);
                connection.settingsOnly = true;
                return ok(this.#api.settingsWatch?.() ?? null);
            // That genie-host's registry was written, and nothing else (Tynn #1007, 2g-4e): main's own client only.
            case 'registry.watch':
                if (!connection.local || connection.socket.preAuth?.own !== true) return refuse(`${this.#hostName}'s registry is watched by its own Genie only`);
                connection.registryOnly = true;
                return ok(this.#api.registryWatch?.() ?? null);
            // genie-host's front door, and nothing else (Tynn #1046, 2g-4d-D1): main's own client only.
            case 'frontdoor.watch':
                if (!connection.local || connection.socket.preAuth?.own !== true) return refuse(`${this.#hostName}'s front door is watched by its own Genie only`);
                connection.frontdoorOnly = true;
                return ok(this.#api.frontDoorWatch?.() ?? null);
            // One read of genie-host's registry (Tynn #1007, 2g-4e): main's own client only, the read named strictly.
            case 'registry.read': {
                if (!connection.local || connection.socket.preAuth?.own !== true) return refuse(`${this.#hostName}'s registry is read by its own Genie only`);
                const read = readRegistryRead(args);
                if (typeof read !== 'string') return refuse(read.reason);
                if (!this.#api.registryRead) return refuse(`${this.#hostName} keeps no registry`);
                return ok(await this.#api.registryRead(read));
            }
            case 'baton.status': {
                const holder = this.#baton.holder();
                return ok({ driver: holder?.label ?? null, mine: holder?.connectionId === connection.id, locked: this.#locked });
            }
            case 'host.lock':
                if (!auth.isOwner) return refuse(ownersAlone(this.#hostName));
                if (this.#neverLocks) return refuse(neverLocked(this.#hostName));
                this.lock(connection.id);
                return ok({ locked: true });
            case 'host.unlock':
                if (!auth.isOwner) return refuse(ownersAlone(this.#hostName));
                this.unlock(connection.id);
                return ok({ locked: false });
            // THE HOST'S VERSION AND WINDOW (Tynn #894), read at any time, so a client sees a host to update while connected.
            case 'host.version': {
                const offer = this.#offer();
                return ok({ track: offer.track, build: offer.build ?? this.#build, schema: offer.schema, minSchema: offer.minSchema, capabilities: offer.capabilities, windowDays: SUPPORT_WINDOW_DAYS });
            }
            /*
             * A CLIENT TRIGGERS THE HOST'S UPDATE (Tynn #894; the owner, 2026-11-18). Anyone's with full
             * control. Not a write on the baton: in conference mode they may ask while someone else drives, and several asking at once start one update, each told its answer.
             */
            case 'host.update': {
                if (!this.#fullControl(connection)) return refuse(needsFullControl(this.#hostName));
                // Blocked changes stop everybody but the owner, who set it.
                if (this.#locked && !auth.isOwner) return refuse(CHANGES_BLOCKED);
                const running = this.#updating ?? (this.#updating = this.#requestUpdate({ label: auth.label, connectionId: connection.id }).finally(() => { this.#updating = null; }));
                try { return ok(await running); } catch (error) { return refuse(error instanceof Error ? error.message : String(error)); }
            }
            case 'agent.watch':
                if (connection.local) return this.#watchLocalAgent(connection, String(args[0] ?? ''), true) ? ok({ watching: true }) : refuse('this host does not offer agent details');
                return this.#watch(connection, String(args[0] ?? ''), (args[1] ?? {}) as WatchOptions).then(ok, (error: unknown) => refuse(error instanceof Error ? error.message : String(error)));
            case 'answer.part': {
                const part = connection.parts?.read(String(args[0] ?? ''), Number(args[1])) ?? null;
                return part === null ? refuse('that part of the answer is not here any more; ask again') : ok(part);
            }
            case 'agent.unwatch': {
                if (connection.local) return ok({ unwatched: this.#watchLocalAgent(connection, String(args[0] ?? ''), false) });
                const unwatched = connection.watching.delete(String(args[0] ?? ''));
                connection.watchedMail.delete(String(args[0] ?? ''));
                // What the forwarding window sends follows (Tynn #662).
                if (unwatched) this.#changed();
                return ok({ unwatched });
            }
            case 'activity.watch':
            case 'activity.unwatch': {
                if (!connection.local) return refuse(this.#ownWindowOnly());
                const viewId = args[0];
                if (typeof viewId !== 'string' || viewId.length === 0) return refuse('An activity view id is required.');
                if (method === 'activity.unwatch') return ok({ unwatched: connection.activityViews.delete(viewId) });
                connection.activityViews.add(viewId);
                return ok({ watching: true });
            }
            case 'upload.begin': {
                if (auth.readonly) return refuse(`${auth.label} has read-only access to ${this.#hostName}`);
                const view = this.#viewOnlyRefusal(connection);
                if (view) return refuse(view);
                const input = (args[0] ?? {}) as { name?: unknown; size?: unknown };
                const r = this.#staging.begin(connection.id, { name: input.name, size: input.size });
                return r.ok ? ok({ id: r.id }) : refuse(r.reason);
            }
            case 'upload.chunk': {
                const r = this.#staging.chunk(connection.id, String(args[0] ?? ''), args[1], args[2]);
                return r.ok ? ok({ received: r.received }) : refuse(r.reason);
            }
            case 'upload.abort':
                return ok({ aborted: this.#staging.abort(connection.id, String(args[0] ?? '')) });
        }

        const capability = capabilityOf(method);
        if (capability === 'local' && !connection.local) return refuse(this.#ownWindowOnly());

        // Allow is pressed on THIS machine's screen, never sent from another device — not even the owner's (q_8c07b142).
        if (method === 'features.act' && isAnswerPair(args) && this.#callContext(connection).origin !== 'local-window') {
            if (!this.#answersHere(connection)) return refuse(`a device is allowed on ${this.#hostName}’s own screen, never from another device`);
            const { id, allow } = args[0] as { id?: unknown; allow?: unknown };
            const asked = this.#confirm.requests?.().find((r) => r.id === id);
            if (typeof allow !== 'boolean' || (asked !== undefined && !asksToComeIn(asked))) return refuse('that is no answer to somebody who waits here');
            const r = this.#confirm.answer?.(String(id), allow) ?? { ok: false as const, reason: `${this.#hostName} takes no such answer` };
            return r.ok ? ok({ revision: ++this.#featuresRevision }) : refuse(r.reason);
        }
        // A person's mode is the person here's to set (Tynn #732): never from another connection, the person's own included.
        if (method === 'features.act' && isSetMode(args) && this.#callContext(connection).origin !== 'local-window') return refuse(`who may change things on ${this.#hostName} is set on its own screen, never from another device`);

        // Whose agents may write here (Tynn #1268), the same: nobody turns their own back on.
        if (method === 'features.act' && isSetAgentMail(args) && this.#callContext(connection).origin !== 'local-window') return refuse(`whose agents may write to ${this.#hostName} is set on its own screen, never from another device`);

        // Whether this machine is still locked at Tynn (Tynn #1355), the same: it is asked for the person at its screen.
        if (method === 'features.act' && isAskLock(args) && this.#callContext(connection).origin !== 'local-window') return refuse(`whether ${this.#hostName} is still locked is asked on its own screen, never from another device`);

        // A phone has no terminals (genie#1346): refused here, before anything on the host is asked.
        if (connection.profile === 'mobile' && PHONE_REFUSES(method)) return refuse(`a phone has no terminals; open one on ${this.#hostName}`);

        // A read-only grant (Tynn #838): reads, nothing else.
        if (auth.readonly && capability !== 'read') return refuse(`${auth.label} has read-only access to ${this.#hostName}`);
        // View only, as the person here set it (Tynn #732): the same, in its own words.
        if (capability !== 'read') {
            const view = this.#viewOnlyRefusal(connection);
            if (view) return refuse(view);
        }
        // TYNN AS ITS OWNER (Tynn #1832): one rule for the tab, its projects and what agents asked Tynn for (core/owners-tynn.ts).
        if (!mayUseOwnersTynn(this.#control(connection), method, args)) return refuse(ownersTynnOnly(this.#hostName));
        // The host itself is changed by whoever has FULL CONTROL of it (the owner, 2026-12-23): its owner, or a guest of the
        // whole workstation with Control. A guest of one workspace answers its own agents' questions (#guestScope), no more.
        // READING what belongs to it needs no more than being its owner, read-only and on View too; writes were settled above.
        const full = this.#fullControl(connection);
        const sees = full || auth.isOwner;
        if (!auth.isOwner && (HOST_OWNER_ONLY.includes(method) || (full && method === 'features.act' && isLock(args)))) return refuse(ownersAlone(this.#hostName));
        if (!auth.isOwner && method === 'features.act' && await this.#answersOwnersCard(connection, args[0])) return refuse(ownersAlone(this.#hostName));
        if (!sees && auth.workspaceId === null && (method === 'features.act' || method.startsWith('updates.'))) return refuse(needsFullControl(this.#hostName));
        if (!(capability === 'read' ? sees : full) && FULL_CONTROL_ONLY.includes(method)) return refuse(needsFullControl(this.#hostName));
        // Genie's own scratch terminal (null: the home folder, the tray's) is in no workspace (Tynn #897, 2c-4).
        if (!full && method === 'terminals.scratch' && isGenieOwnScratch(typeof args[0] === 'string' ? args[0] : null)) return refuse(`Genie’s own terminal on ${this.#hostName} takes full control of the workstation; open the workspace’s`);
        const signIn = this.#signInRefusal(connection, method);
        if (signIn) return refuse(signIn);
        // Full control browses the whole disk; anyone else, what they were given (Genie 1's approved scope, Tynn #835).
        // Their picker opens there too, never at the host's home (Tynn #527): the host is not asked.
        if (!sees && method === 'host.home') {
            const paths = this.#api.workspacePaths?.() ?? {};
            const given = auth.workspaceId !== null ? paths[auth.workspaceId] : Object.values(paths)[0];
            return ok(typeof given === 'string' ? given : '/');
        }
        if (!sees && method === 'host.listDir') {
            const paths = this.#api.workspacePaths?.() ?? {};
            const roots = auth.workspaceId !== null ? [paths[auth.workspaceId]].filter((p): p is string => typeof p === 'string') : Object.values(paths);
            const target = String(args[0] ?? '');
            if (!roots.some((r) => within(target, r))) return refuse(`${target} is outside what this link shares`);
        }
        if (capability === 'host-only') {
            if (method === 'takeOver') return refuse(`Take over opens a window on ${this.#hostName}; do it there`);
            return refuse(`that places a view in ${this.#hostName}'s own window; there is nothing to do from another machine`);
        }
        if (!connection.local && (capability === 'write' || capability === 'upgrade')) {
            const may = this.#baton.may(connection.id, capability, { fullControl: full });
            if (!may.ok) return refuse(may.reason);
            if (capability === 'write' && this.#baton.holder() === null) return refuse(`nobody is driving ${this.#hostName}; ${BATON_REFUSAL}`);
        }
        // Take over from another machine takes full control: its window opens there, on the TUI started here (Tynn #529 A).
        if (method === 'takeOver' && !full) return refuse(needsFullControl(this.#hostName));
        if (auth.workspaceId !== null) {
            const scoped = this.#guestScope(auth.workspaceId, method, args) ?? (method === 'features.act' ? await this.#guestAnswer(connection, auth.workspaceId, args[0]) : null);
            if (scoped) return refuse(scoped);
        }

        if (isGappMethod(method)) {
            if (!connection.local || !this.#connections.has(connection.id)) return refuse('GApp actions need this machine\'s own local window.');
            try { return ok(await dispatchGapps(() => this.#api.gapps?.(this.#callContext(connection)) ?? null, method.slice('gapps.'.length), args)); }
            catch (error) { return refuse(error instanceof Error ? error.message : String(error)); }
        }
        if (isMarketplaceMethod(method)) {
            if (!connection.local || !this.#connections.has(connection.id)) return refuse('The Marketplace local window connection is closed.');
            let session = this.#marketplaces.get(connection);
            if (!session) { session = new MarketplaceSession(() => this.#api.marketplace?.() ?? null); this.#marketplaces.set(connection, session); }
            try { return ok(await session.call(method.slice('marketplace.'.length), args)); }
            catch (error) { return refuse(error instanceof Error ? error.message : String(error)); }
        }
        // Staged bytes are taken only now, after every gate passed (genie#1346): never a path, never bytes inline.
        if (isLocalTerminalMethod(method)) {
            if (!connection.local || !this.#connections.has(connection.id)) return refuse('the local terminal connection is closed');
            if (!this.#api.localTerminals) return refuse('the local terminal service is not available');
            const terminals = this.#localTerminals ??= new LocalTerminalServer(this.#api.localTerminals);
            try {
                const value = await terminals.call(connection.id, method, args, (channel, payload) => this.#send(connection, { kind: 'event', channel, payload }));
                if (!this.#connections.has(connection.id)) return refuse('the local terminal connection is closed');
                return ok(this.#content(connection).terminalResult(value, method));
            } catch (error) { return refuse(error instanceof Error ? error.message : String(error)); }
        }
        const materialized = this.#materialize(connection, method, args);
        if (!materialized.ok) return refuse(materialized.reason);

        let files: Awaited<ReturnType<typeof localFilesArguments>> | null = null, drafts: Awaited<ReturnType<typeof localDraftArguments>> | null = null, artboard: Awaited<ReturnType<typeof localArtboardArguments>> | null = null, response: string | null = null;
        try {
            if (isLocalFilesMethod(method)) { files = await localFilesArguments(method, materialized.args, connection.uploads); response = this.#content(connection).begin(method); }
            // Tag release (PM G-4, Tynn #937) takes full control, as FULL_CONTROL_ONLY's methods do: its op is repo.call's first
            // argument, read only once a staged argument array has been taken, so it is checked here and not with those.
            if (!full && repoCallNeedsOwner(method, files?.args ?? materialized.args)) throw new Error(needsFullControl(this.#hostName));
            if (isLocalDraftMethod(method)) {
                drafts = await localDraftArguments(method, materialized.args, connection.uploads);
                if (method === 'chatDrafts.load' || method === 'chatDrafts.readFile') response = this.#content(connection).begin(method);
            }
            if (isLocalArtboardMethod(method)) {
                artboard = await localArtboardArguments(method, materialized.args, connection.uploads);
                if (method === 'artboard.read') response = this.#content(connection).begin(method);
            }
            const answered = await this.#api.invoke(method, files?.args ?? drafts?.args ?? artboard?.args ?? materialized.args, this.#callContext(connection));
            const value = method === 'snapshot' ? this.#snapshotFor(connection, answered) : answered;
            if (files) { await files.close(); files = null; }
            if (drafts) { await drafts.close(); drafts = null; }
            if (artboard) { await artboard.close(); artboard = null; }
            if (isLocalFilesMethod(method)) return ok(this.#content(connection).result(response!, value, method === 'files.localChildren' ? 'folder-children' : 'workspace-tree', method === 'files.localReadMedia' || method === 'files.readBytes'));
            if (isLocalDraftMethod(method) && response !== null) return ok(await connection.content!.draftResult(response, method, value));
            if (method === 'artboard.read') return ok(connection.content!.artboardResult(response!, value));
            if (method === 'snapshot' && auth.workspaceId !== null) return ok(filterSnapshotForWorkspace(value as Parameters<typeof filterSnapshotForWorkspace>[0], auth.workspaceId));
            // SECURITY (genie#872): the feature snapshot carries the LIVE pairing PIN (enough to pair as an owner), the
            // paired devices and the connections. Only an owner sees them.
            // This machine's own window (P4 family 11): the whole snapshot, the pairing requests included, inline when small
            // and through a blob when not, so nothing it carries can reach the door's frame cap. A sound's data the same.
            if (connection.local && method === 'snapshot') return ok(this.#content(connection).jsonResult(this.#windowSnapshot(connection, value), method));
            if (connection.local && (method === 'snapshot' || method === 'agentDetail' || method === 'features.snapshot' || method === 'features.soundData' || method === 'features.act')) return ok(this.#content(connection).jsonResult(value, method));
            // A QUESTION'S VISUALS (Tynn #1071): every image whole, as a data: URL, so a few screenshots are over the door's
            // 1 MiB frame, and a frame over it ENDS the connection: every visual read "could not be loaded". A blob, as above.
            if (connection.local && method === 'questions.visuals') return ok(this.#content(connection).jsonResult(value, method));
            // ANOTHER MACHINE (Tynn #796): its frame is at most 512 KB, so an answer that would not fit leaves each large
            // content field out, named; the window reads those in slices with questions.visualPart.
            if (method === 'questions.visuals') return ok(deferLargeVisuals(value, this.#frameBytes(connection) - 32 * 1024));
            // ONE KEPT IMAGE (Tynn #642): a sent image can be up to 5 MB, so this machine's window takes it as a blob, never
            // a frame over the door's cap; another device takes one whose reply is at most REMOTE_ATTACHMENT_MAX_BYTES
            // (512 KB), and is told plainly when it is larger.
            if (method === 'agents.attachment') {
                if (connection.local) return ok(this.#content(connection).jsonResult(value, method));
                const json = JSON.stringify(value);
                if (json !== undefined && Buffer.byteLength(json) > REMOTE_ATTACHMENT_MAX_BYTES) return ok({ ok: false, reason: 'this image is too large to show on another device' });
            }
            // AN ACTION'S REPLY TO ANOTHER DEVICE (Tynn #861): as its `features` push is sent, never the whole snapshot raw. A
            // phone holds no feature state (#forPhone sends it none), so it is told only that the action was done; another
            // device's window gets the snapshot without pairing requests when it fits, else a revision it reads. Sent raw,
            // a busy host's snapshot was over the frame cap, and a done answer came back to the phone as "too large".
            if (method === 'features.act') return ok(this.#actReply(connection, args[0], value));
            if (method === 'features.snapshot') return ok(this.#featuresFor(connection, auth.isOwner ? value : withoutRemoteSecrets(value)));
            // The TUI started (or was open): a ticket for another machine's own Take Over window, which presents it (Tynn #529
            // A). This machine's windows need none: genie-host asks the caller's window process to open it (Tynn #896).
            if ((method === 'takeOver' || isSignIn(method) || method === 'terminals.scratch') && !connection.local) {
                const started = value as { ok?: unknown; terminalId?: unknown; started?: unknown } | null;
                // A sign-in's login terminal is this ask's: its companion closing cancels the login (genie-host takeOverEnded).
                if (started?.ok === true && typeof started.terminalId === 'string') return ok({ ...started, ticket: this.#issueTicket(connection.id, started.terminalId, started.started === true || isSignIn(method) || method === 'terminals.scratch') });
            }
            return ok(value);
        } catch (error) {
            if (response !== null) connection.content?.release(response);
            return refuse(error instanceof Error ? error.message : String(error));
        } finally {
            if (files) { try { await files.close(); } catch { console.warn('[genie] a consumed Files stage could not be released'); } }
            if (drafts) { try { await drafts.close(); } catch { console.warn('[genie] a consumed draft stage could not be released'); } }
            if (artboard) { try { await artboard.close(); } catch { console.warn('[genie] a consumed ArtBoard stage could not be released'); } }
        }
    }

    /** Who this call came from (Tynn #578): what this host admitted, the door's or the relay's proof, never the hello's say-so. */
    /**
     * THE SIGN-INS' ONE CHECK (Tynn #896): `providerLogin`, `accounts.switch` and `logins.provider` (the tray's)
     * start the provider's own login on this host, for whoever has full control of it, as Take Over from another machine. STEP 3
     * adds its step-up here (a second factor from a paired device, the owner's choice of which actions need it), and
     * nowhere else.
     */
    #signInRefusal(connection: Connection, method: string): string | null {
        if (!isSignIn(method)) return null;
        if (!this.#fullControl(connection)) return needsFullControl(this.#hostName);
        return null;
    }

    #callContext(connection: Connection): CallContext {
        const auth = connection.auth!, pre = connection.socket.preAuth;
        const origin = connection.local ? (pre?.window === 'main' ? 'local-window' : 'remote-window') : pre ? 'relay' : 'device';
        return { connectionId: connection.id, origin, profile: connection.profile ?? 'desktop', isOwner: auth.isOwner, workspaceId: auth.workspaceId, readonly: auth.readonly, label: auth.label, ...(connection.local && pre?.own === true ? { own: true as const } : {}), ...(!connection.local && this.#viewOnly.has(auth.label) ? { viewOnly: true as const } : {}) };
    }

    #content(connection: Connection): LocalFilesContent {
        if (!this.#connections.has(connection.id)) throw new Error('the local content connection closed');
        return connection.content ??= new LocalFilesContent({ now: this.#now, ...(this.#openBlob ? { openBlob: this.#openBlob } : {}), ...(this.#openPage ? { openPage: this.#openPage } : {}), freed: () => { connection.agentPush?.roomFreed(); }, waiting: () => connection.agentPush?.waiting ?? 0, log: this.#log });
    }

    /**
     * `files.upload` and a prompt's attachments name bytes STAGED on this connection (`{ staged: id }`); they are swapped
     * for the bytes here, taken once. Anything else in their place — a path, inline bytes, another connection's id — is
     * refused. Every other call passes through untouched.
     */
    #materialize(connection: Connection, method: string, args: unknown[]): { ok: true; args: unknown[] } | { ok: false; reason: string } {
        const stagedId = (v: unknown): string | null => (typeof v === 'object' && v !== null && typeof (v as { staged?: unknown }).staged === 'string' ? (v as { staged: string }).staged : null);
        if (method === 'files.upload') {
            const id = stagedId(args[2]);
            const file = id === null ? null : this.#staging.take(connection.id, id);
            if (!file) return { ok: false, reason: 'that upload is not finished on this connection; send it again' };
            return { ok: true, args: [args[0], args[1], file] };
        }
        if (method === 'prompt' && args.length > 2 && args[2] !== undefined && args[2] !== null) {
            if (!Array.isArray(args[2])) return { ok: false, reason: 'attachments are a list' };
            const files: Array<{ name: string; type: string; bytes: Uint8Array }> = [];
            for (const a of args[2] as unknown[]) {
                const id = stagedId(a);
                const file = id === null ? null : this.#staging.take(connection.id, id);
                if (!file) return { ok: false, reason: 'an attachment is not finished on this connection; send it again' };
                const type = typeof (a as { type?: unknown }).type === 'string' ? (a as { type: string }).type : '';
                files.push({ name: file.name, type, bytes: file.bytes });
            }
            return { ok: true, args: [args[0], args[1], files] };
        }
        // AN ANSWER'S IMAGES (Tynn #1105): each names bytes staged on THIS connection (`{ question, staged }`), swapped for
        // those bytes here and taken once. A path, inline data or an id this connection did not stage is refused, and what
        // it did stage for this answer is freed. What the bytes are (images only, by content) and their caps are
        // deck-answer.ts's to decide, with the host's own question.
        const action = args[0] as { kind?: unknown; images?: unknown } | null | undefined;
        if (method === 'features.act' && typeof action === 'object' && action !== null && action.kind === 'deck.answerForm' && 'images' in action && action.images !== undefined) {
            if (!Array.isArray(action.images)) return { ok: false, reason: 'The images of an answer are a list of images.' };
            const refs = action.images.map((a: unknown) => ({ question: (a as { question?: unknown } | null)?.question, id: stagedId(a) }));
            const free = () => { for (const r of refs) if (r.id !== null) this.#staging.abort(connection.id, r.id); };
            if (refs.some((r) => r.id === null)) { free(); return { ok: false, reason: 'an image of this answer was not sent as an upload; paste it again' }; }
            const images: Array<{ question: unknown; bytes: Uint8Array }> = [];
            for (const r of refs) {
                const file = this.#staging.take(connection.id, r.id!);
                if (!file) { free(); return { ok: false, reason: 'an image of this answer is not finished on this connection; paste it again' }; }
                images.push({ question: r.question, bytes: file.bytes });
            }
            return { ok: true, args: [{ ...action, images }, ...args.slice(1)] };
        }
        return { ok: true, args };
    }

    /** A watcher opens a window on one agent's ledger, or takes in more of it (`older`): its detail without rows, and the window (core/mobile-wire.ts). */
    async #watch(connection: Connection, agentId: string, options: WatchOptions): Promise<{ seq: number; detail: unknown; rows: unknown }> {
        const auth = connection.auth!;
        if (auth.workspaceId !== null && this.#api.workspaceOfAgent(agentId) !== auth.workspaceId) throw new Error(`${agentId} is not in the workspace this link shares`);
        const detail = (await this.#api.invoke('agentDetail', [agentId], this.#callContext(connection))) as ({ rows?: readonly WireRow[] } & Record<string, unknown>) | null;
        if (!this.#connections.has(connection.id)) throw new Error('the connection closed before its agent watch was ready');
        if (detail === null || detail === undefined) {
            connection.watching.delete(agentId);
            return { seq: 0, detail: null, rows: { base: null, keep: 0, append: [] } };
        }
        const { rows = [], ...whole } = detail;
        // One that does not say it can (beta.69's window, which asks here only by hand) is answered as that release did.
        const windowed = this.#windowed(connection), frame = this.#frameBytes(connection);
        const rest = windowed ? fitDetail(whole, frame) : whole, room = windowed ? roomForRows(rest, frame) : Number.POSITIVE_INFINITY;
        const older = windowed && options.older === true, held = older ? connection.watching.get(agentId) : undefined;
        if (older && !held) throw new Error(`${agentId} is not watched here; open it first`);
        const opened = held ? widenWindow(held, rows, room) : openWindow(rows, options, room);
        const first = !connection.watching.has(agentId);
        connection.watching.set(agentId, opened.state);
        connection.watchedMail.set(agentId, mailOf(rest));
        if (!this.#stopListening) this.#listen();
        // A newly watched agent is one the forwarding window must now send (Tynn #662).
        if (first) this.#changed();
        // And what changed while the watch was being opened (Tynn #862): the detail read above is what starts the ledger's
        // read, and a ledger that landed before this watch was recorded was dropped (`#forPhone`: not watching yet).
        // The host API pushes the agent as it is now — on the next turn, so it reaches the phone AFTER this answer (its
        // first push may go at once, and a phone holds no window and no listener for the agent before the answer lands),
        // as a patch on that window. A watch gone by then (unwatched, or the connection closed) asks for nothing.
        if (first) this.#schedule(0, () => {
            if (!this.#connections.has(connection.id) || !connection.watching.has(agentId)) return;
            for (const wanted of [...this.#agentsWanted]) wanted([agentId]);
        });
        const { earlier: _unsaid, ...rows69 } = opened.rows;
        return { seq: opened.state.seq, detail: rest, rows: windowed ? opened.rows : rows69 };
    }

    /**
     * `features.act`'s reply to another device (Tynn #861): a revision for a phone or a snapshot over the cap, else the snapshot
     * as pushed. What the inbox (Tynn #1271) and Mail (Tynn #1247) were asked for is in this reply alone, so it always goes: over
     * a frame, in parts (#inParts), and where it cannot (an older Genie, more than parts hold) `#send` says so in words.
     */
    #actReply(connection: Connection, action: unknown, value: unknown): unknown {
        // A guest of one workspace holds none of the workstation's features (#guestScope): told only that it was done.
        if (connection.profile === 'mobile' || connection.auth?.workspaceId !== null) return { revision: ++this.#featuresRevision };
        let answer = this.#tynnOf(connection, withPairRequests(value, this.#answersHere(connection)));
        if (!connection.auth?.isOwner) answer = withoutRemoteSecrets(answer);
        if (ANSWERED_ALONE.includes((action as { kind?: unknown } | null)?.kind)) return answer;
        return Buffer.byteLength(JSON.stringify(answer) ?? '') > this.#frameBytes(connection) - 4 * 1024 ? { revision: ++this.#featuresRevision } : answer;
    }

    /** A phone hears `snapshot`, and `agent:<id>` for an agent it watches as a patch on its window; nothing else. */
    #forPhone(connection: Connection, channel: string, payload: unknown): unknown {
        // That the councils changed (Tynn #867): a signal; the phone's page reads them again.
        // It has the Compliance page too (Tynn #520): a signal, no more than a workspace's id.
        if (channel === 'snapshot' || channel === COUNCILS_EVENT || channel === PINS_EVENT || channel === MODEL_SERVERS_EVENT || channel === COMPLIANCE_EVENT || channel === DEPLOY_EVENT) return payload;
        return channel.startsWith('agent:') ? this.#forWatcher(connection, channel, payload) : NOT_SENT;
    }

    /** `agent:<id>` for one that watches it: a patch on its window, never more than a frame. Not watched: not sent. */
    #forWatcher(connection: Connection, channel: string, payload: unknown): unknown {
        const agentId = channel.slice('agent:'.length);
        const state = connection.watching.get(agentId);
        if (!state) return NOT_SENT;
        if (payload === null || payload === undefined) {
            connection.watching.delete(agentId);
            connection.watchedMail.delete(agentId);
            return { seq: state.seq + 1, detail: null, rows: { base: null, keep: 0, append: [] } };
        }
        const { rows = [], ...whole } = payload as { rows?: readonly WireRow[] } & Record<string, unknown>;
        const frame = this.#frameBytes(connection), rest = fitDetail(whole, frame), held = connection.watchedMail.get(agentId);
        connection.watchedMail.set(agentId, mailOf(rest));
        // Its mail once (Tynn #1718): on the push before, so with rows that begin anew it is whole too.
        if (held && 'comms' in rest && supports(connection.negotiated, CAP_MAIL_ONCE)) {
            const patched = { ...rest, comms: mailOnce(held, mailOf(rest)) };
            const next = nextWindow(state, rows, roomForRows(patched, frame));
            if (next.rows.base !== null) {
                connection.watching.set(agentId, next.state);
                return { seq: next.state.seq, detail: patched, rows: next.rows };
            }
        }
        const next = nextWindow(state, rows, roomForRows(rest, frame));
        connection.watching.set(agentId, next.state);
        return { seq: next.state.seq, detail: rest, rows: next.rows };
    }

    /** What a guest's "Let it in?" names: its workspace's name, else its folder's (the id when neither is known), or null = the whole host. */
    #workspaceName(workspaceId: string | null): string | null {
        if (workspaceId === null) return null;
        const called = this.#api.workspaceName?.(workspaceId)?.trim();
        if (called) return called;
        const folder = this.#api.workspacePaths?.()[workspaceId];
        const name = folder ? folder.replace(/[/\\]+$/, '').split(/[/\\]/).pop() : undefined;
        return name || workspaceId;
    }

    /** A guest holds a link to ONE workspace; anything outside it is refused by name. */
    #guestScope(workspaceId: string, method: RemoteMethod, args: unknown[]): string | null {
        if (AGENT_SCOPED_METHODS.includes(method)) {
            const agentId = String(args[0] ?? '');
            if (this.#api.workspaceOfAgent(agentId) !== workspaceId) return `${agentId} is not in the workspace this link shares`;
        }
        if (WORKSPACE_SCOPED_METHODS.includes(method) && String(args[0] ?? '') !== workspaceId) return `${String(args[0])} is not the workspace this link shares`;
        if (method.startsWith('updates.')) return needsFullControl(this.#hostName);
        // THE WORKSTATION'S OWN (Tynn #688): its features (settings, processes, sites, services, flows, hosting, toolchain)
        // and its update state are the machine's, not the workspace this link shares.
        if (method === 'features.snapshot') return `the settings and the services of ${this.#hostName} are its own, not part of the workspace this link shares`;
        // The councils (Tynn #867) hold what agents of other workspaces proposed and voted.
        if ((COUNCILS_METHODS as readonly string[]).includes(method)) return `the councils are ${this.#hostName}'s own, not part of the workspace this link shares`;
        // The pins (Tynn #1611) are this host's person's own, from the agents of every workspace.
        if ((PINS_METHODS as readonly string[]).includes(method)) return `what is pinned on ${this.#hostName} is its own, not part of the workspace this link shares`;
        // What an account costs, its logs and the record of what was done (Tynn #883) are of all this host deploys; asking and changing are its person's.
        if ((DEPLOY_METHODS as readonly string[]).includes(method) && !WORKSPACE_SCOPED_METHODS.includes(method)) return `the accounts, costs, logs and record of the deployments of ${this.#hostName} are its own, not part of the workspace this link shares`;
        if ((MODEL_SERVERS_METHODS as readonly string[]).includes(method)) return `the model servers are ${this.#hostName}'s own, not part of the workspace this link shares`;
        // The workstation's roster: hibernating, waking or removing a workspace, or making one govern others.
        if (GUEST_ROSTER_METHODS.includes(method)) return needsFullControl(this.#hostName);
        // By terminal id: one the host places in this workspace, never another's or one it cannot place.
        if (GUEST_TERMINAL_ID_METHODS.includes(method)) {
            const terminalId = String(args[0] ?? '');
            if (this.#api.workspaceOfTerminal?.(terminalId) !== workspaceId) return `${terminalId} is not a terminal of the workspace this link shares`;
        }
        // A file to one of ITS agents, by id: an address the host would resolve across every workspace is not this link's.
        if (method === 'inbox.sendFile') {
            const to = String(args[0] ?? '');
            if (this.#api.workspaceOfAgent(to) !== workspaceId) return `${to} is not an agent of the workspace this link shares`;
        }
        // Naming an agent: only one of this workspace's.
        if (method === 'workspaces.setDefaultAgent' && typeof args[1] === 'string' && args[1] !== '' && this.#api.workspaceOfAgent(args[1]) !== workspaceId) return `${args[1]} is not in the workspace this link shares`;
        if (method === 'agents.setAccessAgents' && Array.isArray(args[1])) {
            const outside = args[1].find((id) => this.#api.workspaceOfAgent(String(id)) !== workspaceId);
            if (outside !== undefined) return `${String(outside)} is not in the workspace this link shares`;
        }
        return null;
    }

    /**
     * THE ONE THING A GUEST OF ONE WORKSPACE MAY ASK OF `features.act` (the owner, 2026-12-23): answer, put off or dismiss a
     * question of THAT workspace's agents. Which agent asked is read from this host's own Deck, by the question's id, never
     * from the copy the window sent. Everything else of it is the workstation's.
     */
    async #guestAnswer(connection: Connection, workspaceId: string, asked: unknown): Promise<string | null> {
        const action = (asked ?? {}) as { kind?: unknown; item?: { id?: unknown } | null; ids?: unknown };
        const stale = action.kind === 'deck.dismissStale';
        if (!stale && action.kind !== 'deck.answer' && action.kind !== 'deck.answerForm' && action.kind !== 'deck.dismiss') return needsFullControl(this.#hostName);
        const ids: readonly unknown[] = stale ? (Array.isArray(action.ids) ? action.ids : []) : [action.item?.id];
        const items = deckItemsOf(await this.#api.invoke('snapshot', [], this.#callContext(connection))) as ReadonlyArray<{ id?: unknown; source?: unknown; agentId?: unknown }>;
        const ours = (id: unknown): boolean => {
            const item = typeof id === 'string' ? items.find((i) => i.id === id) : undefined;
            return item?.source === 'agent-question' && typeof item.agentId === 'string' && this.#api.workspaceOfAgent(item.agentId) === workspaceId;
        };
        return ids.length > 0 && ids.every(ours) ? null : 'that is not a waiting question of an agent in the workspace this link shares';
    }

    /** Whether this answers a card that is the owner's alone. Whose it is, this host's own Deck says, never the copy that the window sent. */
    async #answersOwnersCard(connection: Connection, asked: unknown): Promise<boolean> {
        const ids = cardsOf(asked);
        if (ids.length === 0) return false;
        if (ids.some((id) => isOwnersCard({ id }))) return true;
        return (deckItemsOf(await this.#api.invoke('snapshot', [], this.#callContext(connection))) as ReadonlyArray<{ id?: unknown }>).some((item) => typeof item.id === 'string' && ids.includes(item.id) && isOwnersCard(item));
    }

    /** What only this machine's own window may do, in words. */
    #ownWindowOnly(): string {
        return `that can be done only in ${this.#hostName}'s own Genie window`;
    }

    /** Whether the host offers it. Watching starts with the whole ledger; patches follow (core/agent-push-wire.ts). */
    #watchLocalAgent(connection: Connection, agentId: string, on: boolean): boolean {
        const source = this.#api.localAgents;
        if (!source) return false;
        connection.agentPush ??= new AgentPush<LocalAgentDetail, unknown>({
            detailFor: (id) => source.detailFor(id),
            send: (id, payload, read) => this.#sendLocalAgent(connection, id, payload, read),
            mailOnce: () => supports(connection.negotiated, CAP_MAIL_ONCE),
            room: () => connection.content?.room !== false,
            failed: (error) => { console.warn(`[genie] an agent's detail could not be built for its window: ${error instanceof Error ? error.message : String(error)}`); },
            schedule: this.#schedule,
            now: this.#now,
        });
        this.#stopLocalAgents ??= source.onChanged((id) => { for (const c of this.#connections.values()) c.agentPush?.changed(id); });
        connection.agentPush.watch(agentId, on);
        return true;
    }

    /** A patch inline; a full ledger or a huge row through a blob the window reads, so no frame reaches the door's cap. */
    #sendLocalAgent(connection: Connection, agentId: string, payload: unknown, read: () => void): 'sent' | 'held' | 'no-room' | 'failed' {
        try {
            const content = this.#content(connection).jsonResult(payload, 'an agent detail', read);
            this.#send(connection, { kind: 'event', channel: LOCAL_EVENT_CHANNELS.agent, payload: { agentId, payload: content } });
            return content === payload ? 'sent' : 'held';
        } catch (error) {
            // Never asked for again from here: that was one endless call into itself, with the whole detail built each time (Tynn #1629).
            console.warn(`[genie] an agent's detail could not be held for its window: ${error instanceof Error ? error.message : String(error)}`);
            return error instanceof NoRoomError ? 'no-room' : 'failed';
        }
    }

    /** The snapshot to this machine's own windows: inline when it fits a frame, else a revision they re-read (Tynn #564). */
    #pushLocalSnapshot(snapshot: unknown): void {
        const windows = [...this.#connections.values()].filter((c) => c.auth !== null && c.local);
        if (windows.length === 0) return;
        const revision = ++this.#snapshotRevision;
        // Read once for every deck-only connection: the Deck, said only when it changed (Tynn #941, 2f-2).
        let deck: { items: readonly unknown[]; key: string } | null = null;
        for (const c of windows) {
            if (c.summaryOnly || c.remoteOnly || c.settingsOnly || c.registryOnly || c.frontdoorOnly) continue;
            if (c.deckOnly) {
                deck ??= (() => { const items = deckItemsOf(snapshot); return { items, key: JSON.stringify(items) }; })();
                if (deck.key !== c.deckSent) { c.deckSent = deck.key; this.#send(c, { kind: 'event', channel: LOCAL_EVENT_CHANNELS.deck, payload: { items: deck.items } }); }
                continue;
            }
            const own = this.#windowSnapshot(c, this.#withHostErrors(c, snapshot));
            const inline = Buffer.byteLength(JSON.stringify(own)) <= LOCAL_EVENT_MAX_BYTES;
            this.#send(c, { kind: 'event', channel: LOCAL_EVENT_CHANNELS.snapshot, payload: inline ? { revision, snapshot: own } : { revision } });
        }
    }

    /**
     * A window's own additions (its renderer notice; gate renderer-crash B3/B4) on its snapshot, and on no other connection's. Its
     * own Deck items (Tynn #1361) go before the host's, once the host has read its Deck.
     */
    #windowSnapshot(connection: Connection, snapshot: unknown): unknown {
        if (!connection.local || !snapshot || typeof snapshot !== 'object') return snapshot;
        const own = this.#localSnapshot?.(connection.id);
        if (!own) return snapshot;
        const { deckItems: mine, ...rest } = own, hosts = (snapshot as { deckItems?: unknown }).deckItems;
        return { ...(snapshot as Record<string, unknown>), ...rest, ...(Array.isArray(mine) && Array.isArray(hosts) ? { deckItems: [...(mine as unknown[]), ...(hosts as unknown[])] } : {}) };
    }

    /** The snapshot for one connection: what this host survived, the owner's cards only to the owner, and what agents asked Tynn for only to who may use the owner's Tynn. */
    #snapshotFor(connection: Connection, snapshot: unknown): unknown {
        const all = this.#withHostErrors(connection, snapshot), control = this.#control(connection), whole = control.isOwner ? all : withoutOwnersCards(all);
        return tynnUse(control) === 'none' ? withoutTynnCards(whole) : whole;
    }

    /**
     * WHAT THIS HOST SURVIVED (Tynn #1362), before its own Deck items, in the main window of whoever has full control of it, on
     * this computer or another. Nobody else is sent them, nor that there are any: not somebody with less, a phone, a window of
     * this computer that shows another machine, or a window from before this, which does not say in its hello that it knows them.
     */
    #withHostErrors(connection: Connection, snapshot: unknown): unknown {
        if (this.#hostErrors === undefined || connection.profile === 'mobile' || !supports(connection.negotiated, CAP_HOST_ERRORS) || !this.#fullControl(connection)) return snapshot;
        if (connection.local && connection.socket.preAuth?.window !== 'main') return snapshot;
        const hosts = (snapshot as { deckItems?: unknown } | null)?.deckItems;
        if (!Array.isArray(hosts)) return snapshot;
        const errors = this.#hostErrors(connection.local);
        return errors.length === 0 ? snapshot : { ...(snapshot as Record<string, unknown>), deckItems: [...errors, ...(hosts as unknown[])] };
    }

    #broadcast(channel: string, payload: unknown): void {
        if (channel === LOCAL_EVENT_CHANNELS.snapshot) return this.#pushLocalSnapshot(payload);
        for (const c of this.#connections.values()) {
            if (c.auth === null || c.stationLink) continue;
            // A deck-only connection hears the Deck and nothing else (Tynn #941, 2f-2); a summary-only one, the summary (#953).
            if (c.deckOnly) continue;
            if (c.frontdoorOnly || channel === LOCAL_EVENT_CHANNELS.frontdoor) {
                if (c.frontdoorOnly && channel === LOCAL_EVENT_CHANNELS.frontdoor) this.#send(c, { kind: 'event', channel, payload });
                continue;
            }
            if (c.registryOnly || channel === LOCAL_EVENT_CHANNELS.registry) {
                if (c.registryOnly && channel === LOCAL_EVENT_CHANNELS.registry) this.#send(c, { kind: 'event', channel, payload });
                continue;
            }
            if (c.settingsOnly || channel === LOCAL_EVENT_CHANNELS.settings) {
                if (c.settingsOnly && channel === LOCAL_EVENT_CHANNELS.settings) this.#send(c, { kind: 'event', channel, payload });
                continue;
            }
            if (c.remoteOnly || channel === LOCAL_EVENT_CHANNELS.remote) {
                if (c.remoteOnly && channel === LOCAL_EVENT_CHANNELS.remote) this.#send(c, { kind: 'event', channel, payload });
                continue;
            }
            if (c.summaryOnly || channel === LOCAL_EVENT_CHANNELS.summary) {
                if (c.summaryOnly && channel === LOCAL_EVENT_CHANNELS.summary) this.#send(c, { kind: 'event', channel, payload });
                continue;
            }
            // A Tynn-tab signal goes to the window that follows that kind and workspace, here or on another of the owner's computers, and to no other.
            if (channel === LOCAL_EVENT_CHANNELS.tynn) {
                const e = payload as TynnWatchEvent;
                if ([...c.tynnWatches.values()].some((w) => w.kind === e.kind && w.workspaceId === e.workspaceId) && tynnUse(this.#control(c)) !== 'none') this.#send(c, { kind: 'event', channel: c.local ? channel : TYNN_EVENT, payload });
                continue;
            }
            if (c.local ? !LOCAL_EVENTS.has(channel) : LOCAL_EVENTS.has(channel)) continue;
            // That the accounts changed (Tynn #1285): asked as it is sent, for whoever may read them now, and for no other.
            if (channel === ACCOUNTS_EVENT && !this.#hearsOfAccounts(c)) continue;
            if (channel === LOCAL_EVENT_CHANNELS.files) {
                const push = c.filesViews?.event(payload as FilesHubEvent);
                if (push) this.#send(c, { kind: 'event', channel, payload: push });
                continue;
            }
            if (channel === LOCAL_EVENT_CHANNELS.activity && c.activityViews.size === 0) continue;
            if (channel === 'features' && this.#api.ownsFeatures && !c.local) {
                // Each admitted reader gets its own retained view, coalesced; no other caller's form/query is broadcast.
                if (!c.auth.isOwner && c.auth.workspaceId !== null) continue;
                this.#pushFeatures(c); continue;
            }
            let out: unknown = channel === 'features' ? this.#featuresFor(c, payload) : channel === 'snapshot' ? this.#snapshotFor(c, payload) : payload;
            // Every non-owner, whatever its scope, through ONE deny-by-default filter (pairing vs share link, H2).
            if (!c.auth.isOwner) out = this.#forNonOwner(c, channel, out, c.auth.workspaceId);
            if (out !== NOT_SENT && c.profile === 'mobile') out = this.#forPhone(c, channel, out);
            else if (out !== NOT_SENT && channel.startsWith('agent:') && this.#windowed(c)) out = this.#forWatcher(c, channel, out);
            if (out === NOT_SENT) continue;
            // THE GUARD (P4 family 11): a frame over the door's cap ends a window's whole connection, so a local event that
            // large is dropped and said, never sent. Local events are signals; content crosses through a read.
            // Another device the same (Tynn #579): the whole features snapshot only when it fits, else a revision it reads.
            if (!c.local && channel === 'features' && Buffer.byteLength(JSON.stringify(out)) > this.#frameBytes(c) - 4 * 1024) out = { revision: ++this.#featuresRevision };
            // The agents and workspaces the same (Tynn #1260), to one that can read them in parts: dropped, its list stood still and nothing said so.
            if (!c.local && channel === 'snapshot' && supports(c.negotiated, CAP_ANSWER_PARTS) && Buffer.byteLength(JSON.stringify(out)) > this.#frameBytes(c) - 4 * 1024) out = { revision: ++this.#snapshotRevision };
            if (c.local && Buffer.byteLength(JSON.stringify(out)) > LOCAL_EVENT_MAX_BYTES) {
                console.warn(`[genie] the local event ${channel} was too large to send and was dropped`);
                continue;
            }
            this.#send(c, { kind: 'event', channel, payload: out });
        }
    }

    /** Its own features, read for this connection and as it stands when they are there; several asked for at once are one. */
    #pushFeatures(c: Connection): void {
        let push = this.#featurePushes.get(c.id);
        if (!push) {
            push = new LatestPush({ build: () => this.#api.invoke('features.snapshot', [], this.#callContext(c)), deliver: value => {
                if (this.#connections.get(c.id) !== c || c.auth === null) return;
                let answer = this.#featuresFor(c, value);
                if (!c.auth.isOwner) answer = this.#forNonOwner(c, 'features', answer, c.auth.workspaceId);
                if (answer !== NOT_SENT && c.profile === 'mobile') answer = this.#forPhone(c, 'features', answer);
                if (answer !== NOT_SENT) {
                    const payload = Buffer.byteLength(JSON.stringify(answer)) > this.#frameBytes(c) - 4 * 1024
                        ? { revision: ++this.#featuresRevision } : answer;
                    this.#send(c, { kind: 'event', channel: 'features', payload });
                }
            } });
            this.#featurePushes.set(c.id, push);
        }
        push.request();
    }

    /** The host's features for another device: no pair request (but see `#answersHere`), and for one that may only look nothing that is there to be pressed. */
    #featuresFor(c: Connection, value: unknown): unknown {
        const bare = this.#tynnOf(c, withPairRequests(value, this.#answersHere(c)));
        return !c.local && (this.#locked || !this.#fullControl(c)) ? withoutToolOffers(bare) : bare;
    }

    /** Features for somebody who may not use the owner's Tynn say nothing of it. */
    #tynnOf(c: Connection, features: unknown): unknown { return tynnUse(this.#control(c)) === 'none' ? withoutOwnersTynn(features) : features; }

    /** Who may press has changed (View, the lock): what they are shown of the features goes with it. */
    #mayPressChanged(label: string | null): void {
        if (!this.#api.ownsFeatures) return;
        for (const c of this.#connections.values()) if (c.auth !== null && !c.local && !c.stationLink && !c.deckOnly && c.auth.workspaceId === null && c.profile !== 'mobile' && c.companion === null && (label === null || c.auth.label === label)) this.#pushFeatures(c);
    }

    /**
     * WHAT A NON-OWNER RECEIVES (SECURITY, pairing vs share link H2). A guest of one workspace: #forGuest. A guest of the
     * whole workstation (a Tynn link with `host:all`) hears every workspace — the snapshot, agents, activity, terminals —
     * and the host's features WITHOUT the remote section's secrets (the live PIN, paired devices, local links,
     * connections), exactly as its `features.snapshot` call is answered (genie#872). With full control it hears the host's
     * update too, which it may act on; any channel not classified here is not sent.
     */
    #forNonOwner(connection: Connection, channel: string, payload: unknown, workspaceId: string | null): unknown {
        if (workspaceId !== null) return this.#forGuest(channel, payload, workspaceId);
        if (channel === 'features') return withoutRemoteSecrets(payload);
        if (channel === 'updates') return this.#fullControl(connection) ? payload : NOT_SENT;
        // That the accounts changed (Tynn #1285): who may read them was asked before (#hearsOfAccounts).
        if (channel === ACCOUNTS_EVENT) return payload;
        if (channel === 'snapshot' || channel === 'activity' || channel === 'terminal-data' || channel === 'terminal-exit' || channel === TYPING_EVENT || channel.startsWith('agent:')) return payload;
        // That the activity history (Tynn #1139) or the councils (Tynn #867) changed: a signal with no rows; the read answers this guest its own.
        if (channel === ACTIVITY_LOG_EVENT || channel === COUNCILS_EVENT || channel === PINS_EVENT || channel === MODEL_SERVERS_EVENT) return payload;
        // That a review went on (Tynn #520): of which workspace, and no more.
        if (channel === COMPLIANCE_EVENT || channel === DEPLOY_EVENT) return payload;
        return NOT_SENT;
    }

    /**
     * WHAT A GUEST RECEIVES (beta.33 item 26, SECURITY — builder-lanes, 2026-10-20: every push but the snapshot went to every
     * connection, another workspace's agent ledgers and terminal output included). Deny by default: only a push that is
     * placed in the guest's workspace by the same rule its requests are — its snapshot filtered, its own agents' details,
     * its own terminals' output and exit. The host's features and update state, and any channel not classified here, are
     * not sent to a guest at all.
     */
    #forGuest(channel: string, payload: unknown, workspaceId: string): unknown {
        if (channel === 'snapshot') return filterSnapshotForWorkspace(payload as Parameters<typeof filterSnapshotForWorkspace>[0], workspaceId);
        if (channel.startsWith('agent:')) return this.#api.workspaceOfAgent(channel.slice('agent:'.length)) === workspaceId ? payload : NOT_SENT;
        // An agent's activity feed (the Dashboard's lanes), or what someone is typing to it (Tynn #730): only for an agent of the guest's workspace.
        if (channel === 'activity' || channel === TYPING_EVENT) {
            const agentId = (payload as { agentId?: unknown } | null)?.agentId;
            return typeof agentId === 'string' && this.#api.workspaceOfAgent(agentId) === workspaceId ? payload : NOT_SENT;
        }
        if (channel === 'terminal-data' || channel === 'terminal-exit') {
            const id = (payload as { id?: unknown } | null)?.id;
            return typeof id === 'string' && this.#api.workspaceOfTerminal?.(id) === workspaceId ? payload : NOT_SENT;
        }
        // That the activity history changed (Tynn #1139): a signal with no rows; its read answers only this workspace's.
        if (channel === ACTIVITY_LOG_EVENT) return payload;
        // A review of its own workspace went on (Tynn #520).
        if (channel === COMPLIANCE_EVENT || channel === DEPLOY_EVENT) return (payload as { workspaceId?: unknown } | null)?.workspaceId === workspaceId ? payload : NOT_SENT;
        return NOT_SENT;
    }
}
