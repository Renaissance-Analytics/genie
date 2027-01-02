import { AsyncLocalStorage } from 'node:async_hooks';
import type { AgentRecord } from '../core/identity.js';
import { agentAddress } from '../core/inbox.js';
import { WorkBook, type AtWork, type Listed } from '../core/at-work.js';
import { changesTools, goesFirst, isStart, lanesOf, listedFeature, sameFeature, thingOf, waitWords } from '../core/feature-press.js';
import { StopMarks, stoppedFirst } from './stop-marks.js';
import { answerOf, changedParts, withChange, type FeatureChange } from './feature-parts.js';
import { askedFor } from './not-started.js';
import { TakenBack, WorkLanes, type LaneSays } from './work-lanes.js';
import { LatestPush } from '../core/latest-push.js';
import type { Resolution } from '../core/inbox.js';
import { hasFullControl } from '../core/full-control.js';
import { tynnUse } from '../core/owners-tynn.js';
import type { CallContext } from '../core/remote-protocol.js';
import type { GenieMailSection } from '../core/genie-mail-inbox.js';
import { isInboxRead, isMailRead, type InboxRead, type MailRead } from '../core/mail-reads.js';
import type { FeatureAction, FeatureData, InboxSection } from '../renderer/features.js';
import type { AttentionStore } from './attention-store.js';
import type { FlowsApi } from './flows-host.js';
import type { InboxStore } from './inbox-store.js';
import type { KnowledgeStore } from './knowledge-store.js';
import type { SettingsStore } from './settings-store.js';
import { applyPersonalFeatureAction, customSoundData, inboxAnswers, personalFeatureSnapshot, type PersonalFeatureServices } from './feature-personal.js';
import type { FeaturePorts, FeatureState } from './feature-ipc.js';
import type { InstallOptions } from './toolchain-ops.js';
import type { DeckItem } from '../core/deck.js';
import { deckRefusalLine } from '../core/deck-refusal.js';
import type { DeckAnswerPorts } from './deck-answer.js';
import { MAIN_ERROR_DECK_PREFIX } from '../core/main-errors.js';
import { applyDeckFeatureAction } from './feature-deck.js';
import { applyFeatureControlAction } from './feature-controls.js';
import { featureOriginOf, HostPicks } from './host-picks.js';
import type { HostingApi } from './hosting-host.js';
import type { ProcessBookApi } from './processes-host.js';
import type { ProcessScheduler } from './process-scheduler.js';
import type { SupervisorApi } from './process-supervisor.js';
import type { DefaultLang } from '../core/toolchain-defaults.js';
import { applyHostingFeatureAction, hostingFeatureSnapshot, sitePins, type HostingFeaturePorts, type HostingFeatureServices } from './feature-hosting.js';
import { trustSteps } from './hosting-trust.js';
import { applyMachineFeatureAction, machineFeatureSnapshot, type MachineFeaturePorts, type MachineFeatureServices } from './feature-machine.js';
import { applyToolchainCoreFeatureAction, readLanguages, rowsOfLang, toolOfAction, toolchainSection, type ToolchainCheckControl } from './feature-toolchain.js';
import type { ElevatedBatch, ElevatedResult, Elevate } from '../core/elevation.js';
import { LongWait } from './feature-waits.js';
import { mailShow, PersonMail, type PersonMailPort } from './feature-mail.js';

/** Owned machine contributors. Supplying these ports never constructs another service graph. */
export interface HostFeatureMachinePorts {
    readonly services: Omit<MachineFeatureServices, 'settings'>;
    readonly effects: MachineFeaturePorts;
    readonly effectsFor?: (context: CallContext) => MachineFeaturePorts;
    readonly onChange: (listener: () => void) => () => void;
}

/** The canonical host dependencies for service/site/process reads and actions. */
export interface HostFeatureHostingPorts {
    readonly api: Pick<HostingApi, 'sites' | 'envelopeSites' | 'engines' | 'routes' | 'trust' | 'engineStatuses'
        | 'startEngine' | 'startDocker' | 'dockerStartedBy' | 'dockerView' | 'onDockerChange' | 'stopEngine' | 'removeEngine' | 'engineDependents' | 'updateEngine' | 'hostingProblems'
        | 'externalFrontDoor' | 'onFrontDoorChange' | 'syncHosts' | 'retryFrontDoor' | 'trustCertificate'>;
    readonly supervisor: SupervisorApi;
    readonly processes: ProcessBookApi;
    readonly processScheduler: Pick<ProcessScheduler, 'runNow'>;
    readonly workspaceVisible: (workspaceId: string) => boolean;
    readonly engineStatusWaitMs?: number;
}

/** Only effects in the admitted caller's own window. Resolution never chooses another window. */
export interface HostFeaturePresentation extends Pick<FeaturePorts, 'rendererNotice' | 'mainErrors' | 'openInBrowser'> {
    readonly openFlowEditor?: (route: string) => void | Promise<void>;
    readonly openExternal?: (url: string) => Promise<void>;
    readonly browser?: {
        snapshot(): { url: string | null; canGoBack: boolean; canGoForward: boolean };
        navigate(url: string): Promise<void>;
        back(): void | Promise<void>;
        forward(): void | Promise<void>;
        reload(): void | Promise<void>;
    };
    readonly githubOpen?: NonNullable<FeaturePorts['githubAccount']>['openPage'];
    readonly tailscaleInstall?: NonNullable<FeaturePorts['tailscale']>['install'];
}

/** Canonical Deck owners, supplied once; UI-only error effects are resolved separately for the caller. */
export interface HostFeatureDeckPorts extends Omit<DeckAnswerPorts, 'mainErrors' | 'hostErrors'> {
    /** What genie-host survived (Tynn #1362), as a window here or elsewhere is shown it; asked only for a caller with full control. */
    readonly hostErrors?: { items(here: boolean): readonly DeckItem[]; dismiss(id: string): boolean };
    readonly attention: DeckAnswerPorts['attention'] & Pick<AttentionStore, 'dismiss' | 'dismissMany' | 'dismissOlderThan'>;
    deckItems(): readonly DeckItem[];
}

/** Owned contributor ports; existing services are supplied, never composed again by the aggregator. */
export interface HostFeaturesPorts {
    readonly settings: Pick<SettingsStore, 'snapshot' | 'get' | 'set' | 'reset' | 'onChange'>;
    readonly knowledge: Pick<KnowledgeStore, 'summaries' | 'search' | 'add' | 'get'>;
    readonly flows: FlowsApi;
    readonly inbox: Pick<InboxStore, 'all' | 'unread' | 'involving' | 'send' | 'receive' | 'attachmentForPerson' | 'deleteThread' | 'onSend' | 'onRead'> & Partial<Pick<InboxStore, 'closed' | 'onOpen'>>;
    readonly attention: Pick<AttentionStore, 'asked'>;
    readonly roster: () => readonly AgentRecord[];
    readonly workspaceSlugs?: () => ReadonlyMap<string, string>;
    readonly slowPart?: FeaturePorts['slowPart'];
    readonly lifecycleLog?: (line: string) => void;
    /** What is under way is another list now: for what shows it and is no window of this host's features (the Genie browser, Tynn #1285). */
    readonly atWorkChanged?: (list: readonly AtWork[]) => void;
    readonly resolveAddress: (address: string) => Resolution;
    readonly mailRefusal: (address: string) => string | null;
    /** The person writes to this agent themselves (feature-personal.ts). */
    readonly personWrites?: (agentId: string) => () => void;
    readonly workspaceIds: () => readonly string[];
    readonly runFlow: (id: string) => Promise<unknown>;
    /** The person's Stop on a flow's run (Tynn #833). Absent = this host cannot stop runs. */
    readonly stopFlow?: (id: string) => Promise<{ ok: boolean; reason?: string }>;
    /** Resume now for the provider limit holding this agent's login (Tynn #749). */
    readonly resumeAgentLimit?: (agentId: string) => void;
    readonly refreshPlugins: () => Promise<void>;
    readonly applyRemote: () => Promise<void>;
    readonly hosting?: HostFeatureHostingPorts;
    readonly machine?: HostFeatureMachinePorts;
    /** Resolved by trusted composition for this admitted connection only; no newest-window fallback. */
    readonly presentation?: (context: CallContext) => HostFeaturePresentation | null;
    readonly system?: Pick<FeaturePorts, 'safeMode' | 'hangNotice'>;
    readonly deck?: HostFeatureDeckPorts;
    /**
     * A feature's login (toolchain.login, Tynn #896): the provider's own login, started on this host for this caller, whose
     * window shows it (host-sign-ins.ts). Absent = this host cannot start one.
     */
    readonly signIn?: (provider: string, context: CallContext) => Promise<{ ok: true } | { ok: false; reason: string }>;
    /**
     * ELEVATION, ASKED IN THE CLIENT THAT CLICKED (Tynn #973; main/elevation-broker.ts): the host's elevation for one caller,
     * which a toolchain install or update runs its elevated plan through; the answer to its password prompt; and a
     * connection that left. Absent = this host elevates nothing (an elevated plan is refused with why).
     */
    /** GENIE MAIL for the sidebar Inbox (Tynn #1135): the shared Mailpit, every workspace's inboxes. Absent = no Genie Mail here. */
    readonly mail?: PersonMailPort;
    readonly elevation?: {
        elevateFor(context: CallContext): Elevate | undefined;
        answer(connectionId: string, id: unknown, password: unknown): boolean;
        dropConnection(connectionId: string): void;
    };
}

const emptyState = (): FeatureState => ({ toolStatuses: null, knowledgeQuery: '' });

/** Caller view caches are disposable; durable business state stays in its owned service. */
export const HOST_FEATURE_CALLER_LIMIT = 64;
const CALLER_PENDING_LIMIT = 32;

interface FeatureCaller {
    state: FeatureState;
    picks: HostPicks;
    /** Which press set each part of the view last. */
    readonly last: Map<keyof FeatureState, number>;
    pending: number;
    live: boolean;
}

/** One who waits for a piece of work, with the connection it asked over: its right to ask, and where it is asked back. */
interface FeatureAsker { readonly caller: FeatureCaller; readonly context: CallContext }
/** All who wait for one piece of work (Tynn #1369), and whose view has what it changed. */
interface FeatureAskers { readonly each: Set<FeatureAsker>; readonly kept: Set<FeatureCaller> }
/** One of them who is still there. */
const present = ({ each }: FeatureAskers): FeatureAsker | undefined => [...each].find((one) => one.caller.live);
const NOT_STARTED = 'It was not started: the window that asked for it was closed';

/**
 * The host aggregator (Tynn #720), over owned services and shared business rules.
 * Caller views are transient; this opens no store or scheduler of its own.
 */
export class HostFeatures {
    readonly #services: PersonalFeatureServices;
    readonly #hosting: HostingFeatureServices | undefined;
    readonly #hostingPorts: HostingFeaturePorts;
    readonly #machine: MachineFeatureServices | undefined;
    readonly #callers = new Map<string, FeatureCaller>();
    readonly #listeners = new Set<(data: FeatureData) => void>();
    readonly #offs: Array<() => void>;
    readonly #push: LatestPush<FeatureData>;
    readonly #repairingCli = new Set<string>();
    /** Tynn #714: the "Check for updates" run's control (Stop reaches the run through it) and its live rows, pushed as it moves. */
    readonly #checkControl: ToolchainCheckControl = { running: false, stop: false };
    readonly #checkRuns = new Map<symbol, NonNullable<FeatureState['toolchainCheckRun']>>();
    readonly #work = new Map<symbol, NonNullable<FeatureState['toolchainUpdating']>>();
    #toolFacts: Pick<FeatureState, 'toolStatuses' | 'toolchainCheckedAt'> = { toolStatuses: null };
    /** Who hears each new reading of the host's tools (genie-host's activity recorder: a tool under its security floor, Tynn #1139). */
    readonly #toolListeners = new Set<(tools: NonNullable<FeatureState['toolStatuses']>) => void>();
    /** The newest list of each language, its default and why an older patch is kept, shared by every caller (Tynn #1066, #1237): an update in the background, or in another window, changes them for all. */
    #shared: SharedToolchain = {};
    /** What changed in the background, and when: an action that began before it read the lists too early (Tynn #1396). */
    readonly #cameByItself = new Map<Came, number>();
    #cameCount = 0;
    /** How often a check asked for each tool: an answer to a question from before writes over nothing (Tynn #1769). */
    readonly #askedAnew = new Map<string, number>();
    #firstLook: 'not yet' | 'under way' | 'over' = 'not yet';
    #seq = 0;
    #closed = false;
    readonly #busy = new Map<symbol, string>();
    /** What is under way, for the buttons of every window (Tynn #1285). */
    readonly #atWork = new WorkBook(() => { this.#changed(); this.ports.atWorkChanged?.(this.#atWork.list()); }, (line, work) => { this.ports.lifecycleLog?.(work ? `${line} (${work.of.split(' ')[0]})` : line); }, WORK_SHOWN_AFTER_MS);
    /** What each press waits for (Tynn #1369): only what was asked before it, of the same thing, by anybody. The Toolchain's own work waits in its lanes. */
    readonly #lanes = new WorkLanes((says) => { this.#said(says, false); }, (line) => { this.ports.lifecycleLog?.(line); });
    /** The presses under way, by their work. `began`: a part of it was done, so it is taken back no more. */
    readonly #presses = new Map<symbol, { readonly action: FeatureAction; readonly key: string | null; readonly listed: Listed | null; readonly askers: FeatureAskers; readonly wait: LongWait; began: boolean; waits?: boolean; takeBack?: (() => void) | undefined; end?: (() => void) | undefined }>();
    /** Genie is about to stop (Tynn #1535): what waits for its turn meanwhile, by its press, and who writes it down. */
    #held: { readonly what: Map<symbol, string>; readonly tell: (what: readonly string[]) => void } | null = null;
    #asked = 0;
    /** Which Stops came since a start was asked (Tynn #1285). */
    readonly #stops = new StopMarks();
    /** The long work under way that another press joins (core/feature-press.ts `sameFeature`). */
    readonly #joined = new Map<string, FeatureAskers>();
    readonly #activeWork = new Set<symbol>();
    /** Which tool each piece of toolchain work is about. */
    readonly #tools = new Map<symbol, { tool: string; version?: string; work?: { action: string; of: string }; began: number }>();
    readonly #progressContext = new AsyncLocalStorage<symbol>();
    /** The sidebar Inbox's Genie Mail (Tynn #1135); null = no Genie Mail here. Watched while a window listens. */
    readonly #mail: PersonMail | null;
    #mailUnwatch: (() => void) | null = null;

    constructor(readonly ports: HostFeaturesPorts) {
        this.#services = {
            settings: ports.settings, knowledge: ports.knowledge, flows: ports.flows, inbox: ports.inbox, attention: ports.attention,
            agentAddresses: () => ports.roster().map(record => ({ address: agentAddress(record, ports.workspaceSlugs?.() ?? new Map()), agentId: record.id, name: record.name })),
            resolveAddress: address => ports.resolveAddress(address), mailRefusal: address => ports.mailRefusal(address), ...(ports.personWrites ? { personWrites: (id: string) => ports.personWrites!(id) } : {}),
            workspaceIds: () => ports.workspaceIds(), flowScheduler: { runNow: id => ports.runFlow(id), ...(ports.stopFlow ? { stopRun: (id: string) => ports.stopFlow!(id) } : {}) },
            ...(ports.resumeAgentLimit ? { resumeAgentLimit: (id: string) => ports.resumeAgentLimit!(id) } : {}),
            pluginsRefresh: () => ports.refreshPlugins(),
        };
        const h = ports.hosting;
        this.#hosting = h ? {
            sites: h.api.sites, engines: h.api.engines, envelopeSites: h.api.envelopeSites, supervisor: h.supervisor,
            routes: () => h.api.routes(), engineStatuses: () => h.api.engineStatuses(),
            startDocker: () => h.api.startDocker('person'), dockerView: () => h.api.dockerView(),
            startEngine: id => h.api.startEngine(id), stopEngine: id => h.api.stopEngine(id),
            removeEngine: (id, options) => h.api.removeEngine(id, options),
            engineDependents: id => h.api.engineDependents(id), updateEngine: (id, options) => h.api.updateEngine(id, options),
            trustSteps: () => trustSteps(h.api.trust.entries()), leavingOut: () => h.api.trust.leavingOut?.() ?? [], workspaceVisible: id => h.workspaceVisible(id),
            get externalFrontDoor() { return h.api.externalFrontDoor; }, hostingProblems: () => h.api.hostingProblems(),
            trustCertificate: () => h.api.trustCertificate(), syncHosts: () => h.api.syncHosts(), retryFrontDoor: () => h.api.retryFrontDoor(),
        } : undefined;
        this.#hostingPorts = h ? { processes: h.processes, processScheduler: h.processScheduler,
            engineStatusWaitMs: h.engineStatusWaitMs, onEngineStatusesLate: () => this.#changed() } : {};
        const m = ports.machine;
        this.#machine = m ? {
            settings: ports.settings, remote: m.services.remote, pairing: m.services.pairing,
            plugins: m.services.plugins, pluginsDir: m.services.pluginsDir, workspaceTrust: m.services.workspaceTrust,
            catalogDefinitions: () => m.services.catalogDefinitions(), integrations: () => m.services.integrations(),
            syncAgentDocs: (...args) => m.services.syncAgentDocs(...args), syncConfig: (...args) => m.services.syncConfig(...args),
        } : undefined;
        // Invalidations carry facts, never a caller's query, form or action-only answer.
        this.#push = new LatestPush({ build: () => this.#snapshot(emptyState()), deliver: data => {
            if (!this.#closed) for (const listener of this.#listeners) listener(data);
        } });
        const changed = () => this.#changed();
        this.#mail = ports.mail ? new PersonMail(ports.mail, changed) : null;
        this.#offs = [ports.settings.onChange(changed), ports.flows.onChange(changed), ports.inbox.onSend(changed), ports.inbox.onRead(changed), ports.inbox.onOpen?.(changed) ?? (() => undefined)];
        if (h) this.#offs.push(h.api.engines.onChange(changed), h.api.sites.onChange(changed), h.processes.onChange(changed),
            h.api.engines.onChanging(changed), h.supervisor.onChange(changed), h.supervisor.onOutput(changed), h.api.onFrontDoorChange(changed), h.api.onDockerChange(changed), h.api.trust.onVerdict(changed), h.api.trust.onLeavingOut?.(changed) ?? (() => {}));
        if (m) this.#offs.push(m.onChange(changed));
    }

    async snapshot(context: CallContext): Promise<FeatureData> {
        this.#check(context);
        const caller = this.#touch(context.connectionId);
        const answer = await this.#snapshot(caller?.state ?? emptyState(), context);
        this.#check(context);
        return answer;
    }

    async act(action: FeatureAction, context: CallContext): Promise<FeatureData> {
        try {
            this.#check(context);
            const caller = this.#caller(context.connectionId);
            if (caller.pending >= CALLER_PENDING_LIMIT && !goesFirst(action)) throw new Error('this feature caller has too many pending actions; wait for them to finish');
            caller.pending++;
            // Reading mail changes nothing another action goes by, so it waits for none (Tynn #1447).
            if (isMailRead(action)) try { return await this.#readMail(action, context, caller); } finally { caller.pending--; }
            // Nor does reading the AgentInbox (Tynn #1458).
            if (isInboxRead(action)) try { return await this.#readInbox(action, context, caller); } finally { caller.pending--; }
            // Beside everything else this window asked: only what is about the same thing waits, whichever window asked (Tynn #1369).
            const thing = thingOf(action), first = goesFirst(action);
            if (thing !== null && first) this.#stops.stopped(thing);
            const overtaken = thing !== null && isStart(action) ? this.#stops.since(thing) : () => false;
            const asked = ++this.#asked, listed = listedFeature(action), token = Symbol('feature work');
            try {
                if (action.kind === 'work.takeBack' || action.kind === 'work.end') this.#letGo(action, context);
                else {
                    // One that joins another is that one's work: listed once, and taken back with it. The work is everybody's who waits for
                    // it, not the first one's: it goes on for whoever is still there.
                    const same = sameFeature(action), joined = same === undefined ? undefined : this.#joined.get(same);
                    const askers: FeatureAskers = joined ?? { each: new Set(), kept: new Set() }, me: FeatureAsker = { caller, context };
                    askers.each.add(me);
                    const over = () => { if (same !== undefined && this.#joined.get(same) === askers) this.#joined.delete(same); };
                    const keep = (change: FeatureChange, by: FeatureCaller) => { if (!askers.kept.has(by)) { askers.kept.add(by); if (by.live) by.state = withChange(by.state, change, by.last).state; } };
                    this.#presses.set(token, { action, key: listed ? `${listed.work.action} ${listed.work.of}` : null, listed: listed && !joined ? this.#atWork.begin(listed.work, { most: listed.most, stays: listed.stays }) : null, askers, began: false, wait: new LongWait(action.kind, this.ports.lifecycleLog) });
                    if (same !== undefined && !joined) this.#joined.set(same, askers);
                    let change: FeatureChange;
                    try {
                        change = await this.#progressContext.run(token, () => this.#lanes.run({ lanes: lanesOf(action, context.connectionId), says: waitWords(action), kind: action.kind, same, first, heldToo: changesTools(action), run: async () => {
                            try {
                                if (overtaken()) throw new Error(stoppedFirst('It'));
                                this.#check(context);
                                const by = present(askers); if (!by) throw new Error(NOT_STARTED);
                                this.#activeWork.add(token);
                                const about = toolOfAction(action); if (about) { this.#tools.set(token, { ...about, ...(listed ? { work: listed.work } : {}), began: performance.now() }); this.#changed(); }
                                const done = await this.#actInContext(action, askers, by, token, asked);
                                for (const one of askers.each) keep(done, one.caller);
                                return done;
                            } finally {
                                // No longer listed in its own answer (Tynn #1285), nor before what waited for it begins.
                                this.#activeWork.delete(token); if (this.#tools.delete(token)) this.#changed();
                                over(); this.#over(token);
                            }
                        } }));
                    } finally { askers.each.delete(me); if (askers.each.size === 0) over(); this.#over(token); }
                    this.#check(context);
                    // One who asked for the same has the same answer.
                    keep(change, caller);
                    return await this.#answer(caller, context, change);
                }
            } catch (error) {
                // Taken back before it began: nothing was done, and nothing is refused.
                if (!(error instanceof TakenBack)) throw error;
                this.#check(context);
                if (!caller.live) throw new Error(NOT_STARTED);
            } finally { caller.pending--; }
            return await this.#answer(caller, context);
        } catch (error) {
            if (action.kind.startsWith('deck.')) this.ports.lifecycleLog?.(deckRefusalLine(action, error));
            throw error;
        }
    }

    async #answer(caller: FeatureCaller, context: CallContext, change?: FeatureChange): Promise<FeatureData> {
        let answer: FeatureData;
        try { answer = await this.#snapshot({ ...caller.state, ...(change ? answerOf(change) : {}) }, context); } catch (error) {
            // What the action came to is kept, and this answer does not bring it: the windows read again (Tynn #1494).
            if (change) this.#changed();
            throw error;
        }
        this.#check(context);
        return answer;
    }

    /** Something of this machine that is no feature action, listed for every window as those are. */
    during<T>(work: AtWork, run: () => Promise<T>): Promise<T> { return this.#atWork.during(work, run); }

    #over(token: symbol): void { const press = this.#presses.get(token); if (press) { this.#presses.delete(token); press.listed?.end(); } }

    /** What waits is taken back, what runs is ended: by whoever may change things here, whoever asked for it. */
    #letGo(action: Extract<FeatureAction, { kind: 'work.takeBack' | 'work.end' }>, context: CallContext): void {
        if (!hasFullControl(context)) throw new Error('only someone with full control of this machine stops what it is doing');
        const key = `${String(action.action)} ${String(action.of)}`;
        for (const [token, press] of [...this.#presses].filter(([, one]) => one.key === key)) {
            const let_go = action.kind === 'work.end' ? press.end : press.takeBack;
            let_go?.();
            // The person wants it no more: nothing is said of it later.
            if (let_go && this.#held?.what.delete(token)) this.#tellHeld();
        }
    }

    /** Genie is about to stop (Tynn #1535): what waits is not begun. `tell` gets what waits, as it changes, for the next host to say. */
    hold(tell: (what: readonly string[]) => void): void {
        if (this.#held) return;
        this.#held = { what: new Map(), tell };
        this.#lanes.hold();
        for (const [token, press] of this.#presses) if (press.waits) this.#keepHeld(token);
    }

    /** It does not stop after all. */
    release(): void { const held = this.#held; this.#held = null; held?.tell([]); this.#lanes.release(); }

    /** A look, and one that joined another's work, are not named: the first changes nothing, the second is that work. */
    #keepHeld(token: symbol): void {
        const press = this.#presses.get(token);
        if (!this.#held || !press?.listed || press.began || this.#held.what.has(token)) return;
        this.#held.what.set(token, askedFor(press.action)); this.#tellHeld();
    }

    #tellHeld(): void { this.#held?.tell([...this.#held.what.values()]); }

    /** A lane of the Toolchain speaks to the press it was asked in: it waits, it runs, it is over (work-lanes.ts). */
    laneSays(says: LaneSays): void { this.#said(says, true); }

    /** `begins`: what runs there does something. In the features' own lanes it may come to a wait in the Toolchain's first. */
    #said(says: LaneSays, begins: boolean): void {
        const token = this.#progressContext.getStore(), press = token === undefined ? undefined : this.#presses.get(token);
        if (!press) return;
        const waits = says !== null && 'waits' in says ? says.waits : null;
        if (waits) press.wait.waits(waits.behind ?? 'toolchain'); else if (says !== null) press.wait.over(); else press.wait.drop();
        if (begins && says !== null && 'runs' in says) press.began = true;
        press.waits = waits !== null;
        // Its window may go before this host does: what is over without having begun stays on the list.
        if (waits) this.#keepHeld(token!); else if (says !== null && this.#held?.what.delete(token!)) this.#tellHeld();
        press.takeBack = press.began ? undefined : waits?.takeBack; press.end = waits ? waits.end : says !== null && 'runs' in says ? says.runs.end : undefined;
        press.listed?.waits(waits?.for ?? null, press.takeBack !== undefined); press.listed?.stops(press.end !== undefined);
    }

    /** The password is asked of one who is still there. Its window closed with the question open: the next one is asked. */
    async #elevated(askers: FeatureAskers, by: FeatureAsker, batch: ElevatedBatch): Promise<ElevatedResult> {
        for (;;) {
            const one = present(askers) ?? by, elevate = this.ports.elevation?.elevateFor(one.context);
            if (!elevate) return { kind: 'refused', reason: 'nobody is there to be asked for the administrator password; nothing was run' };
            const said = await elevate(batch);
            if (said.kind !== 'refused' || one.caller.live || !present(askers)) return said;
        }
    }

    async #actInContext(action: FeatureAction, askers: FeatureAskers, by: FeatureAsker, token: symbol, asked: number): Promise<FeatureChange> {
        const { caller, context } = by;
        const kept = withSharedToolchain(caller.state, this.#shared), state = this.#toolFacts.toolStatuses === null ? kept : { ...kept, ...this.#toolFacts };
        const next = { ...state };
        const cameBefore = this.#cameCount;
        /** The tools this action's own check asked for, and what had come by then. */
        const askedHere = new Map<string, number>();
        const ui = this.#presentation(context, needsPresentation(action));
        if (action.kind.startsWith('browser.') && !ui?.browser) throw new Error(OWN_WINDOW);
        if (action.kind === 'remote.answerPair' && context.origin !== 'local-window') {
            throw new Error('a device is allowed on this machine’s own screen, never from another device');
        }
        if (action.kind === 'remote.setMode' && context.origin !== 'local-window') {
            throw new Error('who may change things here is set on this machine’s own screen, never from another device');
        }
        if (action.kind === 'remote.setAgentMail' && context.origin !== 'local-window') {
            throw new Error('whose agents may write here is set on this machine’s own screen, never from another device');
        }
        if (action.kind === 'remote.askLock' && context.origin !== 'local-window') {
            throw new Error('whether this machine is still locked is asked on its own screen, never from another device');
        }
        const machine = this.ports.machine?.effectsFor?.(context) ?? this.ports.machine?.effects;
        const tc = machine?.toolchain;
        // This caller's elevation (Tynn #973): an elevated install or update asks THIS connection for the password, or another that asked for the same.
        const elevate: Elevate | undefined = this.ports.elevation?.elevateFor(context) && ((batch) => this.#elevated(askers, by, batch));
        const keyring = machine?.keyring;
        const effects: MachineFeaturePorts = { ...machine,
            // The keyring's Install asks THIS connection for the password too (Tynn #973).
            ...(keyring ? { keyring: { ...keyring, fix: () => keyring.fix(elevate), ...(keyring.press ? { press: () => keyring.press!(elevate) } : {}) } } : {}),
            ...(tc ? { toolchain: { ...tc,
            ...(tc.install ? { install: (tool: string, consent: boolean, _elevate?: unknown, options?: InstallOptions) => (options ? tc.install!(tool, consent, elevate, options) : tc.install!(tool, consent, elevate)) } : {}),
            update: (tool: string, version?: string, progress?: (step: string | null) => void, _elevate?: unknown, options?: { readonly systemUpdate?: boolean }) => (options ? tc.update(tool, version, progress, elevate, options) : tc.update(tool, version, progress, elevate)),
            // Tynn #970: Docker's Start asks THIS connection too.
            ...(tc.startDocker ? { startDocker: () => (this.ports.hosting ? this.ports.hosting.api.dockerStartedBy(() => tc.startDocker!(elevate)) : tc.startDocker!(elevate)) } : {}),
            ...(tc.checkTool ? { checkTool: (tool: string) => {
                askedHere.set(tool, this.#cameCount);
                this.#askedAnew.set(tool, (this.#askedAnew.get(tool) ?? 0) + 1);
                return tc.checkTool!(tool);
            } } : {}),
            login: async provider => {
                const started = await this.ports.signIn?.(provider, context);
                if (!started) return { ok: false, reason: 'this host cannot start a sign-in' };
                return started.ok ? { ok: true } : { ok: false, reason: started.reason };
            },
            checking: run => {
                if (this.#closed) return;
                if (run) this.#checkRuns.set(token, run); else this.#checkRuns.delete(token);
                this.#changed();
                tc.checking?.(run);
            },
            updating: row => {
                if (!this.#closed) {
                    if (row) this.#work.set(token, row); else this.#work.delete(token);
                    this.#changed();
                    tc.updating?.(row);
                }
            },
        } } : {}) };
        const deck = this.ports.deck;
        try {
            const handled = await this.#applyMail(action, next, context) || await applyPersonalFeatureAction(this.#services, action, state, next,
                { remoteAccess: { apply: () => this.ports.applyRemote() }, ...(ui?.openFlowEditor ? { openFlowEditor: route => ui.openFlowEditor!(route) } : {}) },
                featureOriginOf(context, caller.picks))
                || (this.#hosting ? await applyHostingFeatureAction(this.#hosting, action, state, next,
                    { ...this.#hostingPorts, ...(ui?.openInBrowser ? { openInBrowser: url => ui.openInBrowser!(url) } : {}),
                        // Tynn #1103: a site's "Open in your browser" opens in THIS caller's normal browser.
                        ...(ui?.openExternal ? { openExternal: url => ui.openExternal!(url) } : {}) }) : false)
                || (this.#machine ? await applyMachineFeatureAction(this.#machine, action, state, next, effects) : false)
                || (this.#hosting ? await applyToolchainCoreFeatureAction(this.#hosting, action, state, next, effects, this.#repairingCli, this.#checkControl) : false)
                // "Open <name> in your browser" ends in the person's normal browser, from the window they clicked in (Tynn #743).
                || (deck ? await applyDeckFeatureAction({ ...deck, hostErrors: hostErrorsFor(deck, context), ...(context.isOwner ? {} : { guest: true }), ...(tynnUse(context) === 'act' ? {} : { tynnApprovals: undefined }), ...(hasFullControl(context) ? {} : { complianceDoor: undefined, councilNotices: undefined, deployments: undefined, agentWider: undefined }), ...(ui?.mainErrors ? { mainErrors: ui.mainErrors } : {}), ...(ui?.openExternal ? { openExternal: ui.openExternal } : {}) }, action) : false)
                || await applyFeatureControlAction({ ...(this.#machine ? { pairing: this.#machine.pairing } : {}), routes: () => this.#hosting?.routes() ?? [] }, action, next,
                    { ...effects, ...this.ports.system, ...(ui?.rendererNotice ? { rendererNotice: ui.rendererNotice } : {}),
                        ...(ui?.browser ? { browser: ui.browser } : {}),
                        ...(ui?.openExternal ? { openExternal: url => ui.openExternal!(url) } : {}),
                        githubOpen: async target => { if (!ui?.githubOpen) throw new Error(OWN_WINDOW); await ui.githubOpen(target); },
                        ...(action.kind === 'tailscale.install' ? { tailscale: {
                            install: async () => { if (!ui?.tailscaleInstall) throw new Error(OWN_WINDOW); return ui.tailscaleInstall(); },
                        } } : {}),
                    });
            if (!handled) throw new Error(`the host feature service does not answer ${action.kind} yet`);
        } finally {
            const changedWork = this.#work.delete(token);
            const changedRun = this.#checkRuns.delete(token);
            const changed = changedWork || changedRun;
            if (this.#busy.delete(token) || changed) this.#changed();
        }
        this.#check(context);
        // A look that began before another window's update ended has read what was here before it: the newer row stays (Tynn #984).
        const own = changedRow(action), since = this.#cameSince(cameBefore);
        // What came before this check asked for it is older than what the check knows (Tynn #1769).
        const came = since.filter((what) => what !== own && (this.#cameByItself.get(what) ?? 0) > (what.startsWith(TOOL) ? askedHere.get(what.slice(TOOL.length)) ?? 0 : 0));
        if (action.kind.startsWith('toolchain.') && next.toolStatuses !== null) {
            const shown = this.#toolFacts.toolStatuses;
            next.toolStatuses = next.toolStatuses.map((t) => (came.includes(`${TOOL}${t.tool}`) ? shown?.find((s) => s.tool === t.tool) ?? t : t));
        }
        const change = changedParts(state, next, asked);
        if (action.kind.startsWith('toolchain.')) {
            this.#toolchainChanged(change);
            if (own !== null) this.#came([own]);
            // Its own row came while its look had already gone on without it, and that is told once: read again, and nobody waits for it (Tynn #984).
            if (own !== null && since.includes(own) && next.toolStatuses?.some((t) => t.checking && `${TOOL}${t.tool}` === own)) void this.#reprobe([own.slice(TOOL.length)]);
            // The late answer to this check's own question is in its row already: asked once, and nobody waits for it again.
            await this.#readAgain(came.filter((what) => !(what.startsWith(TOOL) && askedHere.has(what.slice(TOOL.length)))));
            this.#check(context);
        }
        // Knowledge and the file-health report have no store change signal. Other owned stores invalidate themselves.
        if (action.kind === 'knowledge.add' || action.kind === 'knowledge.create' || action.kind === 'workspace.syncAgentFiles' || action.kind === 'workspace.trust') this.#changed();
        return change;
    }

    /**
     * What an action read or changed of this machine's tools is every window's (Tynn #1066, #1237): the rows it changed, over the newest
     * there are. What two changed at once is read again. Told once, with all of it in:
     * the rows and what stands above them come in one picture (Tynn #1522).
     */
    #toolchainChanged(change: FeatureChange): void {
        const { state, langs, tools } = withChange({ ...emptyState(), ...this.#shared, ...this.#toolFacts }, change);
        this.#shared = Object.fromEntries(SHARED_TOOLCHAIN.filter((k) => state[k]).map((k) => [k, state[k]]));
        if (state.toolStatuses !== null) {
            this.#toolFacts = { toolStatuses: state.toolStatuses, toolchainCheckedAt: state.toolchainCheckedAt ?? null };
            this.#toolsRead(state.toolStatuses);
        }
        this.#changed();
        if (langs.length > 0) void this.refreshToolchain(langs).catch(() => { /* the next scan reads them */ });
        // Composer's page and its row are read together.
        if (tools.includes('composer')) void this.refreshComposer().catch(() => { /* the next scan reads it */ });
        const rest = tools.filter((tool) => tool !== 'composer');
        if (rest.length > 0) void this.#reprobe(rest);
    }

    #mailHere(): PersonMail {
        if (!this.#mail) throw new Error('this Genie has no Genie Mail (doctor mode runs none); nothing was read');
        return this.#mail;
    }

    /**
     * THE SIDEBAR INBOX, READ (Tynn #1135, #1447): the answer is the mail alone, so no other part of the snapshot is built or
     * waited for. A window of an older Genie does not ask for it alone, and takes the answer for the whole snapshot: it gets that.
     */
    async #readMail(action: MailRead, context: CallContext, caller: FeatureCaller): Promise<FeatureData> {
        const mail = this.#mailHere();
        // Making and starting an engine on this machine takes full control of it; anyone else is answered with how it stands (Tynn #1242).
        const full = hasFullControl(context);
        if (action.kind === 'mail.whose' && !full) throw new Error(MAIL_NOT_YOURS);
        const asked: Partial<GenieMailSection> = action.kind === 'mail.list' ? { list: await mail.list(typeof action.limit === 'number' && Number.isFinite(action.limit) ? action.limit : undefined, { setUp: full, show: mailShow(action.show) }) }
            : action.kind === 'mail.read' ? { message: await mail.read(action.id) }
            : action.kind === 'mail.pictures' ? { pictures: await mail.pictures(action.id, action.urls) }
            : action.kind === 'mail.source' ? { source: await mail.source(action.id) }
            : action.kind === 'mail.file' ? { file: await mail.file(action.id, action.part, action.from) }
            : { whose: await mail.whose() };
        this.#check(context);
        if (action.alone === true) return { seq: ++this.#seq, mail: { ...mail.section(), ...asked } } as FeatureData;
        const whole = await this.#snapshot(this.#seenBy(caller), context);
        this.#check(context);
        return { ...whole, mail: { ...mail.section(), ...asked } };
    }

    /** What this caller sees now: its own view, and what is known of the tools. */
    #seenBy(caller: FeatureCaller): FeatureState {
        return this.#toolFacts.toolStatuses === null ? caller.state : { ...caller.state, ...this.#toolFacts };
    }

    /**
     * THE AGENTINBOX, READ (Tynn #1458): a thread, a search in one, an answered question, a file. The answer is that alone; a window
     * of an older Genie gets the whole snapshot with it. Nothing of it is kept in the caller's view.
     */
    async #readInbox(action: InboxRead, context: CallContext, caller: FeatureCaller): Promise<FeatureData> {
        const state = this.#seenBy(caller), next = { ...state };
        await applyPersonalFeatureAction(this.#services, action, state, next, {}, featureOriginOf(context, caller.picks));
        this.#check(context);
        if (action.alone === true) return { seq: ++this.#seq, inbox: inboxAnswers(this.#services.inbox.all(), next) as InboxSection } as FeatureData;
        const whole = await this.#snapshot(next, context);
        this.#check(context);
        return whole;
    }

    /** What changes Genie Mail (Tynn #1242, #1431), answered to the action that asked. */
    async #applyMail(action: FeatureAction, next: FeatureState, context: CallContext): Promise<boolean> {
        if (action.kind !== 'mail.setUp' && action.kind !== 'mail.delete' && action.kind !== 'mail.readAll') return false;
        const mail = this.#mailHere(), full = hasFullControl(context);
        if (action.kind === 'mail.setUp') {
            if (!full) throw new Error('only someone with full control of this machine sets Genie Mail up');
            await mail.setUp();
            return true;
        }
        // Every workspace's mail is one Mailpit's, so what empties it is as much this machine's (Tynn #1431).
        if (!full) throw new Error(MAIL_NOT_YOURS);
        const show = mailShow(action.show);
        next.mailDone = action.kind === 'mail.delete' ? await mail.remove(action.ids) : await mail.readAll(show);
        // The list as it is now, so the rows change as the answer comes. Not read: what came of it is still the answer.
        next.mailList = await mail.list(undefined, { setUp: false, show }).catch(() => null);
        return true;
    }

    soundData(key: string): Promise<string | null> { return customSoundData(this.ports.settings, key); }

    picked(paths: readonly unknown[], context: CallContext): void {
        this.#check(context);
        if (context.origin === 'local-window') this.#caller(context.connectionId).picks.record(paths);
    }

    releaseCaller(context: CallContext): void {
        this.#release(context.connectionId);
        // A prompt this connection was asked is refused at once (Tynn #973): nothing waits on a window that left.
        this.ports.elevation?.dropConnection(context.connectionId);
    }

    /** The client's answer to a password prompt (Tynn #973): taken only from the connection that was asked. */
    elevationAnswer(context: CallContext, id: unknown, password: unknown): boolean {
        return this.ports.elevation?.answer(context.connectionId, id, password) ?? false;
    }

    #release(connectionId: string): void {
        const caller = this.#callers.get(connectionId);
        if (caller) {
            caller.live = false; caller.state = emptyState(); caller.picks = new HostPicks();
            this.#callers.delete(connectionId);
            // What only waits, and nobody who is still there asked for, is not started. What runs finishes.
            for (const press of [...this.#presses.values()]) if (!present(press.askers)) press.takeBack?.();
        }
    }

    onChange(listener: (data: FeatureData) => void): () => void {
        if (this.#closed) throw new Error('the host feature service is closed');
        this.#listeners.add(listener);
        // Mailpit's websocket is held only while a window listens (one socket for every listener).
        if (this.#mail && this.#mailUnwatch === null) this.#mailUnwatch = this.#mail.watch();
        return () => {
            this.#listeners.delete(listener);
            if (this.#listeners.size === 0 && this.#mailUnwatch) { this.#mailUnwatch(); this.#mailUnwatch = null; }
        };
    }

    close(): void {
        this.#closed = true;
        for (const off of this.#offs.splice(0)) off();
        this.#mailUnwatch?.(); this.#mailUnwatch = null; this.#mail?.close();
        for (const connectionId of this.#callers.keys()) this.#release(connectionId);
        this.#listeners.clear(); this.#callers.clear();
        this.#work.clear(); this.#presses.clear(); this.#checkRuns.clear(); this.#busy.clear(); this.#activeWork.clear(); this.#tools.clear(); this.#repairingCli.clear();
    }

    #check(context: CallContext): void {
        if (this.#closed) throw new Error('the host feature service is closed');
        if (!context.connectionId) throw new Error('features need an admitted caller');
    }

    #touch(connectionId: string): FeatureCaller | undefined {
        const caller = this.#callers.get(connectionId);
        if (caller) { this.#callers.delete(connectionId); this.#callers.set(connectionId, caller); }
        return caller;
    }

    #caller(connectionId: string): FeatureCaller {
        const previous = this.#touch(connectionId);
        if (previous) return previous;
        if (this.#callers.size >= HOST_FEATURE_CALLER_LIMIT) {
            const oldest = [...this.#callers].find(([, caller]) => caller.pending === 0);
            if (!oldest) throw new Error('feature callers are busy; try again when an action finishes');
            this.#release(oldest[0]);
        }
        const caller: FeatureCaller = { state: emptyState(), picks: new HostPicks(), last: new Map(), pending: 0, live: true };
        this.#callers.set(connectionId, caller);
        return caller;
    }

    busy(step: string | null): void { const token = this.#progressContext.getStore(); if (this.#closed || !token || !this.#activeWork.has(token)) return; if (step) this.#busy.set(token, step); else this.#busy.delete(token); this.#changed(); }

    invalidate(): void { this.#changed(); }

    /**
     * Tynn #1066: the PHP list after Genie changed it by itself (a security patch installed in the background, php.net's
     * live data read). Every caller's Toolchain shows it, and a change is pushed: the person never reads 8.4.27 as
     * vulnerable after Genie installed 8.4.28.
     */
    /** Each new reading of the host's tools, as it is taken (Tynn #1139). */
    onToolStatuses(listener: (tools: NonNullable<FeatureState['toolStatuses']>) => void): () => void {
        this.#toolListeners.add(listener);
        return () => { this.#toolListeners.delete(listener); };
    }

    #toolsRead(tools: NonNullable<FeatureState['toolStatuses']>): void {
        for (const listener of [...this.#toolListeners]) {
            try { listener(tools); } catch { /* a listener's fault is its own */ }
        }
    }

    setToolchainPhp(view: NonNullable<FeatureState['toolchainPhp']>): void {
        this.#shared = { ...this.#shared, toolchainPhp: view };
        this.#came(['php']);
        this.#changed();
        void this.#reprobe(['php']);
    }

    /** These languages changed in the background (Tynn #1237: older patches taken away): read again, for every caller. */
    async refreshToolchain(langs: readonly DefaultLang[]): Promise<void> {
        const tc = this.ports.machine?.effects.toolchain;
        if (!tc || langs.length === 0) return;
        const read: FeatureState = { toolStatuses: null, knowledgeQuery: '' };
        await readLanguages(read, tc, langs, this.#hosting ? sitePins(this.#hosting) : []);
        if (this.#closed) return;
        this.#shared = { ...this.#shared, ...Object.fromEntries(SHARED_TOOLCHAIN.filter((k) => read[k]).map((k) => [k, read[k]])) };
        this.#came(langs);
        this.#changed();
        await this.#reprobe(langs.flatMap(rowsOfLang));
    }

    /** Genie's Composer came or was updated by itself (Tynn #1396): read again, for every caller. */
    async refreshComposer(): Promise<void> {
        const view = await this.ports.machine?.effects.toolchain?.composer?.view();
        if (!view || this.#closed) return;
        this.#shared = { ...this.#shared, toolchainComposer: view };
        this.#came(['composer']);
        this.#changed();
        await this.#reprobe(['composer']);
    }

    /** Which Playwright is newest came after the page was drawn (Tynn #984). It has a card and no row. */
    async #rereadPlaywright(): Promise<void> {
        const view = await this.ports.machine?.effects.toolchain?.playwright?.list().catch(() => null);
        if (!view || this.#closed || this.#toolFacts.toolStatuses === null) return;
        this.#shared = { ...this.#shared, toolchainPlaywright: view };
        this.#changed();
    }

    #came(what: readonly Came[]): void {
        this.#cameCount += 1;
        for (const one of what) this.#cameByItself.set(one, this.#cameCount);
    }

    #cameSince(before: number): Came[] { return [...this.#cameByItself].filter(([, at]) => at > before).map(([what]) => what); }

    /**
     * Tynn #1396: a look at the tools takes seconds and reads its lists first. What Genie changed by itself in between is not in
     * them, and they have just taken the place of what the background read: read those again. One that fails keeps what the look read.
     */
    async #readAgain(since: readonly Came[]): Promise<void> {
        await Promise.allSettled([
            since.includes('composer') ? this.refreshComposer() : undefined,
            this.refreshToolchain(since.filter((what): what is DefaultLang => what !== 'composer' && !what.startsWith(TOOL))),
            this.#reprobe(since.flatMap((what) => (what.startsWith(TOOL) ? [what.slice(TOOL.length)] : []))),
        ]);
    }

    /** A tool came on this machine outside the Toolchain (an agent's start found its CLI), or its newest version did late (Tynn #984): its row is read again. */
    toolFound(tool: string): void { this.#came([`${TOOL}${tool}`]); void this.#reprobe([tool]); }

    /**
     * Tynn #1130: …and the PHP ROW is read again. A background patch moves the default (8.4.28 → 8.4.29), and the row kept
     * the last full scan: the launcher's Updates read "PHP 8.4.28" with 8.4.29 installed.
     */
    async #reprobe(tools: readonly string[]): Promise<void> {
        const tc = this.ports.machine?.effects.toolchain;
        for (const tool of tools) {
            if (tool === 'playwright') { await this.#rereadPlaywright(); continue; }
            if (!tc?.probeTool || !this.#toolFacts.toolStatuses?.some((t) => t.tool === tool)) continue;
            const asked = this.#askedAnew.get(tool);
            let fresh: Awaited<ReturnType<NonNullable<typeof tc.probeTool>>>;
            try { fresh = await tc.probeTool(tool); } catch { continue; }
            const now = this.#toolFacts.toolStatuses;
            if (this.#closed || !now) return;
            if (this.#askedAnew.get(tool) !== asked) continue;
            this.#toolFacts = { ...this.#toolFacts, toolStatuses: now.map((t) => (t.tool === tool ? fresh : t)) };
            this.#changed();
        }
    }

    /** Each tool being worked on now, and its step: what a card shows, and what is off, is that tool's alone. */
    #running(): NonNullable<FeatureState['toolchainRunning']> {
        return [...this.#tools].map(([token, { began, ...about }]) => ({ ...about, ran: Math.max(0, Math.round(performance.now() - began)), step: this.#work.get(token)?.step ?? this.#busy.get(token) ?? 'Starting' }));
    }

    #changed(): void { if (this.#closed) return; this.#lookOnce(); if (this.#listeners.size > 0) this.#push.request(); }

    #presentation(context: CallContext, required = false): HostFeaturePresentation | undefined {
        const ui = context.origin === 'local-window' ? this.ports.presentation?.(context) ?? undefined : undefined;
        if (required && !ui) throw new Error(OWN_WINDOW);
        return ui;
    }

    /**
     * The tools, never read yet, are read once while one is at work (a first repair can start before a scan), and no answer waits for
     * that (Tynn #1540); every window then reads again, also when it came to nothing. Until then
     * they are not known (`toolchain: null`), which is not that none is there. One that failed is tried again with the next work, not before.
     */
    #lookOnce(): void {
        const tc = this.ports.machine?.effects.toolchain, atWork = this.#work.size > 0 || this.#busy.size > 0;
        if (!atWork && this.#firstLook === 'over') this.#firstLook = 'not yet';
        if (!tc || !atWork || this.#toolFacts.toolStatuses !== null || this.#firstLook !== 'not yet') return;
        this.#firstLook = 'under way';
        void (async () => {
            try {
                // What stands above the tools comes with them, in the same picture (Tynn #1522).
                const [tools, machinePath] = await Promise.all([tc.probe(), tc.machinePath?.status()]);
                if (machinePath && !this.#shared.toolchainMachinePath) this.#shared = { ...this.#shared, toolchainMachinePath: machinePath };
                if (this.#closed || this.#toolFacts.toolStatuses !== null) return;
                this.#toolFacts = { toolStatuses: tools, toolchainCheckedAt: tc.now() }; this.#toolsRead(tools);
            } catch (error) { this.ports.lifecycleLog?.(`the tools were not read: ${error instanceof Error ? error.message : String(error)}`); } finally {
                this.#firstLook = 'over'; if (!this.#closed) this.#changed();
            }
        })();
    }

    async #snapshot(state: FeatureState, context?: CallContext): Promise<FeatureData> {
        const seq = ++this.#seq;
        const measured = async <T>(part: string, work: () => T | Promise<T>): Promise<T> => {
            const start = Date.now(); try { return await work(); } finally {
                const ms = Date.now() - start; if (this.ports.slowPart && ms >= this.ports.slowPart.ms) this.ports.slowPart.log(part, ms);
            }
        };
        const personal = await measured('knowledge/inbox/flows', () => personalFeatureSnapshot(this.#services, state));
        const hosting = this.#hosting ? await measured('hosting/services', () => hostingFeatureSnapshot(this.#hosting!, state, this.#hostingPorts, (part, work) => measured(`hosting/services/${part}`, work)))
            : { hosting: null, services: null, browser: { url: null, routes: [], canGoBack: false, canGoForward: false } };
        const machine = this.#machine ? machineFeatureSnapshot(this.#machine, state, this.ports.machine!.effects)
            : { remote: null, integrations: null, plugins: null, issueWatch: null };
        const toolchain = toolchainSection({ ...withSharedToolchain(state, this.#shared), toolchainBusy: [...this.#busy.values()].at(-1) ?? state.toolchainBusy ?? null, toolStatuses: this.#toolFacts.toolStatuses ?? state.toolStatuses,
            toolchainCheckedAt: this.#toolFacts.toolchainCheckedAt ?? state.toolchainCheckedAt ?? null,
            toolchainUpdating: [...this.#work.values()].at(-1) ?? null, toolchainRunning: this.#running(),
            toolchainCheckRun: [...this.#checkRuns.values()].at(-1) ?? state.toolchainCheckRun ?? null });
        const browser = context ? this.#presentation(context)?.browser?.snapshot() : undefined;
        const mail = this.#mail ? { ...this.#mail.section(), ...(state.mailList ? { list: state.mailList } : {}), ...(state.mailDone ? { done: state.mailDone } : {}) } : null;
        // To whoever may change these things, and to nobody else: a guest of one workspace, or one who only looks, gets no list (Tynn #1285).
        const atWork = context === undefined || hasFullControl(context) ? { atWork: this.#atWork.list() } : {};
        return { seq, ...atWork, ...personal, ...hosting, ...machine, ...(browser ? { browser: { ...hosting.browser, ...browser } } : {}), toolchain, mail };
    }
}

/** An action over sooner than this is shown in its own window alone: nothing flashes in the others, and nothing more is sent (Tynn #1285). */
export const WORK_SHOWN_AFTER_MS = 250;

const MAIL_NOT_YOURS = 'only someone with full control of this machine deletes Genie Mail or marks it all read';
/** What Genie changes by itself: a language's versions, its Composer, or one program's row. */
const TOOL = 'tool:';
type Came = DefaultLang | 'composer' | `${typeof TOOL}${string}`;
/** The program an action put in place: a look that is under way in another window has its row from before. */
const changedRow = (action: FeatureAction): Came | null => (action.kind === 'toolchain.update' || action.kind === 'toolchain.install' || action.kind === 'toolchain.repairCli' ? `${TOOL}${action.tool}` : null);

const OWN_WINDOW = 'this feature action needs its caller’s own admitted local window; open Genie there and try again';
/** What genie-host survived, for a caller with full control of it alone (Tynn #1362): to anyone else there is none. */
function hostErrorsFor(deck: HostFeatureDeckPorts, context: CallContext): DeckAnswerPorts['hostErrors'] {
    const errors = deck.hostErrors;
    if (!errors || !hasFullControl(context)) return undefined;
    return { items: () => errors.items(context.origin === 'local-window'), dismiss: (id) => errors.dismiss(id) };
}
function needsPresentation(action: FeatureAction): boolean {
    // Site opening keeps the shared hosting handler's canonical no-browser refusal; it receives only this caller's port.
    return action.kind === 'flows.openEditor' || action.kind === 'flows.newFlow'
        || action.kind.startsWith('browser.') || action.kind === 'rendererNotice.dismiss'
        || action.kind === 'integrations.githubOpen' || action.kind === 'tailscale.install'
        || ((action.kind === 'deck.answer' || action.kind === 'deck.answerForm') && typeof action.item?.id === 'string' && action.item.id.startsWith(MAIN_ERROR_DECK_PREFIX));
}

const SHARED_TOOLCHAIN = ['toolchainPhp', 'toolchainNode', 'toolchainGo', 'toolchainPython', 'toolchainDotnet', 'toolchainRust', 'toolchainRuby', 'toolchainJava', 'toolchainDefaults', 'toolchainKept', 'toolchainComposer', 'toolchainPlaywright',
    // Facts of the machine as well: missing from what is sent to every window, they went from the page at each word from the host and came back above its cards (Tynn #1522).
    'toolchainMachinePath', 'toolchainInstalls'] as const;
export type SharedToolchain = Partial<Pick<FeatureState, (typeof SHARED_TOOLCHAIN)[number]>>;

/** A caller's state with the host's newest lists in place of its own, for each the host has one of (Tynn #1066, #1237). */
export function withSharedToolchain<S extends SharedToolchain>(state: S, shared: SharedToolchain): S {
    return { ...state, ...Object.fromEntries(Object.entries(shared).filter(([, view]) => view)) };
}
