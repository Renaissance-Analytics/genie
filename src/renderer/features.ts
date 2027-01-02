import type { MachineLockView } from '../core/machine-lock.js';
import type { GenieMailSection } from '../core/genie-mail-inbox.js';
import type { MailShow } from '../core/genie-mail-keep.js';
import type { SystemUpdateOffer } from '../core/pacman.js';
import type { TailscaleStatus } from '../main/tailscale-cli.js';
import type { KeyringView } from '../main/linux-keyring.js';
import type { IssueWatchPanelView } from '../core/issue-watch.js';
import type { StorageView, TrashApproval } from '../core/workspace-storage.js';
import type { KeepRule, KeptView } from '../core/kept-files.js';
import type { AgentFilesReport } from '../core/agent-files-health.js';
import type { FlowForm, KnowledgeForm, Problem, ServiceForm, SiteForm, SiteFormDefaults } from '../core/forms.js';
import type { DockerView } from '../core/docker-keeper.js';
import type { ServiceInstance } from '../core/services.js';
import type { ToolStatus } from '../core/toolchain.js';
import type { ComposerView } from '../core/php-composer.js';
import type { KeptPatch } from '../core/patch-line.js';
import type { RepairFinding } from '../core/toolchain-repair.js';
import type { DeckItem } from '../core/deck.js';
import type { QuestionImage, QuestionImageDraft } from '../core/question-images.js';
import type { DeckItemRef } from '../core/deck-answer-wire.js';
import type { GenRoute } from '../core/gen-router.js';
import type { MemoryClass, Scope } from '../main/knowledge-store.js';
import type { Hit } from '../main/knowledge-store.js';
import type { FlowRecord } from '../main/flow-store.js';
import type { SiteInfo } from '../main/site-manager.js';
import type { GoVersionsView } from '../main/go-versions.js';
import type { PythonVersionsView } from '../main/python-versions.js';
import type { DotnetVersionsView } from '../main/dotnet-versions.js';
import type { RustVersionsView } from '../main/rust-versions.js';
import type { RubyVersionsView } from '../main/ruby-versions.js';
import type { JavaVersionsView } from '../main/java-versions.js';
import type { PlaywrightBrowsersView } from '../main/playwright-browsers.js';
import type { NodeVersionsView } from '../main/node-versions.js';
import type { PhpVersionsView } from '../main/php-versions.js';
import type { SiteProcessLog } from '../main/hosting-actions.js';
import type { FrontDoorStatus } from '../main/compose.js';
import type { PairRequest } from '../core/pair-confirm.js';
import type { PinEnded } from '../core/remote.js';
import type { DriveMode } from '../core/connected-here.js';
import type { SyncResult } from '../core/integrations.js';
import type { GithubView } from '../core/github.js';
import type { PluginEntry } from '../main/plugin-host.js';
import type { Device } from '../main/remote-devices.js';

export type { FrontDoorStatus };
import type { HostedProcess } from '../main/process-book.js';
import type { RestartPolicy } from '../main/process-supervisor.js';
import type { InboxMessage } from '../main/inbox-store.js';
import type { AskedRecord } from '../main/attention-store.js';
import type { ThreadSummary } from '../core/inbox-threads.js';

/**
 * The AgentInbox (beta.33 item 19): the person's unread mail, who can be written to, the person's own conversation
 * (`recent`, an observed agent's chat), every thread (core/inbox-threads.ts), and the mail agents have not collected.
 * `thread` and `servedAttachment` are in the ANSWER to the action that asked for them only — never in a pushed snapshot.
 */
export interface InboxSection {
    readonly unread: readonly InboxMessage[];
    readonly peers: readonly { address: string; agentId?: string | undefined; name: string; reachable: boolean }[];
    readonly recent: readonly InboxMessage[];
    readonly threads?: readonly ThreadSummary[] | undefined;
    /** Why the mail cannot be opened now (Tynn #1257): it is empty for that reason and no other. Absent = it is open. */
    readonly closed?: string | undefined;
    /** Mail every agent has not collected (Genie 1's lag badge). */
    readonly uncollected?: number | undefined;
    readonly thread?: InboxThreadView | null | undefined;
    readonly servedAttachment?: { id: string; name: string; base64: string } | null | undefined;
    /** A thread search's answer: the newest hits (at most INBOX_SEARCH_MAX) and how many there are. */
    readonly search?: InboxSearchResult | null | undefined;
    /** A decided question's record, or `record: null` when none is kept. */
    readonly question?: { id: string; record: AskedRecord | null } | null | undefined;
}

/** One thread's history as the `inbox.thread` action answers it: the newest `limit`, and whether older ones exist. */
export interface InboxThreadView {
    readonly key: string;
    readonly messages: readonly InboxMessage[];
    readonly more: boolean;
    readonly limit: number;
    /** The message the thread was opened on (a chat's mail row), when it was. */
    readonly focus: string | null;
    /** Newer mail exists after the window (it was asked `fromSeq`/`beforeSeq`, or the buffer's newest end was trimmed). */
    readonly newer?: boolean | undefined;
}

/** A thread search, answered host-side over the thread's stored mail: newest hits first. */
export interface InboxSearchResult {
    readonly key: string;
    readonly query: string;
    readonly hits: readonly InboxMessage[];
    /** Every match, including those past the hits served. */
    readonly total: number;
}

/**
 * WHAT THE FEATURE SURFACES RENDER FROM — the renderer's view of the stores, crossed over the
 * bridge. Every section is `null` until the bridge has answered, and the §5 rule holds: `null`
 * means "not asked yet" and draws a skeleton; `[]` means "asked, and there is nothing" and draws
 * the invitation. The two are different claims and never collapse into one.
 */

/** An Add-a-site form open in the Hosting surface: defaults read from the repo, problems from the last refused submit. */
export interface SiteAdding {
    readonly workspaceId: string;
    readonly repoPath: string;
    readonly defaults: SiteFormDefaults;
    readonly problems: readonly Problem[];
    /** The PHP versions Genie manages here, newest first — the form's PHP version choices (php sites; empty = PATH PHP only). */
    readonly phpVersions?: readonly string[];
}

/** An Edit-a-site form open in the Hosting surface: the site as it is declared now, problems from the last refused save. */
export interface SiteEditing {
    readonly siteId: string;
    readonly host: string;
    readonly defaults: SiteForm;
    readonly problems: readonly Problem[];
    /** The PHP versions Genie manages here, as Add offers them — so an Edit shows the site's pin and never drops it. */
    readonly phpVersions?: readonly string[];
}

/** A site row: the site, and the end of each of its processes' output (the supervisor's tail — there after a crash). */
/** A process's whole kept log, opened by its Log button (Tynn #860). */
export type ProcessLogOpen = import('../core/output-tail.js').ProcessLog & { readonly processId: string };

export type HostedSite = SiteInfo & { readonly logs?: readonly SiteProcessLog[] };

/** What the canvas's save did (genie#1204): stored — disarmed if it changed what an armed flow does — or refused, on the nodes. */
export type FlowSaved =
    | { readonly ok: true; readonly flowId: string; readonly disarmed: boolean }
    | { readonly ok: false; readonly problems: readonly import('../core/flow-canvas.js').FlowProblem[] };

/** An Add-a-flow form open in the Flows surface. */
export interface FlowAdding {
    readonly defaults: FlowForm;
    readonly problems: readonly Problem[];
    /** Set when the form EDITS this flow (flows.save), absent when it adds one (flows.create). */
    readonly flowId?: string;
}

/** An Add-an-engine form open in the Services tab. `consent` is the driver's answer when the image is not here: the person pulls it, or cancels. */
export interface ServiceAdding {
    readonly workspaceId: string;
    readonly defaults: ServiceForm;
    readonly problems: readonly Problem[];
    readonly consent: { image: string; note: string; form: ServiceForm } | null;
}

/**
 * Docker's state for the container, `docker-not-running` when Docker itself is not there to ask, or `unknown` when Genie
 * could not ask it (Tynn #922: the spawn host lost, a timeout); neither is ever read as `absent`. `reading`: something changed since
 * Docker answered last, and its next answer is not here yet (Tynn #1629).
 */
export type ServiceStatus = 'running' | 'exited' | 'absent' | 'unknown' | 'docker-not-running' | 'reading';

/** The end of one engine's own output, as `docker logs --tail` gave it when the person asked (H6). */
export interface ServiceLogs {
    readonly serviceId: string;
    readonly text: string;
    /** How many lines were asked of Docker (bounded): fewer came back if the engine has written fewer. */
    readonly tail: number;
}

/** One engine instance with its status as Docker reported it on this snapshot — never remembered. */
export interface ServiceView {
    readonly instance: ServiceInstance;
    readonly status: ServiceStatus;
    /** With `docker-not-running`: Docker's own reason (the daemon is down, or not installed); with `unknown`: why it could not be asked. */
    readonly note?: string;
    /** With `reading`: what it was before. */
    readonly before?: ServiceStatus;
}

/** An Add-a-memory form open in the Knowledge surface. */
export interface KnowledgeAdding {
    readonly defaults: KnowledgeForm;
    readonly problems: readonly Problem[];
}

/** What the last add did: the node, and every `[[wikilink]]` that did not resolve, with why. */
export interface KnowledgeAdded {
    readonly id: string;
    readonly title: string;
    readonly unresolved: readonly { ref: string; reason: 'ambiguous' | 'missing' }[];
}

/** Remote access (§6.8) as the host sees it. Sharing is a Tynn link (tynn-share-links.ts), not part of this section. */
/**
 * ONE RULE AS WINDOWS REPORTED IT (main/remote-firewall.ts `parseShowRule`, Tynn #685). `fields` is every line netsh printed
 * for the rule, label and value in Windows' own words and order. The named facts are read from English labels only; on a
 * Windows in another language they are `null` (never guessed), and `fields` still says everything.
 */
export interface FirewallRuleFacts {
    readonly fields: readonly { readonly label: string; readonly value: string }[];
    readonly enabled: boolean | null;
    readonly inbound: boolean | null;
    readonly allow: boolean | null;
    readonly protocol: string | null;
    readonly localPort: string | null;
    readonly remoteIp: string | null;
    readonly profiles: string | null;
}

/**
 * Genie's firewall rule on this machine: `present` with each rule by that name and whether one lets remote access's `port`
 * in (`covers`; `null` = Windows answered in words Genie cannot read), `absent`, or `unknown` with the reason in words.
 */
export type FirewallRuleView =
    | { readonly state: 'present'; readonly port: number; readonly covers: boolean | null; readonly rules: readonly FirewallRuleFacts[] }
    | { readonly state: 'absent' }
    | { readonly state: 'unknown'; readonly reason: string };

export interface RemoteSection {
    readonly host: string;
    readonly url: string | null;
    /** Why `url` is null, in the listener's own words; `null` while something listens. */
    readonly unavailable: string | null;
    readonly locked: boolean;
    /** A cloud machine: Genie never locks it, and offers no Lock (Tynn #1323); absent = it can be locked. */
    readonly neverLocks?: boolean | undefined;
    /** A cloud workstation: remote access is on there and cannot be turned off (Tynn #1567); absent = the switch decides. */
    readonly alwaysOn?: boolean | undefined;
    /** This machine is locked at Tynn (Tynn #1351): no device can pair or connect; absent = it is not. */
    readonly machineLock?: MachineLockView | undefined;
    /** genie-host can ask Tynn about it at once (Tynn #1355); absent from an older one, which this window then never asks. */
    readonly asksLock?: boolean | undefined;
    /** `replaces`: the paired device it is for (Tynn #1547); absent = a new one, or an older host. */
    readonly pin: { code: string; expiresAt: number; replaces?: string | undefined } | null;
    /** Why the last PIN went without pairing (Tynn #751): the desktop says so and offers a new one. */
    readonly pinEnded?: PinEnded | null | undefined;
    /** Why the list of paired devices cannot be read now (Tynn #1733); absent = it is known. */
    readonly devicesUnread?: string | undefined;
    readonly devices: readonly Device[];
    /** "Pair this device?" waiting for Allow on this screen (q_8c07b142); for a remote window only a cloud workstation's, and only its owner's (Tynn #1117). */
    readonly pairRequests?: readonly PairRequest[] | undefined;
    readonly connections: readonly { id: string; label: string; isOwner: boolean; workspaceId: string | null; driving: boolean; /** Absent = its link carries no agent mail (Tynn #1268). */ agentMail?: boolean }[];
    /** The `remote_access` switch (Tynn #820): off = nothing listens, whatever Tailscale says. */
    readonly enabled: boolean;
    /** Windows: the firewall rule can be added here (Genie 1's allowFirewall). */
    readonly firewall: boolean;
    /** Windows: Genie's firewall rule as main last read it from Windows (Tynn #685); absent/`null` = not read yet. */
    readonly firewallRule?: FirewallRuleView | null | undefined;
    /** What the last Allow or Remove through the firewall did, in words; absent = not tried. */
    readonly firewallOutcome?: string | null | undefined;
    /** Where Tailscale stands on this machine (main/tailscale-cli.ts, Tynn #821); absent/`null` = not read yet. */
    readonly tailscale?: TailscaleStatus | null | undefined;
    /** What the last Connect or Install did, in words; absent = not tried. */
    readonly tailscaleOutcome?: string | null | undefined;
    /** This machine on the Tynn network (main/workstation-identity.ts, Tynn #836); absent/`null` = not read yet. */
    readonly tynnWorkstation?: TynnWorkstationState | null | undefined;
}

/** This machine on the Tynn relay as a host (main/tynn-network.ts, Tynn #838). */
export type TynnRelayState =
    | { readonly state: 'off' }
    | { readonly state: 'connecting' }
    | { readonly state: 'reachable'; readonly relay: string }
    /** The link was up and was lost at `since` (epoch ms), for `reason`; it is being redialled (Tynn #940). */
    | { readonly state: 'reconnecting'; readonly since: number; readonly reason: string }
    | { readonly state: 'unavailable'; readonly reason: string };

/** Whether this machine is registered with Tynn as a workstation, and with which Tynn; or why not. */
export type TynnWorkstationState =
    | { readonly registered: true; readonly host: string; readonly workstationId: string; readonly relay?: TynnRelayState | undefined; /** People on its list who are not let in yet (Tynn #1117); absent = nobody, or not read yet. */ readonly notLetIn?: number | undefined }
    /** `removed`: taken off Tynn, and not put back by itself (Tynn #1293). */
    | { readonly registered: false; readonly reason: string; readonly removed?: true | undefined; /** Being added again, or that failed (Tynn #1790). */ readonly adding?: 'browser' | 'now' | 'failed' | undefined; /** The sign-in for it was not taken. */ readonly addingSaid?: string | undefined; /** Tynn was not reached; `proxy` where the computer's own proxy setting is why. */ readonly unreached?: { readonly proxy: string | null } | undefined };

/** §6.9 as the Settings surface sees it. `lastSync` is the most recent config sync's four results. */
export interface IntegrationsSection {
    readonly tynnSignedIn: boolean;
    /** This Genie's Tynn account: where, who (null signed out), the sign-in link kept on screen, and Tynn's last word. */
    readonly tynn: { readonly host: string; readonly user: { readonly name: string; readonly email: string } | null; readonly signInUrl: string | null; readonly message: string | null;
        /** Genie too old for Tynn (Tynn #1106): Tynn answered 426. Absent from an older host. */
        readonly tooOld?: import('../core/tynn-too-old.js').TynnTooOld | null;
        /** Tynn ended this sign-in, nobody signed out (Tynn #1587): which one, so that it is said until it is closed. Absent: it did not. */
        readonly ended?: string };
    /** GitHub as this Genie's sign-in read it from GitHub (main/github-account.ts): never the token. */
    readonly github: GithubView;
    /** Always empty; an older window reads it as a list (Tynn #1635). */
    readonly gated: readonly never[];
    readonly lastSync: { workspaceId: string; results: readonly SyncResult[] } | null;
    /** Genie's own MCP server (§6.9): where it listens, and whether a real server/discover answered at boot (§6.4). */
    readonly mcp: { url: string | null; verified: { ok: true; versions: readonly string[] } | { ok: false; reason: string } | null; tools?: readonly import('../core/mcp-tool-summaries.js').McpToolRow[];
        /** Why it does not serve, so no agent starts (Tynn #1230). Absent from an older host; `null` = it serves, or is only starting. */
        problem?: import('../core/genie-mcp-wait.js').McpProblem | null };
    /** What the sync last did to each workspace's agent files: current, upgraded, or failed (absent before the first sync). */
    readonly agentFiles?: readonly AgentFilesReport[];
    /** Linux with no keyring: the card (main/linux-keyring.ts), null when the keyring is fine or off Linux. */
    readonly keyring?: KeyringView | null;
    /** What an unlock set going, said on screen — the Genie browser restarting (Tynn story #388); null/absent = nothing. */
    readonly keyringNotice?: string | null;
}

/** §6.7 as Settings sees it: every plugin folder with its state and reason, and whether developer mode admits unsigned ones. */
import type { PluginPanelView } from './components/PluginPane.js';
import type { ClaimingEditor } from '../core/plugin-editors.js';

export interface PluginsSection {
    readonly dir: string;
    /** ADF B5: "Turn off publisher checks" is on: unsigned packages run, Unverified. */
    readonly publisherChecksOff: boolean;
    readonly entries: readonly PluginEntry[];
    /** The panels ENABLED plugins contribute (§6.7), with their plugin's name — what `+plugin` offers. */
    readonly panels: readonly PluginPanelView[];
    /** The editors ENABLED plugins declare (beta.33 item 14): a file whose type one claims opens in it, in the file panel. */
    readonly editors?: readonly ClaimingEditor[];
}

/** How a MISSING tool would be installed here — the exact command, shown before anything runs — or why it cannot be. */
export type InstallPreview = { readonly label: string; readonly elevated: boolean } | { readonly refused: string };

/**
 * The Toolchain surface. `tools`/`checkedAt` are the scan; the rest appear only once there is something to say: how each
 * missing tool would be installed, what is running right now (`busy`), the last Check and repair's findings with each
 * one's measured result, an update that needs the person's go-ahead (`warning`), and the last action's outcome.
 */
/**
 * A toolchain action that was REFUSED (the update guard naming who is busy, consent missing) or ran and did not take
 * (an install that still does not answer, an update the re-probe shows unchanged), with the reason verbatim. It is
 * drawn on the row it was for — a PHP version's in PHP versions — and cleared by the next action for that row.
 */
export interface ToolchainRefusal {
    readonly tool: string;
    /** A Genie-managed PHP version's action (install/remove PHP x.y.z); absent for a tool row. */
    readonly version?: string;
    readonly reason: string;
    /** A failed update (genie#1306): the version its Retry tries again (`''`: the tool's own update, no version). */
    readonly retry?: string;
    /** Tynn #785: refused only because the system is behind; the card offers "Update system, then install". */
    readonly systemUpdate?: SystemUpdateOffer;
    /** The refused install was this version's Update (Tynn #1237): a retry is too. */
    readonly replaces?: string;
}

/** One row's state in a "Check for updates" run (Tynn #714). `failed` carries its reason. */
export type ToolCheckState =
    | { readonly state: 'waiting' | 'checking' | 'up-to-date' | 'update-available' }
    | { readonly state: 'failed'; readonly reason: string };

/** A "Check for updates" run: each tool checked one at a time, each row's own state. Absent = no run has been shown. */
export interface ToolchainCheckRun {
    readonly running: boolean;
    readonly rows: Readonly<Record<string, ToolCheckState>>;
}

export interface ToolchainSection {
    readonly tools: readonly ToolStatus[];
    readonly checkedAt: number | null;
    readonly installs?: Readonly<Record<string, InstallPreview>>;
    readonly busy?: string;
    readonly findings?: readonly RepairFinding[];
    readonly repairedAt?: number;
    /** An update that needs the go-ahead: what it walks into. `version`: the version it was for (genie#1306). */
    readonly warning?: { readonly tool: string; readonly version?: string; readonly reason: string; readonly affected: readonly string[] };
    /** An update running now (genie#1306): its row shows the step, and its buttons are off. */
    readonly updating?: { readonly tool: string; readonly version?: string; readonly step: string };
    /** Every tool being worked on now, whoever asked (Tynn #1369): only its own card is off. Absent = an older Genie, which does one at a time. */
    readonly running?: readonly { readonly tool: string; readonly version?: string; readonly step: string; /** The press it is, as `atWork` lists it. */ readonly work?: { readonly action: string; readonly of: string }; /** For how long, in ms, when the host said this: no time of day, so two computers need not agree on one. */ readonly ran?: number }[];
    /** The last update that took: its row says so, with the version now answering. */
    readonly updated?: { readonly tool: string; readonly version: string };
    readonly result?: string;
    /** The last or current "Check for updates" run (Tynn #714). */
    readonly checkRun?: ToolchainCheckRun;
    /** Each refused or failed action, one per row, until that row's next action. Absent when there is none. */
    readonly refusals?: readonly ToolchainRefusal[];
    /** Why an older patch of a line is still installed beside the newer one, by `<lang>:<version>` (Tynn #1237). */
    readonly kept?: Readonly<Record<string, KeptPatch>>;
    /** T4: Genie-managed PHP versions (with the sites pinned to each), the PATH PHP, and what can be installed. */
    readonly php?: PhpVersionsView;
    /** Genie's own Node versions, the PATH node, and what can be installed. */
    readonly node?: NodeVersionsView;
    /** Genie's own Go versions, the PATH go, and what can be installed. */
    readonly go?: GoVersionsView;
    /** Genie's own Python versions (Windows; TC4a), the PATH python, and what can be installed — or why not here. */
    readonly python?: PythonVersionsView;
    /** Genie's own .NET SDKs (TC6a), the dotnet on PATH, and what can be installed. */
    readonly dotnet?: DotnetVersionsView;
    /** Genie's own Rust versions (TC6b), the rustc on PATH, and what can be installed — or why not here. */
    readonly rust?: RustVersionsView;
    /** Genie's own Ruby versions (TC6c), the ruby on PATH, and what can be installed — or why not here. */
    readonly ruby?: RubyVersionsView;
    /** Genie's own Java (TC6d, Temurin), the java on PATH, and each LTS line's release here — or why not. */
    readonly java?: JavaVersionsView;
    /** Genie's one Playwright browser install, shared by every workspace and worktree (Tynn #604). */
    readonly playwright?: PlaywrightBrowsersView;
    /** Each language's default version (`null` = the system's own), read from Genie's `current/<lang>` links. */
    readonly defaults?: Readonly<Record<'node' | 'go' | 'php' | 'python' | 'dotnet' | 'rust' | 'ruby' | 'java', string | null>>;
    /** The machine's own PATH: whether Genie's defaults are on it, where, and exactly what would change (plan TC3b). */
    readonly machinePath?: { readonly applied: boolean; readonly where: readonly string[]; readonly entries: readonly string[]; readonly targets: readonly string[]; readonly missing?: readonly string[] };
    /** Genie's own Composer, the other copies, and the old aliases that go past it (Tynn #1396). */
    readonly composer?: ComposerView;
}

export interface FeatureData {
    /**
     * Main's number for this snapshot, taken when it was started (genie#1393). Absent from a host on an older Genie. The
     * window keeps the newest one ({@link newestSnapshot}): a push and a click's answer race.
     */
    readonly seq?: number;
    readonly knowledge: { hits: readonly Hit[] | null; query: string; adding: KnowledgeAdding | null; lastAdd: KnowledgeAdded | null };
    /**
     * `saved`: what the canvas's last `flows.saveGraph` did (genie#1204) — served in the answer to that action only, never
     * in a pushed snapshot: the flow it saved (and whether the save disarmed it), or the problems, each on its node.
     */
    readonly flows: { flows: readonly FlowRecord[]; adding: FlowAdding | null; saved?: FlowSaved | null; toolKinds?: readonly import('@particle-academy/fancy-flow/engine').NodeKindDefinition[] } | null;
    /** Workspaces waiting for the person's yes. Absent = none. */
    readonly trust?: readonly TrustStepView[];
    /** Workspaces without the person's yes where something waits for it: changes inside the repositories in there, a push to a folder. Absent = none. */
    readonly leavingOut?: readonly { readonly workspaceId: string; readonly what: readonly import('../core/withheld.js').Withheld[]; readonly runs?: readonly import('../core/withheld.js').GitRunsAt[] }[];
    readonly hosting: { sites: readonly HostedSite[]; processes: readonly HostedProcess[]; adding: SiteAdding | null; editing?: SiteEditing | null; frontDoor: FrontDoorStatus; /** What the hosting was started without (genie-host's launch inputs), each with its reason. */ problems?: readonly string[]; /** Tynn #860: the process log the person opened. */ processLog?: ProcessLogOpen | null } | null;
    /** `logs`: the one engine log the person opened, or null/absent when none is open. */
    readonly services: { instances: readonly ServiceView[]; /** Docker being started, or why it is down (Tynn #1156, core/docker-keeper.ts); absent = it answers, or nothing has needed it. */ docker?: DockerView | null; adding: ServiceAdding | null; logs?: ServiceLogs | null; updating?: { serviceId: string; image: string; note: string; dependents: readonly string[] } | null } | null;
    readonly toolchain: ToolchainSection | null;
    readonly inbox: InboxSection | null;
    /** `values` null = this window has none; with `waiting` the host has not answered yet, without it they cannot be read (Tynn #1715). */
    readonly settings: { values: Readonly<Record<string, boolean | string>> | null; waiting?: true };
    /** The Genie Browser: the page it shows (each .gen site at its own https origin), this machine's sites, and its history. */
    readonly browser: { url: string | null; routes: readonly GenRoute[]; canGoBack: boolean; canGoForward: boolean; /** The host the last address off the dev sites opened in the person's browser for (Tynn #741). */ handedOff?: string | null };
    readonly remote: RemoteSection | null;
    readonly integrations: IntegrationsSection | null;
    readonly plugins: PluginsSection | null;
    /** IssueWatch's view per workspace id (Tynn #806), pushed by main; `null` until main reports. */
    readonly issueWatch: Readonly<Record<string, IssueWatchPanelView>> | null;
    /** Each workspace's Storage tab (Tynn #697), as main holds it; absent/`null` = this window cannot measure. */
    readonly storage?: Readonly<Record<string, StorageView>> | null;
    /** What is kept beside the agents' chats on the machine Genie runs on, and the limit (Tynn #1526); absent/`null` = it cannot be read here. */
    readonly kept?: KeptView | null;
    /** What's New for the running version, once (Tynn #762); `null`/absent = nothing to show. */
    readonly whatsNew?: import('../core/whats-new.js').WhatsNew | null;
    /** The running version (Tynn #763: the header shows it); absent/`null` = not known yet. */
    readonly version?: string | null;
    /** GENIE MAIL, the sidebar Inbox (Tynn #1135): Mailpit's unread count; `list`/`message`/`pictures` answer `mail.list`/`mail.read`/`mail.pictures`. Absent/`null` = no Genie Mail here. */
    readonly mail?: GenieMailSection | null;
    /** What the host is doing with all of this now, whoever asked (Tynn #1285). Absent = an older Genie, or a viewer who may not change it. */
    readonly atWork?: readonly import('../core/at-work.js').AtWork[];
}

/**
 * The snapshot the window should show (genie#1393): the NEWER of the two by main's number. A push and a click's answer
 * race, and the one that lands last is not always the one built last; showing it left a running site reading
 * `starting` until something else pushed. One without a number (a remote host on an older Genie) is taken as it comes.
 */
export function newestSnapshot(current: FeatureData, next: FeatureData): FeatureData {
    if (current.seq === undefined || next.seq === undefined) return next;
    return next.seq >= current.seq ? next : current;
}

/**
 * The snapshot after an action's answer. One that carries the mail alone (Tynn #1447) brings its count and nothing else, and only
 * when it is newer than what the window has. The window keeps its own number: a push started before it still brings the rest.
 * One that carries the AgentInbox alone (Tynn #1458) is for who asked, and changes nothing here. A whole one is taken when it is the
 * newer: these reads do not take turns, so it may come after a newer one.
 */
export function withAnswer(current: FeatureData, answer: FeatureData): FeatureData {
    if ('settings' in answer) return newestSnapshot(current, answer);
    const { mail, seq } = answer as Pick<FeatureData, 'mail' | 'seq'>;
    if (!mail || (seq !== undefined && current.seq !== undefined && seq < current.seq)) return current;
    const { list: _list, message: _message, pictures: _pictures, source: _source, file: _file, whose: _whose, ...section } = mail;
    return { ...current, mail: section };
}

/** What the window shows stays, its number does not: the host started again and counts from its own start (Tynn #1459). */
export function forgetNumber(current: FeatureData): FeatureData {
    if (current.seq === undefined) return current;
    const { seq: _before, ...rest } = current;
    return rest;
}

/**
 * The window now drives ANOTHER host: what of the previous host's snapshot is kept until the new host's first one lands.
 * Another host numbers its snapshots from its own start, so this one's number is forgotten and the new host's first is taken.
 * Its settings are forgotten too (Tynn #527): they are THAT host's — the Primary workspace is a path on its disk, and a
 * picker opened before the new host's first snapshot started there.
 */
export function forgetHost(current: FeatureData): FeatureData {
    const { atWork: _itsWork, ...rest } = forgetNumber(current);
    return { ...rest, settings: { values: null, waiting: true } };
}

/** The same host over a new link, asked for what it has now: settings that could not be read are waited for again (Tynn #1768). */
export function askedAgain(current: FeatureData): FeatureData {
    const now = forgetNumber(current);
    return now.settings.values === null ? { ...now, settings: { values: null, waiting: true } } : now;
}

/** The host was asked and has no answer to give: what waited for its settings waits no longer (Tynn #1715). */
export function settingsUnread(current: FeatureData): FeatureData {
    return current.settings.waiting ? { ...current, settings: { values: null } } : current;
}

/**
 * WHETHER A CARD THAT COMES NOW WAITS (Tynn #1715): Do Not Disturb is on, or this window cannot know yet, as just after a reload, where
 * the items can be there before the settings. Settings that cannot be read hold nothing: an approval is not hidden on a guess.
 */
export function cardsWait(settings: FeatureData['settings']): boolean {
    return settings.waiting === true || settings.values?.do_not_disturb === true;
}

/** What a feature action came to, for a control that shows its progress (renderer/site-actions.ts). */
export type ActOutcome = { readonly ok: true; /** The form it was sent from is still open: the host has something to say about it. */ readonly stays?: boolean } | { readonly ok: false; readonly reason: string };

/** A form the host did not take as it was: it comes back open, with its problems, or with a question. */
export function formStaysOpen(action: FeatureAction, answer: FeatureData): boolean {
    switch (action.kind) {
        case 'hosting.createSite': return Boolean(answer.hosting?.adding);
        case 'hosting.updateSite': return Boolean(answer.hosting?.editing);
        case 'services.create': return Boolean(answer.services?.adding);
        default: return false;
    }
}

/** A workspace not trusted yet: what would run, for the person to say yes to. */
export interface TrustStepView {
    readonly workspaceId: string;
    readonly changed: boolean;
    readonly list: {
        readonly sites: readonly { readonly key: string; readonly fingerprint: string; readonly runs: string; readonly folder: string; readonly npmScript: string | null }[];
        readonly hooks: readonly { readonly file: string; readonly event: string; readonly command: string }[];
        readonly servers: readonly { readonly file: string; readonly name: string; readonly command: string }[];
        readonly gitKeys: readonly { readonly key: string; readonly value: string }[];
        readonly approvals: readonly string[];
        /** The folders whose git settings could not be read, `.` for the workspace's own. Absent = none. */
        readonly unread?: readonly string[];
        /** The flows and processes a clone's files would create, with what they would run (Tynn #756, PR9b). Absent = none. */
        readonly flows?: readonly { readonly file: string; readonly commands: readonly string[] }[];
        readonly processes?: readonly { readonly file: string; readonly commands: readonly string[] }[];
    };
}

/** First paint: nothing has been asked yet. */
export const EMPTY_FEATURES: FeatureData = {
    knowledge: { hits: null, query: '', adding: null, lastAdd: null },
    flows: null,
    hosting: null,
    services: null,
    toolchain: null,
    inbox: null,
    settings: { values: null },
    browser: { url: null, routes: [], canGoBack: false, canGoForward: false },
    remote: null,
    integrations: null,
    plugins: null,
    issueWatch: null,
};

/** The actions a feature surface can ask the main process for. Each is a request, never a mutation of renderer state. */
export type FeatureAction =
    /** THE SIDEBAR INBOX (Tynn #1135): what Genie's hosted Mailpit caught, newest first, `show`'s alone (Tynn #1431); one message (Mailpit marks it read). */
    | { kind: 'mail.list'; limit?: number; show?: MailShow; alone?: true }
    | { kind: 'mail.read'; id: string; alone?: true }
    /** The person asked for this mail's remote pictures (Tynn #1247): the addresses it names; answered in `mail.pictures`. */
    | { kind: 'mail.pictures'; id: string; urls: readonly string[]; alone?: true }
    /** Emptying it (Tynn #1431): every mail by workspace; delete exactly these, for good; mark read what is unread now of `show`'s. Answered in `mail.whose` / `mail.done`, with `show`'s list. */
    | { kind: 'mail.whose'; alone?: true }
    /** A mail as it was sent, and one of its files or itself as a file, piece by piece (Tynn #498). */
    | { kind: 'mail.source'; id: string; alone?: true }
    | { kind: 'mail.file'; id: string; part: string | null; from: number; alone?: true }
    | { kind: 'mail.delete'; ids: readonly string[]; show?: MailShow }
    | { kind: 'mail.readAll'; show?: MailShow }
    /** The Inbox's own button (Tynn #1242): start a Genie Mail the person stopped, or try its set-up again. */
    | { kind: 'mail.setUp' }
    /** The GitHub panel's Refresh: Tynn reads this workspace's repos now. */
    | { kind: 'issueWatch.refresh'; workspaceId: string }
    /** STORAGE (Tynn #697): measure a workspace; move one item to its .trash; put one back; empty .trash with the person's approval. Ids only, never paths. */
    | { kind: 'storage.measure'; workspaceId: string }
    | { kind: 'storage.trash'; workspaceId: string; itemId: string }
    | { kind: 'storage.restore'; workspaceId: string; trashId: string }
    /** The one-click clean-up: the host moves only those of these ids that a fresh measure still suggests. */
    | { kind: 'storage.cleanUp'; workspaceId: string; itemIds: string[] }
    | { kind: 'storage.emptyTrash'; workspaceId: string; approval: TrashApproval }
    /** SETTINGS, STORAGE (Tynn #1526): measure; count what a limit would remove; put that question away; set it and remove just that; no limit. */
    | { kind: 'kept.measure' }
    | { kind: 'kept.plan'; rule: KeepRule }
    | { kind: 'kept.forget' }
    | { kind: 'kept.confirm'; planId: string }
    | { kind: 'kept.everything' }
    /** One repo's IssueWatch switch in Tynn (watch it; include a fork's upstream) — one field at a time. */
    | { kind: 'issueWatch.setRepo'; workspaceId: string; owner: string; repo: string; enabled?: boolean; includeUpstream?: boolean }
    | { kind: 'whatsNew.show' }
    /** "Leave safe mode" (Tynn #386): genie-host's leave. Starts nothing; automatic behaviour is back on. */
    | { kind: 'safeMode.leave' }
    // The reopened-window notice (Tynn #386): forget it, or stop every agent (the person's choice, after a second hang).
    | { kind: 'hangNotice.dismiss' }
    | { kind: 'rendererNotice.dismiss' }
    | { kind: 'hangNotice.stopAll' }
    /** `seen`: under the launcher, the build of each part that was shown (Tynn #1075). */
    | { kind: 'whatsNew.close'; version: string; seen?: import('../core/whats-new.js').PartBuilds }
    | { kind: 'knowledge.search'; query: string }
    | { kind: 'knowledge.openAdd'; workspaceId?: string }
    | { kind: 'knowledge.cancelForm' }
    /** The Add-a-memory form, submitted as the USER. Validated in main; the add's unresolved links are reported back. */
    | { kind: 'knowledge.create'; form: KnowledgeForm }
    | { kind: 'flows.arm'; flowId: string }
    | { kind: 'flows.disarm'; flowId: string }
    | { kind: 'flows.remove'; flowId: string }
    /** The person's Run now: one run of the flow, armed or not; its outcome lands in the flow's run history. */
    | { kind: 'flows.runNow'; flowId: string }
    /** The person's Stop on a running flow (Tynn #833): its run ends now, recorded stopped by you. */
    | { kind: 'flows.stop'; flowId: string }
    /** Resume now for a run paused at its agent's provider limit (Tynn #749): the limit's hold is lifted at once. */
    | { kind: 'flows.resumeLimit'; flowId: string }
    | { kind: 'flows.add'; workspaceId: string }
    | { kind: 'flows.cancelForm' }
    /** The Add-a-flow form, submitted as the USER (so `armed` is honoured). */
    | { kind: 'flows.create'; form: FlowForm }
    /** Open the form on an existing flow; save it in place (genie#1204). */
    | { kind: 'flows.edit'; flowId: string }
    | { kind: 'flows.save'; flowId: string; form: FlowForm }
    /** THE CANVAS (genie#1204): open a flow, or a new one in a workspace, in the flow editor's own window. */
    | { kind: 'flows.openEditor'; flowId: string; /** Tynn #860: open on this run's review (its index in `runs`). */ run?: number }
    | { kind: 'flows.newFlow'; workspaceId: string }
    /** The canvas's Save, as the USER: create (`flowId` absent, always disarmed) or update in place. Answered in `flows.saved`. */
    | { kind: 'flows.saveGraph'; flowId?: string; workspaceId: string; name: string; document: unknown }
    | { kind: 'hosting.addSite'; workspaceId: string; repoPath: string }
    | { kind: 'hosting.cancelForm' }
    /** The Add-a-site form, submitted. Validated in main; a refusal names every problem. */
    | { kind: 'hosting.createSite'; workspaceId: string; repoPath: string; form: SiteForm }
    /** One OS prompt: install Genie's local root so browsers accept https://<name>.gen. */
    | { kind: 'hosting.trustCertificate' }
    /** Try the hosts block again after a declined prompt. */
    | { kind: 'hosting.syncHosts' }
    /** Tynn #1103: the one setup "Open in your browser" runs (certificate trust + hosts file, one prompt), from Hosting's notice. */
    | { kind: 'hosting.setUpReach' }
    | { kind: 'hosting.retryFrontDoor' }
    | { kind: 'hosting.startSite'; siteId: string }
    | { kind: 'hosting.stopSite'; siteId: string }
    | { kind: 'hosting.removeSite'; siteId: string }
    /** Stopped and started again, as Start starts it; a remembered Stop is lifted. */
    | { kind: 'hosting.restartSite'; siteId: string }
    /** Open it in Genie's browser (the browser surface shows it). */
    | { kind: 'hosting.openSite'; siteId: string }
    /**
     * The site in the person's NORMAL browser (Tynn #1103): the #743 setup first when the certificate or the hosts entry is
     * still due (one prompt), then https://<name>.gen in this window's system browser. By id from a site row; by name from
     * a site panel's bar. `page`: where on the site the person is (Tynn #1763); an older host opens the site's first page.
     */
    | { kind: 'hosting.openInYourBrowser'; siteId: string; page?: string }
    | { kind: 'hosting.openInYourBrowser'; host: string; page?: string }
    /** Open the Edit form for a site, prefilled with how it is declared now. `hosting.cancelForm` closes it. */
    | { kind: 'hosting.editSite'; siteId: string }
    /** The Edit form, submitted: the Add form's validation, then written back to the workspace's project.json. */
    | { kind: 'hosting.updateSite'; siteId: string; form: SiteForm }
    | { kind: 'hosting.restartProcess'; processId: string }
    | { kind: 'hosting.stopProcess'; processId: string }
    /** Add a background process the person keeps (§6.6): started now, written down, brought back on launch. */
    | { kind: 'hosting.createProcess'; workspaceId: string; workspacePath: string; name: string; command: string; folder?: string; restart: RestartPolicy; schedule?: string }
    /** A scheduled task (genie#1204, Genie 1's Processes card): run it once now; enable or pause its schedule. */
    | { kind: 'hosting.runScheduledNow'; processId: string }
    | { kind: 'hosting.enableSchedule'; processId: string }
    | { kind: 'hosting.pauseSchedule'; processId: string }
    /** Start a kept process the person stopped; the start is written down too. */
    | { kind: 'hosting.startProcess'; processId: string }
    | { kind: 'hosting.removeProcess'; processId: string }
    /** Tynn #860: open a process's whole kept log (and a scheduled task's runs); it stays open until closed. */
    | { kind: 'hosting.openProcessLog'; processId: string }
    | { kind: 'hosting.closeProcessLog' }
    | { kind: 'services.add'; workspaceId: string }
    | { kind: 'services.cancelForm' }
    /** The Add-an-engine form, submitted. `consent: true` is the person's answer to the pull question. */
    | { kind: 'services.create'; form: ServiceForm; consent: boolean }
    /** The warning is on the row before this is sent (core/services.ts says it). */
    | { kind: 'services.setActive'; workspaceId: string; engine: string; version: string }
    /** This engine is the one of its kind the workspace uses (attaching a detached shared one again) — by id, never by version. */
    | { kind: 'services.use'; workspaceId: string; serviceId: string }
    /** This SHARED engine stops giving the workspace its env; its slice and data stay. */
    | { kind: 'services.detach'; workspaceId: string; serviceId: string }
    | { kind: 'services.start'; serviceId: string }
    /** The person's Start Docker (Tynn #1156): Genie opens it, whoever closed it. */
    | { kind: 'services.startDocker' }
    | { kind: 'services.stop'; serviceId: string }
    | { kind: 'services.update'; serviceId: string; consent?: boolean; confirmed?: boolean }
    | { kind: 'services.cancelUpdate' }
    /**
     * `deleteData` acts for `workspaceId` — the engine's sole data holder, which the row sends (core/service-tenancy.ts
     * `soleHolderOf`); main refuses it, naming them, while any OTHER workspace keeps data in the engine.
     */
    | { kind: 'services.remove'; serviceId: string; deleteData: boolean; workspaceId?: string }
    /** Read the end of an engine's output (`docker logs`, bounded); it stays open until `services.hideLogs`. */
    | { kind: 'services.logs'; serviceId: string; tail?: number }
    | { kind: 'services.hideLogs' }
    | { kind: 'toolchain.check'; force?: boolean }
    /** Tynn #714: re-check every installed tool one at a time (installs nothing), or only `tool` (Tynn #1241, a row's Check now); and stop it after the tool in flight. */
    | { kind: 'toolchain.checkUpdates'; tool?: string }
    | { kind: 'toolchain.stopCheck' }
    /** What waits for something else is not started (Tynn #1369), or what runs is ended: `action` and `of` as the host lists it (FeatureData.atWork). */
    | { kind: 'work.takeBack'; action: string; of: string }
    | { kind: 'work.end'; action: string; of: string }
    /** Tynn #984: which versions of this language there are, asked of its vendor again. */
    | { kind: 'toolchain.readVersions'; lang: 'php' | 'node' | 'go' | 'python' | 'dotnet' | 'rust' | 'ruby' | 'java' }
    /**
     * `confirmed`: the person read the warning (Docker's restart, what runs on the old PHP) and chose to go ahead. A
     * REFUSAL is never confirmable. `version` (genie#1306): the version the button names — a language's patch or another
     * line; absent = the tool's own update. `restart`: restart what ran on the old version afterwards (the default), or not.
     */
    /** `systemUpdate` (Tynn #785): the person confirmed updating the whole system first. */
    | { kind: 'toolchain.update'; tool: string; version?: string; confirmed?: boolean; restart?: boolean; systemUpdate?: boolean }
    /** Install a missing tool (or the Windows VC++ runtime). `consent` is the person's click on the command shown. */
    /** `systemUpdate` (Tynn #785): the person confirmed updating the whole system first. */
    | { kind: 'toolchain.install'; tool: string; consent: boolean; systemUpdate?: boolean }
    /** An agent CLI's row says Not signed in (Tynn #698): open the provider's own login, the same one the Agent view's Log in opens. */
    | { kind: 'toolchain.login'; tool: string }
    /** Docker on Linux reads Not running or No access (Tynn #970): enable and start it, and add the account to the docker group, under one password prompt. */
    | { kind: 'toolchain.startDocker' }
    /** A Broken agent CLI's one action (Tynn #698): Genie repairs it with the vendor's installer, step by step. */
    | { kind: 'toolchain.repairCli'; tool: string }
    | { kind: 'toolchain.repair' }
    /** Install one managed PHP version (windows.php.net, checksum-verified). `consent` is the person's click. Here and for every language: `replaces` = the click was that version's Update, and it goes once the new one serves (Tynn #1237). */
    | { kind: 'toolchain.installPhp'; version: string; consent: boolean; replaces?: string }
    /** Tynn #1066: install the Visual C++ runtime PHP `version`'s build needs (asks for administrator), then that PHP. */
    | { kind: 'toolchain.installVcRuntime'; version: string; replaces?: string }
    /** Remove a managed PHP version — refused while a site is pinned to it. */
    | { kind: 'toolchain.removePhp'; version: string }
    /** Install one Genie-managed Node version (nodejs.org, checksum-verified). `consent` is the person's click. */
    | { kind: 'toolchain.installNode'; version: string; consent: boolean; replaces?: string }
    | { kind: 'toolchain.removeNode'; version: string }
    /** Install one Genie-managed Go version (go.dev, checksum-verified). `consent` is the person's click. */
    | { kind: 'toolchain.installGo'; version: string; consent: boolean; replaces?: string }
    | { kind: 'toolchain.removeGo'; version: string }
    /** Install one Genie-managed Python version (python.org, checksum-verified). `consent` is the person's click. */
    | { kind: 'toolchain.installPython'; version: string; consent: boolean; replaces?: string }
    | { kind: 'toolchain.removePython'; version: string }
    /** Install one Genie-managed .NET SDK (Microsoft, sha512-verified). `consent` is the person's click. */
    | { kind: 'toolchain.installDotnet'; version: string; consent: boolean; replaces?: string }
    | { kind: 'toolchain.removeDotnet'; version: string }
    /** Install one Genie-managed Rust version (rustup as the downloader). `consent` is the person's click. */
    | { kind: 'toolchain.installRust'; version: string; consent: boolean; replaces?: string }
    | { kind: 'toolchain.removeRust'; version: string }
    /** Install one Genie-managed Ruby version (built from ruby-lang.org's source). `consent` is the person's click. */
    | { kind: 'toolchain.installRuby'; version: string; consent: boolean; replaces?: string }
    | { kind: 'toolchain.removeRuby'; version: string }
    /** Install one Genie-managed JDK (Temurin, sha256-verified). `consent` is the person's click. */
    | { kind: 'toolchain.installJava'; version: string; consent: boolean; replaces?: string }
    /** Install (or update to) a Playwright version's browsers into Genie's one folder; `version` null = the newest. `consent` is the person's click. */
    | { kind: 'toolchain.installPlaywright'; version: string | null; browsers?: readonly string[]; consent: boolean }
    | { kind: 'toolchain.removeJava'; version: string }
    /** Make a managed version a language's default, or `null` for the system's own (plan TC3a). */
    | { kind: 'toolchain.setDefault'; lang: 'node' | 'go' | 'php' | 'python' | 'dotnet' | 'rust' | 'ruby' | 'java'; version: string | null }
    /** Put Genie's defaults on the machine's own PATH (`apply`, with `consent`), or take them off (Undo). */
    | { kind: 'toolchain.machinePath'; apply: boolean; consent?: boolean }
    /** Take one old `alias composer=…` line out of a startup file; a copy of the file is kept (Tynn #1396). `consent` is the person's click. */
    | { kind: 'toolchain.composerAlias'; file: string; text: string; consent: boolean }
    /** An inline answer on a Deck item (the Deck resolves; core/deck-resolve.ts says what it means). */
    /** `note`: the person's words with the answer (beta.33 item 16), delivered to the asking agent. */
    /** `item`: the id it answers (core/deck-answer-wire.ts, Tynn #861); the host answers from its own record, never this copy. */
    | { kind: 'deck.answer'; item: DeckItemRef; optionId: string; note?: string }
    /**
     * A multi-part question answered IN PLACE (§4.5): one array of labels per question and one note per question (a note
     * alone answers its question). `note` is the overall note — '' from the form, which no longer shows one.
     */
    // `images` (Tynn #1105): bytes pasted into a question's note, each under the question it belongs to. The bridge stages
    // them and the host takes them from that staging only (remote-host.ts #materialize; deck-answer.ts checks them).
    | { kind: 'deck.answerForm'; item: DeckItemRef; selections: string[][]; notes: string[]; note: string; images?: readonly QuestionImageDraft[] | readonly QuestionImage[] }
    /**
     * Dismiss an agent's question WITHOUT an answer (Deck or question window): it leaves both, and the agent is told —
     * with the person's notes, one per question as the form holds them ('' where none; absent = no notes).
     */
    | { kind: 'deck.dismiss'; item: DeckItem; notes?: string[] }
    /** "Dismiss all stale": exactly the questions the person SAW marked stale; main dismisses those still stale. */
    | { kind: 'deck.dismissStale'; ids: string[] }
    /** "Dismiss all older than 1 day": every agent question asked longer ago than this, each agent told. */
    | { kind: 'deck.dismissOlder'; olderThanMs: number }
    /** The person adds a memory. */
    | { kind: 'knowledge.add'; title: string; body: string; class?: MemoryClass; scope: Scope; tags?: string[] }
    /** Attachments are host paths from the host's own picker; the store keeps BYTE COPIES, never the path. */
    | { kind: 'inbox.send'; to: string; text: string; attachments?: readonly string[] }
    | { kind: 'inbox.markRead'; messageId: string }
    /** A thread's history, by its key or by a message in it; answered in `inbox.thread`, never pushed. */
    | { kind: 'inbox.thread'; key?: string; messageId?: string; limit: number; beforeSeq?: number; fromSeq?: number; alone?: true }
    /** Search one thread's STORED mail host-side (text, sender, question ids); answered in `inbox.search`, never pushed. */
    | { kind: 'inbox.search'; key: string; query: string; alone?: true }
    /** The questions a decided ForceTheQuestion asked, by its id; answered in `inbox.question`, never pushed. */
    | { kind: 'inbox.question'; questionId: string; alone?: true }
    | { kind: 'inbox.markAllRead' }
    /** An attachment's bytes for the person, answered once in `inbox.servedAttachment`. */
    | { kind: 'inbox.attachment'; attachmentId: string; alone?: true }
    | { kind: 'inbox.deleteThread'; key: string }
    | { kind: 'settings.set'; key: string; value: boolean | string }
    /** Pick your own sound file for an alert (Tynn #766 B2): the host's picker; the alert is set to Custom file. */
    | { kind: 'settings.setSoundFile'; key: string; path: string }
    | { kind: 'settings.reset'; key: string }
    | { kind: 'browser.navigate'; url: string }
    /** The Genie Browser's history and reload — the view's own (main applies them to the pane). */
    | { kind: 'browser.back' }
    | { kind: 'browser.forward' }
    | { kind: 'browser.reload' }
    | { kind: 'remote.issuePin'; replaces?: string }
    | { kind: 'remote.answerPair'; id: string; allow: boolean }
    | { kind: 'remote.revokeDevice'; deviceId: string }
    /** Read the list of paired devices again (Tynn #1733). */
    | { kind: 'remote.readDevices' }
    | { kind: 'remote.lock' }
    /** Watch only, or full control, for one connected person (Tynn #732): from this machine's own window only. */
    | { kind: 'remote.setMode'; label: string; mode: DriveMode }
    /** Take or refuse mail from the agents of the person behind that connection (Tynn #1268): from this machine's own window only. */
    | { kind: 'remote.setAgentMail'; id: string; on: boolean }
    | { kind: 'remote.unlock' }
    /** Ask Tynn now whether this machine is still locked (Tynn #1355): the person came back to Genie, maybe from unlocking it. */
    | { kind: 'remote.askLock' }
    /** Stop and start the listener (Genie 1's restart). */
    | { kind: 'remote.restart' }
    /** Windows: add the tailnet-scoped inbound rule for the port, one UAC prompt (Genie 1's allowFirewall). */
    | { kind: 'remote.allowFirewall' }
    /** Windows: delete Genie's own firewall rule, by its exact name, one UAC prompt (Tynn #685). */
    | { kind: 'remote.removeFirewall' }
    /** Windows: read Genie's firewall rule from Windows again (the page opened, or its window focused); debounced in main. */
    | { kind: 'remote.readFirewall' }
    /** Bring this machine onto the tailnet (`tailscale up`); a sign-in link opens in the browser (Genie 1's tailscale.up). */
    | { kind: 'tailscale.up' }
    /** Install Tailscale: its own signed installer on Windows, its download page elsewhere (Genie 1's tailscale.install). */
    | { kind: 'tailscale.install' }
    /** Read Tailscale again: Remote access opened, or its window focused (Tynn #749). */
    | { kind: 'tailscale.refresh' }
    /** Sign in to Tynn with a token; an empty token signs out. */
    | { kind: 'integrations.tynnSignIn' }
    | { kind: 'integrations.tynnCode'; code: string }
    /** The keyring card's one button: install, start, restart Genie or check again, whichever comes next. */
    | { kind: 'keyring.fix' }
    | { kind: 'keyring.cancel' }
    | { kind: 'integrations.tynnSignOut' }
    /** GitHub (beta.33 item 25; Genie 1's): sign in with the device flow, cancel it, read GitHub again, open one of its pages, sign out. */
    | { kind: 'integrations.githubSignIn' }
    | { kind: 'integrations.githubCancelSignIn' }
    | { kind: 'integrations.githubRefresh' }
    | { kind: 'integrations.githubOpen'; target: { page: 'install' } | { page: 'device' } | { page: 'authorizations' } | { page: 'installation'; installationId: number } }
    | { kind: 'integrations.githubSignOut' }
    /** Try again now to serve Genie's own MCP (Tynn #1230): the one button where it could not. */
    | { kind: 'integrations.mcpRetry' }
    | { kind: 'workspace.syncAgentFiles'; workspaceId: string; workspacePath: string }
    /** The person's yes to what a workspace would run. */
    | { kind: 'workspace.trust'; workspaceId: string; workspacePath: string }
    | { kind: 'workspace.untrust'; workspaceId: string }
    /** Enable or disable an installable plugin; refused (unchanged list) for one that is not. */
    | { kind: 'plugins.setEnabled'; id: string; enabled: boolean }
    | { kind: 'plugins.setNetworkAllowed'; id: string; allowed: boolean };

/**
 * The refusal THIS toolchain action left on its row, if any — what the renderer also writes to its console, so the
 * console keeps the line it always had. Another row's older refusal is not this action's and is not repeated.
 */
export function toolchainRefusalOf(action: FeatureAction, data: FeatureData): ToolchainRefusal | null {
    const refusals = data.toolchain?.refusals ?? [];
    if (action.kind === 'toolchain.update' || action.kind === 'toolchain.install') return refusals.find((r) => r.tool === action.tool && r.version === undefined) ?? null;
    if (action.kind === 'toolchain.setDefault') return refusals.find((r) => r.tool === `${action.lang}-default` && r.version === (action.version ?? undefined)) ?? null;
    if (action.kind === 'toolchain.startDocker') return refusals.find((r) => r.tool === 'docker' && r.version === undefined) ?? null;
    if (action.kind === 'toolchain.installPhp' || action.kind === 'toolchain.removePhp' || action.kind === 'toolchain.installVcRuntime') return refusals.find((r) => r.tool === 'php' && r.version === action.version) ?? null;
    if (action.kind === 'toolchain.installNode' || action.kind === 'toolchain.removeNode') return refusals.find((r) => r.tool === 'node' && r.version === action.version) ?? null;
    if (action.kind === 'toolchain.installGo' || action.kind === 'toolchain.removeGo') return refusals.find((r) => r.tool === 'go' && r.version === action.version) ?? null;
    if (action.kind === 'toolchain.installPython' || action.kind === 'toolchain.removePython') return refusals.find((r) => r.tool === 'python' && r.version === action.version) ?? null;
    if (action.kind === 'toolchain.installDotnet' || action.kind === 'toolchain.removeDotnet') return refusals.find((r) => r.tool === 'dotnet' && r.version === action.version) ?? null;
    if (action.kind === 'toolchain.installRust' || action.kind === 'toolchain.removeRust') return refusals.find((r) => r.tool === 'rust' && r.version === action.version) ?? null;
    if (action.kind === 'toolchain.installRuby' || action.kind === 'toolchain.removeRuby') return refusals.find((r) => r.tool === 'ruby' && r.version === action.version) ?? null;
    if (action.kind === 'toolchain.installPlaywright') return refusals.find((r) => r.tool === 'playwright' && r.version === (action.version ?? 'latest')) ?? null;
    if (action.kind === 'toolchain.installJava' || action.kind === 'toolchain.removeJava') return refusals.find((r) => r.tool === 'java' && r.version === action.version) ?? null;
    return null;
}
