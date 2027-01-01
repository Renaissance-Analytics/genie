import { HostButton, NO_ANSWER_MS, type HostAsk } from './HostButton.js';
import { HostChoice, isNo } from './HostChoice.js';
import { HostItem, HostMenu } from './HostMenu.js';
import { RemoveAgentForm } from './RemoveAgentForm.js';
import { accountLine, MOVE_NOW_TITLE } from '../../core/account-move.js';
import { formatRoute } from '../../core/route.js';
import type { OutputStream } from '../../core/terminal-output-stream.js';
import { outputViewObserver } from '../terminal-output-view.js';
import { terminalAction, watchTerminal } from '../local-terminal-client.js';
import { countRender } from '../render-count.js';
import { stableView } from '../stable-view.js';
import { providerLogin } from '../../core/provider-login.js';
import { headroomLine, headroomTitle, headroomOf } from '../../core/headroom.js';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { MoveFreshConfirm } from './MoveFreshConfirm.js';
import type { ToolOutputReply } from '../../core/tool-row-bound.js';
import { activityBars, outputHistogram, outputTotalLabel, activityLedger, lastOutputLabel, type TakeOverProbe } from '../../core/observed.js';
import { contextNote, diffHeader, headerActions, turnNamed, personaView, planSteps, processEnded, railMode, railSummary, tabNote } from '../../core/agent-view.js';
import { agentIndex, type IndexLive } from '../../core/agent-index.js';
import { agentColumns, barFolds } from '../../core/agent-columns.js';
import { readIndexCollapsed, turnNumbers, writeIndexCollapsed } from '../../core/index-column.js';
import type { McpRow } from '../../core/agent-mcp.js';
import type { CodexNotUsed, CodexPutBack } from '../../core/codex-not-used.js';
import { McpServerSwitches, SkillsAndCommands } from './AgentSkills.js';
import { AppMcpServers, type AppMcpProps } from './AppMcpServers.js';
import { AppWakeCapControl } from './AppWakeCapControl.js';
import { FidelityDot } from './Dashboard.js';
import { Flash } from './Flash.js';
import { BAR_ACTION, BAR_SQUARE, TopBar } from './TopBar.js';
import { ErrorBoundary } from './ErrorBoundary.js';
import type { WorkspaceTabsProps } from './WorkspaceTabs.js';
import { AgentPageTabs } from '../agent-tabs-context.js';
import { GitReadProblem } from './GitReadProblem.js';
import { ProviderLogo, providerName } from './ProviderLogo.js';
import type { TerminalPaneProps } from './TerminalPane.js';
import { ProviderProgramChoice, ProviderStartRefusal, type ProviderProgramChosen } from './ProviderProgramChoice.js';
import { StartHeld, type HeldRetry } from './StartHeld.js';
import { Button, Checkbox, Dropdown, Icon, Select, Switch, Tabs } from '@particle-academy/react-fancy';
import { accessChoice, accessFor, toggleChosen, type AccessChoice } from '../../core/agent-access.js';
import { ACP_PROVIDERS } from '../../core/engine.js';
import { agentChanges } from '../../core/agent-changes.js';
import { IW_DELIVERIES, type IssueWatchPrefs, type IssueWatchSetting, type IwDelivery } from '../../core/issue-watch.js';
import { agentShells } from '../../core/agent-shells.js';
import { ShellsPanel } from './ShellsPanel.js';
import { HelperWorkHead, useHelperWork } from './ChatHelpers.js';
import { PlanColumn } from './PlanColumn.js';
import type { GenieBridge } from '../bridge.js';
import { FilePath } from './FilePath.js';
import { FilesPanelContainer } from './FilesPanelContainer.js';
import { agentOpsMenu } from '../../core/agent-ops-menu.js';
import { controlOutcome, issueWatchGroups, removeControls, runControls, settingsSectionShown, settingsSections, type SettingsControl, type SettingsSection } from '../../core/agent-settings-view.js';
import { isOsAgent, OS_AGENT_POLICY_NOTE } from '../../core/os-agent.js';
import { TurnStop } from './TurnStop.js';
import { useSilentCall } from './SilentCall.js';
import type { DeletePlan, ProviderSwitchState } from '../../core/agent-ops.js';
import type { Diagnosis, Repair } from '../../core/workspace-model.js';
import { approvalPlacement, approvalPolicySentence, budgetFor, parkedDivider, planFor, statePill, tabsFor } from '../../core/agent-view.js';
import { ApprovalCard, ApprovalMarker } from './ApprovalCard.js';
import { LookOff, OnlyLookLine, useOnlyLook } from '../only-look.js';
import { comingStatus, type Fidelity } from '../../core/dashboard-view.js';
import { stopAndSee } from '../stop-agent.js';
import type { ComingAgent } from '../../core/restore-states.js';
import { inspectorFor } from '../../core/inspector.js';
import type { LiveSession } from '../../core/roster.js';
import type { AgentPermissions } from '../../core/identity.js';
import { chosenModel, modelLabel, type ModelChoices } from '../../core/provider-models.js';
import type { AgentTab } from '../../core/route.js';
import type { StreamFilter, TimedEvent } from '../../core/stream-view.js';
import { Inspector } from './Inspector.js';
import { Lanes } from './Lanes.js';
import { ChipsRow } from './ChipsRow.js';
import { AgentPulse } from './AgentPulse.js';
import { activityChips } from '../../core/session-timeline.js';
import { nextEditAfter, rowsInRange, type TimeRange } from '../../core/lanes.js';
import { comingBack, findRows, ledgerRow, visibleRows } from '../../core/stream-view.js';
import { toolEditPathIn } from '../../core/revert-edit.js';
import { revertAt } from '../revert-at.js';
import type { RepoCommit } from '../../core/commits.js';
import { ApprovalHoldContext } from '../approval-hold.js';
import { agentViewAction, approvalChoice, inspectorOnEnter, isTypingTarget, stepRow, toggleThoughts } from '../../core/keys.js';
import { useStreamPrep } from '../use-stream-prep.js';
import { useCallsNow } from '../use-calls-now.js';
import { Stream } from './Stream.js';
import type { StreamMarkup } from './StreamRow.js';
import type { ChatRefs } from '../../core/chat-markup.js';
import { nameAt, openFileRoute } from '../../core/files-panel.js';
import { TurnCards } from './TurnCards.js';
import { CopyAnnounce, copyWords, useCopyText } from './CopyText.js';
import { turnCards } from '../../core/turn-cards.js';
import type { StreamLayout } from '../../core/route.js';
import { costWords } from '../../core/cost-words.js';
import { ProviderQuote } from './ProviderQuote.js';
import { ChatNotSaved } from './ChatNotSaved.js';
import { StartFailureCard, type StartFixAnswer } from './StartFailureCard.js';
import { TynnKeyStrip } from './TynnKeyStrip.js';
import { TynnSyncMark, TynnSyncStrip, type SettleSync } from './TynnSync.js';
import type { AgentSyncView } from '../../core/agent-sync-state.js';
import type { RenewTynnKeyAnswer, TynnKeyState } from '../../core/tynn-key-state.js';
import type { SaveAnswer } from '../../core/not-saved.js';
import type { StartFix } from '../../core/claude-start-failure.js';
import { ReplaceKeyButton } from './AccountKey.js';
import { DANGER_IN_DARK, WARNING_IN_DARK } from './button-tints.js';

/**
 * THE AGENT VIEW — the most important screen.
 *
 * Header · tabs · Stream · Inspector · right rail.
 *
 * ## Tabs come from fidelity, and absence is the mechanism
 *
 * A declared agent has `Stream | Files | Changes`; an observed one has
 * `Terminal | Activity | Files | Changes` and **no Stream tab at all**. Not a disabled one —
 * *"a disabled control is an accusation; a different shape is a fact."*
 *
 * **Stream is never gated on anything beyond fidelity.** With no events it shows an empty state
 * and the composer stays. §0.4 is this exact screen shipping three times with a finished
 * Conversation UI nobody could reach, because `sessionFidelity()` returned `observed` for
 * every agent — one condition, an entire feature hidden, every test green.
 *
 * ## The Inspector competes with the Stream's HEIGHT, never with the right edge
 *
 * It sits inside the body, between the Stream and the rail, and the Stream shrinks to make
 * room. It never pushes the Stream sideways: a panel that shoves the conversation left when a
 * row is selected moves the thing the reader was reading.
 *
 * It is closed on arrival and does not remember being open across agents.
 */

/** The index column's live dot — the current turn's state, the Dashboard's colours. */
const INDEX_LIVE: Record<IndexLive, string> = { ok: 'bg-[var(--success)]', warn: 'bg-[var(--warning)]', bad: 'bg-[var(--danger)]' };

const TAB_LABEL: Record<AgentTab, string> = {
    stream: 'Stream',
    files: 'Files',
    changes: 'Changes',
    shells: 'Shells',
    terminal: 'Terminal',
    activity: 'Activity',
    settings: 'Settings',
};

/** Each of the agent's own views as an icon in the bar's segmented control; its name is the control's label and tooltip. */
const TAB_ICON: Record<AgentTab, string> = {
    stream: 'scroll-text',
    files: 'folder-tree',
    changes: 'file-code',
    shells: 'layers',
    terminal: 'square-terminal',
    activity: 'gauge',
    settings: 'settings',
};

const PILL_TONE = {
    ok: 'text-[var(--success)]',
    warn: 'text-[var(--warning)]',
    bad: 'text-[var(--danger)]',
    muted: 'text-[var(--fg-3)]',
    // Cooling (core/session.ts COOLING_MS): its own colour, not Working's green nor Idle's grey.
    cool: 'text-[var(--sky-400)]',
} as const;

/**
 * WHERE A PROVIDER SWITCH STANDS, beside the control (genie#1569; the owner, 2026-10-27: every action shows progress,
 * then success, or failure with the reason and Retry — never silent). A refusal used to be a flash back of the select
 * with the reason only in the shared outcome line, and a second identical refusal showed nothing at all.
 */
function ProviderSwitchStatus({ agentId, state, onRetry }: { agentId: string; state: ProviderSwitchState | undefined; onRetry: (to: string) => unknown }) {
    if (!state || state.kind === 'idle') return null;
    if (state.kind === 'working') {
        return <p data-provider-switch-step="" className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--fg-3)]"><Icon name="loader" size="xs" className="animate-spin" />Switching to {providerName(state.to)}…</p>;
    }
    if (state.kind === 'done') {
        return <p data-provider-switch-done="" className="mt-1 flex items-start gap-1.5 text-[11px] text-[var(--fg-2)]"><Icon name="check" size="xs" className="mt-0.5 shrink-0" /><span className="min-w-0">{state.text}</span></p>;
    }
    return (
        <p data-problem="provider-switch" role="alert" className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--danger)]">
            <span className="min-w-0">{state.reason}</span>
            <HostButton action="agent.switch-provider" of={agentId} size="xs" labelClassName="contents" type="button" data-action="provider-switch-retry" run={() => onRetry(state.to)} className="inline-flex items-center gap-1 rounded-md border border-[var(--border-1)] px-1.5 py-0.5 text-[var(--fg-1)] hover:bg-[var(--bg-2)]"><Icon name="refresh-cw" size="xs" />Retry</HostButton>
        </p>
    );
}

/** What an item of the agent's menu asks, by its name on the list (core/host-actions.ts). */
const askOf = (id: string, agentId: string, startedAt: number | null | undefined): HostAsk =>
    id === 'stop-agent' ? { action: 'agent.stop', of: agentId, during: startedAt }
    : id === 'restart-fresh' ? { action: 'agent.restart', of: agentId }
    : id.startsWith('switch:') ? { action: 'agent.switch-provider', of: agentId }
    : id === 'diagnose' ? { action: 'agent.diagnose', of: agentId }
    : { action: 'agent.preview-delete', of: `${agentId} ${id}` };

/**
 * AGENT OPERATIONS (§6.2) as the view sees them. Absent for an Observed agent and for a window that
 * cannot operate agents — no dead controls. A delete is previewed (the plan) before it is confirmed.
 */
/** One agent the "chosen agents" picker offers (Tynn #526). */
export interface AccessCandidate { readonly id: string; readonly name: string; readonly provider: string; readonly workspaceName: string }

export interface AgentOpsProps {
    readonly deletePreview: DeletePlan | null;
    readonly diagnosis: Diagnosis | null;
    /** The last operation's refusal or result, shown where it was caused. */
    readonly lastOutcome: string | null;
    readonly budgetUsd: number | null;
    /** Mode is WORDING for the agent (§6.2): automated / manual. Not a permission boundary. */
    readonly mode: 'automated' | 'manual';
    /** The agent's own half of who may message it (§6.4). */
    readonly accessScope: 'none' | 'self' | 'specific' | 'all';
    /** Each asks the host; its answer goes back to the control that was used, which shows it (Tynn #1285). */
    readonly onSetMode: (mode: 'automated' | 'manual') => unknown;
    /** "Make a new key" (Tynn #1289). Absent = an older host. */
    readonly onRenewTynnKey?: ((revokeUnused: boolean) => Promise<RenewTynnKeyAnswer>) | undefined;
    /** Whose value of a setting is used, its own or Tynn's (Tynn #1005). Absent = this window may not say. */
    readonly onSettleSync?: SettleSync | undefined;
    /** Its app wake cap (Tynn #1053): turns an hour an app's mail may give it, or no limit. Absent setter = no row. */
    readonly appWakeCap?: number | 'unlimited';
    readonly onSetAppWakeCap?: (cap: number | 'unlimited') => unknown;
    readonly onSetAccessScope: (scope: 'none' | 'self' | 'all') => unknown;
    /** Chosen agents who may message it (Tynn #526); absent = the choice is off. */
    readonly accessAgents?: readonly string[] | undefined;
    /** The agents the picker offers: every awake workspace's, never a hibernated one, never this agent or genie@system. */
    readonly accessCandidates?: readonly AccessCandidate[] | undefined;
    /** Absent = no chosen-agents choice (a window that cannot set it). `null` turns it off. */
    readonly onSetAccessAgents?: ((ids: readonly string[] | null) => unknown) | undefined;
    /** Autonomous (Tynn #801): its services/processes/sites/terminals actions run without asking. Absent setter = no switch. */
    readonly autoApprove?: boolean;
    readonly onSetAutoApprove?: (on: boolean) => unknown;
    /** May manage the workspace's tabs (beta.35 item 36): the `workspaceTabs` tool. Absent = no switch. */
    readonly manageTabs?: boolean;
    readonly onSetManageTabs?: (on: boolean) => unknown;
    /** May drive pages (browser rebuild step 7). */
    readonly drivePages?: boolean;
    readonly onSetDrivePages?: (on: boolean) => unknown;
    /** Its MCP servers (Tynn #628): the rows, and the switch. Absent rows = no list; absent setter = a list with no switch. */
    readonly mcp?: readonly McpRow[];
    readonly onSetMcpServer?: (name: string, on: boolean) => Promise<{ ok: true } | { ok: false; reason: string }>;
    /** What it does not use of Codex's own files, and Put it back (Tynn #1246); absent = this window may not. */
    readonly codexNotUsed?: readonly CodexNotUsed[];
    /** The MCP servers of its workspace's apps (Tynn #1033). Absent = the host cannot give it any. */
    readonly appMcp?: Omit<AppMcpProps, 'agentId' | 'agentName'>;
    readonly onPutBackEntry?: ((id: string) => Promise<CodexPutBack>) | undefined;
    /** Its skills switched off (Tynn #1114), and the switch; absent = the list alone. */
    readonly skillsOff?: readonly string[];
    readonly onSetSkill?: (name: string, on: boolean) => Promise<{ ok: true } | { ok: false; reason: string }>;
    /** What it hears from IssueWatch (Tynn #806): how, and which kinds. Absent setter = no section (a window that cannot set it). */
    readonly issueWatch?: IssueWatchPrefs;
    readonly onSetIssueWatch?: (setting: IssueWatchSetting) => Promise<IssueWatchSaved>;
    /** A Claude agent's tools: all, ask before shell commands, or edits only (shell refused). Absent = no control (a window that cannot set it). */
    readonly permissions?: AgentPermissions;
    readonly onSetPermissions?: (permissions: AgentPermissions) => unknown;
    /** The model CHOSEN for the agent (`null` = the provider's default); the one IN USE is `session.model`. Absent `onSetModel` = no control. */
    readonly model?: string | null;
    readonly onSetModel?: (model: string | null) => unknown;
    /**
     * The PROVIDER's models for the picker (prism-acp 0.22; the owner, 2026-10-21: "using actual available options from the
     * providers"). `'loading'` while it is asked; absent = a host that cannot list them, which keeps the free-text field.
     */
    readonly models?: ModelChoices | 'loading';
    /** Ask the provider again (its CLI starts once more). */
    readonly onRefreshModels?: () => void;
    readonly onChooseProviderProgram?: (provider: string) => Promise<ProviderProgramChosen>;
    readonly onRestart: (kind: 'graceful' | 'fresh') => unknown;
    readonly onSwitchDriver: (to: string) => unknown;
    /** Where the Provider control's switch stands (genie#1569): drawn beside it — in flight, done, or refused with Retry. */
    readonly providerSwitch?: ProviderSwitchState;
    readonly onDiagnose: () => unknown;
    readonly onPreviewDelete: (outcome: 'unmount' | 'delete') => unknown;
    /** `handoff`: ask the running agent for a handoff before it is stopped (Genie 1's AgentDeleteModal). */
    readonly onConfirmDelete: (outcome: 'unmount' | 'delete', alsoRemoveFrom: string[], handoff: boolean) => unknown;
    readonly onCancelDelete: () => void;
    readonly onSetBudget: (dailyLimitUsd: number | null) => void;
}

const REPAIR_LABEL = (r: Repair): string =>
    r.action === 'install-provider' ? 'install the provider'
    : r.action === 'repair-provider' ? 'repair the provider'
    : r.action === 'sign-in' ? 'sign in to the provider'
    : r.action === 'restart-graceful' ? 'Restart'
    : `restart fresh — ${r.reason}`;

export interface AgentViewProps {
    /**
     * THE ONE BAR (TopBar.tsx; the owner on beta.64): what its workspace's tab strip shows, so an agent opens inside its
     * workspace's bar exactly as the workspace's own views do; the agent puts its state, its own views and its actions at the
     * right end. Absent (the Doctor window, an agent with no workspace) = the same bar, the agent its one tab.
     *
     * DATA, never a function that draws: `stableView` hands a function on as one that never changes and answers with the props last
     * on the screen, so the bar was missing when the workspaces came after the agent, and a new agent had no tab (Tynn #1230).
     * The agents on it come by AgentTabsProvider (agent-tabs-context.tsx): their states change all the time, and this page does not.
     */
    strip?: (Omit<WorkspaceTabsProps, 'agents' | 'current' | 'path' | 'planToggle' | 'trailing'> & { readonly onPlanToggle?: (() => void) | undefined }) | undefined;
    /** The Active Plan column shown (beta.33 item 11: hidden from the workspace tab row's toggle); absent = shown. */
    planOpen?: boolean | undefined;
    /** Where the plan column's width is remembered (genie#1280); `undefined` = the browser's localStorage, `null` = nowhere. */
    planStorage?: Pick<Storage, 'getItem' | 'setItem'> | null | undefined;
    /** The plan column was dragged shut (genie#1280): the same as its toggle. Absent = a drag stops at the floor. */
    onPlanCollapse?: (() => void) | undefined;
    /** Talk about a plan step in this agent's chat (genie#1280). Absent = no chat icon on the steps. */
    onDiscussStep?: ((step: string) => void) | undefined;
    /** Where the index column's collapsed state is remembered; `undefined` = the browser's localStorage, `null` = nowhere (tests). */
    indexStorage?: Pick<Storage, 'getItem' | 'setItem'> | null | undefined;
    agent: { id: string; name: string; workspaceId?: string | undefined; provider: string; fidelity: Fidelity; cwd: string; instructions?: string | null | undefined; raisesApprovals?: boolean | null | undefined };
    session: LiveSession | null;
    rows: readonly TimedEvent[];
    tab: AgentTab;
    lanes: readonly StreamFilter[] | null;
    at: string | null;
    /** The helper opened (Tynn #1426): its report and its own steps instead of all the work. */
    helper?: string | null | undefined;
    selectedId: string | null;
    /** The stream cursor (`j`/`k`): a focus that is not a selection; Enter opens the Inspector on it. Given = its start. */
    cursor?: string | null | undefined;
    /** Turn count and cost belong to the session's accounting, not to a single row. */
    turns: number;
    cost: number | null;
    /** The agent the chat flyout is open on, from the route. Decides where an approval acts. */
    chatSubject?: string | null | undefined;
    /** A toast carries this agent's approval (Tynn #730): it is answered THERE, and the stream shows a marker (`approvalPlacement`). */
    approvalInToast?: boolean | undefined;
    /** Whether A and D answer this agent's request here; not while another agent's stands in the chat, which they answer. */
    approvalKeys?: boolean | undefined;
    /** The option id in flight for THIS agent's parked approval (core/approval-answering.ts); `null` = none. */
    answeringApproval?: string | null | undefined;
    /** The host's refusal of the last answer to THIS approval, in words, for the card. */
    approvalRefusal?: string | null | undefined;
    /** `note`: the person's words with the answer (beta.33 item 16), delivered to the agent; absent = none. */
    onAnswerApproval?: ((optionId: string, note?: string) => void) | undefined;
    /** Trust this agent's workspace, from its approval card (Tynn #618). Absent = not offered. */
    onTrustWorkspace?: (() => Promise<unknown>) | undefined;
    onNavigate: (route: string) => void;
    /** The agents and workspaces a message's pills may name (genie#1263); absent = agent and workspace pills are words. */
    chatRefs?: { agents: ChatRefs['agents']; workspaces: ChatRefs['workspaces'] } | undefined;
    onSelect: (rowId: string | null) => void;
    /** Writes `?lane=` — the selection lives in the route so a filtered view is linkable. */
    onLanes?: ((lanes: readonly StreamFilter[] | null) => void) | undefined;
    /** The Lanes drawer (tracks + drag) open — controlled, for tests that render server-side; otherwise the view keeps its own (`L`). */
    lanesOpen?: boolean | undefined;
    /** Find in stream (`/`) — controlled, for tests that render server-side; otherwise the view keeps its own. */
    find?: string | undefined;
    /** The provider's recent stderr (the process-ended block's log); empty when it said nothing. */
    log?: readonly string[] | undefined;
    /** The Stream's layout from the route (the board): the ledger, or one card per turn. */
    layout?: StreamLayout | undefined;
    /** The content width in px — controlled for tests; otherwise measured by the view (§4.2: the rail collapses below 1100 px). */
    width?: number | null | undefined;
    /** The persona file's text (the board shows it under the path) — controlled for tests; otherwise read through `files.open`. `null` = read, nothing. */
    personaText?: string | null | undefined;
    /** Why the persona file could not be read, when it could not. */
    personaError?: string | null | undefined;
    /** The persona file's git state — controlled for tests; otherwise from the same `files.open`. */
    personaGit?: 'committed' | 'modified' | 'untracked' | null | undefined;
    /** The time range from the route; a drag on the timeline changes it. */
    range?: TimeRange | null | undefined;
    onRange?: ((range: TimeRange | null) => void) | undefined;
    /** Take Over (§1): open this agent's TUI in a new window. */
    onTakeOver?: ((agentId: string) => void) | undefined;
    /** It is being opened: its buttons show it (Tynn #1230). */
    takingOver?: boolean | undefined;
    /** The chat is already on this page beside the view (the doctor window): no Chat button that would go nowhere. */
    chatInView?: boolean | undefined;
    /** Agent operations (§6.2); absent = none offered. */
    ops?: AgentOpsProps | undefined;
    now?: (() => number) | undefined;
    /** The file host (§4.3) for the Files and Changes tabs; absent = this window has none, and the tabs say so. */
    files?: GenieBridge['files'] | undefined;
    /** The agent's workspace — the one file panel is per workspace. Absent = unknown; the tabs say so. */
    workspace?: { id: string; name?: string | undefined; path: string } | undefined;
    /** The Changes tab's starting list — for tests that render server-side. Read from the host otherwise. */
    initialChanges?: readonly string[] | null | undefined;
    /** The disk changes (path, when seen) at mount, for a render without the bridge; afterwards the bridge's state. */
    initialDiskChanges?: readonly { path: string; at: number }[] | null | undefined;
    /** The commits in the workspace's repos since a moment (git's own account), for an observed agent's Activity tab. */
    readCommits?: ((workspaceId: string, sinceMs: number) => Promise<readonly RepoCommit[]>) | undefined;
    /** A tool row's whole output, asked of the host when a person opens the row (Tynn story #386); absent = previews only. */
    loadToolOutput?: ((agentId: string, toolCallId: string) => Promise<ToolOutputReply>) | undefined;
    initialCommits?: readonly RepoCommit[] | null | undefined;
    /** The live Take Over probe for an OBSERVED agent (§4.2): its terminal, its bursts. `null`/absent = none. */
    takeOver?: TakeOverProbe | null | undefined;
    /** The terminal host, for the Terminal tab's second attach to the TUI's pty; absent = this window has none. */
    terminals?: GenieBridge['terminals'] | undefined;
    /** A read-only share (Tynn #691): the observed agent's terminal shows output only. */
    terminalsReadOnly?: boolean | undefined;
    /** "Stop agent" in the operations menu while the agent runs: END its session (§6.2 stop, everything about it kept). */
    onStop?: ((agentId: string) => unknown) | undefined;
    /**
     * `Stop this turn` beside the state pill while a turn runs that can be stopped (`turnStopOffered`): the TURN ends,
     * the agent keeps running. Ending the session is `onStop`, a separate and explicit action.
     */
    onCancelTurn?: ((agentId: string) => unknown) | undefined;
    /** `Stop this call` beside the call the turn is in (Tynn #855): only that call ends; the turn goes on, the agent told. */
    onStopToolCall?: ((agentId: string, toolCallId: string) => void) | undefined;
    /** `Resume now` while the agent's provider login is held for its rate limit (Tynn #794). */
    onResumeLimit?: ((agentId: string) => unknown) | undefined;
    /** Tynn #1084: `Restart on <active> now` for one that stays on another account than the active one. */
    onMoveNow?: ((agentId: string, options?: { readonly fresh?: boolean }) => unknown) | undefined;
    /** `Log in to <provider>` for a signed-out agent (the owner, 2026-10-18). */
    onProviderLogin?: ((agentId: string) => unknown) | undefined;
    /** `Replace key` for an agent whose API key was refused (Tynn #1452), with its account. Absent = this window may not. */
    onReplaceKey?: ((accountId: string) => void) | undefined;
    /** `Try again` for an agent whose ACCOUNT the provider paused (the owner, 2026-10-21): every agent on that login comes back. */
    onAccountRetry?: ((agentId: string) => unknown) | undefined;
    /** The programs the host is updating or installing now (Tynn #1285): the start's own button says so. */
    programsAtWork?: readonly string[] | undefined;
    /** Save now a chat that is not being saved (Tynn #1251). Absent = this window may not. */
    onSaveChat?: ((agentId: string) => Promise<SaveAnswer>) | undefined;
    /** `Start` for a declared agent that is not running: start it (it reattaches rather than starting a second). */
    onStart?: ((agentId: string) => unknown) | undefined;
    /** Claude Code did not start (Tynn #1218): the one button of its card. Absent = this window may not. */
    onFixStart?: ((agentId: string, fix: StartFix) => Promise<StartFixAnswer>) | undefined;
    /** Who can press it, said instead of a button the host would refuse (Tynn #1226; start-fix.ts). Words, not a function: this view redraws only for what it shows. */
    startInstead?: string | undefined;
    /** Why this agent's last start was refused (`AgentDetail.refusal`). */
    startRefusal?: string | null | undefined;
    /** It is a hold (`AgentDetail.refusalHeld`): the agent starts by itself, so it is drawn as progress. */
    startHeld?: boolean | undefined;
    /** What it waits for keeps failing (Tynn #1230): Try again, beside its words. */
    heldRetry?: HeldRetry | undefined;
    /** What the host will do with it while it does not run, from its row (Tynn #1164): the header says it, as the Dashboard does. */
    coming?: ComingAgent | null | undefined;
    /** What it waits for, from its row (Tynn #1377): said in the Active Plan column. */
    waiting?: string | null | undefined;
    /** Its provider's CLI says it is signed out (Tynn #698): Log in is offered beside Start. */
    providerSignedOut?: boolean | undefined;
    /** What is the matter with its Tynn key here (`AgentDetail.tynnKey`). */
    tynnKey?: TynnKeyState | undefined;
    /** How its settings stand with Tynn (`AgentDetail.tynnSync`). */
    tynnSync?: AgentSyncView | undefined;
    /** The Settings tab's sub-tab — controlled, for tests that render server-side; otherwise the view keeps its own (General first). */
    settingsSection?: SettingsSection | undefined;
}

/**
 * The observed agent's terminal: a second attach to the TUI's pty (§6.5 multi-attach — the Take Over window keeps
 * its own). xterm is loaded CLIENT-SIDE ONLY (see `Workspace.tsx`): until it resolves, the mount point stands with
 * the terminal's id on it, which is what a server render shows.
 */
function ObservedTerminal({ terminalId, terminals, readOnly = false }: { terminalId: string; terminals: GenieBridge['terminals']; readOnly?: boolean }) {
    const [Pane, setPane] = useState<ComponentType<TerminalPaneProps> | null>(null);
    // Batched, kept to the cap, and written as appended (Tynn #544): see terminal-output-view.ts.
    const [stream, setStream] = useState<OutputStream | null>(null);
    const [terminalError, setTerminalError] = useState<string | null>(null);
    const [exited, setExited] = useState<number | null>(null);
    const size = useRef({ cols: 120, rows: 30 });
    useEffect(() => {
        let live = true;
        void import('./TerminalPane.js').then((m) => { if (live) setPane(() => m.TerminalPane); });
        const view = outputViewObserver({ update: (fn) => setStream(fn), exited: setExited, error: setTerminalError });
        const off = watchTerminal(terminals, null, terminalId, view);
        return () => { live = false; view.close(); off(); };
    }, [terminals, terminalId]);
    return (
        <div data-observed-terminal={terminalId} className="min-h-0 flex-1 bg-[var(--bg-0)]">
            {terminalError ? <p role="alert" className="p-2 text-sm text-[var(--danger)]">{terminalError}</p> : null}
            {Pane ? (
                <Pane
                    paneId={`observed-${terminalId}`}
                    output={stream?.text ?? ''}
                    outputEnd={stream?.end ?? 0}
                    outputEpoch={stream?.epoch ?? 0}
                    readOnly={readOnly || exited !== null}
                    onData={(data) => { if (!readOnly) terminalAction(() => terminals.write(terminalId, data), setTerminalError); }}
                    onResize={({ cols, rows }) => { size.current = { cols, rows }; if (!readOnly) terminalAction(() => terminals.resize(terminalId, cols, rows), setTerminalError); }}
                />
            ) : null}
        </div>
    );
}

/** The process-ended block's `Copy log`: through main's clipboard, and it says whether the copy landed (CopyText). */
function CopyLogButton({ text }: { text: string }) {
    const { state, copy } = useCopyText();
    return (
        <>
            <Button size="xs" type="button" data-action="copy-log" data-copy-state={state} onClick={() => { void copy(text); }} className={`flex h-[26px] items-center rounded-lg px-2.5 text-[12px] hover:bg-[var(--bg-2)] ${state === 'failed' ? 'text-[var(--danger)]' : 'text-[var(--fg-3)]'}`}>{copyWords(state, 'Copy log')}</Button>
            <CopyAnnounce state={state} />
        </>
    );
}

/**
 * Drawn only when something it shows changed (renderer/stable-view.tsx, genie#1340): another agent's estate push, or a
 * handler made afresh by the Shell, is not a reason to draw this agent's page and measure its Stream again.
 */
export const AgentView = stableView(AgentViewBody, 'AgentView');

function AgentViewBody({
    agent, session, rows, tab, lanes, at, helper = null, selectedId, cursor: cursorProp = null, turns, cost, onNavigate, chatRefs, onSelect, now,
    chatSubject, approvalKeys = true, approvalInToast = false, answeringApproval, approvalRefusal, onAnswerApproval, onTrustWorkspace, onLanes, range = null, onRange, onTakeOver, takingOver = false, strip, chatInView = false, ops,
    programsAtWork, startRefusal, startHeld = false, heldRetry, coming: comingSaid = null, waiting = null, providerSignedOut, tynnKey, tynnSync, files, workspace, initialChanges, initialDiskChanges, readCommits, loadToolOutput, initialCommits, takeOver = null, terminals, terminalsReadOnly = false, onStop, onCancelTurn, onStopToolCall, onResumeLimit, onMoveNow, onProviderLogin, onReplaceKey, onFixStart, startInstead, onAccountRetry, onSaveChat, onStart, lanesOpen: lanesOpenProp, find: findProp, log = [], layout = 'ledger', personaText: personaTextProp, personaError: personaErrorProp = null, personaGit: personaGitProp, width: widthProp, indexStorage, planOpen = true, planStorage, onPlanCollapse, onDiscussStep, settingsSection: settingsSectionProp,
}: AgentViewProps) {
    countRender('AgentView');
    // Tynn #1084: the fresh restart of an agent that cannot move is asked first.
    const [askFresh, setAskFresh] = useState(false);
    const tabs = tabsFor(agent.fidelity);
    // A message's pills in the Stream (genie#1263): a file opens in this agent's workspace, an agent or a workspace opens
    // it — each only on the person's click (genie#1265). Stable across renders (the latest navigate read through a ref),
    // so a memoised message does not re-render its Markdown on every push.
    const navigateRef = useRef(onNavigate);
    navigateRef.current = onNavigate;
    const streamMarkup = useMemo<StreamMarkup>(() => ({
        refs: { files: Boolean(agent.workspaceId), agents: chatRefs?.agents ?? [], workspaces: chatRefs?.workspaces ?? [] },
        onOpen: (t) => {
            const go = navigateRef.current;
            if (t.kind === 'file') { if (agent.workspaceId) go(openFileRoute(agent.workspaceId, t.path, t.line)); }
            else if (t.kind === 'agent') go(`genie://agent/${encodeURIComponent(t.id)}`);
            else go(`genie://workspace/${encodeURIComponent(t.id)}`);
        },
        onCommandRun: (run) => navigateRef.current(formatRoute({ surface: 'hosting', tab: 'processes', commandRun: { processId: run.processId, workspaceId: run.workspaceId }, chat: null, pin: null })),
    }), [agent.workspaceId, chatRefs]);
    // THE INDEX COLUMN, collapsible to the turn numbers (core/index-column.ts); the choice outlives the view.
    const indexStore = indexStorage === undefined ? (typeof localStorage === 'undefined' ? null : localStorage) : indexStorage;
    const [indexCollapsed, setIndexCollapsed] = useState(() => readIndexCollapsed(indexStore));
    // In a view too narrow for the whole column (core/agent-columns.ts), Expand opens it over the work; that is not saved.
    const [indexOver, setIndexOver] = useState(false);
    const clock = now ?? (() => Date.now());
    // CHANGES (§4.2): the files THIS agent changed this session, from the file host's groups; re-read on every change
    // the host reports. `null` = absent — the tab says so in a sentence.
    // A tool row's whole output, for THIS agent (Tynn story #386). Stable while the agent is: an unchanged row is not redrawn.
    const toolOutputRef = useRef(loadToolOutput);
    toolOutputRef.current = loadToolOutput;
    const canLoadToolOutput = loadToolOutput !== undefined;
    const agentToolOutput = useMemo(
        () => (canLoadToolOutput ? (toolCallId: string) => toolOutputRef.current!(agent.id, toolCallId) : undefined),
        [agent.id, canLoadToolOutput],
    );
    const [changes, setChanges] = useState<readonly string[] | null>(initialChanges ?? null);
    const [diskChanges, setDiskChanges] = useState<readonly { path: string; at: number }[] | null>(initialDiskChanges ?? null);
    // COMMITS since the Take Over window opened (the board's blind index): read when the view mounts and when the
    // workspace's files change (a commit follows edits); never polled.
    const [commits, setCommits] = useState<readonly RepoCommit[] | null>(initialCommits ?? null);
    const [commitsProblem, setCommitsProblem] = useState<string | null>(null);
    const readCommitsAgain = useRef<() => unknown>(() => undefined);
    const windowStart = takeOver?.startedAt ?? null;
    useEffect(() => {
        if (!readCommits || !workspace || windowStart === null) return;
        let live = true;
        const read = () => readCommits(workspace.id, windowStart).then((c) => { if (live) { setCommits(c); setCommitsProblem(null); } }, () => { if (live) setCommitsProblem('Git did not answer in time, so these commits may be out of date.'); });
        readCommitsAgain.current = read;
        void read();
        const off = files?.onChange((id) => { if (id === workspace.id) void read(); });
        return () => { live = false; off?.(); };
    }, [readCommits, workspace, windowStart, files]);
    const [changeOpen, setChangeOpen] = useState<string | null>(null);
    // THE STREAM CURSOR (§4.2 `j`/`k`): a focus, drawn as a ring, that is NOT the Inspector's selection. Enter opens
    // the Inspector on it; a click (a selection) brings the cursor along, so the keys continue from where the reader is.
    const [cursorId, setCursorId] = useState<string | null>(cursorProp);
    useEffect(() => { if (cursorProp !== null) setCursorId(cursorProp); }, [cursorProp]);
    useEffect(() => { if (selectedId !== null) setCursorId(selectedId); }, [selectedId]);
    // The Lanes drawer, closed on arrival (the tracks are behind `L`).
    const [ownLanesOpen, setOwnLanesOpen] = useState(false);
    // Find in stream: the query is view state the box owns; `/` focuses the box, Escape in it clears.
    const [ownFind, setOwnFind] = useState('');
    const findQuery = findProp ?? ownFind;
    const findRef = useRef<HTMLInputElement | null>(null);
    useEffect(() => {
        if (!files || !workspace) return;
        let live = true;
        const read = () => { void files.state(workspace.id).then((s) => { if (live) { setChanges(agentChanges(s, agent.name)); setDiskChanges(s?.diskChanges ?? null); } }); };
        read();
        // ITS OWN subscription (the host split, P2.2): it only listened before, so its disk changes depended on another
        // view's watcher being open. Batches only; no git.
        const off = files.subscribe ? files.subscribe(workspace.id, {}, (event) => { if (!event.git) read(); }) : files.onChange((id) => { if (id === workspace.id) read(); });
        return () => { live = false; off(); };
    }, [files, workspace, agent.name]);
    // The row can lag the session: an agent that runs is not about to start.
    const coming = session?.running === true ? null : comingSaid;
    const heldWords = startHeld && startRefusal ? startRefusal : coming && coming.phase !== 'not-started' && !startRefusal ? coming.words : null;
    const pill = statePill(session, now ?? (() => Date.now()), { turns, coming, takeOver: agent.fidelity === 'observed' ? takeOver : null });
    const actions = headerActions(session, agent.fidelity, providerSignedOut === true);
    // A CALL THAT HAS GONE SILENT (Tynn #950): in the stream, at the call's own entry — never in the bar, which carries the
    // agent's state only (the owner on beta.65). Stop this call is #855's, unchanged; a read-only share sees no button.
    const silent = useSilentCall(agent.fidelity === 'declared' ? session?.call : null, session?.lastEventAt, clock);
    const silentEntry = silent ? { call: silent, onStop: onStopToolCall ? () => onStopToolCall(agent.id, silent.toolCallId) : undefined } : null;
    // "Stop agent" is offered while the session is up and there is something to end it with.
    // One that may only look (Tynn #1265) is given `ops` for the settings it reads: none of the operations, and the settings are off.
    const looking = useOnlyLook() !== null;
    const menu = ops && !looking ? agentOpsMenu(agent, undefined, { running: session?.running === true && onStop !== undefined }) : [];
    /** Its answer goes back to what was pressed, which shows it. */
    const act = (id: string): unknown => {
        if (!ops) return undefined;
        if (id === 'stop-agent') return onStop ? stopAndSee(() => onStop(agent.id)) : undefined;
        if (id === 'restart-fresh') return ops.onRestart('fresh');
        if (id.startsWith('switch:')) return ops.onSwitchDriver(id.slice('switch:'.length));
        if (id === 'diagnose') return ops.onDiagnose();
        if (id === 'delete-unmount') return ops.onPreviewDelete('unmount');
        return id === 'delete-delete' ? ops.onPreviewDelete('delete') : undefined;
    };
    // THE SETTINGS SUB-TAB the person picked (General until then), and the control last touched there — so a result that
    // arrives after the touch is shown beside that control (`controlOutcome`), not only in the line under the header.
    const [ownSettingsSection, setOwnSettingsSection] = useState<SettingsSection | null>(null);
    const [touched, setTouched] = useState<{ control: SettingsControl; before: string | null } | null>(null);
    useEffect(() => { setOwnSettingsSection(null); setTouched(null); }, [agent.id, settingsSectionProp]);
    const budgetLimit = ops?.budgetUsd ?? null;
    const plan = planFor(session);
    // The plan's steps (the board): from the latest plan update in the rows; null keeps the step/of line alone.
    // Read from the rows when THEY change, not on every render of the window (the owner, 2026-10-20: "severe UI lag").
    const rowSteps = useMemo(() => planSteps(rows), [rows]);
    // After a restart the plan is the KEPT one (the session's `planSteps`) until this run reports its own — the rows may
    // hold no plan row at all (the owner, 2026-10-21: "The plan loaded in genie should survive a restart").
    const keptSteps = session?.planSteps ?? null;
    const steps = useMemo(() => (keptSteps && keptSteps.length > 0 ? keptSteps.map((s) => ({ content: s.content, status: s.status, current: s.status === 'in_progress', waits: s.waits })) : rowSteps), [keptSteps, rowSteps]);
    const budget = budgetFor(session, cost, turns);
    // The provider's headroom (the board's rail row): the latest rate-limit reading in the ledger; none, no row.
    const headroom = useMemo(() => headroomOf(rows), [rows]);
    // A plan's limit reading means a subscription plan: a cost figure is the API-price equivalent, in the plan (Tynn #747).
    const onPlan = headroom !== null;
    const sessionCost = budget && budget.cost !== null ? costWords(budget.cost, 'this session', onPlan) : null;
    // Whether this provider can ask at all (the driver's claim): said once in the rail when it cannot.
    const policy = approvalPolicySentence(agent.name, agent.provider, agent.raisesApprovals);
    // The persona path and the context note — both facts, both absent when unknown (§5).
    const persona = agent.instructions ?? null;
    // THE PERSONA'S TEXT (the board): read once per agent through the files bridge; the path shows regardless.
    const [personaRead, setPersonaRead] = useState<{ text: string | null; error: string | null; git?: 'committed' | 'modified' | 'untracked' | null | undefined }>({ text: null, error: null });
    useEffect(() => {
        if (personaTextProp !== undefined || !files || !workspace || !persona) return;
        let live = true;
        void files.open(workspace.id, persona).then((r) => { if (live) setPersonaRead(r.ok ? { text: r.text, error: null, git: r.git ?? null } : { text: null, error: r.error }); });
        return () => { live = false; };
    }, [files, workspace, persona, personaTextProp]);
    const personaShown = personaView(personaTextProp !== undefined ? personaTextProp : personaRead.text);
    const personaError = personaTextProp !== undefined ? personaErrorProp : personaRead.error;
    const personaGitShown = personaTextProp !== undefined ? personaGitProp ?? null : personaRead.git ?? null;
    const note = contextNote(session, rows, coming ? 'muted' : pill.tone);
    // THE RAIL COLLAPSE (§4.2): the root's width, measured; below 1100 px the column is a strip with a door to a popover.
    const rootRef = useRef<HTMLDivElement | null>(null);
    const [measured, setMeasured] = useState<number | null>(null);
    // Before the first paint, so the columns are never drawn wide and then moved.
    useLayoutEffect(() => {
        const el = rootRef.current;
        if (!el || typeof ResizeObserver === 'undefined') return;
        const report = () => setMeasured(el.getBoundingClientRect().width);
        report();
        const ro = new ResizeObserver(report);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    const viewWidth = widthProp !== undefined ? widthProp : measured;
    const railModeNow = railMode(viewWidth);
    const [railOpen, setRailOpen] = useState(false);
    const railText = railSummary(session, note?.tone ?? null);
    const showColumn = railModeNow === 'full' || railOpen;
    const planShown = agent.fidelity !== 'observed' && planOpen === true;
    // THE LEDGER FOLDED ONCE, from its raw rows (Tynn #1296): the Stream, the cards, the lanes, the find, the index and the
    // right column all read these rows, one per call. Keyed on `prepared`: its `rows` grow in place.
    const prepared = useStreamPrep(rows);
    const calls = useCallsNow(session, agent.fidelity);
    const activity = prepared.rows;
    // What a message Genie keeps waits for (Tynn #1612); the same object while it says the same.
    const { switchTo = null, starts = false } = comingBack(session) ?? {};
    const nextRun = useMemo(() => (switchTo === null && !starts ? undefined : { switchTo, starts }), [switchTo, starts]);
    // THE PROCESS-ENDED BLOCK (the board's error state): only when the session failed; the engine's own words.
    const ended = processEnded(session, activity, log);
    // THE TERMINAL BLOCK (the board's blind state): an observed agent's column carries its Take Over window's facts.
    const termBlock = agent.fidelity === 'observed' && takeOver ? takeOver : null;

    // THE ACCOUNT'S WORDS IN A NARROW BAR (Tynn #1297): at the top of the ⋯ menu, when they only tell: also that it moves once
    // it is quiet, with its next work, or when its helpers are done (Tynn #1643, #1542), for which nothing in the bar moves: `Move now` is in
    // that menu then. A move under way, a restart or an account it stays on asks for the person's attention, and stays in the bar.
    const accountSaid = session?.account ? accountLine({ label: session.account.label, movesTo: session.account.movesTo?.label, after: session.account.movesTo?.after, whenQuiet: session.account.movesTo?.whenQuiet, withWork: session.account.movesTo?.withWork, holds: session.account.movesTo?.holds, restarting: session.account.restarting }) : null;
    /** Its helpers or its commands hold the move (Tynn #1542), and this window can have it moved now. */
    const moveHeld = agent.fidelity === 'declared' && onMoveNow && session?.account?.movesTo?.holds && !session.account.stays && !session.account.restarting ? () => onMoveNow(agent.id) : null;
    const accountInMenu = barFolds(viewWidth) && menu.length > 0 && session?.account && (!session.account.movesTo || session.account.movesTo.whenQuiet || session.account.movesTo.withWork || session.account.movesTo.holds) && !session.account.restarting && !session.account.stays ? accountSaid : null;

    // A tab the agent does not have falls back to its first one, rather than rendering an empty
    // body under a tab strip that does not contain the selected tab.
    const active = tabs.includes(tab) ? tab : (tabs[0] ?? 'changes');
    // The workspace's Files tab: an agent has no Files tab of its own (the owner, 2026-11-16).
    const workspaceFiles = workspace ? `genie://workspace/${workspace.id}?files=` : null;

    const chatRoute = `genie://agent/${agent.id}?tab=${active}&chat=${agent.id}`;

    // THE INDEX COLUMN (the board): Turns / Files touched, counted from the rows; absent without turn markers.
    const shells = useMemo(() => agentShells(rows), [rows]);
    const index = active === 'stream' ? agentIndex(activity, session, workspace?.path ?? null, selectedId, calls) : null;
    // WHO GIVES WAY IN A NARROW VIEW (Tynn #1223): the turns column to its numbers first, then the plan down to its floor.
    const columns = agentColumns({ view: viewWidth, turns: index !== null, plan: planShown, strip: railModeNow === 'strip' && !railOpen && railText ? 32 : 0 });
    const turnsNarrow = columns.turns === 'numbers';
    const indexNumbers = turnsNarrow ? !indexOver : indexCollapsed;
    const toggleIndex = () => {
        if (turnsNarrow) setIndexOver((was) => !was);
        else setIndexCollapsed((was) => { writeIndexCollapsed(indexStore, !was); return !was; });
    };
    const overTheWork = (nav: ReactNode): ReactNode => (turnsNarrow ? <div data-index-over="" className="relative flex min-h-0 w-[52px] shrink-0">{nav}</div> : nav);
    // THE CHIPS ROW (the board); the Lanes drawer behind `L`.
    // NEXT EDIT — `E`: a search ("find me the next one") that opens the edit it lands on, the
    // cursor following. `false` when there is none.
    const nextEdit = (): boolean => {
        const next = nextEditAfter(rowsInRange(activity, range), selectedId);
        if (!next) return false;
        setCursorId(next);
        onSelect(next);
        return true;
    };
    const chips = useMemo(() => activityChips(prepared.rows, lanes), [prepared, lanes]);
    // The find's match count: content rows that say the query (structure rows are not matches); null without a query.
    const findMatches = findQuery.trim() === '' ? null : findRows(rowsInRange(activity, range), findQuery).filter((r) => r.event.kind !== 'turn' && r.event.kind !== 'divider').length;
    const drawerOpen = lanesOpenProp ?? ownLanesOpen;
    // THE `turns` LAYOUT (the board): the Stream folded into cards; the chips row goes, the index stays.
    const shownRows = layout === 'turns' ? findRows(rowsInRange(activity, range), findQuery) : [];
    const helped = useHelperWork(rows, active === 'stream' ? helper : null, session?.helpers);
    const cards = active === 'stream' && layout === 'turns' && helped === null ? turnCards(shownRows, session, workspace?.path ?? null, calls) : null;

    /**
     * Where a parked approval is ACTIONABLE — exactly one place.
     *
     * The chat flyout is the only composer, so an open chat on this agent takes the approval
     * with it and the Stream keeps a marker. Two live sets of buttons for one decision leaves
     * one of them showing a question that has already been resolved.
     */

    const approval = session?.pendingApproval ?? null;
    const hold = useContext(ApprovalHoldContext);
    const placement = approvalPlacement(agent.id, chatSubject ?? null, approvalInToast);

    /*
     * `E` — the next edit (§4.2). One `keydown` listener; every decision is made by the pure
     * `keys.ts`, so the rule that an unmodified letter never acts while a human is typing is
     * proven in a test rather than hoped for.
     */
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            // Esc that closed a menu, a dialog or a part over the page did what it was pressed for (Tynn #1306).
            if (e.key === 'Escape' && e.defaultPrevented) return;
            const target = e.target instanceof HTMLElement ? e.target : null;
            const typing = isTypingTarget(target);
            const action = agentViewAction({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey, typing });
            if (action === null) return;

            // The rows a cursor can land on are the ones on screen: inside the range AND the
            // lane selection. Stepping onto a filtered-out row would select something invisible.
            const inView = visibleRows(findRows(rowsInRange(activity, range), findQuery), lanes).map((r) => r.id);

            switch (action) {
                case 'next-edit': {
                    if (nextEdit()) e.preventDefault();
                    return;
                }
                case 'next-row':
                case 'prev-row': {
                    // The cursor steps from itself — or from the open row when it has not moved yet — and opens nothing.
                    const next = stepRow(inView, cursorId ?? selectedId, action === 'next-row' ? 'next' : 'prev');
                    if (!next) return;
                    e.preventDefault();
                    setCursorId(next);
                    return;
                }
                case 'toggle-inspector': {
                    // Enter opens the Inspector on the cursor row (an edit with arguments), closes it on the row already
                    // open, and does nothing on a row that cannot be inspected — an empty cell is not a control.
                    const inspectable = (id: string): boolean => { const row = activity.find((r) => r.id === id); return row ? ledgerRow(row).inspectable : false; };
                    const decision = inspectorOnEnter(cursorId, selectedId, inspectable);
                    if (decision === null) return;
                    e.preventDefault();
                    onSelect(decision === 'close' ? null : decision.open);
                    return;
                }
                case 'escape': {
                    // In a field, Esc means "stop typing" and nothing more: blur, and let the
                    // rest of the map stay out of it.
                    if (typing) { target?.blur(); return; }
                    // Otherwise: the Inspector FIRST, and only then the Dashboard (§4.2). Two
                    // presses to leave, so one stray Esc never throws the reader off the agent.
                    e.preventDefault();
                    if (selectedId !== null) { onSelect(null); return; }
                    onNavigate('genie://dashboard');
                    return;
                }
                case 'toggle-lanes': {
                    e.preventDefault();
                    setOwnLanesOpen((open) => !open);
                    return;
                }
                case 'find': {
                    e.preventDefault();
                    findRef.current?.focus({ preventScroll: true });
                    return;
                }
                case 'toggle-thoughts': {
                    e.preventDefault();
                    onLanes?.(toggleThoughts(lanes));
                    return;
                }
                case 'allow':
                case 'deny': {
                    // Only when the approval is ACTIONABLE here. With the chat pinned to this
                    // agent the composer owns the decision and the stream shows a marker; a
                    // letter here would be a second set of buttons for one decision.
                    if (placement !== 'stream' || !approvalKeys) return;
                    const optionId = approvalChoice(approval, action);
                    if (!optionId) return;
                    e.preventDefault();
                    // One that has just come up is not what the person saw (approval-hold.ts).
                    if (hold && approval && !hold.answers(approval)) return;
                    hold?.pressed();
                    onAnswerApproval?.(optionId);
                    return;
                }
                case 'take-over': {
                    // The same call the header button makes (§1: a NEW window, an Observed
                    // row, never a managed agent on a pty). The host de-duplicates per agent,
                    // so holding the chord focuses the window rather than opening a second TUI.
                    e.preventDefault();
                    onTakeOver?.(agent.id);
                    return;
                }
                default:
                    return;
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [prepared, range, lanes, selectedId, cursorId, onSelect, onNavigate, onLanes, approval, placement, approvalKeys, hold, onAnswerApproval, onTakeOver, agent.id, findQuery]);

    const selectedRow = selectedId === null ? null : activity.find((r) => r.id === selectedId);
    const inspector =
        selectedRow && selectedRow.event.kind === 'tool' ? inspectorFor(selectedRow.event) : null;
    // REVERT THIS EDIT (the board's footer door): the call's own before-text goes back through the file panel's write,
    // only where the file still holds exactly what the edit wrote; the footer says what happened. Offered only when
    // this view has the file panel's bridge and the edit names a file inside the workspace.
    const [revertOutcome, setRevertOutcome] = useState<string | null>(null);
    useEffect(() => { setRevertOutcome(null); }, [selectedId]);
    const selectedNow = useRef(selectedId); selectedNow.current = selectedId;
    const revertPath = selectedRow && selectedRow.event.kind === 'tool' && workspace ? toolEditPathIn(selectedRow.event, workspace.path) : null;
    const revertSelected = (inspector?.kind === 'diff' || inspector?.kind === 'unified') && files && workspace && revertPath !== null && selectedRow && selectedRow.event.kind === 'tool'
        ? () => {
              const event = selectedRow.event;
              if (event.kind !== 'tool') return undefined;
              // Said for the edit it was, never under another that is looked at by then.
              return revertAt(files, workspace.id, revertPath, event).then((r) => { if (r.ok && selectedNow.current === selectedId) setRevertOutcome(`reverted ${revertPath}`); return r; });
          }
        : null;

    return (
        <div ref={rootRef} data-surface="agent" data-agent={agent.id} className="relative flex h-full min-h-0 flex-col">
            {/* THE ONE BAR (TopBar.tsx; the owner on beta.64: "agents should not have a different header UX than workspaces, the
                only difference is the main content"): its workspace's tabs, with the agent's state, its own views and its actions
                at the right end. No crumbs (its tab is its name), the path is its tab's tooltip, no row of its own tabs. */}
            {(() => {
                const barEnd = (
                    <>
                        <span data-bar-status="" className="flex min-w-0 shrink items-center gap-2 overflow-hidden">
                    <FidelityDot fidelity={agent.fidelity} state={coming ? (coming.phase === 'stopped-by-you' || coming.phase === 'ending' ? 'sleeping' : comingStatus(coming).state) : pill.tone === 'ok' ? 'working' : pill.tone === 'cool' ? 'cooling' : pill.tone === 'warn' ? 'waiting' : pill.tone === 'bad' ? 'broken' : 'idle'} />
                    <span data-provider-chip={agent.provider} title={`${providerName(agent.provider)} · ${agent.fidelity === 'observed' ? 'pty' : 'ACP'}`} className="flex shrink-0 items-center text-[var(--fg-3)]"><ProviderLogo provider={agent.provider} size="xs" className="text-[var(--fg-2)]" /></span>
                    <span data-pill={pill.word} title={pill.title ?? pill.word} className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs ${PILL_TONE[pill.tone]}`}>
                        <span className="size-1.5 rounded-full bg-current" />
                        {/* In a bar under 64rem a running turn shows its dot and clock; the words are the pill's tooltip. */}
                        <span {...(pill.elapsed ? { className: '@max-[64rem]:hidden' } : {})}>{pill.word}</span>
                        {/* A clock only while a turn runs. On an idle agent it counts up forever
                            and reads as work in progress. */}
                        {pill.elapsed ? <span className="font-mono tabular-nums">{pill.elapsed}</span> : null}
                    </span>
                            {/* THE AGENT PULSE (beta.64): the last minute of its work; a fixed slot, so nothing moves. The tab note is its tooltip. */}
                            {(() => { const n = tabNote(rows, active, agent.name, clock()); return <span {...(n ? { 'data-tab-note': n.kind, title: n.text } : {})} className="flex shrink-0 items-center @max-[64rem]:hidden"><AgentPulse rows={rows} working={session?.running === true && session.turnState === 'working'} now={clock} /></span>; })()}
                        </span>
                        {/* ITS OWN VIEWS, a segmented control in the bar (react-fancy Tabs: role="tab", arrow keys; the route's ?tab= is the truth). */}
                        <span data-agent-subviews="" className="flex shrink-0 items-center rounded-md bg-[var(--bg-2)] p-0.5">
                            <Tabs activeTab={active} onTabChange={(t) => onNavigate(`genie://agent/${agent.id}?tab=${t}`)} variant="pills">
                                <Tabs.List className="gap-0.5 bg-transparent p-0 dark:bg-transparent">
                                    {tabs.map((t) => (
                                        <Tabs.Tab
                                            key={t}
                                            value={t}
                                            data-tab={t}
                                            aria-label={TAB_LABEL[t]}
                                            title={TAB_LABEL[t]}
                                            className={`flex h-6 items-center justify-center rounded px-1 shadow-none ${
                                                t === active ? 'bg-[var(--bg-0)] text-[var(--fg-1)] dark:bg-[var(--bg-0)] dark:text-[var(--fg-1)]' : 'text-[var(--fg-3)] hover:text-[var(--fg-1)] dark:text-[var(--fg-3)]'
                                            }`}
                                        >
                                            <Icon name={TAB_ICON[t]} size="xs" />
                                            {/* The indicator: how many it has running now, on the control, from every view. */}
                                            {t === 'shells' && shells.count > 0 ? <span data-shells-count={shells.count} className="ml-1 rounded-full bg-[var(--success)] px-1 text-[10px] font-semibold leading-4 text-[var(--bg-1)]">{shells.count}</span> : null}
                                        </Tabs.Tab>
                                    ))}
                                </Tabs.List>
                            </Tabs>
                        </span>
                        {/* THE ACTIONS MAY SHRINK AND WRAP (Tynn #1131): with the account line among them, a shrink-0 group ran past the edge. */}
                        <span data-bar-actions="" className="flex min-w-0 max-w-full flex-wrap items-center justify-end">
                            {/* Its start is under way (Tynn #1277): nothing to press, and the icons beside it stay where they are. */}
                            {actions.start && onStart ? (coming?.now ? <span aria-hidden="true" data-start-slot="" className="size-6 shrink-0" /> : (
                                <HostButton action="agent.start" of={agent.id} during={session?.startedAt} variant="ghost" size="xs" type="button" icon="play" data-action="start" aria-label="Start" title="Start: the agent's session begins; its conversation resumes when it has one" run={() => onStart(agent.id)} className={BAR_ACTION} />
                            )) : null}
                            {/* STOP THIS TURN: the TURN ends, the agent keeps running ("Stop agent" is in More). Its slot is kept while
                                nothing runs, so the icons beside it do not move as turns start and end. An agent that offers Start runs none: Start
                                stands in that place, and the bar of one never started stays on one line at 1280px with the chat open. */}
                            {onCancelTurn ? (actions.stop ? <TurnStop iconOnly of={agent.id} turn={turnNamed(session)} onStop={() => onCancelTurn(agent.id)} stopping={session?.stopAsked} agentName={agent.name} /> : actions.start && onStart ? null : <span aria-hidden="true" data-stop-slot="" className="size-6 shrink-0" />) : null}
                    {/* SIGNED OUT (the owner, 2026-10-18): the provider's own login, in a window of its own, with what to do. */}
                    {actions.login && onProviderLogin ? (
                        <HostButton action="agent.sign-in" of={agent.id} size="xs" labelClassName="contents"
                            type="button"
                            data-action="provider-login"
                            title={`Open the ${providerLogin(agent.provider)?.name ?? agent.provider} login in a window of its own; your agents come back once you are signed in`}
                            run={() => onProviderLogin(agent.id)}
                            className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--warning)] bg-[var(--warning)]/10 px-2 py-0.5 text-xs text-[var(--fg-1)] hover:bg-[var(--warning)]/20 ${WARNING_IN_DARK}`}
                        >
                            <ProviderLogo provider={agent.provider} size="xs" className="text-[var(--fg-1)]" />
                            Log in
                        </HostButton>
                    ) : null}
                    {actions.replaceKey && session?.keyRefused && onReplaceKey ? <ReplaceKeyButton account={session.keyRefused} onReplaceKey={onReplaceKey} /> : null}
                    {/* ACCOUNT PAUSED (the owner, 2026-10-21: a payment failure): put the account right with the provider, then this. */}
                    {actions.retryAccount && onAccountRetry ? (
                        <HostButton action="agent.account-retry" of={agent.id} size="xs"
                            type="button"
                            data-action="account-retry"
                            title={`Once the ${providerLogin(agent.provider)?.name ?? agent.provider} account is put right: every agent it stopped comes back`}
                            run={() => onAccountRetry(agent.id)}
                            className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--danger)] bg-[var(--danger)]/10 px-2 py-0.5 text-xs text-[var(--fg-1)] hover:bg-[var(--danger)]/20 ${DANGER_IN_DARK}`}
                        >
                            Try again
                        </HostButton>
                    ) : null}
                    {session?.account || (actions.resumeLimit && onResumeLimit) ? (
                        // THE ACCOUNT LINE (Tynn #1131): its words and its buttons, a group that may shrink and wrap. The words
                        // truncate (every word in their tooltip); the buttons never shrink, so they wrap whole and stay on screen. Drawn, it stands apart from the icons.
                        <span data-account-line="" className={`flex min-w-0 max-w-full shrink flex-wrap items-center justify-end gap-x-1.5 gap-y-0.5 ${accountInMenu ? '' : 'px-1.5'}`}>
                        {session?.account ? (
                            // THE ACCOUNT IT IS REALLY ON (Tynn #1084), each step of a move to another (Tynn #1248), or that it STAYS and why.
                            <span data-agent-runs-on={session.account.id} data-moves-to={session.account.movesTo?.id} data-restarting={session.account.restarting ? 'true' : undefined} data-stays={session.account.stays ? 'true' : undefined}
                                title={session.account.stays
                                    ? `It did not move to ${session.account.stays.label}: ${session.account.stays.why}. Restart on ${session.account.stays.label} now starts a new chat there.`
                                    : accountSaid!.title}
                                className={accountInMenu ? 'sr-only' : `min-w-0 max-w-full shrink truncate text-xs ${accountSaid!.warn || session.account.stays ? 'text-[var(--warning)]' : 'text-[var(--fg-3)]'}`}>
                                {session.account.stays
                                    ? `Stays on ${session.account.label}: ${session.account.stays.why}`
                                    : accountSaid!.words}
                            </span>
                        ) : null}
                        {moveHeld && !accountInMenu ? (
                            <HostButton action="accounts.move-now" of={agent.id} type="button" size="xs" className="shrink-0 whitespace-nowrap" data-action="move-held" title={MOVE_NOW_TITLE} run={moveHeld}>Move now</HostButton>
                        ) : null}
                        {actions.moveNow && onMoveNow && session?.account?.stays ? (
                            // It does not move by itself: Restart starts it FRESH there, asked first (MoveFreshConfirm).
                            <span className="relative shrink-0">
                                <Button size="xs"
                                    type="button"
                                    data-action="move-now"
                                    data-fresh="true"
                                    title={`Start it on ${session.account.stays.label} with a new chat (asked first)`}
                                    onClick={() => setAskFresh(true)}
                                    className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--warning)] bg-[var(--warning)]/10 px-2 py-0.5 text-xs text-[var(--fg-1)] hover:bg-[var(--warning)]/20 ${WARNING_IN_DARK}`}
                                >
                                    {`Restart on ${session.account.stays.label} now`}
                                </Button>
                                {askFresh ? (
                                    <span className="absolute right-0 top-full z-50 mt-1 block w-72">
                                        <MoveFreshConfirm of={agent.id} to={session.account.stays.label} onConfirm={() => Promise.resolve(onMoveNow(agent.id, { fresh: true })).then((r) => { if (!isNo(r)) setAskFresh(false); return r; })} onCancel={() => setAskFresh(false)} />
                                    </span>
                                ) : null}
                            </span>
                        ) : null}
                        {actions.resumeLimit && onResumeLimit ? (
                            <HostButton action="agent.resume-limit" of={agent.id} size="xs"
                                type="button"
                                data-action="resume-limit"
                                title={session?.account ? `Resume now: every agent on ${session.account.label} waiting for its rate limit goes on` : `Resume now — every ${agent.provider} agent waiting for the rate limit goes on`}
                                run={() => onResumeLimit(agent.id)}
                                className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--border-1)] px-2 py-0.5 text-xs text-[var(--fg-1)] hover:bg-[var(--bg-2)]"
                            >
                                Resume now
                            </HostButton>
                        ) : null}
                        </span>
                    ) : null}
                            <TynnSyncMark sync={tynnSync} />
                            {/* CHAT: the way to talk to this agent (the flyout); its destination rides data-nav. Not drawn when the chat is on the page. */}
                            {chatInView ? null : (
                                <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-action="chat" data-nav={chatRoute} onClick={() => onNavigate(chatRoute)} aria-label="Chat" title="Chat (⌘J)" className={BAR_ACTION}>
                                    <Icon name="message-square" size="xs" />
                                </Button>
                            )}
                            {/* Take over and Open TUI only where this window can open one: a button with nothing behind it is not drawn. */}
                            {onTakeOver ? (
                                <HostButton action="agent.take-over" of={agent.id} underWay={takingOver} variant="ghost" size="xs" labelClassName="contents" type="button" data-action="take-over" run={() => onTakeOver(agent.id)} aria-label="Take over" title="Take over (⌘⇧T)" className={BAR_ACTION}>
                                    <Icon name="square-terminal" size="xs" />
                                </HostButton>
                            ) : null}
                            {/* In the error state (the board): the agent's TUI, to diagnose it — called what it is, never "terminal" (Tynn #851). */}
                            {actions.openTerminal && onTakeOver ? (
                                <HostButton action="agent.take-over" of={agent.id} underWay={takingOver} variant="ghost" size="xs" labelClassName="contents" type="button" data-action="open-tui-header" aria-label="Open TUI" title="Open the agent’s TUI: diagnostics and logins" run={() => onTakeOver(agent.id)} className={BAR_ACTION}>
                                    <Icon name="app-window" size="xs" />
                                </HostButton>
                            ) : null}
                    {ops && menu.length > 0 ? (
                        <>
                            {/* RESTART — THE ONE (genie#1238): whenever it has a session, running or Broken; primary when Broken.
                                It keeps the conversation, starts a Broken agent again and sends what it is owed. */}
                            {actions.restart ? (
                                <HostButton action="agent.restart" of={agent.id} underWay={session?.starting === true || session?.account?.restarting === true} variant={actions.openTerminal ? 'default' : 'ghost'} {...(actions.openTerminal ? { color: 'blue' as const } : {})} className={actions.openTerminal ? BAR_SQUARE : BAR_ACTION} size="xs" icon="rotate-ccw"
                                    type="button"
                                    data-action="restart"
                                    title="Restart — same conversation; anything not yet delivered to it is sent once it is up"
                                    run={() => ops.onRestart('graceful')}
                                    aria-label="Restart"
                                />
                            ) : null}
                            <HostMenu asks={[...menu.map((item) => askOf(item.id, agent.id, session?.startedAt)), ...(moveHeld && accountInMenu ? [{ action: 'accounts.move-now' as const, of: agent.id }] : [])]}>{({ busy }) => <Dropdown placement="bottom-end">
                                <Dropdown.Trigger>
                                    <Button size="xs" labelClassName="contents" type="button" data-action="agent-more" aria-label="More operations" aria-busy={busy ? true : undefined} title="More" className={BAR_ACTION}>
                                        <Icon name={busy ? 'loader' : 'ellipsis'} size="xs" className={busy ? 'animate-spin' : ''} />
                                    </Button>
                                </Dropdown.Trigger>
                                <Dropdown.Items>
                                    {accountInMenu ? <p data-menu-account="" title={accountInMenu.title} className="border-b border-[var(--border-1)] px-3 py-1.5 text-[11px] text-[var(--fg-3)]">{accountInMenu.words}</p> : null}
                                    {moveHeld && accountInMenu ? (
                                        <HostItem action="accounts.move-now" of={agent.id} run={moveHeld}>
                                            <span data-menu-move-held="" className="flex flex-col"><span>Move now</span><span className="text-[11px] text-[var(--fg-4)]">What it runs is stopped, and it starts that again</span></span>
                                        </HostItem>
                                    ) : null}
                                    {menu.map((item) => (
                                        <HostItem key={item.id} {...askOf(item.id, agent.id, session?.startedAt)} danger={item.danger} run={() => act(item.id)}>
                                            <span className="flex flex-col"><span>{item.label}</span><span className="text-[11px] text-[var(--fg-4)]">{item.hint}</span></span>
                                        </HostItem>
                                    ))}
                                </Dropdown.Items>
                            </Dropdown>}</HostMenu>
                        </>
                    ) : null}
                        </span>
                    </>
                );
                if (strip) {
                    const { onPlanToggle, ...shown } = strip;
                    return (
                        <ErrorBoundary surface="Tab strip" resetKeys={[agent.id]}>
                            <AgentPageTabs {...shown} current={{ kind: 'agent', id: agent.id }} path={agent.cwd ?? null} trailing={barEnd} {...(onPlanToggle ? { planToggle: { open: planOpen === true, onToggle: onPlanToggle } } : {})} />
                        </ErrorBoundary>
                    );
                }
                return (
                    <TopBar trailing={barEnd}>
                        <Tabs activeTab="self" onTabChange={() => {}} className="flex min-w-0 items-stretch">
                            <Tabs.List className="items-stretch border-b-0">
                                <Tabs.Tab value="self" data-agent-name="" {...(agent.cwd ? { title: agent.cwd } : {})} className="flex shrink-0 items-center border-b-2 border-[var(--fg-1)] px-3 py-0 text-[12px] font-normal text-[var(--fg-1)] dark:border-[var(--fg-1)] dark:text-[var(--fg-1)]">{agent.name}</Tabs.Tab>
                            </Tabs.List>
                        </Tabs>
                    </TopBar>
                );
            })()}

            {/* EVERYTHING UNDER THE BAR is the page's body: notices, then the content. */}
            <div data-view-body="" className="flex min-h-0 flex-1 flex-col">
            <TynnKeyStrip key={agent.id} state={tynnKey} onRenew={ops?.onRenewTynnKey} />
            <TynnSyncStrip key={`${agent.id} sync`} agentId={agent.id} sync={tynnSync} onSettle={ops?.onSettleSync} />
            {ops?.lastOutcome ? (
                <p data-ops-outcome className="shrink-0 border-b border-[var(--border-1)] px-5 py-2 text-xs text-[var(--fg-2)]">{ops.lastOutcome}</p>
            ) : null}
            {ops?.diagnosis ? (
                <p data-diagnosis={ops.diagnosis.state} data-diagnosis-fault={ops.diagnosis.fault ? '' : undefined} className={`shrink-0 border-b border-[var(--border-1)] px-5 py-2 text-xs ${ops.diagnosis.fault ? 'text-[var(--danger)]' : 'text-[var(--fg-3)]'}`}>
                    <span className="font-semibold">{ops.diagnosis.state}</span>
                    {ops.diagnosis.cause ? <span> — {ops.diagnosis.cause}</span> : null}
                    {ops.diagnosis.repair ? <span> · repair: {REPAIR_LABEL(ops.diagnosis.repair)}</span> : null}
                </p>
            ) : null}
            {ops?.deletePreview && !looking ? (
                <RemoveAgentForm
                    agentId={agent.id}
                    agentName={agent.name}
                    running={session?.running === true}
                    plan={ops.deletePreview}
                    onConfirm={(also, handoff) => ops.onConfirmDelete(ops.deletePreview!.outcome, also, handoff)}
                    onCancel={ops.onCancelDelete}
                    className="shrink-0 border-b border-[var(--warning)] bg-[var(--bg-1)] px-5 py-3"
                />
            ) : null}

            {/* As wide as the page: the stream between its two columns can be a few letters wide (Tynn #1251). */}
            {active === 'stream' && session?.notSaved ? (
                <div data-stream-not-saved="" className="mx-3 my-2 shrink-0 rounded-[10px] border border-[var(--danger)] bg-[var(--bg-1)] px-3 py-2">
                    <ChatNotSaved key={agent.id} agentId={agent.id} state={session.notSaved} onSave={onSaveChat ? () => onSaveChat(agent.id) : undefined} />
                </div>
            ) : null}

            {/* THE NOTICES OF THE STREAM (Tynn #1251), over the full width: in the work stream's own column, between Turns and the Active
                plan, one had 66 px at a 1280 px window with the chat open: a letter to a line. A tall one scrolls here. */}
            {active === 'stream' ? (
                <div data-view-notices="" className="max-h-[60%] shrink-0 overflow-y-auto border-b border-[var(--border-1)] empty:hidden">
                    {heldWords ? <StartHeld words={heldWords} spin={startHeld || coming?.phase === 'starting' || coming?.phase === 'ending'} retry={heldRetry} className="mx-3 my-2 shrink-0 rounded-[10px] border border-[var(--border-1)] bg-[var(--bg-1)] px-3 py-2" />
                        : <ProviderStartRefusal reason={startRefusal} {...(ops?.onChooseProviderProgram && !looking ? { onChoose: (provider: string) => ops.onChooseProviderProgram!(provider).then((r) => { if (r.ok) onStart?.(agent.id); return r; }) } : {})} />}
                    {/* THE ERROR CARD (the board): the turn did not finish, and nothing after the break was received. */}
                    {session?.failure?.start ? (
                        <div data-stream-error="" className="mx-3 my-2 shrink-0 rounded-[10px] border border-[var(--danger)] bg-[var(--bg-1)] px-3 py-2">
                            <StartFailureCard key={agent.id} agentId={agent.id} programsAtWork={programsAtWork} failure={session.failure.start} onFix={onFixStart ? (fix) => onFixStart(agent.id, fix) : undefined} instead={startInstead} />
                        </div>
                    ) : session?.failure ? (
                        <div data-stream-error="" className="mx-3 my-2 shrink-0 rounded-[10px] border border-[var(--danger)] bg-[var(--bg-1)] px-3 py-2 text-[12px]">
                            <div className="flex items-start gap-2 font-mono text-[12px] text-[var(--danger)]">
                                <Icon name="circle-alert" size="xs" className="mt-0.5 shrink-0" />
                                <span>{session.failure.reason}</span>
                                {session.providerStop?.code === session.failure.reason && session.providerStop.count > 1 ? <span data-stream-stop-count="">{session.providerStop.count} times</span> : null}
                            </div>
                            {session.failure.note ? <p data-failure-note="" className="mt-1 text-[13px] text-[var(--fg-1)] [overflow-wrap:anywhere]">{session.failure.note}</p> : null}
                            {/* No turn had begun where the start itself failed (Tynn #1246): nothing is said of one. */}
                            {session.providerStop?.code === session.failure.reason ? <p className="mt-1 text-[var(--fg-3)]">{session.providerStop.words}</p> : session.failure.atStart ? null : <p className="mt-1 text-[var(--fg-3)]">The turn did not finish. The last tool call has no result.</p>}
                            {session.providerStop?.code === session.failure.reason ? <ProviderQuote message={session.providerStop.providerMessage} details={session.providerStop.providerDetails} /> : null}
                        </div>
                    ) : null}

                    {/* The question it stopped at. The bar does not scroll with the ledger, so it is never parked out of sight. */}
                    {approval && placement === 'stream' ? (
                        <ApprovalCard
                            key={approval.request}
                            approval={approval}
                            answering={answeringApproval ?? null}
                            refusal={approvalRefusal ?? null}
                            onAnswer={(id, note) => onAnswerApproval?.(id, note)}
                            keys={approvalKeys}
                            agentName={agent.name}
                            onTrustWorkspace={onTrustWorkspace}
                        />
                    ) : null}

                    {approval && placement === 'chat' ? <ApprovalMarker where="the chat" /> : null}
                    {approval && placement === 'toast' ? <ApprovalMarker where="the toast at the bottom left" item={`approval:${agent.id}`} /> : null}
                </div>
            ) : null}

            {/* A container: the Active plan column yields when the view itself is narrow (Tynn #1062). */}
            <div className="@container flex min-h-0 flex-1">
                {index && indexNumbers ? (
                    <nav data-index-column="collapsed" className="flex min-h-0 w-[52px] shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-r border-[var(--border-1)] px-1 py-3">
                        <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-index-toggle="expand" aria-label="Expand the turns column" title="Expand" onClick={toggleIndex} className="mb-1.5 rounded-md p-1 text-[var(--fg-4)] hover:bg-[var(--bg-1)] hover:text-[var(--fg-2)]">
                            <Icon name="chevron-right" size="xs" />
                        </Button>
                        {turnNumbers(index).map((t) => {
                            const door = `genie://agent/${agent.id}?tab=stream&at=${t.rowId}`;
                            return (
                                <Button variant="ghost" size="xs" labelClassName="contents" key={t.id} type="button" data-index-number={t.n} {...(t.live ? { 'data-live': t.live } : {})} data-nav={door} title={`Turn ${t.n}`} onClick={() => onNavigate(door)} className={`flex w-full items-center justify-center gap-1 rounded-md py-1 font-mono text-[11px] text-[var(--fg-2)] ${t.selected ? 'bg-[var(--bg-2)]' : 'hover:bg-[var(--bg-1)]'}`}>
                                    {t.live ? <span className={`size-1.5 shrink-0 animate-pulse rounded-full ${INDEX_LIVE[t.live]}`} /> : null}
                                    {t.n}
                                </Button>
                            );
                        })}
                    </nav>
                ) : index ? overTheWork(
                    <nav data-index-column="" className={`flex min-h-0 w-[216px] shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-[var(--border-1)] px-2 py-3 ${turnsNarrow ? 'absolute inset-y-0 left-0 z-20 bg-[var(--surface)] shadow-xl' : ''}`}>
                        {index.map((section, i) => (
                            <div key={section.title} className="mb-3.5 flex shrink-0 flex-col gap-0.5">
                                <h2 className="flex items-center px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-[.04em] text-[var(--fg-4)]">
                                    <span className="flex-1">{section.title}</span>
                                    {i === 0 ? (
                                        <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-index-toggle="collapse" aria-label="Collapse the turns column to its numbers" title="Collapse" onClick={toggleIndex} className="rounded-md p-0.5 normal-case hover:bg-[var(--bg-1)] hover:text-[var(--fg-2)]">
                                            <Icon name="chevron-left" size="xs" />
                                        </Button>
                                    ) : null}
                                </h2>
                                {section.items.map((item) => {
                                    const door = `genie://agent/${agent.id}?tab=stream&at=${item.rowId}`;
                                    return (
                                        <Button size="xs" labelClassName="contents"
                                            key={item.id}
                                            type="button"
                                            data-index-item={item.id}
                                            {...(item.live ? { 'data-live': item.live } : {})}
                                            data-nav={door}
                                            onClick={() => { setIndexOver(false); onNavigate(door); }}
                                            className={`justify-start flex w-full flex-col items-start gap-0.5 rounded-md px-2 py-1.5 text-left ${item.selected ? 'bg-[var(--bg-2)]' : 'hover:bg-[var(--bg-1)]'}`}
                                        >
                                            <span className="flex w-full items-center gap-1.5 text-[12px] text-[var(--fg-1)]">
                                                {item.live ? <span className={`size-1.5 shrink-0 animate-pulse rounded-full ${INDEX_LIVE[item.live]}`} /> : null}
                                                {item.id.startsWith('file:')
                                                    ? <span title={item.label} className="flex min-w-0 flex-1 font-mono"><FilePath text={item.label} nameAt={nameAt(item.label)} /></span>
                                                    : <span className={`truncate ${item.mono ? 'font-mono' : ''}`}>{item.label}</span>}
                                            </span>
                                            {item.meta ? <span className="w-full truncate font-mono text-[10px] text-[var(--fg-4)]">{item.meta}</span> : null}
                                        </Button>
                                    );
                                })}
                            </div>
                        ))}
                    </nav>
                ) : null}
                {/* THE WORK, a container of its own: in a narrow one its rows and filters are drawn for it (Tynn #1297). */}
                <div data-work="" className="@container/work flex min-h-0 min-w-0 flex-1 flex-col">
                    {active === 'stream' ? (
                        <>
                            {/* The board's empty state draws no chips: counts over nothing are furniture. */}
                            {helped && helper ? <HelperWorkHead id={helper} work={helped} onLeave={() => onNavigate(`genie://agent/${agent.id}?tab=stream`)} /> : null}
                            {layout === 'turns' || rows.length === 0 || helped ? null : <ChipsRow chips={chips} selected={lanes} onChange={(next) => onLanes?.(next)} find={findQuery} onFind={setOwnFind} findRef={findRef} matches={findMatches} />}
                            {drawerOpen && !helped ? <Lanes rows={activity} range={range} onRange={(next) => onRange?.(next)} /> : null}

                            <div className="min-h-0 flex-1">
                                {cards ? (
                                    <TurnCards cards={cards} rows={shownRows} durations={prepared.durations} calls={calls} deliveries={prepared.deliveries} coming={nextRun} activity={activity} agentName={agent.name} root={workspace?.path} onPlan={onPlan} selectedId={selectedId} onSelect={onSelect} />
                                ) : (
                                <Stream
                                    rows={rows}
                                    prepared={prepared}
                                    calls={calls}
                                    coming={nextRun}
                                    range={helped ? null : range}
                                    findQuery={helped ? '' : findQuery}
                                    lanes={helped ? null : lanes}
                                    only={helped?.steps}
                                    at={at}
                                    selectedId={selectedId}
                                    cursorId={cursorId}
                                    onSelect={onSelect}
                                    agentName={agent.name}
                                    root={workspace?.path}
                                    onPlan={onPlan}
                                    live={session?.running === true && session.turnState === 'working'}
                                    parked={parkedDivider(session, now ?? (() => Date.now()))}
                                    persona={persona}
                                    markup={streamMarkup}
                                    loadToolOutput={agentToolOutput}
                                    silentCall={silentEntry}
                                    onChat={() => onNavigate(chatRoute)}
                                    onEditPersona={workspaceFiles ? () => onNavigate(workspaceFiles) : undefined}
                                />
                                )}
                            </div>
                        </>
                    ) : null}

                    {/* CHANGES: the files this agent changed this session (the host's own groups — never a guess), each opening in the panel. */}
                    {active === 'changes' ? (
                        <div className="flex min-h-0 flex-1">
                            <div data-agent-changes={agent.id} className={`${changeOpen ? 'w-72 shrink-0 border-r border-[var(--border-1)]' : 'flex-1'} min-h-0 overflow-y-auto px-5 py-3`}>
                                {changes === null ? (
                                    <p className="text-[13px] text-[var(--fg-3)]">No changes from {agent.name} this session.</p>
                                ) : (
                                    <ul className="flex flex-col gap-0.5">
                                        {changes.map((path) => (
                                            <li key={path}>
                                                <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-agent-change={path} onClick={() => setChangeOpen(path)} className={`justify-start flex w-full items-center gap-2 rounded-md px-2 py-1 text-left font-mono text-[12px] ${changeOpen === path ? 'bg-[var(--bg-3)] text-[var(--fg-1)]' : 'text-[var(--fg-2)] hover:bg-[var(--bg-2)]'}`}>
                                                    <Icon name="file-code" className="h-3.5 w-3.5 shrink-0 text-[var(--success)]" />
                                                    <span className="truncate">{path}</span>
                                                </Button>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </div>
                            {changeOpen && files && workspace ? (
                                <div className="min-h-0 min-w-0 flex-1">
                                    <FilesPanelContainer key={changeOpen} workspace={workspace} files={files} pinned={false} single={changeOpen} onPin={() => {}} onClose={() => setChangeOpen(null)} />
                                </div>
                            ) : null}
                        </div>
                    ) : null}

                    {/* TERMINAL (observed, §4.2): the TUI's own terminal, attached here as a SECOND view of the same pty (§6.5). */}
                    {/* AGENT SETTINGS (Tynn #800; in sub-tabs since agent-management parity item 3 — the owner, 2026-10-21: "the
                        whole agent settings UX is very clunky with a lot of scrolling and wasted space"). Genie 1's shape: short
                        tabs of labelled fields — General, Permissions, IssueWatch, Persona, Skills — one at a time, the budget as
                        a strip above them. Which tab holds which control is `core/agent-settings-view.ts`. */}
                    {active === 'settings' ? (() => {
                        const sections = settingsSections({
                            name: agent.name, workspaceId: agent.workspaceId,
                            fidelity: agent.fidelity, provider: agent.provider, ops: ops !== undefined,
                            model: ops?.onSetModel !== undefined, tools: ops?.onSetPermissions !== undefined, autonomous: ops?.onSetAutoApprove !== undefined,
                            manageTabs: ops?.onSetManageTabs !== undefined, drivePages: ops?.onSetDrivePages !== undefined,
                            issueWatch: ops?.onSetIssueWatch !== undefined && ops.issueWatch !== undefined,
                            persona: persona !== null, skills: session?.extensions != null || (ops?.skillsOff?.length ?? 0) > 0, mcp: ops?.mcp !== undefined,
                            tui: onTakeOver !== undefined,
                            appWakeCap: ops?.onSetAppWakeCap !== undefined,
                        });
                        const shown = settingsSectionShown(sections, ownSettingsSection ?? settingsSectionProp);
                        const has = new Set(sections.find((s) => s.id === shown)?.controls ?? []);
                        const beside = controlOutcome(touched, ops?.lastOutcome ?? null);
                        const outcomeFor = (c: SettingsControl) => (beside?.control === c ? <span data-control-outcome={c} className="ml-2 text-[var(--fg-2)]">{beside.text}</span> : null);
                        const touch = (c: SettingsControl) => setTouched({ control: c, before: ops?.lastOutcome ?? null });
                        const rowClass = 'flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--border-1)] py-2 last:border-b-0';
                        const labelClass = 'w-44 shrink-0 text-[var(--fg-2)]';
                        // Help is there whole (Tynn #1676): what a setting lets an agent do is read before it is pressed, never cut to a few letters.
                        // With little room it takes a line of its own. `room` is the longest it can become, kept free: no row under it moves.
                        const help = (text: string, room?: string) => <span data-explains="" {...(room ? { 'data-room': room } : {})} className={`min-w-[min(15rem,100%)] flex-1 text-[11px] leading-snug text-[var(--fg-4)] [overflow-wrap:anywhere] ${room ? 'grid after:invisible after:[grid-area:1/1] after:content-[attr(data-room)]' : ''}`}>{room ? <span className="[grid-area:1/1]">{text}</span> : text}</span>;
                        const stricter = `A stricter setting stops what ${agent.name} is doing and starts it again, on the same conversation.`, waiting = 'A shell command already waiting on you is answered by the new setting.';
                        const selectClass = 'rounded-md border border-[var(--border-1)] bg-transparent px-1 py-0.5';
                        const showStrip = budget || budgetLimit !== null || headroom || policy || session?.mcpServers || note;
                        return (
                            <div data-agent-settings="" className="flex min-h-0 flex-1 flex-col text-xs">
                                {isOsAgent(agent) ? <p data-os-agent-policy="" className="shrink-0 border-b border-[var(--border-1)] px-4 py-2 text-[var(--fg-3)]">{OS_AGENT_POLICY_NOTE}</p> : null}
                                {/* BUDGET, a strip (the owner: no half-empty column): context, cost and turns, the limit, the MCP, headroom. */}
                                {showStrip ? (
                                    <section data-rail="budget" data-settings-strip="" className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-[var(--border-1)] px-5 py-2 text-[11px] text-[var(--fg-3)]">
                                        {budget ? (
                                            <span className="flex items-center gap-2 font-mono">
                                                ctx {Math.round(budget.used / 1000)}k/{Math.round(budget.size / 1000)}k
                                                <span className="block h-1 w-24 overflow-hidden rounded-sm bg-[var(--bg-3)]">
                                                    <span
                                                        data-budget-bar={budget.pct}
                                                        className={`block h-full ${budget.pct >= 90 ? 'bg-[var(--danger)]' : budget.pct >= 80 ? 'bg-[var(--warning)]' : 'bg-[var(--sky-400)]'}`}
                                                        style={{ width: `${budget.pct}%` }}
                                                    />
                                                </span>
                                            </span>
                                        ) : null}
                                        {/* No Cost at all when the provider reports none (codex): not `$0.00`, which claims the work was free. */}
                                        {budget && sessionCost ? (
                                            <span data-rail-cost title={sessionCost.title} className="font-mono">{`${sessionCost.text} · ${budget.turns} turns`}</span>
                                        ) : budget ? (
                                            <span className="font-mono">{budget.turns} turns</span>
                                        ) : null}
                                        {budgetLimit !== null ? (
                                            <span data-budget-limit={budgetLimit} className="text-[var(--warning)]">
                                                limit ${budgetLimit}/day — unenforceable: this provider reports no cost, so nothing will park
                                            </span>
                                        ) : null}
                                        {headroom ? (
                                            <span data-rail-headroom title={headroomTitle(headroom)} className={`font-mono ${headroom.over || headroom.leftPct < 10 ? 'text-[var(--warning)]' : ''}`}>{headroomLine(headroom, session?.account?.label ?? null, clock())}</span>
                                        ) : null}
                                        {/* Whether this session was STARTED with Genie's MCP — the servers the host handed the driver. */}
                                        {session?.mcpServers ? (
                                            session.mcpServers.includes('genie') ? (
                                                <span data-rail-mcp="given" className="flex items-center gap-2">Genie’s MCP — given to this session <Button size="xs" type="button" data-door="mcp-tools" onClick={() => onNavigate('genie://settings/mcp')} className="rounded-md border border-[var(--border-1)] px-1.5 text-[11px] hover:bg-[var(--bg-2)]">its tools →</Button></span>
                                            ) : session.starting === true ? (
                                                // Its servers are still being prepared (Tynn #1230): nothing is missing yet.
                                                <span data-rail-mcp="starting">This session is starting. Genie’s MCP connects with it.</span>
                                            ) : !session.running ? null : (
                                                <span data-rail-mcp="missing" className="text-[var(--warning)]">This session was not given Genie’s MCP — it started before the server was listening. Restart it to connect.</span>
                                            )
                                        ) : null}
                                        {/* The note under the bar (the board): compaction expected / compacted at / last reported. */}
                                        {note ? (
                                            <span data-context-note={note.tone} className={`basis-full ${note.tone === 'bad' ? 'text-[var(--danger)]' : note.tone === 'warn' ? 'text-[var(--warning)]' : ''}`}>{note.text}</span>
                                        ) : null}
                                        {policy ? <span data-approval-policy className="basis-full">{policy}</span> : null}
                                    </section>
                                ) : null}

                                {sections.length > 0 ? (
                                    <div data-settings-tabs="" className="flex min-h-8 shrink-0 items-center gap-1 border-b border-[var(--border-1)] px-5 py-1">
                                        <Tabs activeTab={shown ?? ''} onTabChange={(id) => setOwnSettingsSection(id as SettingsSection)} variant="pills">
                                            <Tabs.List className="flex-wrap gap-1 bg-transparent p-0 dark:bg-transparent">
                                                {sections.map((s) => (
                                                    <Tabs.Tab
                                                        key={s.id}
                                                        value={s.id}
                                                        data-settings-tab={s.id}
                                                        className={`whitespace-nowrap rounded-md px-2 py-0.5 text-[12px] shadow-none ${s.id === shown ? 'bg-[var(--bg-3)] font-medium text-[var(--fg-1)] dark:bg-[var(--bg-3)] dark:text-[var(--fg-1)]' : 'font-normal text-[var(--fg-3)] hover:bg-[var(--bg-2)] dark:text-[var(--fg-3)]'}`}
                                                    >
                                                        {s.label}
                                                    </Tabs.Tab>
                                                ))}
                                            </Tabs.List>
                                        </Tabs>
                                    </div>
                                ) : null}

                                {shown ? (
                                    <div className="min-h-0 flex-1 overflow-y-auto">
                                        <OnlyLookLine className="mx-auto max-w-[820px] px-5 pt-3" />
                                        <LookOff>
                                        <div data-settings-section={shown} className="mx-auto max-w-[820px] px-5 py-3">
                                            {/* ── GENERAL: provider and model first (the owner's first ask), mode, run controls; Remove at the foot. */}
                                            {ops && has.has('provider') ? (
                                                <div data-settings-row="provider-model" className="grid grid-cols-1 gap-3 border-b border-[var(--border-1)] pb-3 md:grid-cols-2">
                                                    {/* PROVIDER: the CLI it runs on; changing it is Switch driver — identity, inbox and history stay, and
                                                        the agent starts a NEW conversation there (a provider's conversation is its own). */}
                                                    <section data-rail="provider" data-agent-provider={agent.provider}>
                                                        <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-[.04em] text-[var(--fg-4)]">Provider</h3>
                                                        <Select list={ACP_PROVIDERS.map((p) => ({ value: p, label: providerName(p) }))} prefix={<ProviderLogo provider={agent.provider} />} value={agent.provider} disabled={ops.providerSwitch?.kind === 'working'} aria-busy={ops.providerSwitch?.kind === 'working'} onValueChange={(to) => { if (to !== agent.provider) { touch('provider'); void ops.onSwitchDriver(to); } }} aria-label={`${agent.name}'s provider`} />
                                                        <p className="mt-1 flex min-w-0 items-center text-[11px]">{help('Its conversation comes with it. Switching back resumes the old one.')}</p>
                                                        {/* WHERE THE SWITCH STANDS, beside it (genie#1569): a refusal used to be a silent flash back. */}
                                                        <ProviderSwitchStatus agentId={agent.id} state={ops.providerSwitch} onRetry={(to) => ops.onSwitchDriver(to)} />
                                                    </section>
                                                    {/* MODEL: the PROVIDER's list (prism-acp 0.22), what the agent starts with, and what it runs. Never one Genie made up. */}
                                                    {has.has('model') ? (() => {
                                                        const choices = ops.models;
                                                        const listed = choices !== undefined && choices !== 'loading' && choices.ok ? choices : null;
                                                        // IN USE: the running session's own answer (modelState) — a provider list asked before any session
                                                        // knows only the provider's default, which is not a reading of this agent.
                                                        const inUseId = listed?.inUse ?? (listed?.source === 'session' ? listed.current : null);
                                                        const inUse = inUseId === null ? null : listed?.models.find((m) => m.modelId === inUseId) ?? null;
                                                        const reading = inUse ? inUse.resolvedModel ?? inUse.name : inUseId ?? session?.model ?? null;
                                                        const defaultEntry = listed?.models.find((m) => m.isDefault === true) ?? null;
                                                        const selected = ops.model ?? defaultEntry?.modelId ?? '';
                                                        const selectedEntry = listed?.models.find((m) => m.modelId === selected) ?? null;
                                                        const unlisted = listed && ops.model && !listed.models.some((m) => m.modelId === ops.model) ? ops.model : null;
                                                        const refresh = ops.onRefreshModels ? (
                                                            <HostButton action="agent.models" of={agent.id} size="xs" type="button" data-action="models-refresh" run={() => ops.onRefreshModels?.()} className="ml-2 rounded-md border border-[var(--border-1)] px-1.5 py-0.5 hover:bg-[var(--bg-2)]">
                                                                Refresh list
                                                            </HostButton>
                                                        ) : null;
                                                        // A running agent switches without a restart (prism-acp 0.22 setModel): Claude's CLI at once, Codex
                                                        // with its next turn. Said as the select's tooltip — one line of help, not a paragraph.
                                                        const applies = agent.provider === 'codex'
                                                            ? `A change applies from ${agent.name}’s next turn — a turn already running finishes on the model it began with.`
                                                            : `A change applies at once — ${agent.name}’s running session switches models on the same conversation.`;
                                                        return (
                                                            <section data-rail-model={session?.model ?? ''} className="text-[11px] text-[var(--fg-3)]">
                                                                {/* The reading: what the provider says it runs — in the heading's place, so the select sits level with the provider's. What it resolved to alone: the select says its name too (Tynn #1676). */}
                                                                <p data-model-reported={reading ? 'yes' : 'no'} title={inUse ? modelLabel(inUse) : reading ?? undefined} className="mb-1 truncate text-[11px]">
                                                                    Model{' '}
                                                                    {reading ? (
                                                                        <span className="font-mono text-[var(--fg-2)]">{reading}</span>
                                                                    ) : ops.model ? (
                                                                        <span className="text-[var(--fg-4)]">not reported yet</span>
                                                                    ) : (
                                                                        <span className="text-[var(--fg-4)]">{"the provider's default"}</span>
                                                                    )}
                                                                </p>
                                                                {/* The owner, 2026-10-21: "make sure that the model selection for agents is using actual available
                                                                    options from the providers". The list is the provider's own answer; free text only when it could not be had. */}
                                                                {choices === 'loading' ? (
                                                                    <p data-model-list="loading" className="text-[var(--fg-4)]">Asking {agent.provider} for its models…</p>
                                                                ) : listed ? (
                                                                    <label data-model-list={listed.source} className="flex items-center" title={applies}>
                                                                        <HostChoice action="agent.setting" of={`${agent.id} model`} className="flex-1" value={ops.model ?? null} run={(next) => { touch('model'); return ops.onSetModel?.(next); }}>{({ change, busy }) => <select
                                                                            data-model-select={selected}
                                                                            value={selected}
                                                                            disabled={busy}
                                                                            aria-label={`Start ${agent.name} with`}
                                                                            onChange={(e) => change(chosenModel(e.target.value, listed))}
                                                                            className={`min-w-0 flex-1 ${selectClass}`}
                                                                        >
                                                                            {defaultEntry ? null : <option value="">{"the provider's default"}</option>}
                                                                            {unlisted ? <option value={unlisted}>{`${unlisted} — not in ${agent.provider}’s list`}</option> : null}
                                                                            {listed.models.map((m) => (
                                                                                <option key={m.modelId} value={m.modelId} title={m.description}>
                                                                                    {`${modelLabel(m)}${m.isDefault ? ' · default' : ''}${m.modelId === inUseId ? ' · in use' : ''}`}
                                                                                </option>
                                                                            ))}
                                                                        </select>}</HostChoice>
                                                                        {refresh}
                                                                    </label>
                                                                ) : (
                                                                    // NO FALLBACK (Tynn #608; the owner: "Do not use a pre compiled list"): with no list from the
                                                                    // provider there is nothing to choose from, only why, and Retry. What it starts with stays said.
                                                                    <>
                                                                        {choices !== undefined && !choices.ok ? (
                                                                            <p data-model-list="failed" className="mb-1 text-[var(--fg-4)]">
                                                                                Couldn’t get {agent.provider}’s list of models: {choices.reason}
                                                                                {ops.onRefreshModels ? (
                                                                                    <HostButton action="agent.models" of={agent.id} size="xs" type="button" data-action="models-retry" run={() => ops.onRefreshModels?.()} className="ml-2 rounded-md border border-[var(--border-1)] px-1.5 py-0.5 hover:bg-[var(--bg-2)]">
                                                                                        Retry
                                                                                    </HostButton>
                                                                                ) : null}
                                                                                {ops.onChooseProviderProgram ? <ProviderProgramChoice provider={agent.provider} reason={choices.reason} onChoose={() => ops.onChooseProviderProgram!(agent.provider)} /> : null}
                                                                            </p>
                                                                        ) : (
                                                                            <p data-model-list="unavailable" className="mb-1 text-[var(--fg-4)]">This window can’t ask {agent.provider} for its models.</p>
                                                                        )}
                                                                        {ops.model ? (
                                                                            <p className="text-[var(--fg-4)]">Starts with <span data-model-chosen={ops.model} className="font-mono text-[var(--fg-2)]">{ops.model}</span></p>
                                                                        ) : null}
                                                                    </>
                                                                )}
                                                                {/* The list is the running session's own, the provider not being reachable now: said, with why (Tynn #608). */}
                                                                {listed?.note ? <p data-model-note className="mt-1 text-[var(--fg-4)]">{listed.note}</p> : null}
                                                                {selectedEntry?.description || beside?.control === 'model' ? (
                                                                    <p className="mt-1 truncate text-[var(--fg-4)]">
                                                                        {selectedEntry?.description ? <span data-model-description={selectedEntry.modelId}>{selectedEntry.description}</span> : null}
                                                                        {outcomeFor('model')}
                                                                    </p>
                                                                ) : null}
                                                            </section>
                                                        );
                                                    })() : null}
                                                </div>
                                            ) : null}
                                            {ops && has.has('mode') ? (
                                                <div data-rail="mode" data-mode={ops.mode} className={rowClass}>
                                                    <span className={labelClass}>Mode</span>
                                                    <span className="rounded-md bg-[var(--bg-3)] px-2 py-0.5 font-medium">{ops.mode}</span>
                                                    <HostButton action="agent.setting" of={`${agent.id} mode`} size="xs" type="button" data-action={`mode-${ops.mode === 'manual' ? 'automated' : 'manual'}`} run={() => { touch('mode'); return ops.onSetMode(ops.mode === 'manual' ? 'automated' : 'manual'); }} className="rounded-md border border-[var(--border-1)] px-2 py-0.5 hover:bg-[var(--bg-2)]">
                                                        switch to {ops.mode === 'manual' ? 'automated' : 'manual'}
                                                    </HostButton>
                                                    {help('Mode is wording for the agent, not a permission boundary.')}
                                                    {outcomeFor('mode')}
                                                </div>
                                            ) : null}
                                            {ops?.onSetAppWakeCap && has.has('app-wake-cap') ? (
                                                <AppWakeCapControl agentId={agent.id} agentName={agent.name} cap={ops.appWakeCap ?? 6} onSet={(cap) => { touch('app-wake-cap'); return ops.onSetAppWakeCap?.(cap); }} outcome={outcomeFor('app-wake-cap')} />
                                            ) : null}
                                            {ops && has.has('run') ? (
                                                <div data-settings-row="run" className={rowClass}>
                                                    <span className={labelClass}>Run</span>
                                                    {runControls(agent, session?.running === true && onStop !== undefined).map((item) => (
                                                        <HostButton {...askOf(item.id, agent.id, session?.startedAt)} size="xs" key={item.id} type="button" data-run-action={item.id} title={item.hint} run={() => { touch('run'); return act(item.id); }} className="rounded-md border border-[var(--border-1)] px-2 py-0.5 hover:bg-[var(--bg-2)]">
                                                            {item.label}
                                                        </HostButton>
                                                    ))}
                                                    {outcomeFor('run')}
                                                </div>
                                            ) : null}
                                            {/* THE AGENT'S TUI (Tynn #851): Take Over on this agent, here and not on a button that opens a terminal —
                                                the owner: "a diagnostics ui only really and used for logins". */}
                                            {has.has('tui') && onTakeOver ? (
                                                <div data-settings-row="tui" className={rowClass}>
                                                    <span className={labelClass}>TUI</span>
                                                    <HostButton action="agent.take-over" of={agent.id} underWay={takingOver} size="xs" type="button" data-action="open-tui" title="Open the agent’s TUI in a window of its own" run={() => onTakeOver(agent.id)} className="flex items-center gap-1.5 rounded-md border border-[var(--border-1)] px-2 py-0.5 hover:bg-[var(--bg-2)]">
                                                        {takingOver ? null : <Icon name="square-terminal" size="xs" />}
                                                        {takingOver ? 'Opening…' : 'Open TUI'}
                                                    </HostButton>
                                                    {help('Diagnostics and logins.')}
                                                </div>
                                            ) : null}
                                            {/* REMOVE FROM WORKSPACE (the owner: "purge an agent ... or detach it"): the operations menu's own two items,
                                                set apart at the foot; each opens the same preview-and-confirm as the menu. */}
                                            {ops && has.has('remove') ? (
                                                <div data-settings-remove="" className="mt-6 rounded-lg border border-[var(--border-1)] px-3 py-2">
                                                    <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-[.04em] text-[var(--fg-4)]">Remove from workspace</h3>
                                                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                                                        {removeControls(agent).map((item) => (
                                                            <span key={item.id} className="flex items-center gap-2">
                                                                <HostButton {...askOf(item.id, agent.id, session?.startedAt)} size="xs" type="button" data-remove-action={item.id} run={() => { touch('remove'); return act(item.id); }} className={`rounded-md border px-2 py-0.5 ${item.danger ? 'border-[var(--danger)] text-[var(--danger)] hover:bg-[var(--bg-2)]' : 'border-[var(--border-1)] hover:bg-[var(--bg-2)]'}`}>
                                                                    {item.label}
                                                                </HostButton>
                                                                <span className="text-[11px] text-[var(--fg-4)]">{item.hint}</span>
                                                            </span>
                                                        ))}
                                                        {outcomeFor('remove')}
                                                    </div>
                                                </div>
                                            ) : null}

                                            {/* ── PERMISSIONS: one row each — label, control, ONE short line; the longer word is the row's tooltip. */}
                                            {ops && has.has('tools') ? (
                                                <label data-settings-row="tools" className={rowClass}>
                                                    <span className={labelClass}>Tools {agent.name} may use</span>
                                                    <HostChoice<AgentPermissions> action="agent.setting" of={`${agent.id} tools`} value={ops.permissions ?? 'all'} run={(to) => { touch('tools'); return ops.onSetPermissions?.(to); }}>{({ change, busy }) => <select data-permissions={ops.permissions ?? 'all'} value={ops.permissions ?? 'all'} disabled={busy} onChange={(e) => change(e.target.value === 'edits' ? 'edits' : e.target.value === 'ask' ? 'ask' : 'all')} className={selectClass}>
                                                        <option value="all">all tools</option>
                                                        <option value="ask">ask me before shell commands</option>
                                                        <option value="edits">edits only — shell refused</option>
                                                    </select>}</HostChoice>
                                                    {help(`${session?.running === true && session.asksNothing === true ? stricter : 'A change applies at once.'} ${waiting}`, `${stricter} ${waiting}`)}
                                                    {outcomeFor('tools')}
                                                </label>
                                            ) : null}
                                            {ops && has.has('access') ? (
                                                <label data-settings-row="access" className={rowClass}>
                                                    <span className={labelClass}>Who may message {agent.name}</span>
                                                    <HostChoice action="agent.setting" of={`${agent.id} access`} value={accessChoice(ops)} run={async (choice) => {
                                                        touch('access');
                                                        const next = accessFor(choice, ops.accessAgents);
                                                        // Two settings behind one list: the second is asked only after a yes to the first.
                                                        const scope = next.scope !== (ops.accessScope === 'specific' ? 'self' : ops.accessScope) ? await ops.onSetAccessScope(next.scope) : undefined;
                                                        if (isNo(scope)) return scope;
                                                        return (next.agents === null) !== !Array.isArray(ops.accessAgents) ? ops.onSetAccessAgents?.(next.agents) : scope;
                                                    }}>{({ change, busy }) => <select data-access-scope={ops.accessScope} value={accessChoice(ops)} disabled={busy} onChange={(e) => change(e.target.value as AccessChoice)} className={selectClass}>
                                                        <option value="none">nobody</option>
                                                        <option value="self">this workspace</option>
                                                        {ops.onSetAccessAgents ? <option value="self+chosen">this workspace + chosen agents</option> : null}
                                                        {ops.onSetAccessAgents ? <option value="chosen">chosen agents</option> : null}
                                                        <option value="all">any workspace here</option>
                                                    </select>}</HostChoice>
                                                    {outcomeFor('access')}
                                                </label>
                                            ) : null}
                                            {/* Chosen agents (Tynn #526): every awake workspace's agents, each its logo, name and workspace. */}
                                            {ops && has.has('access') && ops.onSetAccessAgents && Array.isArray(ops.accessAgents) && ops.accessScope !== 'all' ? (
                                                <div data-access-picker="" role="group" aria-label={`Agents who may message ${agent.name}`} className="flex max-h-56 flex-col gap-0.5 overflow-y-auto rounded-md border border-[var(--border-1)] px-2 py-1.5">
                                                    {(ops.accessCandidates ?? []).length === 0 ? <span className="text-[11px] text-[var(--fg-3)]">No other agents</span> : null}
                                                    {(ops.accessCandidates ?? []).map((c) => {
                                                        const chosen = ops.accessAgents!.includes(c.id);
                                                        return (
                                                            <div key={c.id} data-access-candidate={c.id} data-chosen={chosen ? 'true' : 'false'} className="flex items-center gap-2 py-0.5 text-[12px]">
                                                                <HostChoice<readonly string[]> action="agent.setting" of={`${agent.id} access-agents`} value={ops.accessAgents ?? []} run={(ids) => { touch('access'); return ops.onSetAccessAgents?.(ids); }}>{({ change, busy }) => <Checkbox checked={chosen} disabled={busy} aria-label={`${c.name} in ${c.workspaceName}`} onCheckedChange={(on) => change(toggleChosen(ops.accessAgents ?? [], c.id, on))} />}</HostChoice>
                                                                <ProviderLogo provider={c.provider} size="xs" />
                                                                <span className="font-medium text-[var(--fg-1)]">{c.name}</span>
                                                                <span className="truncate text-[var(--fg-3)]">{c.workspaceName}</span>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            ) : null}
                                            {ops && has.has('autonomous') ? (
                                                <label data-settings-row="autonomous" className={rowClass} title="Each one is recorded. Genie keeps an engine’s data on every remove; deleting data is always yours. Creating an agent always asks you. Applies to its next action.">
                                                    <span className={labelClass}>Autonomous</span>
                                                    <span data-auto-approve={ops.autoApprove ? 'on' : 'off'}><HostChoice action="agent.setting" of={`${agent.id} autonomous`} value={ops.autoApprove === true} run={(on) => { touch('autonomous'); return ops.onSetAutoApprove?.(on); }}>{({ change, busy }) => <Switch checked={ops.autoApprove === true} disabled={busy} onCheckedChange={change} aria-label={`${agent.name} is autonomous`} />}</HostChoice></span>
                                                    {help(`${agent.name} sets up services, processes, sites and terminals without asking you.${agent.provider === 'codex' ? ' Codex runs commands and edits files without asking, outside its sandbox.' : agent.provider === 'claude' ? ' Its shell commands run without asking too, unless its tools are edits only.' : ''}`)}
                                                    {outcomeFor('autonomous')}
                                                </label>
                                            ) : null}
                                            {ops && has.has('manage-tabs') ? (
                                                <label data-settings-row="manage-tabs" className={rowClass} title={`The workspace’s default agent always can, and asks you for each change unless it is autonomous.`}>
                                                    <span className={labelClass}>May manage workspace tabs</span>
                                                    <span data-manage-tabs={ops.manageTabs ? 'on' : 'off'}><HostChoice action="agent.setting" of={`${agent.id} manage-tabs`} value={ops.manageTabs === true} run={(on) => { touch('manage-tabs'); return ops.onSetManageTabs?.(on); }}>{({ change, busy }) => <Switch checked={ops.manageTabs === true} disabled={busy} onCheckedChange={change} aria-label={`${agent.name} may manage workspace tabs`} />}</HostChoice></span>
                                                    {help(`With this on, ${agent.name} adds, arranges and removes this workspace’s tabs and their panels without asking you.`)}
                                                    {outcomeFor('manage-tabs')}
                                                </label>
                                            ) : null}
                                            {ops && has.has('drive-pages') ? (
                                                <label data-settings-row="drive-pages" className={rowClass} title={`The workspace’s default agent always can, and asks you before a submit or a click that changes or deletes something.`}>
                                                    <span className={labelClass}>May drive pages</span>
                                                    <span data-drive-pages={ops.drivePages ? 'on' : 'off'}><HostChoice action="agent.setting" of={`${agent.id} drive-pages`} value={ops.drivePages === true} run={(on) => { touch('drive-pages'); return ops.onSetDrivePages?.(on); }}>{({ change, busy }) => <Switch checked={ops.drivePages === true} disabled={busy} onCheckedChange={change} aria-label={`${agent.name} may drive pages`} />}</HostChoice></span>
                                                    {help(`${agent.name} can read this workspace’s Genie site pages and fill their fields. With this on, ${agent.name} submits forms and clicks through them without asking you.`)}
                                                    {outcomeFor('drive-pages')}
                                                </label>
                                            ) : null}

                                            {/* ── ISSUEWATCH: delivery, then the kinds in three groups. */}
                                            {ops?.onSetIssueWatch && ops.issueWatch && has.has('issuewatch') ? (
                                                <IssueWatchSettings name={agent.name} prefs={ops.issueWatch} onSet={ops.onSetIssueWatch} />
                                            ) : null}

                                            {/* ── PERSONA: read-only here (editing is a later item). */}
                                            {persona && has.has('persona') ? (
                                                <section data-rail="persona">
                                                    <p className="font-mono text-[11px] text-[var(--fg-2)]">
                                                        {persona}
                                                        {/* The board's `· committed`: git's own word on the file the session runs on; nothing when git said nothing. */}
                                                        {personaGitShown ? <> · <span data-persona-git={personaGitShown} className={personaGitShown === 'committed' ? 'text-[var(--fg-3)]' : 'text-[var(--warning)]'}>{personaGitShown === 'committed' ? 'committed' : personaGitShown === 'modified' ? 'uncommitted changes' : 'not committed'}</span></> : null}
                                                    </p>
                                                    {personaShown ? (
                                                        <pre data-persona-text="" className="mt-2 whitespace-pre-wrap rounded-md bg-[var(--bg-1)] px-2.5 py-2 font-mono text-[11.5px] leading-[19px] text-[var(--fg-2)]">{personaShown.lines.join('\n')}</pre>
                                                    ) : null}
                                                    {personaShown?.truncated ? <p data-persona-clipped="" className="mt-1 text-[11px] text-[var(--fg-4)]">… more in the file</p> : null}
                                                    {personaError ? <p data-persona-error="" className="mt-1 text-[11px] text-[var(--warning)]">could not read it: {personaError}</p> : null}
                                                </section>
                                            ) : null}

                                            {/* ── SKILLS: what the agent's OWN CLI can run (the owner, 2026-10-14), read-only; run one from the chat's `/` menu. */}
                                            {/* ── MCP SERVERS: one switch each, kept on the agent, applied at its next session start (Tynn #628); its own tab (Tynn #1062). */}
                                            {ops?.mcp && has.has('mcp') ? (
                                                <McpServerSwitches rows={ops.mcp} notUsed={ops.codexNotUsed} onPutBack={ops.onPutBackEntry} agentName={agent.name} onSet={ops.onSetMcpServer} />
                                            ) : null}
                                            {ops?.appMcp && has.has('mcp') ? <AppMcpServers key={agent.id} {...ops.appMcp} agentId={agent.id} agentName={agent.name} /> : null}
                                            {/* A skill switched off stays listed while no session has reported the list, so it can be switched back on (Tynn #1114). */}
                                            {(session?.extensions || (ops?.skillsOff?.length ?? 0) > 0) && has.has('skills') ? (
                                                <SkillsAndCommands extensions={session?.extensions ?? { commands: [], plugins: null, subagents: null }} provider={agent.provider} agentName={agent.name} skillsOff={ops?.skillsOff} onSetSkill={ops?.onSetSkill} />
                                            ) : null}
                                        </div>
                                        </LookOff>
                                    </div>
                                ) : null}
                            </div>
                        );
                    })() : null}

                    {active === 'shells' ? <ShellsPanel shells={shells} agentName={agent.name} provider={agent.provider} /> : null}

                    {active === 'terminal' ? (
                        takeOver && terminals ? (
                            <ObservedTerminal key={takeOver.terminalId} terminalId={takeOver.terminalId} terminals={terminals} readOnly={terminalsReadOnly} />
                        ) : (
                            <p data-tab-unavailable="terminal" className="p-5 text-[13px] text-[var(--fg-3)]">
                                {takeOver ? 'This window has no terminal host, so the TUI cannot be shown here.' : `${agent.name}'s Take Over window is not open, so there is no terminal to show.`}
                            </p>
                        )
                    ) : null}

                    {/* ACTIVITY (observed): what Genie measured — bytes and when — and nothing it did not. */}
                    {active === 'activity' ? (
                        takeOver ? (
                            <div data-observed-activity={agent.id} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-5">
                                <div className="flex items-center gap-4">
                                    <div className="flex h-4 items-end gap-0.5 text-[var(--fg-4)]" title="Output over the last minute, in 5-second buckets">
                                        {activityBars(takeOver.bursts, clock()).map((b, i) => (
                                            <span key={i} data-activity-bar={i} className="w-[3px] rounded-[1px] bg-current" style={{ height: `${Math.max(1, b)}px` }} />
                                        ))}
                                    </div>
                                    <span className="font-mono text-[11px] text-[var(--fg-3)]">{lastOutputLabel(takeOver.lastOutputAt, clock())}</span>
                                </div>
                                {/* THE OUTPUT TIMELINE (the board's blind state): bytes out across the window's whole life, and the total. */}
                                <div className="flex items-center gap-4">
                                    <div data-output-histogram={agent.id} className="flex h-4 items-end gap-0.5 text-[var(--fg-4)]" title="Output over the whole window, start to now">
                                        {outputHistogram(takeOver.bursts, takeOver.startedAt, clock()).map((b, i) => (
                                            <span key={i} data-output-bar={i} className="w-[3px] rounded-[1px] bg-current" style={{ height: `${Math.max(1, b)}px` }} />
                                        ))}
                                    </div>
                                    <span data-output-total="" className="font-mono text-[11px] text-[var(--fg-3)]">{outputTotalLabel(takeOver.bursts, takeOver.startedAt, clock())}</span>
                                </div>
                                <ul className="flex flex-col divide-y divide-[var(--border-1)] text-[12px]">
                                    {activityLedger(takeOver.bursts).map((r) => (
                                        <li key={r.at} data-activity-burst={r.at} className="flex items-center gap-3 py-1">
                                            <span className="font-mono text-[11px] text-[var(--fg-4)]">{new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                                            <Icon name="square-terminal" className="h-3.5 w-3.5 text-[var(--fg-3)]" />
                                            <span className="font-mono text-[var(--fg-2)]">{r.label}</span>
                                        </li>
                                    ))}
                                </ul>
                                {/* FILES WRITTEN (the board's blind index): what changed on disk since this window opened. Not attributed — Genie does not guess the author. */}
                                {diskChanges ? (() => {
                                    const written = diskChanges.filter((c) => c.at >= takeOver.startedAt);
                                    return (
                                        <section data-observed-files-written={agent.id} className="flex flex-col gap-1">
                                            <h3 className="text-[11px] font-semibold uppercase tracking-[.04em] text-[var(--fg-4)]">Files written on disk since this window opened · not attributed</h3>
                                            {written.length === 0 ? (
                                                <p data-observed-files-none="" className="text-[12px] text-[var(--fg-3)]">None yet.</p>
                                            ) : (
                                                <ul className="flex flex-col divide-y divide-[var(--border-1)] text-[12px]">
                                                    {written.map((c) => (
                                                        <li key={c.path} data-observed-file={c.path} className="flex items-center gap-3 py-1">
                                                            <span className="font-mono text-[11px] text-[var(--fg-4)]">{new Date(c.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}</span>
                                                            <span className="font-mono text-[var(--fg-2)]">{c.path}</span>
                                                        </li>
                                                    ))}
                                                </ul>
                                            )}
                                        </section>
                                    );
                                })() : null}
                                {/* COMMITS (the board's blind index): git's own account of the workspace's repos since this window opened. */}
                                {commitsProblem ? <GitReadProblem reason={commitsProblem} of={`commits:${workspace?.id ?? ''}`} onRetry={() => readCommitsAgain.current()} /> : null}
                                {commits ? (
                                    <section data-observed-commits={agent.id} className="flex flex-col gap-1">
                                        <h3 className="text-[11px] font-semibold uppercase tracking-[.04em] text-[var(--fg-4)]">Commits since this window opened</h3>
                                        {commits.length === 0 ? (
                                            <p data-observed-commits-none="" className="text-[12px] text-[var(--fg-3)]">None yet.</p>
                                        ) : (
                                            <ul className="flex flex-col divide-y divide-[var(--border-1)] text-[12px]">
                                                {commits.map((c) => (
                                                    <li key={`${c.repo}:${c.sha}`} data-observed-commit={c.sha} className="flex items-center gap-3 py-1">
                                                        <span className="font-mono text-[11px] text-[var(--fg-4)]">{c.sha}</span>
                                                        <span className="min-w-0 flex-1 truncate text-[var(--fg-2)]">{c.subject}</span>
                                                        <span className="shrink-0 font-mono text-[11px] text-[var(--fg-4)]">{c.author} · {c.repo}</span>
                                                    </li>
                                                ))}
                                            </ul>
                                        )}
                                    </section>
                                ) : null}
                            </div>
                        ) : (
                            <p data-tab-unavailable="activity" className="p-5 text-[13px] text-[var(--fg-3)]">{agent.name}'s Take Over window is not open, so there is no activity to measure.</p>
                        )
                    ) : null}
                </div>

                {/*
                 * The right column, ONE 380px panel (the board): the Inspector — a diff, a tool's
                 * arguments — above Plan / Context / Cost. Inside the Agent view's own grid — **it
                 * is not a dock.** The dock slot belongs to chat, files and lists, and at most one
                 * of those is pinned at a time; this column is part of this surface and does not
                 * compete for that slot. The Inspector competes with the stream's height, never
                 * with the right edge, and never pushes the stream sideways: the stream shrinks.
                 */}
                {/*
                 * *"A section that can never populate is not drawn for that agent — absence of
                 * the rail, not an empty rail."*
                 *
                 * The first screenshot of this screen showed a 260px column with a left border
                 * and nothing inside it. An empty bordered panel reads as one that failed to
                 * load, and it costs a fifth of the width of the screen that matters most.
                 *
                 * EITHER panel is enough to draw it. Requiring both would hide a context
                 * warning on an agent that never reported a plan, which is most of them.
                 */}
                {railModeNow === 'strip' && !railOpen && railText ? (
                    <div data-right-column="strip" className="flex h-8 w-8 shrink-0 flex-col items-center border-l border-[var(--border-1)] bg-[var(--bg-1)]">
                        <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-action="expand-rail" title={railText} onClick={() => setRailOpen(true)} className="flex h-full w-full items-center justify-center text-[var(--fg-3)] hover:bg-[var(--bg-2)]">
                            <Icon name="panel-right" size="xs" />
                        </Button>
                        <span className="sr-only">{railText}</span>
                    </div>
                ) : null}
                {showColumn && (inspector || ended || termBlock) ? (
                <aside data-right-column="" className={`flex min-h-0 w-[380px] shrink-0 flex-col border-l border-[var(--border-1)] ${railModeNow === 'strip' ? 'absolute right-0 top-0 z-20 h-full bg-[var(--surface)] shadow-xl' : ''}`}>
                {railModeNow === 'strip' ? (
                    <Button variant="ghost" size="xs" type="button" data-action="collapse-rail" onClick={() => setRailOpen(false)} className="flex h-7 shrink-0 items-center gap-1.5 border-b border-[var(--border-1)] px-3 text-[11px] text-[var(--fg-3)] hover:bg-[var(--bg-2)]">Close</Button>
                ) : null}
                {inspector ? <Inspector content={inspector} onClose={() => onSelect(null)} embedded header={diffHeader(activity, selectedId, calls)} filesRoute={workspaceFiles} onNavigate={onNavigate} onRevert={revertSelected ?? undefined} revertOf={`${workspace?.id ?? ''}:${selectedId ?? ''}`} revertOutcome={revertOutcome} /> : null}
                {ended || termBlock ? (
                <div data-rail-column className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4 text-xs">
                    {/* THE PERSONA (the board's empty state): the one thing known before the first turn, so it is on screen. */}
                    {termBlock ? (
                        <section data-rail="terminal" className="flex flex-col gap-2">
                            <div className="flex items-center gap-2 text-[12px]">
                                <Icon name="square-terminal" size="xs" className="text-[var(--fg-3)]" />
                                <span className="font-semibold">Terminal</span>
                                <span className="text-[11px] text-[var(--fg-4)]">live, read-only here</span>
                                <span className="flex-1" />
                                {onTakeOver ? (
                                    <HostButton action="agent.take-over" of={agent.id} underWay={takingOver} size="xs" labelClassName="contents" type="button" data-action="take-over-rail" run={() => onTakeOver(agent.id)} className="flex items-center gap-1.5 text-[12px] text-[var(--fg-2)]">
                                        {takingOver ? 'Opening…' : 'Take over'}
                                        <span className="font-mono text-[10px] text-[var(--fg-4)]">⌘⇧T</span>
                                    </HostButton>
                                ) : null}
                            </div>
                            <p className="font-mono text-[11px] text-[var(--fg-3)]">{lastOutputLabel(termBlock.lastOutputAt, clock())}</p>
                            <p className="text-[12px] leading-normal text-[var(--fg-2)]">{agent.provider} runs in a terminal and reports no conversation, plan, context or cost. Genie sees its terminal output.</p>
                        </section>
                    ) : null}
                    {ended ? (
                        <section data-rail="process-ended" className="flex flex-col gap-2">
                            <h2 className="flex items-center gap-2 text-[12px] font-semibold text-[var(--danger)]">
                                <Icon name="circle-alert" size="xs" />
                                Process ended
                            </h2>
                            <p className="font-mono text-[11px] leading-[17px] text-[var(--fg-2)]">{ended.reason}</p>
                            {ended.lastTool ? <p data-last-tool="" className="font-mono text-[11px] text-[var(--fg-3)]">last call, no result: {ended.lastTool}</p> : null}
                            {ended.exit ? <p data-exit={ended.exit} className="font-mono text-[11px] text-[var(--fg-3)]">{ended.exit}</p> : null}
                            {ended.log ? <pre data-process-log="" className="max-h-40 overflow-hidden whitespace-pre-wrap rounded-md bg-[var(--bg-2)] px-2.5 py-2 font-mono text-[11px] leading-[17px] text-[var(--fg-2)]">{ended.log}</pre> : null}
                            <div className="flex items-center gap-2">
                                {/* No Restart of its own (genie#1238): the header's Restart is the one, in the same view. */}
                                {/* The board's door in the block: the agent's TUI (Take Over) — the same door the header offers, where the reader is looking. Never called a terminal (Tynn #851). */}
                                {onTakeOver ? <HostButton action="agent.take-over" of={agent.id} underWay={takingOver} size="xs" type="button" data-action="open-tui-rail" title="Open the agent’s TUI: diagnostics and logins" run={() => onTakeOver(agent.id)} className="flex h-[26px] items-center rounded-lg border border-[var(--border-1)] px-2.5 text-[12px] text-[var(--fg-2)] hover:bg-[var(--bg-2)]">{takingOver ? 'Opening…' : 'Open TUI'}</HostButton> : null}
                                <CopyLogButton text={[ended.reason, ended.lastTool ?? '', ended.log].filter(Boolean).join('\n')} />
                            </div>
                        </section>
                    ) : null}


                </div>
                ) : null}
                </aside>
                ) : null}
                {/*
                 * THE ACTIVE PLAN COLUMN (the owner, 2026-10-19: "Genie needs to include an Active Plan column in the agent
                 * view to the left of the chat"): its own column, the view's LAST — directly left of the docked chat — and
                 * always there for an agent that reports plans. Before any plan it says so; an agent seen only through its
                 * terminal reports none, so it has no column. Resizable, and each step can be put into the chat (genie#1280).
                 */}
                {/* Tynn #1062: at the owner's 1050 px window with the chat open the view had 322 px, and this column took
                    260 of them, leaving the agent's own settings about 60. Below 520 px of the view's width it yields. */}
                {planShown ? (
                    <div data-plan-fold="" className="hidden min-h-0 @min-[520px]:flex">
                        <PlanColumn name={agent.name} plan={plan} steps={steps} waiting={waiting} storage={planStorage} onCollapse={onPlanCollapse} onDiscuss={onDiscussStep} room={columns.planRoom} />
                    </div>
                ) : null}
            </div>
            </div>
        </div>
    );
}

/**
 * WHAT THIS AGENT HEARS FROM ISSUEWATCH (Tynn #806; the owner: "the granularity is set in genie in the agent settings").
 * How it hears — pushed as a turn, on its next turn, only the count on imDone, or not at all — and a box per kind. Never
 * set, it says so: the workspace's first agent hears the default kinds, every other agent nothing.
 */
export type IssueWatchSaved = { ok: true } | { ok: false; reason: string };

export function IssueWatchSettings({ name, prefs, onSet }: { name: string; prefs: IssueWatchPrefs; onSet: (setting: IssueWatchSetting) => Promise<IssueWatchSaved> }) {
    // What was last asked for, shown until the save answers: a second quick change builds on the first, never on the old value.
    const [asked, setAsked] = useState<IssueWatchSetting | null>(null);
    const [save, setSave] = useState<{ phase: 'saving' } | { phase: 'late' } | { phase: 'saved' } | { phase: 'failed'; reason: string; setting: IssueWatchSetting } | null>(null);
    const latest = useRef(0);
    const shown: IssueWatchSetting = asked ?? prefs;
    const send = (setting: IssueWatchSetting) => {
        const mine = ++latest.current;
        setAsked(setting);
        setSave({ phase: 'saving' });
        const settle = (answer: IssueWatchSaved) => {
            if (mine !== latest.current) return;
            setAsked(answer.ok ? setting : null);
            setSave(answer.ok ? { phase: 'saved' } : { phase: 'failed', reason: answer.reason, setting });
        };
        void onSet(setting).then(settle, (error: unknown) => settle({ ok: false, reason: error instanceof Error ? error.message : String(error) }));
    };
    const saving = save?.phase === 'saving';
    useEffect(() => {
        if (!saving) return;
        const timer = setTimeout(() => setSave({ phase: 'late' }), NO_ANSWER_MS);
        return () => clearTimeout(timer);
    }, [saving, asked]);
    // The saved value has arrived from the record: the record speaks again.
    useEffect(() => {
        if (asked && asked.delivery === prefs.delivery && asked.kinds.length === prefs.kinds.length && asked.kinds.every((k) => prefs.kinds.includes(k))) setAsked(null);
    }, [prefs, asked]);
    const off = shown.delivery === 'off';
    return (
        <div data-issue-watch="" className="text-[11px] text-[var(--fg-3)]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-[var(--fg-2)]">{name} hears GitHub</span>
                <span data-issue-watch-delivery={shown.delivery}>
                    <Select size="xs" list={IW_DELIVERIES.map((d) => ({ value: d.value, label: d.label }))} value={shown.delivery} onValueChange={(v) => send({ delivery: v as IwDelivery, kinds: shown.kinds })} aria-label={`How ${name} hears GitHub`} aria-busy={saving} />
                </span>
                {/* "Saved" is a Flash, never a word that shifts the row (the owner, 2026-11-16); a failure keeps Retry here. */}
                <Flash note={save?.phase === 'saved' ? 'Saved' : null} />
                {save === null || save.phase === 'saved' ? null : (
                    <span data-iw-save={save.phase} className="inline-flex min-w-0 items-center gap-2 text-[var(--fg-2)]">
                        {save.phase === 'saving' ? 'Saving…' : save.phase === 'late' ? 'No answer yet' : <>{save.reason}<Button size="xs" variant="ghost" loading={saving} onClick={() => send(save.setting)}>Retry</Button></>}
                    </span>
                )}
            </div>
            {prefs.chosen ? null : (
                <span data-issue-watch-default="" className="mt-1 block text-[var(--fg-4)]">
                    {prefs.delivery === 'off' ? 'Default: another agent here hears it.' : 'Default: the first agent here.'}
                </span>
            )}
            {/* The kinds in three short groups side by side (agent-management parity item 3). */}
            <div className="mt-3 grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-3">
                {issueWatchGroups().map((g) => (
                    <fieldset key={g.label} data-iw-group={g.label} className="min-w-0">
                        <legend className="mb-1 text-[11px] font-semibold uppercase tracking-[.04em] text-[var(--fg-4)]">{g.label}</legend>
                        <div className="grid min-w-0 gap-1">
                            {g.kinds.map((k) => (
                                <Checkbox
                                    key={k.kind}
                                    data-issue-watch-kind={k.kind}
                                    size="xs"
                                    className={`min-w-0 ${off ? 'opacity-60' : ''}`}
                                    label={k.label}
                                    checked={shown.kinds.includes(k.kind)}
                                    disabled={off}
                                    aria-busy={saving}
                                    onCheckedChange={(on) => send({ delivery: shown.delivery, kinds: on ? [...shown.kinds, k.kind] : shown.kinds.filter((x) => x !== k.kind) })}
                                />
                            ))}
                        </div>
                    </fieldset>
                ))}
            </div>
        </div>
    );
}
