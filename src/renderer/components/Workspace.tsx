import { followDrag } from '../drag-edge.js';
import { waitingWords } from '../../core/unsaved-files.js';
import { LostEdits } from './LostEdits.js';
import type { ActivityFeed } from '../../core/activity-feed.js';
import { SETTING_CONTROL, SETTING_ROW, SETTING_WORDS } from './setting-row.js';
import type { McpRow } from '../../core/agent-mcp.js';
import type { AtWork } from '../../core/at-work.js';
import { pluginPaneState } from '../../core/catalog-projections.js';
import { flushSync } from 'react-dom';
import { terminalAction, watchTerminal } from '../local-terminal-client.js';
import { useMinuteTick } from '../use-activity-feeds.js';
import { McpServerSwitches } from './AgentSkills.js';
import { PathBrowse } from './HostPathPicker.js';
import { IssueWatchPanel } from './IssueWatchPanel.js';
import { TynnTab } from './TynnTab.js';
import { ErrorBoundary } from './ErrorBoundary.js';
import type { TynnTabHost } from '../../core/tynn-pages.js';
import type { TynnUpdateControls } from '../../core/tynn-update-notice.js';
import type { TynnIssuesHost } from '../../core/tynn-issues.js';
import type { IssueWatchPanelView } from '../../core/issue-watch.js';
import { FormRefused, useSend } from '../typed.js';
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentType, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { DesignedTab } from './DesignedTab.js';
import { programOf, terminalName } from '../../core/terminal-names.js';
import { useTerminalFolders } from '../terminal-folders.js';
import { WorkspaceTabs } from './WorkspaceTabs.js';
import { SitePanel } from './SitePanel.js';
import type { Bounds } from '../../core/site-panel-views.js';
import { popBackInto, popOutOf, siteWebviewLayerFor, tabsChanged, type SeenTabs } from '../site-webview-layer.js';
import { TerminalCell } from './TerminalCell.js';
import { TrustStep, useTrust, WithheldLine } from './TrustStep.js';
import { AgentFilesCard } from './AgentFilesCard.js';
import type { ActOutcome, FeatureAction, TrustStepView } from '../features.js';
import type { StorageView } from '../../core/workspace-storage.js';
import { StoragePanel } from './StoragePanel.js';
import { addTab, clearCell, panelKey, parseTabs, placePanel, removeTab, renameTab, serializeTabs, setLayout, sitePanelKeys, type TabsState } from '../../core/workspace-tabs.js';
import {
    activate,
    emptyWorkspace,
    terminalClosed,
    terminalData,
    terminalOutput,
    terminalReplaced,
    terminalExited,
    terminalOpened,
    type WorkspaceState,
} from '../../core/workspace-view.js';
import { type TerminalTab, closeCancelled, closeRequested, codeClosed, codeOpened, OUTPUT_CAP, pluginClosed, pluginOpened, terminalHidden, terminalShown, terminalSuspended } from '../../core/workspace-view.js';
import { outputBatch } from '../terminal-output-batch.js';
import { Badge, Button, Dropdown, Icon, MultiSwitch, Select, Switch } from '@particle-academy/react-fancy';
import { FILES_HOLD_WORDS, type AgentFilesReport } from '../../core/agent-files-health.js';
import type { SyncResult } from '../../core/integrations.js';
import type { GenieBridge } from '../bridge.js';
import type { RepoEntry } from '../../core/repo-registry.js';
import { SETTINGS } from '../../core/settings.js';
import { LAYOUT_MODES, dragSplit, gridTemplate, layoutModeFrom, serializeSplits, splitsFrom, visiblePanes } from '../../core/panel-layout.js';
import type { TerminalPaneProps } from './TerminalPane.js';
import { workspaceFileOf } from '../../core/terminal-links.js';
import { FilesPanelContainer } from './FilesPanelContainer.js';
import { HostChoice, isNo } from './HostChoice.js';
import { reattachWithState, type ReattachState } from '../reattach.js';
import { useTerminalAsked } from '../use-terminal-asks.js';
import { ReattachBanner } from './ReattachBanner.js';
import { TerminalWaitLines } from './TerminalWaitLines.js';
import { withheldWords, type GitRunsAt, type Withheld } from '../../core/withheld.js';
import { PanelHostContext, PluginPane, type PluginPanelView } from './PluginPane.js';
import { HostButton } from './HostButton.js';
import { ToolsSettingLine } from './ToolsSettingLine.js';
import type { Theirs } from '../working.js';
import { ArtBoardPanel } from './ArtBoardPanel.js';
import { useArtboardWaiting } from '../artboard-waiting.js';
import type { AgentRow } from '../../core/dashboard-view.js';
import { folderNotFound } from '../../core/dashboard-view.js';
import { workspacePress } from '../../core/feature-press.js';
import type { WorkspaceView } from '../../core/route.js';
import { viewMissing } from '../../core/view-missing.js';
import { workspaceDashboard } from '../../core/workspace-dashboard.js';
import type { DeckItem } from '../../core/deck.js';
import { lockedRepos, repoChip } from '../../core/repo-status.js';
import { BAR_ACTION } from './TopBar.js';
import { WorkspaceDashboard, type WorkspaceDashboardProps } from './WorkspaceDashboard.js';
import { AgentRosterView, type AgentRosterViewProps } from './ImportedAgents.js';
import { WorkspaceColorPicker } from './WorkspaceColorPicker.js';
import { AppInboxCard, type AppInboxCardProps } from './AppInboxCard.js';
import { LookOff, OnlyLookLine, useOnlyLook } from '../only-look.js';
import { MoveWorkspaceCard, type MoveWorkspaceOps } from './MoveWorkspaceCard.js';
import { useWorkspaceColor } from '../workspace-colors.js';

/**
 * THE WORKSPACE SURFACE — §4.6. Terminals, for shells, builds, services and hosted sites.
 *
 * **No agent has one.** The only ids on this surface are workspace ids and terminal ids; the
 * bridge it talks to cannot express an agent, and that absence is the renderer's half of the
 * one rule.
 *
 * ## Shape
 *
 * A 32px tab strip — one tab per terminal, `+ terminal` at the end — over a single pane that
 * shows the ACTIVE terminal. `fancy-term`'s `<Terminal>` renders it: the controlled `output`
 * prop takes the whole buffer and writes only the appended delta; keystrokes come back through
 * `onData` and go to the pty; `onResize` keeps the pty's grid in step with the pane.
 *
 * Inactive terminals are not rendered at all. Their output accumulates in state and is written
 * in one piece when they become active, which is what `output` is for — rendering six xterms
 * to show one is six times the work for nothing on screen.
 *
 * State lives in `workspace-view.ts` and is pure; this file owns the wiring and nothing else.
 */

/** Workspace operations (§6.1) as the surface sees them; absent = none offered (a remote guest, a test). */
export interface WorkspaceOpsProps {
    readonly asleep: boolean;
    readonly agentCount: number;
    /** The remove is CONFIRMED on a card first. */
    readonly removePreview: boolean;
    /** The files with edits that are lost with it (Tynn #1360); `null` = Genie could not look. */
    readonly unsavedFiles?: readonly string[] | null | undefined;
    readonly lastOutcome: string | null;
    readonly onHibernate: () => unknown;
    readonly onWake: () => unknown;
    /** Move the whole workspace to a new folder or disk (Tynn #1133); absent = this Genie's host cannot. */
    readonly move?: MoveWorkspaceOps | undefined;
    readonly onPreviewRemove: () => void;
    readonly onConfirmRemove: () => unknown;
    readonly onCancelRemove: () => void;
    /** Share it through Tynn (Tynn #839; Genie 1's "Share workspace…"); absent = this Genie cannot (a remote guest, no Tynn). */
    readonly onShare?: (() => void) | undefined;
    /** The repo registry (§6.1); absent = not offered here. `list: null` = not loaded yet. */
    readonly repos?: {
        readonly list: readonly RepoEntry[] | null;
        /** "Remove stale lock" on a red repo chip (the board's fix). */
        readonly onRemoveLock?: ((slug: string) => unknown) | undefined;
        readonly onAdd: (input: { name: string; path: string }) => unknown;
        readonly onRemove: (slug: string) => unknown;
        readonly onOpen: (path: string) => void;
    } | undefined;
    /** Ops projects (§6.1): which other workspaces this one governs; absent = not offered. */
    readonly governs?: {
        readonly children: readonly string[];
        /** `name` is what the checkbox says; the id is what is sent back. */
        readonly candidates: readonly { id: string; name?: string | undefined }[];
        readonly onSet: (childIds: string[]) => unknown;
    } | undefined;
    /**
     * Its DEFAULT AGENT (Genie 1's dropdown; the owner, 2026-10-19): one of THIS workspace's agents, or none — the agent an
     * action uses when it names none. Absent = not offered.
     */
    readonly defaultAgent?: {
        readonly agents: readonly { readonly id: string; readonly name: string }[];
        readonly current: string | null;
        readonly onSet: (agentId: string | null) => unknown;
    } | undefined;
    /**
     * Its COLOUR (genie#1300): project.json `appearance.color`, picked from the palette or a custom colour. `current: null`
     * = none known yet. Absent = not offered (a host that cannot write it).
     */
    readonly color?: {
        readonly current: string | null;
        readonly onSet: (color: string) => unknown;
    } | undefined;
    /** Its default for MCP servers, which its agents inherit (Tynn #628). Absent = not offered. */
    readonly mcp?: {
        readonly rows: readonly McpRow[];
        readonly onSet: (name: string, on: boolean) => Promise<{ ok: true } | { ok: false; reason: string }>;
    } | undefined;
    /** The workspace-scoped settings (§6.1) with THIS workspace's effective values; `values: null` = not loaded yet. */
    readonly settings?: {
        readonly values: Readonly<Record<string, boolean | string>> | null;
        /** Keys this workspace overrides (the workstation value differs). */
        readonly overridden: readonly string[];
        readonly onSet: (key: string, value: boolean | string) => unknown;
        readonly onReset: (key: string) => unknown;
    } | undefined;
    /**
     * ITS AGENT ROSTER (agent management parity item 2; Genie 1's workspace roster): Registered, and On disk only with
     * Reattach — the way back for an agent unmounted from Genie. Absent = not offered (a host that cannot read the files).
     */
    readonly agentRoster?: AgentRosterViewProps | undefined;
    /**
     * THIS workspace's agent files (§6.9): what Genie's last sync did here — when, and whether it was Genie's start or
     * you — and a Sync now for this workspace alone. `report: null` = not synced since Genie started; `results` = the
     * four harness configs of your last Sync now here. Absent = not offered.
     */
    readonly agentFiles?: {
        readonly report: AgentFilesReport | null;
        readonly results: readonly SyncResult[] | null;
        /** Why the last Sync now did not run; null = it ran, or none was asked. */
        readonly problem: string | null;
        readonly onSync: () => unknown;
    } | undefined;
    /**
     * APPS AND SCRIPTS (genie#1345): this workspace's sites, processes and script keys that may report to its agents, and
     * the person's Rotate / Revoke / Make a key. On the host only (a key is never minted for a window driving it). Absent = not offered.
     */
    readonly appInbox?: AppInboxCardProps | undefined;
}

export interface WorkspaceProps {
    /** Its folder is not there (Tynn #1490): its Settings say so and offer only what needs no folder. No `onLocate` = only told. */
    missing?: { readonly onLocate?: ((theirs: Theirs) => unknown) | undefined } | null | undefined;
    /** This workspace is waiting for the person's yes. */
    trustStep?: TrustStepView | null | undefined;
    /** What Genie does not do here until the person has said yes. */
    withheld?: readonly Withheld[] | undefined;
    /** What the yes lets git run here. */
    gitRuns?: readonly GitRunsAt[] | undefined;
    onTrust?: (() => Promise<unknown>) | undefined;
    /** Untrust this workspace, from its Settings: the only thing that ends its trust (Tynn #618). Absent = not offered. */
    onUntrust?: (() => Promise<unknown>) | undefined;
    /** Open this workspace's Background processes or Sites (Genie 1's modals) — the Settings page's Hosting card. Absent = no card. */
    onOpenRuntime?: ((kind: 'processes' | 'sites') => void) | undefined;
    /** A share link to this workspace gives its sites, not its background processes (Tynn #1261). */
    sitesOnly?: boolean | undefined;
    /** The registry's workspace row. `name` is optional there, so the id stands in — never an invented label. */
    workspace: { id: string; name?: string; path: string };
    terminals: GenieBridge['terminals'];
    ops?: WorkspaceOpsProps | undefined;
    /** The file panel (§4.3), mounted for `?panel=files`; absent = no files host in this window. */
    files?: GenieBridge['files'] | undefined;
    /** Live site panels (beta.35 item 36, step 5): main places each site panel's page over its box. Absent = not live here. */
    sitePanels?: GenieBridge['sitePanels'] | undefined;
    /** Tynn #1103: a site panel's "Open in your browser" — this machine's host sets it up when due, then this window's normal browser. */
    onOpenSiteInYourBrowser?: ((host: string, page?: string) => Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }>) | undefined;
    /** The same, as the host lists it (Tynn #1285). */
    yoursOf?: ((host: string) => AtWork) | undefined;
    /** Each agent's activity feed, pushed by the host (beta.33 item 10): the lanes' heartbeat, plan and feed. Absent = none yet. */
    feeds?: Readonly<Record<string, ActivityFeed>> | undefined;
    /** Start a stopped agent from its lane. Absent = no Start is offered. */
    onStartAgent?: ((agentId: string) => unknown) | undefined;
    /** The panels ENABLED plugins contribute (§4.6 `+plugin`); absent or empty = no `+plugin`. */
    pluginPanels?: readonly PluginPanelView[] | undefined;
    /** The ArtBoard item a link points at (the route's `item=`): the ArtBoard tab opens on it, decided or not (Tynn #739). */
    artboardItem?: string | null | undefined;
    /** A terminal to bring to the front (Tynn #1821). `onTerminalShown`: it is, or there is none by that id. */
    terminalAsked?: string | null | undefined;
    onTerminalShown?: (() => void) | undefined;
    /** The answer of a terminal that waits, pressed on the page that shows it, and why the last one was refused. */
    onAnswerTerminal?: ((item: DeckItem, optionId: string) => unknown) | undefined;
    answerRefusal?: { readonly itemId: string; readonly reason: string } | null | undefined;
    /** The plugins as the host lists them (Settings, Plugins): why an open pane's panel is gone (ADF A6). */
    pluginEntries?: readonly { readonly id: string; readonly name: string; readonly state: string }[] | undefined;
    /** IssueWatch's view of this workspace (Tynn #806); absent = none to show, and no GitHub tab. */
    issueWatch?: IssueWatchPanelView | null | undefined;
    /** The GitHub panel's Refresh (Tynn reads the repos now). Absent = no Refresh. */
    onRefreshIssueWatch?: (() => void) | undefined;
    /** The Storage tab (Tynn #697): this workspace's view, as main holds it, and how it asks main. Absent `onStorageAction` = no tab. */
    storage?: StorageView | null | undefined;
    onStorageAction?: ((action: FeatureAction) => void | Promise<ActOutcome | void>) | undefined;
    /** The Tynn tab's door to Tynn (genie#1295): the board of THIS workspace's linked project. Absent = no Tynn tab. */
    tynnBoard?: TynnTabHost | undefined;
    /** Why this window has no Tynn tab, when it is only the owner's (Tynn #1832). */
    tynnClosed?: string | null | undefined;
    /** What the computer has of this workspace's tabs was read; absent = it was. */
    tabsRead?: boolean | undefined;
    /** The window shows this one workspace, shared by somebody else. */
    shared?: boolean | undefined;
    /** Genie's own update, for the Tynn tab's "Update Genie to use this Tynn" notice (PM GC-1). */
    tynnUpdates?: TynnUpdateControls | undefined;
    /** The Tynn tab's Issues page (genie#1295 I1); absent = the tab has no Issues page. */
    tynnIssues?: TynnIssuesHost | undefined;
    /** A Watched repos checkbox (Tynn's switch). Absent = the switches are shown, not settable. */
    onSetIssueWatchRepo?: ((owner: string, repo: string, change: { enabled: boolean } | { includeUpstream: boolean }) => void) | undefined;
    panel?: 'files' | null | undefined;
    onTogglePanel?: (() => void) | undefined;
    /**
     * The header's Terminal button (Tynn story #378): a throwaway terminal in a window of its own, a new one each click.
     * Answers whether it opened, or why not. Absent = no button (a window that cannot open one).
     */
    onOpenScratchTerminal?: (() => Promise<{ ok: true } | { ok: false; reason: string }>) | undefined;
    /** The file panel's route keys (`?files=<path>&filter=changed`) and their write-back. */
    filesFile?: string | null | undefined;
    /** The line that file opens at (the route's `line=`). */
    filesLine?: number | null | undefined;
    /** How often that line was asked for again (Tynn #1543). */
    filesLineAsked?: number | undefined;
    filesFilter?: 'changed' | null | undefined;
    onFilesRoute?: ((file: string | null, filter: 'changed' | null) => void) | undefined;
    /** The file panel is in the dock (§4.4): do not draw it inline too. */
    filesPinned?: boolean | undefined;
    onPinFiles?: (() => void) | undefined;
    /** The panel is in its own window (§4.3): not inline either — a bar brings it back. */
    filesPopped?: boolean | undefined;
    /** What its files window has unsaved and waits for the person about (Tynn #1312). */
    filesWaiting?: readonly string[] | undefined;
    onPopOutFiles?: (() => unknown) | undefined;
    onBringBackFiles?: (() => unknown) | undefined;
    onPauseAgent?: ((agent: string, path: string) => void) | undefined;
    onResumeAgent?: ((agent: string, path: string) => void) | undefined;
    /** The strip's starting state — for tests that render tabs server-side. Defaults to empty. */
    initialState?: WorkspaceState | undefined;
    /** The terminal pane to draw with, given rather than loaded (a server render has no xterm). Absent = fancy-term's, loaded client-side. */
    terminalPane?: ComponentType<TerminalPaneProps> | undefined;
    /**
     * A READ-ONLY SHARE (Tynn #691): its terminals show output only — drawn read-only, typing and resizing send nothing,
     * and no terminal is opened or closed from here. The host refuses all of it anyway; this does not offer it.
     */
    readOnly?: boolean | undefined;
    /**
     * Which view of the workspace (`core/route.ts`): `home` — the board's workspace surface, its AGENTS and what
     * changed — is the default; `terminals` is §4.6; `settings` holds governs, the workspace settings and the repos.
     * The owner, 2026-10-12: "when I select a workspace, I should not see the workspace settings, I should see the
     * agent lanes and all of the agents."
     */
    view?: WorkspaceView | undefined;
    /** Every agent Genie knows of; the dashboard keeps this workspace's. Absent = none known. */
    rows?: readonly AgentRow[] | undefined;
    /** The Deck's items; the dashboard shows what waits on you in this workspace. Absent = none known. */
    deckItems?: readonly DeckItem[] | undefined;
    /** Open a Deck item (a question or approval waiting on you). */
    onOpenDeckItem?: ((itemId: string) => void) | undefined;
    /** The questions its page draws itself (Tynn #1264): a window of one workspace, with Control. */
    questions?: WorkspaceDashboardProps['questions'];
    /** The Deployment tab's page (Tynn #883). */
    deployment?: ReactNode | undefined;
    /** The Compliance tab's page (Tynn #1290). */
    compliance?: ReactNode | undefined;
    onOpenAgent?: ((agentId: string) => void) | undefined;
    /** The agents open as tabs in this workspace's strip (Tynn #805), and closing one. */
    agentTabs?: ReadonlyArray<{ id: string; name: string; state: string }> | undefined;
    /** Open a file of this workspace in its file panel at a line (a path clicked in a terminal, Tynn #763). */
    onOpenFile?: ((path: string, line: number | null) => void) | undefined;
    onAddAgent?: (() => void) | undefined;
    /** Save this workspace to its repo (Tynn #756): the dashboard's header button. Absent = the host cannot, so no button. */
    onSaveToRepo?: (() => void) | undefined;
    /** What the repo brings (Tynn #756): the dashboard's badge. Absent = no badge. */
    offers?: { count: number; onOpen: () => void } | undefined;
    /** The tabs ask for a view; the shell writes it into the route. */
    onViewChange?: ((view: WorkspaceView) => void) | undefined;
}


/** A repo to add to the project: its name and its folder. */
export function AddRepoForm({ root, onAdd }: { root: string; onAdd: (input: { name: string; path: string }) => unknown }) {
    const { busy, refused, send } = useSend();
    return (
        <>
        <form data-form="add-repo" className="mt-2 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget, d = new FormData(form); void send(() => onAdd({ name: String(d.get('name') ?? ''), path: String(d.get('path') ?? '') }), () => form.reset()); }}>
            <input name="name" placeholder="Name" className="min-w-0 rounded-md border border-[var(--border-1)] bg-transparent px-2 py-0.5" />
            <input name="path" placeholder="repos/<folder>" className="min-w-0 rounded-md border border-[var(--border-1)] bg-transparent px-2 py-0.5 font-mono" />
            <PathBrowse name="path" root={root} />
            <Button size="xs" type="submit" loading={busy} disabled={busy} className="rounded-md border border-[var(--border-1)] px-2 py-0.5 hover:bg-[var(--bg-2)]">Add repo</Button>
        </form>
        <FormRefused reason={refused} />
        </>
    );
}

/** `1.2 kB`, `340 B` — how much output a suspended terminal held back. */
function formatHeld(bytes: number): string {
    return bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} kB` : `${bytes} B`;
}

export function Workspace({ deployment, compliance, missing = null, trustStep, withheld = [], gitRuns, onTrust, onUntrust, workspace, terminals, ops, onOpenRuntime, sitesOnly = false, initialState, files, sitePanels, onOpenSiteInYourBrowser, yoursOf, feeds, onStartAgent, panel, onTogglePanel, onOpenScratchTerminal, filesFile, filesLine = null, filesLineAsked, filesFilter, onFilesRoute, filesPinned, onPinFiles, filesPopped, filesWaiting, onPopOutFiles, onBringBackFiles, onPauseAgent, onResumeAgent, pluginPanels = [], artboardItem = null, terminalAsked = null, onTerminalShown, onAnswerTerminal, answerRefusal = null, pluginEntries, issueWatch = null, onRefreshIssueWatch, onSetIssueWatchRepo, storage = null, onStorageAction, tynnBoard, tynnClosed = null, tabsRead = true, shared = false, tynnUpdates, tynnIssues, view = 'home', rows = [], deckItems = [], onOpenDeckItem, questions, onOpenAgent, onAddAgent, onSaveToRepo, offers, onViewChange, agentTabs = [], onOpenFile, terminalPane, readOnly = false }: WorkspaceProps) {
    const [state, setState] = useState<WorkspaceState>(() => initialState ?? emptyWorkspace());
    const [terminalError, setTerminalError] = useState<string | null>(null);
    const trust = useTrust(trustStep, onTrust);
    // Its colour (genie#1300): the tab strip's edge and the underline of the tab on screen.
    const wsColor = useWorkspaceColor(workspace.id);
    // THE TABS YOU DESIGNED (Tynn #282), kept in this workspace's `workspace_tabs` setting; read forgivingly.
    // One that may only look (Tynn #1265) reads the settings, the tabs and the layout; nothing here changes them.
    const lookingWhy = useOnlyLook();
    const looking = readOnly || lookingWhy !== null;
    // With its folder gone there is no place for an agent’s files, and the host refuses it (Tynn #1490).
    const addHere = looking || missing ? undefined : () => onAddAgent?.();
    const tabsRaw = ops?.settings?.values?.['workspace_tabs'];
    const designed = parseTabs(typeof tabsRaw === 'string' ? tabsRaw : '{"tabs":[]}');
    const canDesign = !looking && Boolean(ops?.settings && ops.settings.values !== null);
    // What is saved with nothing to press, a panel placed, a split dragged, a field left: why not is said at the top (Tynn #1285).
    const [notSaved, setNotSaved] = useState<string | null>(null);
    useEffect(() => { setNotSaved(null); }, [workspace.id]);
    const keep = (key: string, value: string): Promise<void> => {
        return (async () => ops?.settings?.onSet(key, value))().then((r) => { setNotSaved(isNo(r) ? String((r as { reason?: unknown }).reason ?? 'It was not saved.') : null); }, (error: unknown) => { setNotSaved(error instanceof Error ? error.message : String(error)); });
    };
    const saveTabs = (next: TabsState): Promise<void> => keep('workspace_tabs', serializeTabs(next));
    /** One of its settings, as one piece of work. */
    const saving = (key: string) => workspacePress('workspace.setting', workspace.id, key);
    // A terminal panel's new terminal, placed in its cell. Two panels starting at once each build on the other's placement
    // (the setting's round trip has not come back yet), never on the same stale tabs.
    // A panel no longer in these tabs closes its page; the layer keeps the rest, on screen or not.
    const seenTabs = useRef<SeenTabs | null>(null);
    useEffect(() => {
        const now = { workspaceId: workspace.id, raw: tabsRaw };
        if (sitePanels && tabsChanged(seenTabs.current, now)) siteWebviewLayerFor(sitePanels).retainIn(workspace.id, sitePanelKeys(workspace.id, designed));
        if (typeof tabsRaw === 'string' || seenTabs.current?.workspaceId !== workspace.id) seenTabs.current = now;
    }, [tabsRaw, sitePanels, workspace.id]);
    const tabsBase = useRef<{ raw: unknown; state: TabsState }>({ raw: tabsRaw, state: designed });
    if (tabsBase.current.raw !== tabsRaw) tabsBase.current = { raw: tabsRaw, state: designed };
    const placeTerminal = (tabId: string, cell: number, terminalId: string): void => {
        const next = placePanel(tabsBase.current.state, tabId, cell, { kind: 'terminal', ref: terminalId });
        tabsBase.current = { raw: tabsBase.current.raw, state: next };
        saveTabs(next);
    };
    /** The designed tab being removed: once it is gone, whoever is still on it goes to the dashboard, and never reads that it is missing. */
    const [leavingTab, setLeavingTab] = useState<string | null>(null);
    const goneFrom = leavingTab !== null && view === `tab:${leavingTab}` && !designed.tabs.some((t) => t.id === leavingTab);
    useEffect(() => { if (goneFrom) { setLeavingTab(null); onViewChange?.('home'); } }, [goneFrom]);
    /** Where the person is now, for an answer that comes later. `null`: not in this workspace any more. */
    const viewNow = useRef<string | null>(view);
    useEffect(() => { viewNow.current = view; return () => { viewNow.current = null; }; }, [view]);
    // THE WORKSPACE DASHBOARD (q_09d1f4a0): what waits on you, the work in flight, the last finished — no file changes.
    // THE WORKSPACE DASHBOARD (beta.33 item 10): a lane per agent — heartbeat, plan, now, its own waiting-on-you, its live
    // feed. The minute tick slides the heartbeat while nothing is pushed.
    useMinuteTick();
    // THE ARTBOARD TAB'S BADGE (Tynn #739): items waiting for a verdict, from the host the panels share.
    const panelHost = useContext(PanelHostContext);
    const artboardWaiting = useArtboardWaiting(workspace.id, panelHost.artboard, panelHost.files);
    const dashboard = workspaceDashboard({ rows, workspaceId: workspace.id, deckItems, ...(feeds ? { feeds } : {}), now: Date.now() });
    const filesInline = panel === 'files' && files !== undefined && !filesPinned && !filesPopped;
    // What the body shows: the Files tab while the files are open here (beta.35 #41), else the route's view.
    const onScreen: WorkspaceView | 'files' = filesInline ? 'files' : view;
    // A tab this window does not have can still be asked for, by a saved address or a link: why it is not there (Tynn #1832).
    const notHere = onScreen === 'files' ? null : viewMissing({
        view: onScreen, workspace: workspace.name ?? workspace.id, linked: issueWatch?.linked === true, read: tabsRead, shared, closed: tynnClosed,
        here: onScreen === 'tynn' ? tynnBoard !== undefined : onScreen === 'github' ? Boolean(issueWatch) : onStorageAction !== undefined,
    });
    // Its folder is not there: nothing that is read from it or written into it is offered (Tynn #1490).
    const settingsShown = onScreen === 'settings' && !missing;
    const label = workspace.name ?? workspace.id;
    const name = label;
    /*
     * The xterm pane, loaded CLIENT-SIDE ONLY. `@xterm/xterm` touches `self` at module
     * evaluation, so a static import of `fancy-term` anywhere Node can reach — the SSR render
     * tests — throws before any component runs. `TerminalPane.tsx` is the one module that
     * imports it, and it is reached only from this effect, which never runs under
     * `react-dom/server`. Until it resolves the pane renders nothing; the empty state and the
     * tab strip do not wait for it.
     */
    const [Pane, setPane] = useState<ComponentType<TerminalPaneProps> | null>(() => terminalPane ?? null);
    useEffect(() => {
        if (terminalPane) return;
        let live = true;
        void import('./TerminalPane.js').then((m) => { if (live) setPane(() => m.TerminalPane); });
        return () => { live = false; };
    }, []);
    /** A pane size the engine can be opened at, so the first paint is not the wrong shape. */
    const lastSize = useRef<{ cols: number; rows: number }>({ cols: 120, rows: 30 });

    // Re-attach to terminals already open in this workspace — a reloaded window joins a running
    // build rather than losing it (§6.5). Their scrollback comes with the open.
    // Under genie-host they survive a window restart too (the host split, P2.1), and the workspace says where it is:
    // re-attaching…, how many came back, or why none could, with Retry (the owner: every action shows its progress).
    const [reattach, setReattach] = useState<ReattachState>({ phase: 'idle' });
    const [reattachRun, setReattachRun] = useState(0);
    useEffect(() => {
        let live = true;
        // JOIN, never open: the old loop spawned one new shell per listed terminal on every reload (§6.5).
        void reattachWithState(terminals, workspace.id, (next) => { if (live) setReattach(next); }).then((joined) => {
            if (!live) return;
            for (const t of joined) {
                setState((s) => terminalOpened(s, { id: t.id, pid: t.pid, shell: t.shell, workspaceId: workspace.id, exited: null }, t.scrollback));
            }
        });
        return () => { live = false; };
    }, [terminals, workspace.id, reattachRun]);

    useTerminalAsked({
        asked: terminalAsked, workspaceId: workspace.id, terminals, open: [...state.terminals, ...(state.hidden ?? [])], joining: reattach.phase === 'idle' || reattach.phase === 'reattaching',
        show: (id) => setState((s) => activate(terminalShown(s, id), id)),
        join: (t) => setState((s) => (s.terminals.some((x) => x.id === t.id) ? activate(s, t.id) : terminalOpened(s, { id: t.id, pid: t.pid, shell: t.shell, workspaceId: workspace.id, exited: null }, t.scrollback))),
        refuse: setTerminalError, shown: onTerminalShown,
    });

    const openTerminal = useCallback((): Promise<string> => {
        return terminals.open(workspace.id, { ...lastSize.current }).then((opened) => {
            if (!opened) throw new Error('The terminal could not be opened; its workspace or terminal service is unavailable.');
            setState((s) => terminalOpened(s, { id: opened.id, workspaceId: workspace.id, shell: opened.shell, pid: opened.pid, exited: null }, opened.scrollback));
            return opened.id;
        }).catch(error => { setTerminalError(error instanceof Error ? error.message : String(error)); throw error; });
    }, [terminals, workspace.id]);

    const closing = state.closing ? state.terminals.find((t) => t.id === state.closing) ?? (state.hidden ?? []).find((t) => t.id === state.closing) ?? null : null;

    const active = state.terminals.find((t) => t.id === state.active) ?? null;
    // LAYOUT (§6.5): the workspace's own setting decides how many panes show; the grid is for that count only.
    const layout = layoutModeFrom(ops?.settings?.values ?? {});
    const shown = visiblePanes(state, layout);
    const terminalMembership = JSON.stringify([...new Set(onScreen === 'terminals'
        ? shown.filter(id => state.terminals.some(terminal => terminal.id === id))
        : onScreen.startsWith('tab:') ? (designed.tabs.find(tab => `tab:${tab.id}` === onScreen)?.cells ?? []).flatMap(cell => cell?.kind === 'terminal' && cell.ref !== null ? [cell.ref] : []) : [])]);
    useEffect(() => {
        // ONE RENDER PER FRAME while a terminal streams (Tynn #525): its chunks are joined and applied at the next frame.
        const batch = outputBatch({ cap: OUTPUT_CAP, apply: (held) => setState((value) => held.reduce((v, [id, text]) => terminalData(v, id, text), value)) });
        const stops = (JSON.parse(terminalMembership) as string[]).map(id => watchTerminal(terminals, workspace.id, id, {
            // A snapshot replaces the output: what was held before it is in it.
            snapshot: joined => { batch.drop(id); flushSync(() => { setState(value => terminalReplaced(value, id, joined.scrollback)); setTerminalError(null); }); },
            data: text => batch.data(id, text),
            // The output before an exit is applied first, in the same update.
            exit: code => flushSync(() => { batch.flush(); setState(value => terminalExited(value, id, code)); }),
            error: error => setTerminalError(error.message),
        }));
        return () => { batch.close(); for (const stop of stops) stop(); };
    }, [terminals, workspace.id, terminalMembership]);
    // What waits in a terminal that is on the screen is said by this page (Tynn #1821).
    const waitsHere = useMemo(() => { const here = JSON.parse(terminalMembership) as string[]; return deckItems.filter((i) => i.terminal !== undefined && here.includes(i.terminal)); }, [deckItems, terminalMembership]);
    // The head of a terminal in a tab of one's own says its folder; the tabs over the terminals say its program. Each has its number (Tynn #1855).
    const everyTerminal = [...state.terminals, ...(state.hidden ?? [])];
    const named = onScreen === 'terminals' ? everyTerminal.map((t) => t.id) : onScreen.startsWith('tab:') ? JSON.parse(terminalMembership) as string[] : [];
    const folders = useTerminalFolders(terminals, workspace.id, named.join(' '), named.map((id) => terminalOutput(state, id).end).join(' '));
    /** It has ended: seen to, or the host lists it no more. */
    const endedOf = (t: TerminalTab): boolean => t.exited !== null || folders[t.id]?.gone === true;
    const closeTerminal = (id: string) => {
        const t = everyTerminal.find((one) => one.id === id);
        // The host has an ended one no more: only its tab is left to close.
        terminalAction(async () => { if (t === undefined || !endedOf(t)) await terminals.close(id); setState((s) => terminalClosed(s, id)); }, setTerminalError);
    };
    // A RUNNING terminal asks before it is closed (Tynn #763); one that has ended closes at once.
    const requestClose = (id: string) => {
        const r = closeRequested(state, id);
        if (r.closeNow || folders[id]?.gone === true) closeTerminal(id);
        else setState(r.state);
    };
    /** Its names; `null` until the host has said its place, and from a host that says no numbers. */
    const namesOf = (t: TerminalTab, ended = endedOf(t)) => { const place = folders[t.id]; return place?.number === undefined ? null : terminalName({ id: t.id, shell: t.shell, pid: t.pid, ended }, place); };
    /** A terminal as its tab, its buttons, the hidden list and the question before it is closed say it. */
    const saidAs = (t: TerminalTab, ended = endedOf(t)) => { const said = namesOf(t, ended); return said ? { name: said.short, title: said.title } : { name: `${programOf(t.shell)}${ended ? ' (ended)' : ''}`, title: t.shell }; };
    /** The head of a terminal in a tab of one's own; `null`, as a panel of another kind, from a host that says no numbers. */
    const headOf = (ref: string | null) => { const t = everyTerminal.find((one) => one.id === ref); return t === undefined ? { name: 'Terminal', title: ref ?? 'Terminal' } : namesOf(t) ?? (folders[t.id] === undefined || folders[t.id]?.gone === true ? saidAs(t) : null); };
    // SPLITS (§4.6): remembered per workspace and per arrangement; a stored split that does not fit is equal panes.
    const splits = splitsFrom(ops?.settings?.values ?? {}, layout, shown.length);
    const template = gridTemplate(layout, shown.length, splits);
    const gridRef = useRef<HTMLDivElement | null>(null);
    const startDrag = (index: number, axis: 'columns' | 'rows') => (e: ReactPointerEvent<HTMLDivElement>) => {
        const el = gridRef.current;
        const set = looking || !ops?.settings ? undefined : keep;
        if (!el || !set) return;
        const total = axis === 'columns' ? el.clientWidth : el.clientHeight;
        const start = axis === 'columns' ? e.clientX : e.clientY;
        // Handles exist only in the columns and rows arrangements, where every shown pane is one track.
        const from = (axis === 'columns' ? splits.columns : splits.rows) ?? Array.from({ length: shown.length }, () => 1 / shown.length);
        const onMove = (ev: PointerEvent) => {
            const delta = ((axis === 'columns' ? ev.clientX : ev.clientY) - start) / Math.max(1, total);
            const next = dragSplit(from, index, delta);
            set('panel_splits', serializeSplits(String(ops?.settings?.values?.panel_splits ?? ''), layout, axis === 'columns' ? { columns: next, rows: splits.rows } : { columns: splits.columns, rows: next }));
        };
        followDrag(e, { move: onMove });
    };
    // Handles sit between tracks in the columns and rows arrangements; the 2×2 grid keeps equal tracks until it earns its own handles.
    const handleAxis: 'columns' | 'rows' | null = layout === 'columns' ? 'columns' : layout === 'rows' ? 'rows' : null;
    const handleFractions = handleAxis ? ((handleAxis === 'columns' ? splits.columns : splits.rows) ?? Array.from({ length: shown.length }, () => 1 / shown.length)) : [];

    // THE TERMINALS (§4.6): the workspace's terminal manager — the Terminals view, and a designed tab's terminal panel (Tynn #282).
    const terminalsBody = (<>
            {/* Tab strip, 32px. One tab per terminal; the add button last. What has no room goes to a second row, whole (Tynn #1676). */}
            <div data-terminal-tabs="" className="flex min-h-8 shrink-0 flex-wrap items-stretch whitespace-nowrap border-b border-[var(--border-1)] bg-[var(--bg-1)]">
                {ops?.settings && !looking ? (
                    <div data-layout-control className="flex min-h-8 shrink-0 items-center gap-0.5 border-r border-[var(--border-1)] px-1.5" title="Terminal layout — remembered for this workspace">
                        {/* A choice of one, so a react-fancy MultiSwitch (a radio group, the mode in use checked), not four Buttons (Tynn #1115). */}
                        <HostChoice {...saving('panel_layout')} value={layout} run={(m) => ops.settings!.onSet('panel_layout', m)}>{({ change, busy }) => <MultiSwitch size="xs" aria-label="Terminal layout" value={layout} disabled={busy} list={LAYOUT_MODES.map((m) => ({ value: m, label: m }))}
                            onValueChange={change} className="[&_[role=radio]]:px-1.5 [&_[role=radio]]:py-0 [&_[role=radio]]:text-[10px] [&_[role=radio]]:uppercase [&_[role=radio]]:tracking-wide" />}</HostChoice>
                    </div>
                ) : null}
                {state.terminals.map((t) => {
                    const isActive = t.id === state.active;
                    return (
                        <div
                            key={t.id}
                            data-terminal-tab={t.id}
                            data-active={isActive ? 'true' : 'false'}
                            {...(t.exited === null ? {} : { 'data-exited': String(t.exited) })}
                            className={`flex min-h-8 min-w-0 max-w-full items-center gap-2 border-r border-[var(--border-1)] px-3 text-[12px] ${
                                isActive ? 'bg-[var(--bg-0)] text-[var(--fg-1)]' : 'text-[var(--fg-3)] hover:bg-[var(--bg-2)]'
                            }`}
                        >
                            <Button variant="ghost" size="xs" labelClassName="contents" type="button" onClick={() => setState((s) => activate(s, t.id))} className="flex h-auto min-w-0 items-center gap-2 rounded-none p-0 text-[12px] font-normal text-inherit hover:bg-transparent">
                                <Icon name="square-terminal" className="h-3.5 w-3.5 shrink-0" />
                                {/* Where its exit code stands beside it, the name does not say again that it ended. */}
                                <span title={saidAs(t).title} className="min-w-0 truncate font-mono">{saidAs(t, t.exited === null && endedOf(t)).name}</span>
                                {/*
                                 * An ended shell says so, with its code. `0` is an exit too: the
                                 * attribute is present for any number and absent only while
                                 * running — never a truthiness check (§5).
                                 */}
                                {t.exited === null ? null : (
                                    <span className="shrink-0 font-mono text-[11px] text-[var(--fg-4)]">exit {t.exited}</span>
                                )}
                            </Button>
                            {/* HIDE keeps the shell running (§6.5); CLOSE ends it. Two controls, two words. */}
                            <Button
                                variant="ghost"
                                size="xs"
                                labelClassName="contents"
                                type="button"
                                aria-label={`${t.suspended ? 'Resume' : 'Suspend'} the output of ${saidAs(t).name}`}
                                title={t.suspended ? `Resume — ${formatHeld(t.droppedWhileSuspended ?? 0)} held while suspended` : 'Suspend — keep the shell running, hold its output back'}
                                {...(t.suspended ? { 'data-terminal-suspended': t.id } : {})}
                                data-terminal-suspend={t.id}
                                onClick={() => setState((s) => terminalSuspended(s, t.id, !t.suspended))}
                                className="h-auto shrink-0 gap-0 rounded px-1 py-0 font-normal text-[var(--fg-4)] hover:bg-[var(--bg-3)] hover:text-[var(--fg-1)]"
                            >
                                <Icon name={t.suspended ? 'play' : 'pause'} className="h-3 w-3" />
                                {t.suspended ? <span className="ml-1 font-mono text-[10px]">{formatHeld(t.droppedWhileSuspended ?? 0)} held</span> : null}
                            </Button>
                            <Button
                                variant="ghost"
                                size="xs"
                                labelClassName="contents"
                                type="button"
                                aria-label={`Hide ${saidAs(t).name} (keeps running)`}
                                title="Hide — the shell keeps running; show it again from the hidden chip"
                                data-terminal-hide={t.id}
                                onClick={() => setState((s) => terminalHidden(s, t.id))}
                                className="h-auto shrink-0 gap-0 rounded px-1 py-0 font-normal text-[var(--fg-4)] hover:bg-[var(--bg-3)] hover:text-[var(--fg-1)]"
                            >
                                <Icon name="eye-off" className="h-3 w-3" />
                            </Button>
                            {readOnly ? null : (
                            <Button
                                variant="ghost"
                                size="xs"
                                labelClassName="contents"
                                type="button"
                                aria-label={`Close ${saidAs(t).name}`}
                                data-terminal-close={t.id}
                                onClick={() => requestClose(t.id)}
                                className="h-auto shrink-0 gap-0 rounded px-1 py-0 font-normal text-[var(--fg-4)] hover:bg-[var(--bg-3)] hover:text-[var(--fg-1)]"
                            >
                                <Icon name="x" className="h-3 w-3" />
                            </Button>
                            )}
                        </div>
                    );
                })}
                {(state.hidden ?? []).length > 0 ? (
                    <div data-terminal-hidden-list className="flex min-h-8 min-w-0 max-w-full flex-wrap items-center gap-1 border-r border-[var(--border-1)] px-2 text-[12px] text-[var(--fg-3)]">
                        <Icon name="eye-off" className="h-3 w-3" />
                        <span>{(state.hidden ?? []).length} hidden</span>
                        {(state.hidden ?? []).map((h) => (
                            <Button variant="ghost" size="xs" key={h.id} type="button" data-terminal-show={h.id} title={`Show ${saidAs(h).name}: ${saidAs(h).title}`} onClick={() => setState((s) => terminalShown(s, h.id))} labelClassName="contents" className="h-auto max-w-full rounded px-1 py-0 font-mono text-[11px] font-normal text-inherit hover:bg-[var(--bg-3)] hover:text-[var(--fg-1)]">
                                <span className="min-w-0 truncate">{saidAs(h).name}</span>
                            </Button>
                        ))}
                    </div>
                ) : null}
                {/* CODE PANES (§4.6): one file each, after the shells in the strip. */}
                {(state.codes ?? []).map((c) => {
                    const isActive = c.id === state.active;
                    return (
                        <div key={c.id} data-code-tab={c.id} data-active={isActive ? 'true' : 'false'} className={`flex min-h-8 min-w-0 max-w-full items-center gap-2 border-r border-[var(--border-1)] px-3 text-[12px] ${isActive ? 'bg-[var(--bg-0)] text-[var(--fg-1)]' : 'text-[var(--fg-3)] hover:bg-[var(--bg-2)]'}`}>
                            <Button variant="ghost" size="xs" labelClassName="contents" type="button" onClick={() => setState((s) => activate(s, c.id))} className="flex h-auto min-w-0 items-center gap-2 rounded-none p-0 text-[12px] font-normal text-inherit hover:bg-transparent">
                                <Icon name="file-code" className="h-3.5 w-3.5 shrink-0" />
                                <span title={c.path} className="min-w-0 truncate font-mono">{c.path.split('/').pop()}</span>
                            </Button>
                            <Button variant="ghost" size="xs" labelClassName="contents" type="button" aria-label={`close ${c.path}`} data-code-close={c.id} onClick={() => setState((s) => codeClosed(s, c.id))} className="h-auto shrink-0 gap-0 rounded px-1 py-0 font-normal text-[var(--fg-4)] hover:bg-[var(--bg-3)] hover:text-[var(--fg-1)]">×</Button>
                        </div>
                    );
                })}
                {/* PLUGIN PANES (§4.6): a plugin's panel, after the code panes in the strip. */}
                {(state.plugins ?? []).map((p) => {
                    const isActive = p.id === state.active;
                    const panel = pluginPanels.find((x) => x.pluginId === p.pluginId && x.id === p.panelId);
                    return (
                        <div key={p.id} data-plugin-tab={p.id} data-active={isActive ? 'true' : 'false'} className={`flex min-h-8 min-w-0 max-w-full items-center gap-2 border-r border-[var(--border-1)] px-3 text-[12px] ${isActive ? 'bg-[var(--bg-0)] text-[var(--fg-1)]' : 'text-[var(--fg-3)] hover:bg-[var(--bg-2)]'}`}>
                            <Button variant="ghost" size="xs" labelClassName="contents" type="button" onClick={() => setState((s) => activate(s, p.id))} className="flex h-auto min-w-0 items-center gap-2 rounded-none p-0 text-[12px] font-normal text-inherit hover:bg-transparent">
                                <Icon name="layout-grid" className="h-3.5 w-3.5 shrink-0" />
                                <span title={panel?.title ?? p.panelId} className="min-w-0 truncate">{panel?.title ?? p.panelId}</span>
                            </Button>
                            <Button variant="ghost" size="xs" labelClassName="contents" type="button" aria-label={`close ${panel?.title ?? p.panelId}`} data-plugin-close={p.id} onClick={() => setState((s) => pluginClosed(s, p.id))} className="h-auto shrink-0 gap-0 rounded px-1 py-0 font-normal text-[var(--fg-4)] hover:bg-[var(--bg-3)] hover:text-[var(--fg-1)]">×</Button>
                        </div>
                    );
                })}
                {readOnly ? null : (
                <Button
                    variant="ghost"
                    size="xs"
                    labelClassName="contents"
                    type="button"
                    data-terminal-add=""
                    onClick={() => { void openTerminal().catch(() => {}); }}
                    className="h-auto min-h-8 gap-1.5 rounded-none px-3 py-0 text-[12px] font-normal text-[var(--fg-3)] hover:bg-[var(--bg-2)] hover:text-[var(--fg-1)]"
                >
                    <Icon name="plus" className="h-3.5 w-3.5" />
                    terminal
                </Button>
                )}
                {files ? (
                    <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-action="add-code" title="Open a file as its own pane: pick it in the file panel, then ⧉ on its tab" onClick={() => { if (panel !== 'files') onTogglePanel?.(); }} className="h-auto min-h-8 gap-1.5 rounded-none px-3 py-0 text-[12px] font-normal text-[var(--fg-3)] hover:bg-[var(--bg-2)] hover:text-[var(--fg-1)]">
                        <Icon name="plus" className="h-3.5 w-3.5" />
                        code
                    </Button>
                ) : null}
                {pluginPanels.length > 0 ? (
                    // A menu, so react-fancy's Dropdown (Tynn #1115); Dropdown.Item takes no data-*, so each hook rides on its content.
                    <Dropdown placement="bottom-end">
                        <Dropdown.Trigger>
                            <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-action="add-plugin-pane" className="h-auto min-h-8 gap-1.5 rounded-none px-3 py-0 text-[12px] font-normal text-[var(--fg-3)] hover:bg-[var(--bg-2)] hover:text-[var(--fg-1)]"><Icon name="plus" className="h-3.5 w-3.5" />plugin</Button>
                        </Dropdown.Trigger>
                        <Dropdown.Items className="min-w-48">
                            {pluginPanels.map((p) => (
                                <Dropdown.Item key={`${p.pluginId}/${p.id}`} className="px-2 py-1 text-[12px]" onClick={() => setState((s) => pluginOpened(s, p.pluginId, p.id))}>
                                    <span data-plugin-panel={`${p.pluginId}/${p.id}`} className="flex w-full items-center gap-2">
                                        <span>{p.title}</span>
                                        <span className="ml-auto font-mono text-[11px] text-[var(--fg-4)]">{p.pluginName}</span>
                                    </span>
                                </Dropdown.Item>
                            ))}
                        </Dropdown.Items>
                    </Dropdown>
                ) : null}
            </div>
            {closing ? (
                <div data-terminal-close-confirm={closing.id} className="flex shrink-0 items-center gap-3 border-b border-[var(--warning)] bg-[var(--bg-1)] px-4 py-2 text-xs">
                    <span><span className="font-semibold">Close {saidAs(closing).name}?</span> Its shell is ended — whatever is running in it stops.</span>
                    <Button size="xs" color="red" type="button" data-action="confirm-close-terminal" onClick={() => closeTerminal(closing.id)} className="ml-auto rounded-lg px-3 py-1 text-xs">Close terminal</Button>
                    <Button size="xs" type="button" data-action="cancel-close-terminal" onClick={() => setState((s) => closeCancelled(s))} className="rounded-lg border border-[var(--border-1)] px-3 py-1 text-xs">Cancel</Button>
                </div>
            ) : null}

            {/* The terminals coming back after a window restart: re-attaching…, how many, or why not with Retry. */}
            <ReattachBanner state={reattach} onRetry={() => setReattachRun((n) => n + 1)} />

            {/* The pane. One xterm, for the active terminal; an invitation when there is none. */}
            <div className="min-h-0 flex-1 bg-[var(--bg-0)]">
                {shown.length > 0 ? (
                    <div ref={gridRef} data-layout={layout} className="relative grid h-full min-h-0 gap-px bg-[var(--border-1)]" style={{ gridTemplateColumns: template.columns, gridTemplateRows: template.rows }}>
                        {/* SPLIT HANDLES (§4.6): one between each pair of tracks; dragging writes panel_splits for this arrangement. */}
                        {handleAxis && shown.length > 1 ? handleFractions.slice(0, -1).map((_, i) => {
                            const at = handleFractions.slice(0, i + 1).reduce((a, b) => a + b, 0) * 100;
                            return handleAxis === 'columns'
                                ? <div key={i} data-split-handle={i} role="separator" aria-orientation="vertical" onPointerDown={startDrag(i, 'columns')} className="absolute inset-y-0 z-10 w-1.5 -translate-x-1/2 cursor-col-resize hover:bg-[var(--accent)]/40" style={{ left: `${at}%` }} />
                                : <div key={i} data-split-handle={i} role="separator" aria-orientation="horizontal" onPointerDown={startDrag(i, 'rows')} className="absolute inset-x-0 z-10 h-1.5 -translate-y-1/2 cursor-row-resize hover:bg-[var(--accent)]/40" style={{ top: `${at}%` }} />;
                        }) : null}
                        {shown.map((id) => {
                            const plugin = (state.plugins ?? []).find((p) => p.id === id);
                            if (plugin) {
                                const panel = pluginPanels.find((x) => x.pluginId === plugin.pluginId && x.id === plugin.panelId);
                                return (
                                    <div key={id} data-pane-slot={id} data-pane-kind="plugin" {...(id === state.active ? { 'data-pane-active': '' } : {})} className="min-h-0 min-w-0 bg-[var(--bg-0)]" onFocusCapture={() => { if (id !== state.active) setState((s) => activate(s, id)); }}>
                                        {panel ? <PluginPane panel={panel} workspace={workspace} pushWaits={withheld.includes('push')} checksHeld={withheld.includes('checks')} gitRuns={gitRuns} untrusted={Boolean(trustStep) || withheld.length > 0 || (gitRuns ?? []).length > 0} onTrust={onTrust} /> : (
                                            // ADF A6 (Tynn #450): never drawn from a panel its package no longer offers; said why, in words.
                                            <p data-plugin-pane-missing={`${plugin.pluginId}/${plugin.panelId}`} data-plugin-pane-unavailable="" className="p-3 text-[13px] text-[var(--fg-3)]">
                                                {(() => { const s = pluginPaneState(pluginPanels, pluginEntries ?? [], plugin.pluginId, plugin.panelId); return s.available ? null : s.reason; })()}
                                            </p>
                                        )}
                                    </div>
                                );
                            }
                            const code = (state.codes ?? []).find((c) => c.id === id);
                            if (code) {
                                return (
                                    <div key={id} data-pane-slot={id} data-pane-kind="code" {...(id === state.active ? { 'data-pane-active': '' } : {})} className="min-h-0 min-w-0 bg-[var(--bg-0)]" onFocusCapture={() => { if (id !== state.active) setState((s) => activate(s, id)); }}>
                                        {files ? <FilesPanelContainer workspace={workspace} files={files} pinned={false} single={code.path} onPin={() => {}} onClose={() => setState((s) => codeClosed(s, id))} onPause={onPauseAgent} onResume={onResumeAgent} /> : null}
                                    </div>
                                );
                            }
                            const t = state.terminals.find((x) => x.id === id)!;
                            return (
                                <div key={id} data-pane-slot={id} {...(id === state.active ? { 'data-pane-active': '' } : {})} className="min-h-0 min-w-0 bg-[var(--bg-0)]" onFocusCapture={() => { if (id !== state.active) setState((s) => activate(s, id)); }}>
                                    {Pane ? (
                                        <Pane
                                            key={id}
                                            paneId={id}
                                            output={state.output[id] ?? ''}
                                            outputEnd={terminalOutput(state, id).end}
                                            outputEpoch={terminalOutput(state, id).epoch}
                                            readOnly={readOnly || t.exited !== null}
                                            onData={(data) => { if (!readOnly) terminalAction(() => terminals.write(id, data), setTerminalError); }}
                                            onResize={({ cols, rows }) => {
                                                lastSize.current = { cols, rows };
                                                if (!readOnly) terminalAction(() => terminals.resize(id, cols, rows), setTerminalError);
                                            }}
                                            root={workspace.path}
                                            onOpenFile={(file) => {
                                                // Only a file INSIDE this workspace opens; one elsewhere on the machine is not Genie's to show.
                                                const target = workspaceFileOf(workspace.path, file);
                                                if (target) onOpenFile?.(target.path, target.line);
                                            }}
                                        />
                                    ) : null}
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <div data-terminal-empty="" className="flex h-full flex-col items-center justify-center gap-2 text-[13px] text-[var(--fg-3)]">
                        <p>No terminals open in {workspace.name ?? workspace.id}.</p>
                        {readOnly ? null : (
                        <Button
                            size="xs"
                            type="button"
                            data-terminal-add-empty=""
                            onClick={() => { void openTerminal().catch(() => {}); }}
                            className="rounded-md border border-[var(--border-1)] px-2.5 py-1 text-xs hover:bg-[var(--bg-2)]"
                        >
                            Open a terminal
                        </Button>
                        )}
                    </div>
                )}
            </div>
    </>);

    // THE BAR'S RIGHT END (TopBar.tsx; the owner on beta.64: one bar, tabs along the top, no wasted space): a LOCKED repo,
    // the one problem worth a chip ("I don't need all of the repos listed in the workspace header"), then the actions as icons.
    // THREE ACTIONS, NO MORE (Tynn #945; the owner, 2026-11-20: "the only icon that should be in the header of the workspace
    // dashboard is terminal, share, and garbage clean up"): Terminal, Share (drawn by the strip) and Clean up (the trash).
    // What used to sit here stays one step away: Files is its own tab (and ⌘B), Hibernate / Wake is a card on Settings.
    const barEnd = (
        <>
            {ops?.repos?.list ? lockedRepos(ops.repos.list).map((r) => {
                const chip = repoChip({ slug: r.slug, branch: r.branch ?? null, lock: r.lock ?? null });
                return (
                    <span key={r.slug} data-bar-status="" className="flex min-w-0 shrink items-center gap-1">
                        <span data-repo-chip={r.slug} data-tone={chip.tone} title={chip.label} className="flex h-6 min-w-0 items-center gap-1 whitespace-nowrap rounded-md border border-[var(--danger)] px-1.5 font-mono text-[11px] text-[var(--danger)]">
                            <Icon name="circle-alert" className="h-3 w-3 shrink-0" />
                            <span className="truncate">{chip.label}</span>
                        </span>
                        {chip.fix && !looking ? <HostButton {...workspacePress('workspace.unlock-repo', workspace.id, r.slug)} size="xs" type="button" data-action="remove-stale-lock" data-repo-slug={r.slug} run={() => ops.repos?.onRemoveLock?.(r.slug)} className="shrink-0 whitespace-nowrap rounded-md border border-[var(--border-2)] px-2 py-0.5 text-xs hover:bg-[var(--bg-2)]">{chip.fix}</HostButton> : null}
                    </span>
                );
            }) : null}
            <span data-bar-actions="" className="flex shrink-0 items-center">
                {onOpenScratchTerminal ? <HostButton action="terminal.open" of={workspace.id} during="bar" variant="ghost" size="xs" icon="square-terminal" type="button" data-action="open-scratch-terminal" run={onOpenScratchTerminal} aria-label="Terminal" title="Terminal: a throwaway one in its own window; closing the window ends it" className={BAR_ACTION} /> : null}
                {ops && !looking ? <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-action="remove-workspace" aria-label="Remove from Genie" title="Remove from Genie…" onClick={ops.onPreviewRemove} className={BAR_ACTION}><Icon name="trash-2" size="xs" /></Button> : null}
            </span>
        </>
    );

    return (
        <section data-surface="workspace" data-workspace={workspace.id} className="flex h-full min-h-0 flex-col">
            {/* THE TRUST STEP COMES FIRST ON THE PAGE, above even the bar (scripts/trust-step-cdp.mjs check 5): nothing of an
                untrusted workspace is offered before it asks. A terminal that could not open says so beside it. */}
            {terminalError ? <p role="alert" className="p-2 text-sm text-[var(--danger)]">{terminalError}</p> : null}
            {trustStep && trust ? <TrustStep step={trustStep} trust={trust} withheld={withheld} gitRuns={gitRuns} /> : null}
            {withheldWords(withheld) !== null && !(trustStep && trust) ? <WithheldLine workspaceId={workspace.id} what={withheld} gitRuns={gitRuns} onTrust={onTrust} /> : null}
            {/*
              * THE STRIP (Tynn #282): Agents, the tabs you designed, a small +, Settings — + always just before Settings,
              * Settings always last. Labelled tabs, never a shortcut-only door (§4.0). The + needs somewhere to keep a tab:
              * without the workspace's settings there is none, and a + that could not keep anything is not offered.
              */}
            <ErrorBoundary surface="Tab strip" resetKeys={[workspace.id]}>
            <WorkspaceTabs
                designed={designed}
                agents={agentTabs}
                current={{ kind: 'view', view: onScreen }}
                color={wsColor}
                canDesign={canDesign}
                hasSettings={Boolean(ops?.settings || ops?.governs || ops?.repos)}
                github={issueWatch?.linked === true}
                storage={onStorageAction !== undefined}
                tynn={issueWatch?.linked === true && tynnBoard !== undefined}
                artboardWaiting={artboardWaiting}
                // Files is the open files (`?files=`); any other tab is a view, and choosing it leaves the files (Shell).
                onView={(v) => { if (v === 'files') { if (!filesInline) onTogglePanel?.(); } else onViewChange?.(v as WorkspaceView); }}
                // Opened once it is saved: until then there is no tab to show.
                onAdd={async () => { const made = addTab(designed), answer = await ops?.settings?.onSet('workspace_tabs', serializeTabs(made.state)); if (!isNo(answer)) onViewChange?.(`tab:${made.id}`); return answer; }}
                workspaceId={workspace.id}
                onOpenAgent={(id) => onOpenAgent?.(id)}
                onShare={looking ? undefined : ops?.onShare}
                trailing={barEnd}
                path={workspace.path}
            />
            </ErrorBoundary>
            {/* EVERYTHING UNDER THE BAR is the view's body: the bar stays put whatever opens below it. */}
            <div data-view-body="" className="flex min-h-0 flex-1 flex-col">
            {ops?.asleep ? (
                <p data-asleep className="shrink-0 border-b border-[var(--border-1)] bg-[var(--bg-1)] px-5 py-2 text-xs text-[var(--fg-2)]">
                    {workspace.name ?? workspace.id} is hibernating: nothing starts here until {looking ? 'it is woken' : 'you wake it'}. It stays asleep through restarts and upgrades.
                    {looking ? null : <HostButton {...workspacePress('workspace.wake', workspace.id)} size="xs" type="button" icon="play" data-action="wake-from-banner" run={ops.onWake} className="ml-2">Wake</HostButton>}
                </p>
            ) : null}
            {notSaved !== null ? <p data-not-saved="" role="alert" className="shrink-0 border-b border-[var(--border-1)] px-5 py-2 text-xs text-[var(--danger)]">{notSaved}</p> : null}
            {ops?.lastOutcome && !(missing && ops.lastOutcome === folderNotFound(workspace.path)) ? <p data-ops-outcome className="shrink-0 border-b border-[var(--border-1)] px-5 py-2 text-xs text-[var(--fg-2)]">{ops.lastOutcome}</p> : null}
            {ops?.removePreview && !looking ? (
                <div data-remove-confirm className="shrink-0 border-b border-[var(--warning)] bg-[var(--bg-1)] px-5 py-3 text-xs">
                    <p className="font-semibold">Remove {workspace.name ?? workspace.id} from Genie?</p>
                    <p className="mt-1 text-[var(--fg-2)]">
                        Genie forgets this workspace and its {ops.agentCount} agents. The folder <span className="font-mono">{workspace.path}</span> is not touched — every file stays where it is.
                    </p>
                    <LostEdits paths={ops.unsavedFiles} />
                    <div className="mt-2 flex gap-2">
                        <HostButton {...workspacePress('workspace.remove', workspace.id)} size="xs" color="red" type="button" data-action="confirm-remove" run={ops.onConfirmRemove} className="rounded-lg px-3 py-1.5 text-xs">Remove from Genie</HostButton>
                        <Button size="xs" type="button" data-action="cancel-remove" onClick={ops.onCancelRemove} className="rounded-lg border border-[var(--border-1)] px-3 py-1.5 text-xs">Cancel</Button>
                    </div>
                </div>
            ) : null}

            {onScreen === 'settings' && missing ? (
                <section data-ws-folder-missing="" className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-[var(--border-1)] px-6 py-5 text-sm">
                    <p className="min-w-0 flex-1 basis-60 text-[var(--fg-2)]">This workspace’s folder is not there. It was at <span className="break-all font-mono text-xs">{workspace.path}</span>.</p>
                    {missing.onLocate && !looking ? <HostButton action="workspace.locate" of={workspace.id} type="button" size="sm" icon="triangle-alert" data-action="locate-folder" className="shrink-0 whitespace-nowrap" run={missing.onLocate}>Locate folder</HostButton> : null}
                </section>
            ) : null}
            {/* THE SETTINGS, READ AND OFF, for one that may only look (Tynn #1265); Hosting's doors stay: they open what can be read. */}
            {settingsShown && ops ? <OnlyLookLine className="px-6 pt-4" /> : null}
            <LookOff>
            {settingsShown && ops?.settings ? (
                <section data-workspace-settings data-ws-card="general" className="flex flex-col gap-2 border-b border-[var(--border-1)] px-6 py-4 text-sm">
                    <div className="flex items-center gap-3">
                        <h2 className="text-sm font-semibold">General</h2>
                        <span className="text-[var(--fg-4)]">these apply to {workspace.name ?? workspace.id} only; an override replaces the workstation value</span>
                    </div>
                    {ops.settings.values === null ? (
                        <div data-ws-settings-skeleton className="mt-2 flex flex-col gap-1">
                            <div className="h-3 w-1/3 animate-pulse rounded bg-[var(--bg-2)]" />
                            <div className="h-3 w-1/4 animate-pulse rounded bg-[var(--bg-2)]" />
                        </div>
                    ) : (
                        <ul className="mt-1 divide-y divide-[var(--border-1)]">
                            {/* First, where a person looks (Tynn #1062: the owner could not find the Fancy Dev Kit switch). */}
                            {ops.mcp ? (
                                <li data-ws-mcp="" className="py-2">
                                    <McpServerSwitches workspace rows={ops.mcp.rows} agentName={name} onSet={ops.mcp.onSet} />
                                </li>
                            ) : null}
                            {ops.color ? (
                                <li data-ws-color="" className={`${SETTING_ROW} gap-x-3 py-1.5`}>
                                    <div className={SETTING_WORDS}>
                                        <div className="font-medium">Colour</div>
                                        <div className="text-[var(--fg-3)]">Marks this workspace and its agents everywhere. Saved in project.json.</div>
                                    </div>
                                    <div data-setting-control="" className="ml-auto flex max-w-full shrink-0 items-center justify-end gap-2">
                                        <HostChoice {...saving('colour')} value={ops.color.current ?? ''} run={(v) => ops.color!.onSet(v)}>{({ change, busy }) => <WorkspaceColorPicker current={ops.color!.current} busy={busy} onSet={change} />}</HostChoice>
                                    </div>
                                </li>
                            ) : null}
                            {ops.defaultAgent ? (
                                <li data-ws-default-agent="" className={`${SETTING_ROW} gap-x-3 py-1.5`}>
                                    <div className={SETTING_WORDS}>
                                        <div className="font-medium">Default agent</div>
                                        <div className="text-[var(--fg-3)]">The agent here that an action uses when it names none, and the one that hears GitHub by default.</div>
                                    </div>
                                    <div data-setting-control="" className={SETTING_CONTROL}>
                                        {/* The first or only agent IS the default (Tynn #1015): one of the agents, never "None" while there are any. */}
                                        {((value: string) => <HostChoice {...saving('default agent')} value={value} run={(v) => ops.defaultAgent!.onSet(v === '' ? null : v)}>{({ change, busy }) => <Select data-default-agent="" aria-label="Default agent" list={ops.defaultAgent!.agents.length > 0 ? ops.defaultAgent!.agents.map((a) => ({ value: a.id, label: a.name })) : [{ value: '', label: 'None' }]} value={value} disabled={busy} onValueChange={change} />}</HostChoice>)(ops.defaultAgent.current ?? ops.defaultAgent.agents[0]?.id ?? '')}
                                    </div>
                                </li>
                            ) : null}
                            {SETTINGS.filter((def) => def.scope === 'workspace' && !def.hidden).map((def) => {
                                const values = ops.settings!.values!;
                                const value = values[def.key] ?? def.default;
                                const overridden = ops.settings!.overridden.includes(def.key);
                                return (
                                    <li key={def.key} data-ws-setting={def.key} {...(overridden ? { 'data-ws-overridden': def.key } : {})} className={`${SETTING_ROW} gap-x-3 py-1.5`}>
                                        <div className={SETTING_WORDS}>
                                            <div className="font-medium">{def.label}</div>
                                            <div className="text-[var(--fg-3)]">{def.description}</div>
                                        </div>
                                        <div data-setting-control="" className={SETTING_CONTROL}>
                                        {def.type === 'boolean' ? (
                                            <HostChoice {...saving(def.key)} value={value === true} run={(on) => ops.settings!.onSet(def.key, on)}>{({ change, busy }) => <Switch checked={value === true} disabled={busy} onCheckedChange={change} aria-label={def.label} />}</HostChoice>
                                        ) : def.type === 'enum' ? (
                                            <HostChoice {...saving(def.key)} value={String(value)} run={(v) => ops.settings!.onSet(def.key, v)}>{({ change, busy }) => <Select value={String(value)} disabled={busy} list={def.options.map((o) => ({ value: o, label: def.optionLabels?.[o] ?? o }))} onValueChange={change} aria-label={def.label} />}</HostChoice>
                                        ) : (
                                            <input type="text" defaultValue={String(value)} onBlur={(e) => keep(def.key, e.target.value)} className="w-full min-w-0 rounded-md border border-[var(--border-1)] bg-transparent px-2 py-0.5" />
                                        )}
                                        {overridden ? <HostButton {...saving(def.key)} during="reset" size="xs" type="button" data-action="ws-setting-reset" data-ws-key={def.key} run={() => ops.settings!.onReset(def.key)} className="rounded-md border border-[var(--border-1)] px-2 py-0.5 hover:bg-[var(--bg-2)]" title="Drop this workspace's override; the workstation value applies again">reset</HostButton> : null}
                                        </div>
                                    </li>
                                );
                            })}
                            <li><ToolsSettingLine agents={rows.filter((a) => a.workspaceId === workspace.id)} /></li>
                        </ul>
                    )}
                </section>
            ) : null}
            {settingsShown && ops?.agentRoster ? (
                <section data-ws-card="agents" className="flex flex-col gap-2 border-b border-[var(--border-1)] px-6 py-4 text-sm">
                    <div className="flex items-center gap-3">
                        <h2 className="text-sm font-semibold">Agents</h2>
                        <span className="text-[var(--fg-4)]">Mount one to have it on this computer.</span>
                    </div>
                    <AgentRosterView {...ops.agentRoster} {...(onAddAgent ? { onAddAgent } : {})} />
                </section>
            ) : null}
            {settingsShown && ops?.appInbox ? (
                <section data-ws-card="app-inbox" className="flex flex-col gap-2 border-b border-[var(--border-1)] px-6 py-4 text-sm">
                    <div className="flex items-center gap-3">
                        <h2 className="text-sm font-semibold">Apps and scripts</h2>
                        <span className="text-[var(--fg-4)]">what may report to the agents of {workspace.name ?? workspace.id}: its sites, background processes and script keys</span>
                    </div>
                    <AppInboxCard {...ops.appInbox} />
                </section>
            ) : null}
            </LookOff>
            {settingsShown && onOpenRuntime ? (
                <section data-ws-card="hosting" className="flex flex-col gap-2 border-b border-[var(--border-1)] px-6 py-4 text-sm">
                    <div>
                        <h2 className="text-sm font-semibold">Hosting</h2>
                        <p className="text-xs text-[var(--fg-3)]">{sitesOnly ? `The sites of ${workspace.name ?? workspace.id}.` : `What keeps running for ${workspace.name ?? workspace.id}: its background processes and its sites.`}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        {sitesOnly ? null : <Button type="button" size="sm" data-action="ws-open-processes" onClick={() => onOpenRuntime('processes')}>Background processes</Button>}
                        <Button type="button" size="sm" data-action="ws-open-sites" onClick={() => onOpenRuntime('sites')}>Sites</Button>
                    </div>
                </section>
            ) : null}
            <LookOff>
            {settingsShown && ops?.repos ? (
                <section data-repos data-ws-card="repos" className="flex flex-col gap-2 border-b border-[var(--border-1)] px-6 py-4 text-sm">
                    <div className="flex items-center gap-3">
                        <h2 className="text-sm font-semibold">Repos</h2>
                        <span className="text-[var(--fg-4)]">the envelope's repositories; the host repo is the envelope itself</span>
                    </div>
                    {ops.repos.list === null ? (
                        <div data-repos-skeleton className="mt-2 flex flex-col gap-1">
                            <div className="h-3 w-1/3 animate-pulse rounded bg-[var(--bg-2)]" />
                            <div className="h-3 w-1/2 animate-pulse rounded bg-[var(--bg-2)]" />
                        </div>
                    ) : (
                        <ul className="mt-1 divide-y divide-[var(--border-1)]">
                            {ops.repos.list.map((r) => (
                                <li key={r.slug} data-repo={r.slug} {...(r.host ? { 'data-repo-host': '' } : {})} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1">
                                    <span className="font-medium">{r.slug}</span>
                                    <span className="min-w-0 break-all font-mono text-[11px] text-[var(--fg-4)]">{r.path}</span>
                                    {r.host ? <span className="rounded bg-[var(--bg-2)] px-1 text-[10px] uppercase tracking-wide text-[var(--fg-3)]">host</span> : null}
                                    <span className="ml-auto flex shrink-0 items-center gap-3">
                                        <Button size="xs" type="button" data-action="open-repo" onClick={() => ops.repos!.onOpen(r.path)} className="rounded-md border border-[var(--border-1)] px-2 py-0.5 hover:bg-[var(--bg-2)]">Open</Button>
                                        {!r.host ? <HostButton {...workspacePress('workspace.remove-repo', workspace.id, r.slug)} size="xs" type="button" data-action="remove-repo" data-repo-slug={r.slug} run={() => ops.repos!.onRemove(r.slug)} className="rounded-md border border-[var(--border-1)] px-2 py-0.5 hover:bg-[var(--bg-2)]">Remove</HostButton> : null}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                    <AddRepoForm root={workspace.path} onAdd={ops.repos.onAdd} />
                </section>
            ) : null}
            {/* Also with its folder gone: it reads and writes nothing there, and a person must be able to put the workspace away. */}
            {onScreen === 'settings' && ops ? <HibernateCard workspaceId={workspace.id} asleep={ops.asleep} onHibernate={ops.onHibernate} onWake={ops.onWake} /> : null}
            {settingsShown && ops?.move ? <MoveWorkspaceCard workspaceId={workspace.id} workspaceName={workspace.name ?? workspace.id} path={workspace.path} ops={ops.move} /> : null}
            {settingsShown && onUntrust && !trustStep ? <UntrustCard workspaceId={workspace.id} onUntrust={onUntrust} /> : null}
            {settingsShown && ops?.agentFiles ? (
                <AgentFilesCard {...ops.agentFiles} workspaceId={workspace.id} trust={trust} held={trustStep ? FILES_HOLD_WORDS.untrusted : ops.asleep ? FILES_HOLD_WORDS.asleep : null} />
            ) : null}
            {settingsShown && ops?.governs ? (
                <section data-governs data-ws-card="governs" className="flex flex-col gap-2 border-b border-[var(--border-1)] px-6 py-4 text-sm">
                    <div className="flex items-center gap-3">
                        <h2 className="text-sm font-semibold">Governs</h2>
                        <span className="text-[var(--fg-4)]">An ops project governs other workspaces: they sit under it in the rail and the Dashboard, and its agents reach theirs as if from inside. Nothing is written into their folders.</span>
                    </div>
                    {ops.governs.candidates.length === 0 ? (
                        <p className="mt-1 text-[var(--fg-3)]">No other workspaces to govern.</p>
                    ) : (
                        // The list is saved whole, so one change at a time.
                        <HostChoice {...saving('governs')} value={[...ops.governs.children]} run={(ids) => ops.governs!.onSet(ids)}>{({ change, busy }) => (
                        <ul className="mt-1 flex flex-wrap gap-3">
                            {ops.governs!.candidates.map((c) => {
                                const on = ops.governs!.children.includes(c.id);
                                return (
                                    <li key={c.id}>
                                        <label className="flex items-center gap-1.5">
                                            <input type="checkbox" data-govern-child={c.id} checked={on} disabled={busy} onChange={(e) => change(withOne(ops.governs!.children, c.id, e.target.checked))} />
                                            <span>{c.name ?? c.id}</span>
                                        </label>
                                    </li>
                                );
                            })}
                        </ul>
                        )}</HostChoice>
                    )}
                </section>
            ) : null}
            </LookOff>
            {panel === 'files' && files && !filesPinned && filesPopped ? (
                <div data-files-popped={workspace.id} className="flex shrink-0 items-center gap-3 border-b border-[var(--border-1)] px-3 py-2 text-xs text-[var(--fg-3)]">
                    {/* THE POPPED-OUT BAR (the board): `external-link` · "<name> files are open in their own window." · the window's route in mono · `Bring back` (primary). */}
                    <Icon name="external-link" size="xs" />
                    {filesWaiting ? <span data-files-waiting="" role="status" className="text-[var(--warning)]">{waitingWords(filesWaiting)}</span> : <span>{workspace.name} files are open in their own window.</span>}
                    <span data-files-window-route="" className="font-mono text-[11px] text-[var(--fg-4)]">{`genie://files/${workspace.id}`}</span>
                    {/* A second pop-out of a window already open FOCUSES it (`FilesWindows.popOut` re-opens the route): that is the board's `Focus window`. */}
                    {onPopOutFiles ? <HostButton action="files.window" of={workspace.id} during="bar" size="xs" type="button" data-action="focus-files-window" run={() => onPopOutFiles()} className="rounded-md border border-[var(--border-1)] px-2 py-0.5 hover:bg-[var(--bg-2)]">Focus window</HostButton> : null}
                    <HostButton action="files.bring-back" of={workspace.id} size="xs" color="blue" type="button" data-action="bring-back-files" run={() => onBringBackFiles?.()} className="rounded-md px-2 py-0.5">Bring back</HostButton>
                </div>
            ) : null}
            {/* FILES — ITS OWN TAB (beta.35 #41; the owner: the panel docked beside the dashboard was "garbage"): the tree
                and the editor take the whole tab, and nothing else is drawn beside them. */}
            {filesInline && files ? (
                <div data-workspace-body="files" className="flex min-h-0 min-w-0 flex-1">
                    <ErrorBoundary surface="Files" resetKeys={[workspace.id]}><FilesPanelContainer workspace={workspace} files={files} pinned={false} onPin={onPinFiles} onClose={() => onTogglePanel?.()} onPopOut={onPopOutFiles} onPause={onPauseAgent} onResume={onResumeAgent} routeFile={filesFile} routeLine={filesLine} routeLineAsked={filesLineAsked} routeFilter={filesFilter} onRouteChange={onFilesRoute} /></ErrorBoundary>
                </div>
            ) : null}
            {/* HOME — the workspace dashboard. */}
            {onScreen === 'home' ? (
                <div data-workspace-body="home" className="flex min-h-0 flex-1">
                    <ErrorBoundary surface="Workspace dashboard" resetKeys={[workspace.id]}><WorkspaceDashboard name={label} workspaceId={workspace.id} root={workspace.path} view={dashboard} onOpenAgent={(id) => onOpenAgent?.(id)} onOpenDeckItem={onOpenDeckItem} questions={questions} onAddAgent={addHere} {...(onSaveToRepo ? { onSaveToRepo } : {})} offers={offers} onStartAgent={onStartAgent} /></ErrorBoundary>
                </div>
            ) : null}
            {/* THE ARTBOARD — ITS OWN TAB, BESIDE FILES (Tynn #739): what agents made, every version and verdict kept; a link opens it on one item. */}
            {onScreen === 'artboard' ? (
                <div data-workspace-body="artboard" className="flex min-h-0 flex-1 flex-col">
                    <ErrorBoundary surface="ArtBoard" resetKeys={[workspace.id]}>
                        {pluginPanels.some((pp) => pp.pluginId === 'ai.genie.artboard')
                            ? <ArtBoardPanel workspaceId={workspace.id} artboard={panelHost.artboard} files={panelHost.files} focusId={artboardItem} />
                            : <p className="p-4 text-[13px] text-[var(--fg-3)]">The ArtBoard plugin is not enabled in this workspace. Switch it on in Settings, Plugins, to see what agents post.</p>}
                    </ErrorBoundary>
                </div>
            ) : null}
            <TerminalWaitLines items={waitsHere} nameOf={(id) => { const t = everyTerminal.find((one) => one.id === id); return t ? saidAs(t).name : null; }} onAnswer={readOnly ? undefined : onAnswerTerminal} refusal={answerRefusal} />
            {onScreen === 'terminals' ? <ErrorBoundary surface="Terminals" resetKeys={[workspace.id]}>{terminalsBody}</ErrorBoundary> : null}
            {/* GITHUB, THROUGH ISSUEWATCH (Tynn #806): what is open and what happened, for a workspace linked to Tynn. */}
            {onScreen === 'storage' && onStorageAction ? <div data-workspace-body="storage" className="min-h-0 flex-1 overflow-auto"><ErrorBoundary surface="Storage" resetKeys={[workspace.id]}><StoragePanel workspaceId={workspace.id} view={storage} onAction={onStorageAction} /></ErrorBoundary></div> : null}
            {onScreen === 'github' && issueWatch ? <div data-workspace-body="github" className="min-h-0 flex-1 overflow-auto"><ErrorBoundary surface="GitHub" resetKeys={[workspace.id]}><IssueWatchPanel view={issueWatch} ownersOnly={typeof tynnClosed === 'string'} {...(onRefreshIssueWatch ? { onRefresh: onRefreshIssueWatch } : {})} {...(onSetIssueWatchRepo ? { onSetRepo: onSetIssueWatchRepo } : {})} /></ErrorBoundary></div> : null}
            {/* THE TYNN TAB (genie#1295): the linked project's workspace (its pages, the board among them), natively — no user menu, no project picker. */}
            {/* DEPLOYMENT (Tynn #883): kept by the Shell, as the next one. */}
            {onScreen === 'deployment' ? <div data-workspace-body="deployment" className="flex min-h-0 flex-1 flex-col">{deployment}</div> : null}
            {/* A window that may only look reads all of it, and is told why it cannot change it (Tynn #1265, #1832). */}
            {onScreen === 'tynn' && tynnBoard && issueWatch?.linked === true ? <div data-workspace-body="tynn" className="flex min-h-0 flex-1 overflow-auto"><ErrorBoundary surface="Tynn" resetKeys={[workspace.id]}><div className="flex min-h-0 min-w-0 flex-1 flex-col"><OnlyLookLine className="shrink-0 border-b border-[var(--border-1)] px-3 py-2" /><TynnTab workspaceId={workspace.id} host={tynnBoard} issues={tynnIssues} updates={tynnUpdates} /></div></ErrorBoundary></div> : null}
            {notHere !== null ? (
                <div data-view-missing={view} role="status" className="flex flex-1 flex-col items-center justify-center gap-2 p-5 text-center text-[13px] text-[var(--fg-3)]">
                    <p>{notHere}</p>
                    <Button size="xs" type="button" onClick={() => onViewChange?.('home')} className="rounded-md border border-[var(--border-1)] px-2 py-1 text-xs hover:bg-[var(--bg-2)]">Back to the dashboard</Button>
                </div>
            ) : null}
            {/* COMPLIANCE (Tynn #1290): the Shell's, which keeps the person's place in it (kept-tabs.tsx). */}
            {onScreen === 'compliance' ? <div data-workspace-body="compliance" className="flex min-h-0 flex-1 flex-col">{compliance}</div> : null}
            {/* A TAB YOU DESIGNED (Tynn #282): its grid of panels, designed in place. */}
            {onScreen.startsWith('tab:') ? (() => {
                const tab = designed.tabs.find((t) => `tab:${t.id}` === view);
                if (!tab) {
                    if (goneFrom) return null;
                    return (
                        <div data-designed-tab-missing="" className="flex flex-1 flex-col items-center justify-center gap-2 text-[13px] text-[var(--fg-3)]">
                            <p>This tab is not in {label} any more.</p>
                            <Button size="xs" type="button" onClick={() => onViewChange?.('home')} className="rounded-md border border-[var(--border-1)] px-2 py-1 text-xs hover:bg-[var(--bg-2)]">Back to the dashboard</Button>
                        </div>
                    );
                }
                return (
                    <ErrorBoundary surface={tab.name || 'This tab'} resetKeys={[tab.id]}>
                    <DesignedTab
                        tab={tab}
                        tabs={designed}
                        looking={looking}
                        press={saving('workspace_tabs')}
                        onSave={async (next, removed) => {
                            if (removed) setLeavingTab(tab.id);
                            let saved = false;
                            try { const answer = await ops?.settings?.onSet('workspace_tabs', serializeTabs(next)); saved = !isNo(answer); return answer; } finally {
                                // Left at the yes: once it is off the list its address is no page, and the window would go to Genie's own Dashboard.
                                if (removed) { setLeavingTab(null); if (saved && viewNow.current === `tab:${tab.id}`) onViewChange?.('home'); }
                            }
                        }}
                        nameOf={(p) => (p.kind === 'terminal' ? headOf(p.ref) : null)}
                        renderPanel={(p) => {
                            // A TERMINAL PANEL IS ONE TERMINAL (beta.33 item 9): the one its cell names, filling the cell.
                            if (p.kind === 'terminal') {
                                const at = tab.cells.indexOf(p);
                                const held = p.ref === null ? null : [...state.terminals, ...(state.hidden ?? [])].find((t) => t.id === p.ref) ?? null;
                                return (
                                    <TerminalCell
                                        terminalId={p.ref}
                                        terminal={held}
                                        output={p.ref === null ? '' : state.output[p.ref] ?? ''}
                                        {...(p.ref === null ? {} : { outputEnd: terminalOutput(state, p.ref).end, outputEpoch: terminalOutput(state, p.ref).epoch })}
                                        Pane={Pane}
                                        root={workspace.path}
                                        readOnly={readOnly}
                                        onData={(id, data) => { if (!readOnly) terminalAction(() => terminals.write(id, data), setTerminalError); }}
                                        onResize={(id, { cols, rows }) => { lastSize.current = { cols, rows }; if (!readOnly) terminalAction(() => terminals.resize(id, cols, rows), setTerminalError); }}
                                        onOpenFile={(file) => { const target = workspaceFileOf(workspace.path, file); if (target) onOpenFile?.(target.path, target.line); }}
                                        onStart={readOnly ? undefined : () => { if (at >= 0) void openTerminal().then((id) => placeTerminal(tab.id, at, id)).catch(() => {}); }}
                                    />
                                );
                            }
                            if (p.kind === 'files') return files ? <FilesPanelContainer workspace={workspace} files={files} pinned={false} onPin={onPinFiles} onClose={() => {}} onPause={onPauseAgent} onResume={onResumeAgent} /> : <p className="p-4 text-[12px] text-[var(--fg-3)]">This window has no file host.</p>;
                            if (p.kind === 'widget') return <WorkspaceDashboard name={label} workspaceId={workspace.id} root={workspace.path} view={dashboard} onOpenAgent={(id) => onOpenAgent?.(id)} onOpenDeckItem={onOpenDeckItem} questions={questions} onAddAgent={addHere} {...(onSaveToRepo ? { onSaveToRepo } : {})} offers={offers} onStartAgent={onStartAgent} />;
                            if (p.kind === 'artboard') {
                                const board = pluginPanels.find((pp) => pp.pluginId.includes('artboard'));
                                return board ? <PluginPane panel={board} workspace={workspace} /> : <p className="p-4 text-[12px] text-[var(--fg-3)]">The ArtBoard plugin is not enabled in this workspace.</p>;
                            }
                            const at = tab.cells.indexOf(p);
                            const live = sitePanels && at >= 0 ? {
                                panelKey: panelKey(workspace.id, tab.id, at),
                                onBounds: (key: string, host: string, bounds: Bounds, moved: boolean) => { const layer = siteWebviewLayerFor(sitePanels); if (moved) layer.move(key, bounds); else void layer.show(key, host, bounds); },
                                onHide: (key: string) => { siteWebviewLayerFor(sitePanels).hide(key); },
                                onReload: (key: string) => { siteWebviewLayerFor(sitePanels).reload(key); },
                                onBack: (key: string) => { siteWebviewLayerFor(sitePanels).back(key); },
                                onForward: (key: string) => { siteWebviewLayerFor(sitePanels).forward(key); },
                                onState: (key: string, listener: (state: { canGoBack: boolean; canGoForward: boolean; loading: boolean }) => void) => siteWebviewLayerFor(sitePanels).onState(key, listener),
                                onOpenInWindow: (host: string) => popOutOf(siteWebviewLayerFor(sitePanels), panelKey(workspace.id, tab.id, at), () => sitePanels.popOut(panelKey(workspace.id, tab.id, at), host)),
                                popped: siteWebviewLayerFor(sitePanels).isPopped(panelKey(workspace.id, tab.id, at)),
                                onPopBack: (key: string) => popBackInto(siteWebviewLayerFor(sitePanels), key, () => sitePanels.popBack(key)),
                                onRefused: (key: string, listener: (why: { readonly error: string; readonly locked?: boolean } | null) => void) => siteWebviewLayerFor(sitePanels).onRefused(key, listener),
                                onRestart: () => { void sitePanels.restart(); },
                                onPopped: (key: string, listener: (out: boolean) => void) => siteWebviewLayerFor(sitePanels).onPopped(key, listener),
                                ...(onOpenSiteInYourBrowser ? { onOpenInYourBrowser: (host: string) => onOpenSiteInYourBrowser(host, siteWebviewLayerFor(sitePanels).pageOf(panelKey(workspace.id, tab.id, at)) ?? undefined) } : {}),
                                ...(yoursOf && p.ref !== null ? { yours: yoursOf(p.ref) } : {}),
                            } : undefined;
                            return <SitePanel host={p.ref} live={live} onPick={(host) => (at >= 0 ? saveTabs(placePanel(designed, tab.id, at, { kind: 'site', ref: host })) : undefined)} />;
                        }}
                    />
                    </ErrorBoundary>
                );
            })() : null}
            </div>
        </section>
    );
}

/** The list with this one on it, or without it. */
const withOne = (list: readonly string[], id: string, on: boolean): string[] => (on ? [...list, id] : list.filter((other) => other !== id));

/**
 * HIBERNATE, ON SETTINGS (Tynn #945). It left the bar (the owner, 2026-11-20: the bar is Terminal, Share and Clean up), and
 * sits here with what it does said in full: every agent is asked for a handoff, then everything here stops until woken.
 * Asleep, the same card wakes it (and the asleep banner offers Wake on every view).
 */
function HibernateCard({ workspaceId, asleep, onHibernate, onWake }: { workspaceId: string; asleep: boolean; onHibernate: () => unknown; onWake: () => unknown }) {
    return (
        <section data-ws-card="hibernate" className="flex items-center gap-3 border-b border-[var(--border-1)] px-6 py-4 text-sm">
            <h2 className="text-sm font-semibold">{asleep ? 'Hibernating' : 'Hibernate'}</h2>
            <span className="text-[var(--fg-4)]">{asleep ? 'Nothing starts here until you wake it. Waking starts its agents and services again.' : 'Ask every agent here for a handoff, then stop everything; nothing starts again until you wake it, through restarts and upgrades too.'}</span>
            <span className="ml-auto" />
            {asleep
                ? <HostButton {...workspacePress('workspace.wake', workspaceId)} data-action="wake" size="sm" icon="play" run={onWake}>Wake</HostButton>
                : <HostButton {...workspacePress('workspace.hibernate', workspaceId)} data-action="hibernate" size="sm" icon="moon" run={onHibernate}>Hibernate</HostButton>}
        </section>
    );
}

/**
 * TRUSTED, AND THE WAY TO END IT (Tynn #618; the owner's ruling, 2026-11-11). A workspace stays trusted whatever it adds or
 * changes; this is the one thing that ends it. Progress while it is asked, and why with Retry when it could not be done;
 * success is this card going away and the trust step taking its place.
 */
function UntrustCard({ workspaceId, onUntrust }: { workspaceId: string; onUntrust: () => Promise<unknown> }) {
    const [phase, setPhase] = useState<'idle' | 'pending' | { readonly failed: string }>('idle');
    const press = (): void => {
        if (phase === 'pending') return;
        setPhase('pending');
        void Promise.resolve().then(onUntrust).then(
            (outcome) => {
                const refused = typeof outcome === 'object' && outcome !== null && 'ok' in outcome && outcome.ok === false && 'reason' in outcome ? String(outcome.reason) : null;
                setPhase(refused === null ? 'idle' : { failed: refused });
            },
            (error: unknown) => { setPhase({ failed: error instanceof Error ? error.message : String(error) }); },
        );
    };
    return (
        <section data-ws-trust={workspaceId} data-ws-card="trust" className="flex flex-col gap-2 border-b border-[var(--border-1)] px-6 py-4 text-sm">
            <div className="flex items-center gap-3">
                <h2 className="text-sm font-semibold">Trusted</h2>
                <span className="text-[var(--fg-4)]">Agents here run without asking, its sites and services start, and Genie’s tools load. It stays trusted, whatever it adds or changes, until you untrust it.</span>
                <span className="ml-auto" />
                <Button data-action="ws-untrust" size="sm" loading={phase === 'pending'} disabled={phase === 'pending'} onClick={press}>Untrust</Button>
            </div>
            {typeof phase === 'object' ? (
                <p data-ws-untrust-failed="" role="alert" className="flex flex-wrap items-center gap-2 text-[var(--danger)]">
                    <span>Couldn’t untrust it: {phase.failed}</span>
                    <Button data-action="ws-untrust-retry" size="xs" icon="rotate-ccw" onClick={press}>Retry</Button>
                </p>
            ) : null}
        </section>
    );
}
