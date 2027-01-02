import { answerLost } from '../core/chat-send.js';
import type { OlderReply } from '../core/older-chat.js';
import type { RenewTynnKeyAnswer } from '../core/tynn-key-state.js';
import type { SyncAnswer } from '../core/agent-sync-state.js';
import type { LocalFramePort } from '../core/local-frame.js';
import { bindTerminalViews, watchTerminal } from './local-terminal-client.js';
import type { GenieBridge, LocalOwnerBridge } from './bridge.js';
import { localTransport } from './local-transport.js';
import { connectRemote, type RemoteClient } from './remote-bridge.js';
import type { LocalFilesBridge } from './local-files-client.js';

export type WorkspaceProtocolKey = 'listRepos' | 'addRepo' | 'removeRepo' | 'removeRepoLock' | 'locateRepo' | 'relocate' | 'movePreview' | 'move' | 'moveStatus' | 'moveCancel' | 'commitsSince'
    | 'settings' | 'setSetting' | 'resetSetting' | 'setGoverns' | 'setDefaultAgent' | 'setColor' | 'savePreview' | 'save' | 'cloneOffers' | 'applyOffer' | 'setMcpServer' | 'onSettingsChanged'
    | 'previewAdd' | 'confirmAdd' | 'create' | 'previewAddFromGit' | 'confirmAddFromGit' | 'readSource'
    | 'stageFromGit' | 'registerExisting' | 'buildEnvelope' | 'discardStaged' | 'githubRepos' | 'tynnProjects'
    | 'tynnOwnerOptions' | 'createTynnProject' | 'importedAgents' | 'adoptAgent' | 'restoreAgent' | 'settleLeaving' | 'previewAddFromTynn' | 'confirmAddFromTynn'
    // P4 family 12 (Tynn #561): the Tynn tab.
    | 'tynnBoard' | 'tynnBoardAction' | 'tynnPage' | 'tynnPageAction' | 'tynnBoardChanges' | 'tynnBoardWatch'
    | 'tynnIssues' | 'tynnIssueAction' | 'tynnIssueChanges' | 'tynnIssuesWatch' | 'tynnFeaturesWatch'
    // P4 family 10 (Tynn #559): the workspace lifecycle.
    | 'hibernate' | 'wake' | 'remove';
type Workspaces = GenieBridge['workspaces'];
type Agents = GenieBridge['agents'];
type HostFamily = Required<Pick<GenieBridge, 'updates' | 'tynnRecheck' | 'activity' | 'activityLog' | 'councils' | 'pins' | 'compliance' | 'deploy' | 'access' | 'contacts' | 'onHeadroom' | 'accountRetry' | 'accounts' | 'accountsAct' | 'keepAccountKey' | 'dismissSwitchOffer' | 'marketplace' | 'gapps' | 'crashReport' | 'chooseProviderProgram' | 'scratchTerminal'>>;
type Refusal = { ok: false; reason: string };
type Connected = { ok: true } | Refusal;

export interface LocalProtocolState {
    readonly phase: 'starting' | 'ready' | 'failed';
    readonly reason: string | null;
    /** Successful manual recovery refreshes moved reads without replacing the shared bridge. */
    readonly revision: number;
}
export interface LocalProtocolControl {
    state(): LocalProtocolState;
    onState(listener: () => void): () => void;
    retry(): void;
}

const STARTING = 'Genie is still starting';
const ATTEMPTS = 5;
const BACKOFF_MS = 250;
/** How long after a drop the link is tried again. The last repeats: it never gives up. */
const RECONNECT_BACKOFF_MS = [250, 500, 1_000, 2_000, 5_000] as const;
/** How long a change made during a drop waits for the link before it says so. */
const DROP_WAIT_MS = 15_000;
const LINK_DOWN = 'Genie isn’t answering this window yet. Try that again in a moment.';
/** Another connection in this window took the link. Taking it back would fight it forever, so this needs the person. */
const REPLACED = 'this window opened a replacement protocol connection';

/** One session per pageBridge. Only moved calls wait for it; unmoved preload methods remain available. */
export function localSession(port: LocalFramePort | undefined): { control: LocalProtocolControl; features: Pick<GenieBridge['features'], 'snapshot' | 'subscribe' | 'soundData' | 'act' | 'picked'>; reads: Pick<GenieBridge, 'snapshot' | 'subscribe' | 'agentDetail'>; agentWire: NonNullable<RemoteClient['agentWire']>; agentCommands: Pick<GenieBridge, 'openAgent' | 'stopAgent' | 'resumeLimit' | 'cancelTurn' | 'stopToolCall' | 'prompt' | 'resolvePrompt' | 'answerApproval' | 'addAgent' | 'takeOver' | 'providerLogin' | 'switchAccount'>; host: NonNullable<GenieBridge['host']>; terminals: GenieBridge['terminals']; workspaces: Pick<Workspaces, WorkspaceProtocolKey>; agents: Agents; owner: LocalOwnerBridge; files: LocalFilesBridge; repo: NonNullable<GenieBridge['repo']>; chatDrafts: NonNullable<GenieBridge['chatDrafts']>; artboard: NonNullable<GenieBridge['artboard']>; elevation: NonNullable<GenieBridge['elevation']> } & HostFamily {
    let state: LocalProtocolState = { phase: 'starting', reason: null, revision: 0 };
    let wasReady = false;
    const everReady = () => wasReady;
    const listeners = new Set<() => void>();
    const settingsListeners = new Set<(id: string) => void>();
    let client: RemoteClient | null = null;
    let offState = () => {};
    let offSettings = () => {};
    const subscriptions = new Set<{ start: (bridge: GenieBridge) => () => void; off: () => void }>();
    const subscribe = (start: (bridge: GenieBridge) => () => void): (() => void) => {
        const entry = { start, off: () => {} };
        subscriptions.add(entry);
        if (client && state.phase === 'ready') entry.off = start(client.bridge);
        return () => { entry.off(); entry.off = () => {}; subscriptions.delete(entry); };
    };
    const update = (next: LocalProtocolState) => {
        state = next;
        if (next.phase === 'ready') wasReady = true;
        for (const listener of listeners) listener();
    };
    /*
     * THIS WINDOW'S CHANNELS TO ANOTHER MACHINE (Tynn #941, 2f-2), across its session's reconnects: heard from whichever
     * connection is live. genie-host closes a connection's channels when it goes, and nothing can say so on a connection
     * that went: a dropped session says it here (`lost`), once for each channel still open.
     */
    const devices = (() => {
        const messages = new Set<(channel: string, text: string) => void>();
        const closes = new Set<(channel: string, reason: string | null) => void>();
        const steps = new Set<(workstationId: string, step: 'relay') => void>();
        const open = new Set<string>();
        const closed = (channel: string, reason: string | null) => { if (!open.delete(channel)) return; for (const l of [...closes]) l(channel, reason); };
        subscribe(() => {
            const net = client!.localOwner!.tynnNetwork;
            const offs = [
                net.onMessage((channel, text) => { for (const l of [...messages]) l(channel, text); }),
                net.onClosed((channel, reason) => closed(channel, reason)),
                net.onOpenStep!((workstationId, step) => { for (const l of [...steps]) l(workstationId, step); }),
            ];
            return () => { for (const off of offs) off(); };
        });
        const listen = <L>(set: Set<L>) => (listener: L) => { set.add(listener); return () => { set.delete(listener); }; };
        return {
            onMessage: listen(messages), onClosed: listen(closes), onOpenStep: listen(steps),
            opened: <T extends { ok: boolean; channel?: string }>(result: T): T => { if (result.ok && typeof result.channel === 'string') open.add(result.channel); return result; },
            forget: (channel: string) => { open.delete(channel); },
            lost: (reason: string) => { for (const channel of [...open]) closed(channel, reason); },
        };
    })();
    const refusedOpen = (error: unknown) => ({ ok: false as const, reason: error instanceof Error ? error.message : String(error) });
    const release = () => {
        devices.lost('Genie’s connection to its host closed');
        offSettings(); offSettings = () => {};
        offState(); offState = () => {};
        for (const entry of subscriptions) { entry.off(); entry.off = () => {}; }
        const previous = client;
        client = null;
        previous?.close();
    };
    const fail = (reason: string): Refusal => {
        release();
        update({ ...state, phase: 'failed', reason });
        return { ok: false, reason };
    };
    /** One connection, up and subscribed. Otherwise released, and the reason. */
    const connect = async (revise: boolean): Promise<Connected> => {
        const transport = localTransport(port!);
        // This window shows the host's password prompt for what it clicked (Tynn #973).
        const attempt = connectRemote(transport, { kind: 'local' }, 'this window', { elevationPrompt: true });
        client = attempt;
        const result = await attempt.ready;
        if (!result.ok) { release(); return result; }
        offSettings = attempt.bridge.workspaces.onSettingsChanged!((id) => { for (const listener of settingsListeners) listener(id); });
        offState = attempt.onState((next) => { if (!next.connected && client === attempt) dropped(transport.closeReason()); });
        for (const entry of subscriptions) entry.off = entry.start(attempt.bridge);
        update({ phase: 'ready', reason: null, revision: state.revision + (revise ? 1 : 0) });
        return result;
    };
    /** THE LINK WENT (Tynn #590): every later call waits for it, and it is tried until it comes back. */
    const reconnect = async (): Promise<Connected> => {
        for (let attempt = 0; ; attempt++) {
            await new Promise<void>((resolve) => setTimeout(resolve, RECONNECT_BACKOFF_MS[Math.min(attempt, RECONNECT_BACKOFF_MS.length - 1)]));
            try {
                const result = await connect(true);
                if (result.ok) return result;
            } catch { release(); /* tried again after the next wait */ }
        }
    };
    const dropped = (reason: string | null): void => {
        if (reason === REPLACED) { fail(reason); ready = Promise.resolve({ ok: false, reason }); return; }
        release();
        update({ ...state, phase: 'starting', reason: null });
        ready = reconnect();
    };
    const start = async (manual: boolean): Promise<Connected> => {
        update({ ...state, phase: 'starting', reason: null });
        if (!port) return fail('This Genie window has no local protocol connection.');
        for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
            try {
                const result = await connect(manual);
                if (result.ok) return result;
                if (result.reason !== STARTING || attempt === ATTEMPTS - 1) return fail(result.reason);
            } catch (error) {
                return fail(error instanceof Error ? error.message : String(error));
            }
            await new Promise<void>((resolve) => setTimeout(resolve, BACKOFF_MS));
        }
        return fail(STARTING);
    };
    let ready: Promise<Connected> = start(false);
    /** The link, or why it isn't here: a drop is waited out for {@link DROP_WAIT_MS}, startup for as long as it takes. */
    const linked = (): Promise<Connected> => {
        if (state.phase === 'ready' || !everReady()) return ready;
        let timer: ReturnType<typeof setTimeout>;
        const waited = new Promise<Connected>((resolve) => { timer = setTimeout(() => resolve({ ok: false, reason: LINK_DOWN }), DROP_WAIT_MS); });
        return Promise.race([ready, waited]).finally(() => clearTimeout(timer));
    };
    const requestBridge = async <T>(call: (bridge: GenieBridge) => Promise<T>): Promise<T | Refusal> => {
        if (state.phase === 'failed') return { ok: false, reason: state.reason! };
        const result = await linked();
        if (!result.ok) return result;
        if (!client || state.phase !== 'ready') return { ok: false, reason: state.reason ?? LINK_DOWN };
        return call(client.bridge);
    };
    const request = <T>(call: (ws: Workspaces) => Promise<T>) => requestBridge((bridge) => call(bridge.workspaces));
    const requestAgent = <T>(call: (agents: Agents) => Promise<T>) => requestBridge((bridge) => call(bridge.agents));
    // Reads/actions that rejected over IPC must also reject on startup or connection failure.
    // Checking connection state separately avoids mistaking an actual host value for a refusal.
    const read = async <T>(call: (bridge: GenieBridge) => Promise<T>): Promise<T> => {
        if (state.phase === 'failed') throw new Error(state.reason!);
        const result = await linked();
        if (!result.ok) throw new Error(result.reason);
        if (!client || state.phase !== 'ready') throw new Error(state.reason ?? LINK_DOWN);
        return call(client.bridge);
    };
    // The same admitted local client, with the same read/rejection and recovery semantics as the other moved families.
    const ownerRead = <T>(call: (owner: LocalOwnerBridge) => Promise<T>): Promise<T> => read(() => call(client!.localOwner!));
    const terminals: GenieBridge['terminals'] = {
        open: (id, options) => read(b => b.terminals.open(id, options)),
        write: (id, text) => read(async b => { await b.terminals.write(id, text); }),
        resize: (id, cols, rows) => read(async b => { await b.terminals.resize(id, cols, rows); }),
        close: id => read(async b => { await b.terminals.close(id); }),
        list: id => read(b => b.terminals.list(id)), attach: (id, terminal) => read(b => b.terminals.attach(id, terminal)),
        onData: listener => subscribe(b => b.terminals.onData(listener)),
        onExit: listener => subscribe(b => b.terminals.onExit(listener)),
    };
    bindTerminalViews(terminals, (workspaceId, id, observer) => {
        let alive = true;
        const off = subscribe(b => watchTerminal(b.terminals, workspaceId, id, observer));
        void read(async () => {}).catch(error => { if (alive) observer.error(error instanceof Error ? error : new Error(String(error))); });
        return () => { alive = false; off(); };
    });
    // P4 family 9b (Tynn #563): a command's caller shows a refusal, so a connection that went is one, never a throw.
    const answered = async <T>(call: (bridge: GenieBridge) => Promise<T>): Promise<T | { ok: false; reason: string; lost?: true }> => {
        try { return await read(call); } catch (error) { return { ok: false, reason: error instanceof Error ? error.message : String(error), ...(answerLost(error) ? { lost: true as const } : {}) }; }
    };
    const agentCommands: Pick<GenieBridge, 'openAgent' | 'stopAgent' | 'resumeLimit' | 'cancelTurn' | 'stopToolCall' | 'prompt' | 'resolvePrompt' | 'answerApproval' | 'addAgent' | 'takeOver' | 'providerLogin' | 'switchAccount'> = {
        openAgent: (id) => { void read(async (b) => { b.openAgent(id); }).catch(() => {}); },
        stopAgent: (id) => answered(async (b) => (await b.stopAgent(id)) ?? { ok: true as const }),
        resumeLimit: (id) => answered((b) => b.resumeLimit(id)),
        cancelTurn: (id, intent) => answered((b) => b.cancelTurn(id, intent)),
        stopToolCall: (id, toolCallId) => answered((b) => b.stopToolCall ? b.stopToolCall(id, toolCallId) : Promise.resolve({ ok: false as const, reason: 'this Genie cannot stop one call; Stop the turn instead' })),
        prompt: (id, text, attachments, sendId) => answered((b) => b.prompt(id, text, attachments, sendId)),
        resolvePrompt: (id, promptId, action) => answered((b) => b.resolvePrompt(id, promptId, action)) as never,
        answerApproval: (id, optionId, note, request) => answered((b) => b.answerApproval(id, optionId, note, request)),
        addAgent: (workspaceId, input) => answered((b) => b.addAgent(workspaceId, input)),
        // TAKE OVER (Tynn #896): genie-host starts the TUI and asks this window's process to open its window.
        takeOver: (id) => answered((b) => b.takeOver(id)),
        // SIGN-INS (Tynn #896): genie-host starts the provider's own login and asks this window's process to open it.
        providerLogin: (id) => answered((b) => b.providerLogin(id)),
        switchAccount: (provider, choose) => answered((b) => b.switchAccount!(provider, choose)),
    };
    return {
        // P4 family 9a (Tynn #564). Re-watched on every connection: a new one starts with a whole ledger.
        reads: {
            snapshot: () => read((b) => b.snapshot()),
            subscribe: (listener) => subscribe((b) => b.subscribe(listener)),
            agentDetail: (agentId) => read((b) => b.agentDetail(agentId)),
        },
        agentWire: (agentId, onPayload) => subscribe(() => client!.agentWire!(agentId, onPayload)),
        agentCommands,
        terminals,
        gapps: {
            list: () => read(b => b.gapps!.list()),
            review: folder => read(b => b.gapps!.review(folder)),
            install: (folder, options) => read(b => b.gapps!.install(folder, options)),
            setOn: (id, on) => read(b => b.gapps!.setOn(id, on)),
            uninstall: id => read(b => b.gapps!.uninstall(id)),
            open: id => read(b => b.gapps!.open(id)),
            preview: id => read(b => b.gapps!.preview(id)),
            allowPreviewNetwork: (id, allowed) => read(b => b.gapps!.allowPreviewNetwork(id, allowed)),
            onChanged: listener => subscribe(b => b.gapps!.onChanged(listener)),
        },
        marketplace: {
            search: (query, cursor) => read(b => b.marketplace!.search(query, cursor)),
            prepare: (id, version) => read(b => b.marketplace!.prepare(id, version)),
            install: (token, consent) => read(b => b.marketplace!.install(token, consent)),
            discard: token => read(b => b.marketplace!.discard(token)),
        },
        // P4 family 11 (Tynn #560): the feature snapshot, its push and a sound's data.
        features: {
            snapshot: () => read((b) => b.features.snapshot()),
            subscribe: (listener) => subscribe((b) => b.features.subscribe(listener)),
            soundData: (key) => read((b) => b.features.soundData(key)),
            act: (action) => read((b) => b.features.act(action)),
            picked: (paths) => read(async (b) => { await b.features.picked?.(paths); }),
        },
        // P4 family 10 (Tynn #559): the host's folders, for every picker — a failure rejects, as the IPC call did.
        host: {
            listDir: (path) => read((b) => b.host!.listDir(path)),
            mkdir: (parent, name) => read((b) => b.host!.mkdir!(parent, name)),
            home: () => read((b) => b.host!.home!()),
        },
        artboard: { read: id => read(b => b.artboard!.read(id)), review: (id, post, verdict, comment) => read(b => b.artboard!.review(id, post, verdict, comment)) },
        // The host's password prompt (Tynn #973): heard on every connection this window makes, answered on the live one.
        elevation: {
            onPrompt: (listener) => subscribe((b) => b.elevation?.onPrompt(listener) ?? (() => {})),
            answer: (id, password) => read((b) => (b.elevation ? b.elevation.answer(id, password) : Promise.resolve(false))),
        },
        chatDrafts: {
            load: () => read(b => b.chatDrafts!.load()), save: (id, draft) => read(b => b.chatDrafts!.save(id, draft)),
            putFile: bytes => read(b => b.chatDrafts!.putFile(bytes)), readFile: ref => read(b => b.chatDrafts!.readFile(ref)),
            release: refs => read(b => b.chatDrafts!.release(refs)),
        },
        files: {
            subscribe: (id, want, listener) => subscribe(b => b.files.subscribe!(id, want, listener)),
            onChange: listener => subscribe(b => b.files.onChange(listener)),
            tree: id => read(b => b.files.tree(id)), children: (id, dir) => read(b => b.files.children!(id, dir)),
            open: (id, path) => read(b => b.files.open(id, path)), readMedia: (id, path) => read(b => b.files.readMedia!(id, path)),
            lastCommitted: (id, path) => read(b => b.files.lastCommitted!(id, path)), state: id => read(b => b.files.state(id)), gitStatus: id => read(b => b.files.gitStatus!(id)),
            create: (id, path, kind) => read(b => b.files.create!(id, path, kind)), rename: (id, from, to) => read(b => b.files.rename!(id, from, to)),
            duplicate: (id, path) => read(b => b.files.duplicate!(id, path)), trash: (id, path) => read(b => b.files.trash!(id, path)),
            readBytes: (id, plugin, path) => read(b => b.files.readBytes!(id, plugin, path)), write: (id, path, text, expected) => read(b => b.files.write(id, path, text, expected)),
            writeBytes: (id, plugin, path, base64, expected) => read(b => b.files.writeBytes!(id, plugin, path, base64, expected)),
        },
        repo: { call: (op, id, rel, a, b) => read(bridge => bridge.repo!.call(op, id, rel, a, b)) },
        owner: {
            appInbox: {
                state: (id) => ownerRead(b => b.appInbox.state(id)),
                createKey: (id, name) => ownerRead(b => b.appInbox.createKey(id, name)),
                revokeKey: (id, key) => ownerRead(b => b.appInbox.revokeKey(id, key)),
                source: (id, op, kind, source) => ownerRead(b => b.appInbox.source(id, op, kind, source)),
            },
            deviceLink: {
                open: (url) => ownerRead(b => b.deviceLink.open(url)).then(devices.opened, refusedOpen),
                hosts: () => ownerRead(b => b.deviceLink.hosts()),
                forget: (url) => ownerRead(b => b.deviceLink.forget(url)),
                adopt: (url, token) => ownerRead(b => b.deviceLink.adopt(url, token)),
                leave: (url) => { void ownerRead(async b => { b.deviceLink.leave?.(url); }).catch(() => {}); },
            },
            tynnNetwork: {
                // A channel to another machine (Tynn #941, 2f-2), on this session; its frames, closes and steps are heard here.
                open: (workstationId) => ownerRead(b => b.tynnNetwork.open(workstationId)).then(devices.opened, refusedOpen),
                send: (channel, text) => { void ownerRead(async b => { b.tynnNetwork.send(channel, text); }).catch(() => {}); },
                close: (channel) => { devices.forget(channel); void ownerRead(async b => { b.tynnNetwork.close(channel); }).catch(() => {}); },
                onMessage: devices.onMessage, onClosed: devices.onClosed, onOpenStep: devices.onOpenStep,
                openBrowser: (channel, address, hosts, view) => ownerRead(b => b.tynnNetwork.openBrowser!(channel, address, hosts, view))
                    .catch((error: unknown) => ({ ok: false as const, error: error instanceof Error ? error.message : String(error) })),
                browserSites: (channel, hosts, notice) => { void ownerRead(async b => { b.tynnNetwork.browserSites!(channel, hosts, notice); }).catch(() => {}); },
                agentMail: (channel, change) => ownerRead(b => b.tynnNetwork.agentMail!(channel, change)),
                workstations: () => ownerRead(b => b.tynnNetwork.workstations()),
                shares: {
                    list: (id) => ownerRead(b => b.tynnNetwork.shares!.list(id)),
                    mint: (input) => ownerRead(b => b.tynnNetwork.shares!.mint(input)),
                    revoke: (id) => ownerRead(b => b.tynnNetwork.shares!.revoke(id)),
                },
            },
        },
        control: {
            state: () => state,
            onState: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
            retry: () => { if (state.phase === 'failed') ready = start(true); },
        },
        tynnRecheck: () => read((bridge) => bridge.tynnRecheck?.() ?? Promise.resolve()),
        updates: {
            state: () => read((bridge) => bridge.updates.state()),
            check: () => read((bridge) => bridge.updates.check()),
            download: () => read((bridge) => bridge.updates.download()),
            install: () => read((bridge) => bridge.updates.install()),
            forceDrain: (how) => read((bridge) => bridge.updates.forceDrain?.(how) ?? Promise.resolve(false)),
            notes: () => read((bridge) => bridge.updates.notes!()),
            openLauncher: () => read((bridge) => bridge.updates.openLauncher?.() ?? Promise.resolve(false)),
            subscribe: (listener) => subscribe((bridge) => bridge.updates.subscribe(listener)),
        },
        activity: {
            feeds: (id) => read((bridge) => bridge.activity!.feeds(id)),
            subscribe: (listener) => subscribe((bridge) => bridge.activity!.subscribe(listener)),
        },
        // Who has access to this machine (Tynn #1292): only here, never over a connection to another machine.
        access: {
            read: () => read((bridge) => bridge.access!.read()),
            newLink: (input) => requestBridge((bridge) => bridge.access!.newLink(input)),
            endLink: (id) => requestBridge((bridge) => bridge.access!.endLink(id)),
            takeAway: (person) => requestBridge((bridge) => bridge.access!.takeAway(person)),
            lock: () => requestBridge((bridge) => bridge.access!.lock()),
            remove: () => requestBridge((bridge) => bridge.access!.remove()),
            addAgain: () => requestBridge((bridge) => bridge.access!.addAgain()),
            openSignIn: () => requestBridge((bridge) => bridge.access!.openSignIn()),
            cancelAddAgain: () => requestBridge((bridge) => bridge.access!.cancelAddAgain()),
        },
        // The people whose agents reach this machine's, and the other way (Tynn #1555); heard again after every reconnect.
        contacts: {
            read: (fresh) => read((bridge) => bridge.contacts!.read(fresh)),
            invite: (input) => requestBridge((bridge) => bridge.contacts!.invite(input)),
            withdraw: (id) => requestBridge((bridge) => bridge.contacts!.withdraw(id)),
            open: (link) => requestBridge((bridge) => bridge.contacts!.open(link)),
            accept: (input) => requestBridge((bridge) => bridge.contacts!.accept(input)),
            decline: (link) => requestBridge((bridge) => bridge.contacts!.decline(link)),
            change: (id, change) => requestBridge((bridge) => bridge.contacts!.change(id, change)),
            show: (id, agents, off) => requestBridge((bridge) => bridge.contacts!.show(id, agents, off)),
            cut: (id) => requestBridge((bridge) => bridge.contacts!.cut(id)),
            subscribe: (listener) => subscribe((bridge) => bridge.contacts!.subscribe(listener)),
        },
        // The councils (Tynn #867), over the same connection.
        councils: {
            overview: (more) => read((bridge) => bridge.councils!.overview(more)),
            proposal: (council, ref) => read((bridge) => bridge.councils!.proposal(council, ref)),
            act: (action) => requestBridge((bridge) => bridge.councils!.act(action)),
            subscribe: (listener) => subscribe((bridge) => bridge.councils!.subscribe(listener)),
        },
        // What is pinned for the person (Tynn #1611).
        pins: {
            list: async () => { const r = await requestBridge((bridge) => bridge.pins!.list()); return r !== null && 'pins' in r ? r : null; },
            act: (action) => requestBridge((bridge) => bridge.pins!.act(action)),
            subscribe: (listener) => subscribe((bridge) => bridge.pins!.subscribe(listener)),
        },
        // The activity history (Tynn #1139): genie-host's, over this window's connection; heard again after every reconnect.
        activityLog: {
            list: async () => { const r = await requestBridge((bridge) => bridge.activityLog!.list()); return Array.isArray(r) ? r : null; },
            see: async (what) => (await requestBridge((bridge) => bridge.activityLog!.see(what))) === true,
            clear: (ids) => requestBridge((bridge) => bridge.activityLog!.clear(ids)),
            subscribe: (listener) => subscribe((bridge) => bridge.activityLog!.subscribe(listener)),
            probe: async (input) => (await requestBridge((bridge) => bridge.activityLog!.probe?.(input) ?? Promise.resolve(false))) === true,
        },
        // Compliance (Tynn #518): genie-host reads and writes the workspace's answers; this window asks.
        compliance: {
            scope: (id) => requestBridge((bridge) => bridge.compliance!.scope(id)),
            record: (id, what) => requestBridge((bridge) => bridge.compliance!.record(id, what)),
            answer: (id, given) => requestBridge((bridge) => bridge.compliance!.answer(id, given)),
            reviews: (id) => requestBridge((bridge) => bridge.compliance!.reviews(id)),
            report: (id, report) => requestBridge((bridge) => bridge.compliance!.report(id, report)),
            guides: (id) => requestBridge((bridge) => bridge.compliance!.guides(id)),
            run: (id, flow, given) => requestBridge((bridge) => (given === undefined ? bridge.compliance!.run(id, flow) : bridge.compliance!.run(id, flow, given))),
            stop: (id, run) => requestBridge((bridge) => bridge.compliance!.stop(id, run)),
            onRuns: (listener) => subscribe((bridge) => bridge.compliance!.onRuns(listener)),
        },
        // Deployment (Tynn #883): genie-host's; this window asks.
        deploy: {
            page: (id) => requestBridge((bridge) => bridge.deploy!.page(id)),
            place: (id, place) => requestBridge((bridge) => bridge.deploy!.place(id, place)),
            costs: (id, account) => requestBridge((bridge) => bridge.deploy!.costs(id, account)),
            logs: (id, place, deployId, after) => requestBridge((bridge) => bridge.deploy!.logs(id, place, deployId, after)),
            record: (id) => requestBridge((bridge) => bridge.deploy!.record(id)),
            ask: (id, question) => requestBridge((bridge) => bridge.deploy!.ask(id, question)),
            act: (id, act) => requestBridge((bridge) => bridge.deploy!.act(id, act)),
            onChange: (listener) => subscribe((bridge) => bridge.deploy!.onChange(listener)),
        },
        onHeadroom: (listener) => subscribe((bridge) => bridge.onHeadroom!(listener)),
        accountRetry: (id) => requestBridge((bridge) => bridge.accountRetry!(id)),
        // The banner's crash report (Tynn #897, 2c-2): genie-host's, over this window's protocol connection.
        crashReport: {
            draft: async () => { const r = await requestBridge((bridge) => bridge.crashReport!.draft()); return 'text' in r ? r : { text: '' }; },
            send: (text, notes) => requestBridge((bridge) => bridge.crashReport!.send(text, notes)),
        },
        // A provider's program (Tynn #897, 2c-3): the path this window picked on the host's disk, kept by genie-host.
        chooseProviderProgram: (provider, path) => requestBridge((bridge) => bridge.chooseProviderProgram!(provider, path)),
        // The throwaway shell (Tynn #897, 2c-4): genie-host opens it and asks this window's process to show it.
        scratchTerminal: (workspaceId) => requestBridge((bridge) => bridge.scratchTerminal!(workspaceId)),
        // The account chips (Tynn #895), as the IPC answered them: nothing known while the link is down, its words, false.
        accounts: async () => { const r = await requestBridge((bridge) => bridge.accounts!()); return r !== null && 'ok' in r ? null : r; },
        accountsAct: (action) => requestBridge((bridge) => bridge.accountsAct!(action)),
        // An API key never waits for the link (Tynn #1452): it would be sent after the form it was typed in was closed.
        keepAccountKey: async (request, key) => (client && state.phase === 'ready' ? client.bridge.keepAccountKey!(request, key) : { ok: false, reason: state.reason ?? LINK_DOWN }),
        dismissSwitchOffer: async (id) => (await requestBridge((bridge) => bridge.dismissSwitchOffer!(id))) === true,
        agents: {
            restart: (id, kind) => requestAgent((agents) => agents.restart(id, kind)),
            repairClaudeConfig: (id, agreed) => requestAgent((agents) => agents.repairClaudeConfig(id, agreed)),
            switchOffCodexEntry: (id, agreed) => requestAgent((agents) => agents.switchOffCodexEntry(id, agreed)),
            putBackCodexEntry: (id, entry) => requestAgent((agents) => agents.putBackCodexEntry(id, entry)),
            previewDelete: (id, outcome, also) => requestAgent((agents) => agents.previewDelete(id, outcome, also)),
            delete: (id, outcome, also, handoff) => requestAgent((agents) => agents.delete(id, outcome, also, handoff)),
            switchDriver: (id, to) => requestAgent((agents) => agents.switchDriver(id, to)),
            setBudget: (id, usd) => requestAgent((agents) => agents.setBudget(id, usd)),
            setAppWakeCap: (id, cap) => requestAgent((agents) => agents.setAppWakeCap(id, cap)),
            setMode: (id, mode) => requestAgent((agents) => agents.setMode(id, mode)),
            setAccessScope: (id, scope) => requestAgent((agents) => agents.setAccessScope(id, scope)),
            setAccessAgents: (id, ids) => requestAgent((agents) => agents.setAccessAgents(id, ids)),
            setAutoApprove: (id, on) => requestAgent((agents) => agents.setAutoApprove(id, on)),
            setManageTabs: (id, on) => requestAgent((agents) => agents.setManageTabs(id, on)),
            setDrivePages: (id, on) => requestAgent((agents) => agents.setDrivePages(id, on)),
            setMcpServer: (id, name, on) => requestAgent((agents) => agents.setMcpServer(id, name, on)),
            setAppMcp: (id, change) => requestAgent((agents) => agents.setAppMcp(id, change)),
            appMcp: (id) => requestAgent((agents) => agents.appMcp(id)),
            setSkill: (id, name, on) => requestAgent((agents) => agents.setSkill(id, name, on)),
            setIssueWatch: (id, setting) => requestAgent((agents) => agents.setIssueWatch(id, setting)),
            setPermissions: (id, permissions) => requestAgent((agents) => agents.setPermissions(id, permissions)),
            setModel: (id, model) => requestAgent((agents) => agents.setModel(id, model)),
            renewTynnKey: (id, revokeUnused) => requestAgent<RenewTynnKeyAnswer>((agents) => agents.renewTynnKey?.(id, revokeUnused) ?? Promise.resolve({ ok: false as const, reason: 'this host makes no Tynn keys' })),
            settleTynnSync: (id, choice, key, seen) => requestAgent<SyncAnswer>((agents) => agents.settleTynnSync?.(id, choice, key, seen) ?? Promise.resolve({ ok: false as const, reason: 'this host sends no agent settings to Tynn' })),
            models: (id, refresh) => requestAgent((agents) => agents.models!(id, refresh)),
            diagnose: (id) => requestAgent((agents) => agents.diagnose(id)),
            toolOutput: (id, toolCallId) => requestAgent((agents) => agents.toolOutput(id, toolCallId)),
            attachment: (id, attachmentId) => requestAgent((agents) => agents.attachment(id, attachmentId)),
            gone: (id) => requestAgent((agents) => agents.gone?.(id) ?? Promise.resolve({ ok: false as const, reason: 'this host cannot tell' })),
            olderMessages: (id, ask) => requestAgent((agents) => agents.olderMessages?.(id, ask) ?? Promise.resolve<OlderReply>({ ok: false, reason: 'this host cannot read earlier messages' })),
            // Tynn #730: what this window types, and what another window on an agent types, across a reconnect.
            typing: (id, text, source) => requestAgent((agents) => agents.typing?.(id, text, source) ?? Promise.resolve({ ok: false, reason: 'this host relays no typing' })),
            onTyping: (listener) => subscribe((b) => b.agents.onTyping?.(listener) ?? (() => {})),
        },
        workspaces: {
            previewAdd: (path) => request((ws) => ws.previewAdd(path)),
            confirmAdd: (path) => request((ws) => ws.confirmAdd(path)),
            create: (name, parent, remote, project) => request((ws) => ws.create!(name, parent, remote, project)),
            previewAddFromGit: (url, parent) => request((ws) => ws.previewAddFromGit(url, parent)),
            confirmAddFromGit: (url, parent) => request((ws) => ws.confirmAddFromGit(url, parent)),
            readSource: (path) => request((ws) => ws.readSource!(path)),
            stageFromGit: (url) => request((ws) => ws.stageFromGit!(url)),
            registerExisting: (path) => request((ws) => ws.registerExisting!(path)),
            buildEnvelope: (plan, remote) => request((ws) => ws.buildEnvelope!(plan, remote)),
            discardStaged: (path) => request((ws) => ws.discardStaged!(path)),
            githubRepos: async () => {
                const result = await request((ws) => ws.githubRepos!());
                // The repository picker renders RepoListing, including during local startup failure.
                if (result !== null && 'ok' in result) return { status: 'failed', message: result.reason };
                return result;
            },
            tynnProjects: () => request((ws) => ws.tynnProjects()),
            tynnOwnerOptions: () => request((ws) => ws.tynnOwnerOptions!()),
            createTynnProject: (input) => request((ws) => ws.createTynnProject!(input)),
            importedAgents: (id) => request((ws) => ws.importedAgents!(id)),
            restoreAgent: (id, remoteId) => request((ws) => ws.restoreAgent!(id, remoteId)),
            settleLeaving: (id, leavingId, choice) => request((ws) => ws.settleLeaving!(id, leavingId, choice)),
            adoptAgent: (id, name, accepted) => request((ws) => (accepted ? ws.adoptAgent!(id, name, accepted) : ws.adoptAgent!(id, name))),
            previewAddFromTynn: (project, parent) => request((ws) => ws.previewAddFromTynn(project, parent)),
            confirmAddFromTynn: (parent, project) => request((ws) => ws.confirmAddFromTynn(parent, project)),
            listRepos: (id) => request((ws) => ws.listRepos(id)),
            addRepo: (id, input) => request((ws) => ws.addRepo(id, input)),
            removeRepo: (id, slug) => request((ws) => ws.removeRepo(id, slug)),
            removeRepoLock: (id, slug) => request((ws) => ws.removeRepoLock(id, slug)),
            locateRepo: (id, slug, path) => request((ws) => ws.locateRepo(id, slug, path)),
            relocate: (id, path) => request((ws) => ws.relocate!(id, path)),
            movePreview: (id, destination) => request((ws) => ws.movePreview!(id, destination)),
            move: (id, destination) => request((ws) => ws.move!(id, destination)),
            moveStatus: (id) => request((ws) => ws.moveStatus!(id)),
            moveCancel: (id) => request((ws) => ws.moveCancel!(id)),
            commitsSince: (id, since) => request((ws) => ws.commitsSince(id, since)),
            settings: (id) => request((ws) => ws.settings(id)),
            setSetting: (id, key, value) => request((ws) => ws.setSetting(id, key, value)),
            resetSetting: (id, key) => request((ws) => ws.resetSetting(id, key)),
            setGoverns: (id, children) => request((ws) => ws.setGoverns(id, children)),
            setDefaultAgent: (id, agentId) => request((ws) => ws.setDefaultAgent(id, agentId)),
            setMcpServer: (id, name, on) => request((ws) => ws.setMcpServer(id, name, on)),
            setColor: (id, color) => request((ws) => ws.setColor!(id, color)),
            savePreview: (id) => request((ws) => ws.savePreview!(id)),
            save: (id, choices) => request((ws) => ws.save!(id, choices)),
            cloneOffers: (id) => request((ws) => ws.cloneOffers!(id)),
            applyOffer: (id, offerId) => request((ws) => ws.applyOffer!(id, offerId)),
            onSettingsChanged: (listener) => { settingsListeners.add(listener); return () => { settingsListeners.delete(listener); }; },
            // The Tynn tab (P4 family 12): reads and actions reject on a failed connection, as the IPC calls did.
            tynnBoard: (id, scope) => read((b) => b.workspaces.tynnBoard!(id, scope)),
            tynnBoardAction: (id, input) => read((b) => b.workspaces.tynnBoardAction!(id, input)),
            tynnPage: (id, page, query) => read((b) => b.workspaces.tynnPage!(id, page, query)),
            tynnPageAction: (id, input) => read((b) => b.workspaces.tynnPageAction!(id, input)),
            tynnBoardChanges: (id, scope, cursor, ids) => read((b) => b.workspaces.tynnBoardChanges!(id, scope, cursor, ids)),
            tynnIssues: (id, filters) => read((b) => b.workspaces.tynnIssues!(id, filters)),
            tynnIssueAction: (id, input) => read((b) => b.workspaces.tynnIssueAction!(id, input)),
            tynnIssueChanges: (id, filters, cursor, ids) => read((b) => b.workspaces.tynnIssueChanges!(id, filters, cursor, ids)),
            tynnBoardWatch: (id, listener) => subscribe((b) => b.workspaces.tynnBoardWatch!(id, listener)),
            tynnIssuesWatch: (id, listener) => subscribe((b) => b.workspaces.tynnIssuesWatch!(id, listener)),
            tynnFeaturesWatch: (id, listener) => subscribe((b) => b.workspaces.tynnFeaturesWatch!(id, listener)),
            hibernate: (id) => request((ws) => ws.hibernate(id)),
            wake: (id) => request((ws) => ws.wake(id)),
            remove: (id) => request((ws) => ws.remove(id)),
        },
    };
}
