import type { ApprovalAnswered } from '../core/approval-answering.js';
import type { Acted, DeployAnswer, DeployBridge, PageReply } from '../core/deploy-page.js';
import type { AnswerReply, GuidesReply, RecordReply, ReportReply, ReviewsReply, RunReply, ScopeReply } from '../core/compliance-view.js';
import type { AppMcpView } from '../core/app-mcp.js';
import type { ActivityFeed } from '../core/activity-feed.js';
import type { ActivityCleared } from '../core/activity-log.js';
import { SHARED_SITES_EVENT, type SharedSitesAnswer } from '../core/shared-sites.js';
import { hasFullControl } from '../core/full-control.js';
import { fillDeferredVisuals, type VisualPartAnswer, type VisualPostOnWire } from '../core/question-visual-parts.js';
import { localTerminalClient } from './local-terminal-client.js';
import type { Headroom } from '../core/headroom.js';
import type { CrashReportAnswer } from './components/SafeModeBanner.js';
import type { RepoListing } from '../core/github.js';
import type { TynnWatchEvent, TynnWatchKind } from '../core/local-tynn-watch.js';
import { LOCAL_FRAME_LIMIT_BYTES } from '../core/local-frame.js';
import type { AgentPushPayload } from '../core/agent-push-wire.js';
import { ACCOUNTS_EVENT, ACTIVITY_LOG_EVENT, BATON_EVENT, COMPANION_EVENT, COMPLIANCE_EVENT, COUNCILS_EVENT, DEPLOY_EVENT, LOCAL_EVENTS, PINS_EVENT, TYNN_EVENT, TYPING_EVENT, parseMessage, type BatonEvent, type ResultCode, type CompanionEvent, type ComplianceEvent, type DeployEvent, type AuthRequest, type ClientTransport, type ControlMethod, type RemoteMethod, type WireMessage } from '../core/remote-protocol.js';
import { NO_FILES, type AgentDetail, type CloneOffersReply, type GenieBridge, type GenieSnapshot, type SignInResult, type UpdateState } from './bridge.js';
import { EMPTY_FEATURES, type FeatureAction, type FeatureData } from './features.js';
import { FRAME_TOO_LARGE, isFeaturesRevision } from '../core/remote-frame.js';
import { joinParts, partsRef } from '../core/answer-parts.js';
import type { OlderAsk, OlderReply } from '../core/older-chat.js';
import { mailOf, withMail } from '../core/mail-once.js';
import { RemoteAgents, TOO_LARGE_FROM_THERE } from './remote-agents.js';
import { deckActionForWire } from '../core/deck-answer-wire.js';
import { bytesToBase64 } from '../core/mobile.js';
import { CONTROL_NEEDED, controlWords, nobodyDrives } from '../core/remote.js';
import { refusalSkew, shownBuild, welcomeSkew, type HostSkew } from '../core/host-version.js';
import { UPDATED_ON_TYNN, CAP_AGENT_WINDOW, CAP_ANSWER_PARTS, CAP_SEND_ID, capability, hostUpdate, negotiate, offerOf, remoteOffer, supports, type HostUpdateAnswer, type HostUpdateView, type Negotiated, type ProtocolOffer } from '../core/protocol-version.js';
import { CAP_HOST_ERRORS } from '../core/host-errors.js';
import { CAP_ELEVATION_PROMPT, CAP_IDENTITY_PROMPT, ELEVATION_ANSWER_METHOD, ELEVATION_EVENT, elevationPromptEvent } from '../core/elevation.js';
import { UPLOAD_CHUNK_BYTES, WindowReceiver, type WindowCursor, type WindowRows } from '../core/mobile-wire.js';
import type { TimedEvent } from '../core/stream-view.js';
import type { BlobClient, BlobInfo, BlobChunk } from '../core/local-blobs.js';
import type { AttachmentReply } from '../core/thread-store.js';
import { verifiedBlobClient } from './blob-reader.js';
import type { LocalUploadClient, LocalUploadInfo, PageClient, MetadataPage } from '../core/local-content.js';
import { heldLimiter, localPageClient, localUploadClient } from './local-content-client.js';
import { measureAgentRead, measureAgentReadAsync } from '../core/agent-read-timing.js';
import { filesContentReader, localFilesClient } from './local-files-client.js';
import { localFilesWatchClient } from './local-files-watch-client.js';
import { localDraftsClient } from './local-drafts-client.js';
import { localArtboardClient } from './local-artboard-client.js';
import { deviceChannels } from './device-channels.js';
import type { DisplayPost } from '../core/artboard.js';
import type { QuestionMedia } from '../core/question-media.js';
import type { SavePreview, SaveResult } from '../core/workspace-save.js';
import { readTypingEvent } from '../core/typing-mirror.js';
import { onlyLook } from '../core/only-look.js';
import type { LockedOut } from '../core/machine-lock.js';
import type { AccountKeyRequest, KeepKeyResult } from '../core/account-key.js';
import type { AccountsSnapshot } from '../core/accounts-view.js';
import type { CouncilAnswer, CouncilsView, ProposalView } from '../core/council-page.js';
import type { PinAnswer, PinsView } from '../core/pins.js';
import type { AccountsAction, AccountsActResult } from '../core/account-settings.js';
import type { SoundCues } from '../core/sound-cues.js';

/**
 * THE REMOTE BRIDGE (§6.8) — a GenieBridge over a transport to another machine's RemoteHost.
 *
 * The App does not know it is remote except through `state()`: the host's name for the loud
 * `● REMOTE — <host>` badge, who is driving, whether this screen holds the baton, the lock, and the
 * LAST REFUSAL — the bridge's void methods (openAgent, prompt…) have nowhere else to put a host's
 * "take the baton". Events from the host are the bridge's subscriptions; nothing is polled.
 */

/** How long an older host may say its agents work without a word of the list, before the list is asked for (Tynn #1260). */
const LIST_QUIET_MS = 30_000;
/** An agent's detail that could not be read is asked for again after so long, the last of these from then on (Tynn #1629). */
const ASK_WHOLE_MS: readonly number[] = [0, 1_000, 5_000, 30_000];

export interface RemoteState {
    readonly connected: boolean;
    readonly host: string | null;
    readonly isOwner: boolean;
    readonly workspaceId: string | null;
    /** The host's word that this window may only read (Tynn #688); absent/false = it may act (an older host says nothing). */
    readonly readonly?: boolean;
    readonly driver: string | null;
    readonly driving: boolean;
    readonly locked: boolean;
    readonly lastRefusal: string | null;
    /** The machine is locked and lets this device in again once it is unlocked (Tynn #1351); said with why, and where. */
    readonly lockedOut?: LockedOut | null;
    /** The last refusal was for lack of the baton: the window offers Take control beside it (Tynn #529). */
    readonly needsBaton?: boolean;
    /** Who took control from this window, until it drives again (Tynn #529); `null` otherwise. */
    readonly batonLostTo?: string | null;
    /** Minted on a PIN pairing — the client keeps it for next time. */
    readonly token: string | null;
    /** The PIN was right and the host's screen asks "Pair this device?" until `expiresAt` (q_8c07b142); `null` otherwise. */
    readonly pairing?: { readonly expiresAt: number; readonly guest?: true } | null;
    /** The person at the host set this person to watch only (Tynn #732): no baton, every change refused there. */
    readonly viewOnly?: boolean;
    /** The build the host said in its welcome (P10.1e); absent/`null` = it said none. */
    readonly hostBuild?: string | null;
    /** The host runs a Genie older than this client needs (Tynn #651); the link was closed for it. */
    readonly skew?: HostSkew | null;
    /**
     * What this client and the host agreed (Tynn #894): the schema both speak and only the capabilities both said. Absent
     * until the welcome; `null` outside the support window. A feature the host lacks is read here (`supports`).
     */
    readonly protocol?: Negotiated | null;
    /** The host's version against this client's (Tynn #894): on the welcome, and again on `checkHost`. */
    readonly hostUpdate?: HostUpdateView | null;
    /** `false`: outside the support window; the link stays open UPDATE-ONLY (`checkHost`, `requestHostUpdate`). */
    readonly compatible?: boolean;
}

export interface RemoteClient {
    /** Local connection resources, not yet consumed by a family bridge. */
    readonly blobs?: BlobClient;
    readonly uploads?: LocalUploadClient;
    readonly pages?: PageClient;
    /** Only a local-auth client offers these partial groups, composed with native window ports by pageBridge. */
    readonly localOwner?: import('./bridge.js').LocalOwnerBridge;
    /** Only a local-auth client: an agent's patches, for the agents this window's views show (Tynn #564). */
    readonly agentWire?: (agentId: string, onPayload: (payload: AgentPushPayload<Omit<AgentDetail, 'rows'>, TimedEvent>) => void) => () => void;
    /** Share links on the host this client is connected to (Tynn #587): that host makes them, for itself. */
    readonly shares: NonNullable<import('./relay-transport.js').TynnNetworkBridge['shares']>;
    readonly bridge: GenieBridge;
    readonly ready: Promise<{ ok: true } | { ok: false; reason: string; skew?: HostSkew }>;
    state(): RemoteState;
    onState(listener: (state: RemoteState) => void): () => void;
    /** `force`: Take control from whoever drives (Tynn #529); without it, a take never takes control from someone driving. */
    takeBaton(options?: { force?: boolean }): Promise<{ ok: true } | { ok: false; reason: string }>;
    releaseBaton(): Promise<void>;
    /**
     * Ask the host to update (Tynn #894; the owner, 2026-11-18: the client triggers host updates). Works outside the support
     * window too. Never takes the baton: in conference mode it is any owner device's to ask.
     */
    requestHostUpdate(): Promise<{ ok: true; value: HostUpdateAnswer } | { ok: false; reason: string }>;
    /** Read the host's version and window again, at any time while linked; `hostUpdate` in the state follows. */
    checkHost(): Promise<HostUpdateView>;
    /** The person has read the last refusal. */
    clearRefusal(): void;
    refreshBaton(): Promise<void>;
    lock(): Promise<{ ok: true } | { ok: false; reason: string }>;
    unlock(): Promise<{ ok: true } | { ok: false; reason: string }>;
    close(): void;
}

type Result = { ok: true; value: unknown } | { ok: false; reason: string; code?: ResultCode; /** It went out and its answer never came: what became of it is not known (Tynn #1718). */ lost?: true };
/** A refusal as an error, which still says when the answer was lost. */
const failure = (r: { readonly reason: string; readonly lost?: true }): Error => Object.assign(new Error(r.reason), r.lost ? { lost: true as const } : {});

/** What the browser says of the machine whose sites it shows (Tynn #1261): its name, and why it opens none. */
export interface BrowseAbout {
    readonly machine?: string;
    readonly notice?: string;
    readonly newWindow?: boolean;
}

/**
 * What this machine lends a remote window. `browse`: Genie's browser on THIS machine, which main points at the host's
 * sites over the window's own relay connection (browser rebuild step 4) — given only where main can (a Tynn relay
 * window); the host's site names ride along for the address bar.
 */
export interface RemoteOptions {
    /** `about`: that machine's name, and why none of its sites opens, for the browser to show (Tynn #1261). */
    readonly browse?: (address: string | undefined, hosts: readonly string[], about?: BrowseAbout) => Promise<{ ok: true } | { ok: false; error: string }>;
    /** The host's sites this window may open, and why none, said at once and on every change: the browser's picker (Tynn #1078). */
    readonly browseSites?: (hosts: readonly string[], notice: string | null) => void;
    /**
     * A PHONE (genie#1346): hello as `mobile`, so the host sends the snapshot and the agents this screen watches — as a
     * window of the ledger, then patches — and never terminal bytes. Files read through the host and upload in chunks; a
     * prompt's photos cross as chunks too.
     */
    readonly profile?: 'mobile';
    /** The phone's agent windows, kept ACROSS connections so the next one resumes from a cursor (`AgentWindows`). */
    readonly windows?: AgentWindows;
    /**
     * A WINDOW THAT DRIVES (Tynn #529): take the baton the moment the host welcomes it, so a client connecting to its host
     * has full control with no extra step. Someone else driving is never taken from silently: the window is told who.
     */
    readonly drive?: boolean;
    /**
     * A TAKE OVER WINDOW (Tynn #529 part A): the ticket the driving window's Take over was answered with. This connection
     * types into that one terminal while that window drives, and is told why when it may not any more. Never `drive`.
     */
    readonly companion?: string;
    /**
     * THE OLDEST HOST BUILD THIS CLIENT CAN DRIVE (Tynn #651; core/host-version.ts). A welcome from an older host, or one
     * that says no build, is not a connection: `ready` says the skew and the link closes, before anything is asked of a
     * host that cannot answer it. A call it refuses as "not a bridge method" is the same skew. Absent = any host, as before.
     */
    readonly minBuild?: string;
    /** This client's offer (Tynn #894); absent = this build's (`remoteOffer('client')`). Tests set it to move the window. */
    readonly protocol?: ProtocolOffer;
    /**
     * THIS CLIENT SHOWS GENIE'S PASSWORD PROMPT (Tynn #973): it says so in its hello (CAP_ELEVATION_PROMPT), and the host
     * asks it, and only it, for the administrator password of an elevated step it clicked. The main window and a window
     * driving another machine; never a phone or the question window. The same windows are shown the errors the host survived
     * (CAP_HOST_ERRORS, Tynn #1362).
     */
    readonly elevationPrompt?: true;
}

/** How a call an older host does not know is refused here (Tynn #894). */
const OLDER_GENIE = ' runs an older Genie that cannot do this yet; update it';

/**
 * WHAT THE PHONE HOLDS OF EACH AGENT IT HAS WATCHED (genie#1346): its ledger window, outliving any one connection — a
 * socket that dropped (the phone slept, it changed networks) is replaced by a new one that asks the host only for what
 * came after the cursor.
 */
export class AgentWindows {
    readonly #receivers = new Map<string, WindowReceiver<TimedEvent>>();
    /** The mail held of each agent (Tynn #1718, core/mail-once.ts). */
    readonly mail = new Map<string, ReturnType<typeof mailOf>>();

    receiver(agentId: string): WindowReceiver<TimedEvent> {
        let r = this.#receivers.get(agentId);
        if (!r) { r = new WindowReceiver<TimedEvent>(); this.#receivers.set(agentId, r); }
        return r;
    }

    cursor(agentId: string): WindowCursor | null {
        return this.#receivers.get(agentId)?.cursor() ?? null;
    }

    /** How the last push for an agent was based (`null` whole, a number a patch, `'resume'` a cursor). */
    lastBase(agentId: string): WindowRows<TimedEvent>['base'] | undefined {
        return this.#receivers.get(agentId)?.lastBase();
    }
}

/** One push to a phone for one agent: its detail without rows, and the rows as a window patch. */
interface PhonePush {
    readonly seq: number;
    readonly detail: Omit<AgentDetail, 'rows'> | null;
    readonly rows: WindowRows<TimedEvent>;
}

export function connectRemote(transport: ClientTransport, auth: AuthRequest, label: string, options: RemoteOptions = {}): RemoteClient {
    let terminalClient: ReturnType<typeof localTerminalClient> | undefined;
    let filesWatches: ReturnType<typeof localFilesWatchClient> | undefined;
    let state: RemoteState = { connected: false, host: null, isOwner: false, workspaceId: null, driver: null, driving: false, locked: false, lastRefusal: null, needsBaton: false, batonLostTo: null, token: null, pairing: null };
    const stateListeners = new Set<(s: RemoteState) => void>();
    const setState = (patch: Partial<RemoteState>) => {
        state = { ...state, ...patch };
        for (const l of stateListeners) l(state);
    };

    const pending = new Map<number, (r: Result) => void>();
    /** Which method each pending call asked: an older host's bare refusal names the method, never the id (Tynn #894). */
    const pendingMethods = new Map<number, string>();
    let nextId = 0;
    const offer = options.protocol ?? remoteOffer('client', null, options.elevationPrompt ? [capability(CAP_ELEVATION_PROMPT, 1), capability(CAP_IDENTITY_PROMPT, 1), capability(CAP_HOST_ERRORS, 1)] : []);
    let closed = false;
    const events = new Map<string, Set<(payload: unknown) => void>>();
    const on = (channel: string, listener: (payload: unknown) => void): (() => void) => {
        const set = events.get(channel) ?? new Set();
        set.add(listener);
        events.set(channel, set);
        return () => { set.delete(listener); };
    };

    let resolveReady: (r: { ok: true } | { ok: false; reason: string; skew?: HostSkew }) => void = () => {};
    const ready = new Promise<{ ok: true } | { ok: false; reason: string; skew?: HostSkew }>((r) => { resolveReady = r; });
    /** The host is older than `minBuild`: said, and the link closed (Tynn #651). Never the host's protocol words. */
    const skewed = (skew: HostSkew): void => {
        const reason = skew.build === null ? 'that machine runs an older Genie' : `that machine runs Genie ${skew.build}`;
        if (!state.connected) resolveReady({ ok: false, reason, skew });
        setState({ skew });
        transport.close();
    };

    transport.onMessage((text) => {
        const parsed = parseMessage(text);
        if (!parsed.ok) return;
        const m: WireMessage = parsed.message;
        switch (m.kind) {
            case 'welcome': {
                const hostBuild = typeof m.build === 'string' ? m.build : null;
                // An older host than this client needs is not a connection (Tynn #651): nothing is asked of it.
                const tooOld = options.minBuild !== undefined ? welcomeSkew(m, options.minBuild) : null;
                if (tooOld) { setState({ hostBuild }); skewed(tooOld); return; }
                /*
                 * TWO-WAY VERSIONS (Tynn #894): the same negotiation the host ran, and what the host's version means here.
                 * Outside the fixed window (either side's word) this is not a connection, said with both schemas; the link
                 * stays open UPDATE-ONLY, so the person can still trigger the host's update. Nothing else is asked of it.
                 */
                const hostOffer = offerOf(m);
                const agreed = negotiate(offer, hostOffer);
                const view = hostUpdate(offer, hostOffer);
                if (!agreed.ok || m.compatible === false) {
                    const why = !agreed.ok ? `${m.host}: ${agreed.reason}` : typeof m.reason === 'string' ? m.reason : `${m.host} is outside this Genie's support window`;
                    const reason = view.onTynn ? `${why}. ${UPDATED_ON_TYNN}` : why;
                    setState({ host: m.host, isOwner: m.isOwner, workspaceId: m.workspaceId, readonly: m.readonly === true, viewOnly: m.viewOnly === true, hostBuild, lastRefusal: reason, protocol: null, compatible: false, hostUpdate: { ...view, compatible: false } });
                    resolveReady({ ok: false, reason });
                    return;
                }
                setState({ protocol: agreed.negotiated, compatible: true, hostUpdate: view, connected: true, host: m.host, isOwner: m.isOwner, workspaceId: m.workspaceId, readonly: m.readonly === true, viewOnly: m.viewOnly === true, token: m.token ?? null, pairing: null, hostBuild, skew: null });
                resolveReady({ ok: true });
                void sayShared();
                // A window that drives hears who drives, and drives at once (Tynn #529). Others ask nothing more than before.
                if (options.drive === true && options.companion === undefined && auth.kind !== 'local') {
                    void call('baton.watch');
                    // On view only (Tynn #732) the host refuses the baton: it is not asked for.
                    if (m.viewOnly !== true) void control('baton.take');
                } else if (phone && options.companion === undefined) {
                    // A phone does not drive by itself, and is told all the same, so what it shows of blocked changes is so now (Tynn #1355).
                    void call('baton.watch').then(refreshBaton);
                }
                return;
            }
            case 'pairing':
                setState({ pairing: { expiresAt: m.expiresAt, ...(m.guest === true ? { guest: true as const } : {}), ...(m.nobodyThere === true ? { nobodyThere: true as const } : {}) } });
                return;
            case 'refused': {
                // A call the host does not know: an older host than this client needs, said as such (Tynn #651).
                const unknown = options.minBuild !== undefined ? refusalSkew(m.reason) : null;
                if (unknown) { skewed({ build: state.hostBuild ? shownBuild(state.hostBuild) : null, method: unknown.method }); return; }
                /*
                 * AN OLDER HOST'S BARE REFUSAL (Tynn #894): a host from before protocol 2 refuses a method it does not know
                 * without the call's id. The calls that asked that method are settled with it, so nothing hangs; the link
                 * stays, since every other method still works.
                 */
                const lacked = state.connected ? refusalSkew(m.reason) : null;
                if (lacked) {
                    for (const [id, method] of [...pendingMethods]) {
                        if (method !== lacked.method) continue;
                        const waiter = pending.get(id);
                        pending.delete(id);
                        pendingMethods.delete(id);
                        waiter?.({ ok: false, reason: `${state.host ?? 'the host'}${OLDER_GENIE}`, code: 'unsupported' });
                    }
                    return;
                }
                if (state.pairing) setState({ pairing: null });
                // Only a device that is paired comes in again by itself: one that typed a PIN is told the words, and stays at the form.
                if (m.code === 'locked' && (state.connected || auth.kind !== 'pin')) setState({ lockedOut: { reason: m.reason, url: m.unlockAt ?? null } });
                if (!state.connected) resolveReady({ ok: false, reason: m.reason });
                else setState({ lastRefusal: m.reason });
                return;
            }
            case 'result': {
                const waiter = pending.get(m.id);
                pending.delete(m.id);
                pendingMethods.delete(m.id);
                waiter?.(m.ok ? { ok: true, value: m.value } : { ok: false, reason: m.reason, ...(m.code ? { code: m.code } : {}) });
                return;
            }
            case 'event':
                for (const l of events.get(m.channel) ?? []) l(m.payload);
                return;
            default:
                return;
        }
    });
    transport.onClose(() => {
        closed = true;
        filesWatches?.dispose();
        terminalClient?.dispose();
        // A refused handshake arrives as a close with no welcome and no refused frame: say so, once.
        if (!state.connected) resolveReady({ ok: false, reason: 'the connection closed before the host answered — wrong address, or the host is not listening' });
        setState({ connected: false, driving: false });
        for (const waiter of pending.values()) waiter({ ok: false, reason: 'the connection closed', lost: true });
        pending.clear();
        pendingMethods.clear();
    });

    transport.send(JSON.stringify({ kind: 'hello', auth, label, ...(options.profile ? { profile: options.profile } : {}), ...(options.companion ? { companion: options.companion } : {}), ...(offer.track ? { track: offer.track } : {}), ...(offer.build ? { build: offer.build } : {}), schema: offer.schema, minSchema: offer.minSchema, capabilities: offer.capabilities }));

    /** A refusal for the person to see; one for lack of the baton says Take control is what it needs. */
    const refused = (reason: string): void => setState({ lastRefusal: reason, needsBaton: reason.endsWith(CONTROL_NEEDED) });
    const callOnce = (method: RemoteMethod | ControlMethod, ...args: unknown[]): Promise<Result> =>
        new Promise<Result>((resolve) => {
            // A closed transport may silently drop writes. Never leave a new call waiting on it (#636).
            if (closed) { resolve({ ok: false, reason: 'the connection closed' }); return; }
            const id = ++nextId;
            const frame = JSON.stringify({ kind: 'call', id, method, args });
            pending.set(id, resolve);
            pendingMethods.set(id, method);
            try { transport.send(frame); }
            catch (error) {
                pending.delete(id);
                pendingMethods.delete(id);
                // Delivery is uncertain: refuse this request, never replay it. Reads still reject in read() below.
                try { console.error(`[remote] Could not send ${method}.`, error); } catch { /* Reporting must not reject the call. */ }
                resolve({ ok: false, reason: 'the connection closed', lost: true });
            }
        });
    /** An answer larger than a frame comes as its parts (Tynn #1260), read here: whoever called has the answer. */
    const whole = async (r: Result): Promise<Result> => {
        const parts = r.ok && supports(state.protocol, CAP_ANSWER_PARTS) ? partsRef(r.value) : null;
        if (parts === null) return r;
        try {
            return { ok: true, value: await joinParts(parts.count, async (index) => {
                const part = await callOnce('answer.part', parts.id, index);
                if (!part.ok) throw new Error(part.reason);
                return String(part.value);
            }) };
        } catch (error) { return { ok: false, reason: error instanceof Error ? error.message : String(error) }; }
    };
    /**
     * NOBODY HAS CONTROL, AND THIS WINDOW MAY (Tynn #1728). One that came while another computer was driving was refused control then, and
     * nothing gave it when that computer left: every message was refused. What the person does takes it, and is done. Not taken at the
     * moment the other one leaves: that may be a link that is back in a second. The host did nothing of what it refused, so nothing is done twice.
     */
    const mayTake = (method: string): boolean => (options.drive === true || options.profile === 'mobile') && options.companion === undefined && auth.kind !== 'local'
        && state.viewOnly !== true && state.readonly !== true && method !== 'terminals.resize'; // a layout's, not a person's
    const call = async (method: RemoteMethod | ControlMethod, ...args: unknown[]): Promise<Result> => {
        let r = await callOnce(method, ...args).then(whole);
        if (!r.ok && nobodyDrives(r.reason) && mayTake(method)) {
            const took = await callOnce('baton.take');
            r = await callOnce(method, ...args).then(whole);
            if (took.ok) { if (state.needsBaton) setState({ lastRefusal: null, needsBaton: false }); void refreshBaton(); }
        }
        if (r.ok || controlWords(r.reason) === r.reason) return r;
        // Every write refused for lack of control is kept, whatever path asked: no dead click (Tynn #529).
        const said = { ...r, reason: controlWords(r.reason) };
        refused(said.reason);
        return said;
    };

    /** A read: the host's value, or a rejection with its reason. */
    const read = async <T>(method: RemoteMethod | ControlMethod, ...args: unknown[]): Promise<T> => {
        const r = await call(method, ...args);
        if (!r.ok) throw failure(r);
        return r.value as T;
    };
    /** A void write: a refusal has nowhere to go but the state. */
    const fire = (method: RemoteMethod, ...args: unknown[]): void => {
        void call(method, ...args).then((r) => { if (!r.ok) refused(r.reason); });
    };
    /** A write whose answer is itself an ok/reason shape: the host's refusal takes that shape. */
    const answer = async <T extends { ok: boolean }>(method: RemoteMethod, ...args: unknown[]): Promise<T | { ok: false; reason: string; lost?: true }> => {
        const r = await call(method, ...args);
        return r.ok ? (r.value as T) : { ok: false, reason: r.reason, ...(r.lost ? { lost: true as const } : {}) };
    };

    /** The sites the link shares (Tynn #1261); a machine whose Genie does not know the question is named as the one to update. */
    const readSharedSites = async (): Promise<SharedSitesAnswer & { readonly tooOld?: true }> => {
        const r = await call('sites.shared');
        if (r.ok) return r.value as SharedSitesAnswer;
        if (r.code === 'unsupported') return { sites: [], refusal: `The Genie on ${state.host ?? 'that machine'} needs the update before its sites open here.`, tooOld: true };
        throw new Error(r.reason);
    };

    /**
     * THIS MACHINE'S SITES, FOR THE BROWSER'S PICKER (Tynn #1078). With full control they are in the host's features, which
     * this window reads and hears anyway; a guest's are asked for (`sites.shared`). Said once for each change.
     */
    let saidSites = '';
    const saySites = (hosts: readonly string[], notice: string | null): void => {
        const said = JSON.stringify([hosts, notice]);
        if (said === saidSites) return;
        saidSites = said;
        options.browseSites?.(hosts, notice);
    };
    const sayRoutes = (data: FeatureData): FeatureData => {
        if (options.browseSites && hasFullControl(state)) saySites((data.browser?.routes ?? []).map((r) => r.host), null);
        return data;
    };
    const sayShared = async (): Promise<void> => {
        if (!options.browseSites || hasFullControl(state)) return;
        const shared = await readSharedSites().catch(() => null);
        if (shared && !hasFullControl(state)) saySites(shared.sites.filter((s) => s.open).map((s) => s.host), shared.refusal);
    };
    if (options.browseSites) on(SHARED_SITES_EVENT, () => { void sayShared(); });

    const refreshBaton = async (): Promise<void> => {
        const r = await call('baton.status');
        if (r.ok) {
            const s = r.value as { driver: string | null; mine: boolean; locked: boolean };
            setState({ driver: s.driver, driving: s.mine, locked: s.locked, ...(s.mine ? { batonLostTo: null } : {}) });
        }
    };

    const phone = options.profile === 'mobile';
    const local = auth.kind === 'local';
    let activityView = 0;
    const windows = options.windows ?? new AgentWindows();

    /** Bytes staged on the host in chunks under the socket's frame cap; the id a call then names (`{ staged: id }`). */
    const stage = async (name: string, bytes: Uint8Array, onProgress?: (sent: number, total: number) => void): Promise<{ ok: true; id: string } | { ok: false; reason: string }> => {
        const begun = await call('upload.begin', { name, size: bytes.byteLength });
        if (!begun.ok) return begun;
        const id = (begun.value as { id: string }).id;
        for (let i = 0, at = 0; at < bytes.byteLength; i++, at += UPLOAD_CHUNK_BYTES) {
            const r = await call('upload.chunk', id, i, bytesToBase64(bytes.subarray(at, at + UPLOAD_CHUNK_BYTES)));
            if (!r.ok) { void call('upload.abort', id); return r; }
            onProgress?.(Math.min(bytes.byteLength, at + UPLOAD_CHUNK_BYTES), bytes.byteLength);
        }
        return { ok: true, id };
    };
    /**
     * A FAILED SEND FREES WHAT IT STAGED (the owner, 2026-11-16). The host holds MAX_OPEN_UPLOADS stagings per
     * connection until a call takes them; one refused before taking them — a later file over the cap, the call's own gate
     * (no baton, a scope) — left them holding every slot for the host's 10-minute sweep, so the owner's next message
     * with a file was refused too, with the extra images long deleted. Aborting one the host already took is a no-op.
     */
    const unstage = (ids: readonly string[]): void => { for (const id of ids) void call('upload.abort', id); };
    /**
     * ONE STAGED SEND AT A TIME. Every chat of a window shares its connection's slots: two chats sending two files each at
     * once would interleave their stagings and refuse one of them for slots the other holds. Each waits for the last.
     */
    let stagedSends: Promise<unknown> = Promise.resolve();
    const oneAtATime = <T>(send: () => Promise<T>): Promise<T> => {
        const run = stagedSends.then(send, send);
        stagedSends = run.catch(() => undefined);
        return run;
    };
    /**
     * AN ANSWER WITH IMAGES (Tynn #1105): each image's BYTES are staged on the host first, in chunks under the frame cap,
     * and the answer then names them (`{ question, staged }`) — never a path, never the page's name for the file, never
     * the bytes inline (a screenshot is larger than a frame). `send` makes the call; what was staged for it is freed when
     * it fails. An action without images is sent as it is.
     */
    const actWithImages = <T>(wire: FeatureAction, send: (action: FeatureAction) => Promise<T>): Promise<T> => {
        const images = (wire as { kind: string; images?: unknown }).kind === 'deck.answerForm' ? (wire as { images?: unknown }).images : undefined;
        if (images === undefined) return send(wire);
        return oneAtATime(async () => {
            if (!Array.isArray(images)) throw new Error('The images of an answer are a list of images.');
            const refs: Array<{ question: unknown; staged: string }> = [];
            for (const [k, image] of images.entries()) {
                const bytes = (image as { bytes?: unknown } | null)?.bytes;
                if (!(bytes instanceof Uint8Array)) { unstage(refs.map((r) => r.staged)); throw new Error(`Image ${k + 1} of this answer is not an image's bytes; paste or drop the image again.`); }
                const staged = await stage(`question-image-${k + 1}`, bytes);
                if (!staged.ok) { unstage(refs.map((r) => r.staged)); throw new Error(`Image ${k + 1} could not be sent: ${staged.reason}`); }
                refs.push({ question: (image as { question?: unknown }).question, staged: staged.id });
            }
            try {
                return await send({ ...(wire as object), images: refs } as unknown as FeatureAction);
            } catch (error) {
                unstage(refs.map((r) => r.staged));
                throw error;
            }
        });
    };

    /** A phone's push applied to its window: the whole detail, `null` for no such agent, or `undefined` = ask again. */
    const applyPush = (agentId: string, push: PhonePush): AgentDetail | null | undefined => {
        const receiver = windows.receiver(agentId);
        if (push.detail === null) { receiver.reset(); windows.mail.delete(agentId); return null; }
        const detail = withMail(windows.mail.get(agentId), push.detail);
        if (detail === undefined) return undefined;
        const rows = receiver.apply(push.seq, push.rows);
        if (rows !== undefined) windows.mail.set(agentId, mailOf(detail));
        const rowsBefore = receiver.earlier();
        return rows === undefined ? undefined : ({ ...detail, rows, ...(rowsBefore === undefined ? {} : { rowsBefore }) } as AgentDetail);
    };
    /** Open (or re-open) this connection's window on an agent, resuming from what the phone already holds. */
    const watch = async (agentId: string): Promise<AgentDetail | null> => {
        const cursor = windows.cursor(agentId);
        const r = await call('agent.watch', agentId, cursor ? { resume: cursor } : {});
        if (!r.ok) throw new Error(r.reason);
        const detail = applyPush(agentId, r.value as PhonePush);
        if (detail !== undefined) return detail;
        // The cursor did not fit what is held here: start this agent over from a fresh tail.
        windows.receiver(agentId).reset();
        const fresh = await call('agent.watch', agentId, {});
        if (!fresh.ok) throw new Error(fresh.reason);
        return applyPush(agentId, fresh.value as PhonePush) ?? null;
    };
    const watchers = new Map<string, number>();
    const older = async (agentId: string, ask: OlderAsk): Promise<OlderReply> => {
        const r = await call('agents.olderMessages', agentId, ask);
        if (r.ok) return r.value as OlderReply;
        // A Genie from before it could be asked (Tynn #1254): said as that, in either form an older host answers in.
        if (refusalSkew(r.reason) === null && !r.reason.endsWith(OLDER_GENIE)) return { ok: false, reason: r.reason };
        return { ok: false, tooOld: true, reason: `${state.host ?? 'That machine'} runs an older Genie, which cannot send earlier messages. Update Genie there to see them.` };
    };
    // A desktop window driving another machine (Tynn #1260): each agent in pieces that fit a frame, from an older host too.
    const remoteAgents = phone || local ? null : new RemoteAgents({
        call: (method, ...args) => call(method, ...args),
        older: (agentId, ask) => older(agentId, ask),
        on,
        patches: () => supports(state.protocol, CAP_AGENT_WINDOW),
    });
    const listRefusal = (reason: string): string => (reason === FRAME_TOO_LARGE && !supports(state.protocol, CAP_ANSWER_PARTS) ? TOO_LARGE_FROM_THERE : reason);
    /** Every push of the agents and workspaces; one too large for the wire says only that they changed (Tynn #1260), and is read: one at a time, the latest last. */
    const onRemoteSnapshot = (onChange: (snapshot: GenieSnapshot) => void, onProblem?: (reason: string | null) => void): (() => void) => {
        let live = true, reading = false, again = false, came = 0, heardAt = Date.now();
        const reread = async (): Promise<void> => {
            if (reading) { again = true; return; }
            reading = true;
            do {
                again = false;
                const since = came;
                const r = await call('snapshot');
                heardAt = Date.now();
                if (live && r.ok && since === came) onChange(r.value as GenieSnapshot);
                if (live) onProblem?.(r.ok || since !== came ? null : listRefusal(r.reason));
            } while (live && again);
            reading = false;
        };
        const off = on('snapshot', (p) => {
            if (isFeaturesRevision(p)) { void reread(); return; }
            came += 1;
            heardAt = Date.now();
            onChange(p as GenieSnapshot);
            onProblem?.(null);
        });
        // An older host drops a list too large to send and says nothing: when its agents work and no list came for a while, it
        // is asked for, so the window has it or says why not.
        const quiet = local ? () => {} : on('activity', () => {
            if (!supports(state.protocol, CAP_ANSWER_PARTS) && !reading && Date.now() - heardAt >= LIST_QUIET_MS) { heardAt = Date.now(); void reread(); }
        });
        return () => { live = false; off(); quiet(); };
    };

    // Native type guards can see bigint or cyclic objects. Keep their refusal order on the host,
    // and send only string slots (or null), without serializing an invalid object's contents.
    const ownerText = (value: unknown): string | null => typeof value === 'string' ? value : null;
    // A channel to another machine (Tynn #941, 2f-2): genie-host's device link, owned by this connection, heard on its events.
    const devices = local ? deviceChannels({ call: (method, ...args) => read(method as RemoteMethod, ...args), on: (listener) => on(LOCAL_EVENTS.device, listener) }) : null;
    // genie-host closes a connection's channels when it goes, and cannot say so over it: said here, for each one open.
    if (devices) transport.onClose(() => devices.lost('Genie’s connection to its host closed'));
    const localOwner: import('./bridge.js').LocalOwnerBridge | undefined = local && devices ? {
        appInbox: {
            state: (id) => read('appInbox.state', ownerText(id)),
            createKey: (id, name) => read('appInbox.createKey', ownerText(id), ownerText(name)),
            revokeKey: (id, key) => read('appInbox.revokeKey', ownerText(id), ownerText(key)),
            source: (id, op, kind, source) => read('appInbox.source', ownerText(id), ownerText(op), ownerText(kind), ownerText(source)),
        },
        deviceLink: {
            open: (url) => devices.open(url),
            hosts: () => read('deviceLink.hosts'),
            forget: (url) => read('deviceLink.forget', ownerText(url)),
            adopt: (url, token) => read('deviceLink.adopt', ownerText(url), ownerText(token)),
            leave: (url) => devices.leave(url),
        },
        tynnNetwork: {
            open: (workstationId) => devices.openRelay(workstationId),
            onOpenStep: (listener) => devices.onOpenStep(listener),
            send: (channel, text) => devices.send(channel, text),
            close: (channel) => devices.close(channel),
            onMessage: (listener) => devices.onMessage(listener),
            onClosed: (listener) => devices.onClosed(listener),
            openBrowser: (channel, address, hosts, view) => devices.openBrowser(channel, address, hosts, view),
            browserSites: (channel, hosts, notice) => devices.browserSites(channel, hosts, notice),
            agentMail: (channel, change) => devices.agentMail(channel, change),
            workstations: () => read('tynnNetwork.workstations'),
            shares: {
                list: (id) => read('tynnNetwork.shares.list', ownerText(id)),
                mint: (input) => {
                    // The native handler read exactly these fields; unrelated object contents never reached mintShareLink.
                    const i = (input ?? {}) as { workspaceId?: unknown; capability?: unknown; expiresInDays?: unknown };
                    return read('tynnNetwork.shares.mint', { workspaceId: ownerText(i.workspaceId),
                        capability: i.capability === 'readonly' ? 'readonly' : 'control', expiresInDays: typeof i.expiresInDays === 'number' ? i.expiresInDays : 7 });
                },
                revoke: (id) => read('tynnNetwork.shares.revoke', ownerText(id)),
            },
        },
    } : undefined;
    const bridge: GenieBridge = {
        snapshot: async () => {
            const r = await call('snapshot');
            if (!r.ok) throw new Error(listRefusal(r.reason));
            return r.value as GenieSnapshot;
        },
        subscribe: onRemoteSnapshot,
        // The Dashboard's lanes (beta.33 item 10): the host's feeds, read once and pushed after (a guest: its workspace's).
        activity: {
            feeds: (workspaceId) => read<Record<string, ActivityFeed>>('activity', workspaceId),
            subscribe: (onFeed) => {
                if (!local) return on('activity', (p) => onFeed(p as ActivityFeed));
                const viewId = `activity-${++activityView}`;
                const off = on(LOCAL_EVENTS.activity, (p) => onFeed(p as ActivityFeed));
                void call('activity.watch', viewId).then((r) => { if (!r.ok) setState({ lastRefusal: r.reason }); });
                let live = true;
                return () => {
                    if (!live) return;
                    live = false; off();
                    void call('activity.unwatch', viewId).then((r) => { if (!r.ok) setState({ lastRefusal: r.reason }); });
                };
            },
        },
        // THE ACCOUNT CHIPS (Tynn #895): the host's account book, for every client. A host that cannot answer (an older one
        // says `unsupported`) is shown as nothing known, a refusal in its words, and an offer not dismissed.
        accounts: async () => { const r = await call('accounts.list'); return r.ok ? (r.value as AccountsSnapshot | null) : null; },
        ...(local ? {} : { onAccountsChanged: (listener: () => void) => on(ACCOUNTS_EVENT, () => { listener(); }) }),
        accountsAct: (action: AccountsAction) => answer<AccountsActResult>('accounts.act', action),
        keepAccountKey: (request: AccountKeyRequest, key: string) => answer<KeepKeyResult>('accounts.keepKey', request, key),
        dismissSwitchOffer: async (id: string) => { const r = await call('accounts.dismissOffer', id); return r.ok && r.value === true; },
        // THE COUNCILS (Tynn #867): what the host answers this caller; a refusal is thrown in the host's words. The host says they changed.
        ...(local ? { access: {
            read: () => read('access.read'),
            newLink: (input) => answer('access.newLink', { workspaceId: input.workspaceId, capability: input.capability, expiresInDays: input.expiresInDays }),
            endLink: (id) => answer('access.endLink', id),
            takeAway: (person) => answer('access.takeAway', { id: person.id, by: person.by }),
            lock: () => answer('access.lockMachine'),
            remove: () => answer('access.remove'),
            addAgain: () => answer('access.addAgain'),
            openSignIn: () => answer('access.addAgain', 'open'),
            cancelAddAgain: () => answer('access.cancelAddAgain'),
        }, contacts: {
            read: (fresh) => read('contacts.read', fresh),
            invite: (input) => answer('contacts.invite', input),
            withdraw: (id) => answer('contacts.withdraw', id),
            open: (link) => answer('contacts.open', link),
            accept: (input) => answer('contacts.accept', input),
            decline: (link) => answer('contacts.decline', link),
            change: (id, change) => answer('contacts.change', id, change),
            show: (id, agents, off) => answer('contacts.show', id, agents, off),
            cut: (id) => answer('contacts.cut', id),
            subscribe: (onChange) => {
                let live = true;
                const off = on(LOCAL_EVENTS.contacts, () => { if (live) onChange(); });
                queueMicrotask(() => { if (live) onChange(); });
                return () => { live = false; off(); };
            },
        } } : {}),
        councils: {
            overview: async (more) => { const r = await call('councils.overview', ...(more ? [more] : [])); if (!r.ok) throw new Error(r.reason); return r.value as CouncilsView | null; },
            proposal: async (council, ref) => { const r = await call('councils.proposal', council, ref); if (!r.ok) throw new Error(r.reason); return r.value as ProposalView | null; },
            act: (action) => answer<CouncilAnswer>('councils.act', action),
            subscribe: (onChange) => {
                let live = true;
                const off = on(local ? LOCAL_EVENTS.councils : COUNCILS_EVENT, () => { if (live) onChange(); });
                queueMicrotask(() => { if (live) onChange(); });
                return () => { live = false; off(); };
            },
        },
        // What is pinned for the host's person (Tynn #1611). A host that does not show them (an older one, a link to one workspace) is none.
        pins: {
            list: async () => { const r = await call('pins.list'); return r.ok && r.value !== null && Array.isArray((r.value as PinsView).pins) ? (r.value as PinsView) : null; },
            act: (action) => answer<PinAnswer>('pins.act', action),
            subscribe: (onChange) => {
                let live = true;
                const off = on(local ? LOCAL_EVENTS.pins : PINS_EVENT, () => { if (live) onChange(); });
                queueMicrotask(() => { if (live) onChange(); });
                return () => { live = false; off(); };
            },
        },
        /*
         * THE ACTIVITY HISTORY (Tynn #1139): genie-host's log, read whole as this person has it, and what this person saw,
         * posted. The host says it changed (this machine's windows on their own channel); the window reads it again, and
         * once as it binds, so a window that reconnected to a restarted host reads what that host kept. A host that cannot
         * answer (an older one says `unsupported`) is no history, and nothing is seen; a clear is refused in words, and the rows stay.
         */
        activityLog: {
            list: async () => { const r = await call('activityLog.list'); return r.ok && Array.isArray(r.value) ? (r.value as SoundCues) : null; },
            see: async (what) => { const r = await call('activityLog.see', what); return r.ok && r.value === true; },
            clear: (ids) => answer<ActivityCleared>('activityLog.clear', { ids }),
            subscribe: (onChange) => {
                let live = true;
                const off = on(local ? LOCAL_EVENTS.activityLog : ACTIVITY_LOG_EVENT, () => { if (live) onChange(); });
                queueMicrotask(() => { if (live) onChange(); });
                return () => { live = false; off(); };
            },
            ...(local ? { probe: async (input: { readonly action: unknown } | { readonly alert: unknown }) => { const r = await call('activityLog.probe', input); return r.ok && r.value === true; } } : {}),
        },
        // Compliance (Tynn #518): the host's, for every client. A refusal is shown in the host's words.
        compliance: {
            scope: (id) => answer<ScopeReply>('compliance.scope', id),
            record: (id, what) => answer<RecordReply>('compliance.record', id, what),
            answer: (id, given) => answer<AnswerReply>('compliance.answer', id, given),
            reviews: (id) => answer<ReviewsReply>('compliance.reviews', id),
            report: (id, report) => answer<ReportReply>('compliance.report', id, report),
            guides: (id) => answer<GuidesReply>('compliance.guides', id),
            run: (id, flow, given) => answer<RunReply>('compliance.run', id, flow, ...(given === undefined ? [] : [given])),
            stop: (id, run) => answer<RunReply>('compliance.stop', id, run),
            onRuns: (listener) => on(local ? LOCAL_EVENTS.compliance : COMPLIANCE_EVENT, (p) => { listener((p as ComplianceEvent).workspaceId); }),
        },
        // Deployment (Tynn #883): the host's, for every client. A key goes there inside `act`, and nothing brings one back.
        deploy: {
            page: (id) => answer<PageReply>('deploy.page', id),
            place: (id, place) => answer<Awaited<ReturnType<DeployBridge['place']>>>('deploy.place', id, place),
            costs: (id, account) => answer<Awaited<ReturnType<DeployBridge['costs']>>>('deploy.costs', id, account),
            logs: (id, place, deployId, after) => answer<Awaited<ReturnType<DeployBridge['logs']>>>('deploy.logs', id, place, deployId, after),
            record: (id) => answer<Awaited<ReturnType<DeployBridge['record']>>>('deploy.record', id),
            ask: (id, question) => answer<DeployAnswer>('deploy.ask', id, question),
            act: (id, act) => answer<Acted>('deploy.act', id, act),
            onChange: (listener) => on(local ? LOCAL_EVENTS.deploy : DEPLOY_EVENT, (p) => { listener((p as DeployEvent).workspaceId); }),
        },
        ...(local ? {
            accountRetry: (agentId: string) => answer<{ ok: true } | { ok: false; reason: string }>('accountRetry', agentId),
            onHeadroom: (listener: (room: Readonly<Record<string, Headroom>>) => void) => {
                let live = true;
                const off = on(LOCAL_EVENTS.headroom, (p) => listener(p as Readonly<Record<string, Headroom>>));
                // Native subscriptions also read once, and ignore an unavailable initial read.
                void read<Readonly<Record<string, Headroom>>>('headroom').then((room) => { if (live) listener(room); }, () => {});
                return () => { live = false; off(); };
            },
        } : {}),
        agentDetail: (agentId) => (remoteAgents ? remoteAgents.detail(agentId) : phone ? watch(agentId) : read<AgentDetail | null>('agentDetail', agentId)),
        subscribeAgent: (agentId, onChange, onProblem) => {
            if (remoteAgents) return remoteAgents.subscribe(agentId, onChange, onProblem);
            if (!phone) return on(`agent:${agentId}`, (p) => onChange(p as AgentDetail | null));
            // The phone's window: patches applied to what it holds; one it cannot place re-opens the window.
            const off = on(`agent:${agentId}`, (p) => {
                const detail = applyPush(agentId, p as PhonePush);
                if (detail === undefined) { void watch(agentId).then(onChange, () => {}); return; }
                onChange(detail);
            });
            const count = (watchers.get(agentId) ?? 0) + 1;
            watchers.set(agentId, count);
            // Watched already (agentDetail opened it) — or opened now, for a subscriber that came first.
            if (count === 1 && windows.receiver(agentId).rows() === null) void watch(agentId).then(onChange, () => {});
            return () => {
                off();
                const left = (watchers.get(agentId) ?? 1) - 1;
                if (left > 0) { watchers.set(agentId, left); return; }
                watchers.delete(agentId);
                if (state.connected) void call('agent.unwatch', agentId);
            };
        },
        // Sent by the window itself as a chat is shown, not by a press: a window that may only look has nothing to ask (Tynn #1265).
        openAgent: (agentId) => { if (onlyLook(state) === null) fire('openAgent', agentId); },
        stopAgent: (agentId) => call('stopAgent', agentId).then((r) => { if (r.ok) return { ok: true as const }; refused(r.reason); return { ok: false as const, reason: r.reason }; }),
        cancelTurn: (agentId, intent) => answer<{ ok: true } | { ok: false; reason: string }>('cancelTurn', agentId, intent),
        stopToolCall: (agentId, toolCallId) => answer<{ ok: true; ended: number } | { ok: false; reason: string }>('stopToolCall', agentId, toolCallId),
        resumeLimit: (agentId) => answer<{ ok: true } | { ok: false; reason: string }>('resumeLimit', agentId),
        // SIGN-INS (Tynn #896): the provider's own login, started on the host; the host's owner only.
        providerLogin: (agentId) => answer<SignInResult>('providerLogin', agentId),
        switchAccount: (provider, choose) => answer<SignInResult>('accounts.switch', provider, choose ?? null),
        // The banner's crash report (Tynn #897, 2c-2): genie-host's, for its owner, from any machine.
        crashReport: {
            draft: async () => { const r = await call('crashReport.draft'); const v = r.ok ? (r.value as { text?: unknown } | null) : null; return { text: typeof v?.text === 'string' ? v.text : '' }; },
            send: (text, notes) => answer<CrashReportAnswer>('crashReport.send', text, notes),
        },
        // A provider's program (Tynn #577; #897 2c-3): picked on the host's disk with this window's picker, kept by the host.
        chooseProviderProgram: (provider, path) => answer<{ ok: true } | { ok: false; reason: string }>('providers.chooseProgram', provider, path),
        // The throwaway shell (Tynn #897, 2c-4): the host's; this window opens its companion window with the ticket.
        scratchTerminal: (workspaceId) => answer<{ ok: true; terminalId: string; route?: string; ticket?: string } | { ok: false; reason: string }>('terminals.scratch', workspaceId),
        // A question's named files and its visuals (Tynn #912, 2f-1): the host's own question, read from its workspace.
        questions: {
            files: async (id, paths) => { const r = await call('questions.files', id, paths); return r.ok && Array.isArray(r.value) ? r.value.filter((p): p is string => typeof p === 'string') : null; },
            file: (id, path) => answer<{ ok: true; path: string; text: string } | { ok: true; path: string; media: QuestionMedia } | { ok: false; reason: string }>('questions.file', id, path),
            // Another machine's answer leaves out what would not fit its frame; read in slices and joined (Tynn #796).
            visuals: async (id) => {
                const r = await answer<{ ok: true; posts: VisualPostOnWire[] } | { ok: false; reason: string }>('questions.visuals', id);
                if (!r.ok) return r;
                return fillDeferredVisuals(r.posts, (postId, field, offset) => answer<VisualPartAnswer>('questions.visualPart', id, postId, field, offset));
            },
        },
        // The answer comes back to the caller (an undelivered draft is kept, §4.4) AND a host refusal (the lock, a
        // scope) still lands in `lastRefusal` as it did when this was fire-and-forget.
        // Files do not cross to a remote workstation yet: said, never dropped.
        prompt: (agentId, text, attachments, sendId) => attachments && attachments.length > 0
            // Files cross as staged BYTES from any remote window — a phone's camera or a desktop's picked file — never a path
            // on the host (genie#1356 refuses those): the host hands them to the composer's own attach path.
            ? promptWithFiles(agentId, text, attachments, sendId)
            : call('prompt', agentId, text, ...named(sendId)).then((r) => {
            // With why, or a phone says that the agent is not running (Tynn #1351).
            if (!r.ok) { setState({ lastRefusal: r.reason }); return { ok: false, reason: r.reason, ...(r.lost ? { lost: true as const } : {}) }; }
            return promptAnswer(r.value);
        }),
        resolvePrompt: (agentId, promptId, action) => answer<{ ok: true }>('resolvePrompt', agentId, promptId, action),
        // The host's reply ends the answer's flight and a refusal is said on the card (core/approval-answering.ts).
        answerApproval: (agentId, optionId, note, request) => answer<ApprovalAnswered>('answerApproval', agentId, optionId, note, ...(request ? [request] : [])),
        addAgent: (workspaceId, input) => answer<{ ok: true; id: string }>('addAgent', workspaceId, input),
        // A Take over the host refused is said to the person, never dropped (Tynn #529).
        takeOver: async (agentId) => {
            const r = await answer<{ ok: true; terminalId: string }>('takeOver', agentId);
            if (!r.ok) refused(r.reason);
            return r;
        },
        workspaces: {
            previewAdd: (path) => answer('workspaces.previewAdd', path),
            confirmAdd: (path) => answer('workspaces.confirmAdd', path),
            create: (name, parent, remote, tynnProjectId) => answer('workspaces.create', name, parent, remote, tynnProjectId ?? ''),
            previewAddFromGit: (url, parent) => answer('workspaces.previewAddFromGit', url, parent),
            confirmAddFromGit: (url, parent) => answer('workspaces.confirmAddFromGit', url, parent),
            readSource: (path) => answer('workspaces.readSource', path),
            stageFromGit: (url) => answer('workspaces.stageFromGit', url),
            registerExisting: (path) => answer('workspaces.registerExisting', path),
            buildEnvelope: (plan, remote) => answer('workspaces.buildEnvelope', plan, remote),
            discardStaged: (path) => answer<{ ok: true }>('workspaces.discardStaged', path),
            // A refusal (an older host, or not the owner) reads as a failure in the host's words; the URL box still works.
            githubRepos: async (): Promise<RepoListing> => { const r = await call('workspaces.githubRepos'); return r.ok ? (r.value as RepoListing) : { status: 'failed', message: r.reason }; },
            tynnProjects: () => answer('workspaces.tynnProjects'),
            tynnOwnerOptions: () => answer('workspaces.tynnOwnerOptions'),
            createTynnProject: (input) => answer('workspaces.createTynnProject', input),
            importedAgents: (workspaceId) => answer('workspaces.importedAgents', workspaceId),
            restoreAgent: (workspaceId, remoteId) => answer('workspaces.restoreAgent', workspaceId, remoteId),
            settleLeaving: (workspaceId, id, choice) => answer('workspaces.settleLeaving', workspaceId, id, choice),
            adoptAgent: (workspaceId, name, accepted) => answer('workspaces.adoptAgent', workspaceId, name, ...(accepted ? [accepted] : [])),
            previewAddFromTynn: (projectId, parent) => answer('workspaces.previewAddFromTynn', projectId, parent),
            confirmAddFromTynn: (parent, projectId) => answer('workspaces.confirmAddFromTynn', parent, projectId),
            hibernate: (workspaceId) => answer('workspaces.hibernate', workspaceId),
            wake: (workspaceId) => answer('workspaces.wake', workspaceId),
            remove: (workspaceId) => answer('workspaces.remove', workspaceId),
            listRepos: (workspaceId) => answer('workspaces.listRepos', workspaceId),
            addRepo: (workspaceId, input) => answer('workspaces.addRepo', workspaceId, input),
            removeRepo: (workspaceId, slug) => answer('workspaces.removeRepo', workspaceId, slug),
            removeRepoLock: (workspaceId, slug) => answer('workspaces.removeRepoLock', workspaceId, slug),
            locateRepo: (workspaceId, slug, path) => answer('workspaces.locateRepo', workspaceId, slug, path),
            relocate: (workspaceId, path) => answer('workspaces.relocate', workspaceId, path),
            movePreview: (workspaceId, destination) => answer('workspaces.movePreview', workspaceId, destination),
            move: (workspaceId, destination) => answer('workspaces.move', workspaceId, destination),
            moveStatus: (workspaceId) => answer('workspaces.moveStatus', workspaceId),
            moveCancel: (workspaceId) => answer('workspaces.moveCancel', workspaceId),
            commitsSince: (workspaceId, since) => answer('workspaces.commitsSince', workspaceId, since),
            settings: (workspaceId) => answer('workspaces.settings', workspaceId),
            setSetting: (workspaceId, key, value) => answer('workspaces.setSetting', workspaceId, key, value),
            resetSetting: (workspaceId, key) => answer('workspaces.resetSetting', workspaceId, key),
            ...(auth.kind === 'local' ? { onSettingsChanged: (listener: (id: string) => void) => on('workspace-settings-changed', (id) => listener(id as string)) } : {}),
            setGoverns: (workspaceId, childIds) => answer('workspaces.setGoverns', workspaceId, [...childIds]),
            setDefaultAgent: (workspaceId, agentId) => answer('workspaces.setDefaultAgent', workspaceId, agentId),
            setMcpServer: (workspaceId, name, on) => answer('workspaces.setMcpServer', workspaceId, name, on),
            setColor: (workspaceId, color) => answer('workspaces.setColor', workspaceId, color),
            // The preview and the save are not ok/reason shapes themselves; a host's refusal still takes that shape.
            savePreview: async (workspaceId) => { const r = await call('workspaces.savePreview', workspaceId); return r.ok ? (r.value as SavePreview) : { ok: false as const, reason: r.reason }; },
            save: async (workspaceId, choices) => { const r = await call('workspaces.save', workspaceId, choices); return r.ok ? (r.value as SaveResult) : { ok: false as const, reason: r.reason }; },
            cloneOffers: async (workspaceId) => { const r = await call('workspaces.cloneOffers', workspaceId); return r.ok ? (r.value as CloneOffersReply) : { ok: false as const, reason: r.reason }; },
            applyOffer: async (workspaceId, offerId) => { const r = await call('workspaces.applyOffer', workspaceId, offerId); return r.ok ? (r.value as { ok: true } | { ok: false; reason: string }) : { ok: false as const, reason: r.reason }; },
        },
        agents: {
            restart: (agentId, kind) => answer('agents.restart', agentId, kind),
            previewDelete: (agentId, outcome, also) => answer('agents.previewDelete', agentId, outcome, [...also]),
            repairClaudeConfig: (agentId, agreed) => answer('agents.repairClaudeConfig', agentId, agreed),
            switchOffCodexEntry: (agentId, agreed) => answer('agents.switchOffCodexEntry', agentId, agreed),
            putBackCodexEntry: (agentId, id) => answer('agents.putBackCodexEntry', agentId, id),
            delete: (agentId, outcome, also, handoff) => answer('agents.delete', agentId, outcome, [...also], handoff === true),
            switchDriver: (agentId, to) => answer('agents.switchDriver', agentId, to),
            setBudget: (agentId, usd) => {
                // JSON arrays would turn these into null, which means an explicit clear.
                if (usd === undefined || (typeof usd === 'number' && !Number.isFinite(usd))) return Promise.resolve({ ok: false, reason: 'a budget is a finite non-negative number of dollars, or null to clear it' });
                return answer('agents.setBudget', agentId, usd);
            },
            setAppWakeCap: (agentId, cap) => answer('agents.setAppWakeCap', agentId, cap),
            setMode: (agentId, mode) => answer('agents.setMode', agentId, mode),
            setAccessScope: (agentId, scope) => answer('agents.setAccessScope', agentId, scope),
            setAccessAgents: (agentId, ids) => answer('agents.setAccessAgents', agentId, ids),
            setAutoApprove: (agentId, on) => answer('agents.setAutoApprove', agentId, on),
            setManageTabs: (agentId, on) => answer('agents.setManageTabs', agentId, on),
            setDrivePages: (agentId, on) => answer('agents.setDrivePages', agentId, on),
            setMcpServer: (agentId, name, on) => answer('agents.setMcpServer', agentId, name, on),
            setAppMcp: (agentId, change) => answer('agents.setAppMcp', agentId, change),
            appMcp: async (agentId) => { const r = await call('agents.appMcp', agentId); return r.ok ? (r.value as AppMcpView | { ok: false; reason: string }) : { ok: false, reason: r.reason }; },
            setSkill: (agentId, name, on) => answer('agents.setSkill', agentId, name, on),
            setIssueWatch: (agentId, setting) => answer('agents.setIssueWatch', agentId, setting),
            setPermissions: (agentId, permissions) => answer('agents.setPermissions', agentId, permissions),
            setModel: (agentId, model) => model === undefined
                ? Promise.resolve({ ok: false, reason: 'a model is a name, or null for the provider default' })
                : answer('agents.setModel', agentId, model),
            renewTynnKey: (agentId, revokeUnused) => answer('agents.renewTynnKey', agentId, revokeUnused === true),
            settleTynnSync: (agentId, choice, key, seen) => answer('agents.settleTynnSync', agentId, choice, key, seen),
            models: (agentId, refresh) => answer('agents.models', agentId, refresh === true),
            diagnose: (agentId) => answer('agents.diagnose', agentId),
            toolOutput: (agentId, toolCallId) => answer('agents.toolOutput', agentId, toolCallId),
            // Inline when it fits a frame; this machine's own window takes a larger image as a blob (below, Tynn #642).
            attachment: (agentId, attachmentId) => answer('agents.attachment', agentId, attachmentId),
            gone: (agentId) => answer('agents.gone', agentId),
            // Inline always: a page is bounded well under every frame (core/older-chat.ts OLDER_PAGE_BYTES).
            olderMessages: (agentId, ask) => (remoteAgents ? remoteAgents.older(agentId, ask) : older(agentId, ask)),
            // What this window's composer holds (Tynn #730), and what another window on an agent is typing.
            typing: (agentId, text, source) => (onlyLook(state) === null ? answer('agents.typing', agentId, text, source) : Promise.resolve({ ok: false, reason: 'this window may only look' })),
            onTyping: (listener) => on(local ? LOCAL_EVENTS.typing : TYPING_EVENT, (p) => { const event = readTypingEvent(p); if (event) listener(event); }),
        },
        // The file panel is host-local today: a remote window gets the honest "no files host" rather than another machine's tree.
        files: phone ? {
            ...NO_FILES,
            children: (workspaceId, dir) => read('files.children', workspaceId, dir),
            open: (workspaceId, path) => answer('files.open', workspaceId, path).then((r) => ('reason' in r && !('path' in r) ? { ok: false as const, path, error: (r as { reason: string }).reason } : r)) as never,
            readMedia: (workspaceId, path) => answer('files.readMedia', workspaceId, path).then((r) => ('reason' in r && !('path' in r) ? { ok: false as const, path, error: (r as { reason: string }).reason } : r)) as never,
            // Open with / Show in file manager: on the HOST's own screen, done there by its Genie window (Tynn #912, 2f-1).
            openExternal: (workspaceId, path) => answer<{ ok: true } | { ok: false; reason: string }>('files.openExternal', workspaceId, path),
            reveal: (workspaceId, path) => answer<{ ok: true } | { ok: false; reason: string }>('files.reveal', workspaceId, path),
            upload: (workspaceId, dir, name, bytes, onProgress) => oneAtATime(async () => {
                const staged = await stage(name, bytes, onProgress);
                if (!staged.ok) return staged;
                const r = await answer('files.upload', workspaceId, dir, { staged: staged.id });
                if (!(r as { ok?: unknown }).ok) unstage([staged.id]);
                return r;
            }) as never,
        } : { ...NO_FILES },
        // A phone's upload (§6.8): the bytes ride the socket; the host copies them into the inbox and drops the temp file.
        uploads: { sendFile: (to, text, name, base64) => answer<{ ok: true; messageId: string }>('inbox.sendFile', to, text, name, base64) },
        terminals: {
            open: (workspaceId, options) => read('terminals.open', workspaceId, options),
            write: (id, data) => fire('terminals.write', id, data),
            resize: (id, cols, rows) => fire('terminals.resize', id, cols, rows),
            close: (id) => fire('terminals.close', id),
            list: (workspaceId) => read('terminals.list', workspaceId),
            // A remote connection names the workspace it is scoped to; a null here cannot join anything, by design.
            attach: (workspaceId, id) => read('terminals.attach', workspaceId ?? '', id),
            onData: (listener) => on('terminal-data', (p) => { const e = p as { id: string; data: string }; listener(e.id, e.data); }),
            onExit: (listener) => on('terminal-exit', (p) => { const e = p as { id: string; exitCode: number }; listener(e.id, e.exitCode); }),
        },
        features: {
            snapshot: () => read<FeatureData>('features.snapshot').then(sayRoutes),
            // A snapshot too large for the wire arrives as a revision only (Tynn #579): it is read, as the host's own windows do.
            subscribe: (onChange) => on('features', (p) => {
                if (!isFeaturesRevision(p)) return onChange(sayRoutes(p as FeatureData));
                void read<FeatureData>('features.snapshot').then(sayRoutes).then(onChange).catch((error: unknown) => {
                    console.warn(`[genie] the feature snapshot could not be read: ${error instanceof Error ? error.message : String(error)}`);
                });
            }),
            // An answer carries its item's id, the answer and the note, nothing else of the item (Tynn #861). The host's reply
            // to another device is never more than a frame can take: a phone, which holds no feature state, is told only
            // that it was done; a window driving this machine reads the snapshot again when it did not fit (remote-host.ts).
            act: async (action) => {
                const result = await actWithImages(deckActionForWire(action), (wire) => read<unknown>('features.act', wire));
                if (!isFeaturesRevision(result)) return result as FeatureData;
                // A link to one workspace holds none of the host's features and may not read them: its answer was taken.
                if (state.workspaceId !== null) return EMPTY_FEATURES;
                return phone ? (result as unknown as FeatureData) : read<FeatureData>('features.snapshot');
            },
            // Nothing to place on a screen that is not the host's.
            setBrowserBounds: async () => {},
            // A remote window cannot reach the host's files to attach; it answers nothing picked.
            // Nor the host's sound files: the alert plays its own sound here.
            soundData: async () => null,
        },
        // The REMOTE host's disk, for every picker in this window (Tynn #835).
        // Its home too (Tynn #527): a picker that opened at THIS machine's home asked the remote for a path it does not have.
        host: { listDir: (path: string) => answer('host.listDir', path) as never, mkdir: (parent: string, name: string) => answer('host.mkdir', parent, name) as never, home: () => read<string>('host.home') },
        ...(local ? {} : { sharedSites: { read: readSharedSites, onChange: (listener: () => void) => on(SHARED_SITES_EVENT, listener) } }),
        // The HOST's sites in Genie's browser: its site names read from the host, the window opened by main for this connection.
        ...(options.browse ? {
            browserWindow: {
                open: async (address?: string, _hosts?: readonly string[], newWindow = false) => {
                    const browse = options.browse!;
                    let hosts: string[] = [];
                    const about = { ...(state.host ? { machine: state.host } : {}), ...(newWindow ? { newWindow } : {}) };
                    if (!hasFullControl(state)) {
                        // A share link's guest (Tynn #1261): the sites it opens, and why it opens none.
                        const shared = await readSharedSites().catch(() => null);
                        const notice = shared?.refusal ? { notice: shared.refusal } : {};
                        if (shared && shared.tooOld !== true) return browse(address, shared.sites.filter((s) => s.open).map((s) => s.host), { ...about, ...notice });
                        return browse(address, [], { ...about, ...notice });
                    }
                    try {
                        hosts = ((await read<FeatureData>('features.snapshot')).browser?.routes ?? []).map((route) => route.host);
                    } catch { /* the host would not say; the address bar just has no list */ }
                    return browse(address, hosts, about);
                },
            },
        } : {}),
        ...(local ? { tynnRecheck: () => read<void>('tynn.recheck') } : {}),
        updates: {
            state: () => read<UpdateState>('updates.state'),
            subscribe: (onChange) => on(local ? LOCAL_EVENTS.updates : 'updates', (p) => onChange(p as UpdateState)),
            check: () => read<UpdateState>('updates.check'),
            download: () => read<boolean>('updates.download'),
            install: () => read<{ report: string } | null>('updates.install'),
            forceDrain: (how) => (how === undefined ? read<boolean>('updates.forceDrain') : read<boolean>('updates.forceDrain', how)),
            onTynn: () => state.hostUpdate?.onTynn === true,
            ...(local ? { notes: () => read<UpdateState | null>('updates.notes'), openLauncher: () => read<boolean>('updates.openLauncher') } : {}),
        },
    };

    /** The id of a message after its words, for a host that takes one: from before Tynn #1718 it reads that place as files and refuses. */
    function named(sendId: string | undefined, files?: readonly unknown[]): unknown[] {
        return sendId !== undefined && supports(state.protocol, CAP_SEND_ID) ? [files ?? null, sendId] : files ? [files] : [];
    }
    /** A phone's message with photos/files: each staged in chunks, then the prompt names them (genie#1346). */
    function promptWithFiles(agentId: string, text: string, attachments: readonly { name: string; type: string; bytes: Uint8Array }[], sendId?: string): Promise<{ ok: boolean; reason?: string; held?: true; lost?: true }> {
        return oneAtATime(() => sendWithFiles(agentId, text, attachments, sendId));
    }
    async function sendWithFiles(agentId: string, text: string, attachments: readonly { name: string; type: string; bytes: Uint8Array }[], sendId?: string): Promise<{ ok: boolean; reason?: string; held?: true; lost?: true }> {
        const refs: Array<{ staged: string; type: string }> = [];
        for (const a of attachments) {
            const staged = await stage(a.name, a.bytes);
            if (!staged.ok) { unstage(refs.map((x) => x.staged)); return { ok: false, reason: `${a.name}: ${staged.reason}` }; }
            refs.push({ staged: staged.id, type: a.type });
        }
        const r = await call('prompt', agentId, text, ...named(sendId, refs));
        if (!r.ok) { unstage(refs.map((x) => x.staged)); setState({ lastRefusal: r.reason }); return { ok: false, reason: r.reason, ...(r.lost ? { lost: true as const } : {}) }; }
        return promptAnswer(r.value);
    }
    /** What became of a message there: its reason when it did not go, and whether that is a wait. */
    function promptAnswer(value: unknown): { ok: boolean; reason?: string; held?: true } {
        const v = value as { ok?: boolean; reason?: string; held?: true } | null;
        return v?.ok === true ? { ok: true } : { ok: false, ...(v?.reason ? { reason: v.reason } : {}), ...(v?.held ? { held: true } : {}) };
    }

    const control = async (method: ControlMethod, ...args: unknown[]): Promise<{ ok: true } | { ok: false; reason: string }> => {
        const r = await call(method, ...args);
        await refreshBaton();
        // Driving now: the refusal that asked for the baton is answered.
        if (r.ok && method === 'baton.take' && state.needsBaton) setState({ lastRefusal: null, needsBaton: false });
        // Pressed, and it cannot be taken: why, in place of the button that did nothing (Tynn #1728). One this window asked for by itself says nothing.
        if (!r.ok && method === 'baton.take' && args.length > 0) refused(controlWords(r.reason));
        return r.ok ? { ok: true } : { ok: false, reason: r.reason };
    };
    // A Take Over window's ticket stopped letting it type: why, for the person to see (Tynn #529 part A).
    on(COMPANION_EVENT, (payload) => { refused((payload as CompanionEvent).revoked); });
    // Who drives, pushed by the host when something this window did not do changed it (Tynn #529).
    on(BATON_EVENT, (payload) => {
        const e = payload as BatonEvent;
        const lostTo = state.driving && !e.mine && e.by !== null ? e.by : e.mine ? null : (state.batonLostTo ?? null);
        // The mode the person at the host set (Tynn #732): said on every baton event, absent = full control.
        const could = hasFullControl(state), watched = state.viewOnly === true;
        setState({ driver: e.driver, driving: e.mine, locked: e.locked, batonLostTo: lostTo, viewOnly: e.viewOnly === true });
        // View taken off while nobody drives: it drives at once, as when it connected, or each control it has again would be refused (Tynn #1265).
        if (watched && e.viewOnly !== true && e.driver === null && !e.locked && options.drive === true && options.companion === undefined) void control('baton.take');
        // Set to View and back: its sites are another answer now (Tynn #1078).
        if (options.browseSites && could && !hasFullControl(state)) void sayShared();
        else if (options.browseSites && !could && hasFullControl(state)) void read<FeatureData>('features.snapshot').then(sayRoutes).catch(() => {});
    });

    const blobRead = async <T>(method: ControlMethod | RemoteMethod, ...args: unknown[]): Promise<T> => {
        const started = await ready;
        if (!started.ok) throw new Error(started.reason);
        if (!state.connected) throw new Error('the blob connection closed');
        return read<T>(method, ...args);
    };
    const blobs = local ? verifiedBlobClient({
        open: (kind, ref) => blobRead<BlobInfo>('blob.open', kind, ref),
        read: (id, offset, length) => blobRead<BlobChunk>('blob.read', id, offset, length),
        // Disconnect already releases the server's resources; never wait on a closed frame stream.
        close: id => state.connected ? blobRead<{ closed: boolean }>('blob.close', id) : Promise.resolve({ closed: false }),
    }) : undefined;
    const uploads = local ? localUploadClient({
        begin: input => blobRead<LocalUploadInfo>('localUpload.begin', input),
        chunk: (id, index, base64) => blobRead<{ received: number }>('localUpload.chunk', id, index, base64),
        abort: id => state.connected ? blobRead<{ aborted: boolean }>('localUpload.abort', id) : Promise.resolve({ aborted: false }),
    }) : undefined;
    const pages = local ? localPageClient({
        open: (kind, ref) => blobRead<MetadataPage>('page.open', kind, ref),
        next: cursor => blobRead<MetadataPage>('page.next', cursor),
        close: cursor => state.connected ? blobRead<{ closed: boolean }>('page.close', cursor) : Promise.resolve({ closed: false }),
    }) : undefined;
    let agentWire: RemoteClient['agentWire'];
    if (local) {
        bridge.gapps = {
            list: () => read('gapps.list'),
            review: (folder) => read('gapps.review', folder),
            install: (folder, options) => read('gapps.install', folder, options),
            setOn: async (id, on) => { await read('gapps.setOn', id, on); },
            uninstall: async (id) => { await read('gapps.uninstall', id); },
            open: async (id) => { await read('gapps.open', id); },
            preview: async (id) => { await read('gapps.preview', id); },
            allowPreviewNetwork: async (id, allowed) => { await read('gapps.allowPreviewNetwork', id, allowed); },
            onChanged: (listener) => on(LOCAL_EVENTS.gapps, () => listener()),
        };
        bridge.marketplace = {
            search: (query, cursor) => cursor === undefined ? read('marketplace.search', query) : read('marketplace.search', query, cursor),
            prepare: (id, version) => read('marketplace.prepare', id, version),
            install: (token, consent) => read('marketplace.install', token, consent),
            discard: async token => { await read('marketplace.discard', token); },
        };
        // ONE limiter for every family on this connection: together they never ask the host to hold more than it can (Tynn #547).
        const limit = heldLimiter();
        /*
         * THE FEATURE SNAPSHOT (P4 family 11, Tynn #560): it has no bound of its own, so it crosses inline when small and
         * as one blob when not; a change is pushed as a revision, and the window re-reads: one read at a time, the latest last.
         */
        const decodeJson = <T>(read0: () => Promise<unknown>, agentId?: string): Promise<T> => limit(async () => {
            const result = await read0();
            if (!result || typeof result !== 'object' || !('jsonContent' in result)) return result as T;
            const content = (result as { jsonContent: { ref: string; blob: string } }).jsonContent;
            try {
                const readBytes = () => blobs!.readAll('features-json', content.blob);
                const bytes = agentId === undefined ? await readBytes() : await measureAgentReadAsync(agentId, 'blob', readBytes);
                const decode = () => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as T;
                return agentId === undefined ? decode() : measureAgentRead(agentId, 'decode', decode);
            }
            finally { await blobRead('content.release', content.ref); }
        });
        const snapshotNow = (): Promise<FeatureData> => decodeJson<FeatureData>(() => read('features.snapshot'));
        // A frame over the door's cap would end this window's connection, so a call that large is refused here, with a reason.
        const tooLargeForFrame = (args: readonly unknown[]): boolean => new TextEncoder().encode(JSON.stringify(args)).length > LOCAL_FRAME_LIMIT_BYTES - 4 * 1024;
        /*
         * P4 FAMILY 9A (Tynn #564): the snapshot and an agent's detail cross inline when small and as one blob when not. The
         * snapshot's push is inline when it fits a frame, else a revision the window re-reads; a subscribe reads at once.
         */
        const snapshotNow2 = (): Promise<GenieSnapshot> => decodeJson<GenieSnapshot>(() => read('snapshot'));
        const snapshotListeners = new Set<(snapshot: GenieSnapshot) => void>();
        let snapshotInline = 0, snapshotBusy = false, snapshotAgain = false;
        const rereadSnapshot = async (): Promise<void> => {
            if (snapshotBusy) { snapshotAgain = true; return; }
            snapshotBusy = true;
            try {
                do {
                    snapshotAgain = false;
                    const started = snapshotInline;
                    const snapshot = await snapshotNow2();
                    // A newer one came inline while this was read: that one stands.
                    if (started === snapshotInline) for (const listener of [...snapshotListeners]) listener(snapshot);
                } while (snapshotAgain);
            } catch (error) {
                console.warn(`[genie] the snapshot could not be read: ${error instanceof Error ? error.message : String(error)}`);
            } finally { snapshotBusy = false; }
        };
        on(LOCAL_EVENTS.snapshot, (raw) => {
            const event = raw as { snapshot?: GenieSnapshot };
            if (event.snapshot === undefined) { if (snapshotListeners.size > 0) void rereadSnapshot(); return; }
            snapshotInline += 1;
            for (const listener of [...snapshotListeners]) listener(event.snapshot);
        });
        Object.assign(bridge, {
            snapshot: snapshotNow2,
            subscribe: (listener: (snapshot: GenieSnapshot) => void) => { snapshotListeners.add(listener); void rereadSnapshot(); return () => { snapshotListeners.delete(listener); }; },
            agentDetail: (agentId: string) => decodeJson<AgentDetail | null>(() => read('agentDetail', agentId)),
        });
        // One order per agent: a blob read at the front never lets a later patch overtake it.
        type LocalAgentPayload = AgentPushPayload<Omit<AgentDetail, 'rows'>, TimedEvent>;
        const wires = new Map<string, Set<(payload: LocalAgentPayload) => void>>();
        const orders = new Map<string, Promise<void>>();
        /** Whose detail went before it was read (Tynn #1629): asked for whole again until one could be read, later each time. */
        const lost = new Map<string, { times: number; timer: ReturnType<typeof setTimeout> | null }>();
        const found = (agentId: string): void => { const l = lost.get(agentId); if (l?.timer) clearTimeout(l.timer); lost.delete(agentId); };
        const askWhole = (agentId: string): void => {
            const l = lost.get(agentId) ?? { times: 0, timer: null };
            if (l.timer !== null) return;
            lost.set(agentId, l);
            l.timer = setTimeout(() => { l.timer = null; if (wires.has(agentId) && state.connected) void call('agent.watch', agentId); }, ASK_WHOLE_MS[Math.min(l.times++, ASK_WHOLE_MS.length - 1)]);
        };
        on(LOCAL_EVENTS.agent, (raw) => {
            const { agentId, payload } = raw as { agentId: string; payload: unknown };
            orders.set(agentId, (orders.get(agentId) ?? Promise.resolve()).then(async () => {
                const value = await decodeJson<LocalAgentPayload>(async () => payload, agentId);
                if (value.rows.base === null) found(agentId);
                for (const listener of [...(wires.get(agentId) ?? [])]) listener(value);
            }).catch((error: unknown) => {
                console.warn(`[genie] an agent's detail could not be read: ${error instanceof Error ? error.message : String(error)}`);
                // It went before it was read (too old): every later patch would apply to nothing, and the page stand still.
                if (wires.has(agentId) && state.connected) askWhole(agentId);
            }));
        });
        agentWire = (agentId, onPayload) => {
            let set = wires.get(agentId);
            if (set === undefined) { set = new Set(); wires.set(agentId, set); }
            set.add(onPayload);
            // Watching (again) starts with the whole ledger, to every subscriber: one joining late holds no rows to patch.
            void call('agent.watch', agentId);
            return () => {
                const held = wires.get(agentId);
                if (!held) return;
                held.delete(onPayload);
                if (held.size > 0) return;
                wires.delete(agentId);
                orders.delete(agentId);
                found(agentId);
                if (state.connected) void call('agent.unwatch', agentId);
            };
        };
        // P4 family 9b (Tynn #563): the composer keeps a host's reason (a slash command the agent does not offer, Tynn #440).
        Object.assign(bridge, {
            prompt: (agentId: string, text: string, attachments?: readonly { name: string; type: string; bytes: Uint8Array }[], sendId?: string) => (attachments && attachments.length > 0
                ? promptWithFiles(agentId, text, attachments, sendId)
                : answer<{ ok: boolean; reason?: string; held?: true }>('prompt', agentId, text, ...named(sendId))),
        });
        const featureListeners = new Set<(data: FeatureData) => void>();
        let rereading = false, again = false;
        const reread = async (): Promise<void> => {
            if (rereading) { again = true; return; }
            rereading = true;
            try {
                do {
                    again = false;
                    const data = await snapshotNow();
                    for (const listener of [...featureListeners]) listener(data);
                } while (again);
            } catch (error) {
                // The next change reads again; a connection that went is said by the session.
                console.warn(`[genie] the feature snapshot could not be read: ${error instanceof Error ? error.message : String(error)}`);
            } finally { rereading = false; }
        };
        on(LOCAL_EVENTS.features, () => { if (featureListeners.size > 0) void reread(); });
        Object.assign(bridge.features, {
            snapshot: snapshotNow,
            // Reads at once: a subscribe is also a window coming back, and a revision sent while it was away is not sent again.
            subscribe: (listener: (data: FeatureData) => void) => { featureListeners.add(listener); void reread(); return () => { featureListeners.delete(listener); }; },
            soundData: (key: string) => decodeJson<string | null>(() => read('features.soundData', key)),
            // P4 (Tynn #560): an action and its result. The limiter holds only a result that came as a blob: an action can take long.
            act: async (action: FeatureAction) => {
                const result = await actWithImages(deckActionForWire(action), (wire) => {
                    if (tooLargeForFrame([wire])) throw new Error('this is too large to send to Genie in one piece');
                    return read<unknown>('features.act', wire);
                });
                if (!result || typeof result !== 'object' || !('jsonContent' in result)) return result as FeatureData;
                return decodeJson<FeatureData>(async () => result);
            },
            picked: async (paths: readonly string[]) => {
                if (tooLargeForFrame([paths])) throw new Error('too many files were picked to report in one piece');
                await read('features.picked', paths);
            },
        });
        // ONE KEPT IMAGE (Tynn #642): inline when small, one blob when not (RemoteHost's jsonResult); a refusal is an answer.
        Object.assign(bridge.agents, {
            attachment: async (agentId: string, attachmentId: string): Promise<AttachmentReply> => {
                try { return await decodeJson<AttachmentReply>(() => read('agents.attachment', agentId, attachmentId)); }
                catch (error) { return { ok: false, reason: error instanceof Error ? error.message : String(error) }; }
            },
        });
        // A QUESTION'S VISUALS (Tynn #1071): screenshots together are over the door's frame, so one blob when large (RemoteHost).
        if (bridge.questions) {
            Object.assign(bridge.questions, {
                visuals: async (id: string): Promise<{ ok: true; posts: DisplayPost[] } | { ok: false; reason: string }> => {
                    try { return await decodeJson<{ ok: true; posts: DisplayPost[] } | { ok: false; reason: string }>(() => read('questions.visuals', id)); }
                    catch (error) { return { ok: false, reason: error instanceof Error ? error.message : String(error) }; }
                },
            });
        }
        terminalClient = localTerminalClient({ read: blobRead, release: ref => blobRead('content.release', ref), blobs: blobs!, on, limit });
        bridge.terminals = terminalClient.terminals;
        bridge.artboard = localArtboardClient({ read: blobRead, release: ref => blobRead('content.release', ref), blobs: blobs!, uploads: uploads!, pages: pages!, limit });
        bridge.chatDrafts = localDraftsClient({ read: blobRead, release: ref => blobRead('content.release', ref), blobs: blobs!, uploads: uploads!, pages: pages!, limit });
        const files = localFilesClient({ read: blobRead, release: ref => blobRead('content.release', ref), blobs: blobs!, uploads: uploads!, pages: pages!, limit });
        Object.assign(bridge.files, files.files); bridge.repo = files.repo;
        filesWatches = localFilesWatchClient({ read: blobRead, decode: filesContentReader({ release: ref => blobRead('content.release', ref), blobs: blobs!, pages: pages! }), on: listener => on(LOCAL_EVENTS.files, listener), refusal: reason => setState({ lastRefusal: reason }), limit });
        Object.assign(bridge.files, filesWatches.files);
    }
    /*
     * THE TYNN TAB (P4 family 12, Tynn #561), here and in a window on another of the owner's computers (Tynn #1832): the host
     * says who may use it (core/owners-tynn.ts), and App draws it only for them (tynn-door.ts). Following a board, the
     * issues or the Features page is BY SUBSCRIPTION: the watch is this connection's, its signals come on `local-tynn`
     * (`tynn` from another computer) for the kind and workspace it watches, and stopping releases it.
     */
    const tynnFollow = (kind: TynnWatchKind) => (workspaceId: string, listener: (signal: never) => void): (() => void) => {
        let watchId: number | null = null;
        let stopped = false;
        const off = on(local ? LOCAL_EVENTS.tynn : TYNN_EVENT, (payload) => {
            const e = payload as TynnWatchEvent;
            if (e.kind === kind && e.workspaceId === workspaceId) listener(e.signal as never);
        });
        void call('tynn.watch', kind, workspaceId).then((r) => {
            const id = r.ok && typeof r.value === 'number' ? r.value : null;
            if (id === null) return;
            if (stopped) void call('tynn.unwatch', id);
            else watchId = id;
        });
        return () => {
            stopped = true;
            off();
            if (watchId !== null) void call('tynn.unwatch', watchId);
            watchId = null;
        };
    };
    // Another computer that refuses or is gone says so in the tab, in the shape of Tynn's own refusals. This machine's window hears of it as before.
    const tynnAnswer = async (method: RemoteMethod, ...args: unknown[]): Promise<unknown> => {
        if (local) return read(method, ...args);
        const r = await call(method, ...args);
        return r.ok ? r.value : { ok: false, state: 'error', reason: r.reason };
    };
    Object.assign(bridge.workspaces, {
        tynnBoard: (id: string, scope: unknown) => tynnAnswer('workspaces.tynnBoard', id, scope),
        tynnBoardAction: (id: string, input: unknown) => tynnAnswer('workspaces.tynnBoardAction', id, input),
        tynnPage: (id: string, page: unknown, query: unknown) => tynnAnswer('workspaces.tynnPage', id, page, query),
        tynnPageAction: (id: string, input: unknown) => tynnAnswer('workspaces.tynnPageAction', id, input),
        tynnBoardChanges: (id: string, scope: unknown, cursor: string, ids: readonly string[]) => tynnAnswer('workspaces.tynnBoardChanges', id, scope, cursor, Array.isArray(ids) ? [...ids] : ids),
        tynnIssues: (id: string, filters: unknown) => tynnAnswer('workspaces.tynnIssues', id, filters),
        tynnIssueAction: (id: string, input: unknown) => tynnAnswer('workspaces.tynnIssueAction', id, input),
        tynnIssueChanges: (id: string, filters: unknown, cursor: string, ids: readonly string[]) => tynnAnswer('workspaces.tynnIssueChanges', id, filters, cursor, Array.isArray(ids) ? [...ids] : ids),
        tynnBoardWatch: tynnFollow('board'),
        tynnIssuesWatch: tynnFollow('issues'),
        tynnFeaturesWatch: tynnFollow('features'),
    });
    // The host's password prompt for an elevated step this client clicked (Tynn #973). The event carries no secret; the
    // password goes back once, as the answer's argument, and nowhere else: never kept, logged or sent on any other channel.
    if (options.elevationPrompt) {
        bridge.elevation = {
            onPrompt: (listener) => on(ELEVATION_EVENT, (payload) => { const event = elevationPromptEvent(payload); if (event) listener(event); }),
            answer: async (id, password) => {
                const r = await call(ELEVATION_ANSWER_METHOD, id, password);
                return r.ok && r.value === true;
            },
        };
    }

    return {
        bridge,
        ...(blobs ? { blobs } : {}),
        ...(uploads ? { uploads } : {}),
        ...(pages ? { pages } : {}),
        ...(localOwner ? { localOwner } : {}),
        ...(agentWire ? { agentWire } : {}),
        shares: {
            list: (workspaceId) => answer('tynnNetwork.shares.list', workspaceId),
            mint: (input) => answer('tynnNetwork.shares.mint', input),
            revoke: (linkId) => answer('tynnNetwork.shares.revoke', linkId),
        },
        ready,
        state: () => state,
        onState: (l) => { stateListeners.add(l); return () => { stateListeners.delete(l); }; },
        takeBaton: (opts) => (opts?.force === true ? control('baton.take', { force: true }) : control('baton.take')),
        releaseBaton: async () => { await control('baton.release'); },
        requestHostUpdate: async () => {
            const r = await call('host.update');
            return r.ok ? { ok: true as const, value: r.value as HostUpdateAnswer } : { ok: false as const, reason: r.reason };
        },
        checkHost: async () => {
            const view = hostUpdate(offer, offerOf(await read<Record<string, unknown>>('host.version')));
            const next = state.compatible === false ? { ...view, compatible: false } : view;
            setState({ hostUpdate: next });
            return next;
        },
        refreshBaton,
        clearRefusal: () => setState({ lastRefusal: null, needsBaton: false }),
        lock: () => control('host.lock'),
        unlock: () => control('host.unlock'),
        close: () => transport.close(),
    };
}
