import { Button, Icon, Sidebar as FancySidebar, type SidebarDotColor } from '@particle-academy/react-fancy';
import { countRender } from '../render-count.js';
import { useState } from 'react';
import type { RateLimitAlert } from '../../core/headroom.js';
import { dashboardRows, shownState, statusOf, type AgentRow } from '../../core/dashboard-view.js';
import { useDashboardFilter, type DashboardFilter } from '../dashboard-filter.js';
import { mailRoute } from '../../core/person-inbox.js';
import { deckBadge, filterRail, type RailItem, type RailSurface } from '../../core/rail-view.js';
import { folderName } from '../../core/workspace-name.js';
import { WorkspaceSwatch, wsStyle } from '../workspace-colors.js';
import { agentStatusStyle } from '../agent-status-color.js';
import { ProviderLogo } from './ProviderLogo.js';
import { latestUnseen, type SoundCue } from '../../core/sound-cues.js';
import { useSoundCues } from '../sound-cues-context.js';
import { pinsShown } from '../../core/pins.js';
import { usePinned } from '../use-pins.js';
import { CueCorner, CueIcon, CueSlot, cueWords } from './SoundCues.js';

export type { RailSurface };

/**
 * THE RAIL — 208px, persistent, labelled.
 *
 * ```
 *   ▣  Deck                      ⟨amber count badge⟩
 *   ▤  Dashboard                 ⟨active row⟩
 *   ◆  genie                     ⟨the OS agent — always present⟩
 *
 *   WORKSPACES
 *   ▸  tynn                ●  4
 *   ▸  fancy                  6
 * ```
 *
 * ## The acceptance bar this exists to clear
 *
 * *A person who has never used Genie, given no instructions, reaches the Dashboard and opens
 * an agent within thirty seconds.* **If that needs a keyboard shortcut, it fails.** So every
 * destination here is a labelled control with the word a newcomer would look for, and ⌘K is
 * an accelerator beside it rather than the way in.
 *
 * ## Active is read from the ROUTE
 *
 * Not from a `selected` prop the shell remembers. All view state lives in the URL, so refresh,
 * back and a deep link an agent sent all agree with the rail without anything synchronising.
 */

export interface SidebarProps {
    /** The current route. The active row is derived from it, never tracked separately. */
    route: string;
    /** Things waiting on a human. `0` shows no badge; `null` means the queue is unread. */
    deckCount: number | null;
    /** Questions from earlier runs still unanswered (2026-11-08): a small badge of their own, never in `deckCount`. */
    deckStaleCount?: number | null | undefined;
    workspaces: readonly RailItem[];
    /**
     * Which rows this build can actually render a surface for.
     *
     * A surface that is not here is **omitted**, not disabled. *"A disabled control is an
     * accusation; a different shape is a fact"* — and a rail offering a route the shell cannot
     * serve is the previous attempt's "built and unreachable" with the arrow reversed.
     *
     * It exists because the build lands in phases and each phase has to leave the app usable.
     * The row returns when its surface does, and nothing else about the rail changes.
     */
    available: readonly RailSurface[];
    onNavigate: (route: string) => void;
    /**
     * A NARROW WINDOW (Tynn #1306): the sidebar is its icons whatever was saved, and `over` stands the whole of it over the page.
     * `onOver` is its two buttons there: nothing is saved. Absent = the window has room, and the person's own choice stands.
     */
    narrow?: { readonly over: boolean; readonly onOver: (open: boolean) => void } | undefined;
    /** The person collapsed or expanded it. */
    onCollapse?: ((collapsed: boolean) => void) | undefined;
    /** A ghost row requests redocking; it never navigates into hibernated data. */
    onWakeWorkspace?: ((workspaceId: string) => void) | undefined;
    /** Add a workspace (Tynn #283): the `+` in the rail's tools, any time. Absent = no `+` (a control that does nothing is not offered). */
    onAddWorkspace?: (() => void) | undefined;
    /**
     * The workspace the current route is in (core/route.ts `routeWorkspace`): an agent's page keeps ITS workspace the
     * highlighted row (Tynn #805), so you know where you are. Absent = only the workspace's own route highlights it.
     */
    currentWorkspaceId?: string | null | undefined;
    /**
     * THE GENIE BROWSER WINDOW (beta.35 item 36): on this machine the Browser row opens it (Genie 1's own window) rather
     * than a surface in this one. Absent (a window driving another machine) = the row is the browser surface, as before.
     */
    onOpenBrowser?: (() => void) | undefined;
    /** Where the collapsed state is remembered; `undefined` = the window's localStorage, `null` = nowhere (tests pass their own). */
    railStorage?: Pick<Storage, 'getItem' | 'setItem'> | null | undefined;
    /** A row's process / site indicator opens that workspace's config (Genie 1's Processes and Site Manager modals). */
    onOpenProcesses?: ((workspaceId: string) => void) | undefined;
    onOpenSites?: ((workspaceId: string) => void) | undefined;
    /**
     * WHERE AN AGENT ACTED (genie#1265): a workspace an agent opened a file, changed a tab or opened a site in, which the
     * person has not visited since — its row pulses (Genie 1's attention-row-glow) instead of the view moving there.
     */
    pulsing?: ReadonlySet<string> | undefined;
    /**
     * A PROVIDER RATE LIMIT RUNNING LOW (genie#1268): a dot on the Dashboard row, where the limits are shown — yellow at
     * 30% or less left, red at 10% or less (core/headroom.ts `rateLimitAlert`). Absent or `null` = no dot.
     */
    rateLimitAlert?: RateLimitAlert | null | undefined;
    /**
     * A PAIRED DEVICE CLOSE TO EXPIRING (the owner, 2026-10-31, q_8c07b142): a yellow ! on the Settings row, its tooltip
     * naming the device and the date (core/device-expiry.ts `deviceExpiryAlert`). Absent or `null` = no mark.
     */
    settingsAlert?: { readonly label: string } | null | undefined;
    /**
     * THE AGENT LIST (Tynn #687; the owner, 2026-11-13: "I need a way to quickly select agents without switching
     * workspaces"): the roster the rail's Agents view lists — only agents of a workspace on the rail that is awake are
     * drawn (a hibernated workspace's agents are ghosts). Absent = no Agents view, and no toggle for one.
     */
    agents?: readonly AgentRow[] | undefined;
    /** An agent row's click: that agent's chat, beside whatever is on screen — the Dashboard's row click (genie#1209). */
    onChatAgent?: ((agentId: string) => void) | undefined;
    /**
     * An agent row's terminal button (Tynn #733, #851): a SHELL in that agent's WORKSPACE, in a NEW window — the workspace
     * header's Terminal button's path — never a navigation and never the agent's TUI (that is in the agent's Settings). Its
     * answer says whether it opened; a refusal is said on the button. Absent = the button is disabled.
     */
    onOpenWorkspaceTerminal?: ((workspaceId: string) => Promise<{ ok: true } | { ok: false; reason: string }>) | undefined;
    /** An agent row's folder button (Tynn #733): that workspace's Files in a NEW window, never a navigation. Absent = the button is disabled. */
    onOpenWorkspaceFiles?: ((workspaceId: string) => void) | undefined;
    /** Genie Mail's unread count, on the Inbox row (Tynn #742); `null` = not read yet: no count, never a 0. */
    unreadMail?: number | null | undefined;
}


/** The rate-limit alert as a dot colour: red when the limit is nearly spent, amber before. */
const limitDot = (alert: RateLimitAlert): SidebarDotColor => (alert.level === 'danger' ? 'red' : 'amber');

/**
 * The row's pulse: a ring that breathes where motion is allowed (Tailwind `motion-safe:`), and holds still for a person who
 * asked for reduced motion — the same signal, without the movement.
 */
export const WORKSPACE_PULSE = 'ring-1 ring-inset ring-[var(--accent)] motion-safe:animate-pulse';
const PULSE_TITLE = 'An agent did something here — open it to see';

/** The indicators' colours (Genie 1's tones): nothing is grey, working is the accent, broken is danger, starting warns. */
const TONE: Record<string, string> = {
    none: 'text-[var(--fg-4)] opacity-50',
    idle: 'text-[var(--fg-3)]',
    running: 'text-[var(--success)]',
    starting: 'text-[var(--warning)]',
    crashed: 'text-[var(--danger)]',
    failed: 'text-[var(--danger)]',
};

/** "2 agents working" — the pulse's words. */
function workingLabel(n: number): string {
    return `${n} agent${n === 1 ? '' : 's'} working`;
}

/**
 * THE RAIL IS A MENU (the owner, 2026-11-01: "those should not be buttons, it's a menu"): its destinations are react-fancy
 * Sidebar items — `aria-current="page"` and Sidebar's selected style on the current one, a ring on KEYBOARD focus only —
 * in Sidebar's own `<nav aria-label="Genie">` (`navLabel`), moved through with the arrow keys (`keyboardNav`). An item's
 * attention mark (what waits in the Deck, the rate limit, the Settings alert, a workspace that needs you) is Sidebar's
 * item DOT, at the icon's corner in both modes, with its words for a screen reader (`dotLabel`).
 */
const RAIL_ITEM = 'relative h-[30px] px-2 py-0 text-[13px] font-normal';
const RAIL_ITEM_COMPACT = 'relative size-8 p-0';

function NavRow({
    route,
    current,
    icon,
    label,
    onNavigate,
    children,
    dot,
    dotLabel,
    dotTooltip = false,
    compact = false,
    within = false,
    cue = null,
}: {
    route: string;
    current: string;
    icon: string;
    label: string;
    onNavigate: (route: string) => void;
    /** A count to SEE beside the label (expanded only); the dot says it in words. */
    children?: React.ReactNode;
    /** The attention mark: react-fancy Sidebar's item dot (6.1.0), at the icon's corner in both modes. */
    dot?: SidebarDotColor | undefined;
    /** The dot in words, read with the item's name. */
    dotLabel?: string | undefined;
    /** Show the dot's words on hover and keyboard focus too (react-fancy 6.2.0 `dotTooltip`). */
    dotTooltip?: boolean | undefined;
    /** Collapsed rail: the icon alone, the label as its tooltip and accessible name. */
    compact?: boolean;
    /** Its own pages are under its route (a council, a proposal): the row stays the current one on them. */
    within?: boolean;
    /** What sounded here and is not seen yet (Tynn #1057): its icon beside the label, at the icon's corner collapsed. */
    cue?: SoundCue | null | undefined;
}) {
    // A route carries query state (`?group=workspace`), so the comparison is on the path.
    // Matching the whole string would un-highlight the Dashboard the moment someone regrouped
    // it, which reads as having navigated away from a surface you are still looking at.
    const path = current.split('?')[0]!;
    const active = path === route || (within && path.startsWith(`${route}/`));

    return (
        <FancySidebar.Item
            data-nav={route}
            active={active}
            onClick={() => onNavigate(route)}
            icon={compact && cue ? <span className="relative inline-flex"><Icon name={icon} size="sm" className="shrink-0 text-[var(--fg-4)]" /><CueCorner cue={cue} /></span> : <Icon name={icon} size="sm" className="shrink-0 text-[var(--fg-4)]" />}
            badge={!compact && cue ? <span className="ml-auto flex items-center gap-1"><span title={cueWords(cue)} className="inline-flex"><CueIcon cue={cue} /></span>{children}</span> : children ?? undefined}
            {...(dot ? { dot, ...(dotLabel ? { dotLabel, dotTooltip } : {}) } : {})}
            // Collapsed with a dot, Sidebar names the item by its label AND the dot's words; without one, name it here.
            {...(compact && !dot ? { 'aria-label': label } : {})}
            className={compact ? RAIL_ITEM_COMPACT : RAIL_ITEM}
        >
            {label}
        </FancySidebar.Item>
    );
}

/** The Browser row as a door to the Genie browser window: never "current" — the window is elsewhere. */
function BrowserDoor({ onOpen, compact = false }: { onOpen: () => void; compact?: boolean }) {
    return (
        <FancySidebar.Item
            data-open-browser-window=""
            onClick={onOpen}
            icon={<Icon name="globe" size="sm" className="shrink-0 text-[var(--fg-4)]" />}
            {...(compact ? { 'aria-label': 'Browser' } : {})}
            className={compact ? RAIL_ITEM_COMPACT : RAIL_ITEM}
        >
            Browser
        </FancySidebar.Item>
    );
}

/**
 * THE INBOX ROW (Tynn #742; Genie Mail since Tynn #1135, a page since Tynn #1258). Mailpit's unread count beside the label, and as
 * Sidebar's dot with its words.
 */
function InboxRow({ unread, current, onNavigate, compact = false }: { unread: number | null; current: string; onNavigate: (route: string) => void; compact?: boolean }) {
    const count = unread !== null && unread > 0 ? unread : null;
    return (
        <NavRow route={mailRoute()} current={current} icon="inbox" label="Inbox" within onNavigate={onNavigate} compact={compact} {...(count !== null ? { dot: 'amber' as const, dotLabel: `${count} unread`, dotTooltip: compact } : {})}>
            {!compact && count !== null ? (
                <span data-person-inbox-badge={count} aria-hidden="true" className="ml-auto rounded-sm bg-[var(--warning)]/15 px-1.5 font-mono text-[11px] tabular-nums text-[var(--warning)]">
                    {count > 99 ? '99+' : count}
                </span>
            ) : null}
        </NavRow>
    );
}

const ICON_BUTTON = 'flex size-8 shrink-0 items-center justify-center rounded-md text-[var(--fg-3)] hover:bg-[var(--bg-2)] hover:text-[var(--fg-1)]';

/** Where the rail remembers whether it is collapsed — this device's preference (Tynn #799). */
const COLLAPSED_KEY = 'genie.rail.collapsed';

/** Whether the person collapsed the sidebar on this device. */
export function readRailCollapsed(storage: Pick<Storage, 'getItem'> | null): boolean {
    try { return storage?.getItem(COLLAPSED_KEY) === '1'; } catch { return false; }
}

function browserStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
    try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; }
}

/** Where the rail remembers whether hibernated workspaces are shown — this device's preference, not the host's. */
const SHOW_ASLEEP_KEY = 'genie.rail.showHibernated';

/** Where the rail remembers which list it shows, Workspaces or Agents (Tynn #687) — beside its collapsed state. */
const VIEW_KEY = 'genie.rail.view';
type RailView = 'workspaces' | 'agents';
const VIEW_LABEL: Record<RailView, string> = { workspaces: 'Workspaces', agents: 'Agents' };

/**
 * The agents the Agents view lists: those of an awake workspace on the rail, through the DASHBOARD'S Sleeping / Stopped
 * filter (Tynn #733; `show` is its state, shared in renderer/dashboard-filter.ts), then narrowed by the typed text, by
 * name (the Dashboard's order).
 */
export function railAgents(agents: readonly AgentRow[], workspaces: readonly RailItem[], query = '', show: DashboardFilter = { sleeping: true, stopped: true }): AgentRow[] {
    const awake = new Set(workspaces.filter((w) => w.asleep !== true).map((w) => w.id));
    const q = query.trim().toLowerCase();
    return dashboardRows(agents.filter((a) => awake.has(a.workspaceId) && (q === '' || a.name.toLowerCase().includes(q))), show) as AgentRow[];
}

/**
 * ONE AGENT IN THE RAIL (Tynn #687): the same row style as a workspace's, its own content — the provider's logo, the name,
 * a status dot in the Dashboard's colours with no word (the status is its accessible name and tooltip), the shells it has
 * running, and two icon buttons beside the row: open its workspace, its settings. None of the workspace row's controls.
 * A click opens its chat; the page on screen stays.
 */
function AgentRailRow({ agent, workspaceName, active, compact, onChat, onNavigate, onOpenTerminal, onOpenFiles, cue = null }: {
    agent: AgentRow;
    /** What sounded for this agent and is not seen yet (Tynn #1057). */
    cue?: SoundCue | null;
    workspaceName: string;
    active: boolean;
    compact: boolean;
    onChat: (agentId: string) => void;
    onNavigate: (route: string) => void;
    onOpenTerminal: ((workspaceId: string) => Promise<{ ok: true } | { ok: false; reason: string }>) | undefined;
    onOpenFiles: ((workspaceId: string) => void) | undefined;
}) {
    // A shell that did not open is said on the button (its colour and tooltip), never a dead click; the next click retries.
    const [terminalFailed, setTerminalFailed] = useState<string | null>(null);
    const openTerminal = () => {
        if (!onOpenTerminal) return;
        setTerminalFailed(null);
        void onOpenTerminal(agent.workspaceId).then(
            (r) => { if (!r.ok) setTerminalFailed(r.reason); },
            (error: unknown) => setTerminalFailed(error instanceof Error ? error.message : String(error)),
        );
    };
    const state = shownState(agent);
    const word = statusOf(agent).word;
    // Shells and tasks still running (core/agent-shells.ts `count`); `null` = never reported, which draws nothing.
    const shells = typeof agent.background === 'number' ? agent.background : null;
    const dot = (
        <span data-agent-status={state} role="img" aria-label={word} title={word} style={agentStatusStyle(state)}
            className={`size-2 shrink-0 rounded-full bg-[var(--agent-status)]${compact ? ' absolute -right-0.5 -top-0.5' : ''}`} />
    );
    if (compact) {
        return (
            <FancySidebar.Item
                data-rail-agent={agent.id}
                active={active}
                onClick={() => onChat(agent.id)}
                aria-label={`${agent.name} · ${word}`}
                icon={<span className="relative inline-flex"><ProviderLogo provider={agent.provider} />{dot}<CueCorner cue={cue} /></span>}
                className={RAIL_ITEM_COMPACT}
            >
                {agent.name}
            </FancySidebar.Item>
        );
    }
    const shellsTitle = shells === null ? '' : `${shells} shell${shells === 1 ? '' : 's'} running`;
    const workspaceLabel = `Open ${workspaceName} Files in a new window`;
    // The WORKSPACE's terminal (Tynn #851), not the agent's: its TUI is a diagnostics tool in the agent's Settings.
    const terminalLabel = `Open a terminal in ${workspaceName} (new window)`;
    const terminalTitle = terminalFailed === null ? terminalLabel : `The terminal did not open: ${terminalFailed} Click to try again.`;
    const settingsLabel = `${agent.name} settings`;
    return (
        <div data-rail-agent-unit="" className="relative">
            <FancySidebar.Item
                data-rail-agent={agent.id}
                active={active}
                onClick={() => onChat(agent.id)}
                icon={<ProviderLogo provider={agent.provider} />}
                badge={
                    <span className="flex shrink-0 items-center gap-1.5">
                        {cue ? <span title={cueWords(cue)} className="inline-flex"><CueIcon cue={cue} /></span> : null}
                        {dot}
                        {shells !== null ? (
                            <span data-agent-shells={shells} title={shellsTitle} className="flex items-center gap-0.5 font-mono text-[11px] tabular-nums text-[var(--fg-4)]">
                                <Icon name="square-terminal" size="xs" />
                                {shells}
                            </span>
                        ) : null}
                        {/* Room for the two buttons, which sit OVER this end of the item (below). */}
                        <span aria-hidden="true" className="w-[58px]" />
                    </span>
                }
                className={RAIL_ITEM}
            >
                <span title={`${agent.name} · ${workspaceName}`} className="truncate">{agent.name}</span>
            </FancySidebar.Item>
            {/* REAL buttons beside the row, never nested in its button (the workspace row's runtime pill does the same). */}
            <span className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1.5">
                <Button type="button" variant="ghost" size="xs" data-agent-open-terminal={agent.id} aria-label={terminalLabel} title={terminalTitle}
                    data-terminal-failed={terminalFailed !== null ? '' : undefined}
                    disabled={!onOpenTerminal} onClick={openTerminal} className={`size-4 p-0 ${terminalFailed !== null ? 'text-[var(--danger)]' : 'text-[var(--fg-3)]'}`}>
                    <Icon name="square-terminal" size="xs" />
                </Button>
                <Button type="button" variant="ghost" size="xs" data-agent-open-workspace={agent.workspaceId} aria-label={workspaceLabel} title={workspaceLabel}
                    disabled={!onOpenFiles} onClick={() => onOpenFiles?.(agent.workspaceId)} className="size-4 p-0 text-[var(--fg-3)]">
                    <Icon name="folder-open" size="xs" />
                </Button>
                <Button type="button" variant="ghost" size="xs" data-agent-settings={agent.id} aria-label={settingsLabel} title={settingsLabel}
                    onClick={() => onNavigate(`genie://agent/${agent.id}?tab=settings`)} className="size-4 p-0 text-[var(--fg-3)]">
                    <Icon name="settings" size="xs" />
                </Button>
            </span>
        </div>
    );
}

function readShowAsleep(): boolean {
    try { return typeof window !== 'undefined' && window.localStorage.getItem(SHOW_ASLEEP_KEY) === '1'; } catch { return false; }
}

export function Sidebar({ route, deckCount, deckStaleCount = null, workspaces, available, onNavigate, onWakeWorkspace, onAddWorkspace, railStorage, currentWorkspaceId = null, onOpenProcesses, onOpenSites, onOpenBrowser, pulsing, rateLimitAlert = null, settingsAlert = null, agents, onChatAgent, onOpenWorkspaceTerminal, onOpenWorkspaceFiles, unreadMail = null, narrow, onCollapse }: SidebarProps) {
    countRender('Sidebar');
    // WHAT SOUNDED AND IS NOT SEEN (Tynn #1057): on the row it belongs to — its workspace's, its agent's, Genie's own agent's,
    // or the Dashboard's for what belongs to no workspace.
    const { cues, osAgentId } = useSoundCues();
    const machineCue = latestUnseen(cues, 'machine');
    // What is pinned for the person (Tynn #1611), of the workspaces that are awake: counted apart from what waits on them.
    const pinCount = pinsShown(usePinned().pins ?? [], new Set(workspaces.filter((w) => w.asleep === true).map((w) => w.id))).length;
    const genieCue = osAgentId ? latestUnseen(cues, { agentId: osAgentId }) : null;
    const has = (s: RailSurface): boolean => available.includes(s);
    const storage = railStorage === undefined ? browserStorage() : railStorage;
    // COLLAPSED (Tynn #799): an icon rail where every destination is still one click away; remembered on this device.
    const [ownCollapsed, setCollapsed] = useState(() => readRailCollapsed(storage));
    const collapsed = narrow ? !narrow.over : ownCollapsed;
    const setRail = (next: boolean): void => {
        if (narrow) { narrow.onOver(!next); return; }
        setCollapsed(next);
        onCollapse?.(next);
        try { storage?.setItem(COLLAPSED_KEY, next ? '1' : '0'); } catch { /* a preference that cannot be saved still applies now */ }
    };
    // WORKSPACES OR AGENTS (Tynn #687): which list the rail shows; remembered on this device like the collapsed state.
    const [view, setViewState] = useState<RailView>(() => { try { return storage?.getItem(VIEW_KEY) === 'agents' ? 'agents' : 'workspaces'; } catch { return 'workspaces'; } });
    const setView = (next: RailView): void => {
        setViewState(next);
        // One filter box, two lists: a workspace's name typed into it does not carry over to the agents.
        setQuery('');
        try { storage?.setItem(VIEW_KEY, next); } catch { /* a preference that cannot be saved still applies now */ }
    };
    const canListAgents = has('workspace') && agents !== undefined;
    const agentView = canListAgents && view === 'agents';
    // THE FILTER (Genie 1's "Search workspaces…", Tynn #282): narrows the workspace rows by name or path.
    const [query, setQuery] = useState('');
    // Hibernated workspaces are hidden by default; the one being looked at is never hidden from under the reader.
    const [showAsleep, setShowAsleep] = useState(readShowAsleep);
    const toggleAsleep = (): void => {
        const next = !showAsleep;
        setShowAsleep(next);
        try { window.localStorage.setItem(SHOW_ASLEEP_KEY, next ? '1' : '0'); } catch { /* a preference that cannot be saved still applies now */ }
    };
    const current = route.split('?')[0];
    // What waits on the person (the Deck merged into the Dashboard, Tynn #730): its count rides the Dashboard's row, and a
    // build with no Dashboard has nowhere to put it — no orphan badge.
    const badge = has('dashboard') ? deckBadge(deckCount) : null;
    const asleepCount = workspaces.filter((w) => w.asleep === true).length;
    const shown = filterRail(workspaces.filter((w) => showAsleep || w.asleep !== true).map((workspace) => workspace.asleep
        ? { id: workspace.id, path: workspace.path, ...(workspace.name ? { name: workspace.name } : {}), asleep: true, count: null, alert: null }
        : workspace), collapsed ? '' : query);
    // THE DASHBOARD'S FILTER (Tynn #733): one state, read here and on the Dashboard; the typed text narrows within it.
    const { filter: dashboardFilter } = useDashboardFilter();
    const listed = agentView ? railAgents(agents ?? [], workspaces, collapsed ? '' : query, dashboardFilter) : [];
    const workspaceNameOf = (id: string): string => {
        const w = workspaces.find((x) => x.id === id);
        return w ? w.name ?? folderName(w.path) : id;
    };
    // Without the window's chat pick (a remote window, a test), a row opens the agent's page — as the Dashboard's does.
    const chatAgent = onChatAgent ?? ((agentId: string) => onNavigate(`genie://agent/${agentId}`));
    const agentRows = (compact: boolean) => listed.map((a) => (
        <AgentRailRow key={a.id} agent={a} workspaceName={workspaceNameOf(a.workspaceId)} active={current === `genie://agent/${a.id}`} compact={compact}
            onChat={chatAgent} onNavigate={onNavigate} onOpenTerminal={onOpenWorkspaceTerminal} onOpenFiles={onOpenWorkspaceFiles} cue={latestUnseen(cues, { agentId: a.id })} />
    ));
    // THE TOGGLE (Tynn #687): two icons, no words — each named by its tooltip and accessible name.
    const viewToggle = canListAgents ? (
        <span data-rail-view-toggle="" role="group" aria-label="Sidebar list" className={`flex items-center gap-0.5${collapsed ? ' flex-col' : ''}`}>
            {(['workspaces', 'agents'] as const).map((v) => (
                <Button key={v} variant="ghost" size="xs" labelClassName="contents" type="button" data-rail-view={v} aria-label={VIEW_LABEL[v]} title={VIEW_LABEL[v]} aria-pressed={view === v} onClick={() => setView(v)}
                    className={`${ICON_BUTTON}${view === v ? ' bg-[var(--bg-2)] text-[var(--fg-1)]' : ''}`}>
                    {v === 'agents' ? <Icon name="bot" size="sm" /> : <Icon name="folder" size="sm" />}
                </Button>
            ))}
        </span>
    ) : null;
    const openWorkspace = (workspace: RailItem): void => {
        if (workspace.asleep) onWakeWorkspace?.(workspace.id);
        else onNavigate(`genie://workspace/${workspace.id}`);
    };
    const asleepLabel = `${showAsleep ? 'Hide' : 'Show'} ${asleepCount} hibernated workspace${asleepCount === 1 ? '' : 's'}`;
    // THE HIBERNATED TOOL (Tynn #282): an eye, no words — its count and action are its name and tooltip.
    // The workspace list's own tools are not the agent list's (the owner: "The workspace UI and buttons are not carried over").
    const asleepTool = asleepCount > 0 && !agentView ? (
        <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-rail-tool="hibernated" data-toggle-asleep={showAsleep ? 'hide' : 'show'} aria-label={asleepLabel} title={asleepLabel} aria-pressed={showAsleep} onClick={toggleAsleep} className={ICON_BUTTON}>
            <Icon name={showAsleep ? 'eye' : 'eye-off'} size="sm" />
        </Button>
    ) : null;
    const addTool = onAddWorkspace && !agentView ? (
        <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-rail-tool="add-workspace" aria-label="Add workspace" title="Add workspace" onClick={() => onAddWorkspace()} className={ICON_BUTTON}>
            <Icon name="plus" size="sm" />
        </Button>
    ) : null;
    // System (Genie 1's monitor-cog): the system agent — Genie's own, never in a workspace.
    const systemTool = has('genie') ? (
        <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-rail-tool="system" aria-label="System" title="System" onClick={() => onNavigate('genie://agent/genie')} className={ICON_BUTTON}>
            <Icon name="monitor-cog" size="sm" />
        </Button>
    ) : null;

    if (collapsed) {
        return (
            <div data-rail="collapsed" className="flex min-h-0 w-12 shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-[var(--border-1)] bg-[var(--bg-1)] py-2.5">
                <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-rail-tool="expand" aria-label="Expand sidebar" title="Expand sidebar" onClick={() => setRail(false)} className={ICON_BUTTON}>
                    <Icon name="panel-left-open" size="sm" />
                </Button>
                {viewToggle}
                <FancySidebar embedded collapsed collapseMode="icons" navLabel="Genie" keyboardNav className="w-full items-center gap-1">
                {has('dashboard') ? (
                    <NavRow route="genie://dashboard" current={route} icon="layout-list" label="Dashboard" onNavigate={onNavigate} compact cue={machineCue} {...(rateLimitAlert ? { dot: limitDot(rateLimitAlert), dotLabel: rateLimitAlert.label, dotTooltip: true } : badge !== null ? { dot: 'amber' as const, dotLabel: `${badge} waiting`, dotTooltip: true } : {})} />
                ) : null}
                {has('mail') ? <InboxRow unread={unreadMail} current={route} onNavigate={onNavigate} compact /> : null}
                {has('genie') ? <NavRow route="genie://agent/genie" current={route} icon="sparkles" label="genie" onNavigate={onNavigate} compact cue={genieCue} /> : null}
                {has('councils') ? <NavRow route="genie://councils" current={route} icon="vote" label="Councils" within onNavigate={onNavigate} compact /> : null}
                {has('hosting') ? <NavRow route="genie://hosting" current={route} icon="server" label="Hosting" onNavigate={onNavigate} compact /> : null}
                {has('browser') ? (onOpenBrowser ? <BrowserDoor onOpen={onOpenBrowser} compact /> : <NavRow route="genie://browser" current={route} icon="globe" label="Browser" onNavigate={onNavigate} compact />) : null}
                {has('settings') ? (
                    <NavRow route="genie://settings" current={route} icon="settings" label="Settings" onNavigate={onNavigate} compact {...(settingsAlert ? { dot: 'amber' as const, dotLabel: settingsAlert.label, dotTooltip: true } : {})} />
                ) : null}
                {has('workspace') ? <div className="my-1 h-px w-6 bg-[var(--border-1)]" /> : null}
                {agentView ? agentRows(true) : null}
                {(has('workspace') && !agentView ? shown : []).map((w) => {
                    const route_ = `genie://workspace/${w.id}`;
                    const active = current === route_ || w.id === currentWorkspaceId;
                    const name = w.name ?? folderName(w.path);
                    const working = (w.working ?? 0) > 0;
                    const pulsed = pulsing?.has(w.id) === true;
                    return (
                        <FancySidebar.Item
                            key={w.id}
                            data-nav={route_}
                            data-workspace={w.id}
                            {...(w.asleep === true ? { 'data-asleep': 'true' } : {})}
                            active={active}
                            {...(w.alert === null ? {} : { 'data-alert': String(w.alert) })}
                            // THE PULSE (Genie 1's glow): its agents are working — their sessions say so, not a terminal.
                            {...(working ? { 'data-agent-active': 'true' } : {})}
                            {...(pulsed ? { 'data-workspace-pulse': 'true' } : {})}
                            onClick={() => openWorkspace(w)}
                            {...(w.alert === true ? { dot: 'amber' as const, dotLabel: 'needs you' } : { 'aria-label': name })}
                            icon={
                                <span className="font-mono text-[11px] font-semibold uppercase">
                                    {w.asleep === true ? <Icon name="moon" size="sm" /> : name.slice(0, 2)}
                                    {/* What sounded here, not seen yet (Tynn #1057): at the corner. */}
                                    {w.asleep === true ? null : <CueCorner cue={latestUnseen(cues, { workspaceId: w.id })} />}
                                    {/* Its colour (genie#1300): a bar under the letters — the letters stay the cue. */}
                                    {w.color ? <span aria-hidden="true" data-workspace-color={w.color} style={wsStyle(w.color)} className="absolute inset-x-2 bottom-0.5 h-0.5 rounded-full bg-[var(--ws)]" /> : null}
                                </span>
                            }
                            className={`${RAIL_ITEM_COMPACT} ${working ? 'animate-pulse ring-2 ring-[var(--accent)]' : pulsed ? WORKSPACE_PULSE : ''}`}
                        >
                            {name}
                        </FancySidebar.Item>
                    );
                })}
                </FancySidebar>
                <div className="mt-auto flex flex-col items-center gap-1">
                    {asleepTool}
                    {addTool}
                </div>
            </div>
        );
    }

    return (
        <>
        {/* Over the page, its icons' place stays taken, so the page does not move (Tynn #1306). */}
        {narrow ? <div aria-hidden="true" className="w-12 shrink-0 bg-[var(--bg-1)]" /> : null}
        <div
            data-rail="expanded"
            className={`flex min-h-0 w-52 shrink-0 flex-col gap-2 border-r border-[var(--border-1)] bg-[var(--bg-1)] px-2 py-2.5${narrow ? ' absolute inset-y-0 left-0 z-40 shadow-2xl' : ''}`}
        >
            {/* THE TOOLS, all at the top (Genie 1's rail header; the owner, 2026-10-19: "Move these icons to the top"): collapse,
                System, hibernated workspaces and add. */}
            <div data-rail-tools="" className="flex items-center gap-0.5">
                <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-rail-tool="collapse" aria-label="Collapse sidebar" title="Collapse sidebar" onClick={() => setRail(true)} className={ICON_BUTTON}>
                    <Icon name="panel-left" size="sm" />
                </Button>
                {systemTool}
                {viewToggle}
                {has('workspace') ? (
                    <span className="ml-auto flex items-center gap-0.5">
                        {asleepTool}
                        {addTool}
                    </span>
                ) : null}
            </div>
            <FancySidebar embedded navLabel="Genie" keyboardNav className="shrink-0 gap-0.5">
            {has('dashboard') ? (
                <NavRow
                    route="genie://dashboard"
                    current={route}
                    icon="layout-list"
                    label="Dashboard"
                    onNavigate={onNavigate}
                    cue={machineCue}
                    {...(rateLimitAlert ? { dot: limitDot(rateLimitAlert), dotLabel: rateLimitAlert.label, dotTooltip: true } : badge !== null ? { dot: 'amber' as const, dotLabel: `${badge} waiting`, dotTooltip: true } : {})}
                >
                {/*
                 * What is WAITING on the person (Tynn #730: the Deck merged into the Dashboard, so its count lives here). Zero
                 * renders nothing — a badge that is sometimes `0` is furniture, and furniture is what people learn not to read.
                 */}
                {pinCount > 0 ? (
                    <span data-pins-badge={pinCount} title={`${pinCount} pinned`} className="ml-auto flex items-center gap-1 rounded-sm bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] px-1.5 font-mono text-[11px] tabular-nums text-[var(--violet-400)]">
                        <Icon name="pin" size="xs" />{pinCount}
                    </span>
                ) : null}
                {badge !== null ? (
                    <span
                        data-deck-badge={badge}
                        aria-hidden="true"
                        className={`${pinCount > 0 ? 'ml-1' : 'ml-auto'} rounded-sm bg-[var(--warning)]/15 px-1.5 font-mono text-[11px] tabular-nums text-[var(--warning)]`}
                    >
                        {badge}
                    </span>
                ) : null}
                {/* Earlier runs' questions, still unanswered: never hidden, never in the count above. */}
                {deckStaleCount !== null && deckStaleCount > 0 ? (
                    <span
                        data-deck-stale-badge={deckStaleCount}
                        title={`${deckStaleCount} from earlier runs, still unanswered`}
                        className={`${badge !== null || pinCount > 0 ? 'ml-1' : 'ml-auto'} rounded-sm bg-[var(--bg-2)] px-1 font-mono text-[10px] tabular-nums text-[var(--fg-3)]`}
                    >
                        {deckStaleCount}
                    </span>
                ) : null}
                </NavRow>
            ) : null}
            {/* The person's inbox (Tynn #742): right under the Dashboard, where the owner lives. */}
            {has('mail') ? <InboxRow unread={unreadMail} current={route} onNavigate={onNavigate} /> : null}

            {/*
             * The OS agent — the one agent that is not in a workspace, and present on every
             * rail once the agent surface can render it.
             */}
            {has('genie') ? (
                <NavRow route="genie://agent/genie" current={route} icon="sparkles" label="genie" onNavigate={onNavigate} cue={genieCue} />
            ) : null}

            {has('councils') ? <NavRow route="genie://councils" current={route} icon="vote" label="Councils" within onNavigate={onNavigate} /> : null}

            {/* Each named as its surface names itself: Sites / Processes / Services live in Hosting. */}
            {has('hosting') ? <NavRow route="genie://hosting" current={route} icon="server" label="Hosting" onNavigate={onNavigate} /> : null}
            {has('browser') ? (onOpenBrowser ? <BrowserDoor onOpen={onOpenBrowser} /> : <NavRow route="genie://browser" current={route} icon="globe" label="Browser" onNavigate={onNavigate} />) : null}

            {/* Settings, as a labelled row: the palette is an accelerator, never the only route to a surface. */}
            {has('settings') ? (
                <NavRow route="genie://settings" current={route} icon="settings" label="Settings" onNavigate={onNavigate} {...(settingsAlert ? { dot: 'amber' as const, dotLabel: settingsAlert.label, dotTooltip: true } : {})} />
            ) : null}

            {/*
             * The whole section is gated, heading included. An orphan heading over nothing
             * reads as a list that failed to load, which is a worse lie than no heading.
             */}
            {has('workspace') ? (
                <>
                    {/* A bar, not a heading (the owner, 2026-10-19: "Get rid of the workspaces label, just use a bar"). */}
                    <div data-rail-divider="" role="separator" className="mx-2 mt-2 border-t border-[var(--border-1)]" />
                    <input
                        type="search"
                        data-rail-filter=""
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder={agentView ? 'Filter agents…' : 'Filter workspaces…'}
                        aria-label={agentView ? 'Filter agents' : 'Filter workspaces'}
                        className="mx-1 rounded-md border border-[var(--border-1)] bg-transparent px-2 py-1 text-[12px] text-[var(--fg-1)] placeholder:text-[var(--fg-4)] focus:border-[var(--accent)] focus:outline-none"
                    />
                </>
            ) : null}
            </FancySidebar>

            {/*
             * THE LIST SCROLLS ON ITS OWN (Tynn #733): the rows above and the filter stay put, and the agents (or workspaces)
             * below them are reached with a visible scroll bar — min-h-0 lets the flex column shrink the list instead of
             * pushing the last rows off the window.
             */}
            <div data-rail-list="" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            <FancySidebar embedded navLabel={agentView ? 'Agents' : 'Workspaces'} keyboardNav className="shrink-0 gap-0.5">
            {agentView ? agentRows(false) : null}
            {(has('workspace') && !agentView ? shown : []).map((w) => {
                const route_ = `genie://workspace/${w.id}`;
                const active = route.split('?')[0] === route_ || w.id === currentWorkspaceId;
                const pulsed = pulsing?.has(w.id) === true;

                const pills = (w.processes !== undefined ? 1 : 0) + (w.sitesTitle !== undefined ? 1 : 0);
                return (
                    <div key={w.id} className="relative">
                    <FancySidebar.Item
                        data-nav={route_}
                        data-workspace={w.id}
                        {...(w.asleep === true ? { 'data-asleep': 'true' } : {})}
                        // A governed workspace (§6.1) sits indented under its ops project and says whose it is.
                        {...(w.governedBy ? { 'data-governed-by': w.governedBy, style: { paddingLeft: '1.5rem' } } : {})}
                        active={active}
                        // `alert` is tri-state and the attribute is OMITTED when it is unknown.
                        // Rendering `data-alert="false"` for an unread workspace would assert
                        // "nothing in here needs you", which is a claim about a thing Genie has
                        // not looked at.
                        {...(w.alert === null ? {} : { 'data-alert': String(w.alert) })}
                        {...((w.working ?? 0) > 0 ? { 'data-agent-active': 'true' } : {})}
                        {...(pulsed ? { 'data-workspace-pulse': 'true' } : {})}
                        onClick={() => openWorkspace(w)}
                        {...(w.alert === true ? { dot: 'amber' as const, dotLabel: 'needs you' } : {})}
                        {...(w.count !== null ? { badgeLabel: `${w.count} agent${w.count === 1 ? '' : 's'}` } : {})}
                        // NO FOLDER (Tynn #1057; the owner: "The folder icon in the sidebar items is useless"): the slot is the
                        // workspace's live cue — the icon of its most recent unseen event — or nothing. A hibernated row keeps its moon.
                        icon={w.asleep === true ? <Icon name="moon" size="sm" className="shrink-0 text-[var(--fg-4)]" /> : <CueSlot cue={latestUnseen(cues, { workspaceId: w.id })} />}
                        badge={
                            <span className="flex shrink-0 items-center gap-1.5">
                                {/*
                                 * The count, or nothing at all. `null` is "not read yet" and must
                                 * not render — first paint is skeletons, never zeros. A measured
                                 * `0` does render: Genie looked, and the workspace is empty.
                                 */}
                                {w.count !== null ? <span className="font-mono text-[11px] tabular-nums text-[var(--fg-4)]">{w.count}</span> : null}
                                {/* Room for the runtime pill, which sits OVER this end of the item (below): its own buttons. */}
                                {pills > 0 ? <span aria-hidden="true" className={pills === 2 ? 'w-[38px]' : 'w-4'} /> : null}
                            </span>
                        }
                        className={`${RAIL_ITEM}${pulsed ? ` ${WORKSPACE_PULSE}` : ''}`}
                    >
                        {/* THE PULSE (Genie 1's): lit while this workspace's agents are working — by their sessions, never terminal output. */}
                        {(w.working ?? 0) > 0 ? <span data-pulse="" aria-label={workingLabel(w.working ?? 0)} className="absolute inset-y-1 left-0 w-0.5 animate-pulse rounded-full bg-[var(--accent)]" /> : null}
                        {/* Its colour (genie#1300), beside its name: the name stays the cue. Its path (or what its agents are doing) on hover. */}
                        <span title={pulsed ? `${w.path} · ${PULSE_TITLE}` : (w.working ?? 0) > 0 ? `${w.path} · ${workingLabel(w.working ?? 0)}` : w.path} className="flex min-w-0 items-center gap-2">
                            <WorkspaceSwatch color={w.color} />
                            <span className="truncate">{w.name ?? folderName(w.path)}</span>
                        </span>
                    </FancySidebar.Item>
                    {/*
                     * GENIE 1'S RUNTIME PILL: background processes and sites, always there (greyed when there is nothing);
                     * each opens this workspace's own config. REAL buttons beside the row (real buttons, 2026-11-01): they
                     * used to be spans with role="button" INSIDE the row's button, unreachable by keyboard and nested.
                     */}
                    {pills > 0 ? (
                        <span className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1.5">
                            {w.processes !== undefined ? (
                                <Button type="button" variant="ghost" size="xs" data-ws-processes={w.id} data-tone={w.processes} title={w.processesTitle} aria-label={w.processesTitle}
                                    onClick={() => onOpenProcesses?.(w.id)}
                                    className={`size-4 p-0 ${TONE[w.processes] ?? ''}`}>
                                    <Icon name="cpu" size="xs" />
                                </Button>
                            ) : null}
                            {w.sitesTitle !== undefined ? (
                                <Button type="button" variant="ghost" size="xs" data-ws-sites={w.id} data-tone={w.sites ?? 'none'} title={w.sitesTitle} aria-label={w.sitesTitle}
                                    onClick={() => onOpenSites?.(w.id)}
                                    className={`size-4 p-0 ${TONE[w.sites ?? 'none'] ?? ''}`}>
                                    <Icon name="globe" size="xs" />
                                </Button>
                            ) : null}
                        </span>
                    ) : null}
                    </div>
                );
            })}
            </FancySidebar>
            </div>
        </div>
        </>
    );
}
