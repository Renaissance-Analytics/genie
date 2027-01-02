import { isNoTynn, type NoTynn } from './take-over-tynn.js';
import { formatRange, parseRange, type TimeRange } from './lanes.js';
import { councilRoute } from './council-page.js';
import { isPersonInbox, mailRoute } from './person-inbox.js';
import { followChat, type ChatRosterAgent } from './chat-scope.js';
import { sectionFromRoute, type SectionId } from './settings-nav.js';
import { SETTINGS_SECTIONS, type SettingsSection } from './agent-settings-view.js';
/**
 * ROUTES — the application's state, written down.
 *
 * ```
 * genie://dashboard?group=workspace
 * genie://dashboard?item=<id>   (genie://deck redirects here: the Deck merged into the Dashboard, Tynn #730)
 * genie://agent/<id>?tab=stream&lane=tools&at=ev_8831
 * genie://workspace/<id>?files=<path>&filter=changed     (the file panel; `files=` open with no file, `files=detached` popped out)
 * …&chat=<agent>&pin=right              on ANY surface
 * ```
 *
 * ## Why all of it is in the URL
 *
 * So refresh, back and deep links work — and above all so **an agent can hand a human a link
 * to the exact place it needs them.** `genie://agent/kai?tab=stream&at=ev_8831` is the whole
 * handoff: the surface, the lane, and the one event under discussion. A view that keeps its
 * state in a component cannot be pointed at.
 *
 * The title bar shows the route verbatim for the same reason: it is how a human and an agent
 * name the same place.
 *
 * ## The two failure modes this file is shaped around
 *
 *  - **A blank surface.** An unparseable or unknown route falls back to the Dashboard, never
 *    to an empty frame with a stale string in the bar — that state is unrecoverable without
 *    knowing a shortcut.
 *  - **An empty id.** `genie://agent/` must not resolve to an agent named `''`, which would
 *    look up nothing, find nothing, and render an empty session forever. That is §0.4 — the
 *    identity split that hid a finished Conversation UI for three releases — reached by a
 *    different door.
 *
 * And the line between them: an id that is *well-formed but unknown* is KEPT. The parser does
 * not hold the roster, and one that redirects an id it cannot resolve produces "I clicked the
 * link and it dumped me on the Dashboard" with nothing to read.
 */

export type Pin = 'right';

/** Modifiers that ride any surface. The chat flyout is not a surface of its own. */
export interface Common {
    chat: string | null;
    pin: Pin | null;
    /**
     * THE AGENTINBOX FLYOUT, over whatever page is open (beta.33 item 19: "the agentinbox should not be a page"):
     * `''` = open on its threads, a thread key (`human|agent_x`) or a message id (`msg_…`) = open on that one. Absent or
     * `null` = closed. Optional, so a route without it reads exactly as before.
     */
    inbox?: string | null;
}

export type AgentTab = 'stream' | 'files' | 'changes' | 'shells' | 'terminal' | 'activity' | 'settings';
export type WorkspacePanel = 'files';
/** `tab:<id>` is a tab the person designed (Tynn #282, core/workspace-tabs.ts). */
export type WorkspaceView = 'home' | 'terminals' | 'settings' | 'github' | 'tynn' | 'artboard' | 'storage' | 'deployment' | 'compliance' | `tab:${string}`;
/**
 * A workspace's named views. THE ONE LIST: the window's address (core/address.ts) names its tabs from it, so a view added
 * here is a tab the address can carry. ArtBoard (#739) and Storage (#697) were added here only, and the address wrote them
 * as the Dashboard: their tabs did nothing (beta.64).
 */
export const WORKSPACE_VIEWS: readonly WorkspaceView[] = ['home', 'terminals', 'settings', 'github', 'tynn', 'artboard', 'storage', 'deployment', 'compliance'];
/** A designed tab's id, as `core/workspace-tabs.ts` mints it; anything else in `view=` falls back to the Agents view. */
const DESIGNED_TAB = /^tab:[A-Za-z0-9-]{1,40}$/;
function workspaceViewOf(raw: string | null): WorkspaceView {
    if (raw !== null && DESIGNED_TAB.test(raw)) return raw as WorkspaceView;
    return WORKSPACE_VIEWS.includes(raw as WorkspaceView) ? (raw as WorkspaceView) : 'home';
}
/** The Stream's two layouts (the board): the ledger, or one card per turn. */
export type StreamLayout = 'ledger' | 'turns';
/** Surfaces with no parameters of their own beyond the common modifiers. */
export type PlainFeature = 'knowledge' | 'flows';
/** Hosting's three tabs: `?tab=` opens it on one (the tray's Task Manager…, Tynn #761); absent = Sites. */
export type HostingTab = 'sites' | 'processes' | 'services';
const HOSTING_TABS: readonly HostingTab[] = ['sites', 'processes', 'services'];

export type Route =
    /**
     * The Dashboard, optionally opened ON one waiting item (`?item=<id>`): its agent's row opens on it. The Deck merged into the
     * Dashboard (Tynn #730), so `genie://deck[?item=]` parses to this — an old link, a bookmark or a door keeps working.
     */
    | ({ surface: 'dashboard'; item?: string } & Common)
    /** `layout`: the Stream as a ledger (the default, writes nothing) or folded into `turns` cards (the board's `&layout=turns`). */
    | ({ surface: 'agent'; agentId: string; tab: AgentTab; lane: string | null; at: string | null; /** One helper's own steps and its report (Tynn #1426); absent = all the work. */ helper?: string; /** The page of its settings (`&section=permissions`, Tynn #1635); absent = the first. */ section?: SettingsSection; range: TimeRange | null; layout: StreamLayout } & Common)
    /**
     * A workspace opens on its AGENTS (`home`, the board's workspace surface); `terminals` (§4.6) and the
     * workspace's `settings` are the other two views of the same route. Home writes no `view=`.
     */
    | ({
          surface: 'workspace';
          workspaceId: string;
          panel: WorkspacePanel | null;
          view: WorkspaceView;
          /** The file open in the panel (the board's `?files=<path>`); `null` = the panel shows no file. */
          file: string | null;
          /** The line that file opens at (`&line=<n>`, from 1) — openFileForUser's line (Tynn #804); `null` = the top. */
          line: number | null;
          /** The panel's Changed filter (`&filter=changed`); `null` = All. */
          filter: 'changed' | null;
          /** The panel in its own window (`?files=detached`). */
          detached: boolean;
          /** The ArtBoard item the link points at (`&item=<id>`, on `view=artboard`): shown even when it has been decided (Tynn #739). Absent = none. */
          artboardItem?: string | undefined;
      } & Common)
    /** A Take Over window: one terminal, no chrome. `genie://takeover/<terminalId>`. */
    | ({ surface: 'takeover'; terminalId: string; login?: string; switching?: boolean; choose?: string; noTynn?: NoTynn } & Common)
    /** The file panel in its own window (§4.3): one workspace's panel, no chrome. `genie://files/<workspaceId>`. */
    | ({ surface: 'files'; workspaceId: string } & Common)
    /**
     * THE FLOW EDITOR in its own window (genie#1204, Genie 1's genie#505): one flow on fancy-flow's canvas.
     * `genie://flow/<flowId>`, or `genie://flow/new?workspace=<id>` for a new one. No chrome.
     */
    | ({ surface: 'flow'; flowId: string | null; workspaceId: string | null; /** Tynn #860: the run to open in review. */ run?: number | null } & Common)
    /** The feature surfaces (§4.0's title-bar icons and the rest of §6): one route each. */
    | ({ surface: PlainFeature } & Common)
    /** THE INBOX (Tynn #1258): Genie Mail, on its list (`null`) or with one mail open. */
    | ({ surface: 'mail'; message: string | null } & Common)
    /** The councils (Tynn #867): all of them, one by its slug, or one of its proposals. */
    | ({ surface: 'councils'; council: string | null; ref: string | null } & Common)
    | ({ surface: 'hosting'; tab?: HostingTab; commandRun?: { processId: string; workspaceId: string } } & Common)
    /**
     * A LINK TO COMPLIANCE THAT NAMES NO WORKSPACE. Compliance is a tab of every workspace (Tynn #1290), so this is no page: the
     * window opens the tab of the workspace the person is in, or was in last (compliance-view.ts `complianceLink`).
     */
    | ({ surface: 'compliance' } & Common)
    /** Genie 1's sidebar (core/settings-nav.ts): the page shown; `null` = none asked for (General). */
    | ({ surface: 'settings'; section: SectionId | null; /** The Toolchain's card to open (Tynn #1767). */ tool?: string } & Common)
    /** The Genie browser; the page it shows rides the URL so back and deep links work. */
    | ({ surface: 'browser'; url: string | null } & Common);

export const DEFAULT_ROUTE = 'genie://dashboard';

const AGENT_TABS: readonly AgentTab[] = ['stream', 'files', 'changes', 'shells', 'terminal', 'activity', 'settings'];
const PLAIN_FEATURES: readonly PlainFeature[] = ['knowledge', 'flows'];

function dashboard(common: Common): Route {
    return { surface: 'dashboard', ...common };
}

/** A workspace's Compliance tab (Tynn #1290), with what rides the route `common`. */
export function complianceTab(workspaceId: string, common: Common): Route {
    return { ...common, surface: 'workspace', workspaceId, view: 'compliance', panel: null, file: null, line: null, filter: null, detached: false };
}

/**
 * WHICH WORKSPACE A ROUTE IS IN (Tynn #805): the workspace's own pages, and an agent's page — which belongs to its
 * agent's workspace. The sidebar keeps that workspace highlighted wherever in it you are; `null` elsewhere.
 */
/** A line number from the route: a whole number from 1, else none. */
function lineOf(raw: string | null): number | null {
    if (raw === null || !/^[0-9]+$/.test(raw)) return null;
    const n = Number(raw);
    return n >= 1 ? n : null;
}

export function routeWorkspace(route: string, agents: ReadonlyArray<{ id: string; workspaceId: string }>): string | null {
    const r = parseRoute(route);
    if (r.surface === 'workspace' || r.surface === 'files') return r.workspaceId;
    if (r.surface === 'agent') return agents.find((a) => a.id === r.agentId)?.workspaceId ?? null;
    return null;
}

/** One part of a path as it was; as it stands when it is not well-formed. */
function plain(part: string): string { try { return decodeURIComponent(part); } catch { return part; } }

export function parseRoute(input: string): Route {
    const blank: Common = { chat: null, pin: null };

    const match = /^genie:\/\/([^?]*)(?:\?(.*))?$/.exec(input.trim());
    if (!match) return dashboard(blank);

    const [head = '', ...rest] = (match[1] ?? '').split('/');
    const params = new URLSearchParams(match[2] ?? '');
    const tail = rest.join('/');

    const common: Common = {
        chat: params.get('chat') || null,
        pin: params.get('pin') === 'right' ? 'right' : null,
        ...(params.has('inbox') ? { inbox: params.get('inbox') ?? '' } : {}),
    };

    // The Inbox was a drawer over any page (`inbox=you`); it is a page now (Tynn #1258). A window that is no page never had it.
    if (isPersonInbox(common.inbox) && !['takeover', 'files', 'flow'].includes(head)) return { surface: 'mail', message: null, chat: common.chat, pin: common.pin };

    switch (head) {
        // The Deck merged into the Dashboard (Tynn #730): its route is the Dashboard, on the item it named.
        case 'deck': {
            const item = params.get('item');
            return item ? { surface: 'dashboard', item, ...common } : dashboard(common);
        }

        case 'agent': {
            // An empty id is NOT an agent. Falling through to the Dashboard is the honest
            // outcome; resolving `''` would render an empty session that looks like a bug in
            // the agent rather than in the link.
            if (!tail) return dashboard(common);

            const asked = params.get('tab');
            const tab: AgentTab = AGENT_TABS.includes(asked as AgentTab) ? (asked as AgentTab) : 'stream';

            return {
                surface: 'agent',
                agentId: tail,
                tab,
                lane: params.get('lane') || null,
                at: params.get('at') || null,
                // Malformed is DROPPED, not fatal: the lane and anchor beside it still open.
                range: parseRange(params.get('range')),
                layout: params.get('layout') === 'turns' ? 'turns' : 'ledger',
                ...(params.get('helper') ? { helper: params.get('helper')! } : {}),
                ...(tab === 'settings' && SETTINGS_SECTIONS.includes(params.get('section') as SettingsSection) ? { section: params.get('section') as SettingsSection } : {}),
                ...common,
            };
        }

        case 'takeover': {
            // No id is not a window. Same honesty as an empty agent id: the Dashboard.
            if (!tail) return dashboard(common);
            // No chat and no pin: a TUI window has no chat to open. `login` names a provider's login window (its notice).
            const login = params.get('login');
            return { surface: 'takeover', terminalId: tail, chat: null, pin: null, ...(login ? { login } : {}), ...(login && params.get('switch') === '1' ? { switching: true } : {}), ...(login && params.get('switch') === '1' && params.get('choose') ? { choose: params.get('choose')! } : {}), ...(isNoTynn(params.get('tynn')) ? { noTynn: params.get('tynn') as NoTynn } : {}) };
        }
        case 'flow': {
            // No id is not a window; `new` is a new flow, in the workspace the link names.
            if (!tail) return dashboard(common);
            if (tail === 'new') return { surface: 'flow', flowId: null, workspaceId: params.get('workspace') || null, chat: null, pin: null };
            // `run` (Tynn #860): open on that run's review — its index in the flow's runs; anything else is no run.
            const run = /^[0-9]+$/.test(params.get('run') ?? '') ? Number(params.get('run')) : null;
            return { surface: 'flow', flowId: decodeURIComponent(tail), workspaceId: null, run, chat: null, pin: null };
        }
        case 'files': {
            // The popped-out panel (§4.3): no id is not a window; no modifiers either.
            if (!tail) return dashboard(common);
            return { surface: 'files', workspaceId: tail, chat: null, pin: null };
        }
        case 'workspace': {
            if (!tail) return dashboard(common);
            // The board's keys: `files=<path>` (empty = open, no file; `detached` = in its own window). An old
            // `panel=files` link still opens the panel.
            const files = params.get('files');
            const detached = files === 'detached';
            const view = workspaceViewOf(params.get('view'));
            const artboardItem = view === 'artboard' ? params.get('item') : null;
            return {
                surface: 'workspace',
                workspaceId: tail,
                panel: files !== null || params.get('panel') === 'files' ? 'files' : null,
                file: files !== null && files !== '' && !detached ? files : null,
                line: files !== null && files !== '' && !detached ? lineOf(params.get('line')) : null,
                filter: files !== null && params.get('filter') === 'changed' ? 'changed' : null,
                detached,
                view,
                ...(artboardItem ? { artboardItem } : {}),
                ...common,
            };
        }

        case 'dashboard': {
            const item = params.get('item');
            return item ? { surface: 'dashboard', item, ...common } : dashboard(common);
        }

        case 'settings': {
            // `genie://settings/<section>`; an older `?group=` link lands where its settings went.
            const asked = tail || params.get('group');
            const section = asked ? sectionFromRoute(asked) : null, tool = params.get('tool');
            return { surface: 'settings', section, ...(section === 'toolchain' && tool && /^[a-z0-9-]{1,40}$/.test(tool) ? { tool } : {}), ...common };
        }

        case 'browser':
            return { surface: 'browser', url: params.get('url') || null, ...common };

        case 'mail':
            return { surface: 'mail', message: plain(tail) || null, ...common };

        case 'councils': {
            const [council = '', ref = ''] = rest.map(plain);
            return { surface: 'councils', council: council || null, ref: council && ref ? ref : null, ...common };
        }

        // TOOLCHAIN LIVES IN SETTINGS (beta.33 item 20; the owner: "Tool chain is a Settings thing, it should not be its
        // own page in the menu"): the old page's links land on its Settings section.
        case 'toolchain':
            return { surface: 'settings', section: 'toolchain', ...common };

        case 'hosting': {
            const tab = params.get('tab');
            const processId = params.get('process');
            const workspaceId = params.get('workspace');
            return { surface: 'hosting', ...(HOSTING_TABS.includes(tab as HostingTab) ? { tab: tab as HostingTab } : {}), ...(tab === 'processes' && processId && workspaceId ? { commandRun: { processId, workspaceId } } : {}), ...common };
        }

        // Compliance was a page with a workspace picked on it; it is that workspace's tab now (Tynn #1290).
        case 'compliance': {
            const workspaceId = params.get('workspace');
            return workspaceId ? complianceTab(workspaceId, common) : { surface: 'compliance', ...common };
        }

        // The AgentInbox is a flyout now, not a page: an old link to the page opens the flyout over the Dashboard.
        case 'inbox':
            return dashboard({ ...common, inbox: common.inbox ?? '' });

        default:
            if (PLAIN_FEATURES.includes(head as PlainFeature)) return { surface: head as PlainFeature, ...common };
            return dashboard(common);
    }
}

export function formatRoute(route: Route): string {
    const params = new URLSearchParams();

    switch (route.surface) {
        case 'settings':
            if (route.tool) params.set('tool', route.tool);
            break;
        case 'browser':
            if (route.url !== null) params.set('url', route.url);
            break;
        case 'hosting':
            if (route.tab) params.set('tab', route.tab);
            if (route.tab === 'processes' && route.commandRun?.processId && route.commandRun.workspaceId) {
                params.set('process', route.commandRun.processId);
                params.set('workspace', route.commandRun.workspaceId);
            }
            break;
        case 'dashboard':
            if (route.item) params.set('item', route.item);
            break;
        case 'agent':
            params.set('tab', route.tab);
            if (route.lane) params.set('lane', route.lane);
            if (route.range) params.set('range', formatRange(route.range) as string);
            if (route.at) params.set('at', route.at);
            if (route.layout === 'turns') params.set('layout', 'turns');
            if (route.helper) params.set('helper', route.helper);
            if (route.section) params.set('section', route.section);
            break;
        case 'workspace':
            if (route.panel === 'files') {
                params.set('files', route.detached ? 'detached' : route.file ?? '');
                if (route.filter === 'changed' && !route.detached) params.set('filter', 'changed');
                if (route.file && route.line !== null && !route.detached) params.set('line', String(route.line));
            }
            if (route.view !== 'home') params.set('view', route.view);
            if (route.view === 'artboard' && route.artboardItem) params.set('item', route.artboardItem);
            break;
        case 'takeover':
            if (route.login) params.set('login', route.login);
            if (route.login && route.switching) params.set('switch', '1');
            if (route.login && route.switching && route.choose) params.set('choose', route.choose);
            if (route.noTynn) params.set('tynn', route.noTynn);
            break;
        case 'files':
            break;
        case 'flow':
            if (route.flowId === null && route.workspaceId) params.set('workspace', route.workspaceId);
            if (route.flowId !== null && typeof route.run === 'number') params.set('run', String(route.run));
            break;
    }

    if (route.chat) params.set('chat', route.chat);
    if (route.pin) params.set('pin', route.pin);
    if (route.inbox !== undefined && route.inbox !== null) params.set('inbox', route.inbox);

    const path =
        route.surface === 'agent' ? `agent/${route.agentId}`
        : route.surface === 'workspace' ? `workspace/${route.workspaceId}`
        : route.surface === 'takeover' ? `takeover/${route.terminalId}`
        : route.surface === 'files' ? `files/${route.workspaceId}`
        : route.surface === 'flow' ? `flow/${route.flowId === null ? 'new' : encodeURIComponent(route.flowId)}`
        : route.surface === 'settings' && route.section !== null ? `settings/${route.section}`
        : route.surface === 'mail' ? mailRoute(route.message).slice('genie://'.length)
        : route.surface === 'councils' ? councilRoute(route.council, route.ref).slice('genie://'.length)
        : route.surface;

    // No trailing `?` when there is nothing to say. Small, but it is the difference between
    // the bar's text and the link an agent pasted, for no reason a reader could work out.
    const query = params.toString();
    return query ? `genie://${path}?${query}` : `genie://${path}`;
}

/**
 * An agent route reached by NAME (`genie://agent/genie`) settles on the resolved id: every live channel
 * and every link the Agent view builds is keyed by the minted id, so a page left at the name would never
 * update. Returns the canonical route, or `null` when the route is already canonical, not an agent's, or no longer the one
 * of `asked`, the name that was resolved (Tynn #1267).
 */
export function canonicalAgentRoute(current: string, asked: string, resolvedId: string): string | null {
    const parsed = parseRoute(current);
    if (parsed.surface !== 'agent' || parsed.agentId !== asked || parsed.agentId === resolvedId) return null;
    return formatRoute({ ...parsed, agentId: resolvedId });
}

/**
 * AN OPEN CHAT STAYS OPEN WHEREVER YOU GO — pinned or floating (the owner, 2026-10-14: "When in flyout mode and it's
 * floating I can free roam anywhere in the app and it remains open to the same agent chat until I close the flyout or
 * pin it again"). It used to follow only when pinned; an unpinned chat vanished on the first navigation. The rail's
 * routes are literals, so this carries the current chat (and whether it is pinned) onto `next` when `next` names no chat
 * of its own. Closing the chat is a route without `chat=`, built from the current one — it never passes through here.
 *
 * ON THE AGENT THE VIEW SAYS (the owner, 2026-10-18: no chat tabs): an agent's view is that agent, a workspace's view is
 * an agent of that workspace, every other view is Genie (`core/chat-scope.ts` `followChat`). Without the roster nothing
 * can be placed, and the chat rides along unchanged.
 */
export function carryChat(next: string, current: Route, roster: readonly ChatRosterAgent[] = [], opened: readonly string[] = []): string {
    if (current.chat === null) return next;
    const parsedNext = parseRoute(next);
    if (parsedNext.chat !== null) return next;
    return formatRoute({ ...parsedNext, chat: followChat(current.chat, parsedNext, roster, opened), pin: current.pin });
}


/**
 * Whether the window at `url` is the flow editor `route` names (Tynn #860): one window per flow, whichever run it shows —
 * a link to a run of a flow already open brings that window up, never a second one. Compared by flow, query aside.
 */
export function sameFlowWindow(url: string, route: string): boolean {
    const hash = url.indexOf('#');
    if (hash < 0) return false;
    const flowOf = (r: string) => (r.startsWith('genie://flow/') ? r.slice('genie://flow/'.length).split('?')[0] ?? '' : null);
    const open = flowOf(url.slice(hash + 1));
    const wanted = flowOf(route);
    return open !== null && wanted !== null && open !== '' && open !== 'new' && open === wanted;
}
