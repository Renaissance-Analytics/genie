import { hostUpdatesFromHere } from '../../core/host-update-offer.js';
import { UPDATED_ON_TYNN } from '../../core/protocol-version.js';
import { SETTING_CONTROL, SETTING_ROW, SETTING_WORDS } from './setting-row.js';
import { waitsWords, type AtWork } from '../../core/at-work.js';
import { listWords, mainOffer, notLookedWords, type FeedLang } from '../../core/language-releases.js';
import { pressOfFeature, pressOfSetting } from '../../core/feature-press.js';
import type { Theirs } from '../working.js';
import { ActButton, type AskFeature } from './ActButton.js';
import { ActForm } from './ActForm.js';
import { HeldLine, HeldUp, HostButton, useAtWork, useCarried, useHeldUp, type HostAsk } from './HostButton.js';
import { HostChoice, isNo, SAID } from './HostChoice.js';
import { WhoHasAccess } from './WhoHasAccess.js';
import { KeptFilesPage } from './KeptFilesPage.js';
import type { WhoHasAccessApi } from '../../core/who-has-access.js';
import { NoToolScan, useToolScan, type ToolScan } from './ToolScan.js';
import { deviceExpiryText, isExpiringSoon } from '../../core/device-expiry.js';
import { notLetInWords } from '../../core/who-has-access.js';
import { NotLetInBadge, NotLetInCorner } from './NotLetIn.js';
import { useHostPathPicker } from './HostPathPicker.js';
import { PluginsPage } from './PluginsPage.js';
import { MarketplacePane } from './MarketplacePane.js';
import type { MarketplaceApi } from '../../core/marketplace.js';
import { SOUND_FILE_EXTENSIONS } from '../../core/custom-sound.js';
import { Fragment, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { isTypingTarget } from '../../core/keys.js';
import { TynnTooOldContext, TynnTooOldNotice } from './TynnTooOldNotice.js';
import { TynnSignInByHand, WAITS_FOR_BROWSER } from './TynnSignInByHand.js';
import { McpServerPanel } from './McpServerPanel.js';
import { mcpRetryOf } from './StartHeld.js';
import { Avatar, Badge, Button, Card, Icon, Input, Kbd, Modal, Progress, Select, Sidebar, Skeleton, Switch, Table, Tabs, Textarea, Tooltip, browserPlatformHints, detectPlatform } from '@particle-academy/react-fancy';
import { LicenceRow } from './LicenceRow.js';
import { BINDING_SETTING, DEFAULT_HOTKEYS, bindingProblem, bindingsFrom, type BindingName, type HotkeyBindings } from '../../core/hotkeys.js';
import { DEFAULT_SEND_KEY, SEND_KEY_SETTING, keycaps, newlineKeyFor, sendKeyFrom, sendKeyProblem } from '../../core/send-key.js';
import { HotkeyCapture } from './HotkeyCapture.js';
import { acceleratorFromPress, hotkeyLabel, hotkeyProblem, newPromptId, parsePromptLibrary, removePrompt, serializePromptLibrary, upsertPrompt, type SavedPrompt } from '../../core/prompt-library.js';
import { browserRoute, classifyNavigation } from '../../core/browser-policy.js';
import { mobilePageUrl } from '../../core/mobile.js';
import { devicesUnreadWords } from '../../core/paired-devices-notice.js';
import { PairGuide } from './PairGuide.js';
import { COULD_NOT_LOOK, isHere, toneLabel, updateTarget, type ToolStatus } from '../../core/toolchain.js';
import { isLineBound, notBelow, type LineBoundTool } from '../../core/toolchain-update.js';
import { DOCKER_DAEMON_WORDS } from '../../core/docker-engine.js';
import { PageRefusal, PageRefusals } from './PageRefusal.js';
import { refusalKey, usePutAway } from '../put-away.js';
import { INSTALL_KIND, REMOVE_KIND, cardKeyOfTool, liesOverPage, cardOfAction, cardsAtWork, checkNow, cliFix, copiesWords, formatElapsed, installNote, langView, plainRefusal, toolTitle, unpinnedSitesLine, nextFix, nextInFlight, noVersionWord, patchFor, toolchainActivity, toolchainCards, toolchainProblems, toolchainTally, type InFlight, type LangKey, type ToolCard, type ToolchainProblem } from '../toolchain-view.js';
import { ToolLogo } from './ToolLogo.js';
import { SIGNS_IN_BY_ITSELF } from '../../core/cloud-machine.js';
import { hasEffect, NAV_GROUPS, navGroupsFor, NEW_PROJECT_DEFAULTS, sectionOf, type SectionId } from '../../core/settings-nav.js';
import { SETTINGS, searchSettings, type SettingDef } from '../../core/settings.js';
import { ALERT_KINDS, SOUND_GROUPS, isAlertSoundKey, previewSound, type AlertKind } from '../../core/alerts.js';
import { playPreviewSound } from '../alert-sound.js';
import { SoundPicker } from './SoundPicker.js';
import { SoundVolume } from './SoundVolume.js';
import { previewVolume } from '../../core/sound-volume.js';
import { clientSoundValues } from '../client-sound-settings.js';
import { LIMIT_ALERTS_SETTING, LIMIT_WINDOW_CHOICES, limitAlertSound, newLimitAlertId, parseLimitAlerts, removeLimitAlert, serializeLimitAlerts, upsertLimitAlert, type LimitWindowChoice, type RateLimitAlert } from '../../core/limit-alerts.js';
import type { GithubCapability } from '../../core/github.js';
import type { ActOutcome, FeatureAction, FeatureData, InstallPreview, ProcessLogOpen, FirewallRuleFacts, FirewallRuleView, FrontDoorStatus, HostedSite, RemoteSection, SiteEditing, ToolCheckState, ToolchainRefusal } from '../features.js';
import { toolchainRefusalOf } from '../features.js';
import type { KeyringView } from '../../main/linux-keyring.js';
import { useSiteActions, type SitePending, type SiteRefusal } from '../site-actions.js';
import { useWorking, type Working } from '../working.js';
import type { RemoteState } from '../remote-bridge.js';
import type { KnownHost } from '../remote-session.js';
import { LockAskLine } from './LockAskLine.js';
import { agoText } from '../../core/remote-window.js';
import type { HostUpgradeStep } from '../../core/host-upgrade.js';
import type { TynnWorkstationList, TynnWorkstationRow } from '../relay-transport.js';
import type { DockerView } from '../../core/docker-keeper.js';
import type { ConnectProgress } from '../../core/connect-machine.js';
import { TynnWorkstationRows, useOpenProgress } from './ConnectMenu.js';
import type { Problem, ServiceForm, SiteFormDefaults } from '../../core/forms.js';
import { chooseEngines, switchActiveWarning, type ServiceInstance } from '../../core/services.js';
import { INBOX_PAGE, mailpitInboxUrl, opensInInbox } from '../../core/mailpit-name.js';
import { deleteDataVerdict, soleHolderOf } from '../../core/service-tenancy.js';
import { FormOfEach, useAddress, useSend } from '../typed.js';
import { AddKnowledgeForm, AddProcessForm, AddServiceForm, AddSiteForm } from './AddForms.js';
import { RowIconButton, RowMenu } from './RowMenu.js';
import { ToolsSettingLine } from './ToolsSettingLine.js';
import { siteReach, type SiteReach } from '../../core/site-reach.js';
import { engineChoiceActions, engineName, processActions, scheduledActions, sendAll, serviceActions, siteActions as siteRowActions, type RowAction, type RowActions, type SiteGuest } from './hosting-rows.js';
import { LostEdits } from './LostEdits.js';
import { unsavedIn } from '../kept-files.js';
import { workspaceLabel } from '../../core/workspace-label.js';
import { failedWords, olderWords, type OlderVersion, type PatchesView } from '../../core/patch-line.js';
import { flowReach } from '../../core/flow-reach.js';
import { flowSummary } from '../../core/flow-canvas.js';
import { pausedWords } from '../../core/flow-pills.js';
import { describeSchedule, formatLastRun, formatNextRun, lastFailure } from '../../core/scheduled-task.js';
import { canCheckNow, updateStatusLine } from '../../core/update-status.js';
import type { UpdateState } from '../bridge.js';
import { ProviderLogo } from './ProviderLogo.js';
import { AccountsSettings, type AccountsSettingsProps } from './AccountsSettings.js';
import { SWITCH_OFFER_WINDOWS_SETTING } from '../../core/switch-offer.js';
import { ACTIVE_OUT_SETTING } from '../../core/active-out.js';
import { SAVE_NOTE_SETTING } from '../../core/save-note.js';
import { CopyAnnounce, copyWords, useCopyText } from './CopyText.js';
import { UNLOCK_WORDS } from '../../core/keyring-unlock.js';
import type { MachineLockView } from '../../core/machine-lock.js';
import { momentDay } from '../day.js';
import { Acts, LookOff, OnlyLookLine, useOnlyLook } from '../only-look.js';

/**
 * THE FEATURE SURFACES — Knowledge, Flows, Hosting, Toolchain, Inbox, Settings, Browser.
 *
 * One surface at a time, dense in state, with a fixed place for each fact (§3.3). Fancy components
 * throughout; nothing hand-rolled that Fancy provides. The §5 rule governs every body: data that is
 * `null` has not been asked for and draws a SKELETON (`data-skeleton`); data that is `[]` was asked
 * for and is empty, and draws the invitation. A surface never says "no results" before it has
 * looked.
 */

/** A form open inside a surface — renderer-local state; the problems are the last refused submit's. */
export type AddingForm =
    | { kind: 'site'; workspaceId: string; repoPath: string; defaults: SiteFormDefaults; problems: readonly Problem[]; phpVersions?: readonly string[] }
    | { kind: 'service'; workspaceId: string; defaults: ServiceForm; problems: readonly Problem[]; consent: { image: string; note: string; form: ServiceForm } | null };

const NO_BOUNDS = () => {};

interface SurfaceProps {
    /** The browser surface reports its box here so main can place the view. */
    readonly onBrowserBounds?: ((b: { x: number; y: number; width: number; height: number }) => void) | undefined;
    /** A share link's guest looks at another machine's sites (Tynn #1261): Open, or nothing at all. */
    readonly guest?: SiteGuest | undefined;
    /** The workspaces a form can add into. The route names none, so the surface offers them. */
    readonly workspaces?: readonly { id: string; path: string; name?: string | undefined }[] | undefined;
    readonly adding?: AddingForm | undefined;
    readonly onCloseForm?: (() => void) | undefined;
    /** Which tab a tabbed surface opens on; the surface’s own default otherwise. */
    readonly tab?: string | undefined;
    readonly commandRun?: { processId: string; workspaceId: string } | undefined;
    readonly data: FeatureData;
    /**
     * App.tsx's answers with a Promise<ActOutcome>, so a control that shows its progress can tell success from a refusal
     * (SiteList, genie#1393); a surface or a test may pass a handler that answers nothing, so it is read through
     * `Promise.resolve` by renderer/site-actions.ts, where a plain return counts as done.
     */
    readonly onAction: ((action: FeatureAction) => void) | ((action: FeatureAction) => Promise<ActOutcome>);
    readonly onNavigate: (route: string) => void;
}

function Header({ title, children }: { title: string; children?: React.ReactNode }) {
    return (
        <div data-view-header="" className="flex h-14 shrink-0 items-center gap-4 border-b border-[var(--border-1)] pl-7 pr-5">
            <h1 className="shrink-0 text-lg font-semibold tracking-tight">{title}</h1>
            {children}
        </div>
    );
}

/** WHERE THERE IS LITTLE ROOM THE NAME GIVES WAY, NEVER THE BUTTON (Tynn #1676): the row of an Add, and its button, whole and on one line. */
const ADD_ROW = 'flex min-w-0 items-center gap-2', ADD_BUTTON = 'shrink-0 whitespace-nowrap rounded-lg border border-[var(--border-1)] px-2.5 py-1 text-[13px] disabled:opacity-50';

/** Which workspace an Add goes into: a select when there are several, nothing when there is one, a reason when none. */
function WorkspacePick({ workspaces, name }: { workspaces: readonly { id: string; path: string; name?: string | undefined }[]; name: string }) {
    if (workspaces.length === 0) return <span className="text-xs text-[var(--fg-3)]">Add a workspace first</span>;
    if (workspaces.length === 1) return <input type="hidden" name={name} value={workspaces[0]!.id} />;
    return (
        <select name={name} defaultValue={workspaces[0]!.id} aria-label="Workspace" className="min-w-0 truncate rounded-md border border-[var(--border-1)] bg-[var(--bg-1)] px-2 py-1 text-sm">
            {workspaces.map((w) => <option key={w.id} value={w.id}>{workspaceLabel(workspaces, w.id)}</option>)}
        </select>
    );
}

function pickedWorkspace(form: HTMLFormElement, workspaces: readonly { id: string; path: string; name?: string | undefined }[], name: string): { id: string; path: string; name?: string | undefined } | null {
    const id = String(new FormData(form).get(name) ?? '');
    return workspaces.find((w) => w.id === id) ?? workspaces[0] ?? null;
}

function Skeletons({ rows = 4 }: { rows?: number }) {
    return (
        <div data-skeleton className="flex flex-col gap-2 p-5">
            {Array.from({ length: rows }, (_, i) => <Skeleton key={i} shape="text" width={`${70 - i * 8}%`} />)}
        </div>
    );
}

function Empty({ children }: { children: React.ReactNode }) {
    return <p className="p-5 text-sm text-[var(--fg-3)]">{children}</p>;
}

export function KnowledgeSurface({ data, onAction, workspaces = [] }: SurfaceProps) {
    const { hits, query, adding, lastAdd } = data.knowledge;
    return (
        <div data-surface="knowledge" className="flex h-full min-h-0 flex-col">
            <Header title="Knowledge Graph">
                <Acts><ActForm
                    className="flex-1"
                    as="knowledge.search" onAction={onAction}
                    ask={(form) => ({ kind: 'knowledge.search', query: (new FormData(form).get('q') as string) ?? '' })}
                >
                    <Input name="q" type="search" defaultValue={query} placeholder="Search memories" leading={<Icon name="search" size="xs" />} />
                </ActForm>
                <ActButton size="xs" type="button" className="rounded-lg border border-[var(--border-1)] px-2.5 py-1 text-[13px]" ask={{ kind: 'knowledge.openAdd' }} onAction={onAction}>
                    Add a memory
                </ActButton></Acts>
            </Header>
            {adding ? (
                <LookOff><AddKnowledgeForm defaults={adding.defaults} problems={adding.problems} workspaces={workspaces} onSubmit={(form) => onAction({ kind: 'knowledge.create', form })} onCancel={() => onAction({ kind: 'knowledge.cancelForm' })} /></LookOff>
            ) : null}
            {lastAdd ? (
                <div data-knowledge-added className="border-b border-[var(--border-1)] px-5 py-2 text-sm">
                    <span>Added “{lastAdd.title}”.</span>
                    {lastAdd.unresolved.length > 0 ? (
                        <ul className="mt-1 list-disc pl-5 text-[var(--fg-3)]">
                            <li className="list-none pl-0 -ml-5">These links did not resolve, so no edge was made:</li>
                            {lastAdd.unresolved.map((u) => (
                                <li key={u.ref}>
                                    <span className="font-mono">[[{u.ref}]]</span> — {u.reason === 'ambiguous' ? 'more than one memory has that name; Genie does not guess' : 'no memory has that name yet'}
                                </li>
                            ))}
                        </ul>
                    ) : null}
                </div>
            ) : null}
            <OnlyLookLine className="border-b border-[var(--border-1)] px-5 py-2" />
            {hits === null ? (
                <Skeletons />
            ) : hits.length === 0 ? (
                <Empty>{query ? `Nothing in the graph matches “${query}”.` : 'The graph is empty. Agents and you add memories with the knowledge tool.'}</Empty>
            ) : (
                <ul className="divide-y divide-[var(--border-1)]">
                    {hits.map((h) => (
                        <li key={h.id} data-node={h.id} className="flex items-baseline gap-3 px-5 py-2">
                            <Badge variant="soft" size="sm">{h.class}</Badge>
                            <span className="font-medium">{h.title}</span>
                            <span className="truncate text-sm text-[var(--fg-3)]">{h.snippet}</span>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

const OUTCOME_LABEL = { ran: 'ran', failed: 'failed', held: 'held back', stopped: 'stopped by quit' } as const;
/** A run's outcome in words: one a person or an agent stopped says who (Tynn #833). */
const outcomeLabel = (r: { outcome: keyof typeof OUTCOME_LABEL; stoppedBy?: string | undefined }): string =>
    r.outcome === 'stopped' && r.stoppedBy !== undefined ? (r.stoppedBy === 'you' ? 'stopped by you' : `stopped by ${r.stoppedBy}`) : OUTCOME_LABEL[r.outcome];
const OUTCOME_COLOR = { ran: 'green', failed: 'red', held: 'amber', stopped: 'amber' } as const;

type FlowRecordView = NonNullable<FeatureData['flows']>['flows'][number];

/**
 * ONE FLOW (genie#1204). A WORKFLOW, and the row says so: what starts it and each step in graph order. Its name and Open
 * open it on fancy-flow's canvas in the flow editor window. Run now acts at once, and so does Disarm (it only stops the
 * clock). Arm and Delete ASK first — `onAsk` opens the question under the row (FlowConfirm), which is what acts.
 */
export function FlowRow({ flow: f, workspaces, now, confirming, onAction, onAsk }: {
    flow: FlowRecordView;
    workspaces: readonly { id: string; path: string; name?: string | undefined }[];
    now: number;
    confirming: 'arm' | 'delete' | null;
    onAction: AskFeature;
    onAsk: (kind: 'arm' | 'delete' | null) => void;
}) {
    const runs = f.runs ?? [];
    const last = runs.at(-1);
    const summary = flowSummary(f.document, now);
    const open: FeatureAction = { kind: 'flows.openEditor', flowId: f.id };
    return (
        <li data-flow={f.id} className="flex flex-wrap items-center gap-3 px-5 py-2">
            <span className={`h-2 w-2 rounded-full ${f.armed ? 'bg-[var(--success)]' : 'bg-[var(--fg-4)]'}`} />
            <Acts instead={<span data-flow-name={f.id} className="text-sm font-medium">{f.name}</span>}><ActButton size="xs" type="button" data-flow-open={f.id} className="font-medium" title="Open on the canvas" ask={open} onAction={onAction}>{f.name}</ActButton></Acts>
            <span className="font-mono text-xs text-[var(--fg-4)]">{workspaceLabel(workspaces, f.workspaceId)}</span>
            {f.refusals.length > 0 ? <Badge color="amber" variant="soft" size="sm">{f.refusals.length} refused</Badge> : null}
            {/* Held by its workspace's verdict (Tynn #364): armed or not, it fires nothing until the workspace is trusted. */}
            {f.held ? <span data-flow-held className="text-xs text-[var(--danger)]">{f.held}</span> : null}
            {last ? (
                <span data-flow-last={last.outcome} className="flex items-center gap-1 text-xs text-[var(--fg-3)]">
                    <Badge color={OUTCOME_COLOR[last.outcome]} variant="soft" size="sm">{outcomeLabel(last)}</Badge>
                    {new Date(last.at).toLocaleString()}
                </span>
            ) : (
                <span className="text-xs text-[var(--fg-4)]">not run yet</span>
            )}
            <Acts><span className="ml-auto flex gap-3">
                {f.inFlight ? <HostButton action="flow.stop" of={f.id} size="xs" type="button" data-flow-stop={f.id} className="text-[13px] text-[var(--danger)]" title="Stop this run now" run={() => onAction({ kind: 'flows.stop', flowId: f.id })}>Stop</HostButton> : null}
                <ActButton size="xs" type="button" className="text-[13px]" ask={{ kind: 'flows.runNow', flowId: f.id }} onAction={onAction}>Run now</ActButton>
                {f.armed ? (
                    <ActButton size="xs" type="button" className="text-[13px]" ask={{ kind: 'flows.disarm', flowId: f.id }} onAction={onAction}>Disarm</ActButton>
                ) : (
                    <Button size="xs" type="button" className="text-[13px]" onClick={() => onAsk('arm')}>Arm</Button>
                )}
                <ActButton size="xs" type="button" className="text-[13px]" ask={open} onAction={onAction}>Open</ActButton>
                <Button size="xs" type="button" className="text-[13px] text-[var(--danger)]" onClick={() => onAsk('delete')}>Delete</Button>
            </span></Acts>
            {f.inFlight?.pause ? (
                <span data-flow-paused={f.id} className="flex basis-full items-center gap-2 pl-5 text-xs">
                    <Badge color="amber" variant="soft" size="sm">{pausedWords(f.inFlight.pause.resumesAtMs)}</Badge>
                    <span className="text-[var(--fg-3)]">{f.inFlight.pause.agent} waits for its provider; the run keeps its place and goes on by itself.</span>
                    <Acts><ActButton size="xs" type="button" className="text-[13px]" ask={{ kind: 'flows.resumeLimit', flowId: f.id }} onAction={onAction}>Resume now</ActButton>
                    <Button size="xs" type="button" className="text-[13px]" disabled title="Switching the agent to another account comes with guided account switching">Switch account</Button></Acts>
                </span>
            ) : null}
            <span data-flow-summary={f.id} className="basis-full truncate pl-5 text-xs text-[var(--fg-3)]">{[summary.trigger, ...summary.steps].join(' → ')}</span>
            <span className="basis-full pl-5 text-[11px] text-[var(--fg-4)]">{summary.steps.length} {summary.steps.length === 1 ? 'step' : 'steps'}</span>
            {confirming ? <Acts><FlowConfirm flow={f} kind={confirming} now={now} onAction={onAction} onCancel={() => onAsk(null)} /></Acts> : null}
            {runs.length > 0 ? (
                <details data-flow-runs={f.id} className="basis-full">
                    <summary className="cursor-pointer text-xs text-[var(--fg-3)]">
                        Runs · last {runs.length}
                    </summary>
                    <ol className="mt-1 flex flex-col gap-1">
                        {[...runs].reverse().map((r, i) => { const index = runs.length - 1 - i; return (
                            <li key={`${runs.length - i}:${r.at}`} data-flow-run={r.outcome} className="flex items-baseline gap-2 text-xs">
                                <Badge color={OUTCOME_COLOR[r.outcome]} variant="soft" size="sm">{outcomeLabel(r)}</Badge>
                                <span className="text-[var(--fg-3)]">{new Date(r.at).toLocaleString()}</span>
                                <span className="text-[var(--fg-4)]">{r.trigger === 'manual' ? 'run now' : r.trigger === 'file' ? `when ${r.file ?? 'a file'} was added` : r.trigger === 'mail' ? 'when an agent on another workstation wrote' : 'on schedule'}</span>
                                <Acts><ActButton size="xs" type="button" data-flow-review={String(index)} className="text-[var(--fg-3)]" title="Open this run's review" ask={{ kind: 'flows.openEditor', flowId: f.id, run: index }} onAction={onAction}>Review</ActButton></Acts>
                                {r.reason ? <span className="text-[var(--fg-2)]">{r.reason}</span> : null}
                                {r.steps && r.steps.length > 0 ? <RunSteps steps={r.steps} /> : null}
                            </li>
                        );})}
                    </ol>
                </details>
            ) : null}
        </li>
    );
}

/** Where a stopped run stopped (genie#1204): the step that failed or was held, then every step with how far it got. */
function RunSteps({ steps }: { steps: NonNullable<FlowRecordView['runs'][number]['steps']> }) {
    const stopped = steps.find((s) => s.outcome === 'failed' || s.outcome === 'held');
    const mark: Record<string, string> = { ran: '✓', failed: '✗', held: '⏸', 'not reached': '·' };
    return (
        <span data-flow-run-steps className="basis-full pl-2 text-[var(--fg-3)]">
            {stopped ? <span className="mr-2">Stopped at: {stopped.label}</span> : null}
            {steps.map((s) => (
                <span key={s.nodeId} data-flow-step={s.outcome} className="mr-2" title={s.outcome}>{mark[s.outcome]} {s.label}</span>
            ))}
        </span>
    );
}

/**
 * THE QUESTION BEFORE ARM OR DELETE (genie#1204). Arm names what the flow will then do with nobody watching — its
 * schedule and next run, each command, each agent (core/flow-reach.ts), as Genie 1's arm confirm did. Delete says the
 * flow and its runs go.
 */
export function FlowConfirm({ flow: f, kind, now, onAction, onCancel }: {
    flow: FlowRecordView;
    kind: 'arm' | 'delete';
    now: number;
    onAction: AskFeature;
    onCancel: () => void;
}) {
    const reach = flowReach(f.document, now);
    return (
        <div data-flow-confirm={kind} className="basis-full rounded-lg border border-[var(--border-1)] bg-[var(--bg-2)] px-3 py-2 text-[13px]">
            {kind === 'arm' ? (
                <>
                    <p className="font-medium">Arm “{f.name}”?</p>
                    <p className="text-[var(--fg-3)]">
                        {reach.file
                            ? <>It runs on its own when {reach.file}.</>
                            : reach.mail
                            ? <>It runs on its own when {reach.mail}.</>
                            : reach.schedule
                            ? <>It runs on its own on <code>{reach.schedule.cron}</code>{reach.schedule.nextMs !== null ? <>, next {new Date(reach.schedule.nextMs).toLocaleString()}</> : null}.</>
                            : <>It has no schedule: it runs only when you start it.</>}
                    </p>
                    {reach.steps.length > 0 ? (
                        <ul className="mt-1 list-disc pl-5 text-[var(--fg-2)]">{reach.steps.map((step) => <li key={step}>{step}</li>)}</ul>
                    ) : null}
                </>
            ) : (
                <p className="font-medium">Delete “{f.name}”? It and its run history are removed.</p>
            )}
            <span className="mt-2 flex gap-2">
                <ActButton size="xs" type="button" className={`rounded-md border px-2 py-0.5 ${kind === 'delete' ? 'border-[var(--danger)] text-[var(--danger)]' : 'border-[var(--border-1)]'}`} ask={{ kind: kind === 'arm' ? 'flows.arm' : 'flows.remove', flowId: f.id }} onAction={onAction}>{kind === 'arm' ? 'Arm' : 'Delete'}</ActButton>
                <Button size="xs" type="button" className="rounded-md border border-[var(--border-1)] px-2 py-0.5" onClick={onCancel}>Cancel</Button>
            </span>
        </div>
    );
}

/**
 * FLOWS (§6.6) — fancy-flow WORKFLOWS (genie#1204). Each row: armed or not, the workspace, what the flow is (its trigger and
 * steps), the last run's outcome and when; Open (the canvas, in its own window), Run now (the person's one run, armed or
 * not), Arm / Disarm, Delete. Under a row that has run, "Runs" opens the history. Add a flow opens a NEW canvas in the
 * chosen workspace: a flow is drawn, not filled in (the owner, 2026-10-26: "they are fancy-flow workflows like genie 1 had").
 */
export function FlowsSurface({ data, onAction, workspaces = [] }: SurfaceProps) {
    const flows = data.flows;
    // Arm and Delete ask first (genie#1204): which flow, and which question, is open.
    const [confirming, setConfirming] = useState<{ flowId: string; kind: 'arm' | 'delete' } | null>(null);
    return (
        <div data-surface="flows" className="flex h-full min-h-0 flex-col">
            <Header title="Flows">
                <Acts><ActForm
                    as="flows.newFlow" onAction={onAction} className={`ml-auto ${ADD_ROW}`}
                    ask={(form) => { const w = pickedWorkspace(form, workspaces, 'workspace'); return w ? { kind: 'flows.newFlow', workspaceId: w.id } : null; }}
                    send={{ size: 'xs', disabled: workspaces.length === 0, className: ADD_BUTTON, children: 'Add a flow' }}
                >
                    <WorkspacePick workspaces={workspaces} name="workspace" />
                </ActForm></Acts>
            </Header>
            <OnlyLookLine className="border-b border-[var(--border-1)] px-5 py-2" />
            {flows === null ? (
                <Skeletons />
            ) : flows.flows.length === 0 ? (
                <div className="flex flex-col items-start gap-2 p-5 text-sm text-[var(--fg-3)]">
                    <p>No flows yet. A flow is a workflow you draw: a trigger (a schedule, a file landing, or you), then the steps it runs.</p>
                    {workspaces.length > 0 ? (
                        <Acts><ActButton size="xs" type="button" data-flow-new-empty className="rounded-lg border border-[var(--border-1)] px-2.5 py-1 text-[13px]" ask={{ kind: 'flows.newFlow', workspaceId: workspaces[0]!.id }} onAction={onAction}>
                            Build a flow on the canvas
                        </ActButton></Acts>
                    ) : null}
                </div>
            ) : (
                <ul className="divide-y divide-[var(--border-1)]">
                    {flows.flows.map((f) => (
                        <FlowRow
                            key={f.id}
                            flow={f}
                            workspaces={workspaces}
                            now={Date.now()}
                            confirming={confirming?.flowId === f.id ? confirming.kind : null}
                            onAction={async (a) => { const answer = await onAction(a); if (!isNo(answer)) setConfirming(null); return answer ?? { ok: true }; }}
                            onAsk={(kind) => setConfirming(kind === null ? null : { flowId: f.id, kind })}
                        />
                    ))}
                </ul>
            )}
        </div>
    );
}

/**
 * THE SITE ROWS, each with its click in flight and its refusal (genie#1393): a Start, Stop or Restart disables that row at
 * once, is never sent twice, and ends in success or the reason with Retry. The Hosting tab and a workspace's Sites modal
 * both draw this, so the rule cannot differ between them. The one place the rows hold state; SiteRow stays hook-free.
 */
export function SiteList({ sites, editing, onAction, workspaces = [], frontDoor, guest }: { guest?: SiteGuest | undefined; sites: readonly HostedSite[]; editing: SiteEditing | null; onAction: SurfaceProps['onAction']; workspaces?: readonly { id: string; path: string; name?: string | undefined }[]; /** Tynn #1103: what each row says about the person's normal browser. */ frontDoor?: FrontDoorStatus | undefined }) {
    const siteActions = useSiteActions(onAction);
    // What another window or another machine asked of a site is under way on its row here too (Tynn #1285).
    const atWork = useAtWork(), asked = Object.entries(PENDING_ACTION) as [SitePending, 'hosting.startSite'][];
    const pendingOf = (siteId: string) => siteActions.pending(siteId) ?? asked.find(([, kind]) => atWork(pressOfFeature({ kind, siteId })))?.[0] ?? null;
    return (
        <ul className="divide-y divide-[var(--border-1)]">
            {sites.map((s) => (
                <SiteRow key={s.id} guest={guest} site={s} editing={editing?.siteId === s.id ? editing : null} pending={pendingOf(s.id)} refusal={siteActions.refusal(s.id)} onAction={(a) => { siteActions.click(a); }} {...(workspaces.length > 0 ? { workspace: workspaceLabel(workspaces, s.workspaceId) } : {})} {...(frontDoor ? { reach: siteReach(frontDoor, s.host) } : {})} />
            ))}
        </ul>
    );
}

/** The step a site row says (genie#1393): the click in flight first, then main's own progress; `null` when settled. */
export type SiteRowStep = 'restarting' | 'stopping' | 'starting' | 'answering' | 'slow' | 'opening';

/** Which action a pending click sent: that control spins, the others are only disabled. */
const PENDING_ACTION: Readonly<Record<SitePending, FeatureAction['kind']>> = {
    // First: a stop pressed during a start is what the row says.
    stop: 'hosting.stopSite',
    restart: 'hosting.restartSite',
    start: 'hosting.startSite',
    open: 'hosting.openInYourBrowser',
};

const STEP_WORDS: Readonly<Record<SiteRowStep, string>> = {
    restarting: 'restarting…',
    stopping: 'stopping…',
    starting: 'starting…',
    answering: 'starting…',
    slow: 'still starting…',
    // Tynn #1103: the setup may be waiting on the computer's administrator prompt.
    opening: 'opening in your browser…',
};

function siteStep(s: HostedSite, pending: SitePending | null): SiteRowStep | null {
    if (pending === 'restart') return 'restarting';
    if (pending === 'stop') return 'stopping';
    if (pending === 'start') return 'starting';
    if (pending === 'open') return 'opening';
    if (s.state === 'starting') return s.step ?? 'answering';
    // The supervisor bringing a crashed process back by itself.
    if (s.state === 'restarting') return 'restarting';
    return null;
}

/**
 * ONE SITE'S ROW (§6.6) — Genie 1's site row (WorkspaceSiteManager.tsx): the host, its state and port, and what can be
 * done with it. Every control makes the same call an agent's `sites` tool makes (hosting-actions.ts):
 *
 * - **Open** (up): the site in Genie's own browser — main shows the pane and brings the browser surface up on it.
 * - **Restart** (up, Genie's own process): stopped and started again, its config and env read anew.
 * - **Stop** (up) / **Start** (down).
 * - **Edit**: the Add form, prefilled with how it is declared now, the same validation; saved to project.json.
 * - **Logs**: each of its processes' output, the supervisor's tail — there after a crash (as a Processes row's Log).
 * - **Remove**: behind a confirm that says what it does (project.json, never the folder).
 *
 * A site Genie 2 cannot serve says why and offers nothing to click. Hook-free: what is open is native `<details>` or the
 * main process's form state, so the row renders the same on the server, in a test and on screen.
 *
 * EVERY ACTION SHOWS ITS PROGRESS (genie#1393; the owner's rule: obvious actions, visible progress, never silent). A click
 * is `pending` until main answers (renderer/site-actions.ts): the row's controls are disabled at once and it says the
 * step, restarting / stopping / starting. Then main's own progress: starting while the port has not answered, still
 * starting (slow) past the first window, with Retry. It ends green (running) or red (failed or exited: the reason, and
 * Retry). A refused click says why on the row, with Retry. Icons, not words: each control is an icon named by its label.
 */
export function SiteRow({ site: s, editing, onAction, pending = null, refusal = null, workspace, reach = null, guest }: { site: HostedSite; editing: SiteEditing | null; onAction: SurfaceProps['onAction']; pending?: SitePending | null; refusal?: SiteRefusal | null; workspace?: string; /** Tynn #1103: the host's real trust + hosts state for this site. */ reach?: SiteReach | null; guest?: SiteGuest | undefined }) {
    const step = siteStep(s, pending);
    const busy = pending !== null;
    const up = s.state === 'running' || s.state === 'restarting' || s.state === 'external';
    // Failed (no answer past the ceiling, or the supervisor gave up) or exited: Retry starts it again on fresh ports.
    const down = (s.state === 'failed' || s.state === 'exited') && s.processIds.length > 0;
    const rowActions = siteRowActions(s, { editing: editing !== null, reach, guest });
    const run = (a: RowAction) => sendAll(a.acts, onAction);
    // A click whose control waits in the menu (Restart) spins the menu's button: progress is never invisible.
    // A Stop that waits in the menu can still be reached: then only the others in it are off.
    const menu = busy && pending !== 'stop' && rowActions.menu.some((a) => a.id === 'stop') ? rowActions.menu.map((a) => (a.id === 'stop' ? a : { ...a, disabled: true })) : rowActions.menu;
    const menuInFlight = busy && !rowActions.primary.some((a) => a.acts.some((x) => x.kind === PENDING_ACTION[pending!])) && rowActions.menu.some((a) => a.acts.some((x) => x.kind === PENDING_ACTION[pending!]));
    const status = step !== null ? 'progress' : up ? 'running' : down ? 'failed' : s.state === 'unservable' ? 'unservable' : 'stopped';
    // Every control is react-fancy's Button (the owner, 2026-11-01): an icon-only circle named by its label. The one whose
    // action is in flight spins (`loading`); every other lifecycle control is disabled until main answers.
    const control = (action: string, label: string, icon: string, act: FeatureAction, color?: 'red', off = false) => (
        <Button
            type="button"
            variant="circle"
            size="sm"
            icon={icon}
            {...(color ? { color } : {})}
            data-site-action={action}
            aria-label={label}
            title={label}
            // Stop is never kept off by the start or the restart it stops.
            disabled={(busy && !(act.kind === 'hosting.stopSite' && pending !== 'stop')) || off}
            loading={busy && PENDING_ACTION[pending!] === act.kind && action !== 'retry-refused'}
            onClick={() => onAction(act)}
        />
    );
    return (
        <li data-site={s.id} className="flex flex-wrap items-center gap-3 px-5 py-2">
            <span
                data-site-status={status}
                {...(step !== null ? { 'data-site-step': step } : {})}
                title={step !== null ? STEP_WORDS[step] : s.state}
                aria-label={step !== null ? STEP_WORDS[step] : s.state}
                className="inline-flex items-center gap-1.5"
            >
                {step !== null ? (
                    <span data-site-spinner className={step === 'slow' ? 'text-[var(--warning)]' : 'text-[var(--fg-3)]'}><Icon name="loader-circle" size="sm" className="animate-spin" /></span>
                ) : status === 'running' ? (
                    <span className="text-[var(--success)]"><Icon name="circle-check" size="sm" /></span>
                ) : status === 'failed' ? (
                    <span className="text-[var(--danger)]"><Icon name="circle-x" size="sm" /></span>
                ) : (
                    <span className="text-[var(--fg-4)]"><Icon name="circle" size="sm" /></span>
                )}
            </span>
            <span className="text-sm font-medium">{s.host}</span>
            {workspace ? <Badge variant="soft" size="sm">{workspace}</Badge> : null}
            {/* Tynn #1103: whether it opens in the person's normal browser, from the host's trust store and hosts file. */}
            {reach && guest === undefined ? (
                <span data-site-reach={reach.kind} title={reach.why} className={`inline-flex items-center gap-1 text-xs ${reach.kind === 'browser' ? 'text-[var(--success)]' : 'text-[var(--fg-3)]'}`}>
                    <Icon name={reach.kind === 'browser' ? 'globe' : 'info'} size="xs" />
                    {reach.words}
                </span>
            ) : null}
            {/* The step in words: only while something is happening, and only the words needed. */}
            {step !== null ? <span className={`text-xs ${step === 'slow' ? 'text-[var(--warning)]' : 'text-[var(--fg-3)]'}`}>{STEP_WORDS[step]}</span> : null}
            {s.port !== null ? <span className="font-mono text-xs text-[var(--fg-4)]">127.0.0.1:{s.port}</span> : null}
            {/* Why it is not served — an unservable declaration, the refusal its last start met, its process's exit. */}
            {s.problem ? <span data-site-problem className="text-sm text-[var(--danger)]">{s.problem}</span> : null}
            {refusal ? (
                <span className="inline-flex items-center gap-2 text-sm text-[var(--danger)]">
                    <span data-site-refusal>{refusal.reason}</span>
                    {control('retry-refused', 'Retry', 'rotate-ccw', refusal.action, 'red')}
                </span>
            ) : null}
            <HeldLine className="-ml-3 min-w-0 flex-1 self-stretch" asks={asksOf(rowActions)} />
            {rowActions.primary.length + rowActions.menu.length === 0 ? null : (
                <span className="ml-auto flex shrink-0 items-center gap-1.5">
                    {rowActions.primary.map((a) => control(a.id, a.label, a.icon, a.acts[0]!, undefined, a.disabled === true))}
                    <RowMenu items={menu} onRun={run} disabled={busy && menu === rowActions.menu} loading={menuInFlight} />
                </span>
            )}
            {/* It has not run on this machine: exactly what Start runs, whole, before anyone presses it. */}
            {s.firstStart && guest === undefined ? (
                <span data-site-first-start className="basis-full text-sm text-[var(--fg-3)]">
                    <span {...(s.firstStart.changed ? { 'data-site-first-start-changed': '' } : {})} className={s.firstStart.changed ? 'text-[var(--warning)]' : undefined}>
                        {s.firstStart.changed ? 'Changed since it last ran here. Start runs' : 'Not run on this machine yet. Start runs'}
                    </span>{' '}
                    <code className="break-all font-mono text-[var(--fg-1)]">{s.firstStart.runs}</code> in <code className="break-all font-mono">{s.firstStart.folder}</code>
                </span>
            ) : null}
            {editing ? (
                <div data-site-edit={s.id} className="basis-full">
                    <AddSiteForm
                        keptAs={{ workspaceId: s.workspaceId, record: s.id }}
                        formId="edit-site"
                        submitLabel="Save"
                        defaults={{ ...editing.defaults, hint: `Editing ${editing.host}. Saved to the workspace’s project.json; a running site comes back up as edited.` }}
                        existingHosts={[]}
                        problems={editing.problems}
                        {...(editing.phpVersions ? { phpVersions: editing.phpVersions } : {})}
                        onSubmit={(f) =>
                            onAction({
                                kind: 'hosting.updateSite',
                                siteId: s.id,
                                form: {
                                    name: f.name,
                                    mode: f.mode,
                                    devServer: f.command ? { stack: editing.defaults.devServer?.stack ?? 'node', command: f.command } : null,
                                    hostPort: f.hostPort,
                                    root: f.root,
                                    spa: f.spa,
                                    // The pin the form opened on unless the person changed it — an Edit never drops it.
                                    ...(f.mode === 'php' ? { phpVersion: f.phpVersion } : {}),
                                },
                            })
                        }
                        onCancel={() => onAction({ kind: 'hosting.cancelForm' })}
                    />
                </div>
            ) : null}
            {(s.logs ?? []).map((log) => (
                <details key={log.processId} data-site-log={log.processId} className="basis-full">
                    <summary className="cursor-pointer text-xs text-[var(--fg-3)]">
                        Logs · {log.name} · last {log.lines} line{log.lines === 1 ? '' : 's'}{log.dropped > 0 ? ' (earlier output was cut)' : ''}
                    </summary>
                    <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-[var(--bg-1)] p-2 font-mono text-xs">{log.text}</pre>
                </details>
            ))}
        </li>
    );
}

export function HostingSurface({ data, onAction, onNavigate, adding: asked, onCloseForm, workspaces = [], tab, commandRun, guest }: SurfaceProps) {
    const hosting = data.hosting;
    // Adding is the machine's owner's (Tynn #1261).
    const adding = guest === undefined ? asked : undefined;
    return (
        <div data-surface="hosting" className="flex h-full min-h-0 flex-col">
            <Header title="Hosting">
                {guest === undefined ? <ActForm
                    as="hosting.addSite" onAction={onAction} className={`ml-auto ${ADD_ROW}`}
                    ask={(form) => { const w = pickedWorkspace(form, workspaces, 'workspace'); return w ? { kind: 'hosting.addSite', workspaceId: w.id, repoPath: w.path } : null; }}
                    send={{ size: 'xs', disabled: workspaces.length === 0, className: ADD_BUTTON, children: 'Add a site' }}
                >
                    <WorkspacePick workspaces={workspaces} name="workspace" />
                </ActForm> : null}
            </Header>
            <FormOfEach open={adding?.kind === 'site' ? adding : null} of={(one) => one.workspaceId}>{(one) => (
                <AddSiteForm
                    keptAs={{ workspaceId: one.workspaceId, record: one.repoPath }}
                    root={one.repoPath}
                    defaults={one.defaults}
                    existingHosts={(hosting?.sites ?? []).map((s) => s.host)}
                    problems={one.problems}
                    {...(one.phpVersions ? { phpVersions: one.phpVersions } : {})}
                    onSubmit={(f) =>
                        onAction({
                            kind: 'hosting.createSite',
                            workspaceId: one.workspaceId,
                            repoPath: one.repoPath,
                            form: {
                                name: f.name,
                                mode: f.mode,
                                devServer: f.command ? { stack: one.defaults.devServer?.stack ?? 'node', command: f.command } : null,
                                hostPort: f.hostPort,
                                root: f.root,
                                spa: f.spa,
                                phpVersion: f.mode === 'php' ? f.phpVersion : null,
                            },
                        })
                    }
                    onCancel={() => onCloseForm?.()}
                />
            )}</FormOfEach>
            <FormOfEach open={adding?.kind === 'service' ? adding : null} aside={adding?.kind === 'site'} of={(one) => one.workspaceId}>{(one) => (
                <AddServiceForm defaults={one.defaults} problems={one.problems} consent={one.consent} workspaceName={workspaceLabel(workspaces, one.workspaceId)} onSubmit={(form, consent) => onAction({ kind: 'services.create', form, consent })} onCancel={() => onCloseForm?.()} />
            )}</FormOfEach>
            <OnlyLookLine className="border-b border-[var(--border-1)] px-5 py-2" />
            {hosting === null ? (
                <Skeletons />
            ) : (
                <>
                {(hosting.problems ?? []).map((p) => <p key={p} data-hosting-problem className="border-b border-[var(--border-1)] px-5 py-2 text-sm text-[var(--fg-3)]">{p}</p>)}
                {guest === undefined ? <FrontDoorLines frontDoor={hosting.frontDoor} onAction={onAction} /> : null}
                <Tabs key={tab ?? 'sites'} defaultTab={tab ?? 'sites'} variant="underline" className="flex min-h-0 flex-1 flex-col">
                    <Tabs.List className="px-5">
                        <Tabs.Tab value="sites">Sites</Tabs.Tab>
                        <Tabs.Tab value="processes">Processes</Tabs.Tab>
                        <Tabs.Tab value="services">Services</Tabs.Tab>
                    </Tabs.List>
                    <Tabs.Panels className="min-h-0 flex-1 overflow-auto">
                        <Tabs.Panel value="sites">
                            {hosting.sites.length === 0 ? (
                                <Empty>{guest === undefined ? 'No sites yet. Add a site to serve a repo at its own .gen name.' : 'No sites yet.'}</Empty>
                            ) : (
                                <SiteList sites={hosting.sites} editing={hosting.editing ?? null} onAction={onAction} workspaces={workspaces} frontDoor={hosting.frontDoor} guest={guest} />
                            )}
                        </Tabs.Panel>
                        <Tabs.Panel value="processes">
                            <ProcessesPanel processes={hosting.processes} workspaces={workspaces} onAction={onAction} processLog={hosting.processLog ?? null} {...(commandRun ? { commandRun } : {})} />
                        </Tabs.Panel>
                        <Tabs.Panel value="services">
                            <ServicesPanel services={data.services} workspaces={workspaces} onAction={onAction} onNavigate={onNavigate} />
                        </Tabs.Panel>
                    </Tabs.Panels>
                </Tabs>
                </>
            )}
        </div>
    );
}

/** The press an action is, for the line of its row (HeldLine). */
const askOf = (action: FeatureAction): HostAsk => pressOfFeature(action);
const asksOf = (row: RowActions): HostAsk[] => [...row.primary, ...row.menu].flatMap((one) => one.acts.map(askOf));

/**
 * THE FRONT DOOR'S LINES — each a fact with its fix beside it, shown ONLY when true (§4.5's signal
 * rule): Genie's CA read as untrusted (nothing while the store is still being read) and a declined hosts-file prompt
 * are ONE Set up line with the reasons (Tynn #1103), never a paste; a leaf
 * that could not be issued says so; a port another process holds says which and offers Try again; no
 * bundled Caddy says so. All quiet → nothing.
 */
function FrontDoorLines({ frontDoor, onAction }: { frontDoor: FrontDoorStatus; onAction: SurfaceProps['onAction'] }) {
    const button = 'ml-auto shrink-0 rounded-lg border border-[var(--border-1)] px-2.5 py-1 text-[13px]';
    if (!frontDoor.running) {
        // A port another process holds is the person's to free; Try again asks again and starts the front door when it is.
        if (frontDoor.blocked) {
            return (
                <div data-frontdoor-line="blocked" className="flex items-center gap-3 px-5 py-2 text-sm">
                    <HeldLine className="min-w-0 flex-1" asks={[askOf({ kind: 'hosting.retryFrontDoor' })]}>{frontDoor.reason}</HeldLine>
                    <ActButton size="xs" type="button" className={button} ask={{ kind: 'hosting.retryFrontDoor' }} onAction={onAction}>Try again</ActButton>
                </div>
            );
        }
        return (
            <div data-frontdoor-line="off" className="px-5 py-2 text-sm text-[var(--fg-3)] [overflow-wrap:anywhere]">
                {frontDoor.reason}
                {frontDoor.detail ? <details className="text-xs"><summary className="cursor-pointer">Details</summary><p className="break-all font-mono">{frontDoor.detail}</p></details> : null}
            </div>
        );
    }
    const hosts = frontDoor.hosts;
    // ONE notice for opening sites in the person's own browser (Tynn #1103): Set up (runReachSetup) trusts the certificate
    // AND lists the sites in the hosts file in one prompt, so a due trust and a refused hosts write are the same notice,
    // never a "Trust certificate" line beside it. The grey lines say which parts are due, in sentence case.
    const trustDue = frontDoor.trusted === false;
    const hostsError = hosts && 'error' in hosts ? hosts.error : null;
    const due = [
        ...(trustDue ? [`Genie’s certificate is not trusted yet.${frontDoor.trustError ? ` ${sentence(frontDoor.trustError)}` : ''}`] : []),
        ...(hostsError !== null ? [`Your sites are not in the hosts file yet. ${sentence(hostsError)}`] : []),
    ];
    return (
        <>
            {due.length > 0 ? (
                <div data-frontdoor-line="set-up" className="flex items-center gap-3 border-b border-[var(--border-1)] px-5 py-2 text-sm">
                    <HeldLine asks={[askOf({ kind: 'hosting.setUpReach' })]}>
                        Your sites work in Genie’s browser. Set up lets them open in your own browser too: it trusts Genie’s certificate and lists your sites in the hosts file, and your computer asks for permission once.
                        {due.map((d) => <span key={d} data-setup-due className="block text-[var(--fg-3)]">{d}</span>)}
                    </HeldLine>
                    <ActButton size="xs" type="button" icon="globe" className={button} title="Trust Genie’s certificate and add your sites to the hosts file, with one prompt" ask={{ kind: 'hosting.setUpReach' }} onAction={onAction}>Set up</ActButton>
                </div>
            ) : null}
            {frontDoor.certificateError ? (
                <p data-frontdoor-line="certificate" className="border-b border-[var(--border-1)] px-5 py-2 text-sm">{frontDoor.certificateError}</p>
            ) : null}
        </>
    );
}

/** A reason as the notice shows it: sentence case (a reason from the OS or a lower layer may start lower case). */
function sentence(text: string): string {
    return text.length > 0 ? text[0]!.toUpperCase() + text.slice(1) : text;
}

/**
 * BACKGROUND PROCESSES (§6.6). The form adds one the person KEEPS: Genie starts it now, writes it
 * down, and brings it back on every launch until they stop it. A running process offers Stop and
 * Restart; a kept one that is not running offers Start and Remove (a stop is durable, so it stays
 * listed). A site's process is the site's: Remove is never offered for it here.
 *
 * Under a row with output, "Log" opens the end of it — the supervisor's tail, so it is still there
 * after the process exited or crashed, with Genie's own `[genie]` lines saying what happened. A
 * native `<details>` (as Workspace.tsx's plugin menu): its body is in the markup closed or open,
 * and its summary is not a button, so the row's actions stay exactly the row's.
 */
export function ProcessesPanel({ processes, workspaces, onAction, now, commandRun, processLog = null }: { processes: NonNullable<FeatureData['hosting']>['processes']; workspaces: readonly { id: string; path: string; name?: string | undefined }[]; onAction: SurfaceProps['onAction']; now?: number; commandRun?: { processId: string; workspaceId: string }; processLog?: ProcessLogOpen | null }) {
    const run = (a: RowAction) => sendAll(a.acts, onAction);
    const wsName = (id: string) => (workspaces.length > 0 ? workspaceLabel(workspaces, id) : null);
    // The Log the person opened (Tynn #860): shown while its process is still listed.
    const opened = processLog ? processes.find((p) => p.id === processLog.processId) ?? null : null;
    return (
        <div className="flex flex-col">
            <Acts><div className="flex items-center justify-end px-5 py-2">
                <AddProcessButton workspaces={workspaces} onAction={onAction} />
            </div></Acts>
            {commandRun && !processes.some((p) => p.commandRun && p.id === commandRun.processId && p.workspaceId === commandRun.workspaceId) ? (
                <p role="status" className="px-5 py-1 text-xs text-[var(--fg-3)]">This command is not in the current process history.</p>
            ) : null}
            {processes.length === 0 ? (
                <Empty>No background processes yet.<Acts> Add one — a queue worker, a watcher, a dev server — and Genie keeps it running and brings it back after a restart.</Acts></Empty>
            ) : (
                <ul className="divide-y divide-[var(--border-1)]">
                    {processes.map((p) => {
                        const up = p.state === 'running' || p.state === 'restarting';
                        // Drawn in place (no hooks): the row's own buttons stay in this list's element tree.
                        if (p.schedule) return <Fragment key={p.id}>{scheduledRow({ p, up, now: now ?? Date.now(), onAction, workspace: wsName(p.workspaceId) })}</Fragment>;
                        const acts = processActions(p);
                        return (
                            <ProcessRow key={p.id} id={p.id} selected={Boolean(p.commandRun && commandRun?.processId === p.id && commandRun.workspaceId === p.workspaceId)}>
                                <span className="text-sm font-medium">{p.name}</span>
                                {wsName(p.workspaceId) ? <Badge variant="soft" size="sm">{wsName(p.workspaceId)}</Badge> : null}
                                <Badge variant="soft" size="sm">{p.state}</Badge>
                                {p.command ? <span className="min-w-0 truncate font-mono text-xs text-[var(--fg-4)]">{p.command}</span> : null}
                                {p.commandRun ? <CommandRunFacts process={p} now={now} /> : null}
                                {p.reason ? <span className="text-xs text-[var(--danger)]">{p.reason}</span> : null}
                                <Acts><span className="ml-auto flex shrink-0 items-center gap-1.5">
                                    {acts.primary.map((a) => <RowIconButton key={a.id} action={a} onRun={run} />)}
                                    <RowMenu items={acts.menu} onRun={run} />
                                    {logButton(p.id, onAction)}
                                </span></Acts>
                                {p.commandRun || (p.log && p.log.lines > 0) ? (
                                    <details data-process-log={p.id} className="basis-full">
                                        <summary className="cursor-pointer text-xs text-[var(--fg-3)]">
                                            {p.log && p.log.lines > 0 ? <>Log · last {p.log.lines} line{p.log.lines === 1 ? '' : 's'}{p.log.dropped > 0 ? ' (earlier output was cut)' : ''}</> : 'Log'}
                                        </summary>
                                        <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-[var(--bg-1)] p-2 font-mono text-xs">{p.log?.text || (p.commandRun ? (up ? 'No output yet' : 'No output recorded') : '')}</pre>
                                    </details>
                                ) : null}
                            </ProcessRow>
                        );
                    })}
                </ul>
            )}
            {opened ? (
                <Acts><Modal open onClose={() => onAction({ kind: 'hosting.closeProcessLog' })} size="lg">
                    <Modal.Header>{opened.name}</Modal.Header>
                    <Modal.Body>
                        <ProcessLogView process={opened} log={processLog!} />
                    </Modal.Body>
                </Modal></Acts>
            ) : null}
        </div>
    );
}

/**
 * A process's Log (Tynn #860): opens its whole kept output, earlier Genies' included, and a scheduled task's runs. An icon
 * button like the row's others (Tynn #708: icons, named by their label), always last on the line.
 */
function logButton(processId: string, onAction: SurfaceProps['onAction']) {
    // Drawn in place (no component of its own): the row's buttons stay in the row's element tree, as scheduledRow's do.
    return <ActButton type="button" variant="circle" size="sm" icon="file-text" aria-label="Log" title="Log" data-open-log={processId} ask={{ kind: 'hosting.openProcessLog', processId }} onAction={onAction} />;
}

const RUN_WORD: Record<string, string> = { ok: 'Ran', failed: 'Failed', skipped: 'Skipped' };
const RUN_COLOR: Record<string, 'green' | 'red' | 'amber'> = { ok: 'green', failed: 'red', skipped: 'amber' };

/**
 * WHAT THE LOG SHOWS (Tynn #860; the owner: "anything that executes tasks needs to provide a log I can read"). A scheduled
 * task's runs first, newest first: how each ended, when it started and ended, WHY a run failed, and what a nudge sent.
 * Then the output Genie kept — across Genie restarts, with Genie's own line where one took over — or that there is none.
 */
export function ProcessLogView({ process: p, log }: { process: NonNullable<FeatureData['hosting']>['processes'][number]; log: ProcessLogOpen }) {
    const runs = p.schedule?.runs ?? [];
    const nudge = p.schedule?.kind === 'agent-nudge';
    return (
        <div data-process-log-view={p.id} className="flex flex-col gap-3 text-xs">
            {p.schedule ? (
                runs.length > 0 ? (
                    <ol data-scheduled-runs className="flex flex-col gap-1.5">
                        {runs.map((r) => (
                            <li key={`${r.at}:${r.status}`} data-scheduled-run={r.status} className="flex flex-wrap items-baseline gap-2">
                                <Badge color={RUN_COLOR[r.status] ?? 'zinc'} variant="soft" size="sm">{RUN_WORD[r.status] ?? r.status}</Badge>
                                <span className="text-[var(--fg-3)]">{new Date(r.at).toLocaleString()} → {new Date(r.endedAt).toLocaleTimeString()}</span>
                                {r.reason ? <span data-scheduled-run-reason className="basis-full text-[var(--danger)]">{r.reason}</span> : null}
                                {r.sent ? <span className="basis-full text-[var(--fg-3)]">Sent: <span className="text-[var(--fg-2)]">{r.sent}</span></span> : null}
                            </li>
                        ))}
                    </ol>
                ) : <p className="text-[var(--fg-3)]">No runs yet.</p>
            ) : null}
            {log.dropped > 0 ? <p className="text-[var(--fg-4)]">{log.dropped} earlier {log.dropped === 1 ? 'line was' : 'lines were'} cut</p> : null}
            {log.text !== '' || !nudge ? (
                <pre data-process-log-text className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-md bg-[var(--bg-1)] p-2 font-mono">{log.text === '' ? 'No output' : log.text}</pre>
            ) : null}
        </div>
    );
}

/** The form, open until the host took the process; a no is said in it, with what was filled in still there (Tynn #1287). */
function AddProcessAsk({ workspaces, onAction, onClose }: { workspaces: readonly { id: string; path: string; name?: string | undefined }[]; onAction: SurfaceProps['onAction']; onClose: () => void }) {
    const { busy, refused, send } = useSend();
    return <AddProcessForm workspaces={workspaces} busy={busy} refused={refused} onCancel={onClose} onSubmit={async (a) => { let answer: unknown; await send(async () => { answer = await onAction(a); return answer; }, onClose); return answer; }} />;
}

/** "Add process": a button that opens the labelled form in a modal. The only hook in the Processes tab, kept out of the panel. */
export function AddProcessButton({ workspaces, onAction }: { workspaces: readonly { id: string; path: string; name?: string | undefined }[]; onAction: SurfaceProps['onAction'] }) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <Button type="button" size="sm" icon="plus" data-action="add-process" disabled={workspaces.length === 0} onClick={() => setOpen(true)}>Add process</Button>
            <Modal open={open} onClose={() => setOpen(false)} size="md">
                <Modal.Header>Add process</Modal.Header>
                <Modal.Body>
                    <AddProcessAsk workspaces={workspaces} onAction={onAction} onClose={() => setOpen(false)} />
                </Modal.Body>
            </Modal>
        </>
    );
}

/** Focus changes only with the selected target, so live output never steals focus from the person's controls. */
function ProcessRow({ id, selected, children }: { id: string; selected: boolean; children: React.ReactNode }) {
    const ref = useRef<HTMLLIElement>(null);
    useEffect(() => {
        if (!selected) return;
        const row = ref.current;
        const log = row?.querySelector<HTMLDetailsElement>('[data-process-log]');
        if (!row || !log) return;
        log.open = true;
        row.focus({ preventScroll: true });
        row.scrollIntoView?.({ block: 'nearest' });
    }, [selected]);
    return <li ref={ref} data-process={id} tabIndex={selected ? -1 : undefined} className="flex flex-wrap items-center gap-3 px-5 py-2">{children}</li>;
}

/** Only this small clock ticks; the process list's forms, buttons and log DOM remain mounted in place. */
function CommandRunFacts({ process: p, now }: { process: NonNullable<FeatureData['hosting']>['processes'][number]; now: number | undefined }) {
    const [clock, setClock] = useState(() => Date.now());
    const up = p.state === 'running' || p.state === 'restarting';
    useEffect(() => {
        if (!up || now !== undefined) return;
        setClock(Date.now());
        const timer = setInterval(() => setClock(Date.now()), 1_000);
        return () => clearInterval(timer);
    }, [up, now]);
    const start = p.startedAt ?? (up ? p.since : undefined);
    const end = up ? (now ?? clock) : p.since;
    const facts: string[] = [];
    if (start !== undefined && Number.isFinite(start) && Number.isFinite(end)) {
        const seconds = Math.floor(Math.max(0, end - start) / 1_000);
        const duration = seconds >= 3_600 ? `${Math.floor(seconds / 3_600)}h ${Math.floor(seconds % 3_600 / 60)}m ${seconds % 60}s`
            : seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`;
        facts.push(`${up ? 'Elapsed' : 'Duration'} ${duration}`);
    }
    if (!up && p.exitCode !== null) facts.push(`exit ${p.exitCode}`);
    return facts.length > 0 ? <span className="text-xs text-[var(--fg-3)]">{facts.join(' · ')}</span> : null;
}

/**
 * A SCHEDULED TASK'S ROW (genie#1204) — Genie 1's Processes card for one (lib/process-manager.ts `processCard` at
 * v0.7.0-beta.342): the "scheduled" badge; "Running now", "Scheduled" or "Paused — not firing"; the schedule in words, the
 * next and the last run; for a nudge, whom it prompts and with what. Run now, Pause schedule / Enable schedule, Remove.
 */
function scheduledRow({ p, up, now, onAction, workspace = null }: { p: NonNullable<FeatureData['hosting']>['processes'][number]; up: boolean; now: number; onAction: SurfaceProps['onAction']; workspace?: string | null }) {
    const s = p.schedule!;
    const nudge = s.kind === 'agent-nudge';
    const status = up ? 'Running now' : s.enabled ? 'Scheduled' : 'Paused — not firing';
    // Why the last run failed or was skipped, on the row (Tynn #860); its Log has every run.
    const failure = lastFailure(s);
    const acts = scheduledActions(p);
    const run = (a: RowAction) => sendAll(a.acts, onAction);
    return (
        <li data-process={p.id} data-process-scheduled={s.enabled ? 'enabled' : 'paused'} className="flex flex-wrap items-center gap-3 px-5 py-2">
            <span className="text-sm font-medium">{p.name}</span>
            {workspace ? <Badge variant="soft" size="sm">{workspace}</Badge> : null}
            <Badge variant="soft" size="sm">scheduled</Badge>
            <span className="text-xs text-[var(--fg-2)]">{status}</span>
            {!nudge && p.command ? <span className="min-w-0 truncate font-mono text-xs text-[var(--fg-4)]">{p.command}</span> : null}
            <Acts><span className="ml-auto flex shrink-0 items-center gap-1.5">
                {acts.primary.map((a) => <RowIconButton key={a.id} action={a} onRun={run} />)}
                <RowMenu items={acts.menu} onRun={run} />
                {logButton(p.id, onAction)}
            </span></Acts>
            <span className="basis-full text-xs text-[var(--fg-3)]">
                {describeSchedule(s.cron)} · Next run: {formatNextRun(s.nextRunAt, now)} · Last run: {formatLastRun(s.lastRunAt, s.lastRunStatus, now)}
            </span>
            {failure ? <span data-run-reason className="basis-full text-xs text-[var(--danger)]">{failure}</span> : null}
            {nudge ? (
                <span className="basis-full text-xs text-[var(--fg-3)]">Each run nudges {s.agent} with: <span className="text-[var(--fg-2)]">{s.prompt}</span></span>
            ) : null}
            {p.log && p.log.lines > 0 ? (
                <details data-process-log={p.id} className="basis-full">
                    <summary className="cursor-pointer text-xs text-[var(--fg-3)]">Log · last {p.log.lines} line{p.log.lines === 1 ? '' : 's'}{p.log.dropped > 0 ? ' (earlier output was cut)' : ''}</summary>
                    <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-[var(--bg-1)] p-2 font-mono text-xs">{p.log.text}</pre>
                </details>
            ) : null}
        </li>
    );
}

function sameScope(a: ServiceInstance, b: ServiceInstance): boolean {
    return a.scope.kind === b.scope.kind && (a.scope.kind === 'shared' || (b.scope.kind === 'dedicated' && a.scope.workspaceId === b.scope.workspaceId));
}

/** What making `to` active would cost, said on its row; two of one version are no switch of version (Tynn #1674), and shared ones are not made active here. */
function activeWarning(to: ServiceInstance, from: ServiceInstance): string | null {
    if (from.version !== to.version) return switchActiveWarning({ engine: to.engine, from: from.version, to: to.version });
    return to.scope.kind === 'dedicated' ? `Its data is its own, apart from the active ${engineName(from)}. Making it active deletes nothing; switch back any time.` : null;
}

/** Where a Mailpit row's Open inbox goes: the Inbox page for Genie's own, else its web inbox at its .gen name (core/mailpit-name.ts). */
export function inboxUrlOf(i: ServiceInstance): string | null {
    return opensInInbox(i) ? INBOX_PAGE : mailpitInboxUrl(i);
}

/**
 * "Remove and delete data", confirmed ON THE ROW (H6): it says exactly what is deleted — the volume and whose data is
 * in it — before the button that does it. When another workspace keeps data in the engine there is NO delete button,
 * only why (core/service-tenancy.ts, the same verdict main enforces). It acts for the engine's sole holder.
 */
export function DeleteDataConfirm({ instance, workspaces, onAction, onCancel }: { instance: ServiceInstance; workspaces: readonly { id: string; path: string; name?: string | undefined }[]; onAction: SurfaceProps['onAction']; onCancel: () => void }) {
    const holder = soleHolderOf(instance);
    const verdict = deleteDataVerdict(instance, holder, (id) => workspaceLabel(workspaces, id));
    return (
        <div data-delete-confirm={instance.id} data-delete-allowed={verdict.allowed ? 'true' : 'false'} className="flex flex-wrap items-center gap-3 rounded-md border border-[var(--danger)] px-3 py-2 text-sm">
            {verdict.allowed ? (
                <>
                    <span>Removes {instance.engine} {instance.version} and deletes {verdict.deletes}. This cannot be undone.</span>
                    <ActButton size="xs" color="red"
                        type="button"
                        className="ml-auto rounded-lg px-2.5 py-1 text-[13px]"
                        ask={{ kind: 'services.remove', serviceId: instance.id, deleteData: true, ...(holder ? { workspaceId: holder } : {}) }} onAction={onAction}
                    >
                        Delete the data
                    </ActButton>
                </>
            ) : (
                <span data-delete-refused>{verdict.reason}</span>
            )}
            <Button size="xs" type="button" className={verdict.allowed ? 'text-[13px]' : 'ml-auto text-[13px]'} onClick={onCancel}>Keep it</Button>
        </div>
    );
}

/** DOCKER, WHILE IT IS DOWN OR COMING UP (Tynn #1156): Genie starting it, with the time so far; or why it is closed, and Start. */
function DockerLine({ docker, onAction }: { docker: DockerView; onAction: SurfaceProps['onAction'] }) {
    const starting = docker.state === 'starting';
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (!starting) return undefined;
        setNow(Date.now());
        const tick = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(tick);
    }, [starting]);
    if (docker.state === 'starting') {
        return (
            <div data-services-docker="starting" className="flex flex-col gap-1.5 border-b border-[var(--border-1)] px-5 py-2 text-sm">
                <div className="flex items-center gap-2">
                    <Icon name="loader-circle" size="xs" className="shrink-0 animate-spin" />
                    <span>Starting Docker. Your services start once it answers.</span>
                    <span data-docker-elapsed="" className="ml-auto shrink-0 font-mono text-xs text-[var(--fg-3)]">{formatElapsed(Math.max(0, now - docker.since))}</span>
                </div>
                <Progress indeterminate size="sm" color="blue" aria-label="Starting Docker" />
            </div>
        );
    }
    const said = docker.why === 'quit' ? 'Docker was closed, so Genie leaves it closed. Services need it to run.'
        : docker.why === 'held' ? 'Docker is not running. Genie is in safe mode, so nothing starts by itself.'
        : `${docker.reason}.`;
    return (
        <div data-services-docker={docker.why} className="flex items-center gap-2 border-b border-[var(--border-1)] px-5 py-2 text-sm text-[var(--warning)]">
            <HeldLine className="min-w-0 flex-1" asks={[askOf({ kind: 'services.startDocker' })]}>{said}</HeldLine>
            <Acts><ActButton type="button" size="xs" color="blue" className="ml-auto shrink-0" data-action="services-start-docker" ask={{ kind: 'services.startDocker' }} onAction={onAction}>Start Docker</ActButton></Acts>
        </div>
    );
}

/**
 * SERVICE ENGINES (§6.6). Each row: engine and version, scope, status as Docker reported it, the
 * loopback port. The active version is marked; another version offers "Make active" with the data
 * warning ON THE ROW, before the click — a switch is never a surprise. Remove keeps the data volume;
 * "Remove and delete data…" opens a confirmation that names what is deleted, or why it may not be.
 * "Logs" reads the end of the engine's own output; a Mailpit row opens its web inbox in Genie's browser.
 */
function ServicesPanel({ services, workspaces, onAction, onNavigate }: { services: FeatureData['services']; workspaces: readonly { id: string; path: string; name?: string | undefined }[]; onAction: SurfaceProps['onAction']; onNavigate: SurfaceProps['onNavigate'] }) {
    const [confirming, setConfirming] = useState<string | null>(null);
    if (services === null) return <Skeletons />;
    const logs = services.logs ?? null;
    // Tynn #970: a service waits on Docker; the Toolchain's Docker card says why and starts it.
    const dockerDown = services.instances.some((s) => s.status === 'docker-not-running');
    // Genie is starting Docker or offers to: said once, on top, and no row asks the person to start it themselves.
    const dockerLine = services.docker && (services.docker.state === 'starting' || services.docker.canStart) ? services.docker : null;
    return (
        <div className="flex flex-col">
            {dockerLine ? <DockerLine docker={dockerLine} onAction={onAction} /> : dockerDown ? (
                <p data-services-docker-down="" className="flex items-center gap-2 border-b border-[var(--border-1)] px-5 py-2 text-sm text-[var(--warning)]">
                    <span>Docker is not running, so these services cannot start.</span>
                    <Acts><Button type="button" size="xs" variant="ghost" className="ml-auto" data-action="services-open-docker" onClick={() => onNavigate('genie://settings/toolchain')}>Docker in Toolchain</Button></Acts>
                </p>
            ) : null}
            <Acts><ActForm
                as="services.add" onAction={onAction} className={`${ADD_ROW} px-5 py-2`}
                ask={(form) => { const w = pickedWorkspace(form, workspaces, 'workspace'); return w ? { kind: 'services.add', workspaceId: w.id } : null; }}
                send={{ size: 'xs', disabled: workspaces.length === 0, className: ADD_BUTTON, children: 'Add an engine' }}
            >
                <WorkspacePick workspaces={workspaces} name="workspace" />
            </ActForm></Acts>
            {services.instances.length === 0 ? (
                <Empty>No service engines yet.<Acts> Add an engine — Postgres, MySQL, MariaDB, Redis, Mongo, Mailpit, Meilisearch, S3, or an image of your own — dedicated to a workspace or shared by the workstation.</Acts></Empty>
            ) : (
                <ul className="divide-y divide-[var(--border-1)]">
                    {services.instances.map(({ instance: i, status, note, before }) => {
                        const activeSibling = services.instances.find((o) => o.instance.engine === i.engine && o.instance.active && sameScope(o.instance, i))?.instance;
                        const warning = !i.active && activeSibling ? activeWarning(i, activeSibling) : null;
                        const scope = i.scope;
                        const inbox = inboxUrlOf(i);
                        const myLog = logs?.serviceId === i.id ? logs : null;
                        const reading = status === 'reading';
                        // Its button stays the one it was, working, until Docker has said what it is now (Tynn #1629).
                        const acts = serviceActions(i, reading ? before ?? status : status, { warning: warning !== null, logsOpen: myLog !== null });
                        // Navigate first (Open inbox shows Genie's browser), then send; "delete data" opens ITS OWN confirmation on the row.
                        const run = (a: RowAction) => {
                            if (a.confirm === 'inline') { setConfirming(confirming === i.id ? null : i.id); return undefined; }
                            if (a.navigate) onNavigate(a.navigate);
                            return sendAll(a.acts, onAction);
                        };
                        return (
                            <li key={i.id} data-service={i.id} data-service-status={status} data-active={i.active ? 'true' : 'false'} className="flex flex-col gap-1 px-5 py-2">
                                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                                    <span title={engineName(i)} className="min-w-0 max-w-full truncate text-sm font-medium">{engineName(i)}</span>
                                    <Badge variant="soft" size="sm" className="min-w-0 max-w-full"><span className="min-w-0 truncate" title={scope.kind === 'shared' ? undefined : workspaceLabel(workspaces, scope.workspaceId)}>{scope.kind === 'shared' ? 'shared' : workspaceLabel(workspaces, scope.workspaceId)}</span></Badge>
                                    {/* Said on the badge, not on a line of its own, and in one word, no wider than what stood there: the rows below must
                                        not move while it is read (Tynn #1629). */}
                                    {reading
                                        ? <Badge variant="soft" size="sm" className="relative min-w-16 justify-center" title={note}>checking{note ? <span className="sr-only">. {note}</span> : null}</Badge>
                                        : <Badge variant="soft" size="sm" className="min-w-16 justify-center">{status === 'docker-not-running' ? 'Docker is not running' : status === 'unknown' ? 'state unknown' : status}</Badge>}
                                    {i.active ? <Badge variant="soft" size="sm">active</Badge> : null}
                                    <span className="font-mono text-xs text-[var(--fg-4)]">127.0.0.1:{i.publishedPort}</span>
                                    {i.engine === 'custom' && i.image ? <span title={i.image} className="min-w-0 truncate font-mono text-xs text-[var(--fg-4)]">{i.image}</span> : null}
                                    <HeldLine className="-ml-2.5 min-w-0 flex-1 self-stretch" asks={asksOf(acts)} />
                                    <Acts><span className="ml-auto flex shrink-0 items-center gap-1.5">
                                        {acts.primary.map((a) => <RowIconButton key={a.id} action={a} onRun={run} loading={reading && (a.id === 'start' || a.id === 'stop')} {...(a.id === 'open-inbox' ? { 'data-open-inbox': inbox ?? '' } : {})} />)}
                                        <RowMenu items={acts.menu} onRun={run} />
                                    </span></Acts>
                                </div>
                                {warning ? <p className="text-xs text-[var(--warning)]">{warning}</p> : null}
                                {((status === 'docker-not-running' && !dockerLine) || status === 'unknown') && note ? <p className="text-xs text-[var(--warning)]">{note}</p> : null}
                                {confirming === i.id ? <Acts><DeleteDataConfirm instance={i} workspaces={workspaces} onAction={onAction} onCancel={() => setConfirming(null)} /></Acts> : null}
                                {services.updating?.serviceId === i.id ? (
                                    <div data-service-update-confirm={i.id} className="flex flex-col gap-2 rounded-md border border-[var(--border-1)] p-3 text-sm">
                                        <p>{services.updating.note}</p>
                                        {services.updating.dependents.length > 0 ? <p className="text-[var(--warning)]">This interrupts: {services.updating.dependents.join('; ')}.</p> : null}
                                        <Acts><div className="flex gap-3">
                                            <ActButton size="xs" type="button" ask={{ kind: 'services.update', serviceId: i.id, consent: true, confirmed: true }} onAction={onAction}>{services.updating.dependents.length > 0 ? 'Update and interrupt' : 'Pull and update'}</ActButton>
                                            <ActButton size="xs" type="button" ask={{ kind: 'services.cancelUpdate' }} onAction={onAction}>Cancel</ActButton>
                                        </div></Acts>
                                    </div>
                                ) : null}
                                {myLog ? (
                                    <div data-service-log={i.id} className="flex flex-col gap-1">
                                        <div className="flex items-center gap-3 text-xs text-[var(--fg-3)]">
                                            <span>Logs · the last {myLog.tail} lines Docker kept for this engine</span>
                                            <Acts><ActButton size="xs" type="button" className="ml-auto text-[13px]" ask={{ kind: 'services.hideLogs' }} onAction={onAction}>Hide logs</ActButton></Acts>
                                        </div>
                                        <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-[var(--bg-1)] p-2 font-mono text-xs">{myLog.text === '' ? 'The engine has written nothing yet.' : myLog.text}</pre>
                                    </div>
                                ) : null}
                            </li>
                        );
                    })}
                </ul>
            )}
            <EngineChoices instances={services.instances.map((v) => v.instance)} workspaces={workspaces} onAction={onAction} />
        </div>
    );
}

/**
 * WHICH ENGINE EACH WORKSPACE USES, per kind — wherever there is a choice to see: more than one candidate, or a shared one
 * (Genie 1's included) a workspace could detach from. The same rule main emits env by (core/services.ts `chooseEngines`),
 * so what this says a workspace uses is what its processes get. "Use" picks one; "Detach" stops a shared one giving the
 * workspace its connection, keeping its database and data; a detached one offers "Attach" (the same `use`).
 */
export function EngineChoices({ instances, workspaces, onAction }: { instances: readonly ServiceInstance[]; workspaces: readonly { id: string; path: string; name?: string | undefined }[]; onAction: SurfaceProps['onAction'] }) {
    const label = (i: ServiceInstance) => `${i.engine === 'custom' ? `custom ${i.version}` : `${i.engine}${i.variant ? ` (${i.variant})` : ''} ${i.version}`}${i.scope.kind === 'shared' ? ' · shared' : ''}`;
    const rows = workspaces.flatMap((w) => {
        const visible = instances.filter((i) => (i.scope.kind === 'dedicated' ? i.scope.workspaceId === w.id : true));
        return chooseEngines(visible, w.id)
            .filter((c) => c.candidates.length > 1 || c.candidates.some((x) => !x.own))
            .map((c) => ({ workspace: w, choice: c }));
    });
    if (rows.length === 0) return null;
    const run = (a: RowAction) => sendAll(a.acts, onAction);
    return (
        <div data-engine-choices className="flex flex-col gap-1 border-t border-[var(--border-1)] px-5 py-3">
            <span className="text-sm font-medium">In use</span>
            <Table>
                <Table.Head>
                    <Table.Row>
                        <Table.Column label="Workspace" className="px-2 py-1.5 text-xs" />
                        <Table.Column label="Service" className="px-2 py-1.5 text-xs" />
                        <Table.Column label="Version" className="px-2 py-1.5 text-xs" />
                        <Table.Column label="" aria-label="Actions" className="w-10 px-2 py-1.5" />
                    </Table.Row>
                </Table.Head>
                <Table.Body>
                    {rows.map(({ workspace: w, choice: c }) => (
                        <Table.Row key={`${w.id}:${c.kind}`} data-engine-choice={`${w.id}:${c.kind}`} data-chosen={c.chosen?.id ?? ''}>
                            <Table.Cell className="px-2 py-1.5 text-sm">{workspaceLabel(workspaces, w.id)}</Table.Cell>
                            <Table.Cell className="px-2 py-1.5 text-sm">{c.kind}</Table.Cell>
                            <Table.Cell className="px-2 py-1.5 text-sm">
                                <span className="inline-flex items-center gap-2">
                                    {c.chosen ? `${c.chosen.variant ? `${c.chosen.variant} ` : ''}${c.chosen.version}` : 'none'}
                                    {c.chosen && c.chosen.scope.kind === 'shared' ? <Badge variant="soft" size="sm">shared</Badge> : null}
                                </span>
                            </Table.Cell>
                            <Table.Cell className="px-2 py-1.5 text-right"><Acts><RowMenu items={engineChoiceActions(w.id, c, label)} onRun={run} /></Acts></Table.Cell>
                        </Table.Row>
                    ))}
                </Table.Body>
            </Table>
        </div>
    );
}

type ToolchainData = NonNullable<FeatureData['toolchain']>;

/**
 * ONE TOOL ROW'S UPDATE ACTIONS (genie#1306; the owner: "make what I can click on obvious, and make it obvious that
 * something is happening"). Real buttons, each sending the update for the version it names: a language's PATCH first and
 * primary — a security notice's fix (8.4.24 → 8.4.27) — and another line as a separate, secondary button (8.5.12); any
 * other tool's "Update to <latest>". While its update runs the row shows the step with a spinner and every button is
 * off; it ends updated (the new version), or failed — the reason, and Retry. Hook-free: what it renders is what is tested.
 */
/**
 * A BROKEN AGENT CLI'S ONE ACTION (Tynn #698): Repair, Genie running the vendor's installer itself. While it runs the row
 * shows its step on the busy button; it ends repaired (the row re-checked) or failed, the reason on the row and Repair again.
 */
export function CliRepairAction({ t, install, busy, updating, onAction }: { t: ToolStatus; install?: InstallPreview | undefined; busy: boolean; updating?: ToolchainData['updating'] | null; onAction: SurfaceProps['onAction'] }) {
    if (updating && updating.tool === t.tool) {
        return (
            <span data-tool-updating={t.tool} className="ml-auto flex items-center gap-2">
                <Button type="button" size="sm" color="blue" loading disabled data-action="toolchain-repair-cli">{updating.step}</Button>
            </span>
        );
    }
    const fix = cliFix(t, install);
    if (!fix) return null;
    return (
        <ActButton type="button" size="sm" color="red" className="ml-auto" disabled={busy || (updating ?? null) !== null} data-action={fix.action.kind === 'toolchain.install' ? 'toolchain-install' : 'toolchain-repair-cli'} ask={fix.action} onAction={onAction}>
            {fix.label}
        </ActButton>
    );
}

/** Where "Up to date" would claim more than Genie knows (Tynn #984): the same words for every tool, then its buttons. */
function NotLooked({ tool, looked, className = '', children }: { tool: string; looked: NonNullable<ToolCard['looked']>; className?: string; children?: React.ReactNode }) {
    // A sign and what to press, as high as any other answer (Tynn #1522): its two lines of words went when the answer came, and the cards below moved.
    // What was not looked for is named in words below the cards.
    const words = looked.failed ? notLookedWords(looked.at, Date.now()) : 'Looking for newer versions';
    return (
        <span data-newest-unknown={tool} title={words} className={`relative flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-[var(--fg-3)] ${className}`}>
            {looked.failed ? <><span className="sr-only">{words}</span><Icon name="circle-help" size="xs" className="shrink-0" /></> : <span className="min-w-0">{words}</span>}
            {children}
        </span>
    );
}

/** "Up to date", in words: what an up-to-date tool's card says where a button would be (Tynn #1241). */
function UpToDate({ tool }: { tool: string }) {
    return <span data-up-to-date={tool} className="text-xs text-[var(--fg-3)]">Up to date</span>;
}

/** Tynn #1130: another line of a line-bound language is installed side by side by its own Install, never by an update. */
const INSTALL_LINE: Readonly<Record<LineBoundTool, (version: string) => FeatureAction>> = {
    php: (version) => ({ kind: 'toolchain.installPhp', version, consent: true }),
    node: (version) => ({ kind: 'toolchain.installNode', version, consent: true }),
    python: (version) => ({ kind: 'toolchain.installPython', version, consent: true }),
};

export function ToolUpdateActions({ t, looked: unsaid, busy, updating, updated, refusal, onAction }: { t: ToolStatus; looked?: ToolCard['looked']; busy: boolean; updating?: ToolchainData['updating'] | null; updated?: ToolchainData['updated'] | null; refusal?: ToolchainRefusal | null; onAction: SurfaceProps['onAction'] }) {
    const unsure = t.installed !== null && (t.tone === 'unknown' || (t.tone === 'up-to-date' && unsaid !== undefined)), looked = unsaid ?? { at: t.notLooked?.at ?? null, failed: true };
    const update = (version?: string): FeatureAction => ({ kind: 'toolchain.update', tool: t.tool, ...(version ? { version } : {}) });
    if (updating && updating.tool === t.tool) {
        return (
            <span data-tool-updating={t.tool} className="ml-auto flex items-center gap-2">
                <Button type="button" size="sm" color="blue" loading disabled data-action="toolchain-update" {...(updating.version ? { 'data-version': updating.version } : {})}>{updating.step}</Button>
            </span>
        );
    }
    const off = busy || (updating ?? null) !== null;
    // A language Genie installs itself: its patch, then another line. Anything else: what its own updater knows of.
    // Tynn #1130: for PHP, Node and Python the update is ONLY the patch in the installed line; another line is an Install
    // beside it (8.4 and 8.6 side by side), so `php` and every site and worker on it never move line by an Update.
    const language = t.patch !== undefined || t.upgrade !== undefined;
    const lineBound = isLineBound(t.tool);
    const primary = updateTarget(t);
    const secondary = language && (lineBound || t.patch !== undefined) ? t.upgrade : undefined;
    const installLine = lineBound && secondary !== undefined ? INSTALL_LINE[t.tool as LineBoundTool](secondary) : null;
    // Tynn #1241: nothing newer to go to is never an Update. It is said: current, not known (with Check now), or out but not Genie's to install yet.
    const ahead = primary === null && t.tone === 'update-available' && t.installer === 'genie' ? t.latest : null;
    return (
        <>
            {updated && updated.tool === t.tool ? (
                <span data-tool-updated={t.tool} className="rounded-md bg-[var(--success,#16a34a)] px-1.5 py-0.5 text-xs font-medium text-white">✓ {updated.version}</span>
            ) : null}
            {primary !== null ? (
                <ActButton type="button" size="sm" color={t.tone === 'security-update' ? 'red' : 'blue'} className="ml-auto" disabled={off} data-action="toolchain-update" data-version={primary} ask={update(primary)} onAction={onAction}>
                    {t.product ? `Update ${t.product.name} to ${primary}` : `Update to ${primary}`}
                </ActButton>
            ) : t.tone === 'up-to-date' && !unsure ? <UpToDate tool={t.tool} /> : ahead !== null ? (
                <span data-newest-ahead={t.tool} className="ml-auto text-xs text-[var(--fg-3)]">{`${ahead} is out; Genie cannot install it yet`}</span>
            ) : t.noSource ? (
                <span data-no-source={t.tool} className="min-w-0 text-xs text-[var(--fg-3)]">Genie does not look for newer versions of this copy.</span>
            ) : unsure ? (
                <NotLooked tool={t.tool} looked={looked} className="ml-auto">
                    <ActButton type="button" size="xs" disabled={off} data-action="toolchain-check-tool" ask={{ kind: 'toolchain.checkUpdates', tool: t.tool }} onAction={onAction}>Check now</ActButton>
                </NotLooked>
            ) : null}
            {installLine && secondary !== undefined ? (
                <ActButton type="button" size="sm" variant="ghost" disabled={off} data-action="toolchain-install-line" data-version={secondary} ask={installLine} onAction={onAction}>
                    Install {secondary}
                </ActButton>
            ) : secondary !== undefined ? (
                <ActButton type="button" size="sm" variant="ghost" disabled={off} data-action="toolchain-upgrade" data-version={secondary} ask={update(secondary)} onAction={onAction}>
                    {secondary}
                </ActButton>
            ) : null}
            {refusal?.systemUpdate ? (
                <SystemUpdateNotice tool={t.tool} title={toolTitle(t.tool)} offer={refusal.systemUpdate} attrs={{ 'data-tool-refusal': t.tool }} className="basis-full" busy={off} onAction={onAction} />
            ) : refusal ? (
                <span data-tool-refusal={t.tool} className="flex basis-full items-center gap-2 text-xs text-[var(--danger)]">
                    <span>{refusal.reason}</span>
                    {refusal.retry !== undefined ? (
                        <ActButton type="button" size="xs" disabled={off} data-action="toolchain-retry" data-version={refusal.retry} ask={update(refusal.retry)} onAction={onAction}>Retry</ActButton>
                    ) : null}
                </span>
            ) : null}
        </>
    );
}

/**
 * WHAT RUNS ON THE OLD VERSION (genie#1306): the count, the names behind a toggle — not a wall of text — and one choice:
 * update and restart them (first, the default), or update only. Hook-free, like the row's actions.
 */
export function ToolchainUpdateWarning({ warning, busy, onAction }: { warning: NonNullable<ToolchainData['warning']>; busy: boolean; onAction: SurfaceProps['onAction'] }) {
    const label = ({ php: 'PHP', node: 'Node', python: 'Python', go: 'Go', docker: 'Docker' } as Record<string, string>)[warning.tool] ?? warning.tool;
    const go = (restart: boolean): FeatureAction => ({ kind: 'toolchain.update', tool: warning.tool, ...(warning.version ? { version: warning.version } : {}), confirmed: true, restart });
    const n = warning.affected.length;
    return (
        <div data-toolchain-warning={warning.tool} className="flex flex-wrap items-center gap-3 border-b border-[var(--border-1)] px-5 py-2 text-sm">
            <details className="min-w-0">
                <summary className="cursor-pointer text-[var(--warning)]">{warning.tool === 'docker' ? `Stops ${n} running` : `${n} running on ${label}`}</summary>
                <ul className="mt-1 list-disc pl-5 text-xs text-[var(--fg-2)]">
                    {warning.affected.map((a) => <li key={a}>{a}</li>)}
                </ul>
            </details>
            <span className="ml-auto flex shrink-0 gap-2">
                <ActButton type="button" size="sm" color="blue" disabled={busy} data-action="toolchain-update-restart" ask={go(true)} onAction={onAction}>{warning.tool === 'docker' ? 'Update anyway' : 'Update and restart'}</ActButton>
                {warning.tool === 'docker' ? null : <ActButton type="button" size="sm" variant="ghost" disabled={busy} data-action="toolchain-update-only" ask={go(false)} onAction={onAction}>Update only</ActButton>}
            </span>
        </div>
    );
}

/** One row's state in a "Check for updates" run (Tynn #714): an icon and a word, the reason when it failed. */
export function CheckStateMark({ tool, check, corner = false }: { tool: string; check: ToolCheckState; corner?: boolean }) {
    const look = {
        waiting: { icon: 'circle', word: 'Waiting', tone: 'text-[var(--fg-4)]' },
        checking: { icon: 'loader-circle', word: 'Checking', tone: 'text-[var(--fg-3)]' },
        'up-to-date': { icon: 'circle-check', word: 'Up to date', tone: 'text-[var(--success)]' },
        'update-available': { icon: 'circle-arrow-up', word: 'Update available', tone: 'text-[var(--warning)]' },
        failed: { icon: 'circle-x', word: 'Failed', tone: 'text-[var(--danger)]' },
    }[check.state];
    // ON A CARD, IN ITS CORNER (Tynn #1522): a line of its own made each card taller as the check reached it, and moved those below.
    if (corner) {
        return (
            <span data-check-state={check.state} data-check-tool={tool} title={look.word} className={`absolute right-3 top-1.5 grid place-items-center @min-[440px]:top-3 @min-[440px]:size-5 ${look.tone}`}>
                <Icon name={look.icon} size="xs" {...(check.state === 'checking' ? { className: 'animate-spin' } : {})} /><span className="sr-only">{look.word}</span>
            </span>
        );
    }
    return (
        <span data-check-state={check.state} data-check-tool={tool} className={`inline-flex items-center gap-1 text-xs ${look.tone}`}>
            <Icon name={look.icon} size="xs" {...(check.state === 'checking' ? { className: 'animate-spin' } : {})} />
            <span>{check.state === 'failed' ? `${look.word}: ${check.reason}` : look.word}</span>
        </span>
    );
}

/**
 * THE CHECK'S CONTROLS (Tynn #714): "Check for updates" re-checks every row one at a time and installs nothing; while it
 * runs the same place says Stop; and the last-checked time sits beside it. Opening the page never starts this.
 * The buttons change their colours slowly, never their width: Settings' menu folds before the first picture, and a width that grew
 * after it moved the button beside it 16 px (Tynn #1522).
 */
export function ToolchainCheckBar({ tc, busy, onAction }: { tc: ToolchainData | null; busy: boolean; onAction: SurfaceProps['onAction'] }) {
    const running = tc?.checkRun?.running === true;
    const at = tc?.checkedAt ?? null;
    return (
        <>
            <span data-toolchain-checked={at ?? ''} className="hidden w-28 truncate whitespace-nowrap text-right text-xs text-[var(--fg-3)] @min-[700px]:inline" {...(at !== null ? { title: new Date(at).toLocaleString() } : {})}>
                {at === null ? 'Not checked yet' : `Checked ${agoText(at, Date.now())}`}
            </span>
            {running ? (
                <ActButton size="xs" type="button" color="red" labelClassName="contents" className="shrink-0 gap-1.5 whitespace-nowrap transition-colors @min-[540px]:min-w-36" icon="square" data-action="toolchain-check-stop" aria-label="Stop" title="Stop the check" ask={{ kind: 'toolchain.stopCheck' }} onAction={onAction}>
                    <span className="hidden @min-[540px]:inline">Stop</span>
                </ActButton>
            ) : (
                <ActButton size="xs" type="button" labelClassName="contents" className="shrink-0 gap-1.5 whitespace-nowrap transition-colors @min-[540px]:min-w-36" icon="refresh-cw" data-action="toolchain-check-updates" aria-label="Check for updates" title={at === null ? 'Not checked yet' : `Checked ${agoText(at, Date.now())}`} disabled={busy} ask={{ kind: 'toolchain.checkUpdates' }} onAction={onAction}>
                    <span className="hidden @min-[540px]:inline">Check for updates</span>
                </ActButton>
            )}
        </>
    );
}

/**
 * THE TOOLCHAIN (Tynn #962 — the redesign the owner approved on the ArtBoard, 2026-11-20; mockup
 * .ai/sandbox/958-toolchain-mockup.html). A problems strip with one button per problem, logo cards grouped by type with
 * ONE primary action each, progress drawn on the card it is for while the rest of the page stays usable, a side panel per
 * tool, and an activity feed. No raw shell command anywhere: an install says "asks once" or "no password", and the
 * command it runs is its tooltip. UI only: every control sends an action main already handles; the model is
 * renderer/toolchain-view.ts.
 */
export function ToolchainSurface({ data, onAction: act, selected: initial }: SurfaceProps & { selected?: string | undefined }) {
    const looking = useOnlyLook() !== null;
    const tc = data.toolchain;
    // EACH TOOL ON ITS OWN (Tynn #1369): the host names every tool being worked on, and only that one's card is off. An older host does
    // one thing at a time and names none: there the page waits for it, as before.
    const each = tc?.running, held = useHeldUp(), since = useRef(new Map<string, number>());
    const atWork = cardsAtWork(each, since.current, Date.now());
    const busy = each ? null : tc?.busy ?? null;
    // The click shows at once (genie#1306): an update's card says "Starting" until main's own step arrives, and is cleared
    // by the next snapshot either way — an update never looks like nothing happened.
    const [pending, setPending] = useState<{ tool: string; version?: string } | null>(null);
    useEffect(() => { setPending(null); }, [tc]);
    // Main reports every install through ONE busy line; the card it is drawn on is the one the person clicked.
    const [inFlight, setInFlight] = useState<InFlight | null>(null);
    // `undefined`: nothing chosen yet; `null`: the person closed the panel; a key: the tool they chose.
    const [chosen, setChosen] = useState<string | null | undefined>(initial ?? undefined);
    // The action the host answered last, until its refusal is seen: in this snapshot, or in a later one where a push overtook the answer.
    const [answered, setAnswered] = useState<FeatureAction | null>(null);
    // Which of those over the page were put away, until the host says them no more.
    const [putAway, setPutAway] = usePutAway(tc);
    useEffect(() => {
        const refusal = answered ? toolchainRefusalOf(answered, data) : null;
        // Over the page (Tynn #1285), whatever is open under it; refused once more, it is said once more.
        if (refusal && data.toolchain && liesOverPage(refusal, data.toolchain)) {
            setPutAway((away) => away.filter((key) => key !== refusalKey(refusal)));
            setAnswered(null);
            return;
        }
        // Tynn #1437: said in that tool's panel and nowhere on its card, so the panel opens, also when it was closed or another's is open.
        if (refusal?.version === undefined) return;
        setChosen(cardKeyOfTool(refusal.tool));
        setAnswered(null);
    }, [answered, data]);
    const [now, setNow] = useState(() => Date.now());
    // A removal shows on its row from the click (Tynn #1238), and goes on showing if the panel is closed and opened again.
    const working = useWorking();
    const onAction: SurfaceProps['onAction'] = (action) => {
        if (action.kind === 'toolchain.update') setPending({ tool: action.tool, ...(action.version ? { version: action.version } : {}) });
        const card = cardOfAction(action);
        if (card !== null && action.kind !== 'toolchain.setDefault' && action.kind !== 'toolchain.login') setInFlight({ card, at: Date.now(), started: false });
        const answer = act(action);
        void Promise.resolve(answer).then(() => setAnswered(action), () => { /* thrown: said by whoever asked */ });
        return answer;
    };
    const updating = (each ? null : tc?.updating) ?? (pending ? { ...pending, step: 'Starting' } : null);
    const running = busy !== null || (!each && updating !== null);
    // Tynn #968: the mark ends when its work has ended, never on a snapshot that came before the work started.
    useEffect(() => { if (tc) setInFlight((f) => nextInFlight(f, tc, Date.now(), pending !== null)); }, [tc, pending]);
    useEffect(() => {
        if (!running && atWork.size === 0) return undefined;
        const tick = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(tick);
    }, [running, atWork.size > 0]);
    const scan = useToolScan(tc, onAction);
    const servicesWaiting = (data.services?.instances ?? []).filter((s) => s.status === 'docker-not-running').length;
    // One that may only look is offered no install (Tynn #1522), also when an earlier host still sends how it would be done.
    const installs = looking ? undefined : tc?.installs;
    const groups = !tc ? [] : !looking ? toolchainCards(tc) : toolchainCards(tc).map((g) => ({ ...g, cards: g.cards.map((c) => (c.primary?.kind === 'install' ? { ...c, primary: undefined } : c)) }));
    const problems = tc ? toolchainProblems(tc, servicesWaiting) : [];
    const fixable = problems.flatMap((p) => (p.action ? [p.action] : []));
    // "FIX N PROBLEMS": the strip's actions one at a time, each after main has answered the last (toolchain-view nextFix).
    const [fix, setFix] = useState<{ queue: FeatureAction[]; waiting: boolean; refusals: number } | null>(null);
    useEffect(() => {
        if (!fix || fix.waiting) return;
        const { send, rest } = nextFix(fix.queue, tc, fix.refusals);
        if (!send) {
            if (rest.length === 0) setFix(null);
            return;
        }
        setFix({ ...fix, queue: rest, waiting: true });
        void Promise.resolve(onAction(send)).finally(() => setFix((f) => (f ? { ...f, waiting: false } : f)));
        // onAction is a fresh closure every render; the queue advances on the snapshot, not on it.
    }, [fix, tc]);
    const cards = groups.flatMap((g) => g.cards);
    // The panel opens when the person chooses a tool, and only then (Tynn #1062): at the owner's window size a panel that
    // opened by itself took the cards' room before anything was asked of it.
    // One exception: a refused action on a language's version is said in that language's panel, so the panel opens for it
    // (a "Fix N problems" run starts such an install from the strip, with no panel open). Closed after that, it stays closed.
    const refusedCard = (tc?.refusals ?? []).map((r) => (tc && r.version !== undefined && !liesOverPage(r, tc) ? cardKeyOfTool(r.tool) : null)).find((key) => key !== null && cards.some((c) => c.key === key)) ?? null;
    const selectedKey = typeof chosen === 'string' && cards.some((c) => c.key === chosen) ? chosen : chosen === undefined ? refusedCard : null;
    const selectedCard = cards.find((c) => c.key === selectedKey) ?? null;
    // It closes as any other thing over a page does (Tynn #1396): with Escape, unless that was for a text or a menu, and with a
    // click beside it that is for nothing else.
    const panelOpen = selectedCard !== null;
    const surface = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!panelOpen) return undefined;
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || e.defaultPrevented || isTypingTarget(e.target instanceof HTMLElement ? e.target : null)) return;
            e.preventDefault();
            setChosen(null);
        };
        const onBeside = (e: MouseEvent) => {
            if (!(e.target instanceof Element) || surface.current?.contains(e.target) !== true) return;
            if (e.target.closest('[data-toolchain-aside],[data-tool-card],[data-toolchain-problems],[data-version-refusals],a,button,input,select,summary,label') === null && (getSelection()?.toString() ?? '') === '') setChosen(null);
        };
        window.addEventListener('keydown', onKey);
        document.addEventListener('click', onBeside);
        return () => {
            window.removeEventListener('keydown', onKey);
            document.removeEventListener('click', onBeside);
        };
    }, [panelOpen]);
    const checkRows = tc?.checkRun?.rows ?? {};
    // A refused or failed action, drawn on the card it was for (who or what is busy, verbatim); a language version's goes to
    // its panel, and one for a tool with no card (a prerequisite such as vcredist) is said above the cards, never dropped.
    const refusals = tc?.refusals ?? [];
    const toolRefusal = (tool: string) => refusals.find((r) => r.tool === tool && r.version === undefined) ?? null;
    const rowless = refusals.filter((r) => tc && !liesOverPage(r, tc) && r.version === undefined && !tc.tools.some((t) => t.tool === r.tool) && r.tool !== 'machine-path');
    const progressOf = (key: string): { step: string; elapsed: string | null; held?: AtWork | null } | null => {
        const own = atWork.get(key);
        if (own) return { step: own.step, elapsed: formatElapsed(Math.max(now, own.since) - own.since), held: held(own.work, true) };
        if (updating && cardKeyOfTool(updating.tool) === key) return { step: updating.step, elapsed: inFlight?.card === key ? formatElapsed(now - inFlight.at) : null };
        if (busy !== null && inFlight?.card === key) return { step: busy, elapsed: formatElapsed(now - inFlight.at) };
        return null;
    };
    const tally = toolchainTally(groups, problems);
    const machinePath = tc?.machinePath && !looking ? <div className="mx-4 mt-3 overflow-hidden @min-[440px]:mx-6 rounded-xl border border-[var(--border-1)] bg-[var(--bg-1)]"><MachinePathCard mp={tc.machinePath} busy={busy !== null} onAction={onAction} refusal={refusals.find((r) => r.tool === 'machine-path')?.reason ?? null} /></div> : null;
    return (
        // ONE TITLE (Tynn #1062): Settings already heads this page "Toolchain"; the surface brings only its toolbar.
        <div ref={surface} data-surface="toolchain" className="@container flex h-full min-h-0 flex-1 flex-col">
            {/* NOTHING IN IT MOVES, AND NOTHING BELOW IT (Tynn #1522): as many lines as this width needs with every button there and the longest counts,
                whichever of them there are now. What comes and goes, "Fix N problems", is the first of the group, so the others stay where they are. */}
            <div data-toolchain-toolbar="" className="grid shrink-0 grid-cols-1 grid-rows-[1.25rem_2rem] items-center gap-y-1.5 border-b border-[var(--border-1)] px-4 py-2.5 @min-[440px]:px-6 @min-[960px]:grid-cols-[minmax(0,1fr)_auto] @min-[960px]:grid-rows-[2rem] @min-[960px]:gap-x-3">
                <div className="min-w-0 overflow-hidden">{tc !== null ? <ToolchainTallies tally={tally} /> : null}</div>
                {/* Each icon is the button's own: its spinner then takes the icon's place, and no button grows as it is pressed. */}
                {/* ONE GROUP, KEPT TOGETHER ON THE RIGHT (Tynn #1066): "Checked just now" growing into "Checked 8m ago" wrapped
                    "Fix 2 problems" under the counts on one page and not the next. The group never wraps inside itself. */}
                <div data-toolchain-actions="" className="flex min-w-0 flex-nowrap items-center justify-end gap-x-2 @min-[440px]:gap-x-3">
                    {fixable.length > 0 ? (
                        <Button size="sm" type="button" color="blue" labelClassName="contents" className="min-w-[8.75rem] shrink-0 gap-1.5 whitespace-nowrap" icon="wrench" data-action="toolchain-fix-all" disabled={running || fix !== null} loading={fix !== null} title={`Fixes: ${problems.filter((p) => p.action !== null).map((p) => p.title).join('; ')}`} onClick={() => setFix({ queue: fixable, waiting: false, refusals: refusals.length })}>
                            Fix {fixable.length} {fixable.length === 1 ? 'problem' : 'problems'}
                        </Button>
                    ) : null}
                    <ToolchainCheckBar tc={tc} busy={busy !== null} onAction={onAction} />
                    <ActButton size="xs" type="button" labelClassName="contents" className="shrink-0 gap-1.5 whitespace-nowrap transition-colors @min-[540px]:min-w-36" icon="stethoscope" aria-label="Check and repair" title="Check and repair" disabled={busy !== null} ask={{ kind: 'toolchain.repair' }} onAction={onAction}>
                        <span className="hidden @min-[540px]:inline">Check and repair</span>
                    </ActButton>
                </div>
            </div>
            {tc === null ? (
                <NoToolScan scan={scan}><Skeletons rows={6} /></NoToolScan>
            ) : (
                // ONE LAYOUT AT EVERY WIDTH (Tynn #1062): measured on the space the page really has (a container query, not
                // the window's width, which the chat and the Settings menu share). With room, the chosen tool's panel sits
                // beside the cards; without it, the panel takes the cards' place and "All tools" brings them back.
                <div data-toolchain-body="" className="@container relative flex min-h-0 flex-1">
                    <div data-toolchain-main="" className={`min-h-0 min-w-0 flex-1 overflow-y-auto pb-4 ${selectedCard ? 'hidden @min-[860px]:block' : ''}`}>
                        {tc.warning ? <ToolchainUpdateWarning warning={tc.warning} busy={running} onAction={onAction} /> : null}
                        {rowless.map((r) => (
                            <RefusalLine key={`${r.tool} ${r.version ?? ''}`} reason={r.reason} attrs={{ 'data-tool-refusal': r.tool }} className="mx-4 mt-3 @min-[440px]:mx-6" busy={running} onAction={onAction} {...(r.tool in INSTALL_KIND ? { install: (version: string) => ({ kind: INSTALL_KIND[r.tool as LangKey], version, consent: true }) as FeatureAction } : {})} />
                        ))}
                        {problems.length > 0 ? <ProblemsStrip problems={problems} busy={running} onAction={onAction} onOpen={setChosen} /> : null}
                        {machinePath}
                        {groups.map((g) => (
                            <section key={g.group} data-card-group={g.group} className="px-4 @min-[440px]:px-6">
                                <h3 className="mb-2 mt-4 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--fg-3)]">
                                    {g.label}<span aria-hidden="true" className="h-px flex-1 bg-[var(--border-1)]" />
                                </h3>
                                {/* NARROW, A LIST (Tynn #1062): one row per tool (logo, name, what is in use, its status, one action); with room, cards. */}
                                <ul className="grid grid-cols-1 gap-1.5 @min-[440px]:grid-cols-[repeat(auto-fill,minmax(190px,1fr))] @min-[440px]:gap-2.5">
                                    {g.cards.map((c) => (
                                        <ToolCardView
                                            key={c.key}
                                            card={c}
                                            selected={c.key === selectedKey}
                                            busy={running || atWork.has(c.key)}
                                            updating={atWork.get(c.key) ?? updating}
                                            updated={tc.updated ?? null}
                                            refusal={c.tool ? toolRefusal(c.tool.tool) : c.systemTool ? toolRefusal(c.systemTool) : null}
                                            check={c.tool ? checkRows[c.tool.tool] : undefined}
                                            install={c.tool ? installs?.[c.tool.tool] : c.systemTool ? installs?.[c.systemTool] : undefined}
                                            progress={progressOf(c.key)}
                                            onSelect={() => setChosen(c.key)}
                                            onAction={onAction}
                                        />
                                    ))}
                                </ul>
                            </section>
                        ))}
                        {/* Below the cards (Tynn #1522): it comes and goes with each answer, and moves none of them. */}
                        {tally.notLooked.length > 0 ? <p data-not-looked={tally.notLooked.length} className="mx-4 mt-3 text-xs text-[var(--fg-3)] @min-[440px]:mx-6">{`Could not look for newer versions of ${tally.notLooked.length === 1 ? tally.notLooked[0] : `${tally.notLooked.length} tools`}.`}</p> : null}
                        <ActivityFeed tc={tc} />
                    </div>
                    {selectedCard ? (
                        <aside data-toolchain-aside="" className="flex min-h-0 w-full flex-col overflow-y-auto bg-[var(--bg-1)] @min-[860px]:w-[340px] @min-[860px]:shrink-0 @min-[860px]:border-l @min-[860px]:border-[var(--border-1)]">
                            {/* Tynn #1066: where the cards are hidden by the panel, what "need you" counts is still named here. */}
                            {problems.length > 0 ? <div data-toolchain-aside-problems="" className="pb-1 @min-[860px]:hidden"><ProblemsStrip problems={problems} busy={running} onAction={onAction} onOpen={setChosen} /></div> : null}
                            <ToolPanel card={selectedCard} tc={tc} busy={busy !== null} atWork={each ? atWork.get(selectedCard.key)?.step ?? null : tc.busy ?? null} check={selectedCard.lang ? checkRows[selectedCard.lang] : undefined} working={working} onAction={onAction} onClose={() => setChosen(null)} />
                            {/* Tynn #1396: where the cards are hidden by the panel, no button of the page goes with them. */}
                            {machinePath ? <div data-toolchain-aside-path="" className="pb-4 @min-[860px]:hidden">{machinePath}</div> : null}
                        </aside>
                    ) : null}
                </div>
            )}
            {tc !== null ? <VersionRefusals tc={tc} working={working} busy={busy !== null} onAction={onAction} putAway={putAway} onPutAway={(key) => setPutAway((away) => [...away, key])} /> : null}
        </div>
    );
}

/** The counts, on ONE line in the toolbar (Tynn #1062: three big tiles took a screen's worth of room): ready, updates, need you. */
function ToolchainTallies({ tally }: { tally: ReturnType<typeof toolchainTally> }) {
    const item = (id: string, n: number, word: ReactNode, dot: string) => (
        <span data-tally={id} className={`inline-flex items-center gap-1.5 ${n === 0 && id !== 'ready' ? 'text-[var(--fg-3)]' : 'text-[var(--fg-1)]'}`}>
            <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${n === 0 && id !== 'ready' ? 'bg-[var(--fg-4)]' : dot}`} />
            <b className="font-semibold">{n}</b><span>{word}</span>
        </span>
    );
    return (
        <div data-toolchain-tallies="" className="flex items-center gap-x-3 whitespace-nowrap text-xs">
            {item('ready', tally.ready, 'ready', 'bg-[var(--success)]')}
            {item('updates', tally.updates, <>{tally.updates === 1 ? 'update' : 'updates'}{tally.security > 0 ? <span className="hidden @min-[440px]:inline">{` · ${tally.security} security`}</span> : null}</>, 'bg-[var(--warning)]')}
            {item('need-you', tally.needYou, 'need you', 'bg-[var(--danger)]')}
        </div>
    );
}

/** THE PROBLEMS STRIP: each problem, why it matters, and its ONE button (or, with nothing one click fixes, its panel). */
export function ProblemsStrip({ problems, busy, onAction, onOpen }: { problems: readonly ToolchainProblem[]; busy: boolean; onAction: SurfaceProps['onAction']; onOpen: (card: string) => void }) {
    // NARROW, ONE ROW (Tynn #1062: two "can't run" cards filled the owner's narrow view): "2 need you", their names, and a
    // button that shows them. With room, every problem is its own row, as before.
    const [open, setOpen] = useState(false);
    return (
        <div data-toolchain-problems-wrap="" className="mx-4 mt-3 @min-[440px]:mx-6">
        <div data-problems-summary={problems.length} className="flex items-center gap-2 rounded-lg border border-[color-mix(in_srgb,var(--danger)_45%,transparent)] bg-[color-mix(in_srgb,var(--danger)_6%,var(--bg-1))] px-3 py-2 text-sm @min-[440px]:hidden">
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--danger)]" />
            <b className="shrink-0 font-semibold">{`${problems.length} need you`}</b>
            <Button size="xs" type="button" labelClassName="contents" data-problems-toggle="" aria-expanded={open} className="ml-auto shrink-0 gap-1" onClick={() => setOpen(!open)}>
                {open ? 'Hide' : 'Show'}<Icon name={open ? 'chevron-up' : 'chevron-down'} size="xs" />
            </Button>
        </div>
        <ul data-toolchain-problems={problems.length} className={`${open ? 'mt-2' : 'hidden'} divide-y divide-[var(--border-1)] overflow-hidden rounded-xl border border-[color-mix(in_srgb,var(--danger)_45%,transparent)] bg-[color-mix(in_srgb,var(--danger)_6%,var(--bg-1))] @min-[440px]:mt-0 @min-[440px]:block`}>
            {problems.map((p) => (
                <li key={p.key} data-problem={p.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2.5">
                    <ToolLogo tool={p.card} />
                    <div className="min-w-[10rem] flex-1">
                        <b className="text-sm font-semibold">{p.title}</b>
                        {p.why ? <div className="text-xs text-[var(--fg-2)]">{p.why}</div> : null}
                    </div>
                    <span className="ml-auto flex shrink-0 items-center gap-2">
                        {p.note ? <AsksPassword data-problem-note={p.key} /> : null}
                        {p.action ? (
                            <ActButton type="button" size="sm" color="red" data-problem-action={p.key} disabled={busy} ask={p.action!} onAction={onAction}>{p.label}</ActButton>
                        ) : (
                            <Button type="button" size="sm" variant="ghost" data-problem-action={p.key} onClick={() => onOpen(p.card)}>{p.label}</Button>
                        )}
                    </span>
                </li>
            ))}
        </ul>
        </div>
    );
}

/**
 * A REFUSAL, SAID IN PLAIN WORDS (Tynn #1062): a short line (toolchain-view plainRefusal), the version to install instead
 * as a button when there is one, and the engine's own sentence only under "Details".
 */
/**
 * "UPDATE SYSTEM, THEN INSTALL / UPDATE" (Tynn #785; the owner's rule: Genie manages every install and upgrade). Being
 * behind Arch is a normal state, not an error: a NOTICE in amber, in plain words, with the other way on the card named
 * (Genie's own build needs no system update), and the offer, never "run it yourself". The confirm says what happens
 * before anything runs: how many packages update, that a new kernel needs a restart, its buttons, then the list behind
 * a disclosure (a long list never hides the buttons). Confirm sends the action with the go-ahead; the one password
 * prompt is Genie's own, as every elevated step.
 */
function SystemUpdateNotice({ tool, title, offer, alternative = null, attrs, className = '', busy, onAction }: { tool: string; title: string; offer: NonNullable<ToolchainRefusal['systemUpdate']>; alternative?: string | null; attrs: Record<string, string>; className?: string; busy: boolean; onAction: SurfaceProps['onAction'] }) {
    const [confirming, setConfirming] = useState(false);
    const n = offer.packages.length;
    const packages = `${n} package${n === 1 ? '' : 's'}`;
    const install = offer.verb === 'install';
    const go: FeatureAction = install ? { kind: 'toolchain.install', tool, consent: true, systemUpdate: true } : { kind: 'toolchain.update', tool, systemUpdate: true };
    return (
        <div {...attrs} data-tone="notice" className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--warning)] ${className}`}>
            <p data-system-update-why={tool} className="w-full">{`Your system is ${packages} behind Arch. ${install ? 'Installing' : 'Updating'} ${title} on its own could leave it unable to start.`}</p>
            {alternative ? <p data-system-update-alternative={tool} className="w-full text-[var(--fg-2)]">{alternative}</p> : null}
            {!confirming ? (
                <Button size="xs" type="button" color="blue" data-action="toolchain-system-update" disabled={busy} onClick={() => setConfirming(true)}>{`Update system, then ${install ? 'install' : 'update'} ${title}`}</Button>
            ) : (
                <div data-system-update-confirm={tool} className="w-full rounded-md border border-[var(--border-1)] bg-[var(--bg-2)] p-2 text-[var(--fg-1)]">
                    <p>{`Genie updates ${packages} on this computer, then ${install ? 'installs' : 'updates'} ${title}. It asks for your password once.`}</p>
                    {offer.kernel.length > 0 ? <p data-system-update-restart="" className="mt-1 text-[var(--warning)]">{`The kernel (${offer.kernel.join(', ')}) updates too: restart the computer afterwards to load it.`}</p> : null}
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <ActButton size="xs" type="button" color="blue" data-action="toolchain-system-update-confirm" disabled={busy} ask={go} onAction={async (a) => { const answer = await onAction(a); if (!isNo(answer)) setConfirming(false); return answer ?? { ok: true }; }}>{install ? 'Update and install' : 'Update everything'}</ActButton>
                        <AsksPassword data-system-update-note={tool} />
                        <Button size="xs" type="button" data-action="toolchain-system-update-cancel" onClick={() => setConfirming(false)}>Cancel</Button>
                    </div>
                    <details data-system-update-list="" className="mt-2 text-[var(--fg-3)]">
                        <summary className="cursor-pointer select-none text-[11px] font-medium hover:text-[var(--fg-1)]">{`The ${packages}`}</summary>
                        <ul className="mt-1 max-h-40 overflow-y-auto font-mono text-[11px]">
                            {offer.packages.map((p) => <li key={p}>{p}</li>)}
                        </ul>
                    </details>
                </div>
            )}
        </div>
    );
}

function RefusalLine({ reason, attrs, className = '', busy = false, install, vcRuntime, onAction, systemUpdate }: { reason: string; attrs: Record<string, string>; className?: string; busy?: boolean; install?: ((version: string) => FeatureAction) | undefined; vcRuntime?: FeatureAction | undefined; onAction: SurfaceProps['onAction']; systemUpdate?: { tool: string; title: string; offer: NonNullable<ToolchainRefusal['systemUpdate']>; alternative?: string | null; onAction: SurfaceProps['onAction'] } | undefined }) {
    // Tynn #785: behind Arch is a notice with an offer, not a refusal in red.
    if (systemUpdate) return <SystemUpdateNotice {...systemUpdate} attrs={attrs} className={className} busy={busy} />;
    const r = plainRefusal(reason);
    return (
        <div {...attrs} className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--danger)] ${className}`}>
            {r.text}
            {r.install && install ? (
                <ActButton size="xs" type="button" color="blue" data-refusal-install={r.install} disabled={busy} ask={install(r.install)} onAction={onAction}>{`Install ${r.install}`}</ActButton>
            ) : null}
            {r.vcRuntime && vcRuntime ? (
                <ActButton size="xs" type="button" color="blue" data-refusal-vcruntime="" disabled={busy} ask={vcRuntime} onAction={onAction}>Install it (asks for administrator)</ActButton>
            ) : null}
            {r.details ? (
                <details className="w-full text-[var(--fg-3)]">
                    <summary className="cursor-pointer select-none text-[11px] font-medium hover:text-[var(--fg-1)]">Details</summary>
                    <p className="mt-1">{r.details}</p>
                </details>
            ) : null}
        </div>
    );
}

/** A button and its lock, which no line breaks apart (Tynn #752). */
const WITH_LOCK = 'inline-flex max-w-full shrink-0 items-center gap-1.5';

/**
 * AN INSTALL THAT ASKS FOR THE PASSWORD: a lock, named for a screen reader and on hover (Tynn #1062: the words "asks
 * once" and "no password" beside every button were noise). Genie's own installs never ask, and show nothing.
 */
function AsksPassword(props: Record<`data-${string}`, string>) {
    return (
        <span {...props} role="img" aria-label="Asks for your password" title="Asks for your password" className="inline-flex shrink-0 items-center text-[var(--fg-3)]">
            <Icon name="lock" size="xs" />
        </span>
    );
}

/**
 * WHAT A CARD IS USING, in words (Tynn #1062: "8.4.27 ★" and "system 3.13.15" read as nothing): the version, and
 * "Default" (Genie's copy, the default) or "System" (the copy that came with the machine), each with its icon. The
 * version is the card's first mono span (scripts/toolchain-real-cdp.mjs reads it there).
 */
function InUse({ card }: { card: ToolCard }) {
    const chip = card.version !== null ? card.chips.find((c) => c.version === card.version) : undefined;
    return (
        <span data-in-use={card.key} data-in-use-kind={card.inUse ?? 'none'} className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span {...(chip ? { 'data-version-chip': `${card.key}:${chip.version}`, 'data-default': chip.isDefault ? 'true' : 'false' } : {})} className={card.version === null ? 'text-xs text-[var(--fg-3)]' : 'font-mono text-xs text-[var(--fg-1)]'}>{card.version ?? noVersionWord(card)}</span>
            {card.inUse === 'default' ? (
                <Badge variant="soft" size="sm" color="blue" data-in-use-badge="default" title={`Genie's copy, the default: what ${card.title} commands run`} className="inline-flex items-center gap-1"><Icon name="star" size="xs" />Default</Badge>
            ) : card.inUse === 'system' ? (
                <Badge variant="soft" size="sm" color="zinc" data-in-use-badge="system" title="The copy that came with this machine" className="inline-flex items-center gap-1"><Icon name="monitor" size="xs" />System</Badge>
            ) : null}
        </span>
    );
}

/** A card's status in its corner: an icon, named for a screen reader and on hover. Quiet and missing cards have none. */
function CardStatus({ card }: { card: ToolCard }) {
    const word = card.tool?.unchecked ? noVersionWord(card) : card.tool?.signedOut ? 'Not signed in' : card.tool ? cliFix(card.tool, undefined)?.word ?? toneLabel(card.tool.tone, card.tool.noFixes) : null;
    const look = {
        ok: { icon: 'check', tone: 'bg-[color-mix(in_srgb,var(--success)_15%,transparent)] text-[var(--success)]', word: word ?? 'Up to date' },
        update: { icon: 'arrow-up', tone: 'bg-[color-mix(in_srgb,var(--warning)_15%,transparent)] text-[var(--warning)]', word: word ?? 'Update available' },
        problem: { icon: 'circle-alert', tone: 'bg-[color-mix(in_srgb,var(--danger)_15%,transparent)] text-[var(--danger)]', word: word ?? 'Needs you' },
    }[card.state as 'ok' | 'update' | 'problem'];
    if (!look) return null;
    return (
        <span data-card-status={card.state} role="img" aria-label={look.word} title={look.word} className={`hidden size-5 shrink-0 place-items-center rounded-full @min-[440px]:absolute @min-[440px]:right-3 @min-[440px]:top-3 @min-[440px]:grid ${look.tone}`}>
            <Icon name={look.icon} size="xs" />
        </span>
    );
}

/** The step, the elapsed time, and a bar, ON the card; the rest of the page goes on working. As high as a button in each of its states (Tynn #1522). */
function CardProgress({ card, progress }: { card: ToolCard; progress: { step: string; elapsed: string | null; held?: AtWork | null } }) {
    const held = progress.held ?? null, waits = held?.waits !== undefined, late = held !== null && !waits && held.late === true;
    return (
        <div data-card-progress={card.key} {...(card.tool ? { 'data-tool-updating': card.tool.tool } : card.systemTool ? { 'data-tool-updating': card.systemTool } : {})}
            className={`grid h-7 w-full min-w-0 grid-cols-[auto_minmax(0,1fr)] content-center items-center gap-x-2 text-[11px] leading-[13px] [&_button]:col-start-1 @min-[440px]:[&_button]:col-start-2 [&_button]:row-start-1 @min-[440px]:grid-cols-[minmax(0,1fr)_auto] ${late ? '[&_button]:row-span-2' : ''}`}>
            <div className={`${waits ? 'hidden' : 'flex'} col-start-2 min-w-0 items-center justify-between gap-2 text-[var(--fg-2)] @min-[440px]:col-start-1`}>
                <span title={progress.step} className="flex min-w-0 items-center gap-1.5"><Icon name="loader-circle" size="xs" className="shrink-0 animate-spin" /><span className="truncate">{progress.step}</span></span>
                {progress.elapsed !== null ? <span data-card-elapsed="" className="ml-auto shrink-0 font-mono">{progress.elapsed}</span> : null}
            </div>
            {waits || late ? <div data-card-held={card.key} role="status" title={waits ? waitsWords(held!.waits!) : undefined} className="contents [&>span]:col-start-2 [&>span]:line-clamp-2 @min-[440px]:[&>span]:col-start-1"><HeldUp held={held!} /></div> : held !== null ? <HeldUp held={held} /> : null}
            {/* On the card's lower edge, where it takes no room. */}
            <div className="absolute inset-x-3 bottom-0.5 @min-[440px]:bottom-1"><Progress indeterminate size="sm" color="blue" aria-label={`${card.title}: ${progress.step}`} /></div>
        </div>
    );
}

/** A CARD IS AS HIGH WHILE ITS TOOL IS AT WORK AS IT WAS WITH ITS BUTTONS (Tynn #1522): what says how far it is stands in the room they had, so the cards below stay where they are. */
function CardFoot({ progress, children }: { progress: ReactNode; children: ReactNode }) {
    const foot = useRef<HTMLDivElement>(null), had = useRef<{ readonly minHeight: number; readonly flexBasis: number } | null>(null);
    useLayoutEffect(() => {
        const el = foot.current;
        if (!progress && el && el.offsetHeight > 0) had.current = { minHeight: el.offsetHeight, flexBasis: el.offsetWidth };
    });
    return progress
        ? <div data-card-foot="work" style={had.current ? { minHeight: had.current.minHeight, ['--had' as string]: `${had.current.flexBasis}px` } : undefined} className="flex min-h-7 min-w-0 grow-[99] basis-[var(--had,10rem)] items-center @min-[440px]:mt-auto @min-[440px]:grow-0 @min-[440px]:basis-auto">{progress}</div>
        : <div ref={foot} data-card-foot="" data-card-actions="" className="ml-auto flex min-h-7 flex-wrap items-center gap-1.5 @min-[440px]:ml-0 @min-[440px]:mt-auto [&_.ml-auto]:ml-0">{children}</div>;
}

/**
 * ONE TOOL'S CARD: its logo, name and version, its versions as chips (the default starred), its status, and ONE primary
 * action (`data-card-primary`) — or, while something runs for it, the progress. Clicking the card opens its panel; that
 * is never disabled, so the page stays usable while anything runs. Hook-free: what it renders is what is tested.
 */
export function ToolCardView({ card, selected, busy, updating, updated, refusal, check, install, progress, onSelect, onAction }: {
    card: ToolCard; selected: boolean; busy: boolean; updating: ToolchainData['updating'] | null; updated: ToolchainData['updated'] | null;
    refusal: ToolchainRefusal | null; check: ToolCheckState | undefined; install: InstallPreview | undefined;
    progress: { step: string; elapsed: string | null } | null; onSelect: () => void; onAction: SurfaceProps['onAction'];
}) {
    const t = card.tool;
    const missing = card.state === 'missing';
    // Tynn #785: the other way on this card when the system is behind Arch: Genie's own build needs no system update.
    const genieOwn = card.primary?.kind === 'install' && card.lang !== null ? `Genie's own ${card.title} ${card.primary.version} needs no system update.` : null;
    // A real button (Tynn #1062: a ghost "Versions" read as plain text).
    const versionsButton = card.lang !== null || card.key === 'playwright'
        ? <Button type="button" size="sm" labelClassName="contents" className="gap-1.5" data-open-panel={card.key} onClick={onSelect}><Icon name="layers" size="xs" />{card.key === 'playwright' ? 'Browsers' : 'Versions'}</Button>
        : null;
    const note = installNote(install);
    // The system's package (pacman, Tynn #968), beside Genie's own build, for a language Genie manages no version of yet.
    // Go and Rust have one card for both copies: Genie's own comes first there too, and asks for no password (Tynn #984).
    const ownFirst = card.primary?.kind === 'install' ? t?.tool : undefined;
    const system = t ? ownFirst : card.systemTool;
    const sys = system && missing && install && 'label' in install ? system : null;
    const systemInstall = sys ? (
        <span className={WITH_LOCK}>
            <ActButton type="button" size="sm" data-action="toolchain-install" data-install-system={sys} title={install && 'label' in install ? install.label : undefined} disabled={busy} ask={{ kind: 'toolchain.install', tool: sys, consent: true }} onAction={onAction}>{`Install system ${card.title}`}</ActButton>
            {note ? <AsksPassword data-install-note={sys} /> : null}
        </span>
    ) : null;
    // The versions beside the one in use, said once each ("Also 8.3.26"); the one in use is on the line under the name.
    const others = card.chips.filter((c) => c.version !== card.version);
    // Genie's copy, named as Genie's where the machine has (or offers) its own beside it (Tynn #1062: "Install 3.15.1" beside
    // "system 3.13.15" did not say which copy it installs).
    const genies = (label: string) => (card.inUse === 'system' || sys ? label.replace(/^Install /, "Install Genie's ") : label);
    let actions: React.ReactNode = null;
    if (t?.checking) {
        actions = <span data-still-checking={t.tool} role="status" className="text-xs text-[var(--fg-3)]">Still checking</span>;
    } else if (t && t.tone === 'broken') {
        actions = <span data-card-primary={t.missing ? 'install' : 'repair'} className="contents"><CliRepairAction t={t} install={install} busy={busy} updating={updating} onAction={onAction} /></span>;
    } else if (t && t.unanswered) {
        // `unchecked` (Tynn #1259): whether it is there is not known, so an install is never offered for it.
        actions = <ActButton type="button" size="sm" color="blue" data-card-primary="check" data-action="toolchain-check-again" disabled={busy} ask={t.unchecked ? checkNow(t) : { kind: 'toolchain.check' }} onAction={onAction}>{t.unchecked ? 'Check now' : 'Check again'}</ActButton>;
    } else if (t && t.installed !== null && t.daemon) {
        // Tynn #970: Docker installed and not usable says so, ahead of any version talk; Start is one password prompt.
        const words = DOCKER_DAEMON_WORDS[t.daemon];
        actions = (
            <>
                {t.daemon === 'needs-login' ? null : <ActButton type="button" size="sm" color="blue" data-card-primary="start" data-action="toolchain-start-docker" disabled={busy} title="Enable and start Docker; asks for your password once" ask={{ kind: 'toolchain.startDocker' }} onAction={onAction}>Start</ActButton>}
                <Badge variant="soft" size="sm" color="amber" data-docker-daemon={t.daemon}>{words.badge}</Badge>
            </>
        );
    } else if (t && t.signedOut) {
        actions = (
            <>
                <ActButton type="button" size="sm" color="blue" data-card-primary="login" data-action="toolchain-login" disabled={busy} ask={{ kind: 'toolchain.login', tool: t.tool }} onAction={onAction}>Log in</ActButton>
                <Badge variant="soft" size="sm" color="amber" data-tool-signed-out={t.tool}>Not signed in</Badge>
            </>
        );
    } else if (t && t.installed !== null) {
        const offered = updateTarget(t) !== null || t.upgrade !== undefined || t.tone === 'unknown';
        actions = (
            <>
                <span data-card-primary="update" className="contents"><ToolUpdateActions t={t} looked={card.looked} busy={busy} updating={updating} updated={updated} refusal={refusal} onAction={onAction} /></span>
                {offered ? null : versionsButton}
            </>
        );
    } else if (t && t.installed === null && card.primary?.kind !== 'install' && !(card.unread && !(install && 'label' in install))) {
        actions = install && 'label' in install ? (
            <span className={WITH_LOCK}>
                <ActButton type="button" size="sm" color={card.key === 'docker' ? 'red' : 'blue'} data-card-primary="install" data-action="toolchain-install" disabled={busy} title={install.label} ask={{ kind: 'toolchain.install', tool: t.tool, consent: true }} onAction={onAction}>Install</ActButton>
                {note ? <AsksPassword data-install-note={t.tool} /> : null}
            </span>
        ) : install ? (
            <span data-install-refused={t.tool} className="text-xs text-[var(--fg-3)]">{install.refused}</span>
        ) : null;
    } else if (card.primary?.kind === 'patch') {
        const lang = card.lang!;
        actions = (
            <>
                <ActButton type="button" size="sm" color="blue" data-card-primary="patch" data-version={card.primary.version} disabled={busy} title={`${card.title} ${card.primary.version} takes the place of ${card.primary.from}`} ask={{ kind: INSTALL_KIND[lang], version: (card.primary as { version: string }).version, consent: true, replaces: (card.primary as { from: string }).from } as FeatureAction} onAction={onAction}>
                    {`Update to ${card.primary.version}`}
                </ActButton>
                {versionsButton}
            </>
        );
    } else if (card.primary?.kind === 'install') {
        const lang = card.lang!;
        const version = card.primary.version;
        actions = (
            <>
                <ActButton type="button" size="sm" color="blue" data-card-primary="install" data-version={version} disabled={busy} ask={{ kind: INSTALL_KIND[lang], version, consent: true } as FeatureAction} onAction={onAction}>{genies(card.primary.label)}</ActButton>
                {systemInstall}
            </>
        );
    } else if (card.unread) {
        const lang = card.lang!;
        actions = (
            <>
                <ActButton type="button" size="sm" color="blue" data-card-primary="read-versions" disabled={busy} ask={{ kind: 'toolchain.readVersions', lang: lang as FeedLang }} onAction={onAction}>Try again</ActButton>
                {systemInstall}
            </>
        );
    } else if (card.refused) {
        actions = <><span data-card-refused={card.key} className="text-xs text-[var(--fg-3)]">{card.refused}</span>{systemInstall}</>;
    } else if (systemInstall) {
        actions = systemInstall;
    } else if (card.looked) {
        const lang = card.lang;
        actions = (
            <>
                <NotLooked tool={card.key} looked={card.looked}>
                    {lang !== null && card.looked.failed ? <ActButton type="button" size="xs" data-card-read-versions={lang} disabled={busy} ask={{ kind: 'toolchain.readVersions', lang }} onAction={onAction}>Try again</ActButton> : null}
                </NotLooked>
                {versionsButton}
            </>
        );
    } else {
        // The system's copy, and nothing newer of Genie's on its line (Tynn #1239): it is up to date.
        actions = <>{card.inUse === 'system' && card.state === 'ok' ? <UpToDate tool={card.key} /> : null}{versionsButton}</>;
    }
    return (
        <li
            data-tool-card={card.key}
            {...(t ? { 'data-tool': t.tool, 'data-tone': t.tone } : card.systemTool ? { 'data-tool': card.systemTool } : {})}
            data-card-state={card.state}
            data-selected={selected ? 'true' : 'false'}
            className={`relative flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border px-3 py-2 @min-[440px]:min-h-28 @min-[440px]:flex-col @min-[440px]:flex-nowrap @min-[440px]:items-stretch @min-[440px]:gap-2 @min-[440px]:rounded-xl @min-[440px]:p-3 ${missing ? 'border-dashed border-[var(--border-1)] bg-transparent' : 'border-[var(--border-1)] bg-[var(--bg-1)]'} ${selected ? 'border-[var(--primary)] ring-1 ring-[var(--primary)]' : ''}`}
        >
            <Button type="button" variant="ghost" data-select-tool={card.key} aria-pressed={selected} className="h-auto min-w-0 flex-auto justify-start gap-2.5 p-0 text-left hover:bg-transparent @min-[440px]:flex-none @min-[440px]:pr-6" onClick={onSelect}>
                <ToolLogo tool={card.key} />
                <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-sm font-semibold text-[var(--fg-1)]">{card.title}</span>
                    <InUse card={card} />
                </span>
            </Button>
            {check && check.state !== 'failed' && (card.state !== 'problem' || check.state === 'waiting' || check.state === 'checking') ? <CheckStateMark tool={t?.tool ?? card.key} check={check} corner /> : <CardStatus card={card} />}
            {others.length > 0 ? (
                <span data-version-chips={card.key} className="hidden flex-wrap items-center gap-1 text-[11px] text-[var(--fg-3)] @min-[440px]:flex">
                    <span>Also</span>
                    {others.map((c) => (
                        <span key={c.version} data-version-chip={`${card.key}:${c.version}`} data-default={c.isDefault ? 'true' : 'false'} className="font-mono text-[var(--fg-2)]">{c.version}</span>
                    ))}
                </span>
            ) : null}
            {t && copiesWords(t.copies) !== null ? (
                <span data-tool-copies={t.tool} title={`Used: ${t.copies!.path}\nOthers:\n${t.copies!.others.join('\n')}`} className="w-full text-[11px] text-[var(--fg-3)]">{copiesWords(t.copies)}</span>
            ) : null}
            {/* One that could not be checked says so above, and why below. */}
            {check?.state === 'failed' && !(t?.unchecked || (card.looked && check.reason === COULD_NOT_LOOK)) ? <CheckStateMark tool={t?.tool ?? card.key} check={check} /> : null}
            {/* A SECURITY UPDATE is not a badge colour away from "update available" (PHP2Shell, 2026-10-22): the danger colour, and the advisory in words. */}
            {t?.tone === 'security-update' ? <span data-tool-security={t.tool} className="self-start rounded-md bg-[var(--danger)] px-1.5 py-0.5 text-xs font-medium text-white">{toneLabel(t.tone, t.noFixes)}</span> : null}
            {t?.advisory ? <span data-tool-advisory={t.tool} className="w-full text-xs text-[var(--danger)]">{t.advisory}</span> : null}
            {/* Tynn #698: an agent CLI the health check found cannot run says why; an Update cannot fix it (the repair is its own action). */}
            {t?.problem ? <span data-tool-problem={t.tool} className="w-full text-xs [overflow-wrap:anywhere] text-[var(--danger)]">{cliFix(t, install)?.why ?? t.problem}</span> : null}
            {t?.daemon && t.installed !== null ? <span data-docker-why={t.daemon} className="w-full text-xs text-[var(--warning)]">{DOCKER_DAEMON_WORDS[t.daemon].why}</span> : null}
            <CardFoot progress={progress ? <CardProgress card={card} progress={progress} /> : null}>{actions}</CardFoot>
            {/* An update that failed on its own at a start (Tynn #1155): once, with why and Retry; a click's own refusal replaces it. */}
            {t?.updateFailed && !refusal && !progress && updating?.tool !== t.tool ? (
                <span data-tool-update-failed={t.tool} title={t.updateFailed.reason} className="flex w-full flex-wrap items-start gap-2 text-xs text-[var(--danger)]">
                    <span className="min-w-0 shrink grow basis-28 break-words">{`Update to ${t.updateFailed.version} failed: ${plainRefusal(t.updateFailed.reason).text}`}</span>
                    <ActButton type="button" size="xs" disabled={busy} data-action="toolchain-retry" data-version={t.updateFailed.version} ask={{ kind: 'toolchain.update', tool: t.tool, version: t.updateFailed!.version }} onAction={onAction}>Retry</ActButton>
                </span>
            ) : null}
            {refusal && t && (t.installed === null || t.tone === 'broken' || t.daemon !== undefined) ? <RefusalLine reason={refusal.reason} attrs={{ 'data-tool-refusal': t.tool }} className="w-full" busy={busy} onAction={onAction} systemUpdate={refusal.systemUpdate ? { tool: t.tool, title: card.title, offer: refusal.systemUpdate, alternative: genieOwn, onAction } : undefined} /> : null}
            {refusal && !t && card.systemTool ? <RefusalLine reason={refusal.reason} attrs={{ 'data-tool-refusal': card.systemTool }} className="w-full" busy={busy} onAction={onAction} systemUpdate={refusal.systemUpdate ? { tool: card.systemTool, title: card.title, offer: refusal.systemUpdate, alternative: genieOwn, onAction } : undefined} /> : null}
        </li>
    );
}

/** How each language's panel words itself — the words each of its sections used before #962. */
const LANG_COPY: Readonly<Record<LangKey, { readonly heading: string; readonly name: string; readonly means: string; readonly binary: string; readonly source: string; readonly refusedDot: boolean }>> = {
    php: { heading: 'PHP versions', name: 'PHP', means: '`php` is', binary: 'php', source: 'windows.php.net (checked against its published sha256)', refusedDot: false },
    node: { heading: 'Node versions', name: 'Node', means: '`node` is', binary: 'node', source: 'nodejs.org (checked against its published sha256)', refusedDot: false },
    go: { heading: 'Go versions', name: 'Go', means: '`go` is', binary: 'go', source: 'go.dev (checked against its published sha256)', refusedDot: false },
    python: { heading: 'Python versions', name: 'Python', means: '`python` and `pip` are', binary: 'python', source: 'python.org (checked against its published sha256)', refusedDot: true },
    java: { heading: 'Java (Temurin JDKs)', name: 'Java', means: '`java` and `javac` are', binary: 'java', source: 'Eclipse Temurin from Adoptium (checked against its published sha256)', refusedDot: true },
    ruby: { heading: 'Ruby versions', name: 'Ruby', means: '`ruby`, `gem` and `bundle` are', binary: 'ruby', source: "ruby-lang.org's source on Linux, RubyInstaller on Windows (checked against the published sha256)", refusedDot: true },
    rust: { heading: 'Rust versions', name: 'Rust', means: '`rustc` and `cargo` are', binary: 'rustc', source: 'rustup (rust-lang.org; each part verified)', refusedDot: true },
    dotnet: { heading: '.NET SDKs', name: '.NET SDK', means: '`dotnet` is', binary: 'dotnet', source: 'Microsoft (checked against its published sha512)', refusedDot: true },
};

/**
 * THE SIDE PANEL for the chosen card: its logo and what its command points at; a language's versions (the default as a
 * radio, the system copy, the sites pinned to each, a patch per version, Remove, and Install another version); Playwright's
 * browsers; or, for a tool Genie keeps one copy of, what it is and where it updates from.
 */
function ToolPanel({ card, tc, busy, atWork, check, working, onAction, onClose }: { card: ToolCard; tc: ToolchainData; busy: boolean; /** Its step now. */ atWork: string | null; check: ToolCheckState | undefined; working: Working; onAction: SurfaceProps['onAction']; onClose: () => void }) {
    const view = card.lang ? langView(tc, card.lang) : undefined;
    const current = card.lang ? tc.defaults?.[card.lang] ?? null : null;
    const dir = (view?.managed.find((m) => m.version === current) as { dir?: string } | undefined)?.dir;
    // WHERE IT COMES FROM, in words (Tynn #1062: "php → 8.4.27 · C:\Users\<name>\.g…" was cut off and showed the home
    // folder). The folder is only behind the copy button.
    const origin = card.inUse === 'default' ? 'Installed by Genie · the default' : card.inUse === 'system' ? 'On your system' : card.version === null ? noVersionWord(card) : null;
    const copied = useCopyText();
    return (
        <div data-toolchain-panel={card.key} className="flex flex-col">
            <div className="flex items-center gap-2 border-b border-[var(--border-1)] px-3 py-2">
                <Button type="button" size="sm" variant="ghost" labelClassName="contents" className="gap-1.5" data-panel-close="" onClick={onClose}><Icon name="arrow-left" size="xs" />All tools</Button>
            </div>
            <div className="flex items-center gap-3 border-b border-[var(--border-1)] px-5 py-4">
                <ToolLogo tool={card.key} size="lg" />
                <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-2 text-base font-semibold">{card.title}<span className="font-mono text-sm font-normal text-[var(--fg-2)]">{card.version ?? ''}</span></div>
                    {/* WHAT IS RUNNING NOW, in the panel the person is looking at (Tynn #1066: a click on "Install it (asks for administrator)"
                        showed nothing while Windows waited for approval), in the place of where it comes from: nothing below it moves (Tynn #1522). */}
                    {atWork ? (
                        <p data-panel-busy={card.key} role="status" title={atWork} className="flex h-6 items-center gap-1.5 text-[11px] leading-3 text-[var(--fg-2)]">
                            <Icon name="loader-circle" size="xs" className="shrink-0 animate-spin" /><span className="line-clamp-2">{atWork}</span>
                        </p>
                    ) : origin ? (
                        <div data-panel-origin={card.inUse ?? 'none'} className="flex min-h-6 items-center gap-1 text-xs text-[var(--fg-3)]">
                            <span>{origin}</span>
                            {dir ? (
                                <Button type="button" size="xs" variant="ghost" data-copy-path="" aria-label="Copy the folder it is in" title={copied.state === 'copied' ? 'Copied' : copied.state === 'failed' ? 'Copy failed' : dir} className="size-6 p-0" onClick={() => { void copied.copy(dir); }}>
                                    <Icon name={copied.state === 'copied' ? 'check' : 'copy'} size="xs" />
                                </Button>
                            ) : null}
                            <CopyAnnounce state={copied.state} />
                        </div>
                    ) : <div className="h-6" />}
                </div>
            </div>
            {card.lang && view ? (
                <LanguagePanel lang={card.lang} view={view} kept={tc.kept ?? {}} patches={tc.patches?.[card.lang]} current={current} busy={busy} check={check} working={working} onAction={onAction} refusals={(tc.refusals ?? []).filter((r) => r.tool === card.lang && r.version !== undefined && !liesOverPage(r, tc))} />
            ) : card.key === 'playwright' && tc.playwright ? (
                <PlaywrightBrowsers playwright={tc.playwright} busy={busy} onAction={onAction} refusals={(tc.refusals ?? []).filter((r) => r.tool === 'playwright')} />
            ) : card.key === 'composer' && tc.composer ? (
                <ComposerPanel composer={tc.composer} busy={busy} onAction={onAction} />
            ) : (
                <section data-tool-panel={card.key} className="flex flex-col gap-1 px-5 py-3.5 text-sm">
                    <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--fg-3)]">On this machine</h4>
                    <p className="text-[var(--fg-2)]">{card.tool?.checking && card.tool.installed === null ? `Genie is still checking ${card.title}.` : card.tool?.unchecked ? `Genie could not check ${card.title}.` : card.tool?.installed ? `${card.title} ${card.tool.installed}` : card.tool && isHere(card.tool) ? `${card.title} is on this machine.` : `${card.title} is not on this machine.`}</p>
                    {card.tool?.product ? <p className="text-xs text-[var(--fg-3)]">{`${card.tool.product.name} ${card.tool.product.installed}`}</p> : null}
                    {card.tool?.latest && card.tool.latest !== (card.tool.product?.installed ?? card.tool.installed) ? <p className="text-xs text-[var(--fg-3)]">Newest: {card.tool.latest}</p> : null}
                    {card.tool?.source ? <p className="text-xs text-[var(--fg-3)]">Updates from {card.tool.source}.</p> : null}
                    {card.tool?.signedOut ? <p className="text-xs text-[var(--warning)]">Signed out: its agents start once you log in.</p> : null}
                </section>
            )}
        </div>
    );
}

/**
 * ONE LANGUAGE'S VERSIONS, in the panel: "what `php` means everywhere" as a radio per version and one for the system's
 * copy; each version's sites (a pinned version's Remove is refused, and says why before it is pressed), its advisory and
 * its patch (which takes its place, Tynn #1237); and Install another version — or, where Genie installs none
 * here, why. Every handle is the one its section had before #962 (`data-<lang>-version`, `-install`, `-refusal`…).
 */
function LanguagePanel({ lang, view, kept, patches, current, busy, check, working, onAction, refusals }: { lang: LangKey; view: NonNullable<ReturnType<typeof langView>>; kept: NonNullable<ToolchainData['kept']>; patches: PatchesView | undefined; current: string | null; busy: boolean; check: ToolCheckState | undefined; working: Working; onAction: SurfaceProps['onAction']; refusals: readonly ToolchainRefusal[] }) {
    const copy = LANG_COPY[lang];
    const systemRow = Boolean(view.system) || lang !== 'php';
    // Genie's own copy for whoever wants it, and never one below the version in use (Tynn #1239).
    const addable = view.available.filter((a) => !a.installed && notBelow(lang, current ?? view.system?.version ?? null, a.version));
    const attr = (suffix: string, value: string | number) => ({ [`data-${lang}-${suffix}`]: String(value) });
    /** The version whose Remove asks first: Genie does not know all that uses it. */
    const [asking, setAsking] = useState<string | null>(null);
    const stands = listWords(view.list, Date.now());
    return (
        <section {...attr('versions', view.managed.length)} className="flex flex-col gap-1.5 px-5 py-3.5">
            <h4 className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--fg-3)]">
                <span>{`Which version ${copy.name} runs`}</span>
                {check ? <CheckStateMark tool={lang} check={check} /> : null}
            </h4>
            {refusals.map((r) => (
                <RefusalLine key={r.version} reason={r.reason} attrs={attr('refusal', r.version ?? '')} busy={busy} onAction={onAction} install={(version) => ({ kind: INSTALL_KIND[lang], version, consent: true, ...(r.replaces ? { replaces: r.replaces } : {}) }) as FeatureAction} {...(lang === 'php' && r.version ? { vcRuntime: { kind: 'toolchain.installVcRuntime', version: r.version, ...(r.replaces ? { replaces: r.replaces } : {}) } } : {})} />
            ))}
            <ul role="radiogroup" aria-label={`${copy.name}: the default`} className="flex flex-col gap-1.5">
                {view.managed.map((m) => {
                    const usedBy = (m as { usedBy?: readonly string[] }).usedBy;
                    const advisory = (m as { advisory?: string }).advisory;
                    const patch = patchFor(lang, m.version, view);
                    const isDefault = m.version === current;
                    const pinned = usedBy !== undefined && usedBy.length > 0;
                    const held = kept[`${lang}:${m.version}`], older = patches?.older.find((o) => o.version === m.version);
                    const stillHere = older?.uses ?? older?.note ?? held?.why;
                    return (
                        <li key={m.version} {...attr('version', m.version)} {...(usedBy !== undefined ? attr('used', usedBy.length) : {})} data-default={isDefault ? 'true' : 'false'} className="@container relative flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border-1)] bg-[var(--bg-2)] px-2.5 py-2 text-sm">
                            <DefaultMark lang={lang} version={m.version} current={current} busy={busy} onAction={onAction} />
                            <b className="font-semibold">{m.version}</b>
                            <RowEnd asks={[{ kind: REMOVE_KIND[lang], version: m.version }, { kind: 'toolchain.setDefault', lang, version: m.version }, ...(patch !== null ? [{ kind: INSTALL_KIND[lang], version: patch, consent: true, replaces: m.version }] : [])] as FeatureAction[]}>
                            {advisory ? <Badge variant="soft" size="sm" color="red">{(m as { noFixes?: true }).noFixes ? 'no fixes' : 'security fix'}</Badge> : null}
                            <span className="flex-1" />
                            {/* "Used by 2 sites" (Tynn #1062: "2 sites · Remove" read as one thing). */}
                            {pinned ? <span data-used-by={usedBy!.length} title={usedBy!.join(', ')} className="rounded bg-[var(--bg-3)] px-1.5 text-[11px] text-[var(--fg-2)]">{`Used by ${usedBy!.length === 1 ? usedBy![0] : `${usedBy!.length} sites`}`}</span> : null}
                            {patch !== null ? (
                                <ActButton size="xs" type="button" color={advisory ? 'red' : 'blue'} data-patch-update={`${lang}:${m.version}`} data-version={patch} disabled={busy} title={`${copy.name} ${patch} takes the place of ${m.version}`} ask={{ kind: INSTALL_KIND[lang], version: patch, consent: true, replaces: m.version } as FeatureAction} onAction={onAction}>
                                    {`Update to ${patch}`}
                                </ActButton>
                            ) : null}
                            <RemoveVersion name={copy.name} version={m.version} working={working} what={`${lang}:${m.version}`}
                                held={pinned ? { short: `Move ${usedBy!.length === 1 ? 'it' : 'them'} to another version first`, full: `Used by ${usedBy!.join(', ')}: move ${usedBy!.length === 1 ? 'it' : 'them'} to another version first` } : isDefault ? { short: 'Default', more: ': choose another first', full: `${copy.name} ${m.version} is the default: make another version the default first` } : older && older.uses !== null && !older.unsure ? { short: 'In use', full: older.uses } : null}
                                busy={busy} {...(older?.unsure ? { onAsk: () => { setAsking(m.version); } } : {})} onRemove={() => onAction({ kind: REMOVE_KIND[lang], version: m.version } as FeatureAction)} />
                            </RowEnd>
                            {advisory ? <span {...attr('advisory', m.version)} className="basis-full text-xs text-[var(--danger)]">{advisory}</span> : null}
                            {stillHere !== undefined ? <span data-patch-kept={`${lang}:${m.version}`} className="basis-full text-xs text-[var(--fg-3)] [overflow-wrap:anywhere]">{`Still here: ${stillHere}.`}</span> : null}
                            {asking === m.version && older?.unsure ? (
                                <span data-remove-anyway={`${lang}:${m.version}`} role="alertdialog" aria-label={`Remove ${copy.name} ${m.version} all the same?`} className="flex basis-full flex-wrap items-center gap-2 text-xs">
                                    <b className="font-medium">{`Remove ${copy.name} ${m.version} all the same?`}</b>
                                    <Button size="xs" type="button" color="red" data-action="remove-anyway-yes" disabled={busy} onClick={() => { setAsking(null); working.start(removalOf(`${lang}:${m.version}`), () => onAction({ kind: REMOVE_KIND[lang], version: m.version, anyway: true } as FeatureAction)); }}>Remove it</Button>
                                    <Button size="xs" type="button" variant="ghost" data-action="remove-anyway-no" onClick={() => { setAsking(null); }}>Keep it</Button>
                                </span>
                            ) : null}
                            {held?.use !== undefined && isDefault ? <ActButton size="xs" type="button" data-patch-use={`${lang}:${held.use}`} disabled={busy} title={`Make ${copy.name} ${held.use} the default; ${m.version} stays`} ask={{ kind: 'toolchain.setDefault', lang, version: held.use! }} onAction={onAction}>{`Use ${held.use}`}</ActButton> : null}
                        </li>
                    );
                })}
                {/* No system PHP, no row to choose (Tynn #1066: "System · none on this machine" looked selectable). PHP only: the other languages keep Use system's, which clears Genie's default. */}
                {systemRow ? (
                <li {...attr('system-row', '')} className="flex min-h-11 flex-wrap items-center gap-2 rounded-lg border border-[var(--border-1)] bg-[var(--bg-2)] px-2.5 py-2 text-sm">
                    {current === null ? (
                        <span role="radio" aria-checked="true" data-system-default={lang} title="The default" className="grid size-4 shrink-0 place-items-center rounded-full border-2 border-[var(--primary)]"><span className="size-1.5 rounded-full bg-[var(--primary)]" /></span>
                    ) : (
                        <ActButton size="xs" type="button" variant="ghost" role="radio" aria-checked="false" data-use-system={lang} disabled={busy} title="Use the system's copy instead" className="size-4 shrink-0 rounded-full border-2 border-[var(--border-1)] p-0" ask={{ kind: 'toolchain.setDefault', lang, version: null }} onAction={onAction}>
                            <span className="sr-only">Use the system's copy instead</span>
                        </ActButton>
                    )}
                    {view.system ? <b className="font-semibold">{view.system.version}</b> : null}
                    <Badge variant="soft" size="sm" color="zinc" className="inline-flex items-center gap-1"><Icon name="monitor" size="xs" />System</Badge>
                    <HeldLine className="min-w-0 flex-1 text-[11px] text-[var(--fg-3)]" asks={[askOf({ kind: 'toolchain.setDefault', lang, version: null })]}>{view.system ? null : 'none on this machine'}</HeldLine>
                </li>
                ) : null}
            </ul>
            {(patches?.failed ?? []).map((f) => <p key={f.version} data-patch-failed={`${lang}:${f.version}`} className="text-xs text-[var(--warning)] [overflow-wrap:anywhere]">{failedWords(copy.name, f)}</p>)}
            <OlderVersions key={lang} lang={lang} offered={(patches?.older ?? []).filter((o) => o.uses === null && view.managed.some((m) => m.version === o.version))} busy={busy} onAction={onAction} />
            {lang === 'php' ? (
                <p {...attr('system', '')} className="text-xs text-[var(--fg-3)]">
                    {unpinnedSitesLine(current, view.system?.version ?? null, view.managed.length > 0)}
                </p>
            ) : (
                <p {...attr('system', '')} className="text-xs text-[var(--fg-3)]">{view.system ? `The ${copy.binary} on your PATH is ${view.system.version}.` : `No ${copy.binary} on your PATH.`}</p>
            )}
            {/* THE FLOOR (PHP2Shell, core/php-advisories.ts): a version under it says so in red, beside the number — never a quiet "update available". */}
            {lang === 'php' && view.system?.advisory ? <p data-php-system-advisory="" className="text-xs text-[var(--danger)]">{view.system.advisory}</p> : null}
            {stands !== null ? (
                <div data-list-stands={lang} role="status" className="flex flex-wrap items-center gap-2 text-xs text-[var(--warning)]">
                    <span className="min-w-0 flex-1 basis-48">{stands}</span>
                    <ActButton type="button" size="sm" data-read-versions={lang} disabled={busy} ask={{ kind: 'toolchain.readVersions', lang: lang as FeedLang }} onAction={onAction}>Try again</ActButton>
                </div>
            ) : null}
            {view.installRefused ? (
                <p {...attr('install-refused', '')} className="text-xs text-[var(--fg-3)]">{view.installRefused}{copy.refusedDot ? '.' : ''}</p>
            ) : addable.length > 0 ? (
                <InstallAnother lang={lang} addable={addable} busy={busy} onAction={onAction} />
            ) : null}
        </section>
    );
}

/**
 * WHAT STANDS AFTER A VERSION'S NUMBER; and, while one of `asks` waits, what it waits for, with its Cancel, over all of that room (Tynn #1522).
 * What it covers stays in the row, unseen, so the row is as high as before in every window and at every width. Cancel comes first, away
 * from the buttons: the second press of a double click on one of them takes nothing back.
 */
function RowEnd({ asks, children }: { asks: readonly FeatureAction[]; children: ReactNode }) {
    const heldUp = useHeldUp(), waits = asks.map((ask) => heldUp(pressOfFeature(ask))).find((held) => held !== null) ?? null;
    // Its buttons, and "Make default" before it, then say nothing of it themselves.
    useCarried(asks.map(askOf));
    const line = useRef<HTMLSpanElement>(null), waiting = waits !== null;
    // From the number on, which is first in its row at any width: only its own length is asked for.
    useLayoutEffect(() => {
        const el = line.current, number = el?.previousElementSibling as HTMLElement | null | undefined;
        if (el && number) { el.style.left = `${number.offsetLeft + number.offsetWidth + 8}px`; el.style.top = `${number.offsetTop + number.offsetHeight / 2 - 13}px`; }
    }, [waiting]);
    return (
        <>
            {waits !== null ? (
                <span ref={line} data-remove-waits="" data-work-held={waits.waits !== undefined ? 'waits' : 'late'} role="status" title={waits.waits !== undefined ? waitsWords(waits.waits) : undefined}
                    className="absolute right-2.5 flex h-[26px] items-center gap-1.5 text-[11px] leading-3 [&>button]:order-first [&>span]:line-clamp-2"><Icon name="loader-circle" size="xs" className="shrink-0 animate-spin" /><HeldUp held={waits} /></span>
            ) : null}
            <div data-row-end="" className={waiting ? 'invisible contents' : 'contents'}>{children}</div>
        </>
    );
}

/** The key of a removal's work, by `node:22.1.0`. */
const removalOf = (what: string): string => `remove:${what}`;

/**
 * WHY A VERSION WAS NOT REMOVED, OR NOT MADE THE DEFAULT (Tynn #1285): it names the version, stays until it is put away, and pushes no
 * row down ({@link PageRefusals}).
 */
function VersionRefusals({ tc, working, busy, onAction, putAway, onPutAway }: { tc: ToolchainData; working: Working; busy: boolean; onAction: SurfaceProps['onAction']; putAway: readonly string[]; onPutAway: (key: string) => void }) {
    const told = (tc.refusals ?? []).filter((r) => liesOverPage(r, tc) && !putAway.includes(refusalKey(r))).map((r) => {
        const chosen = r.tool.endsWith('-default'), { name } = LANG_COPY[cardKeyOfTool(r.tool) as LangKey];
        const of = r.version === undefined ? `The system’s ${name}` : `${name} ${r.version}`;
        return { key: refusalKey(r), names: `${of} was not ${chosen ? 'made the default' : 'removed'}`, reason: r.reason, attrs: (chosen ? { 'data-default-refusal': r.version ?? 'system' } : { [`data-${r.tool}-refusal`]: r.version ?? '' }) as Record<string, string>, end: () => { onPutAway(refusalKey(r)); } };
    });
    // No answer came, or the call failed: only this window knows.
    const unheard = (Object.keys(REMOVE_KIND) as LangKey[]).flatMap((lang) => (langView(tc, lang)?.managed ?? []).flatMap(({ version }) => {
        const key = removalOf(`${lang}:${version}`), reason = working.on(key) ? null : working.failed(key);
        return reason === null ? [] : [{ key, names: `${LANG_COPY[lang].name} ${version} was not removed`, reason, attrs: { 'data-remove-failed': version } as Record<string, string>, end: () => { working.clear(key); } }];
    }));
    const all = [...told, ...unheard];
    if (all.length === 0) return null;
    return (
        <PageRefusals data-version-refusals="">
            {all.map(({ key, names, reason, attrs, end }) => (
                <PageRefusal key={key} action="version-refusal-dismiss" onPutAway={end}>
                    <p className="font-semibold">{names}</p>
                    <RefusalLine reason={reason} attrs={attrs} busy={busy} onAction={onAction} />
                </PageRefusal>
            ))}
        </PageRefusals>
    );
}

/**
 * REMOVE ONE VERSION (Tynn #1238; the owner: "I clicked remove but nothing happened visibly until it was done"). "Removing…" with
 * a spinner from the click until the host has answered, pressed once. Then the row is gone; or why it is not, or that no answer came at
 * all, is said over the page ({@link VersionRefusals}). One that cannot be removed (`held`) says why beside its button,
 * `more` only where the row has room for it: it becomes the default while it is looked at, and pushes no row down then. `onAsk`: it asks first.
 */
function RemoveVersion({ name, version, what, working, held, busy, onAsk, onRemove }: { name: string; version: string; what: string; working: Working; held: { readonly short: string; readonly more?: string; readonly full: string } | null; busy: boolean; onAsk?: () => void; onRemove: () => unknown }) {
    const key = removalOf(what);
    const on = working.on(key);
    return (
        <>
            {held !== null && !on ? <span data-remove-held="" title={held.full} className="ml-auto text-xs text-[var(--fg-3)]">{held.short}{held.more ? <span className="hidden @min-[500px]:inline">{held.more}</span> : null}</span> : null}
            <Button size="xs" type="button" variant="ghost" aria-label={`${on ? 'Removing' : 'Remove'} ${name} ${version}`} aria-busy={on} data-removing={on ? version : undefined} labelClassName="contents" className="gap-1" disabled={on || busy || held !== null} title={held?.full ?? `Remove ${name} ${version}`} onClick={() => { if (onAsk) onAsk(); else working.start(key, onRemove); }}>
                {on ? <><Icon name="loader-circle" size="xs" className="shrink-0 animate-spin" />Removing…</> : <><Icon name="trash-2" size="xs" />Remove</>}
            </Button>
        </>
    );
}

/**
 * THE OLDER PATCHES NOTHING USES, REMOVED TOGETHER (Tynn #1780): one button, one question that names each with its folder and size, and one
 * yes. One that something uses is not among them: its row says what does. What was asked for and could not go is said at the foot of the page.
 */
function OlderVersions({ lang, offered, busy, onAction }: { lang: LangKey; offered: readonly OlderVersion[]; busy: boolean; onAction: SurfaceProps['onAction'] }) {
    const [asking, setAsking] = useState(false);
    const none = offered.length === 0;
    // All went: the next ones there are ask anew.
    useEffect(() => { if (none) setAsking(false); }, [none]);
    if (none) return null;
    const { name } = LANG_COPY[lang], counted = offered.every((o) => o.bytes !== null), bytes = offered.reduce((n, o) => n + (o.bytes ?? 0), 0);
    if (!asking) return <div><Button size="sm" type="button" variant="ghost" icon="trash-2" data-remove-older={offered.length} disabled={busy} onClick={() => { setAsking(true); }}>{`Remove ${olderWords(offered.length)}`}</Button></div>;
    return (
        <div data-remove-older-question={lang} role="alertdialog" aria-label={`Remove ${olderWords(offered.length)} of ${name}`} className="flex flex-col gap-2 rounded-lg border border-[var(--border-1)] bg-[var(--bg-2)] p-3 text-sm">
            <p className="font-medium">{`Remove ${olderWords(offered.length)} of ${name}?${counted ? ` This frees ${formatBytes(bytes)}.` : ''}`}</p>
            <ul className="flex flex-col gap-1.5">
                {offered.map((o) => (
                    <li key={o.version} data-older-version={o.version} className="text-xs">
                        <span className="flex flex-wrap justify-between gap-x-3"><b className="font-semibold">{`${name} ${o.version}`}</b><span className="text-[var(--fg-2)]">{o.bytes === null ? 'size not known' : formatBytes(o.bytes)}</span></span>
                        <span className="block font-mono text-[11px] text-[var(--fg-2)] [overflow-wrap:anywhere]">{o.dir}</span>
                    </li>
                ))}
            </ul>
            {lang === 'python' ? <p className="text-xs text-[var(--fg-2)]">Genie found no environment made from {offered.length === 1 ? 'it' : 'them'} in your workspaces. It looks five folders deep and follows no links: one that lies deeper, behind a link or somewhere else would stop working.</p> : null}
            <div className="flex flex-wrap gap-2">
                <ActButton size="sm" type="button" color="red" data-action="remove-older-confirm" disabled={busy} ask={{ kind: 'toolchain.removeOlder', lang, versions: offered.map((o) => o.version) }} onAction={onAction}>{offered.length === 1 ? 'Remove it' : `Remove all ${offered.length}`}</ActButton>
                <Button size="sm" type="button" variant="ghost" data-action="remove-older-cancel" onClick={() => { setAsking(false); }}>Cancel</Button>
            </div>
        </div>
    );
}

/** INSTALL ANOTHER VERSION: the versions there are in a select, and one Install — the click is the consent. One whose line ended says so. */
function InstallAnother({ lang, addable, busy, onAction }: { lang: LangKey; addable: ReadonlyArray<{ readonly version: string; readonly line?: number; readonly note?: string }>; busy: boolean; onAction: SurfaceProps['onAction'] }) {
    const copy = LANG_COPY[lang];
    const newest = mainOffer(lang, addable)!.version;
    const [picked, setPicked] = useState(newest);
    const version = addable.some((a) => a.version === picked) ? picked : newest;
    const note = addable.find((a) => a.version === version)?.note;
    return (
        <div data-install-another={lang} className="mt-1 flex flex-wrap items-center gap-2">
            <Select
                list={addable.map((a) => ({ value: a.version, label: lang === 'java' && a.line !== undefined ? `${a.line} LTS · ${a.version}` : a.version }))}
                value={version}
                onValueChange={setPicked}
                aria-label={`${copy.name} version to install`}
                className="w-40"
            />
            <ActButton size="sm" type="button" color="blue" {...{ [`data-${lang}-install`]: version }} disabled={busy} title={`From ${copy.source}`} ask={{ kind: INSTALL_KIND[lang], version, consent: true } as FeatureAction} onAction={onAction}>Install</ActButton>
            {note !== undefined ? <p data-version-note={version} className="basis-full text-xs text-[var(--fg-3)]">{note}</p> : null}
        </div>
    );
}

/** THE ACTIVITY FEED: what runs now, what finished, the last outcome, and what Check and repair found. */
function ActivityFeed({ tc }: { tc: ToolchainData }) {
    const items = toolchainActivity(tc);
    const findings = tc.findings ?? [];
    return (
        <section data-toolchain-activity={items.length} className="flex-1 px-5 py-3.5">
            <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--fg-3)]">Activity</h4>
            {items.length === 0 ? <p className="text-xs text-[var(--fg-3)]">Nothing has run yet.</p> : null}
            <ul className="flex flex-col">
                {items.filter((a) => a.kind !== 'finding').map((a, i) => (
                    <li key={i} data-activity={a.kind} {...(a.kind === 'running' && a.source === 'busy' ? { 'data-toolchain-busy': '' } : {})} {...(a.kind === 'note' ? { 'data-toolchain-result': '' } : {})} className="flex gap-2.5 py-1.5 text-xs text-[var(--fg-2)]">
                        {a.kind === 'running' ? <Icon name="loader-circle" size="xs" className="mt-0.5 shrink-0 animate-spin" /> : a.kind === 'done' ? <Icon name="check" size="xs" className="mt-0.5 shrink-0 text-[var(--success)]" /> : <Icon name="info" size="xs" className="mt-0.5 shrink-0" />}
                        <span>{a.text}</span>
                    </li>
                ))}
            </ul>
            {findings.length > 0 ? (
                <ol data-toolchain-findings={findings.length} className="flex flex-col">
                    {findings.map((f, i) => (
                        <li key={`${f.kind}-${i}`} data-finding={f.kind} data-result={f.result.kind} className="flex gap-2.5 py-1.5 text-xs text-[var(--fg-2)]">
                            {f.result.kind === 'repaired' ? <Icon name="check" size="xs" className="mt-0.5 shrink-0 text-[var(--success)]" /> : <Icon name="x" size="xs" className="mt-0.5 shrink-0 text-[var(--danger)]" />}
                            <span>
                                {f.kind === 'path-shadow' ? `${f.tool} ${f.first.version} at ${f.first.path} was running instead of ${f.newer.version} at ${f.newer.path}. ` : f.kind === 'php-ca' || f.kind === 'genie-node' ? `${f.problem}. ` : `Missing: ${f.missing.join(', ')}. `}
                                {f.result.kind === 'repaired' ? f.result.detail : f.result.reason}
                            </span>
                        </li>
                    ))}
                </ol>
            ) : null}
        </section>
    );
}

function formatBytes(bytes: number): string {
    if (bytes < 1024 * 1024) return `${Math.max(0, Math.round(bytes / 1024))} KB`;
    return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
}

/** Genie's one Playwright browser install: version, size, Update (Tynn #604). Every workspace and worktree uses it. */
/** A version typed into the Playwright section, as the install it asks for (Tynn #846): x.y.z's Chromium, or `null`. */
export function playwrightInstallChosen(text: string): FeatureAction | null {
    const version = text.trim();
    return /^\d+\.\d+\.\d+$/.test(version) ? { kind: 'toolchain.installPlaywright', version, browsers: ['chromium'], consent: true } : null;
}

function PlaywrightBrowsers({ playwright, busy, onAction, refusals = [] }: { playwright: NonNullable<NonNullable<FeatureData['toolchain']>['playwright']>; busy: boolean; onAction: SurfaceProps['onAction']; refusals?: readonly ToolchainRefusal[] }) {
    const newest = playwright.sets[0]?.version ?? null;
    const outdated = playwright.latest !== null && newest !== playwright.latest;
    // Any version, typed (Tynn #846): a project pinned to an older Playwright gets its own set beside the others.
    const [chosen, setChosen] = useState('');
    const chosenAction = playwrightInstallChosen(chosen);
    /** What the buttons below the list install: the line above says what one of them waits for. */
    const installs = [{ version: null, browsers: ['chromium'] }, ...(newest !== null ? playwright.optional.map((b) => ({ version: newest, browsers: [b] })) : [])].map((what) => askOf({ kind: 'toolchain.installPlaywright', ...what, consent: true } as FeatureAction)).concat(chosenAction !== null ? [askOf(chosenAction)] : []);
    return (
        <section data-playwright-browsers={playwright.sets.length} className="border-b border-[var(--border-1)]">
            <div className="flex items-center gap-3 px-5 pt-3">
                <h3 className="text-sm font-medium">Playwright browsers</h3>
                <span data-playwright-size="" className="text-xs text-[var(--fg-3)]">{formatBytes(playwright.totalBytes)}</span>
                <span data-playwright-stable={playwright.stable} className="text-xs text-[var(--fg-3)]">Stable: {playwright.stable}</span>
            </div>
            <p className="px-5 py-1 text-xs text-[var(--fg-3)]"><HeldLine className="block" asks={installs}>One install for every workspace and worktree, kept by Genie: it installs the stable version, and each version a project pins, by itself. <span className="font-mono">{playwright.browsersPath}</span></HeldLine></p>
            {refusals.map((r) => (
                <p key={r.version ?? 'latest'} data-playwright-refusal={r.version ?? 'latest'} className="px-5 py-1 text-xs text-[var(--danger)]">{r.reason}</p>
            ))}
            <ul className="divide-y divide-[var(--border-1)]">
                {playwright.sets.map((s) => (
                    <li key={s.version} data-playwright-version={s.version} className="flex flex-wrap items-center gap-3 px-5 py-2 text-sm">
                        <span className="font-medium">Playwright {s.version}</span>
                        {s.version === playwright.stable ? <span data-playwright-stable-set={s.version} className="rounded bg-[var(--bg-3)] px-1.5 text-[11px] text-[var(--fg-2)]">stable</span> : null}
                        <HeldLine className="min-w-0 flex-1 text-xs text-[var(--fg-3)]" asks={(!s.ready ? [s.version] : s.version === newest && outdated && playwright.latest !== null ? [playwright.latest] : []).map((version) => askOf({ kind: 'toolchain.installPlaywright', version, browsers: s.browsers, consent: true }))}>{s.browsers.join(', ')}</HeldLine>
                        {!s.ready ? (
                            <ActButton size="xs" type="button" data-playwright-reinstall={s.version} disabled={busy} className="ml-auto shrink-0 text-[13px]" ask={{ kind: 'toolchain.installPlaywright', version: s.version, browsers: s.browsers, consent: true }} onAction={onAction}>Its browsers are gone: install again</ActButton>
                        ) : s.version === newest && outdated && playwright.latest !== null ? (
                            <ActButton size="xs" type="button" data-playwright-update={playwright.latest} disabled={busy} className="ml-auto shrink-0 text-[13px]" ask={{ kind: 'toolchain.installPlaywright', version: playwright.latest, browsers: s.browsers, consent: true }} onAction={onAction}>Add {playwright.latest}</ActButton>
                        ) : null}
                    </li>
                ))}
            </ul>
            <div className="flex flex-wrap items-center gap-2 px-5 py-2 text-sm">
                {playwright.sets.length === 0 ? (
                    <ActButton size="xs" type="button" data-playwright-install="stable" disabled={busy} className="rounded-lg border border-[var(--border-1)] px-2 py-0.5 text-[13px]" ask={{ kind: 'toolchain.installPlaywright', version: null, browsers: ['chromium'], consent: true }} onAction={onAction}>Install Chromium (Playwright {playwright.stable})</ActButton>
                ) : null}
                <input data-playwright-version-input="" value={chosen} onChange={(e) => setChosen(e.target.value)} placeholder="1.62.1" aria-label="Playwright version to install" className="w-24 rounded-lg border border-[var(--border-1)] bg-transparent px-2 py-0.5 font-mono text-[13px]" />
                <ActButton size="xs" type="button" data-playwright-install-chosen="" disabled={busy || chosenAction === null} className="rounded-lg border border-[var(--border-1)] px-2 py-0.5 text-[13px]" ask={chosenAction ?? { kind: 'toolchain.installPlaywright', version: null, consent: true }} onAction={async (a) => { const answer = await onAction(a); if (!isNo(answer)) setChosen(''); return answer ?? { ok: true }; }}>Install this version</ActButton>
                {newest !== null ? playwright.optional.filter((b) => !(playwright.sets[0]?.browsers ?? []).includes(b)).map((b) => (
                    <ActButton size="xs" key={b} type="button" data-playwright-add={b} disabled={busy} className="rounded-lg border border-[var(--border-1)] px-2 py-0.5 text-[13px]" ask={{ kind: 'toolchain.installPlaywright', version: newest, browsers: [b], consent: true }} onAction={onAction}>Add {b}</ActButton>
                )) : null}
            </div>
        </section>
    );
}

/** Composer (Tynn #1396): Genie's own, the other copies by their folder, and the old aliases that go past it, each taken out on its own yes. */
function ComposerPanel({ composer, busy, onAction }: { composer: NonNullable<ToolchainData['composer']>; busy: boolean; onAction: SurfaceProps['onAction'] }) {
    const heading = 'mb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--fg-3)]';
    const path = 'break-all font-mono text-xs text-[var(--fg-2)]';
    return (
        <div data-tool-panel="composer" className="flex flex-col divide-y divide-[var(--border-1)] text-sm">
            <section className="flex flex-col items-start gap-1 px-5 py-3.5">
                <h4 className={heading}>On this machine</h4>
                {composer.version !== null ? (
                    <p className="text-[var(--fg-2)]">Installed by Genie, which keeps it new by itself.</p>
                ) : (
                    <>
                        <p className="text-[var(--fg-2)]">{composer.others.length > 0 ? 'This one is not Genie’s. Genie’s own comes beside it and is kept new.' : 'There is no Composer here yet.'}</p>
                        {composer.refused ? <p data-composer-refused="" className="text-xs text-[var(--warning)]">{`Genie could not install its own: ${composer.refused}.`}</p> : null}
                        <ActButton type="button" size="sm" color="blue" className="mt-1" data-composer-install="" disabled={busy} ask={{ kind: 'toolchain.install', tool: 'composer', consent: true }} onAction={onAction}>
                            {composer.others.length > 0 ? 'Use Genie’s instead' : 'Install'}
                        </ActButton>
                    </>
                )}
            </section>
            {composer.others.length > 0 ? (
                <section className="flex flex-col gap-1 px-5 py-3.5">
                    <h4 className={heading}>{composer.others.length === 1 ? 'Another copy' : 'Other copies'}</h4>
                    {composer.others.map((other) => <p key={other} data-composer-other={other} className={path}>{other}</p>)}
                    <p className="text-xs text-[var(--fg-3)]">{composer.version !== null ? 'Genie runs its own first; ' : ''}{composer.others.length === 1 ? `${composer.version !== null ? 'this' : 'This'} one is left as it is.` : `${composer.version !== null ? 'these' : 'These'} are left as they are.`}</p>
                </section>
            ) : null}
            {composer.aliases.length > 0 ? (
                <section data-composer-aliases={composer.aliases.length} className="flex flex-col gap-3 px-5 py-3.5">
                    <h4 className={heading}>{composer.aliases.length === 1 ? 'An old alias goes past it' : 'Old aliases go past it'}</h4>
                    {composer.aliases.map((a) => (
                        <div key={`${a.file}:${a.line}`} data-composer-alias={`${a.file}:${a.line}`} className="flex flex-col items-start gap-1">
                            <p className={path}>{a.file}, line {a.line}</p>
                            <code className="max-w-full break-all rounded bg-[var(--bg-2)] px-1.5 py-0.5 font-mono text-xs">{a.text}</code>
                            {a.removable ? (
                                <>
                                    <p className="text-xs text-[var(--fg-3)]">The file as it is now is kept as <span className="break-all font-mono">{a.copy}</span></p>
                                    <ActButton type="button" size="sm" data-composer-alias-remove={`${a.file}:${a.line}`} disabled={busy} ask={{ kind: 'toolchain.composerAlias', file: a.file, text: a.text, consent: true }} onAction={onAction}>Remove this line</ActButton>
                                </>
                            ) : <p className="text-xs text-[var(--fg-3)]">This line does more than that, so it is yours to change.</p>}
                        </div>
                    ))}
                </section>
            ) : null}
        </div>
    );
}

/**
 * YOUR TERMINALS (plan TC3b; the owner's decision 3): Genie's defaults on the machine's own PATH, once, with consent.
 * Before anything changes it says EXACTLY what would — the entries, and where — and after, where it is, with Undo.
 */
function MachinePathCard({ mp, busy, onAction, refusal }: { mp: NonNullable<NonNullable<FeatureData['toolchain']>['machinePath']>; busy: boolean; onAction: SurfaceProps['onAction']; refusal: string | null }) {
    return (
        // IN PLAIN WORDS (Tynn #1062: "set in the user PATH (HKCU\Environment)" and a bare "Undo"): what is true, and one
        // button that names what it does. Where it is set, and what it adds, are the button's tooltip, never text.
        <section data-machine-path={mp.applied ? 'on' : 'off'} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3.5 py-2.5 text-sm">
            <Icon name="square-terminal" size="sm" className="shrink-0 text-[var(--fg-3)]" />
            <HeldLine className="min-w-0 flex-1 basis-48" asks={[true, false].map((apply) => askOf({ kind: 'toolchain.machinePath', apply, ...(apply ? { consent: true } : {}) } as FeatureAction))}>
                {mp.applied ? 'Terminals outside Genie use these versions too.' : "Only Genie's own terminals and agents use these versions."}
                {mp.applied && mp.missing ? ' Not Composer yet.' : null}
            </HeldLine>
            {/* Tynn #1396: turned on before Genie had a Composer of its own. Never added without this press. */}
            {mp.applied && mp.missing ? (
                <ActButton size="sm" type="button" color="blue" data-machine-path-add="" disabled={busy} title={`Adds ${mp.missing.join(', ')} to the front of ${mp.where.join(', ')}; nothing else changes`} ask={{ kind: 'toolchain.machinePath', apply: true, consent: true }} onAction={onAction}>
                    Add Composer
                </ActButton>
            ) : null}
            {mp.applied ? (
                <ActButton size="sm" type="button" data-machine-path-undo="" disabled={busy} title={`Takes Genie's versions back out of ${mp.where.join(', ')}; nothing else changes`} ask={{ kind: 'toolchain.machinePath', apply: false }} onAction={onAction}>
                    Stop using them outside Genie
                </ActButton>
            ) : (
                <ActButton size="sm" type="button" color="blue" data-machine-path-apply="" disabled={busy} title={`Adds ${mp.entries.join(', ')} to the front of ${mp.targets.join(', ')}; nothing else changes, and you can turn it off again`} ask={{ kind: 'toolchain.machinePath', apply: true, consent: true }} onAction={onAction}>
                    Use them outside Genie too
                </ActButton>
            )}
            {refusal ? <p className="basis-full text-xs text-[var(--danger)]">{refusal}</p> : null}
        </section>
    );
}

/** A managed version's default state: the Default mark on the chosen one, "Make default" on the others (plan TC3a). */
function DefaultMark({ lang, version, current, busy, onAction }: { lang: 'node' | 'go' | 'php' | 'python' | 'dotnet' | 'rust' | 'ruby' | 'java'; version: string; current: string | null; busy: boolean; onAction: SurfaceProps['onAction'] }) {
    // The default as a RADIO (Tynn #962): what the command means everywhere is one choice among the versions and the system's.
    if (version === current) {
        return (
            <span role="radio" aria-checked="true" data-is-default={`${lang}:${version}`} title="The default" className="grid size-4 shrink-0 place-items-center rounded-full border-2 border-[var(--primary)]">
                <span className="size-1.5 rounded-full bg-[var(--primary)]" />
            </span>
        );
    }
    return (
        <ActButton size="xs" type="button" variant="ghost" role="radio" aria-checked="false" data-make-default={`${lang}:${version}`} disabled={busy} title={`Make ${version} the default`} className="size-4 shrink-0 rounded-full border-2 border-[var(--border-1)] p-0" ask={{ kind: 'toolchain.setDefault', lang, version }} onAction={onAction}>
            <span className="sr-only">Make default</span>
        </ActButton>
    );
}

/** 2048 → "2.0 kB"; 14 → "14 B"; honest units, one decimal above bytes. */
export function formatSize(bytes: number): string {
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} kB`;
    return `${bytes} B`;
}



/**
 * PRIMARY WORKSPACE (Genie 1's Settings → General first row; the owner, 2026-10-21): where a new workspace lands, and
 * where a folder picker opened from the workstation starts. A folder, chosen with Browse over the HOST's disk — never typed.
 */
function PrimaryWorkspaceRow({ value, onAction }: { value: string | null; onAction: SurfaceProps['onAction'] }) {
    const pickHostPath = useHostPathPicker();
    // The person's own time in the picker is no wait for the host.
    const browse = async (theirs: Theirs) => {
        const p = pickHostPath ? await theirs(pickHostPath({ mode: 'directory', title: 'Choose primary workspace folder', ...(value ? { initialPath: value } : {}) })) : null;
        return typeof p === 'string' ? onAction({ kind: 'settings.set', key: 'primary_workspace', value: p }) : undefined;
    };
    return (
        <div data-primary-workspace="" className={`${SETTING_ROW} gap-x-4 py-2.5`}>
            <div className={SETTING_WORDS}>
                <div className="text-sm font-medium">Primary workspace</div>
                <div className="text-xs text-[var(--fg-3)]">Default destination for NEW projects created from Genie. Existing projects can live anywhere — this is a default, not a constraint.</div>
            </div>
            <div className="ml-auto flex max-w-full items-center gap-4">
            <input readOnly value={value ?? ''} placeholder="No primary workspace chosen" className="w-64 min-w-0 rounded-md border border-[var(--border-1)] bg-[var(--bg-1)] px-2.5 py-1 font-mono text-xs" />
            {pickHostPath ? <HostButton {...pressOfSetting('primary_workspace')} size="xs" type="button" data-action="browse-primary-workspace" run={browse} className="rounded-md border border-[var(--border-1)] px-2.5 py-1 text-xs hover:bg-[var(--bg-2)]">Browse</HostButton> : null}
            </div>
        </div>
    );
}
function SettingControl({ def, value, onAction, customPath }: { def: SettingDef; value: boolean | string | null; onAction: SurfaceProps['onAction']; customPath?: boolean | string | undefined }) {
    // Your own sound file (Tynn #766 B2), picked over the HOST's disk in the window (Tynn #835): sound files only.
    const pickHostPath = useHostPathPicker();
    const pickSound = async (theirs: Theirs) => {
        const p = pickHostPath ? await theirs(pickHostPath({ mode: 'file', title: 'Choose a sound', extensions: SOUND_FILE_EXTENSIONS })) : null;
        // None chosen: the row stays as it is.
        return typeof p === 'string' ? onAction({ kind: 'settings.setSoundFile', key: def.key, path: p }) : SAID;
    };
    const save = (to: boolean | string) => onAction({ kind: 'settings.set', key: def.key, value: to });
    if (value === null) return <Skeleton shape="text" width={80} />;
    if (def.type === 'boolean') {
        return <HostChoice {...pressOfSetting(def.key)} value={value === true} run={(to) => save(to)}>{(at) => <Switch checked={value === true} disabled={at.busy} onCheckedChange={at.change} aria-label={def.label} />}</HostChoice>;
    }
    if (def.type === 'enum') {
        if (!isAlertSoundKey(def.key)) {
            return <HostChoice {...pressOfSetting(def.key)} value={String(value)} run={(to) => save(to)}>{(at) => <Select list={def.options.map((o) => ({ value: o, label: def.optionLabels?.[o] ?? o }))} value={String(value)} disabled={at.busy} onValueChange={at.change} aria-label={def.label} />}</HostChoice>;
        }
        // An alert's sound (Tynn #711): a Button naming it opens a popover of the sounds in their groups, each with its own
        // play button that previews it WITHOUT choosing it. Custom file… opens the host's picker (Tynn #766 B2); the row
        // becomes Custom file only once a file is chosen. A preview plays through the alert's own player, one at a time.
        const kind = def.key.slice('sound_'.length) as AlertKind;
        const hasCustom = typeof customPath === 'string' && customPath.trim() !== '';
        const file = value === 'custom' && hasCustom ? customPath.split(/[\\/]/).pop() : null;
        return (
            <span className="flex items-center gap-2">
                <HostChoice {...pressOfSetting(def.key)} value={String(value)} run={(v, theirs) => (v === 'custom' ? pickSound(theirs) : save(v))}>{(at) => <SoundPicker
                    value={String(value)}
                    label={def.label}
                    disabled={at.busy}
                    onSelect={at.change}
                    onPreview={(v) => playPreviewSound(previewSound(kind, v, customPath), previewVolume(kind, clientSoundValues()))}
                    canPreview={(v) => v !== 'off' && (v !== 'custom' || hasCustom)}
                />}</HostChoice>
                {file ? (
                    <span data-sound-custom={def.key} title={String(customPath)} className="max-w-[160px] truncate text-xs text-[var(--fg-3)]">{file}</span>
                ) : null}
                {value === 'custom' ? (
                    <HostButton {...pressOfSetting(def.key)} type="button" size="sm" variant="ghost" data-action="sound-pick" run={pickSound}>Change…</HostButton>
                ) : null}
            </span>
        );
    }
    return <Input defaultValue={String(value)} onBlur={(e) => onAction({ kind: 'settings.set', key: def.key, value: e.target.value })} aria-label={def.label} />;
}

export function SettingsSurface({ data, onAction, onNavigate, section, workspaces = [], remoteConnect, query, update, providers, marketplace, accountsSettings, access }: SurfaceProps & { section: SectionId | null; access?: WhoHasAccessApi | undefined; remoteConnect?: RemoteConnectProps | undefined; query?: string | undefined; update?: UpdateCheckProps | undefined; providers?: readonly ProviderStatus[] | undefined; marketplace?: MarketplaceApi | undefined; accountsSettings?: Pick<AccountsSettingsProps, 'snapshot' | 'onSwitch' | 'onAct' | 'onKeepKey' | 'replaceKeyOf' | 'onReplaceShown' | 'showFailureOf' | 'onFailureShown'> | undefined }) {
    const values = data.settings.values;
    // A cloud workstation (Tynn #1635): what has no effect there is not shown.
    const cloud = data.remote?.alwaysOn === true;
    // People on its list who are not let in yet (Tynn #1117): said at the page that lists them.
    const ownWorkstation = data.remote?.tynnWorkstation, waiting = access && ownWorkstation?.registered ? ownWorkstation.notLetIn ?? 0 : 0;
    // Who has access is this machine's own (Tynn #1292): a window that shows another machine has no such page.
    const active: SectionId = section === 'access' && !access ? 'remote' : section ?? 'general';
    // How many wait is asked for again when Settings is opened (Tynn #1117), the page that lists them asks by itself.
    const askAccess = useRef(access);
    askAccess.current = access;
    const asksHere = access !== undefined && active !== 'access';
    useEffect(() => { if (asksHere) void askAccess.current?.read().catch(() => {}); }, [asksHere]);
    // SEARCH across every page (§6.9). Transient view state: a query is not a place, so it is not in the route.
    const [q, setQ] = useState(query ?? '');
    const results = q.trim() ? searchSettings(q.trim()).filter((def) => sectionOf(def.key) !== null && hasEffect(def.key, cloud)) : null;
    const toolsLine = <ToolsSettingLine />;
    // Looked for by the word a person has for it, though no setting here has that name.
    const asksForTools = q.trim().length > 3 && 'approval gates approvals permissions'.includes(q.trim().toLowerCase());
    const row = (def: SettingDef) => (
        <li key={def.key} data-setting={def.key} className={`${SETTING_ROW} gap-x-4 py-2.5`}>
            <div className={SETTING_WORDS}>
                <div className="text-sm font-medium">{def.label}</div>
                <div className="text-xs text-[var(--fg-3)]">{def.description}</div>
            </div>
            <div data-setting-control="" className={SETTING_CONTROL}>
                <SettingControl def={def} value={values === null ? null : values[def.key] ?? def.default} onAction={onAction} customPath={values?.[`${def.key}_custom`]} />
            </div>
        </li>
    );
    // The settings a page draws as rows: its keys, in the registry's order. Internal (`hidden`) keys and the alert sounds
    // have their own blocks.
    const rows = (s: SectionId) => {
        const defs = SETTINGS.filter((def) => sectionOf(def.key) === s && hasEffect(def.key, cloud) && !def.hidden && !isAlertSoundKey(def.key) && !NEW_PROJECT_DEFAULTS.includes(def.key));
        return defs.length === 0 ? null : <ul className="divide-y divide-[var(--border-1)]" data-skeleton={values === null ? '' : undefined}>{defs.map(row)}</ul>;
    };
    // General's "Defaults for new projects": Primary workspace's own row, then the env file name (Genie 1's pair).
    const newProjectRows = SETTINGS.filter((def) => NEW_PROJECT_DEFAULTS.includes(def.key));
    const label = NAV_GROUPS.flatMap((g) => g.items).find((i) => i.id === active)?.label ?? 'General';
    // THE MENU FOLDS TO ITS ICONS WHEN SETTINGS IS NARROW (Tynn #1062): at the owner's 1050 px window, with the chat and the
    // app's sidebar open, the full menu (224 px) left the Toolchain about 90 px. Measured on Settings' own width.
    const [settingsRef, narrow] = useWidthBelow<HTMLDivElement>(SETTINGS_MENU_FOLDS_BELOW);
    return (
        <div ref={settingsRef} data-surface="settings" data-settings-menu={narrow ? 'icons' : 'full'} className="flex h-full min-h-0 flex-col">
            <Header title="Settings" />
            <div className="flex min-h-0 flex-1">
                {/* GENIE 1'S SIDEBAR: grouped sections, one page each (core/settings-nav.ts). */}
                {/* A MENU, NOT BUTTONS (the owner, 2026-11-01: "those should not be buttons, it's a menu"): react-fancy's
                    Sidebar, embedded in the page; its items sit left, the page on screen is aria-current="page", and they ring on
                    keyboard focus only. The Sidebar draws the <nav aria-label="Settings"> itself (`navLabel`), and `keyboardNav` makes
                    the items one tab stop that Up / Down / Home / End move through. The search box sits above it, outside the nav. */}
                <div data-settings-sidebar="" className={`flex shrink-0 flex-col gap-3 overflow-auto border-r border-[var(--border-1)] py-3 ${narrow ? 'w-16 [scrollbar-gutter:stable_both-edges]' : 'w-64 px-2'}`}>
                    {narrow ? null : <Input data-settings-search type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search settings" leading={<Icon name="search" size="xs" />} />}
                    {/* Folded, Fancy's sidebar is 64 px wide unless it is told to take its column's width (Tynn #1317). */}
                    <Sidebar embedded navLabel="Settings" keyboardNav collapsed={narrow} className="w-full">
                        {navGroupsFor(access !== undefined).map((g) => (
                            <div key={g.label} data-settings-nav-group={g.label} className={narrow ? 'mb-2 border-b border-[var(--border-1)] pb-2 last:mb-0 last:border-b-0' : 'mb-3 last:mb-0'}>
                                <Sidebar.Group label={g.label} className="flex flex-col gap-0.5 py-0">
                                    {g.items.map((i) => (
                                        <Sidebar.Item key={i.id} data-settings-nav={i.id} data-nav-target={`genie://settings/${i.id}`} active={i.id === active && results === null}
                                            icon={narrow && i.id === 'access' && waiting > 0 ? <NotLetInCorner count={waiting}><Icon name={i.icon} size="sm" className="text-[var(--fg-4)]" /></NotLetInCorner> : <Icon name={i.icon} size="sm" className="text-[var(--fg-4)]" />}
                                            {...(i.id === 'access' && waiting > 0 ? (narrow ? { 'aria-label': `${i.label}, ${notLetInWords(waiting)}` } : { badge: <NotLetInBadge count={waiting} /> }) : {})}
                                            onClick={() => { setQ(''); onNavigate(`genie://settings/${i.id}`); }}
                                            className={narrow ? 'h-[30px] justify-center px-0' : 'h-[30px] px-2 text-[13px]'}>
                                            {i.label}
                                        </Sidebar.Item>
                                    ))}
                                </Sidebar.Group>
                            </div>
                        ))}
                    </Sidebar>
                </div>
                {/* The menu and the page each scroll by themselves, so each ends above the cards at the page's foot (toast-scrollers.ts; Tynn #1435). */}
                <div className="min-w-0 flex-1 overflow-auto">
                    {/* One that may only look reads every value, and changes none (Tynn #1265); the menu and the search stay. */}
                    <OnlyLookLine className="px-6 pt-4" />
                    <LookOff>
                    {results !== null && asksForTools ? <div className="px-6">{toolsLine}</div> : null}
                    {results !== null ? (
                        results.length === 0 ? asksForTools ? null : (
                            <p className="px-6 py-4 text-sm text-[var(--fg-3)]">No setting matches “{q.trim()}”.</p>
                        ) : (
                            <ul data-settings-results className="divide-y divide-[var(--border-1)] px-6" data-skeleton={values === null ? '' : undefined}>
                                {results.map((def) => {
                                    const at = NAV_GROUPS.flatMap((g) => g.items).find((i) => i.id === sectionOf(def.key));
                                    return (
                                        <li key={def.key} data-setting={def.key} data-setting-section={at?.id} className={`${SETTING_ROW} gap-x-4 py-2.5`}>
                                            <div className={SETTING_WORDS}>
                                                <div className="flex items-center gap-2 text-sm font-medium">{def.label}{at ? <Badge variant="soft" size="sm">{at.label}</Badge> : null}</div>
                                                <div className="text-xs text-[var(--fg-3)]">{def.description}</div>
                                            </div>
                                            <div data-setting-control="" className={SETTING_CONTROL}>
                                                <SettingControl def={def} value={values === null ? null : values[def.key] ?? def.default} onAction={onAction} customPath={values?.[`${def.key}_custom`]} />
                                            </div>
                                        </li>
                                    );
                                })}
                            </ul>
                        )
                    ) : (
                        // The Toolchain fills the page's height, so its cards and its panel each scroll on their own.
                        <div data-settings-page={active} {...(active === 'toolchain' ? { className: 'flex h-full min-h-0 flex-col' } : {})}>
                            <h1 className="px-6 pt-4 text-base font-semibold">{label}</h1>
                            {active === 'general' ? (
                                <>
                                    {update ? <UpdatesBlock {...update} /> : null}
                                    <SetSection title="Defaults for new projects" desc="Where Genie puts what it makes.">
                                        <PrimaryWorkspaceRow value={values === null ? null : typeof values['primary_workspace'] === 'string' ? (values['primary_workspace'] as string) : ''} onAction={onAction} />
                                        <ul className="divide-y divide-[var(--border-1)] border-t border-[var(--border-1)]" data-skeleton={values === null ? '' : undefined}>{newProjectRows.map(row)}</ul>
                                    </SetSection>
                                    <SetSection {...(cloud ? { title: 'Focus and history', desc: 'Do not disturb, and what Genie keeps and watches.' } : { title: 'Startup and focus', desc: 'What Genie does when it starts, and Do not disturb.' })}>{rows('general')}</SetSection>
                                    <LicenceRow />
                                </>
                            ) : null}
                            {active === 'notifications' ? (
                                <>
                                    <SetSection title="Notifications" desc="The master switch for every sound.">{rows('notifications')}</SetSection>
                                    <SoundVolume values={values} />
                                    <AlertSounds values={values} onAction={onAction} />
                                    <RateLimitAlerts raw={values === null ? undefined : values[LIMIT_ALERTS_SETTING]} onAction={onAction} />
                                </>
                            ) : null}
                            {active === 'keyboard' ? <GenieHotkeys values={values} onAction={onAction} /> : null}
                            {active === 'appearance' ? <SetSection title="Appearance" desc="How Genie looks on this device.">{rows('appearance')}</SetSection> : null}
                            {active === 'tynn' ? <SetSection title="Tynn" desc={cloud ? 'The Tynn account this workstation works for, with its projects and IssueWatch.' : 'Optional: identity, your projects, and IssueWatch. Genie is fully usable signed out.'} data-settings-tynn=""><TynnBlock integrations={data.integrations} onAction={onAction} bySelf={cloud} /></SetSection> : null}
                            {active === 'github' ? <SetSection title="GitHub" desc="Sign in to the Genie AOS app: who you are on GitHub, where the app is installed, and what it may do there." data-settings-github=""><GithubBlock integrations={data.integrations} onAction={onAction} /></SetSection> : null}
                            {active === 'providers' ? <SetSection title="Providers" desc="The agent CLIs Genie runs, and whether each is signed in." data-settings-providers=""><Providers toolchain={data.toolchain} providers={providers} onAction={onAction} onNavigate={onNavigate} />{accountsSettings ? <AccountsSettings {...accountsSettings} offerWindows={values === null ? undefined : values[SWITCH_OFFER_WINDOWS_SETTING]} onSetOfferWindows={(value) => onAction({ kind: 'settings.set', key: SWITCH_OFFER_WINDOWS_SETTING, value })} whenOut={values === null ? undefined : values[ACTIVE_OUT_SETTING]} onSetWhenOut={(value) => onAction({ kind: 'settings.set', key: ACTIVE_OUT_SETTING, value })} saveNote={values === null ? undefined : values[SAVE_NOTE_SETTING]} onSetSaveNote={(value) => onAction({ kind: 'settings.set', key: SAVE_NOTE_SETTING, value })} /> : null}</SetSection> : null}
                            {active === 'workspace-defaults' ? <SetSection title="Defaults for workspaces" desc="What every workspace uses unless its own Settings override it.">{rows('workspace-defaults')}{toolsLine}</SetSection> : null}
                            {active === 'prompts' ? <SavedPrompts raw={values === null ? undefined : values['saved_prompts']} bindings={bindingsFrom(values)} onAction={onAction} /> : null}
                            {active === 'agent-mcp' ? (
                                <>
                                    <SetSection title="Genie’s MCP server" desc="What every agent session is given." data-settings-mcp=""><McpServerBlock integrations={data.integrations} onAction={onAction} /></SetSection>
                                    <SetSection title="Agent files in workspaces" desc="Which harness configs Genie writes into every workspace when it starts and when one is added. Each workspace’s status, and a Sync now for it, are in each workspace’s own Settings." data-workspace-files-note="">{rows('agent-mcp')}</SetSection>
                                </>
                            ) : null}
                            {active === 'plugins' ? (
                                <>
                                    <SetSection title="Developer mode" desc="Unsigned local plugins, labelled as such.">{rows('plugins')}</SetSection>
                                    <PluginsPage plugins={data.plugins} onAction={onAction} marketplace={marketplace ? <MarketplacePane api={marketplace} /> : undefined} />
                                </>
                            ) : null}
                            {active === 'remote' ? <RemoteAccess remote={data.remote} workspaces={workspaces} onAction={onAction} onNavigate={onNavigate} connect={remoteConnect} /> : null}
                            {active === 'access' && access ? <WhoHasAccess api={access} workspaces={workspaces.map((w) => ({ id: w.id, name: workspaceLabel(workspaces, w.id) }))} signedInAs={data.integrations?.tynn.user?.email ?? null} onSignIn={() => onNavigate('genie://settings/tynn')} pairedDevices={(data.remote?.devices.length ?? 0) > 0 ? () => onNavigate('genie://settings/remote') : undefined} /> : null}
                            {active === 'terminals' ? <SetSection title="Terminals" desc="Shells and builds in your workspaces.">{rows('terminals')}</SetSection> : null}
                            {active === 'storage' ? <KeptFilesPage view={data.kept ?? null} machine={data.remote?.host ?? null} onAction={onAction} /> : null}
                            {/* TOOLCHAIN LIVES HERE (beta.33 item 20; the owner: "Tool chain is a Settings thing, it should not be its own page in the menu"): the whole of it, in this section. */}
                            {active === 'toolchain' ? <div data-settings-toolchain="" className="flex min-h-0 flex-1 flex-col"><ToolchainSurface data={data} onAction={onAction} onNavigate={onNavigate} /></div> : null}
                        </div>
                    )}
                    </LookOff>
                </div>
            </div>
        </div>
    );
}

/** Below this width of its own, Settings shows its menu as icons (Tynn #1062). */
export const SETTINGS_MENU_FOLDS_BELOW = 900;

/**
 * WHETHER AN ELEMENT IS NARROWER THAN `limit`, measured as it is drawn (a ResizeObserver): the room a page really has,
 * which the window's width does not say once the chat and the app's sidebar share it. `false` until measured.
 *
 * Measured BEFORE the first paint (a layout effect): measured after it, the Settings menu was drawn full and then folded,
 * moving its items under a pointer already on its way (gate 1126-053109-868144: linux sound-picker clicked Notifications
 * and the menu jumped). It is never seen in the wrong shape.
 */
export function useWidthBelow<T extends HTMLElement>(limit: number): [React.RefObject<T | null>, boolean] {
    const ref = useRef<T | null>(null);
    const [below, setBelow] = useState(false);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return undefined;
        const now = el.getBoundingClientRect().width;
        if (now > 0) setBelow(now < limit);
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver((entries) => {
            const width = entries[0]?.contentRect.width;
            if (typeof width === 'number' && width > 0) setBelow(width < limit);
        });
        observer.observe(el);
        return () => observer.disconnect();
    }, [limit]);
    return [ref, below];
}

/** A provider as the Providers page shows it: installed (Toolchain), and an agent of it that is signed out (#971), if any. */
export interface ProviderStatus {
    readonly provider: string;
    readonly name: string;
    readonly installed: boolean | null;
    /** It could not be checked: why (Tynn #1259). `installed` is `null` with it. */
    readonly unchecked?: string | undefined;
    readonly version: string | null;
    readonly signedOut: { readonly agentId: string; readonly agentName: string } | null;
    readonly onLogin?: ((agentId: string) => void) | undefined;
}

const PROVIDER_ROW: Readonly<Record<string, string>> = { claude: 'claude-code', codex: 'codex' };

/** The block with its scan: it asks for one when there is none, as the Toolchain page does. */
function Providers({ toolchain, providers, onAction, onNavigate }: { toolchain: FeatureData['toolchain']; providers: readonly ProviderStatus[] | undefined; onAction: SurfaceProps['onAction']; onNavigate: SurfaceProps['onNavigate'] }) {
    const scan = useToolScan(toolchain, onAction);
    return <ProvidersBlock providers={providers} scan={scan} onCheck={(provider) => onAction({ kind: 'toolchain.checkUpdates', tool: PROVIDER_ROW[provider] ?? provider })} onNavigate={onNavigate} />;
}

/** A provider's row, the same height whatever stands in it: its button comes and goes. */
const PROVIDER_LINE = 'flex min-h-[41px] flex-wrap items-center gap-3 py-2 text-sm';
/** What stands in it while it is looked for. */
const providerChecking = (provider: string) => <span data-provider-checking={provider} role="status" className="flex items-center gap-1.5 text-[var(--fg-2)]"><Icon name="loader-circle" size="xs" className="shrink-0 animate-spin" />checking</span>;
const NO_SCAN: ToolScan = { state: 'waiting', failed: null, again: async () => ({ ok: false, reason: 'This page cannot ask for a check.' }) };

export function ProvidersBlock({ providers, scan = NO_SCAN, onCheck, onNavigate }: { providers: readonly ProviderStatus[] | undefined; scan?: ToolScan | undefined; onCheck?: ((provider: string) => unknown) | undefined; onNavigate: SurfaceProps['onNavigate'] }) {
    // The rows stand there from the start: what is below them would move under the pointer when the answer comes.
    if (providers === undefined && (scan.state === 'waiting' || scan.state === 'asking')) return (
        <ul data-tool-scan="checking" aria-label="Checking what is installed" className="divide-y divide-[var(--border-1)]">
            {Object.keys(PROVIDER_ROW).map((provider) => <li key={provider} data-provider-row={provider} className={PROVIDER_LINE}><ProviderLogo provider={provider} size="md" className="text-[var(--fg-1)]" />{providerChecking(provider)}</li>)}
        </ul>
    );
    if (providers === undefined) return <NoToolScan scan={scan} />;
    return (
        <ul className="divide-y divide-[var(--border-1)]">
            {providers.map((p) => {
                const out = p.signedOut;
                const login = p.onLogin;
                return (
                    <li key={p.provider} data-provider={p.provider} data-provider-row={p.provider} className={PROVIDER_LINE}>
                        <ProviderLogo provider={p.provider} size="md" className="text-[var(--fg-1)]" />
                        {p.unchecked !== undefined ? (
                            <span data-provider-unchecked={p.provider} className="min-w-0 flex-1 basis-40 text-[var(--warning)]">could not check<span className="block text-xs [overflow-wrap:anywhere] text-[var(--fg-3)]">{p.unchecked}</span></span>
                        ) : scan.state === 'asking' && p.installed !== true ? providerChecking(p.provider)
                        : p.installed === null ? <span className="text-[var(--fg-3)]">not checked yet</span> : p.installed ? <Badge variant="soft" size="sm">{p.version ?? 'installed'}</Badge> : <span className="text-[var(--warning)]">not installed</span>}
                        {out ? <span data-provider-signed-out={p.provider} className="text-[var(--danger)]">signed out ({out.agentName})</span> : null}
                        <span className="ml-auto flex items-center gap-2">
                            {out && login ? <Button type="button" size="sm" data-action={`provider-login-${p.provider}`} onClick={() => login(out.agentId)}>Log in</Button> : null}
                            {p.unchecked !== undefined && onCheck ? <HostButton type="button" size="sm" {...pressOfFeature({ kind: 'toolchain.checkUpdates', tool: PROVIDER_ROW[p.provider] ?? p.provider })} data-action={`provider-check-${p.provider}`} run={() => onCheck(p.provider)}>Check now</HostButton> : null}
                            {p.installed === false && scan.state !== 'asking' ? <Button type="button" size="sm" variant="ghost" onClick={() => onNavigate('genie://settings/toolchain')}>Install in Toolchain</Button> : null}
                        </span>
                    </li>
                );
            })}
        </ul>
    );
}

/**
 * SOUNDS (Tynn #766): a row per kind of action an agent takes, under the four headings it belongs to — Needs you, Its
 * turn, Its work, Messages — each with its choice, Preview, and its own file when it is Custom file.
 */
function AlertSounds({ values, onAction }: { values: Readonly<Record<string, boolean | string>> | null; onAction: SurfaceProps['onAction'] }) {
    return (
        <section data-alert-sounds className="border-b border-[var(--border-1)] px-5 py-3">
            <div className="text-sm font-medium">Sounds</div>
            <div className="mb-1 text-xs text-[var(--fg-3)]">What plays when an agent does each thing. None is silent; the master switch above silences them all.</div>
            {SOUND_GROUPS.map(({ group, label }) => (
                <div key={group} data-sound-group={group} className="mt-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--fg-3)]">{label}</div>
                    <ul className="divide-y divide-[var(--border-1)]">
                        {ALERT_KINDS.filter((k) => k.group === group).map((k) => {
                            const def = SETTINGS.find((s) => s.key === `sound_${k.kind}`)!;
                            return (
                                <li key={def.key} data-setting={def.key} className="flex items-center gap-4 py-2">
                                    <div className="flex-1 text-sm">{k.label}</div>
                                    <SettingControl def={def} value={values === null ? null : values[def.key] ?? def.default} onAction={onAction} customPath={values?.[`${def.key}_custom`]} />
                                </li>
                            );
                        })}
                    </ul>
                </div>
            ))}
        </section>
    );
}


/**
 * RATE-LIMIT ALERTS (Tynn #748; the owner, 2026-11-15): the person adds alerts at the thresholds they choose — percent of a
 * window used, which window (5-hour, weekly, any) and a sound of its own, picked with the sound popover (each with its own
 * play button). Ordered by threshold. None by default: nothing new is heard until one is added. genie-host fires them.
 */
function RateLimitAlerts({ raw, onAction }: { raw: boolean | string | undefined; onAction: SurfaceProps['onAction'] }) {
    const alerts = parseLimitAlerts(raw);
    const save = (next: readonly RateLimitAlert[]) => onAction({ kind: 'settings.set', key: LIMIT_ALERTS_SETTING, value: serializeLimitAlerts(next) });
    // One list, written whole: one change at a time, and only what was pressed says it works.
    const saving = pressOfSetting(LIMIT_ALERTS_SETTING), atWork = useAtWork();
    const off = ['add', ...alerts.flatMap((a) => [`${a.id} pct`, `${a.id} window`, `${a.id} sound`, `${a.id} remove`])].some((during) => atWork({ ...saving, during }));
    // A new alert starts at 90% on any window with the Default chime; the person edits it in place.
    const add = () => save(upsertLimitAlert(alerts, { id: newLimitAlertId(Date.now(), Math.random()), thresholdPct: 90, window: 'any', sound: 'synth' }));
    const canPreview = (v: string): boolean => v !== 'off' && v !== 'custom';
    return (
        <section data-rate-limit-alerts className="border-b border-[var(--border-1)] px-5 py-3">
            <div className="text-sm font-medium">Rate-limit alerts</div>
            <div className="mb-2 text-xs text-[var(--fg-3)]">Hear it when an account passes a share of its rate limit. Each alert has its own sound; it plays once per window and again after the window resets. Do not disturb holds the sound.</div>
            {alerts.length === 0 ? <p className="py-2 text-sm text-[var(--fg-3)]">No rate-limit alerts yet. Add one to be told at the share you choose.</p> : null}
            <ul className="divide-y divide-[var(--border-1)]">
                {alerts.map((alert) => (
                    <li key={alert.id} data-rate-limit-alert={alert.id} className="flex items-center gap-3 py-2">
                        <span className="flex items-center gap-1.5 text-sm">
                            At
                            <Input
                                data-limit-threshold={alert.id}
                                aria-label="Threshold, percent of the window used"
                                type="number"
                                min={1}
                                max={100}
                                defaultValue={String(alert.thresholdPct)}
                                className="w-20"
                                onBlur={(e) => {
                                    const pct = Number(e.target.value);
                                    if (Number.isInteger(pct) && pct >= 1 && pct <= 100) { if (pct !== alert.thresholdPct) void save(upsertLimitAlert(alerts, { ...alert, thresholdPct: pct })); } else e.target.value = String(alert.thresholdPct);
                                }}
                            />
                            % used
                        </span>
                        <span data-limit-window={alert.id}>
                            <HostChoice {...saving} during={`${alert.id} window`} value={alert.window as string} run={(v) => save(upsertLimitAlert(alerts, { ...alert, window: v as LimitWindowChoice }))}>{(at) => <Select
                                list={LIMIT_WINDOW_CHOICES.map((c) => ({ value: c.value, label: c.label }))}
                                value={alert.window}
                                disabled={off}
                                onValueChange={at.change}
                                aria-label="Window this alert watches"
                            />}</HostChoice>
                        </span>
                        <span className="flex-1" />
                        <HostChoice {...saving} during={`${alert.id} sound`} value={alert.sound as string} run={(v) => save(upsertLimitAlert(alerts, { ...alert, sound: v }))}>{(at) => <SoundPicker
                            value={alert.sound}
                            label={`Sound for the ${alert.thresholdPct}% rate-limit alert`}
                            disabled={off}
                            onSelect={(v) => { if (v !== 'custom') at.change(v); }}
                            onPreview={(v) => playPreviewSound(limitAlertSound(v, {}), previewVolume(null, clientSoundValues()))}
                            canPreview={canPreview}
                        />}</HostChoice>
                        <HostButton {...saving} during={`${alert.id} remove`} disabled={off} data-action="limit-alert-remove" type="button" size="sm" variant="ghost" className="justify-start" aria-label={`Remove the ${alert.thresholdPct}% rate-limit alert`} run={() => save(removeLimitAlert(alerts, alert.id))}>
                            <Icon name="trash-2" size="sm" />
                        </HostButton>
                    </li>
                ))}
            </ul>
            <HostButton {...saving} during="add" disabled={off} data-action="limit-alert-add" type="button" size="sm" className="mt-2 justify-start" run={add}>
                <Icon name="plus" size="sm" />
                Add an alert
            </HostButton>
        </section>
    );
}

/** A key press as core/hotkeys.ts reads it. */
const pressOf = (e: React.KeyboardEvent): { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; typing: boolean } => ({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey, typing: false });

/**
 * GENIE'S KEYS (Tynn #759; Genie 1's Settings → "Terminal hotkeys"): the Command Window and the ForceTheQuestion nudge,
 * each RECORDED — click the box, press the keys; Backspace or Reset goes back to Genie's default. A key Genie cannot give
 * it (one you type with, one Genie or a saved prompt already uses) is refused on the row, with the reason.
 */
function GenieHotkeys({ values, onAction }: { values: Readonly<Record<string, boolean | string>> | null; onAction: SurfaceProps['onAction'] }) {
    const [platform, setPlatform] = useState('generic');
    useEffect(() => { setPlatform(detectPlatform(browserPlatformHints()) === 'apple' ? 'darwin' : 'generic'); }, []);
    const bindings = bindingsFrom(values);
    const prompts = parsePromptLibrary(typeof values?.['saved_prompts'] === 'string' ? values['saved_prompts'] : undefined);
    const set = (name: BindingName, value: string): void => { void onAction({ kind: 'settings.set', key: BINDING_SETTING[name], value }); };
    // One way to set a key on this page (Tynn issue #697): pressed into the capture control, refused in words there.
    const capture = (name: BindingName) => (accelerator: string): string | null => {
        const problem = bindingProblem(accelerator, name, bindings, prompts, platform);
        if (problem !== null) return problem;
        // Genie's default is stored as empty, so it follows Genie's default.
        set(name, accelerator === DEFAULT_HOTKEYS[name] ? '' : accelerator);
        return null;
    };
    const rows: Array<{ name: BindingName; label: string; desc: string }> = [
        { name: 'commandWindow', label: 'Command Window', desc: 'Search, jump and run — prompts, actions, workspaces, agents.' },
        { name: 'ftqNudge', label: 'ForceTheQuestion nudge', desc: 'Tells the agent in front of you to ask its question through ForceTheQuestion, where you will see it.' },
    ];
    // THE COMPOSER'S SEND KEY (Tynn issue #697): pressed, never typed; the new-line key follows from it.
    const sendKey = sendKeyFrom(values);
    const captureSendKey = (accelerator: string): string | null => {
        const problem = sendKeyProblem(accelerator, bindings, prompts, platform);
        if (problem !== null) return problem;
        // Genie's default is stored as empty, so it follows Genie's default.
        onAction({ kind: 'settings.set', key: SEND_KEY_SETTING, value: accelerator === DEFAULT_SEND_KEY ? '' : accelerator });
        return null;
    };
    return (
        <section data-genie-hotkeys className="border-b border-[var(--border-1)] px-5 py-3">
            <div className="text-sm font-medium">Writing to an agent</div>
            <div data-send-key-setting="" className="flex items-start gap-4 py-2">
                <div className="flex-1">
                    <div className="text-sm">Send message</div>
                    <div className="text-xs text-[var(--fg-3)]">
                        New line: <span data-newline-key="" className="inline-flex items-center gap-1 align-middle">{keycaps(newlineKeyFor(sendKey), platform).map((cap, i) => <Fragment key={cap}>{i > 0 ? '+' : null}<Kbd>{cap}</Kbd></Fragment>)}</span>
                    </div>
                </div>
                <HotkeyCapture value={sendKey} platform={platform} label="Send message" onCapture={captureSendKey}
                    onReset={sendKey === DEFAULT_SEND_KEY ? undefined : () => onAction({ kind: 'settings.set', key: SEND_KEY_SETTING, value: '' })} />
            </div>
            <div className="mt-2 text-sm font-medium">Keyboard shortcuts</div>
            <ul className="mt-1 flex flex-col">
                {rows.map(({ name, label, desc }) => {
                    const raw = values?.[BINDING_SETTING[name]];
                    const stored = typeof raw === 'string' ? raw.trim() : '';
                    const current = bindings[name];
                    return (
                        <li key={name} className="flex flex-col gap-1 py-2">
                            <div className="flex items-start gap-4">
                                <div className="flex-1">
                                    <div className="text-sm">{label}</div>
                                    <div className="text-xs text-[var(--fg-3)]">{current === null ? `“${stored}” is not a key Genie can read — this shortcut is off until you set it again.` : desc}</div>
                                </div>
                                <HotkeyCapture name={name} value={current ?? ''} platform={platform} label={label} onCapture={capture(name)} onReset={stored !== '' ? () => set(name, '') : undefined} />
                            </div>
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}

/**
 * SAVED PROMPTS (Tynn #758): the Command Window's library, in Settings → Agents — each prompt's name, its text and its
 * hotkey. The hotkey is RECORDED: click the box and press the keys; Backspace clears it. A key Genie cannot give it is
 * refused on the row, with the reason. A new prompt is a draft until it has a name and text — the reader drops a row
 * that cannot be found or sent, so saving an empty one would make it vanish (Genie 1 did).
 */
function SavedPrompts({ raw, bindings, onAction }: { raw: boolean | string | undefined; bindings: HotkeyBindings; onAction: SurfaceProps['onAction'] }) {
    const prompts = parsePromptLibrary(typeof raw === 'string' ? raw : undefined);
    // Resolved after mount, as the title bar's hint is: reading `navigator` while rendering is a hydration mismatch.
    const [platform, setPlatform] = useState('generic');
    useEffect(() => { setPlatform(detectPlatform(browserPlatformHints()) === 'apple' ? 'darwin' : 'generic'); }, []);
    const [refused, setRefused] = useState<{ id: string; reason: string } | null>(null);
    const [draft, setDraft] = useState<{ label: string; text: string } | null>(null);
    const save = (next: readonly SavedPrompt[]) => onAction({ kind: 'settings.set', key: 'saved_prompts', value: serializePromptLibrary(next) });
    const saving = pressOfSetting('saved_prompts'), atWork = useAtWork();
    const off = ['add', ...prompts.map((p) => p.id)].some((during) => atWork({ ...saving, during }));
    const record = (prompt: SavedPrompt, e: React.KeyboardEvent<HTMLInputElement>): void => {
        if (e.key === 'Tab') return;
        e.preventDefault();
        const bare = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
        if (bare && (e.key === 'Backspace' || e.key === 'Delete')) {
            const { hotkey: _cleared, ...rest } = prompt;
            setRefused(null);
            void save(upsertPrompt(prompts, rest));
            return;
        }
        if (bare && e.key === 'Escape') { e.currentTarget.blur(); return; }
        const accelerator = acceleratorFromPress({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey, typing: false }, platform);
        if (accelerator === null) return;
        const problem = hotkeyProblem(accelerator, prompts, prompt.id, platform, bindings);
        if (problem !== null) { setRefused({ id: prompt.id, reason: problem }); return; }
        setRefused(null);
        void save(upsertPrompt(prompts, { ...prompt, hotkey: accelerator }));
    };
    return (
        <section data-saved-prompts className="border-t border-[var(--border-1)] px-5 py-3">
            <div className="text-sm font-medium">Saved prompts</div>
            <div className="mb-2 text-xs text-[var(--fg-3)]">Send one from the Command Window (Ctrl K, then p&gt;) or with its own hotkey. It goes to the agent whose chat is open, else the agent on screen, else Genie.</div>
            {prompts.length === 0 && draft === null ? <p className="py-2 text-sm text-[var(--fg-3)]">No saved prompts yet. Add one and it appears under Prompts in the Command Window.</p> : null}
            <ul className="flex flex-col gap-3">
                {prompts.map((prompt) => (
                    <li key={prompt.id} data-saved-prompt={prompt.id} className="flex flex-col gap-1.5 rounded-lg border border-[var(--border-1)] p-3">
                        <div className="flex items-center gap-2">
                            <Input
                                aria-label="Prompt name"
                                defaultValue={prompt.label}
                                className="flex-1"
                                onBlur={(e) => { const label = e.target.value.trim(); if (label && label !== prompt.label) void save(upsertPrompt(prompts, { ...prompt, label })); }}
                            />
                            <Input
                                data-prompt-hotkey={prompt.id}
                                aria-label={`Hotkey for ${prompt.label}`}
                                readOnly
                                value={prompt.hotkey ? hotkeyLabel(prompt.hotkey, platform) : ''}
                                placeholder="Click, then press keys"
                                onKeyDown={(e) => record(prompt, e)}
                                className="w-44"
                            />
                            <HostButton {...saving} during={prompt.id} disabled={off} data-action="prompt-remove" size="sm" variant="ghost" run={() => save(removePrompt(prompts, prompt.id))}>Remove</HostButton>
                        </div>
                        <Textarea
                            aria-label={`Text of ${prompt.label}`}
                            defaultValue={prompt.text}
                            rows={2}
                            onBlur={(e) => { const text = e.target.value; if (text.trim() && text !== prompt.text) void save(upsertPrompt(prompts, { ...prompt, text })); }}
                        />
                        {refused?.id === prompt.id ? <div data-prompt-refused={prompt.id} className="text-xs text-[var(--danger,#dc2626)]">{refused.reason}</div> : null}
                    </li>
                ))}
                {draft !== null ? (
                    <li data-prompt-draft className="flex flex-col gap-1.5 rounded-lg border border-dashed border-[var(--border-1)] p-3">
                        <Input aria-label="New prompt name" autoFocus placeholder="Name — what you search for" value={draft.label} onValueChange={(label) => setDraft({ ...draft, label })} />
                        <Textarea aria-label="New prompt text" placeholder="What the agent is sent" rows={2} value={draft.text} onValueChange={(text) => setDraft({ ...draft, text })} />
                        <div className="flex gap-2">
                            <HostButton
                                {...saving}
                                during="add"
                                data-action="prompt-save"
                                size="sm"
                                disabled={off || !draft.label.trim() || !draft.text.trim()}
                                run={async () => { const answer = await save([...prompts, { id: newPromptId(Date.now(), Math.random()), label: draft.label.trim(), text: draft.text }]); if (!isNo(answer)) setDraft(null); return answer; }}
                            >
                                Save prompt
                            </HostButton>
                            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
                        </div>
                    </li>
                ) : null}
            </ul>
            {draft === null ? <Button data-action="prompt-add" size="sm" className="mt-2" onClick={() => setDraft({ label: '', text: '' })}>Add a prompt</Button> : null}
        </section>
    );
}

/** The update half of Settings → General. Absent when the window has no updates bridge — then no control is drawn. */
export interface UpdateCheckProps {
    readonly state: UpdateState | null;
    readonly onCheck: () => unknown;
    /** A cloud workstation (Tynn #1567): where its update is started is said in place of the check. */
    readonly onTynn?: boolean;
}

const updateClock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * UPDATES (the owner, 2026-10-13: "where even is the check for updates button?"). First in General:
 * where things stand, and the one verb that asks the feed now. Busy while a check, a download or an
 * install is already running — a second press would only queue the same question.
 */
function UpdatesBlock({ state, onCheck, onTynn = false }: UpdateCheckProps) {
    const busy = state !== null && !canCheckNow(state.phase);
    return (
        <div data-updates className="flex items-center gap-4 border-b border-[var(--border-1)] px-5 py-3">
            <div className="flex-1">
                <div className="text-sm font-medium">Updates</div>
                <div data-update-status className="text-xs text-[var(--fg-3)]">{onTynn ? UPDATED_ON_TYNN : updateStatusLine(state, updateClock)}</div>
            </div>
            {onTynn ? null : <HostButton action="update.check" data-action="update-check" size="sm" underWay={state?.phase === 'checking'} disabled={busy} run={onCheck}>{state?.phase === 'checking' ? 'Checking…' : 'Check for updates'}</HostButton>}
        </div>
    );
}

/** The client side of §6.8: this window driving another machine. Absent when the window cannot connect. */
export interface RemoteConnectProps {
    /** `null` until a connection has been attempted. */
    readonly state: RemoteState | null;
    /** The hosts this device already holds a token for (no PIN needed), as entered. Shown as they are: an address without its ws:// is another one (Tynn #1273). */
    readonly remembered: readonly string[];
    readonly onConnect: (input: { host: string; pin: string; label: string }) => void;
    readonly onDisconnect: () => void;
    /** The hosts this device has connected to (Tynn #819), newest first; absent or empty = no list. */
    readonly known?: readonly KnownHost[] | undefined;
    /** Open a known host IN ITS OWN WINDOW (Genie 1's remote.open) — the local Genie stays open. */
    readonly onOpenHost?: ((url: string) => void) | undefined;
    /** Forget a host and its token: the next connection needs the PIN again. */
    readonly onForgetHost?: ((url: string) => void) | undefined;
    /** This window's link to its host dropped: connect again with the token it holds. */
    readonly onReconnect?: (() => void) | undefined;
    /** The clock "last connected" is read against (tests pass a fixed one). */
    readonly now?: number | undefined;
    /** Upgrade the connected host (Genie 1's remote.upgradeHost, Tynn #822) — offered to its OWNER only. */
    readonly onUpgradeHost?: (() => void) | undefined;
    /** Where an upgrade stands (core/host-upgrade.ts); absent = none running. */
    readonly upgrade?: HostUpgradeStep | null | undefined;
    /** The workstations Tynn says this person can see (Tynn #837); absent/`null` = not asked. */
    readonly tynnWorkstations?: TynnWorkstationList | null | undefined;
    /** Open a Tynn workstation in its own window, over the Tynn relay. */
    readonly onOpenWorkstation?: ((workstation: TynnWorkstationRow) => void | Promise<unknown>) | undefined;
    /** Paste a share link instead (genie#1278 C1): opens the Command Window's share-link box. */
    readonly onOpenLink?: (() => void) | undefined;
    /** Read Tynn's list again, and where that read stands (M0 finding 1; the title bar's menu and ⌘K use them). */
    readonly onRefresh?: (() => void) | undefined;
    readonly refresh?: ConnectProgress | undefined;
    /** Ask Tynn again without a word, while a share link's machine is on the list (Tynn #1299). */
    readonly onRecheck?: (() => void) | undefined;
}

/** An upgrade's step, in words, for the host it is upgrading. */
function upgradeWords(step: HostUpgradeStep, host: string): string {
    switch (step.kind) {
        case 'checking': return `Asking ${host} for an update…`;
        case 'up-to-date': return `${host} is up to date.`;
        case 'downloading': return `${host} is downloading ${step.version}…`;
        case 'installing': return `${host} is installing ${step.version}…`;
        case 'reconnecting': return `${host} is restarting on ${step.version} — reconnecting…`;
        case 'done': return `${host} is on ${step.version}.`;
        case 'lost': return `${host} did not come back after installing ${step.version}. Check that machine.`;
        case 'failed': return `Not upgraded: ${step.reason}.`;
    }
}

/**
 * "DRIVE ANOTHER MACHINE" — a host, a PIN (or a remembered token), a label for this screen. While
 * connected: who you are driving and Disconnect. A refusal from the host is shown where it was caused.
 */
export function ConnectRemote({ state, remembered, onConnect, onDisconnect, known = [], onOpenHost, onForgetHost, onReconnect, now = Date.now(), onUpgradeHost, upgrade = null, tynnWorkstations = null, onOpenWorkstation, onRecheck }: RemoteConnectProps) {
    const [opening, openWorkstation] = useOpenProgress(onOpenWorkstation);
    const button = 'rounded-lg border border-[var(--border-1)] px-2.5 py-1 text-[13px]';
    // Edits of its files that are not saved are on this device (Tynn #1360): forgetting it loses them, so that is asked first.
    const [losing, setLosing] = useState<{ readonly url: string; readonly paths: readonly string[] | null } | null>(null);
    const forgetKnown = async (url: string) => {
        const paths = await unsavedIn(url).catch(() => null);
        if (paths?.length === 0) onForgetHost?.(url); else setLosing({ url, paths });
    };
    // An upgrade in flight is said in place of its button — connected or not: the link DROPS while the host restarts.
    const upgrading = upgrade !== null && upgrade.kind !== 'up-to-date' && upgrade.kind !== 'done' && upgrade.kind !== 'failed' && upgrade.kind !== 'lost';
    const upgradeLine = upgrade && state?.host ? <span data-host-upgrade={upgrade.kind} className="text-xs text-[var(--fg-3)]">{upgradeWords(upgrade, state.host)}</span> : null;
    if (state?.connected && state.host) {
        return (
            <div data-remote-connected className="flex flex-wrap items-center gap-3 text-sm">
                <span>Driving {state.host} — {state.viewOnly ? 'view only' : state.locked ? 'changes blocked' : state.driving ? 'you hold the baton' : state.driver ? `${state.driver} is driving` : 'nobody is driving'}</span>
                {upgradeLine}
                {/* The host's OWNER only: a shared workspace cannot change the host itself (main/remote-host.ts refuses it). */}
                {onUpgradeHost && hostUpdatesFromHere(state) && !upgrading ? <Button size="xs" type="button" data-action="upgrade-host" className={`ml-auto ${button}`} onClick={onUpgradeHost}>Upgrade {state.host}</Button> : null}
                <Button size="xs" type="button" className={`${onUpgradeHost && hostUpdatesFromHere(state) && !upgrading ? '' : 'ml-auto '}${button}`} onClick={onDisconnect}>Disconnect</Button>
            </div>
        );
    }
    // The link to a host dropped (Genie 1's remote.reconnect): one click back, with the token this device holds.
    const reconnect = state !== null && !state.connected && state.host && onReconnect ? (
        <Button size="xs" type="button" data-action="reconnect" onClick={onReconnect} className={button}>Reconnect to {state.host}</Button>
    ) : null;
    // THE KNOWN HOSTS (Genie 1's remote.known): each opens in its own window; Forget drops it and its token.
    const list = known.length > 0 ? (
        <ul data-known-hosts="" className="flex flex-col gap-1">
            {known.map((h) => (
                <li key={h.url} data-known-host={h.url} className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border-1)] px-3 py-2 text-[13px]">
                    <span className="font-medium">{h.name ?? h.url.replace(/^wss?:\/\//, '').replace(/\/genie$/, '')}</span>
                    <span className="truncate font-mono text-[11px] text-[var(--fg-4)]">{h.url}</span>
                    <span className="ml-auto shrink-0 text-[11px] text-[var(--fg-3)]">{h.lastConnectedAt !== null ? agoText(h.lastConnectedAt, now) : h.paired ? 'paired' : ''}</span>
                    {onOpenHost ? <Button size="xs" type="button" data-action="open-host" onClick={() => onOpenHost(h.url)} className={button}>Open</Button> : null}
                    {onForgetHost ? <Button size="xs" type="button" data-action="forget-host" onClick={() => { void forgetKnown(h.url); }} className={button}>Forget</Button> : null}
                    {losing?.url === h.url && onForgetHost ? (
                        <div data-forget-question="" className="flex w-full flex-col gap-2 text-xs">
                            <LostEdits paths={losing.paths} />
                            <div className="flex gap-2">
                                <Button size="xs" color="red" type="button" data-action="confirm-forget-host" onClick={() => { setLosing(null); onForgetHost(h.url); }}>Forget this machine</Button>
                                <Button size="xs" type="button" data-action="cancel-forget-host" onClick={() => setLosing(null)} className={button}>Cancel</Button>
                            </div>
                        </div>
                    ) : null}
                </li>
            ))}
        </ul>
    ) : null;
    // YOUR TYNN WORKSTATIONS — THE MAIN WAY (Genie 1's Hosts picker, Tynn #837; genie#1278 C1): each one Tynn says you may
    // reach opens in its own window over the Tynn relay, with its progress; one you may not is shown, and says why. None,
    // or Tynn could not be asked: the steps to take on the other machine (ConnectMenu.tsx), never an empty space.
    const tynnList = tynnWorkstations === null ? null : (
        <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-[var(--fg-3)]">Your Tynn workstations</span>
            <TynnWorkstationRows list={tynnWorkstations} onOpenWorkstation={openWorkstation} opening={opening} onRecheck={onRecheck} />
        </div>
    );
    // Host and PIN over the tailnet is the OTHER way: folded under the Tynn list. Open when it is the only way (Tynn was
    // not asked from this window) or when it has something to say (a refusal is never folded away).
    const tailnetOpen = tynnWorkstations === null || Boolean(state?.lastRefusal);
    return (
        <div className="flex flex-col gap-3">
        {upgradeLine}
        {upgrading ? null : reconnect}
        {tynnList}
        {list}
        <details data-connect-tailnet="" open={tailnetOpen} className="flex flex-col gap-2">
        <summary className="cursor-pointer text-xs font-medium text-[var(--fg-3)]">Over your tailnet, with a host and PIN</summary>
        <form
            data-form="connect-remote"
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                onConnect({ host: String(data.get('host') ?? ''), pin: String(data.get('pin') ?? ''), label: String(data.get('label') ?? '') });
            }}
        >
            <label className="flex w-[26rem] max-w-full flex-col gap-1 text-sm">
                <span className="font-medium">Host</span>
                <Input name="host" list="remote-hosts" placeholder="studio.your-tailnet.ts.net:7421" defaultValue={remembered[0] ?? ''} />
                {remembered.length > 0 ? (
                    <datalist id="remote-hosts">
                        {remembered.map((h) => <option key={h} value={h} />)}
                    </datalist>
                ) : null}
            </label>
            <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium">PIN (blank if this device is already paired)</span>
                <Input name="pin" inputMode="numeric" placeholder="482913" />
            </label>
            <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium">This screen’s name</span>
                <Input name="label" placeholder="Office laptop" />
            </label>
            <Button size="xs" type="submit" className={button}>Connect</Button>
            {state?.lastRefusal ? <div data-problem="connect" className="basis-full text-xs text-[var(--danger)]">{state.lastRefusal}</div> : null}
        </form>
        </details>
        </div>
    );
}

/**
 * INTEGRATIONS (§6.9). Tynn is OPTIONAL: signed out shows the sign-in;
 * signed in shows Sign out. GitHub is its own card (GithubBlock). A workspace's agent files — their status and its Sync now — are in that workspace's own Settings; this
 * section says so (the owner, 2026-10-13: a picker here, above Genie start's record of every workspace, read as
 * "I chose one workspace but it updated all workspaces").
 */
/**
 * SIGN IN TO TYNN — Genie 1's card (the owner, 2026-10-19: "this is not how we handle tynn logins. Look at Genie 1").
 * One button opens Tynn in the browser; the host is shown; the code comes back by itself (genie://) or is pasted. The
 * link stays on screen for a machine without a browser. There is no token to type. Signed in: who, and Sign out.
 */
function TynnSignIn({ tynn, onAction, bySelf }: { tynn: NonNullable<FeatureData['integrations']>['tynn']; onAction: SurfaceProps['onAction']; bySelf: boolean }) {
    const tooOldView = useContext(TynnTooOldContext);
    const tooOld = tynn.tooOld ?? tooOldView.tooOld;
    const waits = tynn.signInUrl !== null;
    return (
        <div data-tynn-sign-in="" className="flex flex-col gap-2 text-sm">
            <div className="flex min-w-0 items-center gap-1.5">
                <span data-tynn-host={tynn.host} className="flex-1 truncate font-mono text-xs text-[var(--fg-3)]" title={tynn.host}>{tynn.host}</span>
            </div>
            {tooOld ? (
                // Too old for Tynn (Tynn #1106): a sign-in cannot work until Genie is updated, so the update is offered instead.
                <TynnTooOldNotice tooOld={tooOld} updates={tooOldView.updates} compact />
            ) : tynn.user ? (
                <div className="flex items-center gap-2">
                    <span className="flex-1">Signed in as <strong>{tynn.user.name}</strong> <span className="text-[var(--fg-3)]">{tynn.user.email}</span></span>
                    {bySelf ? null : <ActButton type="button" data-action="tynn-sign-out" variant="ghost" size="sm" ask={{ kind: 'integrations.tynnSignOut' }} onAction={onAction}>Sign out</ActButton>}
                </div>
            ) : bySelf ? (
                <span>Not signed in to Tynn.</span>
            ) : (
                <>
                    <span className="text-[var(--fg-3)]">Sign in to see your Tynn projects and issues here, and to reach your other computers.</span>
                    {waits ? <span data-tynn-waiting="" role="status">{WAITS_FOR_BROWSER}</span> : null}
                    <div><ActButton type="button" data-action="tynn-sign-in" size="sm" ask={{ kind: 'integrations.tynnSignIn' }} onAction={onAction}>{waits ? 'Open Tynn again' : 'Open Tynn in your browser'}</ActButton></div>
                    <TynnSignInByHand url={tynn.signInUrl} onAction={onAction} />
                </>
            )}
            {bySelf ? <span data-tynn-by-itself="" className="text-xs text-[var(--fg-3)]">{SIGNS_IN_BY_ITSELF}</span> : null}
            {tynn.message ? <span data-tynn-message="" className="text-xs text-[var(--danger)]">{tynn.message}</span> : null}
        </div>
    );
}

/** The keyring card's button, per state: what it does, and what it says while it does it. */
const KEYRING_ACTION: Record<KeyringView['state'], string> = { 'not-installed': 'Install keyring', 'not-running': 'Start keyring', 'restart-needed': 'Restart Genie', refused: UNLOCK_WORDS.button };
const KEYRING_STEP: Record<NonNullable<KeyringView['step']>, string> = { installing: 'Installing…', starting: 'Starting…', restarting: 'Restarting…', unlocking: 'Unlocking…' };
/** One line per state: why the sign-in waits, in the fewest words (the owner: reduce reading). */
const KEYRING_LINE: Record<KeyringView['state'], string> = {
    'not-installed': 'Genie needs a keyring to keep your sign-ins safe. This computer has none.',
    'not-running': 'Genie needs a keyring to keep your sign-ins safe. Yours is installed but not running.',
    'restart-needed': 'Keyring ready. Restart Genie to use it.',
    refused: 'Genie needs a keyring to keep your sign-ins safe. Yours is locked.',
};

/**
 * NO KEYRING, THE CARD (the owner, 2026-11-01): one line saying why the sign-in waits, ONE button whose words say what it
 * does (Install keyring / Start keyring / Restart Genie / Check again), busy with the step while it runs, then the
 * failure in words with Retry, and the command to run by hand with a Copy when Genie cannot. Genie never asks for a
 * password: Install opens the system's own prompt. The sign-in is not offered behind it: nothing could keep it.
 */
function KeyringCard({ keyring, onAction }: { keyring: KeyringView; onAction: SurfaceProps['onAction'] }) {
    const command = useCopyText();
    const busy = keyring.step !== null;
    const unlocking = keyring.step === 'unlocking';
    // A locked keyring is asked again by the same button: Unlock, never Retry or instructions (Tynn story #388).
    const label = busy ? KEYRING_STEP[keyring.step!] : keyring.failure && keyring.state !== 'refused' ? 'Retry' : KEYRING_ACTION[keyring.state];
    return (
        <div data-keyring-card={keyring.state} className="flex flex-col gap-2 rounded-md border border-[var(--border-1)] p-3 text-sm">
            <span>{unlocking ? UNLOCK_WORDS.asking : KEYRING_LINE[keyring.state]}</span>
            {keyring.state === 'not-installed' ? <span className="text-xs text-[var(--fg-3)]">Installs {keyring.packages}. Your system asks for your password.</span> : null}
            <div className="flex items-center gap-2">
                <Button type="button" data-action="keyring-fix" size="sm" disabled={busy} loading={busy} onClick={() => onAction({ kind: 'keyring.fix' })}>{label}</Button>
                {unlocking ? <ActButton type="button" data-action="keyring-cancel" variant="ghost" size="sm" ask={{ kind: 'keyring.cancel' }} onAction={onAction}>Cancel</ActButton> : null}
            </div>
            {keyring.failure ? <span data-keyring-failure="" role="status" className="text-xs text-[var(--danger)]">{keyring.failure}</span> : null}
            {keyring.failure && keyring.manual ? (
                <div data-keyring-manual={keyring.manual} className="flex min-w-0 items-center gap-1.5">
                    <span className="flex-1 truncate font-mono text-xs" title={keyring.manual}>{keyring.manual}</span>
                    <Button type="button" data-action="keyring-copy-command" variant="ghost" size="xs" onClick={() => { void command.copy(keyring.manual ?? ''); }}>{copyWords(command.state, 'Copy')}</Button>
                    <CopyAnnounce state={command.state} />
                </div>
            ) : null}
        </div>
    );
}

/** The Settings pages' card: a titled block, one per concern (Genie 1's SetSection). */
function SetSection({ title, desc, children, ...rest }: { title: string; desc?: string; children: React.ReactNode } & Record<`data-${string}`, string>) {
    return (
        <section {...rest} className="flex flex-col gap-2 border-b border-[var(--border-1)] px-6 py-4">
            <div>
                <h2 className="text-sm font-semibold">{title}</h2>
                {desc ? <p className="text-xs text-[var(--fg-3)]">{desc}</p> : null}
            </div>
            {children}
        </section>
    );
}

/** AGENT MCP (§6.4, §6.9): where Genie's own MCP server listens, whether the boot probe answered, the tools every agent gets. */
function McpServerBlock({ integrations, onAction }: { integrations: FeatureData['integrations']; onAction: (action: FeatureAction) => void }) {
    if (integrations === null) return <div data-integrations=""><Skeletons rows={3} /></div>;
    return <McpServerPanel url={integrations.mcp.url} verified={integrations.mcp.verified} tools={integrations.mcp.tools ?? []} problem={integrations.mcp.problem?.words ?? null} retry={mcpRetryOf(integrations.mcp.problem, onAction)} />;
}

/**
 * TYNN — the sign-in card (Genie 1's). Tynn is tynn.ai (core/tynn.ts TYNN_HOST): there is no
 * host to change (the owner, 2026-10-21: "tynn is not a changeable host").
 */
/** `bySelf`: a cloud workstation signs in by itself, so nobody signs it in or out here (Tynn #1635). */
export function TynnBlock({ integrations, onAction, bySelf = false }: { integrations: FeatureData['integrations']; onAction: SurfaceProps['onAction']; bySelf?: boolean }) {
    if (integrations === null) return <div data-integrations=""><Skeletons rows={2} /></div>;
    return (
        <div data-integrations="" className="flex flex-col gap-2">
            {integrations.keyringNotice ? <p data-keyring-notice="" role="status" className="text-xs text-[var(--fg-2)]">{integrations.keyringNotice}</p> : null}
            {integrations.keyring && !integrations.tynn.user ? <KeyringCard keyring={integrations.keyring} onAction={onAction} /> : <TynnSignIn tynn={integrations.tynn} onAction={onAction} bySelf={bySelf} />}
        </div>
    );
}

/**
 * GITHUB — Genie 1's card, for real (beta.33 item 25). The owner (2026-10-20): "our Github integration and login needs to
 * be way easier than this and it needs to be functional not some dumb list … I already had github setup with this app
 * with genie 1 so why is it not functional anymore?"
 *
 * Signed out: ONE button. Signing in: GitHub's code, large, with Copy, and its page (opened already; again on a click) —
 * Genie waits for GitHub by itself and the card changes when it lands. Signed in: who,
 * every account the app is installed on with its repositories and the permissions GitHub GRANTED, each with its own
 * Configure; Install on more repositories; what those permissions let Genie do; Check again; Sign out. Everything here is
 * what main read from GitHub (main/github-account.ts); the token never reaches this window.
 */
function GithubBlock({ integrations, onAction }: { integrations: FeatureData['integrations']; onAction: SurfaceProps['onAction'] }) {
    // Copied through main's clipboard, and it says whether it landed (CopyText).
    const codeCopy = useCopyText();
    if (integrations === null) return <div data-integrations=""><Skeletons rows={2} /></div>;
    const gh = integrations.github;
    const message = gh.message ? <p data-github-message="" className="text-xs text-[var(--danger)]">{gh.message}</p> : null;
    const page = (target: Extract<FeatureAction, { kind: 'integrations.githubOpen' }>['target']): FeatureAction => ({ kind: 'integrations.githubOpen', target });

    if (gh.status === 'signing-in' && gh.device) {
        const code = gh.device.userCode;
        return (
            <div data-integrations="" data-github-status="signing-in" className="flex flex-col gap-3 text-sm">
                <p>Enter this code on GitHub’s page — it opened in your browser:</p>
                <div className="flex items-center gap-3">
                    <span data-github-code={code} className="select-all rounded-md border border-[var(--border-1)] px-3 py-1.5 font-mono text-2xl tracking-widest">{code}</span>
                    <Button type="button" data-action="github-copy-code" variant="ghost" size="sm" onClick={() => { void codeCopy.copy(code); }}>{copyWords(codeCopy.state, 'Copy')}</Button>
                    <CopyAnnounce state={codeCopy.state} />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <ActButton type="button" data-action="github-open-device" size="sm" ask={page({ page: 'device' })} onAction={onAction}>Open GitHub again</ActButton>
                    <span className="font-mono text-xs text-[var(--fg-3)]">{gh.device.verificationUri}</span>
                </div>
                <p className="text-[var(--fg-3)]">Waiting for GitHub — this changes by itself once you approve Genie AOS there.</p>
                <div><ActButton type="button" data-action="github-cancel" variant="ghost" size="sm" ask={{ kind: 'integrations.githubCancelSignIn' }} onAction={onAction}>Cancel</ActButton></div>
                {message}
            </div>
        );
    }

    if (gh.status === 'signed-out' || gh.user === null) {
        return (
            <div data-integrations="" data-github-status="signed-out" className="flex flex-col gap-2 text-sm">
                <p className="text-[var(--fg-3)]">One click: GitHub shows a code, you approve the Genie AOS app in your browser, and Genie reads where it is installed. No token to paste.</p>
                {/* No keyring: nothing could keep the GitHub sign-in either — the same card, in its place. */}
                {integrations.keyringNotice ? <p data-keyring-notice="" role="status" className="text-xs text-[var(--fg-2)]">{integrations.keyringNotice}</p> : null}
                {integrations.keyring ? <KeyringCard keyring={integrations.keyring} onAction={onAction} /> : <div><ActButton type="button" data-action="github-sign-in" size="sm" ask={{ kind: 'integrations.githubSignIn' }} onAction={onAction}>Sign in with GitHub</ActButton></div>}
                {message}
                {githubCapabilityList(gh.capabilities)}
            </div>
        );
    }

    const expired = gh.status === 'expired';
    return (
        <div data-integrations="" data-github-status={gh.status} className="flex flex-col gap-3 text-sm">
            <div className="flex items-center gap-2">
                <Avatar size="sm" fallback={gh.user.login.slice(0, 2).toUpperCase()} alt={gh.user.login} />
                <span className="flex-1">Signed in as <strong>{gh.user.login}</strong>{gh.user.name ? <span className="text-[var(--fg-3)]"> {gh.user.name}</span> : null}</span>
                <ActButton type="button" data-action="github-refresh" variant="ghost" size="sm" disabled={gh.checking} ask={{ kind: 'integrations.githubRefresh' }} onAction={onAction}>{gh.checking ? 'Checking…' : 'Check again'}</ActButton>
                <ActButton type="button" data-action="github-sign-out" variant="ghost" size="sm" ask={{ kind: 'integrations.githubSignOut' }} onAction={onAction}>Sign out</ActButton>
            </div>
            {message}
            {expired ? <div><ActButton type="button" data-action="github-sign-in" size="sm" ask={{ kind: 'integrations.githubSignIn' }} onAction={onAction}>Sign in again</ActButton></div> : (
                <>
                    <div className="flex flex-col gap-2">
                        <div className="flex items-center gap-2">
                            <h3 className="flex-1 text-xs font-semibold uppercase tracking-wide text-[var(--fg-4)]">Where the Genie AOS app is installed</h3>
                            <ActButton type="button" data-action="github-install" size="sm" ask={page({ page: 'install' })} onAction={onAction}>Install on more repositories</ActButton>
                        </div>
                        {gh.installations === null ? (
                            <div data-github-installations="reading"><Skeletons rows={2} /></div>
                        ) : gh.installations.length === 0 ? (
                            <p data-github-installations="0" className="text-[var(--fg-3)]">The app is not installed on any account yet. Install it on the accounts and repositories Genie should reach.</p>
                        ) : (
                            <ul data-github-installations={gh.installations.length} className="flex flex-col divide-y divide-[var(--border-1)] rounded-md border border-[var(--border-1)]">
                                {gh.installations.map((i) => (
                                    <li key={i.id} data-github-installation={i.account} className="flex flex-col gap-1.5 px-3 py-2">
                                        <div className="flex items-center gap-2">
                                            <strong className="flex-1">{i.account}</strong>
                                            <Badge variant="soft" size="sm" color="zinc">{i.isOrg ? 'Organization' : 'Personal'}</Badge>
                                            <ActButton type="button" data-action={`github-configure-${i.id}`} variant="ghost" size="xs" ask={page({ page: 'installation', installationId: i.id })} onAction={onAction}>Configure</ActButton>
                                        </div>
                                        <span className="text-xs text-[var(--fg-3)]">{i.selection === 'all' ? `All repositories${i.repoCount !== null ? ` (${i.repoCount})` : ''}` : `${i.repoCount ?? i.repos?.length ?? 0} selected ${(i.repoCount ?? i.repos?.length ?? 0) === 1 ? 'repository' : 'repositories'}`}</span>
                                        {i.repos && i.repos.length > 0 ? <span className="font-mono text-xs">{i.repos.join(', ')}</span> : null}
                                        <div className="flex flex-wrap gap-1">
                                            {Object.entries(i.permissions).map(([name, level]) => (
                                                <span key={name} data-github-permission={`${name}:${level}`}><Badge variant="soft" size="sm">{`${name.replace(/_/g, ' ')}: ${level}`}</Badge></span>
                                            ))}
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                    {githubCapabilityList(gh.capabilities)}
                    <p className="text-xs text-[var(--fg-3)]">Sign out forgets the sign-in on this machine. To revoke Genie AOS from your GitHub account entirely, <ActButton type="button" data-action="github-open-authorizations" variant="ghost" size="xs" ask={page({ page: 'authorizations' })} onAction={onAction}>open GitHub’s authorized apps</ActButton>.</p>
                </>
            )}
        </div>
    );
}

/** What GitHub's permissions let Genie do, each enabled or saying why not (core/github.ts githubCapabilities). */
function githubCapabilityList(rows: readonly GithubCapability[]) {
    return (
        <div className="flex flex-col gap-1">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--fg-4)]">What Genie can do with GitHub</h3>
            <ul className="flex flex-col gap-1">
                {rows.map((r) => (
                    <li key={r.id} data-github-capability={r.id} data-enabled={r.enabled ? 'true' : 'false'} className="flex items-baseline gap-2">
                        <Badge variant="soft" size="sm" color={r.enabled ? 'emerald' : 'amber'}>{r.enabled ? 'yes' : 'not yet'}</Badge>
                        <span className={r.enabled ? '' : 'text-[var(--fg-3)]'}>{r.label}</span>
                        {r.note ? <span className="text-xs text-[var(--fg-3)]">{r.note}</span> : null}
                    </li>
                ))}
            </ul>
        </div>
    );
}

/** Upgrade the host this window drives (its owner only): the button, or where an upgrade in flight has got to. */
function HostUpgradeRow({ host, upgrade, onUpgradeHost }: { host: string; upgrade: HostUpgradeStep | null; onUpgradeHost: () => void }) {
    const upgrading = upgrade !== null && upgrade.kind !== 'up-to-date' && upgrade.kind !== 'done' && upgrade.kind !== 'failed' && upgrade.kind !== 'lost';
    return (
        <div data-remote-host-upgrade="" className="flex flex-wrap items-center gap-3 text-sm">
            {upgrade ? <span data-host-upgrade={upgrade.kind} className="text-xs text-[var(--fg-3)]">{upgradeWords(upgrade, host)}</span> : null}
            {upgrading ? null : <Button size="xs" type="button" data-action="upgrade-host" className="rounded-lg border border-[var(--border-1)] px-2.5 py-1 text-[13px]" onClick={onUpgradeHost}>Upgrade {host}</Button>}
        </div>
    );
}

/**
 * TAILSCALE (Tynn #821; Genie 1's tailscale.status / install / up): remote access runs over the tailnet, so where Tailscale
 * stands, and the one action that moves it on. Main reads Tailscale again when this row opens and when its window regains
 * focus, and keeps reading on its own while Tailscale is not connected (Tynn #749): installed or signed in from Tailscale's
 * own window, the row moves on without a relaunch. While Genie's Install is under way it is the same button, busy and
 * disabled: nothing moves, and a second click opens no second installer (Tynn #748).
 */
function TailscaleRow({ tailscale, outcome, onAction, button }: { tailscale: NonNullable<RemoteSection['tailscale']>; outcome: string | null; onAction: SurfaceProps['onAction']; button: string }) {
    const askRead = useRef(onAction);
    askRead.current = onAction;
    useEffect(() => {
        const read = (): void => { askRead.current({ kind: 'tailscale.refresh' }); };
        read();
        window.addEventListener('focus', read);
        return () => window.removeEventListener('focus', read);
    }, []);
    const installing = tailscale.installing === true;
    const tailnetName = tailscale.self?.dnsName || tailscale.self?.hostname;
    return (
        <div data-tailscale={tailscale.state} className="flex flex-wrap items-center gap-3 text-sm">
            <span className="font-medium">Tailscale</span>
            {tailscale.state === 'running' ? (
                <>
                    {tailnetName ? <span>Connected as <span className="font-mono">{tailnetName}</span></span> : <span>Connected</span>}
                    <span className="text-xs text-[var(--fg-3)]">{tailscale.peers.length} {tailscale.peers.length === 1 ? 'device' : 'devices'} on your tailnet</span>
                </>
            ) : (
                <>
                    <span className="text-[var(--fg-2)]">{tailscale.remedy?.message ?? (tailscale.state === 'needs-login' ? 'This machine is not on your tailnet yet.' : 'Tailscale is not ready.')}</span>
                    {tailscale.remedy?.command ? <code className="basis-full rounded-md bg-[var(--bg-2)] px-2 py-1 font-mono text-xs">{tailscale.remedy.command}</code> : null}
                    {tailscale.state === 'absent' ? <Button size="xs" type="button" data-action="tailscale-install" data-busy={installing ? 'true' : undefined} loading={installing} disabled={installing} className={button} onClick={() => onAction({ kind: 'tailscale.install' })}>Install Tailscale</Button> : null}
                    {tailscale.state === 'needs-login' ? <ActButton size="xs" type="button" data-action="tailscale-up" className={button} ask={{ kind: 'tailscale.up' }} onAction={onAction}>Connect</ActButton> : null}
                </>
            )}
            {outcome ? <span data-tailscale-outcome="" className="basis-full text-xs text-[var(--fg-3)]">{outcome}</span> : null}
        </div>
    );
}

/**
 * THE WINDOWS FIREWALL ROW (Tynn #685; the owner: "If it's already allowed I should see that it is already allowed and I
 * should have a button for clearing that rule"). It draws main's reading of Genie's rule from Windows:
 *  - there and letting the port in: "Allowed", with what Windows reports, and Remove;
 *  - there but not letting it in (turned off, blocking, another port): why, Allow to put it right, and Remove;
 *  - there, in words Genie cannot read: its lines as Windows printed them, and Remove;
 *  - absent, unreadable or not read yet: Allow (offer the fix rather than hide a missing rule).
 * Allow is offered only while Remote access is on (there is nothing to let in otherwise); the rule and Remove are shown
 * whatever the switch says, because the rule outlives it.
 */
function FirewallRow({ rule, enabled, outcome, onAction, button }: { rule: FirewallRuleView | null; enabled: boolean; outcome: string | null; onAction: SurfaceProps['onAction']; button: string }) {
    // What Windows has NOW: ask main to read again when the page opens and when its window regains focus (Tynn #685).
    // Main debounces the read, so this never spawns netsh in a burst. Once per mount, not per snapshot.
    const askRead = useRef(onAction);
    askRead.current = onAction;
    useEffect(() => {
        const read = (): void => { askRead.current({ kind: 'remote.readFirewall' }); };
        read();
        window.addEventListener('focus', read);
        return () => window.removeEventListener('focus', read);
    }, []);
    const present = rule?.state === 'present' ? rule : null;
    const state = !present ? (rule?.state === 'absent' ? 'absent' : rule?.state === 'unknown' ? 'unknown' : 'unread')
        : present.covers === true ? 'allowed' : present.covers === false ? 'not-allowing' : 'present';
    const allowButton = <ActButton size="xs" type="button" icon="shield-check" data-action="remote-firewall" className={button} ask={{ kind: 'remote.allowFirewall' }} onAction={onAction}>Allow through Windows Firewall</ActButton>;
    const removeButton = <ActButton size="xs" type="button" icon="trash-2" data-action="remote-firewall-remove" className={button} ask={{ kind: 'remote.removeFirewall' }} onAction={onAction}>Remove</ActButton>;
    const reported = (r: FirewallRuleFacts): string => [
        `${r.protocol ?? ''} ${r.localPort ?? ''}`.trim(),
        r.remoteIp ? `from ${r.remoteIp}` : '',
        r.profiles ? `profiles ${r.profiles}` : '',
    ].filter(Boolean).join(', ');
    const why = (r: FirewallRuleFacts, port: number): string =>
        r.enabled === false ? 'it is turned off'
            : r.allow === false ? 'it blocks the port'
            : r.inbound === false ? 'it is for outgoing traffic'
            : r.protocol !== null && r.protocol !== 'TCP' && r.protocol !== 'Any' ? `it is for ${r.protocol}, not TCP`
            : r.localPort !== null ? `it lets in ${r.localPort}, and remote access uses ${port}` : 'Windows does not say';
    return (
        <div data-firewall-rule={state} className="flex flex-wrap items-center gap-3 text-sm">
            <span className="font-medium">Windows Firewall</span>
            {state === 'allowed' && present ? (
                <>
                    <span className="flex items-center gap-1.5 text-[var(--success)]"><Icon name="shield-check" size="sm" />Allowed through Windows Firewall</span>
                    <span data-firewall-reported="" className="font-mono text-xs text-[var(--fg-3)]">{present.rules.map(reported).join('; ')}</span>
                    {removeButton}
                </>
            ) : state === 'not-allowing' && present ? (
                <>
                    <span className="text-[var(--warning)]">{`Genie’s rule does not let remote access in: ${present.rules.map((r) => why(r, present.port)).join('; ')}.`}</span>
                    <span data-firewall-reported="" className="font-mono text-xs text-[var(--fg-3)]">{present.rules.map(reported).join('; ')}</span>
                    {enabled ? allowButton : null}
                    {removeButton}
                </>
            ) : state === 'present' && present ? (
                <>
                    <span>Windows has Genie’s rule:</span>
                    <span data-firewall-reported="" className="font-mono text-xs text-[var(--fg-3)]">{present.rules.map((r) => r.fields.map((f) => `${f.label} ${f.value}`).join(' · ')).join('; ')}</span>
                    {enabled ? allowButton : null}
                    {removeButton}
                </>
            ) : (
                <>
                    {state === 'absent' ? <span className="text-[var(--fg-2)]">No rule lets remote access through yet.</span> : null}
                    {rule?.state === 'unknown' ? <span className="text-[var(--fg-2)]">{`Windows Firewall could not be read: ${rule.reason}`}</span> : null}
                    {enabled ? allowButton : null}
                </>
            )}
            {outcome ? <span data-firewall-outcome="" className="basis-full text-xs text-[var(--fg-3)]">{outcome}</span> : null}
        </div>
    );
}

/**
 * REMOTE ACCESS (§6.8) — the PIN this screen shows, the paired devices (Revoke each), who is connected
 * and who is driving, the lock as one button. No transport → the section says devices cannot connect. Sharing is a Tynn
 * link, made from a workspace's Share (ShareWorkspaceModal); the old local share link here was removed (audit M-d).
 */
/** When the relay link was lost (Tynn #940): the time today, or the day and time when it was earlier. */
function sinceWords(since: number, now: number = Date.now()): string {
    const at = new Date(since);
    const time = at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return at.toDateString() === new Date(now).toDateString() ? time : `${momentDay(at.getTime())} ${time}`;
}

/** Locked at Tynn (Tynn #1351), said where a device would be paired. What undoes it is on Tynn; what this machine needs to hear of it is here. */
function MachineLockedNotice({ lock, removed, tooOld, onNavigate }: { lock: MachineLockView; removed: boolean; tooOld: boolean; onNavigate: (route: string) => void }) {
    const button = (label: string, route: string, action: string) => <Button size="sm" variant="ghost" className="border border-[var(--border-2)]" data-action={action} onClick={() => onNavigate(route)}>{label}</Button>;
    const state = tooOld ? 'too-old' : lock.signedOut ? 'signed-out' : removed ? 'removed' : 'locked';
    const next = {
        'too-old': 'Update Genie first: Tynn no longer answers this version, so an unlock there is not heard here.',
        'signed-out': 'Sign in to Tynn to unlock it.',
        removed: 'It is not on Tynn any more, so it cannot be unlocked there. Add it again under Who has access.',
        locked: `You unlock it on ${lock.tynn}.`,
    }[state];
    return (
        <Card padding="none" data-machine-locked={state} style={{ borderColor: 'var(--warning)' }} className="flex flex-wrap items-center gap-3 px-3.5 py-3">
            <Icon name="lock" size="sm" className="text-[var(--warning)]" />
            <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold">This computer is locked</p>
                <p className="text-xs text-[var(--fg-3)]">No device can connect to it or pair with it. {next}</p>
                {state === 'locked' ? <LockAskLine tynn={lock.tynn} /> : null}
            </div>
            {state === 'locked' ? <Button size="sm" variant="ghost" className="border border-[var(--border-2)]" icon="external-link" href={lock.url} target="_blank" rel="noreferrer" data-action="machine-unlock">Unlock on {lock.tynn}</Button>
                : state === 'signed-out' ? button('Sign in to Tynn', 'genie://settings/tynn', 'machine-lock-sign-in')
                : state === 'removed' ? button('Who has access', 'genie://settings/access', 'machine-lock-access') : null}
        </Card>
    );
}

export function RemoteAccess({ remote, workspaces, onAction, onNavigate = () => {}, connect, now = Date.now() }: { onNavigate?: ((route: string) => void) | undefined; remote: FeatureData['remote']; workspaces: readonly { id: string; path: string; name?: string | undefined }[]; onAction: SurfaceProps['onAction']; connect?: RemoteConnectProps | undefined; now?: number | undefined }) {
    const button = 'rounded-lg border border-[var(--border-1)] px-2.5 py-1 text-[13px]';
    // The QR carries the PAGE a phone opens (§6.8), with the PIN in its hash — a socket URL is nothing a phone can scan into.
    const pairUrl = mobilePageUrl(remote?.url ?? null) ?? remote?.url ?? '';
    // Genie too old for Tynn (Tynn #1106): the Tynn row says update Genie, never "not registered" or "not reachable".
    const tynnTooOld = useContext(TynnTooOldContext);
    return (
        <section data-remote className="flex flex-col gap-3 border-t border-[var(--border-1)] px-5 py-3">
            <h2 className="text-sm font-semibold">Remote access</h2>
            {/* THIS MACHINE'S OWN, OR THE HOST THIS WINDOW DRIVES (Tynn #640; the owner: "that is for settings on the host I am
                connected to"). Connecting to other machines is the title bar's host picker alone (Genie 1's HostsButton); a
                connected window's Disconnect is its host badge's. Upgrading the host this window drives is about that host. */}
            {connect?.state?.connected === true && connect.state.host && hostUpdatesFromHere(connect.state) && connect.onUpgradeHost ? (
                <HostUpgradeRow host={connect.state.host} upgrade={connect.upgrade ?? null} onUpgradeHost={connect.onUpgradeHost} />
            ) : null}
            {remote === null && connect?.state?.connected === true && connect.state.host ? (
                // A host with no window open sends no Remote access of its own yet (#1231): said, never a skeleton for ever.
                <p data-remote-host-settings="unavailable" className="text-xs text-[var(--fg-3)]">{`Open Genie on ${connect.state.host} to see its settings.`}</p>
            ) : remote === null ? (
                <Skeletons rows={3} />
            ) : (
                <>
                    {/* THE SWITCH (Tynn #820; the owner: "Off by default", as Genie 1 had it): off, nothing listens. It is ALSO what
                        makes this machine reachable through the Tynn relay (main.ts relayAfterSwitch), so it says Tynn first. */}
                    {remote.alwaysOn ? (
                        // A machine nobody sits at (Tynn #1567): no switch, for turned off there nobody could turn it on again.
                        <p data-remote-always-on="" className="text-sm">{remote.machineLock ? `Remote access is always on here, but nothing can reach ${remote.host} while it is locked.`
                            : tynnTooOld.tooOld ? `Remote access is always on here, but ${remote.host} cannot be reached through Tynn until Genie is updated.`
                            : `Remote access is always on here: ${remote.host} runs in the cloud and is only reached through Tynn. It cannot be turned off.`}</p>
                    ) : <div data-remote-enabled={remote.enabled ? 'true' : 'false'} className="flex flex-wrap items-center gap-3 text-sm">
                        <HostChoice {...pressOfSetting('remote_access')} value={remote.enabled} run={(value) => onAction({ kind: 'settings.set', key: 'remote_access', value })}>{(at) => <Switch checked={remote.enabled} disabled={at.busy} onCheckedChange={at.change} aria-label="Let your other machines reach this Genie" />}</HostChoice>
                        <span>{remote.enabled && remote.machineLock ? `Remote access is on, but nothing can reach ${remote.host} while it is locked.` : remote.enabled
                            // Too old for Tynn (Tynn #1106): the relay is off until Genie is updated; the tailnet is not Tynn's.
                            ? tynnTooOld.tooOld ? `Remote access is on, but your other machines cannot reach ${remote.host} through Tynn until Genie is updated. Devices on your tailnet still can.` : `Your other machines can reach ${remote.host} through Tynn, and devices on your tailnet.`
                            : `Remote access is off: your other machines cannot reach ${remote.host} through Tynn or your tailnet.`}</span>
                        {remote.enabled ? <ActButton size="xs" type="button" data-action="remote-restart" className={button} ask={{ kind: 'remote.restart' }} onAction={onAction}>Restart</ActButton> : null}
                    </div>}
                    {/* WINDOWS FIREWALL (Tynn #685): whether Genie's rule is there, as Windows reports it; Remove when it is. */}
                    {remote.firewall && !remote.alwaysOn ? <FirewallRow rule={remote.firewallRule ?? null} enabled={remote.enabled} outcome={remote.firewallOutcome ?? null} onAction={onAction} button={button} /> : null}
                    {/* TAILSCALE (Tynn #821; Genie 1's tailscale.status / install / up): remote access runs over the tailnet, so
                        where Tailscale stands, and the one action that moves it on. */}
                    {remote.tailscale && !remote.alwaysOn ? <TailscaleRow tailscale={remote.tailscale} outcome={remote.tailscaleOutcome ?? null} onAction={onAction} button={button} /> : null}
                    {/* THE TYNN NETWORK (Tynn #836): this machine registered with Tynn as a workstation — what a share, the
                        relay and the Tynn workstations list stand on — or why it is not. */}
                    {remote.tynnWorkstation ? (
                        <div data-tynn-workstation={remote.tynnWorkstation.registered ? 'registered' : 'unregistered'} className="flex flex-wrap items-center gap-3 text-sm">
                            <span className="font-medium">Tynn</span>
                            {tynnTooOld.tooOld ? (
                                <TynnTooOldNotice tooOld={tynnTooOld.tooOld} updates={tynnTooOld.updates} compact />
                            ) : remote.tynnWorkstation.registered ? (
                                <>
                                    <span>This machine is registered with <span className="font-mono">{remote.tynnWorkstation.host.replace(/^https?:\/\//, '')}</span> as workstation <span className="font-mono text-xs">{remote.tynnWorkstation.workstationId}</span></span>
                                    {/* Reachable over the Tynn relay (Tynn #838), or why not — Tynn's own words. */}
                                    {remote.tynnWorkstation.relay && !remote.machineLock ? (
                                        <span data-tynn-relay={remote.tynnWorkstation.relay.state} className="basis-full text-xs text-[var(--fg-3)]">
                                            {remote.tynnWorkstation.relay.state === 'reachable' ? `Reachable through the Tynn relay (${remote.tynnWorkstation.relay.relay.replace(/^wss?:\/\//, '')}).`
                                                : remote.tynnWorkstation.relay.state === 'reconnecting' ? <>Reconnecting to the Tynn relay since <time dateTime={new Date(remote.tynnWorkstation.relay.since).toISOString()}>{sinceWords(remote.tynnWorkstation.relay.since, now)}</time>: {remote.tynnWorkstation.relay.reason}.</>
                                                : remote.tynnWorkstation.relay.state === 'unavailable' ? `Not reachable through Tynn: ${remote.tynnWorkstation.relay.reason}`
                                                : remote.tynnWorkstation.relay.state === 'connecting' || remote.alwaysOn ? 'Connecting to the Tynn relay…'
                                                : 'Turn on remote access to be reachable through Tynn.'}
                                        </span>
                                    ) : null}
                                </>
                            ) : (
                                <span className="text-[var(--fg-2)]">Not registered: {remote.tynnWorkstation.reason}.</span>
                            )}
                        </div>
                    ) : null}
                    {remote.machineLock ? <MachineLockedNotice lock={remote.machineLock} removed={remote.tynnWorkstation?.registered === false && remote.tynnWorkstation.removed === true} tooOld={tynnTooOld.tooOld !== null} onNavigate={onNavigate} /> : null}
                    {!remote.enabled || remote.machineLock || (remote.alwaysOn && remote.url === null) ? null : remote.url === null ? (
                        <p className="text-sm text-[var(--fg-3)]">Nothing is listening on {remote.host}, so devices cannot connect yet: {remote.unavailable ?? 'no reason reported'}. The in-app surfaces are unaffected.</p>
                    ) : remote.devicesUnread ? null : (
                        // Pair a device: the phone's app first, then the PIN; the address the phone keeps (Tynn #750, #752, #751).
                        <PairGuide remote={{ ...remote, url: remote.url }} pairUrl={pairUrl} now={now} onAction={onAction} button={button} />
                    )}
                    {remote.neverLocks && !remote.locked ? null : <div data-remote-lock="" className="flex items-center gap-3 text-sm">
                        <ActButton size="xs" type="button" className={button} ask={{ kind: remote.locked ? 'remote.unlock' : 'remote.lock' }} onAction={onAction}>{remote.locked ? 'Allow changes' : 'Block changes'}</ActButton>
                        <span className="text-xs text-[var(--fg-3)]">{remote.locked ? 'Changes from other machines are refused until you allow them again; they can still look.' : 'Refuses changes from other machines until you allow them again; they can still look.'}</span>
                    </div>}
                    {/* No device pairs with one that is only reached through Tynn. */}
                    {remote.alwaysOn && remote.devices.length === 0 && !remote.devicesUnread ? null : <div>
                        <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--fg-4)]">Paired devices</h3>
                        {remote.devicesUnread ? (
                            <div data-devices-unread="" className="flex flex-wrap items-center gap-3 text-sm">
                                <p className="min-w-56 flex-1 text-[var(--fg-2)] [overflow-wrap:anywhere]">{devicesUnreadWords(remote.host, remote.devicesUnread)} Until that is put right, no paired device can connect and none can be paired. Nothing in the list is changed.</p>
                                <ActButton size="xs" type="button" data-action="read-devices" className={button} ask={{ kind: 'remote.readDevices' }} onAction={onAction}>Try again</ActButton>
                            </div>
                        ) : remote.devices.length === 0 ? <p className="text-sm text-[var(--fg-3)]">No device has paired with {remote.host}.</p> : (
                            <ul className="divide-y divide-[var(--border-1)]">
                                {remote.devices.map((d) => {
                                    // Close to the end of its 90 days (q_8c07b142): the Settings row's yellow !, here on the device itself,
                                    // with Re-pair. Connecting from the device renews it on its own.
                                    const soon = isExpiringSoon(d.expiresAt, now);
                                    const expiry = deviceExpiryText(d.label, d.expiresAt);
                                    return (
                                        <li key={d.id} data-device={d.id} className="flex items-center gap-3 py-1.5 text-sm">
                                            <span className="font-medium">{d.label}</span>
                                            {soon ? (
                                                <Tooltip content={expiry} placement="top" className="max-w-sm">
                                                    <span data-device-expiry-alert="" role="img" aria-label={expiry} className="px-1 text-[14px] font-bold leading-none text-[var(--warning)]">!</span>
                                                </Tooltip>
                                            ) : null}
                                            <span className="text-xs text-[var(--fg-4)]" title={`Paired ${new Date(d.pairedAt).toLocaleString()}, last seen ${new Date(d.lastSeenAt).toLocaleString()}`}>Paired {agoText(Date.parse(d.pairedAt), now)} · seen {agoText(Date.parse(d.lastSeenAt), now)}</span>
                                            {soon ? <ActButton size="xs" type="button" data-action="repair-device" className={`ml-auto ${button}`} ask={{ kind: 'remote.issuePin', replaces: d.id }} onAction={onAction}>Re-pair</ActButton> : null}
                                            <ActButton size="xs" type="button" className={`${soon ? '' : 'ml-auto '}${button}`} ask={{ kind: 'remote.revokeDevice', deviceId: d.id }} onAction={onAction}>Revoke</ActButton>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </div>}
                    <div>
                        <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--fg-4)]">Connected now</h3>
                        {remote.connections.length === 0 ? <p className="text-sm text-[var(--fg-3)]">Nobody is connected.</p> : (
                            <ul className="divide-y divide-[var(--border-1)]">
                                {remote.connections.map((c) => (
                                    <li key={c.id} data-connection={c.id} className="flex items-center gap-3 py-1.5 text-sm">
                                        <span className="font-medium">{c.label}</span>
                                        <Badge variant="soft" size="sm">{c.isOwner ? 'owner' : `shared: ${c.workspaceId === null ? c.workspaceId : workspaceLabel(workspaces, c.workspaceId)}`}</Badge>
                                        {c.driving ? <Badge variant="soft" size="sm">driving</Badge> : null}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </>
            )}
        </section>
    );
}

/** The box the main-process WebContentsView sits over. Reports its rect on mount and resize; a zero rect on unmount. */
function BrowserBox({ url, onBounds }: { url: string | null; onBounds: (b: { x: number; y: number; width: number; height: number }) => void }) {
    const ref = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
        const el = ref.current;
        if (!el || typeof ResizeObserver === 'undefined') return;
        const report = () => { const r = el.getBoundingClientRect(); onBounds({ x: r.x, y: r.y, width: r.width, height: r.height }); };
        report();
        const ro = new ResizeObserver(report);
        ro.observe(el);
        window.addEventListener('resize', report);
        return () => { ro.disconnect(); window.removeEventListener('resize', report); onBounds({ x: 0, y: 0, width: 0, height: 0 }); };
    }, [onBounds]);
    return <div ref={ref} data-browser-view data-browser-url={url ?? undefined} data-route-encoded={browserRoute.format({ ...(url ? { url } : {}) })} className="min-h-0 flex-1" />;
}

const chromeButton = 'shrink-0 rounded-md p-1.5 text-[var(--fg-2)] hover:bg-[var(--bg-1)] disabled:opacity-40 disabled:hover:bg-transparent';

function BrowserAddress({ url, site, onVisit }: { url: string; site: boolean; onVisit: (address: string) => void }) {
    const address = useAddress(url);
    return (
        <form className="ml-1.5 flex-1" onSubmit={(e) => { e.preventDefault(); address.opened(); onVisit(address.value); }}>
            <Input name="url" type="url" data-browser-address {...address.props} placeholder="site.gen or localhost:3000" leading={site ? <Icon name="lock" size="xs" /> : <Icon name="globe" size="xs" />} />
        </form>
    );
}

export function BrowserSurface({ data, onAction, onBrowserBounds }: SurfaceProps) {
    const { url, routes, canGoBack, canGoForward, handedOff } = data.browser;
    const nav = url ? classifyNavigation(url, routes) : null;
    // That machine's browser goes where its person says (Tynn #1265): nothing of it to read here.
    if (useOnlyLook() !== null) return <div data-surface="browser" className="flex h-full items-center justify-center"><OnlyLookLine /></div>;
    return (
        <div data-surface="browser" className="flex h-full min-h-0 flex-col">
            <div data-view-header="" className="flex h-14 shrink-0 items-center gap-1.5 border-b border-[var(--border-1)] px-5">
                <ActButton size="xs" labelClassName="contents" type="button" data-browser-nav="back" aria-label="Back" title="Back" disabled={!canGoBack} ask={{ kind: 'browser.back' }} onAction={onAction} className={chromeButton}>
                    <Icon name="chevron-left" size="xs" />
                </ActButton>
                <ActButton size="xs" labelClassName="contents" type="button" data-browser-nav="forward" aria-label="Forward" title="Forward" disabled={!canGoForward} ask={{ kind: 'browser.forward' }} onAction={onAction} className={chromeButton}>
                    <Icon name="chevron-right" size="xs" />
                </ActButton>
                <ActButton size="xs" labelClassName="contents" type="button" data-browser-nav="reload" aria-label="Reload" title="Reload" disabled={url === null} ask={{ kind: 'browser.reload' }} onAction={onAction} className={chromeButton}>
                    <Icon name="rotate-cw" size="xs" />
                </ActButton>
                {/* It shows the page the view reports (a link, a redirect, back), and keeps what is being typed. */}
                <BrowserAddress url={url ?? ''} site={nav?.kind === 'site'} onVisit={(address) => onAction({ kind: 'browser.navigate', url: address })} />
                {nav?.kind === 'site' ? <Badge variant="soft" size="sm" color="emerald">{nav.host}</Badge> : null}
                {nav?.kind === 'no-site' ? <Badge variant="soft" size="sm" color="amber">no site at {nav.host}</Badge> : null}
                {nav?.kind === 'refused' ? <Badge variant="soft" size="sm" color="red">{nav.reason}</Badge> : null}
                {/* Dev sites only (Tynn #741): an address off them opened in the person's browser; the pane stayed put. */}
                {handedOff ? <span data-browser-handed-off="" role="status"><Badge variant="soft" size="sm">{handedOff} opened in your browser</Badge></span> : null}
            </div>
            {/* This machine's sites, each opened at its own https origin. */}
            {routes.length > 0 ? (
                <div data-browser-sites className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-[var(--border-1)] px-5 py-1.5">
                    {routes.map((r) => (
                        <ActButton size="xs"
                            key={r.host}
                            type="button"
                            data-browser-site={r.host}
                            aria-current={nav?.kind === 'site' && nav.host === r.host ? 'page' : undefined}
                            ask={{ kind: 'browser.navigate', url: `https://${r.host}/` }} onAction={onAction}
                            className={`rounded-md px-2 py-0.5 font-mono text-[12px] hover:bg-[var(--bg-1)] ${nav?.kind === 'site' && nav.host === r.host ? 'bg-[var(--bg-1)] text-[var(--fg-1)]' : 'text-[var(--fg-2)]'}`}
                        >
                            {r.host}
                        </ActButton>
                    ))}
                </div>
            ) : null}
            {/* The page itself is a WebContentsView owned by the main process, positioned over this box. */}
            <BrowserBox url={url} onBounds={onBrowserBounds ?? NO_BOUNDS} />
        </div>
    );
}
