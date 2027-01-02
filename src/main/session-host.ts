import { asksElse, type ApprovalAnswered } from '../core/approval-answering.js';
import { isOsAgent } from '../core/os-agent.js';
import type { Liveness, StalledReason } from '../core/hung-call.js';
import { paysThrough, withoutSignIn, type AccountRecord, type ProviderAccountHome } from '../core/accounts.js';
import type { KeyForLaunch } from './account-keys.js';
import { askedWhy, codexDecisionFor, permissionDecisionFor } from '../core/agent-ops.js';
import { PROGRAM_LOOKUP_VARIABLE } from '../core/program-lookup.js';
import { listModels, type CodexConfig, type ListModelsOptions, type McpServer, type SessionModelState } from '@particle-academy/prism-acp';
import { join } from 'node:path';
import { cliOf, QUIT_AT_START, type InstallableCli } from '../core/claude-start-failure.js';
import type { ListProviderModels } from '../core/provider-models.js';
import type { SessionStore } from '@particle-academy/prism-harness';
import { MESSAGE_WAIT_MS } from '../core/cli-readings.js';
import { LiveReadings, planStepsOf } from '../core/live-readings.js';
import { BackgroundCount, touchesBackground } from '../core/background-count.js';
import { HoldReading, outOfRoom, type MoveHold } from '../core/move-hold.js';
import { BLOCK_FAILED, CUT_TURN, permissionPromptsWith, RUN_FAILED, SETTING_CUT, SETTING_RESTARTED, ShellLinesGate, toolSettingOf, type ToolSetting } from '../core/shell-lines.js';
import { helperEndWords, Helpers, type HelperMemo, type HelperView } from '../core/helpers.js';
import { MOVE_BOUND_MS, MOVE_EDIT_MS, MOVE_GAP_MS, MOVE_SETTLE_MS, moveAfter, moveWhen, restartingWords, runningWords, type MoveAfter, type MoveWhen } from '../core/account-move.js';
import type { StillOnAccount } from '../core/accounts-view.js';
import { followsWords, type Follower } from '../core/switch-back.js';
import { askedLine, askWords, BringBack, GO_ON, leftOpen, lostWords, mergeCut, nothingToAsk, toldLine } from '../core/bring-back.js';
import { cutWork, cutWorkWords, onlyTheTurn, type CutWork, type MoveCut, waitedFor } from '../core/cut-work.js';
import { agentActionOf, type AgentActionKind } from '../core/agent-actions.js';
import { RateLimitGate, type GateView, type LimitReading } from '../core/rate-limit-gate.js';
import { asNotice } from '../core/active-out.js';
import { timedText, type TimedText } from '../core/timed-text.js';
import { resetsIn, type Headroom, type LimitWindow, type ReadingStamp, type RefusedWindow } from '../core/headroom.js';
import type { SaveNote } from '../core/save-note.js';
import type { McpServerReport } from '../core/mcp-missing.js';
import { codexConfigFiles, codexFileInvalid, codexFileProblem, codexGiven, codexLeftOutArgs, codexManagedFile, reportedAsGiven, type CodexGiven } from './codex-server-names.js';
import { leftOutWords, type CodexSwitchOffered, type McpLeftOut } from '../core/codex-not-used.js';
import type { StartRefused } from '../core/start-refused.js';
import type { Comms } from '../core/comms.js';
import { supervisorFailureWords } from '../core/supervisor-failure.js';
import { accessSync, constants, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { barredProgram, opensDesktopApp, providerOnPath, providerProgramProblem, resolveProviderProgram, type ProviderProgramPorts } from '../core/provider-program.js';
import { barredFile } from './barred-file.js';
import { providerChoiceFile, readProviderChoice } from './provider-choice.js';
import { deferredDriverFactory } from './deferred-driver.js';
import { McpPreparationError, StartRefusal } from './mcp-preparation-error.js';
import { mcpOffFor, sameMcpServer } from '../core/agent-mcp.js';
import { skillPolicyOptions } from '../core/agent-skill-switches.js';
import { CLAUDE_COMMAND_TOOLS } from '../core/claude-tools.js';
import { addedWords, fileNotReadWords, syncedWithoutWords, bypassOffWords, CHANGE_WAITS, CUT_BY_SETTING, CUT_BY_UNTRUST, GUARD_MISSING, heldWords, LOOK_FAILED, MAY_STILL_RUN, NOT_ENDED, notStartedAgain, notStartedWords, OUTSIDE_MAY_RUN, overrideWords, pluginsLeftOutWords, ownInsideWords, type PluginSeen, projectLeftOutWords, RELOAD_NOT_SENT, reloadsPlugins, STARTING_AGAIN, startsLater, startsWithoutWords, SYNCED_AGAIN, withoutProjectWords, WORK_STOPPED } from '../core/plugin-words.js';
import { withToolSetting } from './tool-setting.js';
import { sayingFailedStart } from './failed-start.js';
import { partsOf } from './real-place.js';
import { accountPlugins, isSynced, keptPlugin, ownModule, ownPluginInside, personsForGuard, projectForGuard, workspacePlugin, type PersonsPlugins, type PluginLook, type ProjectPlugins } from './workspace-plugins.js';
import { ANSWER_NOW, SYNCED_CUT, canBeLeftOut, droppedWords, fromAccount, pluginOptions, SHELL_BLOCK_MISSING, shellPolicyWords, type PluginOptions } from '../core/plugin-guard.js';
import { NO_POLICY, type AdministratorsPolicy } from './admin-policy.js';
import { driverHasGuard, type PluginGuardMemory } from './plugin-guard-memory.js';
import { CLAUDE_DRIVER_CAPABILITIES, CODEX_DRIVER_CAPABILITIES, ClaudeDriver, CodexDriver, claudeAccounts, probeSessionStore } from '@particle-academy/prism-acp';
import { respawnDecision, stayedWords } from '../core/claude-accounts.js';
import type { FailedMove } from '../core/account-stays.js';
import { buildCarryOver, GENIE_RECORD, newChatWords, RECORD_CHARS, RECORD_TURNS } from '../core/carry-over.js';
import { staysNoteFor, staysWhy, switchNoteFor } from '../core/account-switch.js';

/**
 * Whether an agent can ask for approval — the DRIVER's published claim (`permissionRequests`), read from prism-acp's
 * declaration rather than branched on a name; except that a Claude agent set to `ask` DOES ask: its shell commands
 * raise `onRequestPermission` through prism-acp's `permissionPrompts` (see `claudeOptionsFor`). `null` for a provider
 * Genie has no driver for: unknown is not "no".
 */
/**
 * What an agent's provider takes in a prompt beyond text, from its driver's DECLARED `promptBlocks` (prism-acp).
 * A driver that declares nothing takes nothing more — and the composer says so rather than dropping the file.
 */
export function promptAcceptsFor(provider: string): PromptAccepts {
    const caps = provider === 'claude' ? CLAUDE_DRIVER_CAPABILITIES : provider === 'codex' ? CODEX_DRIVER_CAPABILITIES : null;
    const blocks = (caps as { promptBlocks?: readonly string[] } | null)?.promptBlocks ?? [];
    return { image: blocks.includes('image'), textResource: blocks.includes('resource-text') };
}

/**
 * Whether an agent's provider REPORTS its slash commands (ACP `available_commands_update`, read by
 * core/provider-commands.ts). Claude's does, at the `system/init` of a turn — so before its first turn it has reported
 * nothing yet and a command still goes. prism-acp 0.38.0's Codex driver reports none and declares no capability for
 * it, so a command typed to a Codex agent is refused rather than sent as chat (Tynn #440). Should a later prism report
 * Codex's commands, the report itself is what is read (`unsupportedSlashCommand`), and this answers only for an agent
 * that has not reported yet. Unknown providers: `true`, so nothing is refused on a guess.
 */
export function reportsCommandsFor(provider: string): boolean {
    return provider !== 'codex';
}

/**
 * Whether an agent's driver can END A TURN and keep the session, from its driver's DECLARED `cancel` (prism-acp
 * `DriverCapabilities.cancel`, 0.14.0: `true` for Claude and Codex). `null` when the driver declares nothing (an older
 * prism-acp) or Genie has no driver for the provider: unknown is not "yes", and no turn Stop is offered on it.
 * Read through a record because the field is newer than the types an older prism-acp ships.
 */
export function turnCancelFor(provider: string): boolean | null {
    const caps = provider === 'claude' ? CLAUDE_DRIVER_CAPABILITIES : provider === 'codex' ? CODEX_DRIVER_CAPABILITIES : null;
    const declared = caps === null ? undefined : (caps as Readonly<Record<string, unknown>>)['cancel'];
    return typeof declared === 'boolean' ? declared : null;
}

/**
 * Whether a provider gets a GRACE at stop: its stdin is closed and it may end on its own before the kill (hosting plan
 * 1.3). Claude does — `endInput()` tells it no more turns are coming, and it flushes the conversation a graceful restart
 * resumes. Codex does not: its app server has no stdin close (prism-acp's `endInput` is a no-op there), so a grace would
 * only be a wait.
 */
export function gracefulEndFor(provider: string): boolean {
    return provider === 'claude';
}

/** How long a provider with a grace gets to end on its own before it is killed (hosting plan 1.3: about 3 s). */
export const STOP_GRACE_MS = 3_000;

/**
 * What the host tells about every run's processes: the spawn ledger, the lifecycle log and the Deck listen here (main.ts).
 * `spawned` once its processes are known; `ended` with the stop's verdict; `straggler` when a stopped run kept talking.
 */
export interface SessionLifecycle {
    spawned(agentId: AgentId, run: number, processes: readonly ProcessInfo[]): void;
    /** Its process was created this moment (Tynn #1439), before anything is read of the machine. */
    launched?(agentId: AgentId, run: number, pids: readonly number[]): void;
    ended(agentId: AgentId, run: number, verdict: StopVerdict): void;
    straggler(agentId: AgentId, run: number): void;
    /** The machine could not be read after this run's spawn: its pids are recorded with no start time. */
    readingFailed?(agentId: AgentId, run: number, pids: readonly number[]): void;
    /** How far a start has come (Tynn #558). */
    phase?(agentId: AgentId, run: number, phase: AgentStartPhase): void;
    /** A run begins, and why (Tynn #1085): once per run, before its first phase. */
    starting?(agentId: AgentId, run: number, why: StartWhy): void;
    /** A start failed for a reason Genie does not know (Tynn #1836): the kind and the place, never the text. `run` is null when none had begun. */
    startFault?(agentId: AgentId, run: number | null, fault: StartFault): void;
    /** A start under "all tools" that is not free of questions, and why (Tynn #1541). */
    asks?(agentId: AgentId, run: number, why: string): void;
}

/** How a start is made: on which account, quietly, as a move — and why it was asked (Tynn #1085; `start` when not said). */
export interface StartHow {
    readonly account?: AccountRecord;
    readonly quiet?: boolean;
    readonly movedFrom?: AccountRecord;
    readonly why?: StartWhy;
    /** A new chat that opens with what Genie recorded of the earlier one (Tynn #1244): that one is `gone`, or the person `asked` for it. */
    readonly fromRecord?: 'gone' | 'asked';
    /** Said in the agent's chat once it is started: why Genie started it again. */
    readonly says?: { readonly words: string; readonly level?: 'info' };
}

/** What a new run is told after what waited for it: `turn` = only where its turn had begun. */
interface ToldThen { readonly text: string; readonly by: string; readonly turn?: true }
/** A run Genie ended to start it again (`#restartForSetting`), and that is not up again. `taken`: an update, or a restart that came later, took its place, and its restart ends there. */
interface Between { readonly entry: Running; readonly cut: ToldThen | undefined; /** `cut`, once it is owed. */ owed?: OwedWords; /** That is with what waits for it, since a Stop. */ kept?: true; taken: boolean }

/** How long a reading waits for a switch's moves, and then for the agents that start on the account, before it looks whether it may (Tynn #1378). */
const MOVES_WAIT_MS = 10_000, STARTS_WAIT_MS = 60_000;

/** The longest a new chat's first work waits for Genie's record of the earlier one: past it, it goes without. */
const RECORD_READ_MS = 15_000;

/** The longest a chat may take to be written and read before what an agent is owed is handed over: past it the words go without what waited there. */
const OWED_READ_MS = 30_000;
/** A message for an agent's next run that could not be written is tried again after these. */
const KEEP_AGAIN_MS = [100, 400, 1_500];
const ONLY_YOURS = 'Only your own messages can be withdrawn.';
type Sent = { ok: true } | { ok: false; reason: string | null };

/** How long a start may go unanswered before the person is told (Tynn #558). A normal start takes about a second. */
export const START_REPORT_MS = 20_000;

/** A start's progress: its connections, the provider's handshake, then up, failed, or still not up when reported. */
export type AgentStartPhase = 'preparing' | 'handshake' | 'ready' | 'failed' | 'slow';

/** How long the end of a process that failed as it started is waited for: its last lines say why (Tynn #1248). */
const START_EXIT_MS = 5_000;

/** How long the provider's first answer is waited for on the account an agent moved to; then a process that runs counts as up. */
const MOVE_ANSWER_MS = 30_000;

/** An agent between the two processes of a move: it comes up by itself. */
const BETWEEN_RUNS = { running: false, starting: true, turnState: 'idle', inTurn: false, cooling: false, pendingApproval: null, failure: null, signedOut: false, background: 0, helpers: undefined } as const;

/** The most recent recorded rows the Agent view loads; older ones are counted, not shown. */
export const HISTORY_LIMIT = 3000;
/** How long a provider switch waits for what the chat missed. */
const PUT_BACK_WAIT_MS = 20_000;
/** The most one `historyRows` reply carries, in bytes of JSON, whatever the caller asks (Tynn story #380). */
export const HISTORY_ROWS_MAX_BYTES = 256 * 1024;
/** The most one `toolOutput` reply carries, in bytes, whatever the output's size (Tynn story #386): the rest is said cut. */
export const TOOL_OUTPUT_MAX_BYTES = 2 * 1024 * 1024;

export { permissionDecisionFor } from '../core/agent-ops.js';

export function raisesApprovals(provider: string, permissions?: AgentPermissions): boolean | null {
    if (provider === 'claude') return permissions === 'ask' ? true : CLAUDE_DRIVER_CAPABILITIES.permissionRequests;
    if (provider === 'codex') return CODEX_DRIVER_CAPABILITIES.permissionRequests;
    return null;
}
import { threadIdIsResumable, threadKeyFor, type AgentId, type AgentPermissions, type AgentRecord } from '../core/identity.js';
import { promptContent, type Attachment, type PromptAccepts, type PromptBlock } from '../core/prompt-content.js';
import type { LiveSession } from '../core/roster.js';
import { describeProcesses, START_UNKNOWN, stillRunning, systemProcessTree, type ProcessInfo, type ProcessTree } from '../core/process-tree.js';
import {
    AgentSession,
    type DriverEvents,
    type PermissionOutcomeLike,
    type CancelOutcome,
    type CancelIntent,
    type PermissionRequestLike,
    type PromptContext,
    type SteerRecordLike,
    type SessionDriverFactory,
    type StopVerdict,
    type TurnOutcomeLike,
} from '../core/session.js';
import { againWhenHeld, type NativeStopVerdict, type OverloadedPrompt } from '../core/session.js';
import type { StreamEvent } from '../core/stream-event.js';
import type { CommandRunRef } from '../core/command-run.js';
import type { TimedEvent } from '../core/stream-view.js';
import { randomUUID } from 'node:crypto';
import { hasChatFile, readPrompts } from '../core/provider-chat.js';
import { putBackMissed } from '../core/put-back.js';
import { chatsNotSaved, readOwedRows, saveChatNow } from '../core/unsaved-chat.js';
import { providerChatFile } from './provider-chat-file.js';
import { fateOf, givenWords, type GivenTo, type ReadPrompt } from '../core/unread-prompts.js';
import type { NotSaved, SaveAnswer } from '../core/not-saved.js';
import { openAgentThread, openDurableStore, hasThreadLog, readCutRows, readHistory, readPromptRows, RUN_FIELD, ThreadStore, type HistoryRow } from '../core/thread-store.js';
import type { ToolOutputReply } from '../core/tool-row-bound.js';
import type { AttachmentReply } from '../core/thread-store.js';
import { olderAsk, type OlderReply } from '../core/older-chat.js';
import { pageRows, readLedgerBefore, readMessagesBefore } from '../core/thread-pages.js';
import { heldPrompts, isOwed, promptDeliveries, waitsForNextRun, type PromptAction, type PromptDelivery } from '../core/prompt-delivery.js';
import { isProviderCommand, slashCommandOf, unsupportedSlashCommand } from '../core/provider-commands.js';
import { lastNumberedTurn, numberRow, numberTurns } from '../core/turn-numbers.js';
import { codexThreadIn } from './codex-threads.js';
import { coverKey, keyRefusedWords } from '../core/account-key.js';
import { choosesProvider, cloudModels, modelOn, modelUsedWords } from '../core/cloud-accounts.js';
import { cloudLaunchOptions, whoPaysProblem } from './cloud-launch.js';
import { genieRoot, legacyProviderHomes, sessionsDir, userHome } from './paths.js';
import { isProviderProgramProblem } from '../core/provider-program-words.js';
import { saidKind, startFault, type StartFault, type StartStep } from '../core/start-failure-line.js';
import { accountFolders, type AgentHomes } from './placed-file.js';
import { askedFor, type StartWhy } from '../core/start-why.js';
import { FRESH_FIX, stopsTakenUp, type ProviderStopRecord } from '../core/provider-stops.js';
import { stoppedFirst } from './agent-start.js';

/**
 * THE RUNNING AGENTS — one place that owns sessions, and counts them.
 *
 * ## There is no pty in this file and there is no engine decision to make
 *
 * `AgentEngine` has one member, `'acp'`, so "an agent on a pty" does not typecheck. What the
 * previous build got wrong was not the decision but the ORDER: `createAgentTerminal` spawned a
 * pty unconditionally about seventy lines *before* anything decided an engine, so removing the
 * pty engine changed nothing a user could see — agents still held ptys and still read
 * `claude · pty` on screen.
 *
 * Here the only thing that can be spawned is a provider driver, and the only way to get one is
 * `driverFor`, which returns `null` for a provider it cannot run. **`null` means cannot run as
 * an agent — never "fall back to a terminal".**
 *
 * ## Capacity is the size of this map
 *
 * Never a process scan, never `ptys.length`. The previous build counted ptys, which is why
 * removing ptys from agents broke fifty-two tests: fifty-two places had agreed that an agent's
 * existence was a terminal's existence.
 */

/** Injected so a test can run this host without spawning a provider CLI. */
/** `extras.mcpServers`: the MCP servers this session starts with (Genie's own, with the agent's caller key). */
export type DriverFor = (record: AgentRecord, cwd: string, resumeSessionId: string | null, extras?: { account?: AccountRecord; /** The key of an account that works with one (Tynn #1452): a function, so nothing that is written down of a start has it. */ accountKey?: () => string; mcpServers?: readonly McpServer[]; untrusted?: GenieInstructionFiles; withoutProject?: GenieInstructionFiles; /** The driver's guard against plugins (core/plugin-guard.ts). */ plugins?: PluginOptions; /** The driver asks nothing: “all tools” in a trusted workspace. */ unasked?: true; /** A run before this one asked nothing. */ later?: true; /** Every account's folders (Tynn #1835): a write to what one of them starts follows the agent's setting. */ agentHomes?: () => AgentHomes; serviceEnv?: Readonly<Record<string, string>>; /** The MCP servers its workspace has off by default (Tynn #628). */ workspaceMcpOff?: readonly string[]; /** Codex's own entries of Genie's names, off for this run (codex-server-names.ts). */ mcpHeldOff?: readonly string[]; /** What Codex is told at its launch of the entries left out (codex-server-names.ts `codexLeftOutArgs`). */ codexArgs?: readonly string[] }) => SessionDriverFactory | null;

/**
 * THE AGENT'S SERVICE VARIABLES, AS PRISM-ACP TAKES THEM (the owner, 2026-10-16: "ONLY let through Genie-managed
 * service. DO NOT EXPOSE KEYS"). The workspace's managed-service env over Genie's own, and an allow-list of exactly
 * its names: prism-acp builds the child's env allow-list-first (`childEnv`), so these names — and its own base set —
 * reach the agent, and nothing else Genie's environment holds does. None = no options, the provider's default.
 */
export function serviceEnvDriverOptions(serviceEnv: Readonly<Record<string, string>>): { parentEnv?: Readonly<Record<string, string | undefined>>; allowEnv?: readonly string[] } {
    // Account selection belongs to the host, never a workspace's .env or managed-service override: which folder, and which provider (Tynn #752).
    const services = Object.fromEntries(Object.entries(serviceEnv).filter(([key]) => !choosesProvider(key)));
    const names = Object.keys(services);
    if (names.length === 0) return {};
    return { parentEnv: { ...process.env, ...services }, allowEnv: names };
}

/** A provider configured as a script — run by an interpreter, never as a binary of its own. */
const SCRIPT = /\.(mjs|cjs|js)$/i;

/**
 * HOW A PROVIDER IS LAUNCHED: its binary, and the variables it is given beside its own. prism-acp 0.21 spawns a provider
 * directly, never through a shell, so a configured SCRIPT (a stub provider, CI's `stub-codex.mjs`) is run the way prism
 * says to: the interpreter, with the script first — `{ binary: execPath, binaryArgs: [script] }`. Inside Electron the
 * interpreter is Electron itself, run as Node: `ELECTRON_RUN_AS_NODE=1`, allowed through to that provider alone. A real
 * binary is passed as it always was; nothing configured is the provider's default. The workspace's service variables
 * ride along in every case (`serviceEnvDriverOptions`).
 *
 * ONE HOME PER PROVIDER (Tynn #753): `account` changes nothing about the environment here (an account with a folder of its own:
 * `claudeDriverAccountOptions`, `codexDriverAccountOptions`). A launch uses the provider's normal
 * home exactly as it did before accounts existed, so every agent's session files stay in it and a thread carries on across a
 * re-login. It is accepted only so a caller can name the account it launches for.
 */
export function providerLaunchOptions(
    configured: string | undefined,
    serviceEnv: Readonly<Record<string, string>>,
    runtime: { readonly execPath: string; readonly electron: boolean },
    account?: ProviderAccountHome,
): { binary?: string; binaryArgs?: readonly string[]; parentEnv?: Readonly<Record<string, string | undefined>>; allowEnv?: readonly string[] } {
    let service = serviceEnvDriverOptions(serviceEnv);
    // A provider starts through a shell, and its environment is an allow-list: what hardenProcess set goes with it.
    if (process.env[PROGRAM_LOOKUP_VARIABLE]) service = { ...service, parentEnv: { ...(service.parentEnv ?? process.env), [PROGRAM_LOOKUP_VARIABLE]: process.env[PROGRAM_LOOKUP_VARIABLE] }, allowEnv: [...(service.allowEnv ?? []), PROGRAM_LOOKUP_VARIABLE] };
    // Check and repair sets these beside PATH (already in the SDK's base allow-list). Keep only these explicit
    // toolchain overrides, including for model-list probes; an ambient env passthrough would expose credentials.
    const toolchain = ['NPM_CONFIG_PREFIX', 'PHP_INI_SCAN_DIR', 'PLAYWRIGHT_BROWSERS_PATH'].flatMap((name) => {
        const value = process.env[name];
        return value?.trim() ? [[name, value] as const] : [];
    });
    if (toolchain.length > 0) {
        const parentEnv: Record<string, string | undefined> = { ...(service.parentEnv ?? process.env) };
        const overridden = new Set(toolchain.map(([name]) => name));
        for (const [key, value] of toolchain) {
            // npx can supply lowercase npm_config_prefix. Both spellings can coexist on Linux, and Windows treats
            // them as one name. Give the child exactly the host's canonical value, never a competing service value.
            for (const name of Object.keys(parentEnv)) if (name.toUpperCase() === key) delete parentEnv[name];
            parentEnv[key] = value;
        }
        service = { parentEnv, allowEnv: [...(service.allowEnv ?? []).filter((name) => !overridden.has(name.toUpperCase())), ...overridden] };
    }
    if (!configured) return service;
    if (!SCRIPT.test(configured)) return { binary: configured, ...service };
    if (!runtime.electron) return { binary: runtime.execPath, binaryArgs: [configured], ...service };
    return {
        binary: runtime.execPath,
        binaryArgs: [configured],
        parentEnv: { ...(service.parentEnv ?? process.env), ELECTRON_RUN_AS_NODE: '1' },
        allowEnv: [...(service.allowEnv ?? []), 'ELECTRON_RUN_AS_NODE'],
    };
}

/**
 * The real factory: one driver per provider, and `null` for anything else.
 *
 * `null` is a refusal. An agent whose provider Genie cannot drive does not get a terminal as a
 * consolation prize; it stays registered, idle, and reports what is missing.
 */
/**
 * Which binary to run for a provider, or `undefined` for its default.
 *
 * **Configuration, not a test hook**, and the distinction is the one the previous build got
 * wrong. Its `GENIE_E2E` variable CHANGED BEHAVIOUR — it short-circuited the single-instance
 * lock — so the suite exercised an application that behaved differently from the shipped one,
 * and the measured result was two instances opening windows on the owner's desktop while real
 * agents were mid-turn.
 *
 * A path changes nothing about how Genie behaves. It is the same need a user with an nvm
 * install, a pinned version, or a provider outside `PATH` has.
 *
 * One variable per provider: reading a single one for both would mean Genie launching claude
 * and getting codex, which fails in a way that names neither the variable nor the cause. An
 * EMPTY value is treated as unset, because `GENIE2_CLAUDE_BINARY=` in a shell profile is how
 * somebody un-sets it, and passing `""` through would spawn nothing with an opaque error.
 */
export function providerBinary(
    provider: string,
    env: Record<string, string | undefined> = process.env,
    ports: ProviderProgramPorts = realProgramPorts(env),
): string | undefined {
    const configured = env[`GENIE2_${provider.toUpperCase()}_BINARY`];
    const trimmed = configured?.trim();
    if (trimmed) return trimmed;
    // Genie's copy when there are several (Tynn #1155), or the real program behind a batch wrapper the driver would refuse
    // (Tynn #577): found once here for every start.
    const program = resolveProviderProgram(provider, ports);
    return program.kind === 'found' ? program.path : undefined;
}

export function realProgramPorts(env: Record<string, string | undefined>): ProviderProgramPorts {
    return {
        platform: process.platform, env,
        isFile: (path) => { try { return statSync(path).isFile(); } catch { return false; } },
        runs: (path) => { try { accessSync(path, constants.X_OK); return statSync(path).isFile(); } catch { return false; } },
        readText: (path) => { try { return statSync(path).size <= 65_536 ? readFileSync(path, 'utf8') : ''; } catch { return ''; } },
        chosen: (provider) => readProviderChoice(providerChoiceFile(), provider),
        realpath: (path) => { try { return realpathSync(path); } catch { return path; } },
        barred: barredFile,
    };
}

/**
 * The provider's CLI when no start would find one: not chosen, not Genie's, not on PATH, not in its vendor's place. `null` when there
 * is one, or when one is there that Genie cannot open (Tynn #1259): the driver's own words stay, and no install is offered for it.
 */
export function missingCli(provider: string, env: Record<string, string | undefined> = process.env, ports: ProviderProgramPorts = realProgramPorts(env)): InstallableCli | null {
    if (provider !== 'claude' && provider !== 'codex') return null;
    if (env[`GENIE2_${provider.toUpperCase()}_BINARY`]?.trim() || resolveProviderProgram(provider, ports).kind !== 'default' || providerOnPath(provider, ports) !== null) return null;
    if (barredProgram((seen) => { resolveProviderProgram(provider, seen); }, ports) !== null) return null;
    return provider === 'claude' ? 'claude-code' : 'codex';
}

/** The words for a provider whose wrapper hides its program, or `null`. An explicit `GENIE2_<PROVIDER>_BINARY` is the person's answer. */
export function providerStartProblem(provider: string, env: Record<string, string | undefined> = process.env, ports: ProviderProgramPorts = realProgramPorts(env)): string | null {
    if (env[`GENIE2_${provider.toUpperCase()}_BINARY`]?.trim()) return null;
    // The bare name would open Claude desktop, and there is no Claude Code to pass the path of (Tynn #1229). In the driver's own
    // words for a program that is not there, which the session answers with Install (core/claude-start-failure.ts).
    if (resolveProviderProgram(provider, ports).kind === 'default' && opensDesktopApp(provider, ports)) return `failed to spawn ${provider}: the one on PATH is Claude desktop's`;
    return providerProgramProblem(provider, ports);
}

/** Why Claude Code did not start, for its row and its card; or that this is not known yet. */
export const startReasonOf = (session: Pick<AgentSession, 'startFailure' | 'startReasonComing'>): Pick<NonNullable<LiveSession['failure']>, 'start' | 'reasonComing'> =>
    ({ ...(session.startFailure ? { start: session.startFailure } : {}), ...(session.startReasonComing ? { reasonComing: true as const } : {}) });

/**
 * The session's events, in the shape `prism-acp` drivers take.
 *
 * **One forwarder, used by every provider**, and that is the whole point of extracting it.
 *
 * `onRequestPermission` was missing from both inline versions of this. The approval feature was
 * built and unit-tested at every layer — the narrowing, the session's promise handling, the
 * host, the bridge, the UI, the one-place-only rule — and it was **unreachable in the running
 * application**, because the line that hands the handler to the provider did not exist.
 *
 * Every test passed, because every test drove `AgentSession` directly with a fake driver that
 * called `events.onRequestPermission` itself. Nothing exercised the real wiring. That is §0.4
 * exactly: a finished feature behind a missing connection, with a green suite.
 *
 * Two drivers each spelling this out separately is how one of them ends up a handler short.
 * Now there is one place to be wrong, and `test/session-host.test.ts` counts it.
 */
export function driverEvents(events: DriverEvents): {
    onUpdate: (update: unknown) => void;
    onRequestPermission: (request: PermissionRequestLike) => Promise<PermissionOutcomeLike>;
    onTurnEnd: (outcome: TurnOutcomeLike) => void;
    onProtocolError: (problem: string, detail?: { readonly recoverable: boolean }) => void;
    onStderr: (line: string) => void;
    onExit: (code: number | null, signal: NodeJS.Signals | null) => void;
    onStopVerdict: (verdict: unknown) => void;
    onSteerUpdate: (update: SteerRecordLike) => void;
} {
    return {
        onUpdate: (update) => events.onUpdate?.(update as Record<string, unknown>),
        /**
         * A driver that asks and gets no answer waits forever, so the fallback is a CANCEL
         * rather than a dropped promise. A session with no handler has decided not to take
         * approvals, and telling the provider so is a decision it understands — leaving it
         * pending is an agent frozen on a question nobody will ever see.
         */
        onRequestPermission: (request) =>
            events.onRequestPermission?.(request) ?? Promise.resolve({ outcome: 'cancelled' as const }),
        onTurnEnd: (outcome) => events.onTurnEnd?.(outcome),
        onProtocolError: (problem, detail) => events.onProtocolError?.(problem, detail),
        onStderr: (line) => events.onStderr?.(line),
        onExit: (code, signal) => events.onExit?.(code, signal),
        onStopVerdict: (verdict) => events.onStopVerdict?.(verdict),
        // prism-acp 0.38.0: a Codex steer's record (Tynn #440) — how mail steered mid-turn becomes Delivered.
        onSteerUpdate: (update) => events.onSteerUpdate?.(update),
    };
}

/**
 * A Claude agent's driver options: its cwd, its resume, and its model. With no permission mode Claude Code refused
 * every tool that needs approval — the owner's agent could not run git, artisan or its tests.
 *
 * THE TOOL SETTING IS NOT ON THE COMMAND LINE (genie#1188; the owner, 2026-10-25: "I should not have to restart an
 * agent when I change its permissions"). It used to be (`acceptEdits` for edits only, prompts for ask), so a change
 * restarted the agent; prism-acp has no live permission-mode switch. Every Claude agent now starts the same way —
 * `bypassPermissions`, with every tool that can run a command routed through prism-acp's `permissionPrompts` hook — and each shell call's
 * question is answered from the agent's setting at that moment (`permissionDecisionFor`): all tools → allowed at once,
 * nobody asked; ask → the person answers inline, as before; edits only → refused. The hook's deny holds under bypass
 * ("all tools" in a trusted workspace needs no question, so there the driver is given none of them: `unasked`, Tynn #1192)
 * (the mechanism `ask` has used since prism-acp 0.10). The agent's chosen MODEL rides along (`--model`).
 */
export function claudeOptionsFor(record: AgentRecord, cwd: string, resumeSessionId: string | null): { cwd: string; resumeSessionId?: string; permissionMode: 'bypassPermissions'; permissionPrompts: { readonly tools: readonly string[] }; model?: string } {
    return {
        cwd,
        ...(resumeSessionId ? { resumeSessionId } : {}),
        permissionMode: 'bypassPermissions',
        // Every tool that can run a command (core/claude-tools.ts), PowerShell included, which Claude Code also has on
        // Windows. Every setting: what the hook's question gets is decided per call; a skill that is only words is
        // answered at once, and so is a write to an ordinary file (tool-setting.ts).
        permissionPrompts: { tools: CLAUDE_COMMAND_TOOLS },
        ...(record.model ? { model: record.model } : {}),
    };
}

/**
 * A Codex agent's driver options (Tynn #797). Codex asks before an MCP server's tools run, and a session has nobody to
 * answer, so Genie's tools were declined on every call. EVERY server in `mcpServers` is approved
 * (`default_tools_approval_mode` through prism-acp's `mcpToolApproval`), as a Claude agent already runs them unasked.
 *
 * WHY every server and not `genie` alone (2026-10-22): the list comes from `mcpServersFor` only — Genie's own `genie`
 * server and the `tynn` server Genie itself wrote into the workspace for the agent (#1098) — so each one is Genie's to
 * approve, and each Genie/Tynn tool that acts for the person gates itself. Approving `genie` alone declined the other
 * one Genie had just handed the agent; prism-slave's ledger, 2026-10-22 20:56:36Z: `Codex asked "tynn" for an answer this
 * driver cannot give (form): Allow the tynn MCP server to run tool "project"?. Declined. Set mcpToolApproval for "tynn"
 * to let its tools run without asking.` So is an app's server of the workspace (Tynn #1033): the person gave it to this agent, and a
 * Claude agent runs it unasked as well. A server a person wrote by hand lives in Codex's own config.toml, is never in
 * this list, and keeps Codex's default — prism refuses an approval naming a server it was not given, so with no servers
 * there is nothing to approve. The chosen model goes on thread/start and thread/resume; none = Codex's own.
 */
export function codexOptionsFor(record: AgentRecord, cwd: string, resumeSessionId: string | null, mcpServers: readonly McpServer[]): { cwd: string; resumeSessionId?: string; replayHistory?: false; model?: string; mcpServers?: readonly McpServer[]; mcpToolApproval?: Record<string, 'approve'>; approvalPolicy?: 'never'; sandbox?: 'danger-full-access' } {
    return {
        cwd,
        /*
         * A RESUME FETCHES NO HISTORY (prism-acp 0.31.0 `replayHistory: false`). Genie keeps its own ledger, so the
         * replayed thread was only ever dropped again (genie#1249) — and the first turn waited for it: prism-acp paged
         * the whole thread (`thread/turns/list`, `thread/items/list` per turn) before `ready`, up to five minutes for a
         * long one. Codex keeps the conversation itself; the saved thread is still in the next model request (measured:
         * test/live/codex-resume-ttft.live.ts). Genie 1 did the same: v0.7.0-beta.342 main/agentinbox/codex-app-server.ts
         * :77-93 sends `thread/resume { threadId, cwd }` and is ready, with no history fetch.
         */
        ...(resumeSessionId ? { resumeSessionId, replayHistory: false as const } : {}),
        ...(record.model ? { model: record.model } : {}),
        ...(mcpServers.length > 0 ? { mcpServers, mcpToolApproval: Object.fromEntries(mcpServers.map((s) => [s.name, 'approve' as const])) } : {}),
        /*
         * YOLO FOR AN AUTONOMOUS CODEX AGENT (the owner, 2026-10-22: "make sure codex agents are using yolo mode";
         * "apparently even when I have autonomous turned on for a codex agent, it still gets stuck" — tynn-slave parked
         * 11 minutes on `git -C .ai/sandbox/g-agent-ops fetch origin`, waiting for a person). The Autonomous switch
         * (`autoApprove`) already lets Genie's own gated actions run unasked; for Claude, 'all tools' is bypassPermissions,
         * so a Claude agent never raised these prompts. Codex did: prism-acp before 0.23.0 hardcoded `approval_policy`
         * `on-request`, and every command needed a card. prism-acp 0.23.0 passes Codex's documented `approvalPolicy` and
         * `sandbox` on thread/start AND thread/resume: `never` + `danger-full-access` turns off Codex's approval prompts
         * AND its sandbox — commands run with the person's full permissions and nobody is asked, which is what
         * Autonomous means. Not Autonomous: nothing is passed, so Codex keeps its own defaults (on-request, its sandbox)
         * and asks through the card as today.
         */
        ...(record.autoApprove === true ? { approvalPolicy: 'never' as const, sandbox: 'danger-full-access' as const } : {}),
    };
}

/** How long the picker waits for a provider's model list. Claude answered in about a second (prism-acp's measurement). */
const MODEL_LIST_TIMEOUT_MS = 20_000;

/** `answerApproval`'s refusal when the session holds no request: a second press, a turn that ended, a request Codex withdrew. */
const NOTHING_PARKED = 'nothing is waiting for an answer — it was already answered, or the turn ended';

/**
 * HOW GENIE ASKS A PROVIDER FOR ITS MODELS (prism-acp 0.22 `listModels`): the SAME binary — and, for a configured
 * script, the same interpreter and `ELECTRON_RUN_AS_NODE` — an agent of that provider launches with
 * (`providerLaunchOptions(providerBinary(…))`, as `realDriverFor` uses), so the list is the one that CLI and its
 * signed-in account offer, not some other install's. No workspace's service variables: the list is the account's, and
 * they are managed services, never credentials. Asked from the home folder, so no project's settings choose for it.
 */
export function listModelsOptionsFor(
    provider: string,
    env: Record<string, string | undefined>,
    runtime: { readonly execPath: string; readonly electron: boolean },
    ports?: ProviderProgramPorts,
    account?: ProviderAccountHome,
): ListModelsOptions {
    if (account && account.provider !== provider) throw new Error('The model probe needs an account of its provider');
    // The models the ACTIVE account offers (Tynn #1011): a Claude account's own directory, as its launches use it.
    const launch = providerLaunchOptions(providerBinary(provider, env, ports), {}, runtime, account);
    const dir = provider === 'claude' && account ? claudeDriverAccountOptions(account, env) : provider === 'codex' ? codexDriverAccountOptions(account, launch) : {};
    return { ...launch, cwd: userHome(), timeoutMs: MODEL_LIST_TIMEOUT_MS, ...dir };
}

/**
 * WHAT IS SIGNED IN, IN ONE CLAUDE DIRECTORY (Tynn #1011): prism-acp's `describe`, with the CLI a launch would run, from the
 * home folder (no project's settings choose for it). It reads no file; the CLI's own status carries no credential.
 */
export function realDescribeClaude(configDir: string | null): ReturnType<typeof claudeAccounts.describe> {
    return claudeAccounts.describe(configDir, { ...realClaudeCliOptions(), cwd: userHome() });
}

/** The Claude CLI Genie runs (a configured binary included), for prism-acp's describe, login and logout (Tynn #1011). */
export const realClaudeCliOptions = (): ReturnType<typeof realCliOptions> => realCliOptions('claude');
/** The Codex CLI Genie runs, for what is asked in one account's folder (Tynn #1190, codex-accounts.ts). */
export const realCodexCliOptions = (): ReturnType<typeof realCliOptions> => realCliOptions('codex');

function realCliOptions(provider: string): { binary?: string; binaryArgs?: readonly string[]; parentEnv?: Readonly<Record<string, string | undefined>>; allowEnv?: readonly string[] } {
    const o = listModelsOptionsFor(provider, process.env, { execPath: process.execPath, electron: Boolean(process.versions.electron) });
    return { ...(o.binary ? { binary: o.binary } : {}), ...(o.binaryArgs ? { binaryArgs: o.binaryArgs } : {}), ...(o.parentEnv ? { parentEnv: o.parentEnv } : {}), ...(o.allowEnv ? { allowEnv: o.allowEnv } : {}) };
}

/** The real ask, for `ProviderModelCache`: a short-lived CLI, no turn, ended when it has answered. */
export const realListModels = (provider: Parameters<ListProviderModels>[0], account?: ProviderAccountHome): ReturnType<ListProviderModels> => {
    const problem = providerStartProblem(provider);
    if (problem !== null) return Promise.reject(new Error(problem));
    if (account && withoutSignIn(account)) return Promise.resolve(cloudModels(account.cloud));
    return listModels(provider, listModelsOptionsFor(provider, process.env, { execPath: process.execPath, electron: Boolean(process.versions.electron) }, undefined, account));
};

/** How often a held login is read again while it waits (genie#1195). */
export const LIMIT_REREAD_MS = 15 * 60_000;

/** Genie's own instructions and skills, on this machine, for an agent whose workspace is not trusted. */
/** What the chat shows when Genie's instructions go to an agent ahead of its work: the text itself is the agent's. */
export const INSTRUCTIONS_SENT = 'Genie sent this agent its instructions.';

export interface GenieInstructionFiles { readonly promptFile: string; readonly pluginDir: string; readonly promptText: string; readonly codexPromptText?: string }

/**
 * A CLAUDE AGENT IN AN UNTRUSTED WORKSPACE: the person's own settings and no project's, Genie's own MCP servers and no folder's, and Genie's words from files of its own. Measured against a stand-in API (CLI 2.1.317), through a fresh launch and
 * --resume, and by prism against real CLIs: hooks given by --settings and servers given by --mcp-config stay. Every construction carries these: nothing sticks between launches.
 */
export function claudeTrustOptions(untrusted: GenieInstructionFiles | null): { settingSources?: readonly ('user' | 'project' | 'local')[]; strictMcpConfig?: boolean; appendSystemPromptFile?: string; pluginDirs?: readonly string[] } {
    if (untrusted === null) return {};
    return {
        settingSources: ['user'],
        strictMcpConfig: true,
        appendSystemPromptFile: untrusted.promptFile,
        pluginDirs: [untrusted.pluginDir],
    };
}

/**
 * A CODEX AGENT IN AN UNTRUSTED WORKSPACE (measured, CLI 0.166.0, app-server mode, against a stand-in API). Marking a folder untrusted
 * stops neither its AGENTS.md nor its skills: these two settings do, a skill added during the session included. They stop the person's
 * own skills too, and a skill named in a message still loads. Per thread, through prism-acp's option, on every launch of it.
 */
export function codexTrustOptions(untrusted: GenieInstructionFiles | null): { config?: { readonly project_doc_max_bytes: 0; readonly 'skills.include_instructions': false } } {
    if (untrusted === null) return {};
    return { config: { project_doc_max_bytes: 0, 'skills.include_instructions': false } };
}

/**
 * A CODEX THREAD'S CONFIG: the untrusted-workspace settings (codexTrustOptions) and the skills switched off for the agent
 * (Tynn #1114, `skills.config`), in ONE `config`: two spreads of `config` would drop the first.
 */
export function codexConfigOptions(untrusted: GenieInstructionFiles | null, record: { readonly skillsOff?: readonly string[] | undefined }): { config?: CodexConfig } {
    const config: CodexConfig = { ...codexTrustOptions(untrusted).config, ...skillPolicyOptions('codex', record).config };
    return Object.keys(config).length > 0 ? { config } : {};
}

/** A Codex agent set to run unasked does not, in an untrusted workspace: Codex keeps its own approvals and sandbox. */
export function codexRecordFor<T extends { readonly autoApprove?: boolean }>(record: T, untrusted: GenieInstructionFiles | null): T {
    return untrusted === null ? record : { ...record, autoApprove: false };
}

/**
 * THE MCP SERVERS THIS LAUNCH MAY NOT LOAD (prism-acp's `disabledMcpServers`, the same option for Claude Code and Codex):
 *
 * - the ones the person switched off for THIS agent (Tynn #628; core/agent-mcp.ts), read from the record being launched,
 *   so a change applies at the agent's next session start and one agent's switch is never another's;
 * - an inherited `tynn`, when Genie supplies no private Tynn server: neither provider may recover one from user or
 *   project config.
 *
 * Genie's own servers are never in the first list, whatever the record holds.
 *
 * `heldOff`: a Codex file's own entries of Genie's names, whose place Genie's own servers take under another (Tynn #1230).
 *
 * `workspaceOff`: what the agent's workspace has off by default. The agent inherits it where it made no choice of its own;
 * a server it switched on is launched with it.
 */
export function mcpPolicyOptions(record: { readonly mcpOff?: readonly string[] | undefined; readonly mcpOn?: readonly string[] | undefined }, supplied: readonly { readonly name: string }[], workspaceOff: readonly string[] = [], heldOff: readonly string[] = []): { disabledMcpServers?: readonly string[] } {
    const disabled = [...new Set([...mcpOffFor(record, workspaceOff), ...heldOff, ...(supplied.some((server) => server.name === 'tynn') ? [] : ['tynn'])])].sort((a, b) => a.localeCompare(b));
    return disabled.length > 0 ? { disabledMcpServers: disabled } : {};
}

/**
 * WHICH CLAUDE ACCOUNT A LAUNCH USES (Tynn #1011): prism-acp's `ClaudeDriver({ configDir })`. An account with a directory of its
 * own launches in it; the default account launches in the CLI's default (`null`), or, when Genie's own environment names one
 * with CLAUDE_CONFIG_DIR, in that one: the home `legacyProviderHomes` calls the default, so nothing about it changes. With no
 * account book (a bare host), the option is left out: the old behaviour.
 */
export function claudeDriverAccountOptions(account: ({ readonly legacy: boolean; readonly configDir?: string } & Partial<Pick<AccountRecord, 'method' | 'label'>>) | undefined, env: Readonly<Record<string, string | undefined>> = process.env, key?: string): { configDir?: string | null; credentials?: { mode: 'apiKey'; apiKey: string; home: string } } {
    if (account === undefined) return {};
    // WITH AN API KEY (Tynn #1452): prism-acp puts it in Claude Code's environment alone, and Claude Code in the account's own folder. Without the
    // key there is no launch: Claude Code would look for another way to sign in.
    if (account.method === 'key') {
        if (key === undefined || account.configDir === undefined) throw new StartRefusal(`Genie has no key for ${account.label ?? 'that account'}, so nothing was started on it.`);
        return { credentials: { mode: 'apiKey', apiKey: key, home: account.configDir } };
    }
    return { configDir: claudeLaunchConfigDir(account, env) };
}

/**
 * WHICH CODEX ACCOUNT A LAUNCH USES (Tynn #1190): one with a folder of its own runs with CODEX_HOME set to it, over whatever the
 * host's environment says in any spelling. Any other runs in the provider's normal home, its environment untouched.
 */
export function codexDriverAccountOptions(account: { readonly configDir?: string } | undefined, launch: { readonly parentEnv?: Readonly<Record<string, string | undefined>> }): { parentEnv?: Readonly<Record<string, string | undefined>> } {
    if (account?.configDir === undefined) return {};
    const env = Object.fromEntries(Object.entries(launch.parentEnv ?? process.env).filter(([name]) => name.toUpperCase() !== 'CODEX_HOME'));
    return { parentEnv: { ...env, CODEX_HOME: account.configDir } };
}

/** The directory a launch on that account is in: its own, or the default's (see `claudeDriverAccountOptions`). */
export function claudeLaunchConfigDir(account: { readonly configDir?: string }, env: Readonly<Record<string, string | undefined>> = process.env): string | null {
    return account.configDir ?? (env.CLAUDE_CONFIG_DIR || null);
}

/** The folder a launch on that account runs in: `null` is the provider's main one (Codex's own, or Claude Code's default). */
export function accountLaunchDir(account: Pick<AccountRecord, 'provider' | 'configDir'>): string | null {
    return account.provider === 'claude' ? claudeLaunchConfigDir(account) : account.configDir ?? null;
}

/** A Claude Code session id: the only kind of id whose absence from a store is a fact (prism-acp's probe reports others absent unread). */
const SESSION_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "Is this thread in that account's store": prism-acp's own answer for Claude; it, and Codex's (`codexThreadIn`), look for the file and read none.
 * Prism-acp cannot tell of a store with nothing in it (it may be the wrong one). Genie knows it is the right one, and that is what Claude Code's own
 * clean-up leaves of a machine whose chats are all old: the chat is gone (Tynn #1244). A store that is not there, or cannot be read, stays unknown. */
export function realThreadInAccount(threadId: string, configDir: string | null, provider = 'claude'): 'present' | 'absent' | 'indeterminate' {
    if (provider === 'codex') return codexThreadIn(threadId, configDir ?? legacyProviderHomes().codex);
    const home = configDir ?? join(userHome(), '.claude');
    const { existence } = probeSessionStore(threadId, { configDir: home });
    if (existence !== 'indeterminate') return existence;
    try { return readdirSync(join(home, 'projects')).length === 0 ? 'absent' : existence; } catch { return existence; }
}

/** The agent, with the model it had chosen as the account it runs on names it (Tynn #752). */
export function onCloud<T extends { readonly model?: string | undefined }>(record: T, account: Pick<AccountRecord, 'cloud'> | undefined): T {
    const { model, changed } = modelOn(record.model, account?.cloud);
    return changed ? { ...record, model } : record;
}

export const realDriverFor: DriverFor = (record, cwd, resumeSessionId, extras) => {
    // Said in Genie's words, naming the file, before the driver refuses in its own.
    const account = extras?.account, place = paysThrough(account);
    const problem = providerStartProblem(record.provider) ?? (account && place !== null ? whoPaysProblem({ label: account.label, place, cwd, configDir: account.configDir ?? null }) : null);
    if (problem !== null) return () => { throw new StartRefusal(problem); };
    const key = account?.method === 'key' ? extras?.accountKey : undefined;
    const resume = resumeSessionId ? { resumeSessionId } : {};
    const mcp = extras?.mcpServers && extras.mcpServers.length > 0 ? { mcpServers: extras.mcpServers } : {};
    // The workspace's managed-service variables, by allow-list (serviceEnvDriverOptions) — nothing else Genie holds.
    // The binary (a configured script runs as the runtime + the script) and the workspace's service variables.
    // The provider's normal home, whichever account is signed in to it (Tynn #753).
    const launch = providerLaunchOptions(providerBinary(record.provider), extras?.serviceEnv ?? {}, { execPath: process.execPath, electron: Boolean(process.versions.electron) });

    // What it says, without the key it runs on (Tynn #1452). Around what Genie shows and keeps, not around what decides a question:
    // that looks at the path Claude Code will really write to.
    const covered = <E extends object>(events: E): E => (key === undefined ? events : coverKey(key(), events));

    switch (record.provider) {
        case 'claude':
            return (options) => {
                // A launch nobody gave a setting for is judged as "ask" (Tynn #1192).
                const own = extras?.untrusted ?? extras?.withoutProject ?? null;
                const unasked = extras?.unasked === true, gate = options.shellLines ?? new ShellLinesGate({ setting: () => toolSettingOf('ask', false) });
                // The driver ends a session that loads a plugin it was told nothing of (Tynn #1192), so no start may leave the lists out.
                if (driverHasGuard() && !unasked && extras?.plugins === undefined) throw new Error('This start names no plugin lists for the driver.');
                const { permissionPrompts, ...plain } = claudeOptionsFor(onCloud(record, extras?.account), cwd, resumeSessionId), mode = gate.launch(unasked ? 'bare' : extras?.untrusted ? 'block' : undefined);
                const launched = (events: DriverEvents): ClaudeDriver => new ClaudeDriver({ ...plain, ...(unasked ? {} : permissionPromptsWith(permissionPrompts.tools, mode, extras?.plugins)), ...cloudLaunchOptions(place, launch), ...claudeDriverAccountOptions(extras?.account, process.env, key?.()), ...claudeTrustOptions(own), ...mcp, ...mcpPolicyOptions(record, extras?.mcpServers ?? [], extras?.workspaceMcpOff ?? []), ...skillPolicyOptions('claude', record) }, driverEvents(events));
                const events = withToolSetting(covered(options.events), {
                    cwd,
                    home: userHome(),
                    root: genieRoot(),
                    configDir: claudeLaunchConfigDir(extras?.account ?? {}) ?? join(userHome(), '.claude'),
                    pluginDirs: own ? [own.pluginDir] : [],
                    since: Date.now(),
                    ...(extras?.later ? { later: true } : {}),
                    ...accountFolders(extras?.agentHomes),
                }, gate);
                return unasked ? sayingFailedStart(events, launched) : launched(events);
            };

        case 'codex':
            return (options) => new CodexDriver({ ...codexOptionsFor(codexRecordFor(record, extras?.untrusted ?? null), cwd, resumeSessionId, extras?.mcpServers ?? []), ...launch, ...(extras?.codexArgs?.length ? { binaryArgs: [...(launch.binaryArgs ?? []), ...extras.codexArgs] } : {}), ...codexDriverAccountOptions(extras?.account, launch), ...mcpPolicyOptions(record, extras?.mcpServers ?? [], extras?.workspaceMcpOff ?? [], extras?.mcpHeldOff ?? []), ...codexConfigOptions(extras?.untrusted ?? null, record) }, driverEvents(options.events));

        default:
            return null;
    }
};

/** What ended a session of the agent. `out`: once more after a new start with it, so it is left out until the agent has answered. */
interface EndedOver { readonly path: string; readonly source: string; readonly out: boolean }
/** Those of them that the next start leaves out: each but one that is among the person's now. */
const leftOutNow = (persons: Pick<PersonsPlugins, 'allowed' | 'notHere'> & Partial<PersonsPlugins>, over: readonly EndedOver[]): string[] => {
    const at = (path: string): string => partsOf(path).join('/');
    return over.filter(({ path, source, out }) => canBeLeftOut(source) && persons.leftOut?.includes(source) !== true && persons.notHere?.includes(source) !== true && (out || !persons.allowed.some((one) => one.source === source && at(one.path) === at(path)))).map(({ source }) => source);
};

/** What the driver's guard is told by name: the project's doing, and what of the person's leads into the workspace. */
const toDisable = (persons: PersonsPlugins, project: ProjectPlugins | null): { readonly name: string; readonly where: string }[] =>
    [...(project?.switchedOn ?? []), ...persons.leftOut.filter((name) => name.includes('@')).map((name) => ({ name, where: 'your own Claude settings' }))];

/** Where the mode in which nothing is asked is switched off, or what of that could not be read. `null`: nowhere. */
const bypassOffIn = (rules: AdministratorsPolicy, ...looks: readonly (PersonsPlugins | ProjectPlugins | PluginSeen | null)[]): string | null =>
    rules.bypass ?? looks.flatMap((look) => (look === null ? [] : 'kind' in look ? [look.where] : look.bypass ?? []))[0] ?? null;

/** The plugin a project brings, for a Take Over of an agent whose setting asks (Tynn #1192). Its workspace is trusted: no other is taken over. */
export async function takeOverPlugin(record: AgentRecord, cwd: string, account: AccountRecord | undefined): Promise<PluginSeen | null> {
    if (record.provider !== 'claude' || toolSettingOf(record.permissions, false).answer === 'allow') return null;
    const look = await workspacePlugin({ cwd, home: userHome(), configDir: claudeLaunchConfigDir(account ?? {}) ?? join(userHome(), '.claude') });
    return look.kind === 'none' ? null : look;
}

/** A rate-limit login: a provider's account (Tynn #478). Every agent of a provider is on its ACTIVE account (Tynn #751). */
interface Login { readonly provider: string; readonly account: string }
const loginKey = (login: Login): string => `${login.provider}:${login.account}`;

interface Running {
    session: AgentSession;
    /** A Claude run's shell-lines mode (Tynn #1192). */
    shellLines?: ShellLinesGate | undefined;
    /** A turn was under way when its session last ran: an exit ends the turn, and forgets it. */
    midTurn?: boolean;
    /** What this run's launch read of the workspace's verdict; unset until it has. */
    launchedUntrusted?: boolean;
    /** The provider it runs on: whose rate-limit login holds it (Tynn #793). */
    provider: string;
    /** The ledger, with arrival times. Timestamps are recorded HERE because this is where the
     *  event arrives — the wire carries none, and a time invented later would be a guess. */
    rows: TimedEvent[];
    startedAt: number;
    /** This run's id, on every row it records: what tells its rows from the history's (thread-store `RUN_FIELD`). */
    runId: string;
    nextRowId: number;
    /** The action keys already sounded (Tynn #766 C): cleared when a turn ends. */
    readonly sounded: Set<string>;
    /** The MCP servers this session was STARTED with, by name — what the Agent view says it has. */
    mcp: readonly string[];
    /** What its provider takes in a prompt beyond text. */
    accepts: PromptAccepts;
    /** Whether this run resumed a conversation (the record's thread id) — what its run marker says. */
    resumed: boolean;
    /** Whether its driver DECLARES a turn cancel (`turnCancelFor`); the session's own driver must also have one. */
    cancelDeclared: boolean;
    /** Which run this is, unique in this host — what tells a restarted agent's session from the one before it. */
    run: number;
    /** What `probe()` reports from the rows, kept as they arrive (core/live-readings.ts) — never read again from all of them. */
    readings: LiveReadings;
    /** What it still has running in the background (core/background-count.ts), kept like the readings. */
    background: BackgroundCount;
    /** What of it holds a move to another account (Tynn #1542, core/move-hold.ts), from which switch on, and when to look again. */
    readonly holding: HoldReading;
    switchSeen?: { readonly to: string; readonly at: number } | undefined;
    holdLook?: { readonly at: number; readonly cancel: () => void } | undefined;
    /** Its helpers, folded from its rows as they arrive (Tynn #1426), and when the next of their ends is told. */
    readonly helpers: Helpers;
    helpersDue?: { readonly at: number; readonly cancel: () => void } | undefined;
    /** The row that says where this run begins, made once: the same object on every read, so the window's patch keeps it. */
    marker: TimedEvent;
    /** This run's rows numbered on from the history's turns (`base`), kept as they arrive; `null` until needed. */
    numbered: { base: number; n: number; rows: TimedEvent[] } | null;
    /** The ledger last served, for the history it was served with: ONE array per run, grown in place as rows arrive (see `rowAdded`); `null` = rebuild it. */
    ledger: { history: object | null; rows: TimedEvent[] } | null;
    /** The account this run was launched on (Tynn #1011), and its Claude directory; absent when no book is composed. */
    account?: AccountRecord;
    launchedConfigDir?: string | null;
    /** A move to a new active account (Tynn #1011): the account it came from, to go back to if this run does not come up. */
    movedFrom?: AccountRecord;
    /** Work waits here for the move to the active account (`#waitsForMove`, Tynn #1190). */
    heldForMove?: boolean;
    /** Work waits here while Genie's record of the earlier chat is read (Tynn #1244): the first prompt carries it. */
    readingRecord?: boolean;
    /** Work waits here for a reading of its account's usage to leave (Tynn #1378): its message says so. */
    waitsForReading?: boolean;
    /** The person moves it now, or its account is to go (Tynn #1480): it does not wait for work, and goes once nothing is in the way. */
    moveAsked?: boolean;
    /** Work waits here while what the run before had in the background is looked up (Tynn #1119), which is this if it is known already. */
    readingCut?: { readonly known: CutBefore | undefined } | undefined;
    /** It starts that work again, ahead of everything else (core/bring-back.ts). */
    bring?: BringBack | undefined;
    /** What it is told of it with its next message instead, and all that is held for that message. */
    heldCut?: CutWork | undefined;
    heldWords?: readonly string[] | undefined;
    /** Genie's own word for that message: of trust, or its instructions. A newer one takes its place. */
    heldGenie?: HeldWord | undefined;
    /** The one line the chat shows of `heldWords`. */
    heldShownAs?: string | undefined;
    /** How long this move has been waited for (Tynn #1248): `due` after MOVE_BOUND_MS, `last` after MOVE_EDIT_MS more. */
    moveWait?: { due: boolean; last: boolean; timer: ReturnType<typeof setTimeout> | undefined };
    /** The next look at whether it moves, one at a time. */
    moveLook?: { timer: ReturnType<typeof setTimeout>; dropped: () => void };
    /** What it was last said to do before it follows to the account Genie went back to (Tynn #1428). */
    saidDoes?: string | undefined;
    /** This run is a move's: its chat is told once it is up. */
    sayRunning?: boolean;
    /** What it is owed is being looked up in its chat, to be handed over. */
    handing?: number;
    /** Genie wants to start it again to reconnect a tool server (`whenBetween`, Tynn #1483): it waits for a moment that cuts nothing. */
    restartAsk?: { due: boolean; timer: ReturnType<typeof setTimeout> | undefined; look: ReturnType<typeof setTimeout> | undefined; readonly done: (may: boolean) => void } | undefined;
    /** The servers it was given, as they were given: where one that failed is asked (Tynn #1483). Their headers hold keys. */
    servers?: readonly McpServer[];
    /** Its minute is over (`#bringBack`), and something else still held what waited: that goes into the turn that runs, not after it. */
    intoTurn?: boolean | undefined;
    /** What waited goes to this run after all, now: not held again for the same move. */
    releasing?: boolean;
    /** The record and folder this run was started with: what a move to another account starts again (Tynn #1011). */
    startRecord?: AgentRecord;
    cwd?: string;
    /**
     * A FRESH READ OF THE VERDICT FOUND THIS RUN'S WORKSPACE TRUSTED (Tynn #364), and no turn has started since: the work
     * that waited for that read may go. A turn starting spends it, so the next work reads again.
     */
    freshTrust?: boolean;
    /** The read of the verdict in flight for this run, if any: one at a time. */
    readingVerdict?: boolean;
    /** Its launch left the project's Claude settings out, for a plugin that comes with them (Tynn #1192). */
    withoutProject?: boolean;
    /** Whether its setting asked when it was launched (Claude): the plugins a session has are those of its launch. */
    launchAsked?: boolean;
    /** It asks nothing: "all tools" in a trusted workspace. A stricter setting ends it at once (`cutForSetting`). */
    unasked?: boolean;
    /** Where the settings have switched that off since: it is started again when it is quiet. */
    bypassOff?: string | null;
    /** The driver's guard against plugins (core/plugin-guard.ts): asked for at its launch, and whether Genie counts on it. */
    guard?: 'counted-on' | 'asked' | 'missing';
    /** The guard ended it over a plugin, and Genie starts it again (Tynn #1541): without the one named, where it names one. */
    startAgain?: { readonly cut: boolean; readonly without: string | null };
    /** The plugins that launch named to be left out, though their marketplace is one of the person's. */
    disabled?: readonly string[];
    /** One that would have been, had it been there. */
    added?: { readonly name: string; readonly where: string } | null;
    /** Plugins were left out of it that "all tools" has. */
    leftOut?: boolean;
    /** The person's plugins that launch left out because of the folder it works in (workspace-plugins.ts `notUsedHere`). */
    notHere?: readonly string[];
    /** A plugin of the project's that came since this run's launch. */
    projectPlugin?: PluginSeen | null;
    /** The same for what `keptPlugin` finds. `gone`: a new start does not have it. */
    module?: 'there' | 'gone';
    /** Whether its setting asked when that was last followed: a record changes for many reasons. */
    asks?: boolean;
    /** When that look ended (ms): it covers the work of that moment, and a turn starting spends it. */
    lookedAt?: number | undefined;
    looking?: boolean;
    /** The last look came to nothing, and the person was told. */
    lookFailed?: boolean;
    /** One of those holds its work; the words said about it. */
    moduleSaid?: string | null;
}

/** How long one look at the plugins covers the work that waited for it. */
const LOOK_COVERS_MS = 1_000;
/** How soon a plugin that holds an agent's work is looked for again. */
const MODULE_AGAIN_MS = 5_000;
/** Its old run is known to have ended, but for a command it had started: a new one may start. */
const hasEnded = (verdict: StopVerdict | null): boolean => verdict !== null && (verdict.verified || verdict.commandsOnly === true);
/** `shownAs`: the line the chat shows in its place. */
interface HeldWord { readonly text: string; readonly shownAs?: string; readonly sent?: () => void }

/** Where the links to agents' helpers are kept. */
export interface HelperKeep {
    load(agentId: string): readonly HelperMemo[];
    save(agentId: string, memos: readonly HelperMemo[]): Promise<void>;
}

/** The workspace's verdict read now (Tynn #364): the person's own yes as it is, or a fresh read of everything else. */
export interface VerdictNow {
    /** The person's own yes stands: no read is needed. */
    durable(record: AgentRecord): boolean;
    /** Read the verdict again, now. `true` = trusted. */
    read(record: AgentRecord): Promise<boolean>;
}

/** A stopped agent's ledger before its history is read: one empty array, so two reads are the same ledger. */
const NO_ROWS: readonly TimedEvent[] = [];
/** What ended the process before, said to the agent. */
function endedWords(how: StartHow): string {
    if (how.why === 'account-move' && how.movedFrom && how.account) return `Genie moved you from ${how.movedFrom.label} to ${how.account.label}, in a new Claude process.`;
    if (how.why === 'account-move-back' && how.account) return `Genie could not move you to another account, so you run on ${how.account.label} again, in a new Claude process.`;
    if (how.why === 'boot-restore') return 'Genie was started again, and you with it, in a new Claude process.';
    if (how.why === 'called-off') return 'Genie stopped you for a restart that was called off, and started you again in a new Claude process.';
    if (how.why === 'cli-update') return 'Claude Code was updated, so Genie restarted you in a new process.';
    if (how.why === 'settings') return 'Genie ended your session because what this agent may do without asking has changed, and started it again in a new Claude process.';
    return 'You were restarted, in a new Claude process.';
}
const NOT_TOLD = 'The agent was not told to carry on: ';
/** What a run ended with in the background. `paused`: the person had stopped the agent. */
/** `withNext`: it did nothing when it moved, so it is told with the work it moved for (Tynn #1480). */
interface CutBefore { readonly cut: CutWork; readonly paused: boolean; readonly withNext?: boolean }
/** `turn`: they are about the turn that was cut, and void when it turns out never to have begun (Tynn #1214). */
/** `keep`: not a word of Genie's about the run, but a message for the next one that could not be written down yet (Tynn #1535). */
/** `cut`: they say that its turn was cut, with whatever else. */
interface OwedWords { readonly id: string; readonly text: string; readonly by: string | null; readonly turn?: true; readonly cut?: true; keep?: true }

/** So many ids of messages taken are kept, for one that is sent again because its answer was lost. */
const TAKEN_KEPT = 500;

/** Every helper a cut run's work names: those cut, those that were over with work of their own, and those that started one of its tasks. */
const helpersIn = (cut: CutWork): ReadonlySet<string> => new Set([...cut.subagents.flatMap((s) => [s.id, s.owner ?? s.id]), ...(cut.over ?? []).map((s) => s.id), ...cut.tasks.flatMap((t) => t.owner ?? [])]);

/** An agent that was ended in order to be started again, and is not up yet (`SessionHost.#startsAgain`). `stopped`: by the person since. */
interface StartsAgain {
    /** How many are at it now, and how many were taken since that stop. */
    tries: number;
    taken: number;
    readonly accepts: PromptAccepts;
    cut: boolean;
    readonly failed?: { readonly prompt: OverloadedPrompt; kept: boolean } | undefined;
    stopped?: { readonly cutting: boolean; readonly kept: Set<string>; readonly between?: Between | undefined } | undefined;
}
/**
 * One try to start such an agent again. `over`: it ended, with a start or without. `wanted`: asked right before the start; not once the person
 * pressed Stop. One that `yields` is not wanted either once the agent was started, or a later try was taken since the same stop (Tynn #1685);
 * that later one still is.
 */
export interface AgainTry { over(): void; wanted(how?: { readonly yields: true }): boolean }

export class SessionHost {
    /** Serialises one agent's draft actions: two rapid Send presses must never deliver the same draft twice. */
    readonly #promptActions = new Map<AgentId, Promise<void>>();
    /**
     * GENIE'S WORDS AN AGENT IS OWED (Tynn #1248): that its turn was cut, and to carry on. Here from the moment a move or a Restart has
     * them until the agent's provider took them, or they are in its chat as a message not delivered. `id`: the message's, once written.
     */
    readonly #owedWords = new Map<AgentId, Set<OwedWords>>();
    /** Agents whose last run ended before they had read what its turn began with: that message goes again, and no turn was cut. */
    readonly #neverBegan = new Set<AgentId>();
    readonly #userData: string;
    readonly #store: () => SessionStore;
    readonly #driverFor: DriverFor;
    readonly #activeAccount: ((provider: string) => AccountRecord | null) | undefined;
    readonly #threadInAccount: (threadId: string, configDir: string | null, provider: string) => 'present' | 'absent' | 'indeterminate';
    readonly #chatReady: ((record: AgentRecord, account: AccountRecord, free: boolean) => void) | undefined;
    /** The chat a run of the agent was told by Claude Code itself that there is none of (Tynn #1244): its next start does not ask for it again. */
    readonly #refusedChat = new Map<AgentId, string>();
    readonly #launchBlocked: ((account: AccountRecord) => string | null) | undefined;
    readonly #launchWaits: ((account: AccountRecord, ms?: number) => string | null) | undefined;
    readonly #folderFree: ((account: AccountRecord) => Promise<void>) | undefined;
    readonly #launchHeld: ((provider: string) => string | null) | undefined;
    readonly #onAccountUsed: ((account: AccountRecord) => void) | undefined;
    readonly #onMovesChanged: (() => void) | undefined;
    /** Tynn #1089: an agent's limit hold began or ended (what the active-out rule acts on). */
    readonly #onHeldChanged: ((provider: string) => void) | undefined;
    readonly #startUnexplained: ((provider: string) => string | null) | undefined;
    readonly #onTurnSignIn: ((account: AccountRecord, signedIn: boolean, startedAt: number) => void) | undefined;
    readonly #accountKey: ((account: AccountRecord) => Promise<KeyForLaunch>) | undefined;
    readonly #keysRead: (() => Promise<boolean>) | undefined;
    /** Agents whose chat was not looked at, for want of a key. */
    readonly #waitForKeys = new Set<AgentId>();
    readonly #saveNote: ((provider: string, accountId: string, room: Headroom | null) => SaveNote) | undefined;
    /** Starts a sign-in in their account's folder refused (Tynn #1011), as they were asked: started when the sign-in is over (`launchUnblocked`). */
    readonly #blockedStarts = new Map<AgentId, { readonly record: AgentRecord; readonly cwd: string; readonly how: StartHow; readonly reason: string; readonly held: boolean }>();
    /** The Claude folder of each run that is stopping, or that a stop could not end: its process is in that folder until it has ended. */
    readonly #stoppingIn = new Map<AgentId, { readonly provider: string; readonly dir: string | null }>();
    /** Agents whose run was ended for a stricter setting and is not started again yet. */
    readonly #cutting = new Set<AgentId>();
    /** Started again by Genie over a plugin fetched since the start (Tynn #1541), and not answered since: the next one to come is left out. */
    readonly #syncedAgain = new Set<AgentId>();
    /** Agents Genie ended to start them again, from that end until the new run: also while its start waits (`#blockedStarts`). */
    readonly #betweenStarts = new Map<AgentId, Between>();
    /** The plugins a session of an agent was ended over: its next starts leave them out, unless they are among the person's by then. */
    readonly #endedOver = new Map<AgentId, EndedOver[]>();
    /** Agents that had a run which asked nothing in this conversation (`later` in command-files.ts). */
    readonly #ranUnasked = new Set<AgentId>();
    /** Agents being moved to the active account now (Tynn #1011), or started again for a new tool setting: one at a time per agent. */
    readonly #moving = new Set<AgentId>();
    /** What the windows read of an agent between its two processes (Tynn #1248): restarting, on which account; never "stopped". */
    readonly #betweenRuns = new Map<AgentId, LiveSession>();
    /** What a move cut, until its new run is up: said again to the run it goes back to when it is not (Tynn #1248). */
    readonly #cutByMove = new Map<AgentId, CutBefore & { readonly of: MoveCut }>();
    /** What was taken under a window's id, the newest of them, with its answer (Tynn #1718). */
    readonly #taken = new Map<string, Sent | Promise<Sent>>();
    /** A provider's command typed to an agent that moves first (Tynn #1480): it runs where the agent is then. */
    readonly #commandAfterMove = new Map<AgentId, { readonly name: string; readonly text: string; readonly by: string | null; readonly sendId?: string | undefined }>();
    /** Messages an ended run left that are a provider's command (Claude's `/compact`): the next run sends each alone, so it is run and not read. */
    readonly #commandsLeft = new Set<string>();
    /** One agent starts moving every MOVE_GAP_MS on this machine: until then the others wait here, still working. */
    #moveGap: Promise<void> | null = null;
    #lastMoved: AgentId | null = null;
    readonly #inLine = new Set<AgentId>();
    /** Of the agents in `#moving`, those whose new run has been started. */
    readonly #moveStarted = new Set<AgentId>();
    /** What the agent's last run here ended with in the background (Tynn #1119), until its next one has it. Absent = no run of it ended here. */
    readonly #cutAtStop = new Map<AgentId, CutBefore>();
    /** Runs that ended before the saved chat was read for what the one before them had running (Tynn #1119): the next one looks past them. */
    readonly #cutUnread = new Map<AgentId, string[]>();
    /** Every move scheduled or under way, from the switch to the owed prompts handed to the new run (`moved`, Tynn #794). */
    readonly #moves = new Set<Promise<void>>();
    /** The account each agent was last told it could not move to: told once per account, not on every turn. */
    readonly #toldStayed = new Map<AgentId, string>();
    /** Tynn #1084: an agent that cannot move to the active account (`to`), and why, in plain words, for its row and the panel. */
    readonly #stayedWhy = new Map<AgentId, { readonly to: string; readonly why: string; /** It went back: what the provider said. */ readonly said?: string }>();
    /** Per provider, the account that did not start an agent since the last switch, and when the first one went back. */
    readonly #failedMove = new Map<string, { readonly to: { readonly id: string; readonly label: string }; readonly at: number }>();
    /**
     * WHAT AN AGENT SHOWS ON ITS WAY BACK from an account that did not start it (Tynn #1248): it restarts, it is not broken. It stays,
     * as a failure, only when the agent could not start where it came from either. Its next start clears it.
     */
    readonly #wayBack = new Map<AgentId, LiveSession>();
    readonly #mcpServersFor: ((record: AgentRecord) => readonly McpServer[]) | undefined;
    readonly #untrustedFilesFor: ((record: AgentRecord) => Promise<GenieInstructionFiles | null>) | undefined;
    readonly #pluginGuard: PluginGuardMemory | undefined;
    readonly #administratorsPolicy: ((configDir: string) => Promise<AdministratorsPolicy>) | undefined;
    /** What each agent's chat was told of an administrator's settings: once. */
    readonly #guardSaid = new Set<string>();
    readonly #withoutProjectFilesFor: ((record: AgentRecord) => Promise<GenieInstructionFiles>) | undefined;
    /** What was last said of a project's plugin, by agent: said once, not at every start. */
    readonly #pluginSaid = new Map<AgentId, string>();
    readonly #endToolCalls: ((agentId: AgentId, intent: CancelIntent) => number) | undefined;
    readonly #workspaceMcpOffFor: ((record: AgentRecord) => readonly string[]) | undefined;
    readonly #untrustedNow: ((record: AgentRecord) => boolean) | undefined;
    readonly #verdictNow: VerdictNow | undefined;
    readonly #markGenieWords: ((agentId: AgentId) => void) | undefined;
    readonly #prepareMcpServers: ((record: AgentRecord, cwd: string, signal: AbortSignal) => Promise<readonly McpServer[]>) | undefined;
    readonly #builtInMcpServers: readonly McpServer[];
    readonly #appMcpServersFor: ((record: AgentRecord) => readonly McpServer[]) | undefined;
    readonly #onTurnNumbered: ((agentId: AgentId, n: number) => void) | undefined;
    readonly #onProviderStop: ((agentId: AgentId, stops: ProviderStopRecord | null) => void) | undefined;
    readonly #helperLinks: HelperKeep | undefined;
    readonly #onPlan: ((agentId: AgentId, steps: readonly { content: string; status: string }[]) => void) | undefined;
    readonly #onAction: ((agentId: AgentId, kind: AgentActionKind | 'started' | 'replied' | 'limited' | 'resumed') => void) | undefined;
    readonly #onTurnEnd: ((agentId: AgentId, cause: 'interrupted' | 'restarted' | 'provider-stopped') => void) | undefined;
    readonly #onPersonTurn: ((agentId: AgentId) => void) | undefined;
    readonly #onHeadroom: ((provider: string, headroom: Headroom, stamp?: ReadingStamp) => void) | undefined;
    readonly #noteLeftOut: ((agentId: AgentId, left: readonly McpLeftOut[]) => Promise<readonly McpLeftOut[]>) | undefined;
    readonly #codexSwitchOffered: ((record: AgentRecord) => CodexSwitchOffered) | undefined;
    readonly #onMcpServers: ((agentId: AgentId, reports: readonly McpServerReport[]) => void) | undefined;
    /** The workspace's managed-service variables now, for a session starting (serviceEnvDriverOptions). Absent = none. */
    readonly #serviceEnvFor: ((workspaceId: string) => Readonly<Record<string, string>>) | undefined;
    readonly #prepareAccount: ((account: AccountRecord) => void) | undefined;
    readonly #agentHomes: (() => AgentHomes) | undefined;
    readonly #accountReady: ((account: AccountRecord) => string | null) | undefined;
    readonly #trustedLaunch: ((account: AccountRecord, cwd: string) => void) | undefined;
    readonly #clock: () => number;
    readonly #running = new Map<AgentId, Running>();
    /** Sessions stopped whose writes may still be in flight — what `settled()` waits for besides the running ones. */
    readonly #stopped = new Set<AgentSession>();
    /** Each agent's recorded history, read once per run: `before` is the run it was read for (`null` = not running). */
    readonly #histories = new Map<AgentId, { before: number | null; rows: readonly TimedEvent[]; turns: number } | 'loading'>();
    /** The number of each agent's latest read of its record: an earlier one that ends later is not taken. */
    readonly #historyReads = new Map<AgentId, number>();
    /**
     * WHAT EACH AGENT'S LEDGER LAST SHOWED (Tynn #647): while a new run's history is being read — the first send after a
     * quiet spell starts a session, a restart starts a run — the rows already shown stand in for it, so no reply a person
     * saw disappears until the read lands. It used to be this run's rows alone, leaving only the inbox's mail rows.
     */
    readonly #lastShown = new Map<AgentId, readonly TimedEvent[]>();
    readonly #renamedRows = new WeakMap<TimedEvent, TimedEvent>();
    /** The stand-in each agent's ledger is serving, and the run it was built for (`before`, as `#histories`). */
    readonly #standIns = new Map<AgentId, { before: number | null; rows: readonly TimedEvent[] }>();
    #listeners = new Set<(agentId: AgentId) => void>();
    #runs = 0;

    /** Why a start was refused, by agent. Reported, never swallowed. */
    readonly refusals = new Map<AgentId, string>();
    /**
     * Session ids the PROVIDER reported and Genie refused to keep, by agent.
     *
     * Not silence. An agent whose id was refused cannot be resumed, which means its
     * conversation will not survive a restart — a real degradation, and one the user has to be
     * able to learn about. Held here rather than painted red: the turn in progress is fine,
     * and failing it would be a worse lie in the other direction.
     *
     * **Surfacing this is not built yet** and is named as an open item rather than quietly
     * dropped. It is recorded, with the value, so it is diagnosable today.
     */
    readonly unusableThreadIds = new Map<AgentId, string>();

    readonly #processTree: ProcessTree | undefined;
    readonly #stopGraceMs: number;
    readonly #readLater: (ms: number, fire: () => void) => () => void;
    /** The sessions' retry timer (an overload's wait); injected by a test, else each session's own `setTimeout`. */
    readonly #retryLater: ((ms: number, fire: () => void) => () => void) | undefined;
    readonly #lifecycle: SessionLifecycle | undefined;
    readonly #startReportMs: number;
    /** Stops still in their grace or verification, by agent: a start waits for them (hosting plan 1.3). */
    readonly #ending = new Map<AgentId, Promise<StopVerdict>>();
    /** The last stop's verdict, by agent — what `ended()` answers once the stop is over. */
    readonly #verdicts = new Map<AgentId, StopVerdict>();
    /** A previous run's processes that a stop could not end: no new run starts beside them. */
    readonly #leftovers = new Map<AgentId, readonly ProcessInfo[]>();
    readonly #onThreadId: ((agentId: AgentId, threadId: string, provider: AgentRecord['provider']) => void) | undefined;
    readonly #onCarryOverSent: ((agentId: AgentId, sent: NonNullable<AgentRecord['carryOver']>) => void) | undefined;
    readonly #onRedockSent: ((agentId: AgentId, at: string) => void) | undefined;
    readonly #comms: ((agentId: AgentId, since: number) => Comms | null) | undefined;
    readonly #heldElsewhere: ((record: AgentRecord) => string | null) | undefined;

    /**
     * `processTree` is INJECTABLE, and that is not a convenience — it is a safety fix.
     *
     * `AgentSession` falls back to the real system process tree, which on Windows shells out
     * to PowerShell to enumerate descendants and then **kills** whatever appeared between
     * start and stop. With the host not passing one, every unit test that started a session
     * was spawning PowerShell and calling `killTree` on live pids — including, potentially, a
     * sibling vitest worker.
     *
     * Found by a flake: one run of `stopAll` failed at 6.5 seconds for a test that does no I/O.
     * The duration was the tell. A flaky test is a test telling you something.
     */
    constructor(options: {
        userData: string;
        driverFor?: DriverFor;
        /** The host book's ONE active account per provider (Tynn #751), which every agent launches on; absent only for standalone legacy hosts/tests. */
        activeAccount?: (provider: string) => AccountRecord | null;
        clock?: () => number;
        processTree?: ProcessTree;
        /**
         * The provider identified its conversation, and it is a value Genie is willing to keep.
         *
         * Called at most once per session, with an id that has already passed
         * `threadIdIsResumable`. The listener's job is to persist it — without one, nothing
         * ever writes a thread id down and every restart begins a new conversation while every
         * test about resume passes.
         */
        onThreadId?: (agentId: AgentId, threadId: string, provider: AgentRecord['provider']) => void;
        /** A provider switch's carry-over went with a turn that replied (Tynn story #380): the record's is cleared. `sent` is which one. */
        onCarryOverSent?: (agentId: AgentId, sent: NonNullable<AgentRecord['carryOver']>) => void;
        onRedockSent?: (agentId: AgentId, at: string) => void;
        /**
         * The agent's record AS IT IS NOW (the registry's), for what is decided per call rather than at start — a Claude
         * agent's tool setting (genie#1188). Absent = the record the session started with.
         */
        currentRecord?: (agentId: AgentId) => AgentRecord | null;
        /**
         * The MCP servers an agent's session starts with — Genie's own, carrying that agent's caller key. Late-bound:
         * the MCP server starts after the host. Absent = none.
         */
        mcpServersFor?: (record: AgentRecord) => readonly McpServer[];
        /** Genie's own files when this agent's workspace is not trusted, or `null` when it is. Asked before each launch; a failure starts nothing. */
        untrustedFilesFor?: (record: AgentRecord) => Promise<GenieInstructionFiles | null>;
        /**
         * A PROJECT'S OWN CLAUDE PLUGINS LOAD UNDER "ALL TOOLS" (Tynn #1192; workspace-plugins.ts). Genie's own files for an agent that
         * starts without the project's Claude settings. Absent = nobody looks.
         */
        withoutProjectFilesFor?: (record: AgentRecord) => Promise<GenieInstructionFiles>;
        /** Where the driver's guard against plugins is not in force (core/plugin-guard.ts). Absent = the driver has none, and Genie does without. */
        pluginGuard?: PluginGuardMemory;
        /** What an administrator says about a session's rules, for that account's folder (admin-policy.ts). Absent = nothing. */
        administratorsPolicy?: (configDir: string) => Promise<AdministratorsPolicy>;
        /** Ends every Genie tool call still running for the agent whose turn is cancelled (Tynn #702; main/mcp-interrupt.ts). */
        endToolCalls?: (agentId: AgentId, intent: CancelIntent) => number;
        /** The MCP servers this agent's workspace has off by default (Tynn #628). Asked before each launch. Absent = none. */
        workspaceMcpOffFor?: (record: AgentRecord) => readonly string[];
        /** Genie's own words are in this agent's thread now (`AgentRecord.genieWordsInThread`). */
        markGenieWords?: (agentId: AgentId) => void;
        /** The workspace's verdict as last read, for what is decided per call: a shell call's answer. Absent = what the launch read. */
        untrustedNow?: (record: AgentRecord) => boolean;
        /**
         * THE VERDICT READ NOW, for work reaching a run launched trusted (Tynn #364): the verdict kept can be up to a slow
         * pass old (15 s on Windows), and a workspace trusted only because nothing in it would run may hold something that
         * would by now. Absent = the verdict as last read (`untrustedNow`) decides alone.
         */
        verdictNow?: VerdictNow;
        /** Private session credentials, prepared before constructing or starting either provider. */
        prepareMcpServers?: (record: AgentRecord, cwd: string, signal: AbortSignal) => Promise<readonly McpServer[]>;
        /**
         * THE SERVERS GENIE PROVIDES (Tynn #1017; core/agent-mcp.ts BUILT_IN_MCP_SERVERS, the Fancy Dev Kit's `fancy-ui`).
         * Handed to every session after the servers above, except one switched off for the agent or its workspace
         * (mcpOffFor): off, the provider is not given it at all, so it costs the agent no context. Absent = none.
         */
        builtInMcpServers?: readonly McpServer[];
        /**
         * THE MCP SERVERS OF ITS WORKSPACE'S APPS THAT THIS AGENT IS GIVEN (Tynn #1033; core/app-mcp.ts), each where it is now. Asked
         * before each launch; handed after the servers above and never in place of one of them, and none in a run that is not trusted.
         */
        appMcpServersFor?: (record: AgentRecord) => readonly McpServer[];
        /**
         * A turn STARTED and took its number — main writes it to the record (`lastTurn`) for the next start. At the start,
         * not the end: a turn cut off by an exit or a quit had already taken its number, and the next run numbered it again.
         */
        onTurnNumbered?: (agentId: AgentId, n: number) => void;
        /** Its provider stopped a turn, or that is over (Tynn #1804): kept on the record, for the next start. */
        onProviderStop?: (agentId: AgentId, stops: ProviderStopRecord | null) => void;
        /**
         * A PLAN ARRIVED — Genie's `plan` tool or the provider's own — with its readable steps. Main keeps it on the record
         * (`plan`), and the next run is seeded with it: the owner, 2026-10-21, "The plan loaded in genie should survive a
         * restart, how else will agents know what to pick up on."
         */
        onPlan?: (agentId: AgentId, steps: readonly { content: string; status: string }[]) => void;
        /** What is kept of its helpers across a restart (Tynn #1426, main/helper-links.ts). Absent = nothing is. */
        helperLinks?: HelperKeep;
        /**
         * WHAT AN AGENT DID (Tynn #766 row C): each action once — started, a reply ended, a tool call by its provider's
         * category, its plan (once a turn), being stopped — and for a whole login, its rate limit and the resume. Main
         * pushes it to the window, which plays the sound the person chose for it.
         */
        onAction?: (agentId: AgentId, kind: AgentActionKind | 'started' | 'replied' | 'limited' | 'resumed') => void;
        /**
         * A TURN THAT ENDED BUT WAS NOT A REPLY, by a stop that was not the person's (Tynn #754): `interrupted` = it ended and
         * the same session can take another; `restarted` = Genie ended the run and started a new one on the same conversation
         * (an interrupt the provider did not confirm). The plan keepalive nudges both; a reply is `onAction`'s `replied`.
         */
        onTurnEnd?: (agentId: AgentId, cause: 'interrupted' | 'restarted' | 'provider-stopped') => void;
        /**
         * WHETHER A THREAD CAN BE RESUMED UNDER AN ACCOUNT (Tynn #1011): prism-acp's `probeSessionStore(threadId, { configDir })`
         * by default. Asked before an agent is moved to a new active account; anything but `present` keeps it where it is.
         */
        threadInAccount?: (threadId: string, configDir: string | null, provider: string) => 'present' | 'absent' | 'indeterminate';
        /** Before a start or a move on that account (Tynn #1244): its folder leads to the machine's chats, the agent's own among them. `free`: nothing runs in it. Never throws. */
        chatReady?: (record: AgentRecord, account: AccountRecord, free: boolean) => void;
        /** Why nothing may launch in that account's folder now (a sign-in is running there, Tynn #1011), or `null`. */
        launchBlocked?: (account: AccountRecord) => string | null;
        /** Why it waits for its account's folder a moment, or `null` (Tynn #1378): asked only by a start that nothing else is in the way of, and before a turn, which waits `ms` at most. */
        launchWaits?: (account: AccountRecord, ms?: number) => string | null;
        /** The same, waited for: a start that goes on with what the agent was doing is not put off, it comes after. */
        folderFree?: (account: AccountRecord) => Promise<void>;
        /** Why that provider's agents wait for now (its CLI may be replaced, Tynn #1153), or `null`: progress, not a failure (Tynn #1159). */
        launchHeld?: (provider: string) => string | null;
        /** An agent launched on this account (Tynn #1084): its first use, so its usage can be read (the probe's own rules apply). */
        onAccountUsed?: (account: AccountRecord) => void;
        /** An agent turned out to stay on its account, or stopped staying (Tynn #1084): the Accounts panel's count changed. */
        onMovesChanged?: () => void;
        onHeldChanged?: (provider: string) => void;
        /** A start failed and nothing explains it (Tynn #1525): ask for a check of that CLI, and say why the last one found it does not run, or `null`. */
        startUnexplained?: (provider: string) => string | null;
        /** What a turn that ended said of its account's sign-in (Tynn #1462): it replied, or it ended signed out. `startedAt`: when its run began. */
        onTurnSignIn?: (account: AccountRecord, signedIn: boolean, startedAt: number) => void;
        /** The key of an account that works with one (Tynn #1452), read for one start. Without this such an account starts nothing. */
        accountKey?: (account: AccountRecord) => Promise<KeyForLaunch>;
        /** Whether every such key was read, or is gone: what an old chat repeats of one is known then. Until it is, none is put back ({@link SessionHost.keysAnswered}). */
        keysRead?: () => Promise<boolean>;
        /** Whether an agent on this account is told to save its limit, asked as each prompt goes (Tynn #1441; core/save-note.ts). */
        saveNote?: (provider: string, accountId: string, room: Headroom | null) => SaveNote;
        /** The person wrote to an agent (a message of their own starts a turn): the plan keepalive's count starts again. */
        onPersonTurn?: (agentId: AgentId) => void;
        /** Each agent's headroom reading, with its provider: the Dashboard header's one-per-provider indicator (main buffers). */
        onHeadroom?: (provider: string, headroom: Headroom, stamp?: ReadingStamp) => void;
        /** Each MCP server's state as an agent's provider reports it (genie#1202): main decides whether one is missing. */
        onMcpServers?: (agentId: AgentId, reports: readonly McpServerReport[]) => void;
        /** The entries of Codex's files an agent was started without (Tynn #1246), kept on its record; back come those not said yet. */
        noteLeftOut?: (agentId: AgentId, left: readonly McpLeftOut[]) => Promise<readonly McpLeftOut[]>;
        /** Whether the damaged entry of a workspace's .codex/config.toml can be switched off (codex-config-off.ts). */
        codexSwitchOffered?: (record: AgentRecord) => CodexSwitchOffered;
        serviceEnvFor?: (workspaceId: string) => Readonly<Record<string, string>>;
        /** Make that account's folder ready for a launch in it (Tynn #1182). Never throws. */
        prepareAccount?: (account: AccountRecord) => void;
        /** Every account's folder, the main ones too. */
        agentHomes?: () => AgentHomes;
        /** Why nothing may start in that account's folder now, or `null` (Tynn #1190): its conversations must be the shared ones. */
        accountReady?: (account: AccountRecord) => string | null;
        /** Just before a start on that account in a workspace READ as trusted (Tynn #1190); never for one that is not, or was not asked about. */
        trustedLaunch?: (account: AccountRecord, cwd: string) => void;
        /**
         * Who this agent exchanged AgentInbox mail with since `since` (its session start) — the Dashboard's comms
         * cell and the collaborator reveal (core/comms.ts). Late-bound: the inbox exists after the host. Absent or
         * `null` = not measured, and the cell stays blank rather than claiming nobody.
         */
        comms?: (agentId: AgentId, since: number) => Comms | null;
        /**
         * Something else is running an agent in this one's workspace and holds it — doctor mode beside this Genie
         * (core/genie-running.ts). Answers the reason, or `null` when it may start. Absent = nothing holds anything.
         */
        heldElsewhere?: (record: AgentRecord) => string | null;
        /**
         * THE RATE-LIMIT GATE (Tynn #793): one per provider login, fed every session's readings. When it closes, every
         * agent on that provider is held; a timer (`schedule`, no polling) wakes the host at the gate's resume time.
         * Defaults: a 2-minute margin, the real setTimeout.
         */
        rateLimit?: {
            gate?: RateLimitGate;
            schedule?: (ms: number, fn: () => void) => () => void;
            /**
             * The provider's signed-in account now (`accountIdentityFrom` of its status command), `null` when there is
             * nothing to tell it by. Asked for a HELD login only, when the hold begins and at each re-read: a different
             * account releases every agent held on it (Tynn #699). Absent = an account switch is noticed only by a Log in.
             */
            accountOf?: (provider: string) => Promise<string | null>;
        };
        /** The folders a provider keeps its own copies of conversations under (Tynn #1251, `chatHomesOf`). Absent = nothing is put back. */
        chatHomes?: (provider: string) => readonly string[];
        /** Where the threads are kept. Default: the durable file store under `userData` — a test may hand in its own. */
        store?: () => SessionStore;
        /** A graceful stop's grace for a provider that has one (`gracefulEndFor`). Default `STOP_GRACE_MS`. */
        stopGraceMs?: number;
        /** The limit on a read of an agent's chat (`OWED_READ_MS`); for tests. Default `setTimeout`. */
        readLater?: (ms: number, fire: () => void) => () => void;
        /** Every session's retry timer (`AgentSessionOptions.retryLater`); for tests. */
        retryLater?: (ms: number, fire: () => void) => () => void;
        /** Every run's processes and how it ended — the ledger, the log, the Deck. Absent = told to nobody. */
        lifecycle?: SessionLifecycle;
        /** How long before a start that has not come up is reported. Absent = `START_REPORT_MS`. */
        startReportMs?: number;
    }) {
        this.#userData = options.userData;
        // ONE store for every thread this host reads and writes (genie#1340): it keeps each log's line count, so a run's
        // first write does not count a long thread again. Opened afresh per use, every count began from nothing.
        let shared: SessionStore | null = null;
        this.#store = options.store ?? (() => (shared ??= openDurableStore(sessionsDir(this.#userData))));
        this.#driverFor = options.driverFor ?? realDriverFor;
        this.#activeAccount = options.activeAccount;
        this.#threadInAccount = options.threadInAccount ?? realThreadInAccount;
        this.#chatReady = options.chatReady;
        this.#chatHomes = options.chatHomes ?? (() => []);
        this.#launchBlocked = options.launchBlocked;
        this.#launchWaits = options.launchWaits;
        this.#folderFree = options.folderFree;
        this.#launchHeld = options.launchHeld;
        this.#onAccountUsed = options.onAccountUsed;
        this.#onMovesChanged = options.onMovesChanged;
        this.#onHeldChanged = options.onHeldChanged;
        this.#startUnexplained = options.startUnexplained;
        this.#onTurnSignIn = options.onTurnSignIn;
        this.#accountKey = options.accountKey;
        this.#keysRead = options.keysRead;
        this.#saveNote = options.saveNote;
        this.#mcpServersFor = options.mcpServersFor;
        this.#untrustedFilesFor = options.untrustedFilesFor;
        this.#pluginGuard = options.pluginGuard;
        this.#administratorsPolicy = options.administratorsPolicy;
        this.#withoutProjectFilesFor = options.withoutProjectFilesFor;
        this.#endToolCalls = options.endToolCalls;
        this.#workspaceMcpOffFor = options.workspaceMcpOffFor;
        this.#untrustedNow = options.untrustedNow;
        this.#verdictNow = options.verdictNow;
        this.#markGenieWords = options.markGenieWords;
        this.#prepareMcpServers = options.prepareMcpServers;
        this.#builtInMcpServers = options.builtInMcpServers ?? [];
        this.#appMcpServersFor = options.appMcpServersFor;
        this.#onTurnNumbered = options.onTurnNumbered;
        this.#onProviderStop = options.onProviderStop;
        this.#onPlan = options.onPlan;
        this.#helperLinks = options.helperLinks;
        this.#onAction = options.onAction;
        this.#onTurnEnd = options.onTurnEnd;
        this.#onPersonTurn = options.onPersonTurn;
        this.#onHeadroom = options.onHeadroom;
        this.#onMcpServers = options.onMcpServers;
        this.#noteLeftOut = options.noteLeftOut;
        this.#codexSwitchOffered = options.codexSwitchOffered;
        this.#serviceEnvFor = options.serviceEnvFor;
        this.#prepareAccount = options.prepareAccount;
        this.#agentHomes = options.agentHomes;
        this.#accountReady = options.accountReady;
        this.#trustedLaunch = options.trustedLaunch;
        this.#clock = options.clock ?? (() => Date.now());
        this.#processTree = options.processTree;
        this.#stopGraceMs = options.stopGraceMs ?? STOP_GRACE_MS;
        this.#readLater = options.readLater ?? ((ms, fire) => { const timer = setTimeout(fire, ms); return () => { clearTimeout(timer); }; });
        this.#retryLater = options.retryLater;
        this.#lifecycle = options.lifecycle;
        this.#startReportMs = options.startReportMs ?? START_REPORT_MS;
        this.#onThreadId = options.onThreadId;
        this.#onCarryOverSent = options.onCarryOverSent;
        this.#onRedockSent = options.onRedockSent;
        this.#currentRecord = options.currentRecord;
        this.#comms = options.comms;
        this.#heldElsewhere = options.heldElsewhere;
        this.#gate = options.rateLimit?.gate ?? new RateLimitGate();
        this.#schedule = options.rateLimit?.schedule ?? ((ms, fn) => { const t = setTimeout(fn, Math.max(0, ms)); t.unref?.(); return () => clearTimeout(t); });
        this.#accountOf = options.rateLimit?.accountOf;
    }

    readonly #accountOf: ((provider: string) => Promise<string | null>) | undefined;
    /** The signed-in identity each held login was on when its hold began (`null`: not known yet), by login key. Forgotten when it opens. */
    readonly #heldAccount = new Map<string, string | null>();
    /** When each held login's account was last read: its own interval, so a login no session can read limits for is read too. */
    readonly #lastAccountRead = new Map<string, number>();

    /**
     * Read a held login's account: the first read is the one it is held on; a different one later releases it (Tynn #699).
     * `accountOf` reads the provider's own default home, so only the legacy account's login is read this way.
     */
    #readAccount(login: Login): void {
        const read = this.#accountOf;
        if (!read) return;
        const key = loginKey(login);
        void read(login.provider).then((account) => {
            if (account === null || !this.#heldAccount.has(key)) return;
            const was = this.#heldAccount.get(key) ?? null;
            if (was === null) { this.#heldAccount.set(key, account); return; }
            if (was === account) return;
            this.#heldAccount.delete(key);
            this.resumeLimit(login.provider, login.account);
        }, () => {});
    }

    readonly #currentRecord: ((agentId: AgentId) => AgentRecord | null) | undefined;
    readonly #gate: RateLimitGate;
    /**
     * WHEN EACH HELD LOGIN WAS LAST READ (genie#1195). A stated reset can be days late — Codex's 7-day window lifted ~5
     * days before it said — and a held session runs no turn, so nothing would ever read it again. While a login is held,
     * one of its sessions is asked to read every `LIMIT_REREAD_MS`; the answer goes through the gate like any reading.
     */
    readonly #lastLimitRead = new Map<string, number>();
    readonly #schedule: (ms: number, fn: () => void) => () => void;
    #wakeCancel: (() => void) | null = null;

    /** A login is a provider's ACCOUNT (Tynn #478): a limit on one account holds the agents on it. */
    #loginOf(provider: string, account: string): Login {
        return { provider, account };
    }

    /** The provider's active account: the one every agent of it runs on (Tynn #751). */
    #activeId(provider: string): string {
        return this.#activeAccount?.(provider)?.id ?? `account_legacy_${provider}`;
    }

    /** The login every agent of the provider is under now: its active account's. */
    #loginFor(provider: string): Login {
        return this.#loginOf(provider, this.#activeId(provider));
    }

    /** Whether a run is on that login: the account its readings belong to (`#readingAccount`), not merely the active one. */
    #onLogin(e: Running, login: Login): boolean {
        return e.provider === login.provider && login.account === this.#readingAccount(e).accountId;
    }

    /**
     * THE LOGIN A RUN DRAWS ON. A run still in an old account's own directory after a switch is on THAT account: its limit
     * closes that account, never the new active one (the owner, 2026-11-26: a spent run's refusal held every agent on the
     * account just switched to).
     */
    #runLogin(e: Running): Login {
        return this.#loginOf(e.provider, this.#readingAccount(e).accountId);
    }

    /** The distinct logins the running agents are on. */
    #runningLogins(): Login[] {
        const seen = new Map<string, Login>();
        for (const e of this.#running.values()) { const login = this.#runLogin(e); seen.set(loginKey(login), login); }
        return [...seen.values()];
    }

    /** A session's readings: the gate decides; a closed login holds every agent on it, and the wake is (re)scheduled. */
    #limitReport(login: Login, readings: readonly LimitReading[], message: string | null): void {
        this.#gate.report(login, readings, this.#clock(), message);
        // The provider's own reading says the login is limited: every agent on it waits (Tynn #793).
        if (this.#gate.limitedByReading(login, this.#clock())) this.#holdLogin(login);
        this.#wake();
    }

    /**
     * A turn the provider ended on its limit with no reading (Tynn #791): the gate retries on its stated backoff — there
     * is no reset to wait for. ONE TURN'S BREACH HOLDS ONLY THE AGENT THAT HIT IT (Tynn #556): the others on the login are
     * held only when the provider's own reading says the login is limited (`#limitReport`); the held agent's next re-read
     * asks for that reading.
     */
    #limitBreach(agentId: AgentId, login: Login): void {
        this.#gate.breach(login, this.#clock(), 'The provider ended a turn on its rate limit.');
        this.#emit(agentId);
        this.#onAction?.(agentId, 'limited');
        this.#wake();
    }

    /**
     * The limit an agent is under: its login's, as the gate holds it — except a breach's retry, which is the agent's own
     * that hit it and not the login's (Tynn #556): an agent it did not hold reads open.
     */
    #limitOf(login: Login, held: boolean): GateView {
        const now = this.#clock(), view = this.#gate.view(login, now);
        if (view.state === 'retrying' && !held && !this.#gate.limitedByReading(login, now)) return { state: 'open' };
        return view;
    }

    /** Why an agent is held, and until when — said in its chat when it comes up held (Tynn #556), never silent. */
    #heldWords(login: Login): TimedText {
        const provider = login.provider;
        const now = this.#clock(), view = this.#gate.view(login, now);
        const name = provider.charAt(0).toUpperCase() + provider.slice(1);
        const at = view.state === 'paused' ? view.resumeAtMs : view.state === 'retrying' ? view.nextTryAtMs : null;
        if (at === null) return timedText(`Held: the ${name} login needs you before it can go on${view.state === 'needs-person' && view.message ? ` (${view.message})` : ''}. Genie starts this agent once it is sorted.`);
        return timedText(`Held: the ${name} login is at its rate limit. Genie resumes this agent at `, { at }, ` (${resetsIn(at, now).replace(/^resets/, 'resumes')}); Resume now starts it at once.`);
    }

    #holdLogin(login: Login): void {
        let first: AgentId | null = null;
        for (const [id, entry] of this.#running) {
            if (this.#onLogin(entry, login) && !entry.session.held) { entry.session.hold(); this.#emit(id); first ??= id; }
        }
        // ONCE for the login, not once per agent it holds: one limit, one sound.
        if (first !== null) this.#onAction?.(first, 'limited');
    }

    /** Resume the logins whose hold has ended, and schedule the next wake at the earliest resume still ahead. */
    #wake(): void {
        this.#wakeCancel?.();
        this.#wakeCancel = null;
        const now = this.#clock();
        for (const key of this.#gate.due(now)) this.#resumeHeld(key);
        let next = Infinity;
        for (const login of this.#runningLogins()) {
            const v = this.#gate.view(login, now);
            if (v.state === 'paused') next = Math.min(next, v.resumeAtMs);
            else if (v.state === 'retrying') next = Math.min(next, v.nextTryAtMs);
        }
        const reread = this.#rereadHeld(now);
        next = Math.min(next, reread.next);
        if (next !== Infinity) this.#wakeCancel = this.#schedule(next - now, () => this.#wake());
        // Asked LAST, once this wake is settled: a reading can answer at once and wake the host again.
        for (const ask of reread.ask) ask();
    }

    /**
     * Read every held login whose interval has run, through ONE of its sessions that can (one login, one read); returns
     * the next read still ahead and the reads to ask. An open login is forgotten, so a later hold starts afresh.
     */
    #rereadHeld(now: number): { next: number; ask: Array<() => void> } {
        let next = Infinity;
        const ask: Array<() => void> = [];
        for (const login of this.#runningLogins()) {
            const provider = login.provider, key = loginKey(login);
            const state = this.#gate.view(login, now).state;
            if (state !== 'paused' && state !== 'retrying') { this.#lastLimitRead.delete(key); this.#heldAccount.delete(key); this.#lastAccountRead.delete(key); continue; }
            // The account it is held on, read when the hold begins and every LIMIT_REREAD_MS after (Tynn #699).
            // Of the ACTIVE account (Tynn #751): the read runs in its home.
            if (this.#accountOf) {
                if (!this.#heldAccount.has(key)) this.#heldAccount.set(key, null);
                const lastAccount = this.#lastAccountRead.get(key);
                if (lastAccount === undefined || now >= lastAccount + LIMIT_REREAD_MS) {
                    ask.push(() => this.#readAccount(login));
                    this.#lastAccountRead.set(key, now);
                    next = Math.min(next, now + LIMIT_REREAD_MS);
                } else next = Math.min(next, lastAccount + LIMIT_REREAD_MS);
            }
            // The session that will be asked: the first on this login whose driver can read. None — nothing to wait for.
            const reader = [...this.#running.values()].find((e) => this.#onLogin(e, login) && e.session.canReadRateLimits);
            if (!reader) { this.#lastLimitRead.delete(key); continue; }
            const last = this.#lastLimitRead.get(key);
            if (last === undefined) { this.#lastLimitRead.set(key, now); next = Math.min(next, now + LIMIT_REREAD_MS); continue; }
            if (now < last + LIMIT_REREAD_MS) { next = Math.min(next, last + LIMIT_REREAD_MS); continue; }
            // prism-acp never rejects it (a failed read is reported on the session); a rejection from an older or fake
            // driver is that same "no reading" — the hold stands and the next interval asks again.
            ask.push(() => { reader.session.readRateLimits()?.catch(() => {}); });
            this.#lastLimitRead.set(key, now);
            next = Math.min(next, now + LIMIT_REREAD_MS);
        }
        return { next, ask };
    }

    #resumeHeld(login: Login): void {
        let first: AgentId | null = null;
        for (const [id, entry] of this.#running) {
            if (this.#onLogin(entry, login) && entry.session.held) { entry.session.resumeAfterLimit(); this.#emit(id); first ??= id; }
        }
        if (first !== null) this.#onAction?.(first, 'resumed');
    }

    /** The provider logins the gate holds now, among the running agents — one per login, however many it holds (Tynn #794: the tray). */
    heldLogins(): Array<{ provider: string; account: string; view: GateView }> {
        const now = this.#clock();
        const out: Array<{ provider: string; account: string; view: GateView }> = [];
        for (const login of this.#runningLogins()) {
            const view = this.#gate.view(login, now);
            // A breach's retry is the login's only while it holds one of its agents (Tynn #556).
            const holds = view.state !== 'retrying' || this.#gate.limitedByReading(login, now) || [...this.#running.values()].some((e) => this.#onLogin(e, login) && e.session.held);
            if (view.state !== 'open' && holds) out.push({ provider: login.provider, account: login.account, view });
        }
        return out;
    }

    /** The providers whose login signed out at least one running agent, once each (the tray names them). */
    signedOutProviders(): string[] {
        return [...new Set([...this.#running.values()].filter((e) => e.session.signedOut && this.#keyRefused(e) === undefined).map((e) => e.provider))].sort();
    }
    /** The agents to bring back, by provider: those whose API key was refused too, whose provider is not signed out (Tynn #1452). */
    signedOutByProvider(): Record<string, AgentId[]> {
        const providers = new Set([...this.#running.values()].filter((e) => e.session.signedOut).map((e) => e.provider));
        return Object.fromEntries([...providers].sort().map((provider) => [provider, this.signedOutAgents(provider)]));
    }
    /** The account whose API key was refused in this run: there is nothing to log in to, it needs another key. */
    #keyRefused(entry: Running): LiveSession['keyRefused'] {
        const on = entry.session.signedOut ? this.#accountOn(entry) : undefined;
        return on?.method === 'key' ? { id: on.id, label: on.label } : undefined;
    }

    /** The running agents a provider's login signed out — brought back once the person has signed in again. */
    /** The logins whose ACCOUNT the provider paused (core/account-pause.ts), for the tray and the one alert per login. */
    pausedProviders(): string[] {
        return [...new Set([...this.#running.values()].filter((e) => e.session.accountPaused !== null).map((e) => e.provider))].sort();
    }

    /** The agents a paused account stopped — what `Try again` brings back. */
    pausedAgents(provider: string): AgentId[] {
        return [...this.#running].filter(([, e]) => e.provider === provider && e.session.accountPaused !== null).map(([id]) => id);
    }

    signedOutAgents(provider: string, accountId?: string): AgentId[] {
        // Every agent of the provider runs on its ACTIVE account (Tynn #751): signing in another account signs nobody back in.
        if (accountId !== undefined && accountId !== this.#activeId(provider)) return [];
        return [...this.#running].filter(([, e]) => e.provider === provider && e.session.signedOut).map(([id]) => id);
    }

    /** The person's "Resume now" for a provider's login: open at once, its held agents go on. */
    resumeLimit(provider: string, accountId?: string): void {
        // The provider's ACTIVE account's hold (Tynn #751) unless a caller names another account's, which only opens that hold.
        const login = accountId !== undefined ? this.#loginOf(provider, accountId) : this.#loginFor(provider);
        this.#gate.resumeNow(login); this.#resumeHeld(login);
        this.#wake();
    }

    /** The starts that wait for a moment before they come here (agent-start.ts, Tynn #1277): a stop ends those too. */
    #waitingStarts: { stop(id: AgentId): boolean; stopAll(): void } | null = null;
    setWaitingStarts(starts: { stop(id: AgentId): boolean; stopAll(): void }): void { this.#waitingStarts = starts; }

    /** Live sessions. The ONLY correct source for "how many agents are running". */
    get count(): number {
        return this.#running.size;
    }

    /** Which agents have a live session — what this Genie publishes for doctor mode (core/genie-running.ts). */
    startedIds(): AgentId[] {
        return [...this.#running.keys()];
    }

    /**
     * WHO GOES ON AFTER A SUDDEN END (Tynn #1745): those that run, those ended in order to be started again whose new run is not up yet, and
     * those whose start after an update that was called off only waits. `midTurn`: of them, those with a turn in flight that is to go on, or whose
     * turn was cut and who were not told so yet.
     */
    goesOn(): { readonly ids: AgentId[]; readonly midTurn: AgentId[] } {
        const waits = [...this.#blockedStarts.keys()].filter((id) => this.#waitsToGoOn(id));
        const ids = [...new Set([...this.#running.keys(), ...this.#startsAgain.keys(), ...waits])];
        return { ids, midTurn: ids.filter((id) => (this.#running.has(id) ? this.cutsTurn(id) : this.#startsAgain.get(id)?.cut === true) || this.#cutUntold(id)) };
    }
    /** That its turn was cut is known here only: its move's new run is still coming up, or the words are neither with a run nor in its chat. */
    #cutUntold(agentId: AgentId): boolean {
        const move = this.#cutByMove.get(agentId);
        return (move?.of.turnCut === true && !move.paused) || [...this.#owedWords.get(agentId) ?? []].some((words) => words.cut === true);
    }
    /** Ended for an update that was called off, and its start waits for something short. */
    #waitsToGoOn(agentId: AgentId): boolean { return this.#blockedStarts.has(agentId) && this.endedForShutdown(agentId); }

    /** Of an agent that was stopped (Tynn #1771): its run is not over yet, or it left programs running, by name; `null` = it is over. */
    endingOf(agentId: AgentId): { readonly left?: string } | null {
        if (this.#running.has(agentId)) return null;
        if (this.#ending.has(agentId)) return {};
        const left = this.#leftovers.get(agentId);
        return left ? { left: `${left.slice(0, 3).map((p) => `${p.name} (${p.pid})`).join(', ')}${left.length > 3 ? ` and ${left.length - 3} more` : ''}` } : null;
    }

    /** Whether this agent has a run: one that is up, ending, or that left processes (Tynn #1526). */
    isOpen(agentId: AgentId): boolean { return this.#running.has(agentId) || this.#ending.has(agentId) || this.#leftovers.has(agentId); }

    /**
     * THE HELPERS THE LAST RUN LEFT CUT OFF OR STILL WAITED FOR, by id, of an agent that has stopped (Tynn #1526): their chats are gone on
     * with. Right at the stop they are known here (`now`); later the saved chat says them. `null` = it cannot be told.
     */
    helpersLeftNow(agentId: AgentId): ReadonlySet<string> | null {
        const left = this.#cutAtStop.get(agentId);
        return left === undefined || this.#cutUnread.has(agentId) ? null : helpersIn(left.cut);
    }
    async helpersLeft(agentId: AgentId): Promise<ReadonlySet<string> | null> {
        const now = this.helpersLeftNow(agentId);
        if (now !== null) return now;
        try { const saved = await this.#savedCut(agentId, ''); return saved === null ? new Set() : helpersIn(saved.cut); } catch { return null; }
    }

    /** A provider's CLI was looked for (every check, install and start does): an agent that says it is not installed stops saying so once it is there. */
    cliMeasured(provider: string): void {
        const failed = [...this.#running.values()].filter((e) => e.provider === provider && e.session.startFailure?.install !== undefined);
        if (failed.length === 0 || missingCli(provider) !== null) return;
        for (const entry of failed) entry.session.cliFound();
    }

    /** The same check, for the agents whose start nothing explained (Tynn #1525): `problem` says why that CLI does not run at all, `null` = it is not that. */
    cliRuns(provider: string, problem: string | null): void {
        const cli = cliOf(provider);
        if (cli === null) return;
        for (const entry of [...this.#running.values()]) if (entry.provider === provider) entry.session.cliRuns(cli, problem, true);
    }

    subscribe(listener: (agentId: AgentId) => void): () => void {
        this.#listeners.add(listener);
        return () => this.#listeners.delete(listener);
    }

    /**
     * Start, or REATTACH.
     *
     * Starting an agent that is already running returns the same session rather than creating
     * a second. §6.2 is explicit about it, and the alternative is two provider processes
     * answering as one agent — which is how a user ends up unable to stop something.
     */
    #shutdownPending = false;
    readonly #shutdownAgents = new Set<AgentId>();
    /**
     * STOPPED BECAUSE THEY WERE READY (Tynn #1535), before the common stop, with what each run took as files. From that stop until its new
     * run was handed what is kept for it, what is sent to one is kept (`#keepCarried`), in the order it came: whoever sends hears
     * neither a refusal nor a failure. Nothing starts one until the update is over. `writing`: messages on their way to its chat.
     */
    readonly #endedReady = new Map<AgentId, { readonly accepts: PromptAccepts; writing: number }>();
    /** Of those, the ones the person stopped in the wait: they stay stopped, unless they are started again. `kept`: what waited for each. */
    readonly #stoppedInWait = new Map<AgentId, { readonly accepts: PromptAccepts; readonly kept: Set<string> }>();
    /**
     * ENDED IN ORDER TO BE STARTED AGAIN, and not up yet (Tynn #1542), by whatever did it: a move, a setting, the person's Restart, a new
     * version of its CLI, a workspace that moved. Every such stop says so (`again`); an update that comes in between finds them here.
     * `cut`: a turn of it was cut. `failed`: what its new run was to be sent again. `tries`: how many are at it. Whoever stops an agent so takes
     * one (`againTry`) and says when it is over, with a start or without: what did not start then is not brought back by a later update.
     */
    readonly #startsAgain = new Map<AgentId, StartsAgain>();
    /** Of those, the ones the person stopped while a try to start them again was on its way (`#stopBetween`). */
    readonly #stoppedTries = new Map<AgentId, StartsAgain>();
    /** Whether one of them comes back changed, by a Stop or a start of the person's. */
    #returns: ((agentId: AgentId, comes: boolean, cut?: boolean, untold?: boolean) => void) | null = null;
    /** `cut`: a turn of it was cut, which the next Genie is to know. `untold`: nothing here tells it so yet, so this Genie does when the update is called off. */
    setReturns(changed: (agentId: AgentId, comes: boolean, cut?: boolean, untold?: boolean) => void): void { this.#returns = changed; }

    /** Let current turns finish; keep queued/new work for the next run, without cancelling a tool. */
    holdForShutdown(): void {
        if (this.#shutdownPending) return;
        for (const id of this.#running.keys()) this.#shutdownAgents.add(id);
        this.#shutdownPending = true;
        // Not up yet since an update that was called off, waiting for a program that is being replaced: it comes back after this one, and the next
        // Genie tells it to go on. Called off again, this one still has the words.
        for (const id of this.#blockedStarts.keys()) if (this.#waitsToGoOn(id)) this.#returns?.(id, true, this.#cutUntold(id));
        // Ended over a plugin, and not up again: the same.
        for (const [id, entry] of [...this.#running, ...[...this.#betweenStarts].map(([of, b]) => [of, b.entry] as const)]) if (!entry.session.running && entry.startAgain !== undefined) this.#againAfterwards(id, entry);
        for (const id of this.#startsAgain.keys()) this.#againAfterUpdate(id);
        // Each says that Genie waits.
        for (const id of [...this.#running.keys()]) this.#emit(id);
    }
    /** One that Genie starts again over a plugin (Tynn #1541) is not started while an update waits: it comes back after it like the ones that were ready, with what waits for it. */
    #againAfterwards(agentId: AgentId, entry: Running): void {
        // Its restart is under way, or waits: this takes its place, and tells it itself that its turn was cut.
        const between = this.#takeBetween(agentId);
        if (between) { if (between.owed && between.kept !== true) this.#owedNoMore(agentId, between.owed); }
        else if (this.#moving.has(agentId)) return;
        this.#startsAgain.delete(agentId);
        this.#endedReady.set(agentId, { accepts: entry.accepts, writing: 0 });
        if (this.#running.has(agentId)) this.stop(agentId, { graceful: false, ready: true });
        this.#returns?.(agentId, true, between ? between.cut !== undefined && between.kept !== true : entry.startAgain?.cut === true, true);
        this.#emit(agentId);
    }
    #waitsNoMore(agentId: AgentId, reason: string): void {
        this.#blockedStarts.delete(agentId);
        if (this.refusals.get(agentId) === reason) this.refusals.delete(agentId);
    }
    /** Whoever takes it: its restart ends there, and a start of it that waited no longer does. */
    #takeBetween(agentId: AgentId): Between | undefined {
        const between = this.#betweenStarts.get(agentId), waits = this.#blockedStarts.get(agentId);
        if (!between && waits?.how.why !== 'settings') return undefined;
        if (waits) this.#waitsNoMore(agentId, waits.reason);
        if (between) { between.taken = true; this.#betweenStarts.delete(agentId); this.#moving.delete(agentId); }
        return between;
    }
    /** A restart that came later has one that Genie ended to start it again: what was kept for it goes with that one. That its turn was cut was Genie's doing: its next start is told; after a Stop and then Start that is with what waits already. */
    #takenOver(agentId: AgentId): boolean {
        if (!this.#betweenStarts.has(agentId) && this.#blockedStarts.get(agentId)?.how.why !== 'settings') return false;
        const between = this.#takeBetween(agentId), cut = between?.cut && between.kept !== true && (between.owed ?? this.#owe(agentId, between.cut.text, between.cut.by, between.cut.turn));
        // Restarted by the person: told so with what is kept, and not once more after an update.
        const again = this.#startsAgain.get(agentId);
        if (again) again.cut = false;
        void this.#keptBecomes(agentId, 'undelivered').catch(() => undefined);
        if (cut) this.#keepTurnCut(agentId, cut);
        this.#emit(agentId);
        return true;
    }
    /** Its turn was cut and it does not start again: its next start tells it. Written down after its message was looked up: one it had not read goes to it again, and nothing was cut. */
    #keepTurnCut(agentId: AgentId, cut: OwedWords): void {
        void this.#inOrder(agentId, async () => { if (cut.turn && this.#neverBegan.has(agentId)) this.#owedNoMore(agentId, cut); else await this.#keepWords(agentId, cut); }).catch(() => undefined);
    }
    /** Between two runs as the update comes (Tynn #1542): its new run is not started in it, and it comes back after it like the ones that were ready. */
    #againAfterUpdate(agentId: AgentId): void {
        const again = this.#startsAgain.get(agentId);
        if (!again || this.#running.has(agentId)) return;
        if (!this.#endedReady.has(agentId)) this.#endedReady.set(agentId, { accepts: again.accepts, writing: 0 });
        if (again.failed && !again.failed.kept) { again.failed.kept = true; this.#keepFailed(agentId, again.failed.prompt); }
        // Its start for a new setting waited for something short: it waits for the update now, and the page says that.
        const waits = this.#blockedStarts.get(agentId);
        if (waits?.how.why === 'settings') this.#waitsNoMore(agentId, waits.reason);
        // What waited in the run that ended goes to the next one, as this start would have given it.
        void this.#keptBecomes(agentId, 'carried').catch(() => undefined);
        this.#returns?.(agentId, true, again.cut);
        this.#emit(agentId);
    }
    /** What the provider was too busy for, kept for the next run under the message it already is. */
    #keepFailed(agentId: AgentId, { id, text, by, sent }: OverloadedPrompt): void {
        void this.#inOrder(agentId, async () => {
            const prompt = { by, text, content: sent ? JSON.parse(JSON.stringify(sent.content)) : null, ...(sent ? { attachments: [...sent.attachments] } : {}) };
            await openAgentThread(this.#store(), agentId).record([{ kind: 'prompt_delivery', id: id ?? randomUUID(), status: 'carried', prompt, [RUN_FIELD]: randomUUID() }]);
            this.#histories.delete(agentId);
            this.#emit(agentId);
        }).catch((error: unknown) => { console.error(`[genie] the message to send again could not be kept: ${error instanceof Error ? error.message : String(error)}`); });
    }
    /**
     * Taken by whoever stopped it with `again`, right after that; what it returns is called when that try is over, however it ended. It is
     * bound to that stop: one that ends late, its agent long up, takes nothing from a later stop. One whose start only waits
     * (`launchUnblocked`) still comes.
     */
    againTry(agentId: AgentId): AgainTry {
        const again = this.#startsAgain.get(agentId);
        if (!again) return { over: () => undefined, wanted: (how) => how?.yields !== true };
        again.tries += 1;
        const mine = again.taken += 1;
        let over = false;
        return {
            over: () => {
                if (over) return;
                over = true;
                again.tries -= 1;
                if (again.tries > 0) return;
                if (this.#stoppedTries.get(agentId) === again) this.#stoppedTries.delete(agentId);
                if (this.#startsAgain.get(agentId) === again && !this.#blockedStarts.has(agentId)) this.#startsAgain.delete(agentId);
            },
            wanted: (how) => again.stopped === undefined && (how?.yields !== true || (again.taken === mine && this.#startsAgain.get(agentId) === again)),
        };
    }
    /**
     * THE PERSON'S STOP BETWEEN THE TWO RUNS (Tynn #1542): nothing runs, and a try is on its way to start it again. The Stop is that try's: it
     * asks (`wanted`) before it starts anything. What waited is the person's to send.
     */
    #stopBetween(agentId: AgentId, again: StartsAgain, cutting: boolean): void {
        const between = this.#betweenStarts.get(agentId), waits = this.#blockedStarts.get(agentId);
        const stopped = { cutting, kept: new Set<string>(), between };
        again.stopped = stopped;
        if (again.tries > 0) this.#stoppedTries.set(agentId, again);
        // No update finds it here any more; Start after this Stop puts it back.
        this.#betweenStarts.delete(agentId);
        if (waits) this.#waitsNoMore(agentId, waits.reason);
        this.#betweenRuns.delete(agentId);
        this.#wayBack.delete(agentId);
        // While an update waits, `#stopInWait` does this.
        if (!this.#endedReady.has(agentId)) {
            if (again.failed && !again.failed.kept) { again.failed.kept = true; this.#keepFailed(agentId, again.failed.prompt); }
            void this.#keptBecomes(agentId, 'undelivered').then((ids) => { for (const id of ids) stopped.kept.add(id); }).catch(() => undefined);
        }
        // That its turn was cut was Genie's doing: its next start is told, once.
        if (between?.cut && between.kept !== true) {
            between.owed ??= this.#owe(agentId, between.cut.text, between.cut.by, between.cut.turn);
            between.kept = true;
            again.cut = false;
            stopped.kept.add(between.owed.id);
            this.#keepTurnCut(agentId, between.owed);
        }
        this.#emit(agentId);
    }
    /** Start pressed after such a Stop, while its old run still ends: the try on its way starts it after all, so there is one start, with what waited. */
    #wantedAfterAll(agentId: AgentId): boolean {
        const again = this.#stoppedTries.get(agentId), stopped = again?.stopped;
        if (!again || !stopped || !(this.#ending.has(agentId) || (this.#moving.has(agentId) && !this.#moveStarted.has(agentId)))) return false;
        this.#stoppedTries.delete(agentId);
        again.stopped = undefined;
        this.#startsAgain.set(agentId, again);
        if (stopped.between) this.#betweenStarts.set(agentId, stopped.between);
        if (stopped.cutting) this.#cutting.add(agentId);
        // Read when its turn comes: the Stop may still be putting them down.
        void this.#keptBecomes(agentId, 'carried', stopped.kept).catch(() => undefined);
        this.refusals.delete(agentId);
        this.#emit(agentId);
        return true;
    }
    /** Resume held work only if shutdown is abandoned or this host survived it. */
    releaseAfterShutdown(): void {
        this.#shutdownPending = false;
        this.#shutdownAgents.clear();
        // The ones that were stopped stay in `#endedReady` until each was handed what was kept (`deliverOwed`), or did not start (`notComingBack`).
        this.#stoppedInWait.clear();
        for (const [id, entry] of this.#running) {
            this.#releaseWork(entry);
            // A move does not begin in the update: whether it may now is looked at again (Tynn #1542).
            if (this.#elsewhere(entry) !== null) this.#scheduleMove(id);
            this.#emit(id);
        }
        // Up again since an update before this one, and not handed what was kept: that one's hand-over found this one waiting.
        for (const id of this.#endedReady.keys()) if (this.#running.has(id)) void this.deliverKept(id).catch(() => undefined);
    }
    /** This agent is ready for the shutdown that is held for: its session ends now (`AgentShutdownDrain`). */
    endForShutdown(agentId: AgentId): void {
        const entry = this.#running.get(agentId);
        if (!this.#shutdownPending || !entry) return;
        this.#endedReady.set(agentId, { accepts: entry.accepts, writing: 0 });
        this.stop(agentId, { graceful: false, ready: true });
    }
    /** Its new start after an update that was called off was refused: why, on the agent and in its chat; what was kept says that it was not sent, and nothing more is kept. */
    notComingBack(agentId: AgentId, reason: string | null = null): void {
        this.#startsAgain.delete(agentId);
        if (!this.#endedReady.delete(agentId)) return;
        void this.#keptBecomes(agentId, 'undelivered').catch(() => undefined);
        if (reason === null) this.#emit(agentId);
        else void this.#staysStopped(agentId, reason, notStartedAgain(reason)).catch(() => undefined);
    }
    /** Every message kept for its next run is `status` from now on; which ones (`only`: of these). After what is on its way to the chat. */
    #keptBecomes(agentId: AgentId, status: 'undelivered' | 'carried', only?: ReadonlySet<string>): Promise<string[]> {
        return this.#inOrder(agentId, async () => {
            // Deleted meanwhile: its chat is not made again.
            if (this.#currentRecord?.(agentId) === null) return [];
            const { rows } = await this.#inTime(async () => { await this.settled(agentId); return readPromptRows(this.#store(), agentId); });
            const states = promptDeliveries(rows), from = status === 'carried' ? 'undelivered' : 'carried';
            const ids = heldPrompts(rows).map((p) => p.id).filter((id) => states.get(id) === from && only?.has(id) !== false);
            if (ids.length === 0) return ids;
            const run = randomUUID();
            await openAgentThread(this.#store(), agentId).record(ids.map((id) => ({ kind: 'prompt_delivery' as const, id, status, [RUN_FIELD]: run })));
            this.#histories.delete(agentId);
            this.#emit(agentId);
            return ids;
        });
    }
    /** A Stop of one that waits for the restart: it stays stopped, and what was kept for it is the person's to send. */
    #stopInWait(agentId: AgentId): boolean {
        const waits = this.#endedReady.get(agentId);
        if (!waits) return false;
        this.#endedReady.delete(agentId);
        const kept = new Set<string>();
        if (this.#shutdownPending) this.#stoppedInWait.set(agentId, { accepts: waits.accepts, kept });
        void this.#keptBecomes(agentId, 'undelivered').then((ids) => { for (const id of ids) kept.add(id); }).catch(() => undefined);
        this.#waitingStarts?.stop(agentId);
        this.#blockedStarts.delete(agentId);
        this.#returns?.(agentId, false);
        this.#emit(agentId);
        return true;
    }
    /** Started again after such a Stop, while the update still waits: it comes back with the others, and gets what waited. */
    #backInWait(agentId: AgentId): boolean {
        const stopped = this.#shutdownPending ? this.#stoppedInWait.get(agentId) : undefined;
        if (!stopped) return false;
        this.#stoppedInWait.delete(agentId);
        // The update brings it back from here on, not the try that the Stop was for.
        this.#stoppedTries.delete(agentId);
        this.#endedReady.set(agentId, { accepts: stopped.accepts, writing: 0 });
        // Read when its turn comes: the Stop may still be putting them down.
        void this.#keptBecomes(agentId, 'carried', stopped.kept).catch(() => undefined);
        this.#returns?.(agentId, true);
        this.#emit(agentId);
        return true;
    }
    /** Whether it was ended because it was ready, and is not back yet. */
    endedForShutdown(agentId: AgentId): boolean { return this.#endedReady.has(agentId) && !this.#running.has(agentId); }
    /** What the wait before a shutdown asks of an agent, beside its probe. */
    drainFacts(agentId: AgentId): { background: boolean; openCalls: number } {
        const entry = this.#running.get(agentId);
        return entry ? { background: entry.background.count(entry.rows) > 0, openCalls: entry.session.callsUnderWay } : { background: false, openCalls: 0 };
    }

    start(record: AgentRecord, cwd: string, how: StartHow = {}): { ok: true } | StartRefused {
        let started: { ok: true } | StartRefused;
        try { started = this.#startNow(record, cwd, how); } catch (error) { this.#lifecycle?.startFault?.(record.id, null, startFault('begin', error)); throw error; }
        // Up, so a Stop of before is over; a try that is still under way knows by itself that it was not wanted (`AgainTry.wanted`).
        if (this.#running.has(record.id)) this.#stoppedTries.delete(record.id);
        // Up again. Refused, it is over with the try it belongs to (`againTry`), or now, when that one was over and this start only waited.
        if (this.#running.has(record.id) || (!started.ok && !this.#blockedStarts.has(record.id) && this.#startsAgain.get(record.id)?.tries === 0)) this.#startsAgain.delete(record.id);
        return started;
    }

    #startNow(record: AgentRecord, cwd: string, how: StartHow): { ok: true } | StartRefused {
        const existing = this.#running.get(record.id);
        // This start is the newest word on the agent: one a sign-in refused earlier no longer waits to be started.
        this.#blockedStarts.delete(record.id);
        if (existing) return { ok: true };
        // The person's Stop came after this restart of Genie's had begun: also for one that does not ask (`AgainTry.wanted`).
        if (!askedFor(how.why) && (this.#stoppedTries.has(record.id) || (this.#shutdownPending && this.#stoppedInWait.has(record.id)))) return { ok: false, reason: stoppedFirst(record.name) };
        // Stopped for an update: not before that is over, and its old process has ended. What is sent meanwhile is kept.
        if (this.#endedReady.has(record.id) ? this.#shutdownPending || this.#ending.has(record.id) : this.#backInWait(record.id)) return { ok: true };
        // A setting/crash replacement of an existing identity must still get its session in the
        // host, so the final restore record cannot drop it. Its work remains held by mayTakeWork.
        if (this.#shutdownPending && !this.#shutdownAgents.has(record.id)) return { ok: false, reason: 'Genie is shutting down; new agent sessions wait for restart.' };

        if (this.#wantedAfterAll(record.id)) return { ok: true };

        // Changing accounts (Tynn #1190): the move itself starts the new run, and what is sent meanwhile is kept for it.
        // So does the way back, which may come while the move is still handing over what waited (Tynn #1248): taken for a start of
        // somebody else's, it started nothing and the agent stayed down. And so does a Restart that ended the move's own new run while the
        // move still waited for its answer or handed over: no other run comes. The run for a new tool setting is started the same way (Tynn #1192).
        if (this.#moving.has(record.id) && !this.#moveStarted.has(record.id) && how.why !== 'account-move' && how.why !== 'account-move-back' && how.why !== 'settings') return { ok: true };

        /*
         * ONE PROVIDER PER AGENT, IN-PROCESS, AT ALL TIMES (hosting plan 1.3; Tynn #796). A run that is still stopping,
         * or whose stop left processes running, is not over: a second provider beside it is two Claudes on one
         * conversation. The leftovers are looked at again now — gone since, and the start goes ahead.
         */
        if (this.#ending.has(record.id)) {
            const reason = `"${record.name}" is still stopping; it starts once its previous run has ended.`;
            this.refusals.set(record.id, reason);
            this.#emit(record.id);
            return { ok: false, reason };
        }
        const leftover = this.#leftovers.get(record.id);
        if (leftover) {
            const now = (this.#processTree ?? systemProcessTree).snapshot();
            const still = now === null ? leftover : stillRunning(leftover, now);
            if (still.length > 0) {
                const reason = `Genie will not start "${record.name}" beside its previous run, which is still running: ${describeProcesses(still)}. End those processes, then start it again.`;
                this.refusals.set(record.id, reason);
                this.#emit(record.id);
                return { ok: false, reason };
            }
            this.#leftovers.delete(record.id);
            this.#stoppingIn.delete(record.id);
        }

        // Two processes driving one workspace's agents is how a conversation forks: a hold is a refusal, said.
        const held = this.#heldElsewhere?.(record) ?? null;
        if (held !== null) return { ok: false, reason: held };

        let account: AccountRecord | undefined = how.account;
        if (account === undefined && this.#activeAccount) {
            const found = this.#activeAccount(record.provider);
            const reason: string | null = !found || found.provider !== record.provider ? 'This provider has no active account; choose its account before starting.' : null;
            if (found && reason === null) account = found;
            if (reason !== null) { this.refusals.set(record.id, reason); this.#emit(record.id); return { ok: false, reason }; }
        }
        // Never a launch in a folder a sign-in is running in (prism-acp: one process per folder at a time; Tynn #1011).
        const signingIn = account ? this.#launchBlocked?.(account) ?? null : null;
        // Nor on a CLI that may be being replaced (Tynn #1153): that one is a hold, marked as one (Tynn #1159).
        // Nor beside a reading of that account's usage (Tynn #1378): a moment, shown the same way. A move waited for it already.
        const blocked = signingIn ?? this.#launchHeld?.(record.provider) ?? (account && how.account === undefined ? this.#launchWaits?.(account) : null) ?? null;
        if (blocked !== null) {
            const held = signingIn === null;
            // "It starts once the sign-in is over": kept as it was asked, and started then (`launchUnblocked`).
            this.#blockedStarts.set(record.id, { record, cwd, how, reason: blocked, held });
            this.refusals.set(record.id, blocked); this.#emit(record.id);
            return { ok: false, reason: blocked, ...(held ? { held: true as const } : {}) };
        }
        // THE CHAT IS THE MACHINE'S (Tynn #1244): it goes on with on the active account, whichever it was made on. The account's folder
        // is made to lead to the machine's chats, and a chat left elsewhere is put back, before anything looks for it. A start that
        // names its account is a move that did this just before it, or a move back where the agent ran.
        const looks = how.account === undefined && account !== undefined;
        if (looks) this.#chatReady?.(record, account!, this.#nothingIn(account!));
        // Nor on an account whose folder does not share the conversations (Tynn #1190): looked at, and put right, before every start.
        const notReady = account ? this.#accountReady?.(account) ?? null : null;
        if (notReady !== null) { this.refusals.set(record.id, notReady); this.#emit(record.id); return { ok: false, reason: notReady }; }
        // Its chat is nowhere on this machine: this run has none to resume (`--resume` of it ends Claude Code at once), and opens with
        // what Genie recorded of it. The record keeps the old id until the new one is reported.
        // The CLI's own word that there is none counts too: a Restart after it, or its card's "Start a new conversation", opens so.
        const refusedChat = this.#refusedChat.get(record.id);
        const lost = how.fromRecord === 'gone' || (refusedChat !== undefined && (record.threadId === null || record.threadId === refusedChat)) || (looks && this.#chatGone(record, account!));
        if (lost) record = { ...record, threadId: null };
        // Genie's provided servers after the rest (Tynn #1017), unless off for this agent or its workspace, read per launch.
        const withBuiltIn = (servers: readonly McpServer[]): readonly McpServer[] => {
            const off = new Set(mcpOffFor(record, this.#workspaceMcpOffFor?.(record) ?? []));
            return [...servers, ...this.#builtInMcpServers.filter((b) => !off.has(b.name) && !servers.some((s) => sameMcpServer(s, b)))];
        };
        // The app servers of its workspace last (Tynn #1033): none takes the place of one Genie hands over itself.
        const apps = this.#appMcpServersFor?.(record) ?? [], appNames = new Set<string>();
        const withApps = (servers: readonly McpServer[]): readonly McpServer[] => {
            const more = apps.filter((a) => !servers.some((s) => sameMcpServer(s, a)));
            for (const a of more) appNames.add(a.name);
            return [...servers, ...more];
        };
        const mcpServers = withApps(withBuiltIn(this.#mcpServersFor?.(record) ?? []));
        // CODEX MERGES A SERVER INTO ITS FILES' ENTRY OF THAT NAME (Tynn #1230): beside one that is not Genie's, Genie's own goes by
        // another name. Its files are read at each launch, and everything after this knows the servers by Genie's names.
        let given: CodexGiven | null = null;
        // What is off is read once, at the spawn: a server switched off while the start was prepared is not handed over and disabled at
        // once, which the driver refuses (Tynn #1033).
        const offNow = (): { workspaceMcpOff: readonly string[]; off: readonly string[] } => { const workspaceMcpOff = this.#workspaceMcpOffFor?.(record) ?? []; return { workspaceMcpOff, off: mcpOffFor(record, workspaceMcpOff) }; };
        const handedOver = (servers: readonly McpServer[], { workspaceMcpOff, off } = offNow()): { mcpServers: readonly McpServer[]; workspaceMcpOff: readonly string[]; mcpHeldOff?: readonly string[]; codexArgs?: readonly string[] } => {
            if (record.provider !== 'codex') return { mcpServers: servers, workspaceMcpOff };
            const codexHome = account?.configDir ?? legacyProviderHomes().codex;
            given = codexGiven(servers, codexConfigFiles(cwd, codexHome), undefined, codexManagedFile(codexHome), off);
            // An entry Codex would not start with is left out of this start (Tynn #1246).
            return { mcpServers: given.servers, workspaceMcpOff, mcpHeldOff: [...new Set([...given.off, ...given.leftOut.keys()])], codexArgs: codexLeftOutArgs(given.leftOut) };
        };
        const serviceEnv = this.#serviceEnvFor?.(record.workspaceId) ?? {}, agentHomes = this.#agentHomes ? { agentHomes: this.#agentHomes } : {};
        // Its account's folder follows the main one (Tynn #1182): made ready now, so a change there reaches this start.
        if (account) this.#prepareAccount?.(account);
        // WHERE A START HAS GOT TO (Tynn #558): told to the lifecycle log, and to the person if it does not come up.
        const startPhase = (phase: AgentStartPhase): void => { const run = this.#running.get(record.id)?.run; if (run !== undefined) this.#lifecycle?.phase?.(record.id, run, phase); };
        const keyed = account?.method === 'key';
        const deferred = this.#prepareMcpServers !== undefined || this.#untrustedFilesFor !== undefined || this.#withoutProjectFilesFor !== undefined || this.#pluginGuard !== undefined || this.#administratorsPolicy !== undefined || keyed;
        let waitingFor = deferred ? 'its connections (MCP servers and sign-ins)' : 'the provider to answer';
        let startReport: ReturnType<typeof setTimeout> | null = null;
        // WHAT GENIE CANNOT EXPLAIN IS IN THE LOG, once a run (Tynn #1836).
        let preparing: StartStep = 'trust', faultTold = false;
        const tellFault = (fault: StartFault): void => {
            if (faultTold) return;
            faultTold = true;
            this.#lifecycle?.startFault?.(record.id, entry.run, fault);
        };
        // Read before each launch, not kept: a workspace trusted or changed since the last one counts now. A failure here starts nothing.
        const driverFactory = deferred ? deferredDriverFactory(async (signal) => {
            const untrusted = (await this.#untrustedFilesFor?.(record)) ?? null;
            if (signal.aborted) throw new Error('Preparation was cancelled.');
            // CODEX IN A WORKSPACE NOT TRUSTED (Tynn #364): Codex documents only one switch for a folder's own `.codex/`
            // layer (its MCP servers, hooks and rules): the person's own trust of that folder, in their own Codex config. No
            // documented flag or override turns that layer off for one launch, so Codex does not start here until the
            // person trusts the workspace. Claude Code has those flags (claudeTrustOptions) and starts restricted.
            if (untrusted !== null && record.provider === 'codex') throw new McpPreparationError('codexUntrusted');
            preparing = 'connections';
            const genies = this.#prepareMcpServers ? withBuiltIn(await this.#prepareMcpServers(record, cwd, signal)) : withBuiltIn(this.#mcpServersFor?.(record) ?? []);
            const ready = untrusted === null ? withApps(genies) : genies;
            if (signal.aborted) throw new Error('Preparation was cancelled.');
            preparing = 'settings';
            // Before the spawn. What the look could not read counts as one.
            const starting = this.#running.get(record.id), looks = (this.#withoutProjectFilesFor !== undefined || this.#pluginGuard !== undefined) && record.provider === 'claude' && starting !== undefined;
            const strict = record.provider === 'claude' && starting !== undefined && this.#settingAsks(starting), asks = looks && strict;
            const places = { cwd, home: userHome(), configDir: this.#claudeFolder(account) };
            const guard = looks ? this.#pluginGuard : undefined;
            const rules = strict || guard ? await this.#administratorsPolicy?.(places.configDir) ?? null : null, policy = (strict ? rules : null) ?? NO_POLICY;
            if (policy.shell !== null) { this.#sayPlugin(record.id, shellPolicyWords(policy.shell, 'the agent was not started')); throw new McpPreparationError('shellPolicy'); }
            // With the driver's guard in force the project's settings stay on; without it Genie keeps such a plugin away itself.
            const override = guard ? policy.override : null;
            preparing = 'plugins';
            const counted = asks && guard !== undefined && override === null && !guard.missing(places.configDir);
            const [look, stays, personsLook, projectLook] = await Promise.all([
                asks && untrusted === null && !counted ? workspacePlugin(places) : null,
                !asks ? null : counted ? ownModule(places, record.threadId) : keptPlugin(places, record.threadId),
                guard ? personsForGuard(places) : null,
                guard && untrusted === null && (counted || !asks) ? projectForGuard(places) : null,
            ]);
            const persons = personsLook === null || 'kind' in personsLook ? null : personsLook, projects = projectLook === null || 'kind' in projectLook ? null : projectLook;
            const kept = asks && personsLook !== null && 'kind' in personsLook ? personsLook : stays, brought = asks && projectLook !== null && 'kind' in projectLook ? projectLook : look;
            // Decided here, once for this launch: "all tools" in a trusted workspace asks nothing, unless the settings say it must or cannot be read.
            const unasked = guard !== undefined && !strict && untrusted === null && rules !== null && bypassOffIn(rules, personsLook, projectLook) === null;
            if (guard !== undefined && !strict && !unasked) this.#saysWhyItAsks(record.id, untrusted !== null ? 'the workspace is not trusted' : null, rules, personsLook, projectLook);
            // The plugins of the person's claude.ai account are theirs under every setting, also where their settings cannot be read (Tynn #1541).
            const theirs = persons ?? (guard && !unasked ? await accountPlugins(places) : { allowed: [] });
            const out = guard && !unasked && !(asks && persons === null) ? leftOutNow(theirs, this.#endedOver.get(record.id) ?? []) : [];
            const disabled = [...(asks && persons ? toDisable(persons, projects) : []), ...out.map((name) => ({ name, where: 'your own Claude settings' }))], notHere = unasked ? [] : theirs.notHere ?? [];
            // Every start that asks gives the driver its lists. "All tools" leaves nothing out.
            const plugins = guard && !unasked ? pluginOptions({ marketplaces: persons?.marketplaces ?? [], disabled: [...disabled.map(({ name }) => name), ...notHere], allowed: [...theirs.allowed.filter(({ source }) => !out.includes(source)), ...(asks ? [] : (projects?.skills ?? []).flatMap(({ where, source }) => (source === null ? [] : [{ path: where, source }])))] }) : undefined;
            if (kept !== null && kept.kind !== 'none') { this.#sayPlugin(record.id, notStartedWords(kept)); throw new McpPreparationError('keptPlugin'); }
            const plugin = brought === null || brought.kind === 'none' ? null : brought;
            const own = untrusted ?? (plugin === null ? null : await this.#withoutProjectFilesFor!(record));
            const inside = asks && own !== null ? await ownPluginInside(cwd, [own.pluginDir]) : null;
            if (inside !== null) { this.#sayPlugin(record.id, ownInsideWords(inside)); throw new McpPreparationError('ownPlugin'); }
            if (signal.aborted) throw new Error('Preparation was cancelled.');
            // THE KEY OF ITS ACCOUNT (Tynn #1452), read for this start alone. None: nothing starts, on this account or another.
            if (keyed) waitingFor = 'the keychain of this computer';
            preparing = 'key';
            const read = account && keyed ? await this.#accountKey?.(account) ?? { ok: false as const, reason: `Genie has no key for ${account.label}, so nothing was started on it.` } : null;
            if (signal.aborted) throw new Error('Preparation was cancelled.');
            if (read?.ok === false) throw new StartRefusal(read.reason);
            // THE VERDICT AGAIN, JUST BEFORE THE SPAWN (Tynn #364): preparing MCP servers can take a while on the network, and
            // the person's Untrust can land meanwhile. A start read as trusted that is not trusted now starts nothing. The
            // other way (read as not trusted, trusted now) starts restricted, which runs nothing of the folder's.
            if (untrusted === null && this.#untrustedNow?.(record) === true) throw new McpPreparationError('trustMoved');
            if (account && (this.#accountReady?.(account) ?? null) !== null) throw new McpPreparationError('accountFolder');
            if (account && untrusted === null && this.#untrustedFilesFor !== undefined) this.#trustedLaunch?.(account, cwd);
            if (record.threadId === null) this.#ranUnasked.delete(record.id);
            preparing = 'driver';
            const last = offNow(), prepared = ready.filter((s) => !last.off.includes(s.name));
            const factory = this.#driverFor(record, cwd, record.threadId, { ...(account ? { account } : {}), ...(read ? { accountKey: read.key } : {}), ...handedOver(prepared, last), serviceEnv, ...agentHomes, ...(untrusted ? { untrusted } : own ? { withoutProject: own } : {}), ...(plugins ? { plugins } : {}), ...(unasked ? { unasked } : this.#ranUnasked.has(record.id) ? { later: true as const } : {}) });
            if (!factory) throw new Error('The provider is unsupported.');
            const current = this.#running.get(record.id);
            if (current) {
                current.mcp = prepared.map((server) => server.name);
                current.servers = prepared;
                current.launchedUntrusted = untrusted !== null;
                current.withoutProject = plugin !== null;
                if (looks) current.launchAsked = asks;
                current.unasked = unasked;
                if (unasked) this.#ranUnasked.add(record.id);
                if (guard && asks) current.guard = counted ? 'counted-on' : 'asked';
                if (override !== null) this.#sayGuard(record.id, current, overrideWords(override));
                current.disabled = disabled.map(({ name }) => name);
                current.leftOut = asks && (persons?.leftOut.length ?? 0) + out.length + notHere.length + (projects?.names.length ?? 0) > 0;
                current.notHere = notHere;
                if (asks || unasked) this.#sayPlugin(record.id, plugin !== null ? withoutProjectWords(plugin) : asks && projects && projects.names.length > 0 ? projectLeftOutWords(projects.names) : null);
                // Of one that is left out until the agent has answered, the new start itself tells (`syncedWithoutWords`).
                const left = [...(asks ? persons?.leftOut ?? [] : []), ...out.filter((name) => this.#endedOver.get(record.id)?.some((one) => one.source === name && one.out) !== true)];
                if (left.length > 0) current.session.notice(pluginsLeftOutWords(left), { chat: true });
                // A prompt file does not reach a resumed thread (measured): one that began without Genie's words is given them with its next work, once.
                if (own) {
                    if (record.provider === 'claude' && record.threadId === null) this.#markGenieWords?.(record.id);
                    else if ((this.#currentRecord?.(record.id) ?? record).genieWordsInThread !== true) {
                        current.heldGenie = { text: record.provider === 'codex' ? own.codexPromptText ?? own.promptText : own.promptText, shownAs: INSTRUCTIONS_SENT, sent: () => this.#markGenieWords?.(record.id) };
                        this.#holdAll(current);
                    }
                }
                this.#emit(record.id);
            }
            waitingFor = 'the provider to answer';
            startPhase('handshake');
            return factory;
        }, (error, step) => tellFault(startFault(step ?? preparing, error))) : this.#driverFor(record, cwd, record.threadId, { ...(account ? { account } : {}), ...handedOver(mcpServers), serviceEnv, ...agentHomes });
        if (!driverFactory) {
            const reason = `Genie cannot run a "${record.provider}" agent. It stays registered and idle.`;
            this.refusals.set(record.id, reason);
            this.#emit(record.id);
            return { ok: false, reason };
        }

        /**
         * THE WORKSPACE FOLDER, checked before anything is spawned.
         *
         * Genie knows this path. A provider handed a directory that is not there fails inside
         * its own spawn, and what comes back is the provider's sentence about itself —
         * measured, from prism-acp: `failed to spawn Codex (Error)`.
         *
         * That sentence is true and it points at the wrong component. It cost this build a
         * wrong diagnosis, a commit blaming a library that handles its own case correctly, and
         * a CI exception written with the wrong reason in it. The cause was a folder that had
         * been moved.
         *
         * `statSync` rather than `existsSync`, because a repo entry pointing at `project.json`
         * instead of its directory is an ordinary typo and `existsSync` waves it straight
         * through to the same opaque failure.
         *
         * This is a refusal, not a fault: the agent stays registered and idle, nothing is
         * consumed, and the reason names the path so the repair is obvious. §6.2 — diagnose
         * names a CAUSE and the repair that fits.
         */
        /**
         * A STORED thread id, before it is handed to a provider as a command-line argument.
         *
         * The other end of `threadIdIsResumable`. This file is editable by anything running as
         * the user, so a value in it is trusted today purely because Genie wrote it — and on
         * Windows prism-acp must spawn with `shell: true`, where cmd.exe interprets `&`, `|`
         * and `&&` **inside arguments**.
         *
         * A refusal rather than a quiet fresh start: §6.2 says a graceful resume that cannot
         * happen refuses instead of silently opening a new chat, because a new conversation
         * presented as a resumed one is how a day of context disappears with no message.
         */
        if (record.threadId && !threadIdIsResumable(record.threadId)) {
            const reason =
                `Genie will not resume "${record.name}": the stored thread id is not a value it ` +
                `is willing to pass to a provider — "${record.threadId}". Restart it fresh to ` +
                `start a new conversation.`;
            this.refusals.set(record.id, reason);
            this.#emit(record.id);
            return { ok: false, reason };
        }

        const folder = statSync(cwd, { throwIfNoEntry: false });
        if (!folder?.isDirectory()) {
            const reason = folder
                ? `Genie cannot run an agent in "${cwd}" — that is a file, not a folder.`
                : `Genie cannot run an agent in "${cwd}" — the folder is not there. It stays registered and idle.`;
            this.refusals.set(record.id, reason);
            this.#emit(record.id);
            return { ok: false, reason };
        }

        this.refusals.delete(record.id);
        this.#wayBack.delete(record.id);
        void this.putBack(record.id);

        // A FRESH CONVERSATION AFTER ITS PROVIDER STOPPED IT (Tynn #1804): the person's press ends the wait, and it begins with what the agent
        // was doing, without the stopped turns.
        const afterStops = how.why === 'fresh' && (record.providerStop?.inRow ?? 0) > 0 ? record.providerStop!.turns : undefined;
        const stopsBefore = afterStops === undefined ? record.providerStop : stopsTakenUp(record.providerStop!);
        if (afterStops !== undefined) this.#onProviderStop?.(record.id, stopsBefore!);
        const rows: TimedEvent[] = [];
        // WHAT THE RUN BEFORE HAD RUNNING IN THE BACKGROUND (Tynn #1119): known when it ended here, else in the saved chat.
        const cutBefore = this.#cutAtStop.get(record.id);
        const asksBack = record.provider === 'claude' && record.threadId !== null && (cutBefore === undefined ? hasThreadLog(this.#store(), record.id) : !nothingToAsk(cutBefore.cut));
        const startedAt = this.#clock();
        const runId = randomUUID();
        const entry: Running = { session: null as unknown as AgentSession, provider: record.provider, rows, startedAt, runId, nextRowId: 0, sounded: new Set<string>(), mcp: mcpServers.map((s) => s.name), accepts: promptAcceptsFor(record.provider), resumed: Boolean(record.threadId), cancelDeclared: turnCancelFor(record.provider) === true, run: ++this.#runs, readings: new LiveReadings(), background: new BackgroundCount(), holding: new HoldReading(), helpers: new Helpers(this.#helperLinks?.load(record.id) ?? []), marker: { id: `${record.id}:run`, event: { kind: 'run', resumed: Boolean(record.threadId), ...(how.quiet === true ? { quiet: true } : {}) }, at: startedAt }, numbered: null, ledger: null,
            ...(account ? { account, launchedConfigDir: accountLaunchDir(account) } : {}), ...(how.movedFrom ? { movedFrom: how.movedFrom } : {}),
            startRecord: record, cwd, ...(asksBack ? { readingCut: { known: cutBefore } } : {}), ...(lost || how.fromRecord !== undefined || afterStops !== undefined ? { readingRecord: true } : {}) };

        // The plan kept from before this run: shown at once, until the run reports its own (identity.ts `plan`).
        if (record.plan && record.plan.length > 0) entry.readings.seedPlan(record.plan);

        let reportedTurns = record.lastTurn ?? 0;
        let heldBefore = false, turnBefore = false, cliAsked = false;
        let numberedTurn = record.lastTurn ?? 0;
        // NOTHING SAYS WHY IT DID NOT START (Tynn #1525): its CLI may not run at all. Asked once a run; what is known already is said at once.
        const askOfCli = (): void => {
            if (cliAsked || this.#startUnexplained === undefined) return;
            cliAsked = true;
            const cli = cliOf(record.provider), problem = this.#startUnexplained(record.provider);
            if (cli !== null) { if (problem === null) session.cliBeingChecked(); else session.cliRuns(cli, problem, false); }
        };
        // A Claude agent's tool setting, and whether a file's own shell lines run under it (Tynn #1192).
        const setting = (): ToolSetting => toolSettingOf((this.#currentRecord?.(record.id) ?? record).permissions, this.#approvalWhere(record).untrusted);
        const here = (): boolean => this.#running.get(record.id) === entry;
        const shellLines = record.provider !== 'claude' ? undefined : new ShellLinesGate({
            setting,
            onChanged: () => { if (here()) this.#releaseWork(entry); },
            onFailed: (mode, ended) => {
                if (!here()) return;
                // What waits goes to the new run, also when the driver ends this one.
                if (mode === 'block' || ended) entry.session.carryToNextRun();
                // One that is idle is started again in a moment: of that nothing is said.
                const works = entry.session.inTurn || entry.background.count(entry.rows) > 0;
                if (entry.session.running && (mode === 'block' || works)) entry.session.notice(mode === 'block' ? BLOCK_FAILED : RUN_FAILED, { chat: true });
                this.#scheduleSetting(record.id);
            },
        });
        entry.shellLines = shellLines;
        /** Whether this run may be given work now, whatever its background work does (`mayTakeWork` below says the rest). */
        const takesWork = (): boolean => !this.#shutdownPending && !(this.#running.get(record.id)?.launchedUntrusted === false && this.#untrustedNow?.(record) === true) && (shellLines?.takesWork() ?? true) && this.#readNow(record) && this.#running.get(record.id)?.readingRecord !== true && this.#running.get(record.id)?.sayRunning !== true && !this.#waitsForMove(record.id) && this.#folderGiven(record.id) && this.#pluginsNow(record.id);
        const session: AgentSession = new AgentSession({
            agentId: record.id,
            cwd,
            ...(shellLines ? { shellLines } : {}),
            // The OS agent is never told to continue after a rate limit (Tynn #543).
            limitNudge: !isOsAgent(record),
            onSavedAgain: () => { void this.putBack(record.id, true); },
            store: this.#store(),
            driverFactory,
            cliMissing: () => missingCli(record.provider),
            problemWords: (problem) => {
                const words = given === null ? null : codexFileProblem(problem, given.broken);
                if (words === null || !codexFileInvalid(problem)) return words;
                // One of the workspace's own files that is not valid TOML: the card can switch the damaged entry off, or says why not (Tynn #1246).
                const offered = this.#codexSwitchOffered?.(record);
                if (offered?.may === true) return { cause: 'unknown', words, said: [], ended: null, switchOff: 'codex-entry' };
                return offered?.why == null ? words : { words, note: offered.why };
            },
            runId,
            clock: () => this.#clock(),
            ...(record.threadId ? { resumeSessionId: record.threadId } : {}),
            // A provider switch's carry-over, attached once to this run's first prompt that goes (Tynn story #380).
            ...(record.carryOver ? { carryOver: record.carryOver, onCarryOverSent: () => this.#onCarryOverSent?.(record.id, record.carryOver!) } : {}),
            ...(record.redockAt ? { redockAt: record.redockAt, onRedockSent: (at: string) => this.#onRedockSent?.(record.id, at) } : {}),
            ...(this.#processTree ? { processTree: this.#processTree } : {}),
            onSpawned: (processes) => this.#lifecycle?.spawned(record.id, entry.run, processes),
            onLaunched: (pids) => this.#lifecycle?.launched?.(record.id, entry.run, pids),
            onStartSettled: (ok) => {
                if (startReport !== null) clearTimeout(startReport);
                if (this.#running.get(record.id)?.session === session) startPhase(ok ? 'ready' : 'failed');
                // What was not told before the last run ended is told by this one.
                if (ok && this.#running.get(record.id) === entry) this.#helpersMoved(record.id, entry);
                if (ok && record.provider === 'codex') void this.#sayLeftOut(record.id, given?.left ?? [], session);
                if (ok && entry.sayRunning === true && this.#running.get(record.id)?.session === session) this.#trackMove(this.#moveIsUp(record.id, entry));
                // Its setting changed while it started: a command that waits runs in the next run.
                if (ok && here() && this.cutForSetting(record.id)) return;
                if (ok) this.#runAfterMove(record.id);
                if (ok && entry.launchAsked === true && session.droppedMarketplaces.length > 0) session.notice(droppedWords(session.droppedMarketplaces), { chat: true });
                // A move to a new account that did not come up goes back to the account it came from, same thread (Tynn #1011).
                if (!ok && entry.movedFrom && this.#running.get(record.id)?.session === session) this.#moveBack(record, cwd, entry.movedFrom, entry.account, session.failure ?? session.recentStderr.at(-1) ?? null);
            },
            onReadingFailed: (pids) => this.#lifecycle?.readingFailed?.(record.id, entry.run, pids),
            onStraggler: () => this.#lifecycle?.straggler(record.id, entry.run),
            // Its turns so far, known at start: the first turn after a relaunch numbers on at once (identity.ts lastTurn).
            ...(record.lastTurn !== undefined ? { turnsBefore: record.lastTurn } : {}),
            ...(stopsBefore ? { stopsBefore } : {}),
            onProviderStop: (stops) => this.#onProviderStop?.(record.id, stops),
            onRateLimit: (readings, message) => this.#limitReport(this.#runLogin(entry), readings, message),
            onHeadroom: (room: Headroom) => { this.#onHeadroom?.(record.provider, room, { ...this.#readingAccount(entry), runId }); this.#roomRead(entry, room); },
            // Whose limit a rate-limit row is (Tynn #1084): the account this run is on when the reading comes.
            ...(entry.account ? { readingAccountLabel: () => this.#accountOn(entry)?.label ?? null } : {}),
            // Refused, it is not signed out: it needs another key (Tynn #1452).
            ...(entry.account?.method === 'key' ? { keyRefusal: ((label) => () => keyRefusedWords(this.#accountOn(entry)?.label ?? label))(entry.account.label) } : {}),
            ...(entry.account?.cloud ? { modelUsed: ((place, label) => (model: string) => modelUsedWords(record.model, model, place, label))(entry.account.cloud, entry.account.label) } : {}),
            ...(this.#saveNote ? { saveNote: (room: Headroom | null) => this.#saveNote!(record.provider, this.#readingAccount(entry).accountId, room) } : {}),
            // Those of its apps are on its record, and not learnt from what a session says (Tynn #1033).
            onMcpServers: (reports) => this.#onMcpServers?.(record.id, reportedAsGiven(reports, given).filter((r) => !appNames.has(r.name))),
            onRestartForQueue: () => this.#restartForQueue(record, cwd),
            // An overloaded agent that exited during the wait (Tynn #1060): reloaded on the same conversation, the failed prompt resent.
            onOverloadExited: (failed) => this.#restartToResend(record, cwd, failed),
            ...(this.#retryLater ? { retryLater: this.#retryLater } : {}),
            // A Claude agent's tool setting, read when each shell call asks — so a change needs no restart (genie#1188).
            // Autonomous answers the same questions, at the same moment (Tynn #439): Claude's shell calls, and what Codex asks.
            // Where it does not apply, the card says why (`askedWhy`).
            ...(record.provider === 'claude' || record.provider === 'codex' ? {
                permissionDecision: () => {
                    const where = this.#approvalWhere(record);
                    if (record.provider !== 'claude') return codexDecisionFor(where);
                    const decided = permissionDecisionFor((this.#currentRecord?.(record.id) ?? record).permissions, where);
                    // No automatic yes while it is not known that the setting is in force (Tynn #1192).
                    return decided === 'allow' && this.#settingUnsure(entry) ? 'ask' : decided;
                },
                askWhy: () => askedWhy(this.#approvalWhere(record)),
            } : {}),
            // Nor does a run that moved and has not answered yet (Tynn #1248): it may still quit, and what it was given would go with it.
            // THE ONE PLACE THAT DECIDES IT: a run launched in a trusted workspace takes no work once it no longer is. It goes to the next run.
            // And READ NOW (Tynn #364): work for a run launched trusted waits for a fresh read unless the person's own yes stands.
            mayTakeWork: () => entry.readingCut === undefined && entry.bring?.holds !== true && takesWork(),
            // A look that failed is made again at the next message, also when others wait before it (Tynn #1192).
            onQueuedBehind: () => { if (this.#running.get(record.id)?.lookFailed === true) this.#pluginsNow(record.id); },
            onLimitBreach: () => this.#limitBreach(record.id, this.#runLogin(entry)),
            onStartUnexplained: () => { tellFault({ step: session.neverRan ? 'launch' : 'handshake', kind: saidKind(session.failure, session.exit), where: 'the-provider' }); askOfCli(); },
            onGuardMissing: (unprotected) => this.#guardMissing(record.id, entry, unprotected),
            givenTo: () => ({ provider: entry.provider, chat: entry.startRecord?.threadId ?? null }),
            onPluginEnded: ({ path, source }) => {
                const over = this.#endedOver.get(record.id) ?? [], was = over.find((one) => one.source === source);
                // Its account's: with it, then without it. One that is loaded all the same is for the person.
                const again = fromAccount(source) && was?.out !== true && isSynced(this.#claudeFolder(entry.account), path), out = again && this.#syncedAgain.has(record.id);
                this.#endedOver.set(record.id, [...over.filter((one) => one !== was), { path, source, out }]);
                if (again) { entry.startAgain = { cut: false, without: out ? source.slice(0, source.lastIndexOf('@')) : null }; this.#syncedAgain.add(record.id); } else this.#syncedAnswered(record.id);
                return again;
            },
            onStartAgain: (cut) => { if (!here() || entry.startAgain === undefined) return; entry.startAgain = { ...entry.startAgain, cut }; this.#scheduleSetting(record.id); },
            /*
             * A change the UI renders — a parked approval, an answered one, a turn ending.
             *
             * Without this the renderer learned about an approval only when the NEXT ledger row
             * happened to arrive, and a blocked agent produces no further rows by definition.
             */
            onStateChange: () => {
                // One it opened by itself: a reading beside it is asked to leave (Tynn #1378).
                if (session.inTurn !== turnBefore) { turnBefore = session.inTurn; if (turnBefore && entry.account) this.#launchWaits?.(entry.account); }
                if (record.threadId !== null && session.startFailure?.cause === 'no-conversation') this.#refusedChat.set(record.id, record.threadId);
                if (session.startUnexplained) askOfCli();
                // HELD, OR NOT ANY MORE (Tynn #1089): said once per change, after the gate has the reading that held it.
                if (session.held !== heldBefore) {
                    heldBefore = session.held;
                    try { this.#onHeldChanged?.(record.provider); } catch { /* a listener's failure is its own */ }
                }
                // A turn that ended: once per turn.
                const turns = session.turns;
                if (turns > reportedTurns) {
                    reportedTurns = turns;
                    const on = this.#accountOn(entry), end = session.lastTurnEnd;
                    if (on && (end === 'replied' || end === 'signed-out')) { try { this.#onTurnSignIn?.(on, end === 'replied', entry.startedAt); } catch { /* a listener's failure is its own */ } }
                    // A REPLY that ended — not a failed, stopped or held turn; and the plan sounds again next turn.
                    if (session.lastTurnEnd === 'replied') {
                        this.#onAction?.(record.id, 'replied');
                        this.#syncedAnswered(record.id);
                        if (entry.guard === 'asked') this.#pluginGuard?.foundInForce(this.#claudeFolder(entry.account));
                        // A turn that REPLIED went through: a no-reset backoff on its login is over, and the next breach
                        // starts at its first step (genie#1195: `ok` was never called). Only when the login is open — a
                        // reply from a turn that was already running never lets another agent's hold go.
                        const login = this.#runLogin(entry);
                        if (this.#gate.view(login, this.#clock()).state === 'open') this.#gate.ok(login);
                    } else if (session.lastTurnEnd === 'stopped' && !session.stoppedByYou && !session.needsNewDriver) {
                        // Stopped, but not by the person, and this session can go on: the keepalive's to weigh (Tynn #754).
                        // One that needs a new driver is restarted (`#restartForQueue`), which says so itself.
                        this.#onTurnEnd?.(record.id, 'interrupted');
                    } else if (session.goesOn) this.#onTurnEnd?.(record.id, 'provider-stopped');
                    entry.sounded.clear();
                }
                // If the active account changed under it, this may be the moment it moves (`#considerMove`).
                if (this.#elsewhere(entry) !== null) this.#scheduleMove(record.id);
                if (session.running) entry.midTurn = session.inTurn;
                if (this.#awaitsSetting(entry)) this.#scheduleSetting(record.id);
                this.#lookBetween(record.id, entry);
                if (this.#running.get(record.id) === entry) entry.bring?.step();
                this.#emit(record.id);
            },
            /*
             * The provider's own id, guarded at the EARLIEST point Genie controls it.
             *
             * It arrives from the provider — prism-acp's only check is `typeof === 'string'` —
             * so it is untrusted here, not merely when it is read back off disk. Guarding on
             * read alone would defend against a tampered file and not against the party that
             * chose the string.
             */
            onSessionId: (threadId) => {
                if (!threadIdIsResumable(threadId)) {
                    this.unusableThreadIds.set(record.id, threadId);
                    return;
                }
                this.#onThreadId?.(record.id, threadId, record.provider);
            },
            onEvent: (event: StreamEvent, meta) => {
                // A TURN TOOK ITS NUMBER: kept on the record now, so a turn cut off before it ends is never numbered again.
                if (event.kind === 'turn' && event.n > numberedTurn) {
                    numberedTurn = event.n;
                    entry.midTurn = true;
                    // The fresh read covered the work that waited for it, which this turn now carries; the next work reads again.
                    const running = this.#running.get(record.id);
                    if (running) { running.freshTrust = false; running.lookedAt = undefined; running.intoTurn = undefined; }
                    this.#onTurnNumbered?.(record.id, event.n);
                    // It works again: that it was not told to carry on is over.
                    if (this.refusals.get(record.id)?.startsWith(NOT_TOLD)) this.refusals.delete(record.id);
                }
                // A PLAN ARRIVED: kept on the record now, so the next run — after a relaunch, a restart, a new conversation — shows it.
                if (event.kind === 'plan') this.#onPlan?.(record.id, planStepsOf(event));
                /*
                 * `replacesLast` means the SAME message with another chunk of text on the end.
                 *
                 * The row is updated in place rather than appended, and keeps its id and its
                 * arrival time:
                 *
                 *  - **the id**, because a row whose id changed on every chunk would remount on
                 *    every frame, losing a selection, a scroll position and the Inspector's
                 *    subject mid-reply;
                 *  - **the time**, because the ledger's times are arrival times. Re-stamping
                 *    per chunk would report a message as having happened when it FINISHED,
                 *    which moves it in the timeline and drags Lanes with it.
                 *
                 * Without this the host appended every emission, so three chunks became three
                 * rows whose texts were each a longer prefix of the last — the reply repeated
                 * with a growing prefix, which is worse than the fragments it replaced. The
                 * session-level test asserted the FLAG was sent and passed the whole time; only
                 * a row COUNT could have caught it.
                 */
                // What the agent did, sounded ONCE per key (a tool call's many updates; a plan's rewrites in a turn).
                const action = agentActionOf(event);
                if (action && !entry.sounded.has(action.key)) { entry.sounded.add(action.key); this.#onAction?.(record.id, action.kind); }
                const last = rows.at(-1);
                if (meta?.replacesLast && last) {
                    rows[rows.length - 1] = { ...last, event };
                    rowReplaced(entry, last.event);
                } else {
                    rows.push({ id: `${record.id}:${entry.nextRowId++}`, event, at: this.#clock() });
                    rowAdded(entry);
                    entry.helpers.take(event, rows.at(-1)!.at!);
                    this.#helpersMoved(record.id, entry);
                }
                // THE END OF A CALL, or the turn's first sign of life, is when a waiting move goes (Tynn #1248), and neither is a
                // change of the session's state. Cheap: `#elsewhere` is null for every agent on the active account.
                if (this.#elsewhere(entry) !== null) this.#scheduleMove(record.id, event.kind === 'tool' && (event.status === 'completed' || event.status === 'failed'));
                if (touchesBackground(event) && this.#awaitsSetting(entry)) this.#scheduleSetting(record.id);
                this.#lookBetween(record.id, entry);
                if (touchesBackground(event)) entry.bring?.taskChanged();
                this.#emit(record.id);
            },
        });

        entry.session = session;
        this.#running.set(record.id, entry);
        this.#betweenStarts.delete(record.id);
        this.#lifecycle?.starting?.(record.id, entry.run, how.why ?? 'start');
        // An account's first use (Tynn #1084): its usage is read now if it has none of its own (the probe's rules decide).
        if (account) { try { this.#onAccountUsed?.(account); } catch { /* a reader's failure is not the launch's */ } }

        /**
         * A provider can fail to spawn SYNCHRONOUSLY, and that path reaches none of the
         * driver's event handlers.
         *
         * Because the throw happens inside `start()` it never becomes an `onExit` or an
         * `onProtocolError`, and the renderer calls `openAgent` through
         * `void ipcRenderer.invoke(...)`, which swallows a rejection. Without this the click
         * would do **nothing at all, silently** — no red row, no message, no console error.
         * The same silent-failure class as the dropped `onProtocolError`, by a different door.
         *
         * The half-started session is removed rather than left in the map: capacity consumed
         * by nothing, and a row that reads as running when no process exists.
         *
         * ## What this is NOT, because the first version of this comment said it was
         *
         * I measured `spawn('…/npm/codex.cmd', ['app-server', …])` throwing EINVAL on Windows —
         * npm installs CLIs as `.cmd` shims and Node refuses to spawn one without
         * `shell: true`, the CVE-2024-27980 fix — and wrote that codex therefore could not run
         * here at all.
         *
         * **That was the wrong call to measure.** prism-acp passes
         * `shell: process.platform === 'win32'` at both of its spawn sites, verified in the
         * installed 0.6.1, so the library never makes the call I reproduced. Through the real
         * driver, codex starts on Windows and reports a session id.
         *
         * The repro copied the binary and the args faithfully and dropped the options object,
         * which is what made it look complete. Reproducing a library's call means reproducing
         * its options too, or going in at the library's own entry point and letting it build
         * the call.
         *
         * So this guard defends a real shape — `child_process.spawn` does throw synchronously,
         * for a bad cwd type, a bad option, a path the OS rejects — and no longer claims to
         * know which provider hits it. The failure it was first aimed at was a missing
         * workspace folder, which is now refused above, by name, before anything spawns.
         */
        try {
            startPhase(deferred ? 'preparing' : 'handshake');
            session.start();
            this.#refusedChat.delete(record.id);
            this.#cutAtStop.delete(record.id);
            if (entry.readingCut !== undefined) void this.#bringBack(record, entry, how, takesWork);
            else if (cutBefore !== undefined && record.threadId === null) { const words = lostWords(cutBefore.cut); if (words !== null) session.notice(words, { level: 'info', chat: true }); }
            if (entry.readingRecord === true) void this.#openWithRecord(record, entry, lost, afterStops);
            // NEVER SILENT (Tynn #558): a start that has not come up says what it is waiting for. It may still come up.
            if (session.starting) {
                startReport = setTimeout(() => {
                    if (this.#running.get(record.id)?.session !== session || !session.starting) return;
                    const lastWords = session.recentStderr.at(-1);
                    session.notice(`${record.name} has not come up after ${Math.round(this.#startReportMs / 1000)} seconds: still waiting for ${waitingFor}.${lastWords ? ` It last said: ${lastWords}` : ''} It may still start. If it does not, restart it.`);
                    startPhase('slow');
                }, this.#startReportMs);
                startReport.unref?.();
            }
            // Its login is at its limit (the provider's reading says so): held from the start, so nothing is sent to a
            // provider that would refuse it — and the chat says why and until when (Tynn #556).
            if (this.#gate.limitedByReading(this.#runLogin(entry), this.#clock())) {
                session.hold();
                const held = this.#heldWords(this.#runLogin(entry));
                session.notice(held.text, held.times.length > 0 ? { whole: true, times: held.times } : {});
            }
        } catch (error) {
            this.#running.delete(record.id);
            entry.restartAsk?.done(false);

            if (supervisorFailureWords(error) === null) tellFault(startFault('launch', error));
            const configured = providerBinary(record.provider);
            const reason = [
                `Genie could not start ${record.provider}: ${supervisorFailureWords(error) ?? String((error as Error).message ?? error)}.`,
                // The configured PATH, when there is one. An error like "spawn EINVAL" names
                // no file, so on its own it sends the reader looking in the wrong place — and
                // a `GENIE2_<PROVIDER>_BINARY` pointing somewhere stale is a cause nothing
                // else in the message would reveal.
                configured ? `Configured binary: ${configured}` : null,
                // Not where the words before say what to do, nor after a move: that agent goes back by itself.
                how.movedFrom === undefined && supervisorFailureWords(error) === null && !isProviderProgramProblem(String((error as Error).message ?? error)) ? 'Start it again; if that fails too, Genie’s log of this time names the step.' : null,
            ]
                .filter(Boolean)
                .join(' ');

            // A move that did not start goes back (`#moveBack`): nothing is refused to the person yet.
            if (how.movedFrom === undefined) { this.refusals.set(record.id, reason); this.#emit(record.id); }
            return { ok: false, reason };
        }

        this.#emit(record.id);
        // It started (Tynn #766 C): its own sound, if the person chose one. A move to the active account is not a start (Tynn #1011).
        if (how.quiet !== true) this.#onAction?.(record.id, 'started');
        return { ok: true };
    }

    /**
     * WHETHER THE AGENT'S REFUSAL (`refusals`) IS A HOLD (Tynn #1159): it starts by itself once its CLI is settled. Every
     * start forgets it first, so a real refusal after one is never read as a hold.
     */
    startHeld(agentId: AgentId): boolean {
        return this.#blockedStarts.get(agentId)?.held === true;
    }

    /**
     * A SIGN-IN IN AN ACCOUNT'S FOLDER IS OVER, however it ended (Tynn #1011; the review of #2139). A start it refused said "it
     * starts once the sign-in is over", so it starts now: as it was asked, for the agent's record as it is now (one removed
     * meanwhile is not started), under every refusal a start has; its sign-in refusal is gone either way. One whose folder is
     * signing in again waits for that one's end. And an agent that waited to MOVE to that account is asked again. The owner's
     * rule: an agent never sits waiting on a person once the cause is gone.
     */
    launchUnblocked(): void {
        const waiting = [...this.#blockedStarts];
        this.#blockedStarts.clear();
        for (const [id, asked] of waiting) {
            if (this.#running.has(id)) continue;
            if (this.refusals.get(id) === asked.reason) this.refusals.delete(id);
            const record = this.#currentRecord ? this.#currentRecord(id) : asked.record;
            const started = record ? this.start(record, asked.cwd, asked.how) : null;
            if (started === null) this.#startsAgain.delete(id);
            // Genie itself had ended this one to start it again: it gets what waited, or the person is told.
            if (!started?.ok && !this.#blockedStarts.has(id)) this.#betweenStarts.delete(id);
            if (started && !started.ok && !this.#blockedStarts.has(id)) this.notComingBack(id);
            if (started?.ok && asked.how.says) this.notice(id, asked.how.says.words, { chat: true, ...(asked.how.says.level ? { level: asked.how.says.level } : {}) });
            if (started && (asked.how.why === 'settings' || asked.how.why === 'called-off' || asked.how.why === 'account-move-back')) void (started.ok ? this.deliverOwed(id) : this.#blockedStarts.has(id) ? Promise.resolve() : this.#didNotStart(id, started.reason)).catch(() => undefined);
            this.#emit(id);
        }
        for (const [id, entry] of [...this.#running]) {
            this.#scheduleMove(id);
            // What was said to it while a reading was in its folder goes now.
            if (entry.waitsForReading === true) this.#folderGiven(id);
            if (entry.session.workWaiting || entry.bring?.holds === true) this.#releaseWork(entry);
        }
    }

    /** The folders a provider's agents run in now, and their workspaces (Tynn #752): what a switch to a cloud account looks at first. */
    foldersOf(provider: string): Array<{ readonly workspace: string; readonly cwd: string }> {
        return [...this.#running.values()].flatMap(({ provider: on, startRecord, cwd }) => (on === provider && startRecord !== undefined && cwd !== undefined ? [{ workspace: startRecord.workspaceId, cwd }] : []));
    }

    /**
     * HOW MANY RUNS ARE IN AN ACCOUNT'S FOLDER NOW (Tynn #1011): every run launched there, whichever account is active
     * (after a switch an agent stays in the old account's folder until its turn is over), and one that is still stopping or
     * that a stop could not end. "Sign out and remove" never takes the folder while this is not zero.
     */
    runningIn(configDir: string): number {
        let count = 0;
        // One that ended by itself is on the list until it is started again, and in no folder (Tynn #1452).
        for (const { session, launchedConfigDir } of this.#running.values()) if (launchedConfigDir === configDir && (session.running || session.starting)) count += 1;
        for (const { dir } of this.#stoppingIn.values()) if (dir === configDir) count += 1;
        return count;
    }

    /**
     * THE FOLDER OF AN ACCOUNT IS TO GO (Tynn #1480): the agents that do nothing there move to the active account now, one after another. While one
     * works there nobody is moved: it moves by itself, and the folder stays for now. `stuck`: who is still there, and why.
     */
    async leaveFolder(configDir: string): Promise<{ readonly working: number; readonly stuck: readonly { readonly name: string; readonly why: string }[] }> {
        const there = [...this.#running].filter(([, e]) => e.launchedConfigDir === configDir);
        const mayGo = (e: Running): boolean => { const when = this.#movesTo(e) === null ? null : this.#moveWhen(e); return when === 'work' || when === 'message'; };
        const working = there.filter(([, e]) => !mayGo(e)).length;
        if (working > 0) return { working, stuck: [] };
        // A reading of Genie's in the other account's folder leaves first.
        const to = there[0] && this.#movesTo(there[0][1]);
        if (to) await this.#folderFree?.(to);
        for (const [id, e] of there) if (this.#running.get(id) === e) { e.moveAsked = true; const move = this.#considerMove(id, true); this.#trackMove(move); await move.catch(() => undefined); }
        const end = Date.now() + STARTS_WAIT_MS, up = (id: AgentId): boolean => { const e = this.#running.get(id); return !e || (!e.session.starting && e.sayRunning !== true); };
        const sleep = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms).unref?.(); });
        // One that does not come up on the new account goes back into this folder.
        for (;;) {
            await Promise.race([this.moved(), sleep(MOVES_WAIT_MS)]);
            if (there.every(([id]) => up(id)) || Date.now() >= end) break;
            await sleep(250);
        }
        const stuck = there.flatMap(([id, was]) => {
            const e = this.#running.get(id), here = e?.launchedConfigDir === configDir || this.#stoppingIn.get(id)?.dir === configDir;
            if (!here && up(id)) return [];
            const name = this.#currentRecord?.(id)?.name ?? (e ?? was).startRecord?.name ?? id;
            return [{ name, why: !here ? 'it is still starting on the other account' : (e && this.#staysWhy(e)) ?? (e && this.#moveWhen(e) === 'account' ? 'a sign-in or an update is using the other account' : e ? 'it did not start on the other account' : 'its old process did not end') }];
        });
        return { working: 0, stuck };
    }

    /** Whether one of the provider's agents WORKS in that folder: in a turn, starting or stopping there. `null` is the provider's default one (Tynn #1378). */
    worksIn(provider: string, dir: string | null): boolean {
        return this.#runsIn(provider, dir).some((e) => e.session.inTurn || e.session.starting) || [...this.#stoppingIn.values()].some((e) => e.provider === provider && e.dir === dir);
    }

    /** Resolves once a switch's moves are over and no agent is starting in that folder, or it took long: what is asked for then looks again. */
    async atRestIn(provider: string, dir: string | null): Promise<void> {
        const sleep = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms).unref?.(); });
        await Promise.race([this.moved(), sleep(MOVES_WAIT_MS)]);
        const end = Date.now() + STARTS_WAIT_MS;
        while (Date.now() < end && this.#runsIn(provider, dir).some((e) => e.session.starting)) await sleep(250);
    }

    #runsIn(provider: string, dir: string | null): Running[] {
        return [...this.#running.values()].filter((e) => e.provider === provider && e.launchedConfigDir === dir);
    }

    /** A turn may begin: nothing of Genie's reads in its account's folder (Tynn #1378). Asking tells a reading to leave; what waits goes by `launchUnblocked`. */
    #folderGiven(agentId: AgentId): boolean {
        const entry = this.#running.get(agentId);
        if (!entry?.account || entry.session.inTurn) return true;
        entry.waitsForReading = (this.#launchWaits?.(entry.account, MESSAGE_WAIT_MS) ?? null) !== null;
        return !entry.waitsForReading;
    }

    /**
     * THE ACTIVE ACCOUNT OF A PROVIDER CHANGED (Tynn #1011). The owner: "agents keep running when we switch. provider accounts
     * never dictate agent operations, only rate limits." Every running agent of the provider moves to the new account within
     * moments, busy ones too (Tynn #1248, core/account-move.ts: at the end of the call it is in).
     */
    /** The model each running agent of the provider had chosen (Tynn #752); none for one that chose none. */
    modelsOf(provider: string): Array<string | undefined> {
        return [...this.#running].flatMap(([id, entry]) => (entry.provider === provider ? [(this.#currentRecord?.(id) ?? entry.startRecord)?.model] : []));
    }

    /** The provider's agents running now, on whichever account (Tynn #1205): the ones a switch is for. */
    runningOf(provider: string): number {
        return [...this.#running.values()].filter((entry) => entry.provider === provider).length;
    }

    /**
     * THE AGENTS NOT YET ON THE ACTIVE ACCOUNT (Tynn #1084): per account they are still on, how many, and what they wait for when
     * that has no time limit; the panel says so instead of leaving the person to guess.
     */
    stillOn(provider: string): StillOnAccount[] {
        const out = new Map<string, StillOnAccount & { count: number }>();
        for (const entry of this.#running.values()) {
            if (entry.provider !== provider || !this.#movesTo(entry)) continue;
            const on = entry.account!;
            // One that cannot move is counted apart, with why it stays.
            const stays = this.#staysWhy(entry);
            const when = stays === null ? this.#moveWhen(entry) : undefined, after = when && moveAfter(when), quiet = when === 'quiet', idle = when === 'work', holds = when === 'holds' ? this.#holds(entry) : null;
            // Each that its own work holds is said by itself: what holds it, and until when.
            const key = holds ? `holds|${entry.session.agentId}` : `${on.id}|${stays ?? ''}|${quiet ? 'quiet' : idle ? 'work' : after ?? ''}`;
            const seen = out.get(key) ?? { accountId: on.id, label: on.label, count: 0, ...(stays !== null ? { stays } : {}), ...(after ? { after } : {}), ...(quiet ? { whenQuiet: true as const } : {}), ...(idle ? { withWork: true as const } : {}), ...(holds ? { holds, agentId: entry.session.agentId, name: this.#currentRecord?.(entry.session.agentId as AgentId)?.name ?? entry.startRecord?.name ?? entry.session.agentId } : {}) };
            seen.count += 1;
            out.set(key, seen);
        }
        return [...out.values()];
    }

    /** THE AGENTS THAT WENT BACK because the active account did not start them (Tynn #1248), one entry a provider: core/account-stays.ts. */
    failedMoves(): FailedMove[] {
        const out: FailedMove[] = [];
        for (const [provider, failed] of this.#failedMove) {
            const from = new Set<string>(), said = new Set<string>();
            let count = 0;
            for (const [id, entry] of this.#running) {
                const stayed = this.#stayedWhy.get(id);
                // One that broke where it came back is Broken, and says so itself.
                if (entry.provider !== provider || stayed?.said === undefined || stayed.to !== failed.to.id || this.#staysWhy(entry) === null || !entry.session.running || entry.session.turnState === 'failed') continue;
                count += 1;
                from.add(entry.account!.label);
                if (stayed.said !== '') said.add(stayed.said);
            }
            if (count > 0) out.push({ provider, to: failed.to, from: [...from], said: [...said], count, at: failed.at });
        }
        return out;
    }

    /** Why a run stays on its account rather than moving to the active one, or `null` when it moves (Tynn #1084). */
    #staysWhy(entry: Running): string | null {
        const to = this.#movesTo(entry);
        const stayed = to ? this.#stayedWhy.get(entry.session.agentId as AgentId) : undefined;
        return to && stayed && stayed.to === to.id ? stayed.why : null;
    }

    /**
     * "RESTART ON <ACTIVE> NOW" (Tynn #1084): the person's explicit go. Every agent of the provider still on another account
     * (or the one named) moves now, through the same move as an idle one (same thread, what waited delivered to the new run,
     * back to the old account if it does not come up), but without waiting for its turn, its tools or its queue: the person
     * chose to cut them. How many were asked to move.
     */
    moveNow(provider: string, agentId?: AgentId, options: { readonly fresh?: boolean } = {}): number {
        let count = 0;
        if (this.#shutdownPending) return count;
        for (const [id, entry] of this.#running) {
            if (entry.provider !== provider || (agentId !== undefined && id !== agentId) || !this.#movesTo(entry)) continue;
            // One that does not move by itself is restarted only FRESH, on a new chat, and only when the person said so.
            const stays = this.#staysWhy(entry) !== null;
            if (stays && options.fresh !== true) continue;
            this.#toldStayed.delete(id);
            entry.moveAsked = true;
            this.#trackMove(this.#considerMove(id, true, stays));
            count += 1;
        }
        return count;
    }

    /** Why nobody can be moved now, in words; `null` = they can. */
    moveRefused(): string | null { return this.#shutdownPending ? 'Genie is about to stop, so nothing was moved. Try again once it is back.' : null; }

    /** Whether nothing runs in that account's folder: what is in the way of its link may be set aside (Tynn #1244). */
    #nothingIn(account: AccountRecord): boolean {
        const dir = accountLaunchDir(account);
        return dir !== null && this.runningIn(dir) === 0;
    }

    /**
     * WHETHER THE AGENT'S CHAT IS GONE FROM THE MACHINE (Tynn #1230, #1244), looked for where a start on `account` would. Only a
     * UUID's absence is a fact: the store reports any other id absent without looking. One Genie cannot tell of is resumed.
     */
    #chatGone(record: AgentRecord, account: AccountRecord): boolean {
        const thread = record.threadId;
        if ((record.provider !== 'claude' && record.provider !== 'codex') || thread === null || !threadIdIsResumable(thread) || !SESSION_UUID.test(thread)) return false;
        return this.#threadInAccount(thread, accountLaunchDir(account), record.provider) === 'absent';
    }

    /**
     * A NEW CHAT THAT IS NOT BLANK (Tynn #1244): what Genie recorded of the earlier one goes above its first prompt, as a provider
     * switch's does (core/carry-over.ts), whatever account or provider it was on; it takes the place of what a switch held for it. Until it
     * is read, for {@link RECORD_READ_MS} at the most, the work waits; then the agent's chat says what it starts with.
     */
    async #openWithRecord(record: AgentRecord, entry: Running, gone: boolean, stopped?: readonly number[]): Promise<void> {
        let late: ReturnType<typeof setTimeout> | undefined;
        const tooLate = new Promise<null>((resolve) => { late = setTimeout(() => { resolve(null); }, RECORD_READ_MS); late.unref?.(); });
        const rows = await Promise.race([this.historyRows(record.id, { limit: HISTORY_LIMIT, maxBytes: HISTORY_ROWS_MAX_BYTES }).then((h) => h.rows, () => null), tooLate]);
        clearTimeout(late);
        if (this.#running.get(record.id) !== entry) return;
        // Turns are numbered over the agent's whole life, so the first one read says whether there were any before it.
        const first = rows?.flatMap((r) => (r.event.kind === 'turn' ? [r.event.n] : []))[0] ?? (record.lastTurn ?? 0) + 1;
        const carried = buildCarryOver({ from: GENIE_RECORD, to: record.provider, agentName: record.name, rows: rows ?? [], plan: record.plan ?? [], since: null, more: first > 1, stopped, maxTurns: RECORD_TURNS, maxChars: RECORD_CHARS });
        if (carried !== null) entry.session.carry(carried);
        const words = newChatWords({ agentName: record.name, gone, carried, spoken: (record.lastTurn ?? 0) > 0 });
        entry.readingRecord = false;
        if (words !== null) entry.session.notice(words, { chat: true, carries: carried });
        this.#releaseWork(entry);
        this.#emit(record.id);
    }

    /** The account a run is on now: the active one when it runs in the active account's folder, else the one it launched on. */
    #accountOn(entry: Running): AccountRecord | undefined {
        const active = this.#activeAccount?.(entry.provider);
        if (active && entry.launchedConfigDir !== undefined && accountLaunchDir(active) === entry.launchedConfigDir) return active;
        return entry.account;
    }

    /** The active account a run moves to, or `null` when it is on it already. */
    #movesTo(entry: Running): AccountRecord | null {
        if (entry.account === undefined || entry.launchedConfigDir === undefined) return null;
        const active = this.#activeAccount?.(entry.provider);
        if (!active || active.provider !== entry.provider || accountLaunchDir(active) === entry.launchedConfigDir) return null;
        return active;
    }

    #accountView(entry: Running): Pick<LiveSession, 'account'> {
        const on = this.#accountOn(entry);
        if (!on) return {};
        const to = this.#movesTo(entry);
        const stays = this.#staysWhy(entry);
        if (to && stays !== null) return { account: { id: on.id, label: on.label, stays: { id: to.id, label: to.label, why: stays } } };
        const when = to ? this.#moveWhen(entry) : undefined, after = when && moveAfter(when);
        // Moved here and not up yet, or moved back to where it was: each is said while it lasts (Tynn #1248).
        const restarting = entry.sayRunning === true;
        return { account: { id: on.id, label: on.label, ...(to ? { movesTo: { id: to.id, label: to.label, ...(after ? { after } : {}), ...(when === 'quiet' ? { whenQuiet: true as const } : {}), ...(when === 'work' ? { withWork: true as const } : {}), ...(when === 'holds' ? { holds: this.#holds(entry)! } : {}) } } : {}), ...(restarting ? { restarting: true as const } : {}) } };
    }

    /** Tynn #1089: what the held agents on each provider's spent ACTIVE account are shown (core/active-out.ts); absent = nothing. */
    readonly #activeOut = new Map<string, import('../core/active-out.js').ActiveOutView>();

    /** The window the provider refuses this login for by its own reading (the gate), and until which reset, or `null` (Tynn #1089, #1643). */
    refusedWindow(provider: string, accountId: string): RefusedWindow | null {
        const login = this.#loginOf(provider, accountId), view = this.#gate.view(login, this.#clock());
        if (view.state !== 'paused') return null;
        const at = this.#gate.refusedAt(login, view.window);
        return { window: view.window, resetsAtMs: view.resetsAtMs, ...(at === undefined ? {} : { at }) };
    }

    refusedUntil(provider: string, accountId: string): number | null {
        return this.refusedWindow(provider, accountId)?.resetsAtMs ?? null;
    }

    /** Whether an agent of this provider is held on the limit on the ACTIVE account (the one a switch would move it off). */
    heldOnActive(provider: string): boolean {
        for (const entry of this.#running.values()) if (this.#heldOnActiveRun(entry, provider)) return true;
        return false;
    }

    /** The agents a switch off the ACTIVE account is made for (Tynn #1160): read before it, told once it has happened. */
    heldOnActiveIds(provider: string): AgentId[] {
        return [...this.#running].filter(([, entry]) => this.#heldOnActiveRun(entry, provider)).map(([id]) => id);
    }

    #heldOnActiveRun(entry: Running, provider: string): boolean {
        return entry.provider === provider && entry.session.held && entry.session.running && this.#movesTo(entry) === null;
    }

    /**
     * WHEN THE ACTIVE ACCOUNT RUNS OUT (Tynn #1089): genie-host's ActiveOutService says what the held agents show — the line
     * where each is held, with `Switch to` under Ask me — and, said once, as a line in each one's stream. `null`: nothing.
     */
    setActiveOut(provider: string, view: import('../core/active-out.js').ActiveOutView | null): void {
        if (view === null) this.#activeOut.delete(provider);
        else this.#activeOut.set(provider, view);
        for (const [id, entry] of this.#running) {
            if (entry.provider !== provider) continue;
            if (view !== null && this.#heldOnActiveRun(entry, provider)) entry.session.notice(view.words, asNotice(view));
            this.#emit(id);
        }
    }

    #activeOutOf(entry: Running): Pick<LiveSession, 'activeOut'> {
        const view = this.#activeOut.get(entry.provider);
        if (view && this.#heldOnActiveRun(entry, entry.provider)) return { activeOut: view };
        const gone = this.#goneBackFor(entry);
        if (gone !== null) return this.#staysWhy(entry) === null && this.#moveWhen(entry) === 'quiet' ? { activeOut: { words: followsWords(gone.words), moveNow: true } } : {};
        const offered = this.#backOffer.get(entry.provider);
        return offered && entry.session.running && this.#movesTo(entry) === null ? { activeOut: offered } : {};
    }

    /** The account Genie went back to by itself, per provider, and the words for it (Tynn #1428, core/switch-back.ts). */
    readonly #goneBack = new Map<string, { readonly id: string; readonly words: string }>();
    /** "Switch back", under Ask me: where every agent on the active account is. */
    readonly #backOffer = new Map<string, import('../core/active-out.js').ActiveOutView>();

    /**
     * GENIE GOES BACK TO AN ACCOUNT (Tynn #1428): said before the switch, so no agent is moved for it before it is quiet. `null`: somebody chose
     * an account, or it was refused; from then on a switch moves every agent within moments, as always (Tynn #1248).
     */
    goesBack(provider: string, to: { readonly id: string; readonly words: string } | null): void {
        if (to === null) { if (!this.#goneBack.delete(provider)) return; } else {
            this.#goneBack.set(provider, to);
            // It was read with room after its reset: who comes to it is not held for the old limit.
            this.#gate.readAfterReset(this.#loginOf(provider, to.id), this.#clock());
            this.#wake();
        }
        for (const [id, entry] of this.#running) if (entry.provider === provider) { if (this.#elsewhere(entry) !== null) this.#scheduleMove(id); this.#emit(id); }
    }

    setBackOffer(provider: string, view: import('../core/active-out.js').ActiveOutView | null): void {
        if (view === null) { if (!this.#backOffer.delete(provider)) return; } else this.#backOffer.set(provider, view);
        for (const [id, entry] of this.#running) if (entry.provider === provider) this.#emit(id);
    }

    /** Every running agent of the provider is told in its chat; one that has not come along yet, that it will. */
    saysWentBack(provider: string, words: string): void {
        for (const [id, entry] of this.#running) {
            if (entry.provider !== provider) continue;
            const when = this.#movesTo(entry) === null ? null : this.#moveWhen(entry);
            entry.session.notice(when === 'quiet' || when === 'work' ? followsWords(words, when === 'work') : words, { level: 'info', chat: true });
            this.#emit(id);
        }
    }

    /** The agents that have not come along yet, and what each still does. */
    following(provider: string): Follower[] {
        const out: Follower[] = [];
        for (const [id, entry] of this.#running) {
            if (entry.provider !== provider || this.#goneBackFor(entry) === null || this.#staysWhy(entry) !== null) continue;
            const does = this.#stillDoes(entry);
            if (does !== null && !entry.session.limitIdle) out.push({ name: this.#currentRecord?.(id)?.name ?? entry.startRecord?.name ?? id, does });
        }
        return out;
    }

    /** The way back this run has still to follow, or `null`: it is on the active account, or somebody chose that one. */
    #goneBackFor(entry: Running): { readonly id: string; readonly words: string } | null {
        const to = this.#movesTo(entry), gone = this.#goneBack.get(entry.provider);
        return to && gone && gone.id === to.id ? gone : null;
    }

    /** What a restart now would cut or lose, in words; `null`: nothing, it is quiet. */
    #stillDoes(entry: Running): string | null {
        const { session } = entry;
        if (session.pendingApproval !== null) return 'waits for an answer';
        if (session.inTurn || session.starting || entry.sayRunning === true || entry.readingCut !== undefined || entry.bring?.holds === true) return 'is working';
        const kinds = entry.background.kinds(entry.rows);
        if (kinds.includes('shell')) return 'runs a command';
        if (kinds.includes('subagent')) return 'has a helper working';
        if (kinds.length > 0) return 'runs a task';
        return entry.provider !== 'codex' && session.cooling ? 'has just finished' : null;
    }

    accountChanged(provider: string): void {
        // Another account now: who went back from the one before is no news of this switch.
        if (this.#failedMove.get(provider)?.to.id !== this.#activeAccount?.(provider)?.id && this.#failedMove.delete(provider)) this.#movesChanged();
        const active = this.#activeAccount?.(provider)?.id;
        for (const [id, entry] of this.#running) if (entry.provider === provider) {
            // That it stayed was about the account before this one: switched there again, it is tried again.
            if (this.#toldStayed.get(id) !== active) this.#toldStayed.delete(id);
            if (this.#stayedWhy.get(id)?.to !== active) this.#stayedWhy.delete(id);
            delete entry.moveAsked;
            this.#scheduleMove(id);
        }
    }

    /**
     * A SWITCH TELLS EVERY AGENT ITS NEW ROOM (Tynn #1011; the owner: "whenever we have an account switch make sure to post the
     * updated rate limit status so agents know it is reset"). At once: the new account's last reading is published as the
     * provider's headroom (fresh: no earlier window carried over), the provider is asked for a live one where it can answer,
     * the new account's hold opens unless its own reading says it is spent, and every running agent of the provider has its
     * headroom replaced (no stale "N% until you hit your rate limit"), a line naming the account and its room ahead of its next
     * turn, and any limit hold lifted.
     */
    accountSwitched(provider: string, input: { readonly account: AccountRecord; readonly headroom: Headroom | null }): void {
        const now = this.#clock();
        if (input.headroom) this.#onHeadroom?.(provider, input.headroom, { accountId: input.account.id, runId: 'account-switch', fresh: true });
        const login = this.#loginOf(provider, input.account.id);
        if (!this.#gate.limitedByReading(login, now)) this.#gate.resumeNow(login);
        let reader: Running | null = null;
        for (const [id, entry] of this.#running) {
            if (entry.provider !== provider) continue;
            // A run in another directory than the new account's moves (`#considerMove`); until it does it is on the OLD account,
            // so its hold stays and what waited goes to the new process, never to the account that refuses it.
            const moves = entry.account !== undefined && entry.launchedConfigDir !== undefined && entry.launchedConfigDir !== accountLaunchDir(input.account);
            // Honest about where it is (Tynn #1084): until it has moved, it is still on the old account.
            entry.session.accountSwitched(switchNoteFor({ to: input.account.label, from: entry.account?.label ?? input.account.label, movesLater: moves, whenQuiet: this.#goneBackFor(entry) !== null, withWork: moves && this.#moveWhen(entry) === 'work', holds: moves && this.#moveWhen(entry) === 'holds', headroom: input.headroom, nowMs: now }), input.headroom, !moves);
            if (moves) this.#scheduleMove(id);
            // Only a run on the new account can read the new account's room.
            else if (reader === null && entry.session.canReadRateLimits) reader = entry;
            this.#emit(id);
        }
        reader?.session.readRateLimits()?.catch(() => { /* no reading: the published one stands */ });
        this.#wake();
    }

    /**
     * WHOSE READING IT IS (Tynn #478/#751, #1011). In ONE directory the account can change under a running process (a sign-in
     * again in the default home, #753), so a reading there is the active account's. A run in a directory of its OWN keeps
     * its account until it moves, so a reading from it is that account's, whichever is active now.
     */
    #readingAccount(entry: Running): { readonly accountId: string; readonly pinned?: true } {
        const active = this.#activeAccount?.(entry.provider);
        if (entry.account && active && entry.launchedConfigDir !== undefined && accountLaunchDir(active) !== entry.launchedConfigDir) return { accountId: entry.account.id, pinned: true };
        return { accountId: this.#activeId(entry.provider) };
    }

    /** The active account, when this run is on another one and was not told that it stays there. */
    #elsewhere(entry: Running): AccountRecord | null {
        if (entry.account === undefined) return null;
        const active = this.#activeAccount?.(entry.provider);
        if (active === null || active === undefined || accountLaunchDir(active) === (entry.launchedConfigDir ?? null)) return null;
        // Told it cannot move to this account: not asked again on every change (a switch, `accountChanged`, asks again).
        return this.#toldStayed.get(entry.session.agentId as AgentId) !== active.id ? active : null;
    }

    /**
     * An agent's record changed: its running session follows the tool setting at once (Tynn #1192). A workspace's trust is not
     * told here: every call and all new work read it as it is then, and follow.
     */
    toolSettingChanged(agentId: AgentId): void {
        const entry = this.#running.get(agentId);
        if (this.cutForSetting(agentId)) return;
        entry?.shellLines?.sync();
        if (!entry || this.#withoutProjectFilesFor === undefined || !entry.session.running || entry.session.starting) return;
        const asks = this.#settingAsks(entry);
        if (entry.asks === asks) return;
        entry.asks = asks;
        if (asks) { this.#lookAtPlugins(agentId, entry); return; }
        // "All tools": what a plugin held goes, and a session without the project's settings gets them back when it is quiet.
        this.#releaseWork(entry);
        if (this.#awaitsSetting(entry)) this.#scheduleSetting(agentId);
    }

    /** Whether something is asked under its setting as it is now: every setting but "all tools" in a trusted workspace. */
    #settingAsks(entry: Running): boolean {
        const record = entry.startRecord!;
        return toolSettingOf((this.#currentRecord?.(record.id) ?? record).permissions, this.#approvalWhere(record).untrusted).answer !== 'allow';
    }

    /**
     * A RUN THAT ASKS NOTHING AND WHOSE SETTING NOW DOES IS ENDED AT ONCE (Tynn #1192), its turn and its background work with it, and
     * started again on the same conversation with its questions. `true`: it was. One that still starts has no work, and is ended when it is up.
     */
    cutForSetting(agentId: AgentId): boolean {
        const entry = this.#running.get(agentId);
        if (!entry || entry.unasked !== true || !entry.session.running || entry.session.starting || !this.#settingAsks(entry)) return false;
        const { session } = entry, inTurn = session.inTurn || session.runningCall !== null;
        const why = this.#approvalWhere(entry.startRecord!).untrusted ? CUT_BY_UNTRUST : CUT_BY_SETTING;
        this.#cutting.add(agentId);
        session.carryToNextRun();
        this.stop(agentId, { graceful: false, now: true, again: true });
        const again = this.againTry(agentId);
        void this.#startAfterCut(agentId, entry, why, inTurn, again).catch(() => { this.#cutting.delete(agentId); }).finally(again.over);
        return true;
    }

    async #startAfterCut(agentId: AgentId, { session, startRecord, cwd }: Running, why: string, inTurn: boolean, again: AgainTry): Promise<void> {
        const verdict = await this.ended(agentId).catch(() => null), commands = verdict?.verified === false && verdict.commandsOnly === true;
        // Stopped by the person meanwhile, or Genie quits, or the agent is gone.
        const record = this.#currentRecord ? this.#currentRecord(agentId) : startRecord, wanted = this.#cutting.delete(agentId);
        if (!wanted || !again.wanted() || !record || cwd === undefined) return;
        const cut = inTurn ? { text: CUT_TURN, by: 'genie', turn: true as const } : undefined;
        if (!hasEnded(verdict)) { await this.#staysStopped(agentId, NOT_ENDED, NOT_ENDED, cut); return; }
        // What ran in the background the new run is asked to start again, with why it ended (#bringBack).
        const did = `${why} ${commands ? MAY_STILL_RUN : verdict?.untracked ? `${WORK_STOPPED} ${OUTSIDE_MAY_RUN}` : WORK_STOPPED}`;
        const started = this.start({ ...record, threadId: record.threadId ?? session.cliSessionId ?? null }, cwd, { quiet: true, why: 'settings' });
        if (!started.ok) { await this.#didNotStart(agentId, started.reason, cut, `${did} `); return; }
        await this.tell(agentId, `${did} ${STARTING_AGAIN}`);
        await this.deliverOwed(agentId, cut);
    }

    /** An agent Genie itself ended to start it again, and did not start: why, on the agent and in its chat. What waits is kept for the person's Start. */
    async #staysStopped(agentId: AgentId, reason: string, words: string, cut?: ToldThen): Promise<void> {
        if (cut) this.#keepTurnCut(agentId, this.#owe(agentId, cut.text, cut.by, cut.turn));
        this.refusals.set(agentId, reason);
        this.#emit(agentId);
        await this.tell(agentId, words);
    }

    /** Its new start was refused. One that only waits comes by itself (`launchUnblocked`): that is said as what it is, and it gets what waited then. */
    async #didNotStart(agentId: AgentId, reason: string, then?: ToldThen, before = ''): Promise<void> {
        const waits = this.#blockedStarts.has(agentId);
        await this.#staysStopped(agentId, reason, `${before}${waits ? startsLater(reason) : notStartedAgain(reason)}`, waits ? undefined : then);
        if (waits) await this.deliverOwed(agentId, then);
    }

    /** A message for an agent between the two runs of a cut: kept for the second, which gets it once. One its sender tells again is not. */
    #keptForNextRun(agentId: AgentId, text: string, by: string | null, context: PromptContext): boolean {
        if (this.#endedReady.has(agentId)) return context.retold !== true && this.#keepForReturn(agentId, text, by);
        if (!this.#cutting.has(agentId) || context.retold === true) return false;
        if (by === 'you') this.#onPersonTurn?.(agentId);
        // One that could not be written down goes to the second as it is, once that runs.
        void this.recordOwed(agentId, text, by).catch(async () => { await this.ended(agentId); this.deliver(agentId, text, by); });
        return true;
    }

    #claudeFolder(account: AccountRecord | undefined): string { return claudeLaunchConfigDir(account ?? {}) ?? join(userHome(), '.claude'); }

    /** Its launch is not the one its tool setting needs: made under "all tools", or with a project's plugin; or things were left out that need not be. */
    #wrongSettings(entry: Running): boolean {
        const loaded = entry.module === 'gone' || (entry.added ?? null) !== null || entry.launchAsked === false || (entry.launchedUntrusted !== true && entry.withoutProject !== true && (entry.projectPlugin ?? null) !== null);
        const less = entry.withoutProject === true || entry.leftOut === true || (entry.bypassOff ?? null) !== null;
        // This is read at every change of state: no record is read for a run with neither.
        if (!loaded && !less) return false;
        // Launched in a trusted workspace that no longer is: `mayTakeWork` holds it, and the person starts it again.
        if (entry.launchedUntrusted !== true && this.#approvalWhere(entry.startRecord!).untrusted) return false;
        return this.#settingAsks(entry) ? loaded : less;
    }

    /** It is not known that the setting is in force on this run: nothing gets an automatic yes. */
    #settingUnsure(entry: Running): boolean {
        return entry.shellLines?.unsure === true || ((entry.module !== undefined || this.#wrongSettings(entry)) && this.#settingAsks(entry));
    }

    /**
     * WORK UNDER A SETTING THAT ASKS LOOKS AT THE PLUGINS FIRST (Tynn #1192), and waits for that look: the project can have changed
     * since the start. On a run that asks nothing the look is for whether the settings still allow that.
     */
    #pluginsNow(agentId: AgentId): boolean {
        const entry = this.#running.get(agentId);
        if (!entry || this.#withoutProjectFilesFor === undefined || entry.provider !== 'claude' || (entry.unasked !== true && !this.#settingAsks(entry))) return true;
        if (!this.#wrongSettings(entry) && entry.lookedAt !== undefined && Date.now() - entry.lookedAt < LOOK_COVERS_MS) return true;
        this.#lookAtPlugins(agentId, entry);
        return false;
    }

    /** The driver says that its guard is not in force on this run: Genie does without, here and at the next starts on that account. */
    #guardMissing(agentId: AgentId, entry: Running, unprotected: readonly string[]): string | null {
        // An agent whose setting asks does not work without this part.
        if (unprotected.includes('skill_shell_block') && this.#settingAsks(entry)) return SHELL_BLOCK_MISSING;
        if (this.#running.get(agentId) !== entry || entry.guard === undefined || entry.guard === 'missing') return null;
        this.#pluginGuard?.foundMissing(this.#claudeFolder(entry.account));
        this.#withoutGuard(agentId, entry, 'missing', GUARD_MISSING);
        return null;
    }

    #withoutGuard(agentId: AgentId, entry: Running, guard: 'asked' | 'missing', words: string): void {
        entry.guard = guard;
        entry.lookedAt = undefined;
        this.#sayGuard(agentId, entry, words);
        this.#lookAtPlugins(agentId, entry);
    }

    #sayGuard(agentId: AgentId, entry: Running, words: string): void {
        const said = `${agentId} ${words}`;
        if (this.#guardSaid.has(said)) return;
        this.#guardSaid.add(said);
        entry.session.notice(words, { chat: true });
    }

    #lookAtPlugins(agentId: AgentId, entry: Running): void {
        if (entry.looking === true || entry.cwd === undefined || entry.provider !== 'claude') return;
        entry.looking = true;
        void this.#look(agentId, entry).then(() => { entry.lookFailed = false; }, () => {
            // Nothing is known of them, so nothing goes; the next message looks again.
            entry.looking = false;
            entry.lookedAt = undefined;
            if (this.#running.get(agentId) !== entry || !entry.session.running) return;
            if (entry.lookFailed !== true) entry.session.notice(LOOK_FAILED, { chat: true });
            entry.lookFailed = true;
            this.#emit(agentId);
        });
    }

    async #look(agentId: AgentId, entry: Running): Promise<void> {
        const configDir = this.#claudeFolder(entry.account), thread = entry.session.cliSessionId ?? entry.startRecord?.threadId ?? null;
        const places = { cwd: entry.cwd!, home: userHome(), configDir }, counted = entry.guard === 'counted-on', without = entry.launchedUntrusted === true || entry.withoutProject === true;
        if (entry.unasked === true) {
            await Promise.all([this.#administratorsPolicy!(configDir), personsForGuard(places), projectForGuard(places)]).then(([rules, persons, project]) => {
                entry.looking = false;
                if (this.#running.get(agentId) !== entry || !entry.session.running) return;
                entry.bypassOff = bypassOffIn(rules, persons, project);
                if (entry.bypassOff === null) { entry.lookedAt = Date.now(); this.#releaseWork(entry, true); } else {
                    entry.session.carryToNextRun();
                    this.#sayPlugin(agentId, bypassOffWords(entry.bypassOff));
                    this.#scheduleSetting(agentId);
                }
                this.#emit(agentId);
            });
            return;
        }
        const look: Promise<[PluginLook | null, PluginLook]> = counted
            ? Promise.all([without ? null : projectForGuard(places), personsForGuard(places)]).then(([project, persons]): [PluginLook | null, PluginLook] => {
                if ('kind' in persons) return [null, persons];
                if (project !== null && 'kind' in project) return [project, { kind: 'none' }];
                // What the launch did not name: a new start leaves it out.
                entry.added = toDisable(persons, project).find(({ name }) => entry.disabled?.includes(name) !== true) ?? null;
                return [null, { kind: 'none' }];
            })
            : Promise.all([without ? null : workspacePlugin(places), keptPlugin(places, thread)]);
        await Promise.all([look, this.#administratorsPolicy?.(configDir) ?? NO_POLICY]).then(([[plugin, module], { override, shell }]) => {
            entry.looking = false;
            if (this.#running.get(agentId) !== entry || !entry.session.running) return;
            if (shell !== null && this.#settingAsks(entry)) { entry.session.endOver(shellPolicyWords(shell, 'the session was ended')); this.#emit(agentId); return; }
            // The driver's report came meanwhile.
            if (counted && entry.guard !== 'counted-on') { this.#lookAtPlugins(agentId, entry); return; }
            if (counted && override !== null) { entry.added = null; this.#withoutGuard(agentId, entry, 'asked', overrideWords(override)); return; }
            const { session } = entry, held = module.kind !== 'none' ? heldWords(module) : null;
            if (plugin !== null && plugin.kind !== 'none') entry.projectPlugin = plugin;
            if (held !== null) entry.module = 'there';
            else if (entry.module === 'there') entry.module = 'gone';
            if (!this.#settingAsks(entry)) { this.#releaseWork(entry, true); return; }
            const again = this.#wrongSettings(entry);
            if (again || held !== null) {
                if (held !== null && entry.moduleSaid !== held) session.notice(held, { chat: true });
                entry.moduleSaid = held;
                if ((held !== null || entry.projectPlugin || entry.added) && session.discardWaiting(reloadsPlugins)) session.notice(RELOAD_NOT_SENT, { chat: true, whole: true });
                if (again) {
                    session.carryToNextRun();
                    if (entry.added) this.#sayPlugin(agentId, addedWords(entry.added.name, entry.added.where));
                    else if (entry.projectPlugin && entry.withoutProject !== true) this.#sayPlugin(agentId, startsWithoutWords(entry.projectPlugin));
                    else if (entry.launchAsked === false) this.#sayPlugin(agentId, CHANGE_WAITS);
                    this.#scheduleSetting(agentId);
                } else setTimeout(() => { if (this.#running.get(agentId) === entry && session.running) this.#lookAtPlugins(agentId, entry); }, MODULE_AGAIN_MS).unref?.();
                this.#emit(agentId);
                return;
            }
            entry.lookedAt = Date.now();
            // Claude takes a message in the middle of its turn, as it did before this look.
            this.#releaseWork(entry, true);
            this.#emit(agentId);
        });
    }

    /** The next plugin to come from the account is let in again, and what was left out meanwhile is there at the next start. */
    #syncedAnswered(agentId: AgentId): void {
        this.#syncedAgain.delete(agentId);
        const over = this.#endedOver.get(agentId);
        if (over) this.#endedOver.set(agentId, over.map((one) => ({ ...one, out: false })));
    }

    /** Why a start under "all tools" is not free of questions: in the log, and a file that could not be read in the chat too (Tynn #1541). */
    #saysWhyItAsks(agentId: AgentId, trust: string | null, rules: AdministratorsPolicy | null, ...looks: readonly (PersonsPlugins | ProjectPlugins | PluginSeen | null)[]): void {
        const run = this.#running.get(agentId)?.run, unread = looks.find((look): look is PluginSeen => look !== null && 'kind' in look)?.where ?? null;
        const off = looks.flatMap((look) => (look === null || 'kind' in look ? [] : look.bypass ?? []))[0];
        const why = trust ?? (rules === null ? 'an administrator’s settings were not read' : rules.bypass !== undefined ? `switched off in ${rules.bypass}, or that could not be read`
            : unread !== null ? `could not read ${unread}` : `switched off in ${off ?? 'the settings'}`);
        if (run !== undefined) this.#lifecycle?.asks?.(agentId, run, why);
        if (trust === null && unread !== null) this.#sayPlugin(agentId, fileNotReadWords(unread));
    }

    /** `null`: nothing to say, and the next time is a new one. */
    #sayPlugin(agentId: AgentId, words: string | null): void {
        if (words === null) { this.#pluginSaid.delete(agentId); return; }
        if (this.#pluginSaid.get(agentId) === words) return;
        this.#pluginSaid.set(agentId, words);
        this.#running.get(agentId)?.session.notice(words, { chat: true });
    }

    /**
     * Its running session could not take the new tool setting, and a restart now cuts nothing (as for a move, above); or the
     * driver ended the session over it, so nothing is left to cut. A session that ended for another reason stays ended.
     */
    #awaitsSetting(entry: Running): boolean {
        const { session } = entry, failed = entry.shellLines?.restart ?? (entry.startAgain !== undefined ? { ended: true } : this.#wrongSettings(entry) ? { ended: false } : null);
        if (failed === null) return false;
        if (!session.running) return failed.ended;
        return session.quiet && session.runningCall === null && entry.background.count(entry.rows) === 0;
    }

    #scheduleSetting(agentId: AgentId): void {
        setTimeout(() => { void this.#restartForSetting(agentId).catch(() => { /* what waited stays owed: the chat offers Send all now */ }); }, 0);
    }

    /** Started again on the same conversation, with the tool setting on its launch (Tynn #1192). */
    async #restartForSetting(agentId: AgentId): Promise<void> {
        const entry = this.#running.get(agentId);
        if (!entry || !this.#awaitsSetting(entry) || this.#moving.has(agentId)) return;
        if (this.#shutdownPending) { if (entry.startAgain !== undefined && !entry.session.running) this.#againAfterwards(agentId, entry); return; }
        const record = this.#currentRecord?.(agentId) ?? entry.startRecord ?? null, { cwd, session } = entry;
        if (record === null || cwd === undefined) return;
        const wasEnded = !session.running, again = entry.startAgain;
        // A start that would be held now stops nothing: the next change asks again. One that has ended has nothing to stop and no next change: its start waits by itself (`launchUnblocked`).
        if (!wasEnded && ((entry.account && this.#launchBlocked?.(entry.account) != null) || this.#launchHeld?.(entry.provider) != null)) return;
        this.#moving.add(agentId);
        const cut: ToldThen | undefined = again ? (again.cut ? { text: SYNCED_CUT, by: 'genie', turn: true } : undefined) : wasEnded && entry.midTurn === true ? { text: SETTING_CUT, by: 'genie' } : undefined;
        const between: Between = { entry, cut, taken: false };
        let mine: AgainTry | undefined;
        try {
            session.carryToNextRun();
            this.stop(agentId, { graceful: false, again: true, setting: true });
            mine = this.againTry(agentId);
            this.#betweenStarts.set(agentId, between);
            const verdict = await this.ended(agentId).catch(() => null);
            // The person stopped it meanwhile; or an update began, and it comes back after that, or a restart that came later has it.
            if (between.taken || !mine.wanted()) return;
            // A Stop, and then Start: that its turn was cut is with what waits for it already.
            const tell = between.kept === true ? undefined : cut;
            if (!hasEnded(verdict)) { this.#betweenStarts.delete(agentId); await this.#staysStopped(agentId, NOT_ENDED, NOT_ENDED, tell); return; }
            const says: StartHow['says'] = !wasEnded ? undefined : again === undefined ? { words: SETTING_RESTARTED } : { words: again.without === null ? SYNCED_AGAIN : syncedWithoutWords(again.without), level: 'info' };
            const started = this.start({ ...record, threadId: record.threadId ?? session.cliSessionId ?? null }, cwd, { quiet: true, why: 'settings', ...(says ? { says } : {}) });
            if (!started.ok) {
                const waits = this.#blockedStarts.has(agentId);
                if (!waits) this.#betweenStarts.delete(agentId);
                // Owed from here on: whoever takes its place while this is said finds it.
                else if (tell) between.owed = this.#owe(agentId, tell.text, tell.by, tell.turn);
                await this.#didNotStart(agentId, started.reason, waits ? undefined : tell);
                return;
            }
            // Up, or it waits for an update that came in between and comes back after it (`#againAfterUpdate`).
            this.#betweenStarts.delete(agentId);
            this.#moveStarted.add(agentId);
            if (says && !this.notice(agentId, says.words, { chat: true, ...(says.level ? { level: says.level } : {}) })) await this.tell(agentId, says.words);
            await this.deliverOwed(agentId, tell);
        } finally { if (!between.taken) { this.#moving.delete(agentId); this.#moveStarted.delete(agentId); } mine?.over(); }
    }

    /** When this run's move goes (core/account-move.ts), whether or not it was told that it stays. */
    #moveWhen(entry: Running): MoveWhen {
        const { session } = entry, active = this.#activeAccount?.(entry.provider);
        const idle = !session.inTurn && !session.starting;
        return moveWhen({
            usable: session.running && !session.needsNewDriver,
            approval: session.pendingApproval !== null,
            accountBusy: active != null && (this.#launchBlocked?.(active) != null || this.#launchHeld?.(active.provider) != null),
            limitIdle: session.limitIdle, editing: session.editing, starting: session.starting || entry.sayRunning === true,
            inTurn: session.inTurn, inCall: session.openCalls.length > 0 || session.stopAskedByYou, begun: session.turnBegun,
            // Codex takes no prompt mid-turn (Genie holds it), so nothing of its can still open a turn.
            cooling: entry.provider !== 'codex' && session.cooling,
            failedIdle: idle && session.turnState === 'failed' && entry.heldForMove !== true && entry.background.count(entry.rows) === 0,
            due: entry.moveWait?.due === true, last: entry.moveWait?.last === true,
            quiet: this.#goneBackFor(entry) === null ? undefined : this.#stillDoes(entry) === null,
            idle: this.#idles(entry),
            holds: this.#holds(entry) !== null,
        });
    }

    /** The last figure of each limit window of an account, as its agents' own turns said it (Tynn #1542). */
    readonly #windowsOf = new Map<string, Map<string, LimitWindow>>();

    /** A run's reading: its account may have no room left for the helpers that hold its move. */
    #roomRead(entry: Running, room: Headroom): void {
        const id = this.#readingAccount(entry).accountId, windows = this.#windowsOf.get(id) ?? new Map<string, LimitWindow>();
        for (const w of room.windows) windows.set(w.window, w);
        this.#windowsOf.set(id, windows);
        for (const [agentId, other] of this.#running) if (this.#elsewhere(other) !== null && this.#readingAccount(other).accountId === id) this.#scheduleMove(agentId);
    }

    /**
     * ITS HELPERS AND COMMANDS HOLD THE MOVE (Tynn #1542), or `null`: nothing does, or the account it is on refuses it or is about to. Then it
     * moves at once, and the new run starts them again (core/bring-back.ts).
     */
    #holds(entry: Running): MoveHold | null {
        const to = this.#movesTo(entry);
        if (to === null) { entry.switchSeen = undefined; return null; }
        const now = this.#clock();
        if (entry.switchSeen?.to !== to.id) entry.switchSeen = { to: to.id, at: now };
        // Another agent's one refusal, with no reading of the account, is not this one's (Tynn #556).
        if (entry.session.signedOut || this.#limitOf(this.#runLogin(entry), entry.session.held).state !== 'open') return null;
        if (outOfRoom(this.#windowsOf.get(this.#readingAccount(entry).accountId)?.values() ?? [], now, entry.readings.model)) return null;
        return entry.holding.at(entry.rows, entry.switchSeen.at, now).hold;
    }

    /** Time alone ends a hold: the move is looked at again then. */
    #timeHold(agentId: AgentId, entry: Running): void {
        const now = this.#clock(), at = this.#elsewhere(entry) === null || this.#holds(entry) === null ? null : entry.holding.at(entry.rows, entry.switchSeen!.at, now).next;
        if (at === (entry.holdLook?.at ?? null)) return;
        entry.holdLook?.cancel();
        entry.holdLook = at === null ? undefined : { at, cancel: this.#schedule(at - now, () => { entry.holdLook = undefined; if (this.#running.get(agentId) === entry) { this.#scheduleMove(agentId, true); this.#emit(agentId); } }) };
    }

    /**
     * IT DOES NOTHING, AND NOTHING WAITS FOR IT (Tynn #1480): it may stay on the old account until it has work. A command or a scheduled job of
     * its own in the background does not make it work; a background agent of its own does. What the old account cut is work still to be done:
     * its turn at the limit, or one its sign-out ended. A failed one says so itself (`message`).
     */
    #idles(entry: Running): boolean {
        const { session } = entry;
        if (session.inTurn || session.starting || entry.sayRunning === true || entry.readingCut !== undefined || entry.bring?.holds === true) return false;
        if (session.turnState === 'failed' || session.signedOut || session.limitCutTurn) return false;
        if (entry.heldForMove === true || session.workWaiting || entry.moveAsked === true) return false;
        if (entry.provider !== 'codex' && session.cooling) return false;
        // One of its helpers was ended by the limit: that is work, and it goes on where there is room (Tynn #1542).
        return !entry.background.kinds(entry.rows).includes('subagent') && !entry.background.limited(entry.rows);
    }

    /**
     * THE TIME A MOVE MAY BE WAITED FOR, from the switch on (Tynn #1248). It does not run while the move waits for the person or for
     * the new account's folder: the call an approval was for gets its own time, however long the answer took.
     */
    #timeMove(agentId: AgentId, entry: Running): void {
        const when = this.#moveWhen(entry);
        if (this.#elsewhere(entry) === null || when === 'quiet' || when === 'holds' || when === 'work' || moveAfter(when) !== undefined) {
            clearTimeout(entry.moveWait?.timer);
            delete entry.moveWait;
            return;
        }
        if (entry.moveWait) return;
        const wait: NonNullable<Running['moveWait']> = { due: false, last: false, timer: undefined };
        const after = (ms: number, then: () => void): void => {
            wait.timer = setTimeout(() => { if (this.#running.get(agentId) !== entry || entry.moveWait !== wait) return; then(); this.#scheduleMove(agentId, true); }, ms);
            wait.timer.unref?.();
        };
        entry.moveWait = wait;
        after(MOVE_BOUND_MS, () => { wait.due = true; after(MOVE_EDIT_MS, () => { wait.last = true; }); });
    }

    /**
     * WHAT IS SENT AFTER A SWITCH GOES TO THE ACCOUNT SWITCHED TO (Tynn #1190). The person sees the new account as the active one from
     * the switch on, and the agent moves a moment later. What is sent in between waits in the session, mid-turn too (Tynn #1248: the
     * process it would go to is about to end), and the new run gets it (`deliverOwed`). Only for a move that comes by itself: an agent
     * that waits for an answer or for its own quiet moment, or whose new account's folder is not free, may stay for long, and works on
     * where it is.
     */
    #waitsForMove(agentId: AgentId): boolean {
        const entry = this.#running.get(agentId);
        if (!entry || entry.releasing === true || !entry.session.running || entry.session.needsNewDriver || this.#elsewhere(entry) === null) return false;
        const when = this.#moveWhen(entry);
        if (when === 'answer' || when === 'account' || when === 'quiet' || when === 'holds') return false;
        if (entry.heldForMove !== true) { entry.heldForMove = true; this.#scheduleMove(agentId); }
        return true;
    }

    /** The move is not going now after all: what waited for it goes to the run that is here. */
    #releaseFromMove(agentId: AgentId, entry: Running): void {
        if (entry.heldForMove !== true || this.#running.get(agentId) !== entry) return;
        entry.heldForMove = false;
        entry.releasing = true;
        try { this.#releaseWork(entry); this.#runAfterMove(agentId); } finally { entry.releasing = false; }
        this.#emit(agentId);
    }

    /**
     * See whether the agent moves: after the turn's own end handling (what was queued is handed over first), and mid-turn a moment
     * after the last call ended (`MOVE_SETTLE_MS`; `again`: the wait starts anew). One look at a time per agent.
     */
    #scheduleMove(agentId: AgentId, again = false): void {
        const entry = this.#running.get(agentId);
        if (!entry) return;
        this.#timeHold(agentId, entry);
        this.#timeMove(agentId, entry);
        if (entry.moveLook) {
            if (!again) return;
            clearTimeout(entry.moveLook.timer);
            entry.moveLook.dropped();
        }
        this.#trackMove(new Promise<void>((resolve, reject) => {
            const look: NonNullable<Running['moveLook']> = {
                timer: setTimeout(() => {
                    if (entry.moveLook === look) delete entry.moveLook;
                    this.#considerMove(agentId, false, false, entry).then(resolve, reject);
                }, entry.session.inTurn ? MOVE_SETTLE_MS : 0),
                dropped: resolve,
            };
            entry.moveLook = look;
        }));
    }

    /** A move is in `#moves` until it is over; its failure stays its own (unhandled, as it was before it was tracked). */
    #trackMove(move: Promise<void>): void {
        this.#moves.add(move);
        void move.finally(() => { this.#moves.delete(move); });
    }

    /**
     * Resolves once every account move scheduled so far is over — the old run stopped, the new one started on the active
     * account, and what the agent owed handed to it (`deliverOwed`) — and any move one of them scheduled in turn (Tynn #794).
     * A move that stays, waits or fails is over too. What the move ends with is the caller's to read.
     */
    async moved(): Promise<void> {
        while (this.#moves.size > 0) await Promise.allSettled([...this.#moves]);
    }

    /**
     * Moves the agent if this is the moment, in its turn: `force`, the person's own Restart, does not wait for the moment. `asked`: the run
     * this look was asked for. That run may be over by now, its move tried and gone back; the run that came back was told that it stays, and
     * is not moved for the earlier one's sake (Tynn #1248: it was, a second time, before it had been told to carry on).
     */
    async #considerMove(agentId: AgentId, force = false, fresh = false, asked = this.#running.get(agentId)): Promise<void> {
        for (;;) {
            const entry = this.#running.get(agentId);
            // Genie is ending: nothing moves any more, and what waits is kept for the next start.
            if (!entry || this.#moving.has(agentId) || this.#shutdownPending) return;
            if (!force && entry !== asked && this.#elsewhere(entry) === null) return;
            if (!force && this.#movesTo(entry) !== null) {
                const when = this.#moveWhen(entry);
                this.#sayFollows(entry);
                if (when !== 'now') {
                    // Nothing waits here for a move that may be long in coming: what was held goes on in this run.
                    if (when === 'answer' || when === 'account' || when === 'quiet' || when === 'holds') this.#releaseFromMove(agentId, entry);
                    return;
                }
            }
            const gap = this.#movesTo(entry) === null || this.#lastMoved === agentId ? null : this.#moveGap;
            if (gap === null) {
                let soon = false;
                try { soon = await this.#moveIfItCan(agentId, entry, fresh) === 'soon'; }
                // Still here: nothing waits for a move that does not come.
                finally { if (!soon) this.#releaseFromMove(agentId, entry); }
                return;
            }
            // Another agent has just started moving: this one goes on working, and is looked at again when it is its turn.
            if (this.#inLine.has(agentId) && !force) return;
            this.#inLine.add(agentId);
            try { await gap; } finally { this.#inLine.delete(agentId); }
        }
    }

    /** The Accounts chip names what each agent still does before it follows: it is told when that changed (Tynn #1428). */
    #sayFollows(entry: Running): void {
        const hold = this.#goneBackFor(entry) === null && this.#moveWhen(entry) === 'holds' ? this.#holds(entry) : null;
        const does = hold !== null ? `${hold.helpers}|${hold.commands}|${hold.until}` : this.#goneBackFor(entry) === null ? undefined : this.#stillDoes(entry) ?? undefined;
        if (entry.saidDoes === does) return;
        entry.saidDoes = does;
        this.#movesChanged();
    }

    /** This agent starts moving now: the next one MOVE_GAP_MS later. */
    #takeMoveGap(agentId: AgentId): void {
        this.#lastMoved = agentId;
        const gap: Promise<void> = new Promise<void>((resolve) => {
            setTimeout(() => { if (this.#moveGap === gap) this.#moveGap = null; resolve(); }, MOVE_GAP_MS).unref?.();
        });
        this.#moveGap = gap;
    }

    /**
     * WHETHER THE PROVIDER CAME UP. Claude's driver is ready as soon as its process is made; that Claude itself runs is known when it has
     * answered `initialize`, which is when its models are known (no turn runs for it). An account it may not use ends it before that.
     * A chat it does not have is not the account's doing: that one keeps its own card.
     */
    async #answers(session: AgentSession): Promise<boolean> {
        const models = session.modelState();
        if (models !== null) {
            // Not every provider's answer has an end of its own, and nothing the agent is owed may wait for ever.
            let timer: ReturnType<typeof setTimeout> | undefined;
            const late = new Promise<void>((resolve) => { timer = setTimeout(resolve, MOVE_ANSWER_MS); timer.unref?.(); });
            await Promise.race([models.then(() => undefined, () => undefined), late]);
            clearTimeout(timer);
        }
        if (session.turnState !== 'failed') return true;
        // Its last lines, which say why, are read a moment after it has quit.
        await session.exitedWithin(START_EXIT_MS);
        return session.startFailure?.cause === 'no-conversation';
    }

    /** The new run is up: its chat says so, and it is told what the move ended, so that it carries on by itself. */
    async #moveIsUp(agentId: AgentId, entry: Running): Promise<void> {
        const { session, startRecord, cwd, movedFrom } = entry;
        const up = await this.#answers(session);
        if (this.#running.get(agentId) !== entry) return;
        entry.sayRunning = false;
        if (!up && startRecord && cwd !== undefined && movedFrom) {
            const failed = session.startFailure;
            this.#moveBack(startRecord, cwd, movedFrom, entry.account, failed === null ? session.failure : failed.words === QUIT_AT_START && failed.said.length > 0 ? failed.said.join(' ') : failed.words);
            return;
        }
        const cut = this.#cutByMove.get(agentId);
        if (entry.account && session.running) entry.session.notice(runningWords(entry.account.label), { level: 'info', chat: true });
        this.#emit(agentId);
        this.#cutByMove.delete(agentId);
        await this.#carryOn(agentId, entry, cut ? cutWorkWords(cut.cut, cut.of) : null, cut, cut !== undefined && onlyTheTurn(cut.cut, cut.of));
        // Switched again while it came up: it is looked at now.
        if (this.#running.get(agentId) === entry && this.#elsewhere(entry) !== null) this.#scheduleMove(agentId);
    }

    /** What the agent is owed goes to this run, and then what its move ended: with its next message when it did nothing, or the person had stopped it. */
    async #carryOn(agentId: AgentId, entry: Running, words: string | null, cut: (CutBefore & { readonly of: MoveCut }) | undefined, turn = false): Promise<void> {
        const paused = cut?.paused === true;
        if ((paused || cut?.withNext === true) && words !== null) this.#holdForNext(entry, words, 'Genie told it what the move ended.');
        // Owed before anything here can fail.
        else if (words !== null) this.#owe(agentId, words, 'genie', turn, cut?.of.turnCut === true);
        // What was sent while it came up waits in this run already.
        this.#releaseWork(entry);
        await this.deliverOwed(agentId, undefined, paused ? (by) => by === 'you' : undefined);
        this.#runAfterMove(agentId);
    }

    /** The command typed while it still had to move (`/compact`): run once, by the run that is up. */
    #runAfterMove(agentId: AgentId): void {
        const command = this.#commandAfterMove.get(agentId), entry = this.#running.get(agentId);
        if (!command || !entry || entry.sayRunning === true || entry.session.starting || (this.#moving.has(agentId) && !this.#moveStarted.has(agentId))) return;
        this.#commandAfterMove.delete(agentId);
        const refused = entry.session.runCommand(command.name, command.text, command.by, command.sendId);
        if (refused !== null) entry.session.notice(refused, { level: 'warning', chat: true });
        this.#emit(agentId);
    }

    /** `soon`: a reading of Genie's is in the new account's folder and leaves now, in 15 seconds at the most. The move comes then (`launchUnblocked`), and what waits for it waits on. */
    async #moveIfItCan(agentId: AgentId, entry: Running, fresh: boolean): Promise<void | 'soon'> {
        if (entry.account === undefined) return;
        const active = this.#activeAccount?.(entry.provider);
        if (!active || active.provider !== entry.provider) return;
        const activeConfigDir = accountLaunchDir(active);
        const record = this.#currentRecord?.(agentId) ?? entry.startRecord ?? null;
        const threadId = record?.threadId ?? entry.session.cliSessionId ?? null;
        const session = entry.session;
        const base = {
            launchedConfigDir: entry.launchedConfigDir ?? null, activeConfigDir,
            // WHEN is decided before this (`#considerMove`, Tynn #1248): nothing here is waited for any more.
            inTurn: false, pendingApproval: false, pendingQuestion: false, backgroundRunning: false, queued: 0, threadId,
        };
        const first = respawnDecision({ ...base, store: 'absent' });
        if (first.kind === 'stay' || first.kind === 'wait') return;
        // The new account's folder is signing in: the move waits for its end (the next change asks again).
        if (this.#launchBlocked?.(active) != null || this.#launchHeld?.(active.provider) != null) return;
        if (this.#launchWaits?.(active) != null) return 'soon';
        // Its folder leads to the machine's chats, this agent's among them, before anything is asked of it (Tynn #1244).
        if (record !== null) this.#chatReady?.({ ...record, threadId }, active, this.#nothingIn(active));
        // Its folder is made ready before the store is asked through it (Tynn #1190: Codex's conversations are behind its links). One
        // that cannot be ready starts nothing, so nothing is stopped for it, whoever asked.
        if ((this.#accountReady?.(active) ?? null) !== null) {
            const why = staysWhy('folder', active.label);
            this.#stayedWhy.set(agentId, { to: active.id, why });
            this.#tellStayed(agentId, entry.account, active, why);
            this.#emit(agentId);
            this.#movesChanged();
            return;
        }
        // Only now is the store asked: it is the one look before anything is stopped.
        // FRESH (Tynn #1084): the person chose a new conversation on the active account; its thread is not asked for.
        const store = threadId === null || fresh ? null : this.#threadInAccount(threadId, activeConfigDir, active.provider);
        // A provider names a chat as it starts but keeps it from the first message on: an agent nobody has spoken to has none to
        // lose, and starts there with a new one.
        const unspoken = store === 'absent' && !entry.resumed && !session.inTurn && session.turns === 0;
        const decision = store === null || unspoken ? (fresh || unspoken ? { kind: 'respawn' as const, threadId: null } : first) : respawnDecision({ ...base, store });
        if (decision.kind === 'note') {
            const why = staysWhy(decision.why, active.label);
            this.#stayedWhy.set(agentId, { to: active.id, why });
            this.#tellStayed(agentId, entry.account, active, why, false, true);
            this.#emit(agentId);
            this.#movesChanged();
            return;
        }
        if (decision.kind !== 'respawn') return;
        const from = entry.account;
        const cwd = entry.cwd;
        if (record === null || cwd === undefined) return;
        // The SAME thread, always: the one the provider reported, if the record has not caught up with it yet. FRESH: none.
        // GONE from the machine (Tynn #1244): none either, and the new chat opens with what Genie recorded.
        const gone = store === 'absent' && !unspoken;
        // Either way the agent and the person are told that it is a new chat.
        const newChat = fresh || gone;
        const runRecord: AgentRecord = { ...record, threadId: fresh ? null : decision.threadId };
        // WHAT THIS MOVE ENDS (Tynn #1119), read before the old process is stopped: its background agents and shells, its
        // session-only scheduled jobs, and the turn a forced move cuts. The new run is told, as its first word from Genie.
        const cut = this.#cutOf(entry);
        const limited = session.limitIdle;
        const of: MoveCut = { from: from.label, to: active.label, provider: entry.provider, fresh: newChat, turnCut: (session.inTurn && !limited) || (session.limitCutTurn && !session.workWaiting) || (session.signedOut && session.lastTurnEnd === 'signed-out' && !session.workWaiting), calls: limited ? [] : session.openCalls };
        // It did nothing: no turn is opened to tell it what the move ended (Tynn #1480).
        const withNext = !of.turnCut && !session.inTurn && !entry.background.kinds(entry.rows).includes('subagent') && !entry.background.limited(entry.rows);
        this.#takeMoveGap(agentId);
        clearTimeout(entry.moveWait?.timer);
        this.#moving.add(agentId);
        // `paused`: stopped by the person and not asked to go on since. It moves, and is not set to work.
        this.#cutByMove.set(agentId, { cut, of, paused: session.stoppedByYou || session.stopAskedByYou, withNext });
        const before = this.probe(agentId);
        if (before) this.#betweenRuns.set(agentId, { ...before, ...BETWEEN_RUNS, account: { id: active.id, label: active.label, restarting: true } });
        let again: AgainTry | undefined;
        try {
            session.notice(restartingWords(active.label, newChat), { level: 'info', chat: true });
            // What waits goes to the new run (`deliverOwed` below): carried, never "undelivered" meanwhile (Tynn #1089).
            session.carryToNextRun();
            this.stop(agentId, { graceful: false, again: true });
            again = this.againTry(agentId);
            const verdict = await this.ended(agentId);
            if (this.#folderFree) await this.#folderFree(active);
            // It starts on neither account; its next run is told what the move ended. Not waited for: a Start pressed meanwhile would be
            // taken for this move's, which starts nothing any more.
            if (!again.wanted()) { void this.#keepCut(agentId).catch(() => undefined); return; }
            const started = this.start(runRecord, cwd, { account: active, quiet: true, movedFrom: from, why: 'account-move', ...(gone ? { fromRecord: 'gone' as const } : fresh ? { fromRecord: 'asked' as const } : {}) });
            // Its old process could not be ended: the start refuses to put a second one beside it, and says so on the agent.
            if (verdict && !verdict.verified && verdict.survivors.length > 0 && !started.ok) { await this.#keepCut(agentId); return; }
            if (!started.ok) { this.refusals.delete(agentId); this.#moveBack(runRecord, cwd, from, active, started.reason); return; }
            this.#moveStarted.add(agentId);
            this.#toldStayed.delete(agentId);
            if (this.#stayedWhy.delete(agentId)) this.#movesChanged();
            // Its background work is started again first, and what came of it is said (`#bringBack`).
            const moved = this.#running.get(agentId);
            if (moved) {
                moved.sayRunning = true;
                this.#emit(agentId);
                // Still coming up: what waited is with it already, and the rest follows when it is up (`onStartSettled`).
                if (moved.session.starting) await this.#carryOn(agentId, moved, null, this.#cutByMove.get(agentId));
                else await this.#moveIsUp(agentId, moved);
            }
        } finally {
            this.#betweenRuns.delete(agentId);
            again?.over();
            this.#moving.delete(agentId);
            this.#moveStarted.delete(agentId);
            // Restarted meanwhile, and the account switched after that: nothing looked at it while this went on.
            const now = this.#running.get(agentId);
            if (now && this.#elsewhere(now) !== null) this.#scheduleMove(agentId);
            this.#emit(agentId);
        }
    }

    /** What this run would lose if it ended now: what runs, and what it was still to start again. */
    #cutOf(entry: Running): CutWork {
        const now = cutWork(entry.rows, this.#clock());
        return [entry.readingCut?.known?.cut, entry.heldCut, entry.bring?.stillOpen()].reduce<CutWork>((all, open) => (open === undefined ? all : mergeCut(open, all)), now);
    }

    /** The run is ending: what it has in the background is kept for the next one, here and with its chat (Tynn #1119). */
    #keepCutWork(agentId: AgentId, entry: Running): void {
        const { session, readingCut } = entry;
        // It ended before the saved chat was read: the next run reads it, past this one.
        const unread = readingCut !== undefined && readingCut.known === undefined;
        if (unread) this.#cutUnread.set(agentId, [...this.#cutUnread.get(agentId) ?? [], entry.runId]);
        else {
            const cut = this.#cutOf(entry);
            const paused = session.stoppedByYou || session.stopAskedByYou || entry.heldCut !== undefined || readingCut?.known?.paused === true;
            const withNext = (this.#moving.has(agentId) && this.#cutByMove.get(agentId)?.withNext === true) || readingCut?.known?.withNext === true;
            this.#cutAtStop.set(agentId, { cut, paused, withNext });
            // Before the stop: Claude Code reports all of it as stopped on its way out, which is not what became of it.
            if (!nothingToAsk(cut)) session.noteCut(cut, paused || withNext);
        }
        entry.bring?.end();
    }

    /** What the saved chat says the run before had in the background: Genie was started again, or ended without a word. */
    async #savedCut(agentId: AgentId, runId: string): Promise<CutBefore | null> {
        const saved = await readCutRows(this.#store(), agentId, [runId, ...this.#cutUnread.get(agentId) ?? []]);
        if (saved === null) return null;
        const rows: TimedEvent[] = saved.rows.map((r) => ({ id: `saved:${r.position}`, event: r.event, at: r.at }));
        const now = cutWork(rows, this.#clock());
        if (saved.open === null) return { cut: now, paused: false };
        return { cut: mergeCut(leftOpen(saved.open, rows), now), paused: saved.paused };
    }

    /**
     * A NEW PROCESS STARTS ITS BACKGROUND WORK AGAIN FIRST (Tynn #1119, core/bring-back.ts), whatever started it: a move, a Restart, a CLI
     * update, Genie's own start. Everything sent meanwhile waits, a minute at most. Not at a plain start, which is mostly the person's
     * message, maybe days later, nor for an agent they had stopped: those are told with that message, and it does not wait.
     */
    async #bringBack(record: AgentRecord, entry: Running, how: StartHow, takesWork: () => boolean): Promise<void> {
        const { session } = entry;
        let found: CutBefore | null = entry.readingCut?.known ?? null;
        let unread: unknown = null;
        // Never in the start itself: who started it (a move) has still to say what else this run waits for.
        if (found !== null) await Promise.resolve();
        else try { found = await this.#inTime(() => againWhenHeld(() => this.#savedCut(record.id, entry.runId))); } catch (error) { unread = error; }
        if (this.#running.get(record.id) !== entry) return;
        if (unread === null) this.#cutUnread.delete(record.id);
        else session.notice(`Genie could not read this chat (${unread instanceof Error ? unread.message : String(unread)}), so it does not know whether something ran in the background before. Ask the agent.`, { chat: true });
        if (found !== null && !nothingToAsk(found.cut)) {
            const why = endedWords(how);
            // Whichever way it is told, the process first says for itself what it lost.
            let reported = false;
            entry.readingCut = { known: found };
            const plain = found.paused || found.withNext === true || (how.why ?? 'start') === 'start';
            // Asked for only with the person's next message, a failure is told meanwhile.
            entry.helpers.hold(waitedFor(found.cut), new Set(plain ? [] : found.cut.subagents.flatMap((s) => (s.limited === true ? [s.id] : []))));
            if (!plain) {
                entry.readingCut = undefined;
                entry.bring = new BringBack(found.cut, why, {
                    ready: () => reported && session.promptable && !session.held && takesWork(),
                    ask: (words, again) => { const queued = session.prompt(words, 'genie', null, { foldedAs: askedLine(record.name, again) }); if (queued !== null) { session.discardPrompt(queued); throw new Error('it was not taken'); } },
                    release: (failed) => { session.releaseWork(); if (failed) void this.deliverOwed(record.id).catch(() => undefined); },
                    releaseIntoTurn: () => { entry.intoTurn = true; this.#releaseWork(entry); },
                    say: (words) => { session.notice(words, { level: 'info', chat: true }); },
                    goesOn: () => (session.stoppedByYou || session.stopAskedByYou || session.pendingApproval !== null ? 'no' : session.toldByGenie || [...this.#owedWords.get(record.id) ?? []].some((w) => w.keep !== true) ? 'told' : 'untold'),
                    goOn: () => this.#tellToGoOn(record.id, entry, record.name),
                    letGo: () => { entry.helpers.release(this.#clock()); this.#helpersMoved(record.id, entry); },
                    keep: (open) => { session.noteCut(open); },
                    rows: () => entry.rows,
                    turnsEnded: () => session.turnsEndedThisRun,
                    lastEnd: () => session.lastTurnEnd,
                    lastBegun: () => session.lastTurnBegun,
                    inTurn: () => session.inTurn,
                    later: this.#readLater,
                });
                // What waits says so from now on.
                this.#emit(record.id);
            }
            await session.startReported(this.#readLater);
            if (this.#running.get(record.id) !== entry) return;
            reported = true;
            if (plain) {
                entry.heldCut = found.cut;
                session.noteCut(found.cut, true);
                this.#holdForNext(entry, askWords(found.cut, { why, withNext: true }), 'Genie told it what had stopped in the background.');
            }
        }
        entry.readingCut = undefined;
        this.#helpersMoved(record.id, entry);
        this.#releaseWork(entry);
        this.#emit(record.id);
    }

    /** The rest of its work, after its background work (Tynn #1537). Above what waits, or by itself. `false`: it did not take it, which is said. */
    #tellToGoOn(agentId: AgentId, entry: Running, name: string): boolean {
        const { session } = entry;
        // A provider's command goes alone, so nothing can go above it.
        if (session.queuedPromptIds.length > session.waitingCommandIds.length) { this.#holdForNext(entry, GO_ON, 'Genie told it to go on with its work.'); return true; }
        try { session.deliver(GO_ON, 'genie', null, { behind: toldLine(name) }); return true; }
        catch (error) { this.#sayNotTold(agentId, error instanceof Error ? error.message : String(error)); return false; }
    }

    /** Something this run's work waited for is over: its background work goes first, then the rest. */
    #releaseWork(entry: Running, midTurn = false): void {
        entry.bring?.step();
        // Its minute is over (Tynn #1535): also what waited for a new read of the trust then does not wait for the turn's end.
        if (entry.intoTurn === true && !midTurn) entry.session.releaseIntoTurn();
        else entry.session.releaseWork(midTurn);
        if (!entry.session.workWaiting) entry.intoTurn = undefined;
    }

    /** Words that go ahead of the next message, after any held for it already. */
    #holdForNext(entry: Running, words: string, shownAs: string): void {
        entry.heldWords = [...entry.heldWords ?? [], words];
        entry.heldShownAs = shownAs;
        this.#holdAll(entry);
    }

    /** All that goes ahead of the next message, as one text: Genie's own word first. */
    #holdAll(entry: Running): void {
        const own = entry.heldGenie, all = [...(own ? [own.text] : []), ...entry.heldWords ?? []];
        if (all.length === 0) { entry.session.withdrawHeld(); return; }
        entry.session.holdForNextWork(all.join('\n\n'), () => {
            entry.heldGenie = undefined;
            entry.heldWords = undefined;
            own?.sent?.();
            if (entry.heldCut !== undefined) { entry.heldCut = undefined; entry.helpers.release(this.#clock()); entry.session.noteCut(null); }
        }, (entry.heldWords === undefined ? undefined : entry.heldShownAs) ?? own?.shownAs ?? null);
    }

    /** A move that did not come up: the agent runs again on the account it came from, on its thread, and is told. */
    #moveBack(record: AgentRecord, cwd: string, from: AccountRecord, to: AccountRecord | undefined, reason: string | null = null): void {
        const id = record.id;
        const cut = this.#cutByMove.get(id);
        // Why, in the provider's own words, on one line (Tynn #1248).
        const said = (reason ?? '').replace(/\s+/g, ' ').trim().replace(/[.]+$/, '').slice(0, 300);
        const why = `it could not start on ${to?.label ?? 'the new account'}${reason === null ? '' : `: ${said}`}`;
        const was = this.probe(id);
        if (was) this.#wayBack.set(id, { ...was, ...BETWEEN_RUNS, account: { id: from.id, label: from.label, restarting: true } });
        let back!: () => void;
        this.#trackMove(new Promise<void>((resolve) => { back = resolve; }));
        // The way back is a try of its own, after the one that failed.
        let again = this.againTry(id);
        setTimeout(() => {
            void (async () => {
                if (this.#running.get(id)) { this.stop(id, { graceful: false, again: true }); again.over(); again = this.againTry(id); await this.ended(id); }
                // Before it is handed what waits: that must not wait for the same move again.
                if (to) this.#toldStayed.set(id, to.id);
                if (this.#folderFree) await this.#folderFree(from);
                if (!again.wanted()) { await this.#keepCut(id); return; }
                const now = this.#currentRecord?.(id) ?? record;
                const gone = this.#chatGone(now, from) || (now.threadId === null && (now.lastTurn ?? 0) > 0);
                const started = this.start(gone ? { ...now, threadId: null } : now, cwd, { account: from, quiet: true, why: 'account-move-back', ...(gone ? { fromRecord: 'gone' as const } : {}) });
                // It cannot run where it came from either: that one IS broken, and says why.
                const last = this.#wayBack.get(id) ?? was;
                if (!started.ok && last) {
                    this.#wayBack.set(id, { ...last, ...BETWEEN_RUNS, starting: false, turnState: 'failed', account: { id: from.id, label: from.label }, failure: { reason: started.reason, fixes: ['Restart'], exit: null, at: this.#clock() } });
                    this.#emit(id);
                }
                // An update came in between: it starts after that, and is told then what the move cut.
                if (started.ok && this.endedForShutdown(id)) return;
                // What the move carried goes to this run instead (Tynn #1089): carried is never left waiting for nobody.
                if (started.ok && to) {
                    this.#stayedWhy.set(id, { to: to.id, why, said });
                    if (this.#failedMove.get(from.provider)?.to.id !== to.id) this.#failedMove.set(from.provider, { to: { id: to.id, label: to.label }, at: this.#clock() });
                    this.#tellStayed(id, from, to, why, true);
                    this.#emit(id);
                    this.#movesChanged();
                }
                // And what the move cut: it carries on here, with no message from the person (Tynn #1248).
                const running = this.#running.get(id);
                if (!started.ok || !running) { await this.#keepCut(id, gone); return; }
                this.#cutByMove.delete(id);
                await this.#carryOn(id, running, cut ? cutWorkWords(cut.cut, { ...cut.of, back: true, fresh: gone }) : null, cut, cut !== undefined && onlyTheTurn(cut.cut, { ...cut.of, fresh: gone }));
            })().catch(async (error: unknown) => {
                const untold = this.#cutByMove.has(id);
                await this.#keepCut(id);
                if (untold || !this.#running.has(id)) this.#sayNotTold(id, error instanceof Error ? error.message : String(error));
            }).finally(() => {
                // Nothing brought it back and nothing said why: it is shown as what it is, not as restarting for ever.
                if (this.#wayBack.get(id)?.starting === true) { this.#wayBack.delete(id); this.#emit(id); }
                again.over();
                back();
            });
        }, 0);
    }

    /** A move left no run to tell: what it cut is owed, in the agent's chat, to its next Restart. Not to one the person had stopped. */
    async #keepCut(agentId: AgentId, fresh?: boolean): Promise<void> {
        const owed = this.#oweCut(agentId, fresh);
        if (owed === null) return;
        if (!this.#blockedStarts.has(agentId)) { await this.#inOrder(agentId, () => this.#keepWords(agentId, owed)); return; }
        // Its start only waits for something short: carried to that run, here or in the next Genie, which so need not say it again (Tynn #1745).
        owed.keep = true;
        const again = this.#startsAgain.get(agentId);
        if (again) again.cut = false;
        await this.#writeKept(agentId, owed.id, owed.text, owed.by, null, owed).catch(() => { /* still owed: that start is handed it, or it is written before Genie ends */ });
        this.#emit(agentId);
    }

    #oweCut(agentId: AgentId, fresh?: boolean): OwedWords | null {
        const cut = this.#cutByMove.get(agentId);
        this.#cutByMove.delete(agentId);
        if (!cut || cut.paused) return null;
        const of = { ...cut.of, ...(fresh === undefined ? {} : { fresh }) }, words = cutWorkWords(cut.cut, of);
        return words === null ? null : this.#owe(agentId, words, 'genie', onlyTheTurn(cut.cut, of), of.turnCut);
    }

    #owe(agentId: AgentId, text: string, by: string | null, turn = false, cut = turn): OwedWords {
        const words: OwedWords = { id: randomUUID(), text, by, ...(turn ? { turn: true as const } : {}), ...(cut ? { cut: true as const } : {}) };
        const owed = this.#owedWords.get(agentId);
        if (owed) owed.add(words); else this.#owedWords.set(agentId, new Set([words]));
        return words;
    }

    #owedNoMore(agentId: AgentId, words: OwedWords): void {
        const owed = this.#owedWords.get(agentId);
        if (owed?.delete(words) && owed.size === 0) this.#owedWords.delete(agentId);
    }

    /** In the agent's chat as a message not delivered, which a Restart sends. While that cannot be written, they stay owed here. */
    async #keepWords(agentId: AgentId, words: OwedWords): Promise<void> {
        // Deleted meanwhile: nobody is owed anything, and its chat is not made again.
        if (this.#currentRecord && this.#currentRecord(agentId) === null) { this.#owedNoMore(agentId, words); return; }
        try { await this.#writeOwed(agentId, words.text, words.by, words.id); this.#owedNoMore(agentId, words); }
        catch { /* still in `#owedWords`: the next hand-over has them */ }
    }

    /**
     * Hands over the words owed, each one once: it is owed no more the moment the provider took it, whatever fails after that. To the run
     * that is there NOW: switched again while the record was read, the new one gets them.
     */
    async #handWords(agentId: AgentId, only?: (by: string | null) => boolean): Promise<void> {
        for (const words of [...this.#owedWords.get(agentId) ?? []]) {
            if (only && !only(words.by)) continue;
            if (words.turn && this.#neverBegan.has(agentId)) { this.#owedNoMore(agentId, words); continue; }
            const entry = this.#running.get(agentId);
            // Between two runs of a move, or stopped for an update: the next one's hand-over has them.
            if (!entry && (this.#moving.has(agentId) || this.#endedReady.has(agentId))) return;
            let refused = 'it is not running';
            if (entry?.session.running) {
                try {
                    entry.session.deliver(words.text, words.by);
                    this.#owedNoMore(agentId, words);
                } catch (error) { refused = error instanceof Error ? error.message : String(error); }
                if (!this.#owedWords.get(agentId)?.has(words)) {
                    try { this.#emit(agentId); } catch { /* a listener's failure is its own: the agent has them */ }
                    continue;
                }
            }
            await this.#keepWords(agentId, words);
            if (entry) this.#sayNotTold(agentId, refused);
        }
    }

    /** On the agent's page and in its chat. Its next start or turn takes it off the page. */
    #sayNotTold(agentId: AgentId, why: string): void {
        const words = `${NOT_TOLD}${why.replace(/[.\s]+$/, '')}. Press Restart, and it carries on.`;
        this.refusals.set(agentId, words);
        this.#running.get(agentId)?.session.notice(words, { chat: true });
        this.#emit(agentId);
    }

    /**
     * WHAT A RUN WAS GIVEN AND MAY NOT HAVE READ, DECIDED (Tynn #1214) by the provider's own file of the conversation, once that run has
     * ended: in it, it was read and is never sent again; not in it, the next run is owed it, as it was sent; and when that cannot be told
     * (no such file, or it does not answer) it stays in the chat for the person (`unconfirmed`). Only from inside `#inOrder`. `true`: there was something.
     * One that is sent again because no tool ran for it (Tynn #1541) is looked up too: a provider that had written it in the conversation as it was
     * ended has it, so it is told to answer it, and is not given it twice.
     */
    async #settleUnread(agentId: AgentId, rows: readonly HistoryRow[]): Promise<boolean> {
        const states = promptDeliveries(rows), held = new Map(heldPrompts(rows).map((p) => [p.id, p]));
        const left = new Map<string, { given: GivenTo; until: number; again: boolean }>();
        for (const { event: e, at } of rows) {
            // Read until the next run began, which is given messages of its own.
            if (e.kind === 'run') { for (const l of left.values()) if (l.until === Infinity) l.until = at ?? Infinity; }
            else if (e.kind === 'prompt_delivery' && e.given && states.get(e.id) === e.status) left.set(e.id, { given: e.given, until: Infinity, again: e.status !== 'unsettled' });
        }
        if (left.size === 0) return false;
        const files = new Map<string, Promise<string | null>>();
        const inFile = async ({ provider, chat, since }: GivenTo, until: number): Promise<ReadPrompt[] | null> => {
            if (chat === null || !hasChatFile(provider)) return null;
            const key = `${provider} ${chat}`;
            if (!files.has(key)) files.set(key, providerChatFile(provider, chat, this.#chatHomes(provider)));
            const file = await files.get(key)!;
            return file === null ? null : againWhenHeld(() => readPrompts(provider, file, since, until));
        };
        let answer = false;
        for (const [id, { given, until, again }] of left) {
            const p = held.get(id);
            let read: ReadPrompt[] | null = null;
            try { read = await this.#inTime(() => inFile(given, until)); } catch { /* it cannot be told: kept for the person */ }
            const fate = read === null || p === undefined ? 'unknown' : fateOf(givenWords(p.text, p.content), given.nth, read);
            if (again) { if (fate !== 'read') continue; answer = true; }
            if (fate === 'unread' && given.opening) this.#neverBegan.add(agentId);
            const status = fate === 'read' ? 'sent' : fate === 'unknown' ? 'unconfirmed' : given.carry ? 'carried' : 'undelivered';
            const session = this.#running.get(agentId)?.session;
            if (session?.running) session.settlePrompt(id, status);
            // Deleted meanwhile: its chat is not made again.
            else if (this.#currentRecord?.(agentId) !== null) {
                await openAgentThread(this.#store(), agentId).record([{ kind: 'prompt_delivery', id, status, [RUN_FIELD]: randomUUID() }]);
                this.#histories.delete(agentId);
            }
        }
        if (answer) this.#owe(agentId, ANSWER_NOW, 'genie');
        this.#emit(agentId);
        return true;
    }

    /** A read of an agent's chat for `#inOrder`, never longer than `OWED_READ_MS`: what stands behind it in that line must get its turn. */
    async #inTime<T>(read: () => Promise<T>): Promise<T> {
        let cancel = (): void => undefined;
        const tooLate = new Promise<never>((_, reject) => { cancel = this.#readLater(OWED_READ_MS, () => { reject(new Error('This chat did not answer')); }); });
        try { return await Promise.race([read(), tooLate]); } finally { cancel(); }
    }

    /** One thing at a time with what an agent is owed, in the order asked. */
    #inOrder<T>(agentId: AgentId, work: () => Promise<T>): Promise<T> {
        const result = (this.#promptActions.get(agentId) ?? Promise.resolve()).then(work);
        const tail = result.then(() => undefined, () => undefined);
        this.#promptActions.set(agentId, tail);
        void tail.then(() => { if (this.#promptActions.get(agentId) === tail) this.#promptActions.delete(agentId); });
        return result;
    }

    /** Resolves when nothing is left in any agent's line (`#inOrder`), or after `ms`, whichever is first. */
    async #decidedWithin(ms: number): Promise<void> {
        let late = false, timer: ReturnType<typeof setTimeout> | undefined;
        const over = new Promise<void>((resolve) => { timer = setTimeout(() => { late = true; resolve(); }, ms); });
        while (this.#promptActions.size > 0 && !late) await Promise.race([Promise.all(this.#promptActions.values()), over]);
        clearTimeout(timer);
    }

    /** The panel's "still on / stays on" count changed: its windows read the accounts again. A listener's failure is its own. */
    #movesChanged(): void {
        try { this.#onMovesChanged?.(); } catch { /* not the move's */ }
    }

    #tellStayed(agentId: AgentId, from: AccountRecord, to: AccountRecord, why: string, always = false, restart = false): void {
        const entry = this.#running.get(agentId);
        entry?.session.accountStays(staysNoteFor({ to: to.label, from: from.label, why }));
        delete entry?.moveAsked;
        if (!always && this.#toldStayed.get(agentId) === to.id) return;
        this.#toldStayed.set(agentId, to.id);
        this.#running.get(agentId)?.session.notice(stayedWords({ from: from.label, to: to.label, why, provider: to.provider, restart }), { chat: true });
    }

    /**
     * Answer a parked approval, with the provider's own option id.
     *
     * Refuses, WITH THE REASON, when the agent is not running, nothing is parked, or the id was not offered — the
     * session checks the id, because the renderer is not trusted to send back a valid one. The reason is for the card:
     * a bare `false` reached the console only, and a refused press looked like a dead button (the owner, 2026-10-22).
     *
     * `request`: the one the answer was shown for (Tynn #1332). It answers that one only. A client from before it names none,
     * and is answered as it always was.
     */
    answerApproval(agentId: AgentId, optionId: string, note = '', request?: string | null): ApprovalAnswered {
        const entry = this.#running.get(agentId);
        if (!entry) return { ok: false, reason: 'this agent is not running' };
        const parked = entry.session.pendingApproval;
        if (!parked) return { ok: false, reason: NOTHING_PARKED };
        if (request && request !== parked.request) return { ok: false, reason: asksElse(parked.question), ...(parked.request ? { waiting: parked.request } : {}) };
        if (!parked.options.some((o) => o.id === optionId)) return { ok: false, reason: `“${optionId}” is not one of the options this request offered` };

        // The person's note, when there is one, reaches the agent after the answer (AgentSession.answerApproval, item 16).
        if (!entry.session.answerApproval(optionId, note)) return { ok: false, reason: NOTHING_PARKED };
        this.#emit(agentId);
        return { ok: true };
    }

    /**
     * Answer a parked approval by a DECISION (genie#1188: the tool setting changed while a shell command waited). `false`
     * = not running, or nothing parked.
     */
    /** What answers an agent's approval now: its CURRENT record's autonomy, and the workspace's verdict now (else at launch). */
    /**
     * WORK FOR A RUN LAUNCHED TRUSTED READS THE VERDICT NOW (Tynn #364). The person's own yes stands as it is (only their
     * Untrust ends it). Otherwise the work waits, held by the session, while one fresh read is made: trusted, it goes, and
     * that read covers what waited until a turn starts; not trusted, it stays held, and the verdict's move restarts the run
     * (trust-verdict.ts). A run launched untrusted is not this rule's: it was given nothing of the workspace's own.
     */
    #readNow(record: AgentRecord): boolean {
        const entry = this.#running.get(record.id);
        const ports = this.#verdictNow;
        if (!ports || !entry || entry.launchedUntrusted !== false) return true;
        if (entry.freshTrust === true || ports.durable(record)) return true;
        if (entry.readingVerdict !== true) {
            entry.readingVerdict = true;
            void ports.read(record).catch(() => false).then((trusted) => {
                entry.readingVerdict = false;
                if (this.#running.get(record.id) !== entry || !trusted) return;
                entry.freshTrust = true;
                this.#releaseWork(entry);
                this.#emit(record.id);
            });
        }
        return false;
    }

    #approvalWhere(record: AgentRecord): { untrusted: boolean; autonomous: boolean } {
        return {
            untrusted: this.#untrustedNow?.(record) ?? this.#running.get(record.id)?.launchedUntrusted === true,
            autonomous: (this.#currentRecord?.(record.id) ?? record).autoApprove === true,
        };
    }

    settleParked(agentId: AgentId, decision: 'allow' | 'deny'): boolean {
        const entry = this.#running.get(agentId);
        if (decision === 'allow' && entry && this.#settingUnsure(entry)) return false;
        if (!entry || !entry.session.settleApproval(decision)) return false;
        this.#emit(agentId);
        return true;
    }

    /** A message that must reach the agent, now or when its turn ends (AgentSession.deliver); false = no session. */
    deliver(agentId: AgentId, text: string, by: string | null = 'you'): boolean {
        const entry = this.#running.get(agentId);
        if (!entry || this.#endedReady.has(agentId)) return this.#keptForNextRun(agentId, text, by, {});
        if (by === 'you') this.#onPersonTurn?.(agentId);
        entry.session.deliver(text, by);
        this.#emit(agentId);
        return true;
    }

    /** `by` is who started the turn, when the caller knows (`you`, `genie`, a peer's name); it is written into the ledger. */
    /**
     * Your message WITH files (the composer's attach): sent as prompt content blocks, or refused with the reason —
     * naming the file — when the provider cannot take one. Never sent without the files it was written about.
     */
    promptWith(agentId: AgentId, text: string, attachments: readonly Attachment[], by: string | null = 'you', sendId?: string): Sent | Promise<Sent> {
        if (sendId === undefined) return this.#promptOnce(agentId, text, attachments, by);
        // ONCE FOR EACH ID (Tynn #1718): one whose answer was lost with the connection is sent again under the same id, and is here already.
        const key = `${agentId} ${sendId}`, has = this.#taken.get(key);
        if (has !== undefined) return has;
        const answer = this.#promptOnce(agentId, text, attachments, by, sendId);
        if (answer instanceof Promise) {
            this.#taken.set(key, answer);
            answer.then((r) => { if (!r.ok) this.#taken.delete(key); }, () => { this.#taken.delete(key); });
        } else if (answer.ok) this.#taken.set(key, answer);
        for (const old of this.#taken.keys()) { if (this.#taken.size <= TAKEN_KEPT) break; this.#taken.delete(old); }
        return answer;
    }

    #promptOnce(agentId: AgentId, text: string, attachments: readonly Attachment[], by: string | null, sendId?: string): Sent | Promise<Sent> {
        const entry = this.#running.get(agentId);
        // Answered once it is written down: refused, it stays where it was typed.
        if (this.#endedReady.has(agentId) || ((!entry || !entry.session.running) && by === 'you' && this.#moving.has(agentId))) return this.#keepCarried(agentId, text, attachments, by, sendId, entry?.accepts);
        if (!entry || !entry.session.running) return { ok: false, reason: null };
        const command = this.#yourCommand(agentId, entry, text, by, attachments.length > 0, sendId);
        if (command !== null) return command;
        const built = promptContent(text, attachments, entry.accepts, (bytes) => Buffer.from(bytes).toString('base64'));
        if (!built.ok) return { ok: false, reason: built.reason };
        if (by === 'you') this.#onPersonTurn?.(agentId);
        try {
            entry.session.deliver(text, by, attachments.length === 0 ? null : { content: typeof built.content === 'string' ? [{ type: 'text', text: built.content }] : built.content, attachments: built.names }, { sendId });
        } catch (error) {
            return { ok: false, reason: error instanceof Error ? error.message : String(error) };
        }
        this.#emit(agentId);
        return { ok: true };
    }

    /**
     * A SLASH COMMAND YOU TYPED (Tynn #440): `null` when this is not one Genie acts on (not a command, or not yours —
     * Genie's notice, a peer's message), else what became of it. One the agent did not advertise is refused, never sent
     * as chat. One it advertised goes to a provider that runs commands (`runsCommands`: Codex) as that command, taking
     * no arguments; to one that does not (Claude), it is the prompt text as before (`null` here), and its CLI runs it.
     */
    #yourCommand(agentId: AgentId, entry: Running, text: string, by: string | null, withFiles: boolean, sendId?: string): { ok: true } | { ok: false; reason: string } | null {
        if (by !== 'you') return null;
        const unsupported = unsupportedSlashCommand(text, entry.session.extensions, reportsCommandsFor(entry.provider));
        if (unsupported !== null) return { ok: false, reason: unsupported };
        const command = slashCommandOf(text);
        if (command === null) return null;
        // A CLI that runs its commands from the prompt (Claude): the command goes alone, so it is run, not read (Tynn #702).
        if (!entry.session.runsCommands) {
            if (withFiles || !isProviderCommand(text, entry.session.extensions, entry.provider) || !entry.session.promptCommand(text.trim(), by, sendId)) return null;
            this.#emit(agentId);
            return { ok: true };
        }
        if (command.args || withFiles) return { ok: false, reason: `/${command.name} was not sent: it takes no arguments here.` };
        const { session } = entry, refused = session.runCommand(command.name, text.trim(), by, sendId);
        // It moves for this, as for a message (Tynn #1480), and runs it there.
        const moves = refused !== null && entry.heldForMove === true && session.running && !session.inTurn && !session.starting && !session.held && !session.workWaiting && session.pendingApproval === null && !this.#commandAfterMove.has(agentId);
        if (moves) { this.#commandAfterMove.set(agentId, { name: command.name, text: text.trim(), by, sendId }); if (by === 'you') session.resumeAfterStop(); }
        this.#emit(agentId);
        return refused === null || moves ? { ok: true } : { ok: false, reason: refused };
    }

    /** A stopped run's queued input is durable. Only an explicit Send/Discard resolves its draft. */
    resolvePrompt(agentId: AgentId, id: string, action: PromptAction): Promise<{ ok: true; waiting?: true } | { ok: false; reason: string }> {
        // Edit on a message already WITHDRAWN (kept in the thread, Tynn #843): out of the thread, as Discard takes a draft —
        // decided by the record itself, below; anything else that is no longer queued answers why.
        let notQueued: { ok: false; reason: string } | null = null;
        const resolve = async (): Promise<{ ok: true; waiting?: true } | { ok: false; reason: string }> => {
            // This agent's rows only: no other agent writes to its chat.
            const { rows } = await this.#inTime(async () => { await this.settled(agentId); return readPromptRows(this.#store(), agentId); });
            const status = promptDeliveries(rows).get(id);
            if (notQueued !== null && status !== 'withdrawn') return notQueued;
            const row = heldPrompts(rows).find((p) => p.id === id);
            if (!row || !status || status === 'sent' || status === 'discarded' || status === 'unsettled') return { ok: false, reason: 'This draft was already sent or discarded.' };
            const session = this.#running.get(agentId)?.session;
            if (action === 'send') {
                if (!session?.running) return { ok: false, reason: 'Restart the agent before sending this draft.' };
                // ALREADY WAITING IN THIS RUN (Tynn #1089): the person's Send is answered "waiting", never refused — the owner's
                // Send all read this refusal as the button doing nothing at all.
                if (session.hasQueuedPrompt(id)) return { ok: true, waiting: true };
                // The person's Send is the person acting, whoever wrote the draft: a Stop's pause ends (genie#1565).
                session.resumeAfterStop();
                try {
                    session.deliver(row.text, row.by, row.content ? { content: row.content, attachments: row.attachments } : null, row.mail ? { mail: row.mail } : {});
                } catch (error) {
                    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
                }
            }
            await this.#takenOut(agentId, id, 'discarded');
            this.#emit(agentId);
            return { ok: true };
        };
        if (action === 'withdraw' || action === 'edit') {
            const how = action, taken = this.withdrawQueued(agentId, id, how);
            if (taken.ok) return Promise.resolve(taken);
            return this.#inOrder(agentId, () => this.#takeBack(agentId, id, how, taken)).then((kept) => {
                if (kept !== null || how === 'withdraw') return kept ?? taken;
                notQueued = taken;
                action = 'discard';
                return this.#inOrder(agentId, resolve);
            });
        }
        return this.#inOrder(agentId, resolve);
    }

    /**
     * Said of a message in no queue, whichever button took it out (Tynn #1541). A run that is there, also one that ended by itself, says it
     * after its own rows, which the chat draws last: in the record alone, the run's own "kept" stood after it. A start reads the record
     * once such a run has written all it said (`settled`).
     */
    async #takenOut(agentId: AgentId, id: string, status: 'discarded' | 'withdrawn'): Promise<void> {
        const session = this.#running.get(agentId)?.session;
        if (session) { session.discardPrompt(id, status); return; }
        await openAgentThread(this.#store(), agentId).record([{ kind: 'prompt_delivery', id, status, [RUN_FIELD]: randomUUID() }]);
        this.#histories.delete(agentId);
    }

    /**
     * WITHDRAW / EDIT ONE THAT IS KEPT FOR THE NEXT RUN (Tynn #1535): in no session's queue, between two runs or before the new one was
     * handed it, so it is taken back in the chat itself, in line with the hand-over (`#inOrder`). `null`: it is not such a one.
     */
    async #takeBack(agentId: AgentId, id: string, action: 'withdraw' | 'edit', refused: { ok: false; reason: string }): Promise<{ ok: true } | { ok: false; reason: string } | null> {
        // Handed over while this waited for its turn, and still in the queue of the new run.
        const now = this.withdrawQueued(agentId, id, action);
        if (now.ok) return now;
        const { rows } = await this.#inTime(async () => { await this.settled(agentId); return readPromptRows(this.#store(), agentId); });
        const row = heldPrompts(rows).find((p) => p.id === id), status = promptDeliveries(rows).get(id), session = this.#running.get(agentId)?.session;
        if (!row || !(status === 'carried' || (status === 'queued' && session?.running !== true)) || session?.hasQueuedPrompt(id) === true) return null;
        if (row.by !== 'you') return refused.reason === ONLY_YOURS ? refused : { ok: false, reason: ONLY_YOURS };
        await this.#takenOut(agentId, id, action === 'edit' ? 'discarded' : 'withdrawn');
        this.#emit(agentId);
        return { ok: true };
    }

    /**
     * WITHDRAW / EDIT ONE OF YOUR QUEUED MESSAGES (Tynn #843): the host operation behind the chat's buttons, from this
     * window, the engine and a client window alike (`resolvePrompt`). SYNCHRONOUS on purpose: the session takes it out of
     * the very queue the turn's end drains (`AgentSession.withdrawPrompt`), in one step, so delivery and withdraw cannot
     * interleave; whichever comes first wins. `withdraw` keeps it in the thread marked Withdrawn; `edit` drops it (its
     * words went back to the composer). Lost: the person is told, in words, that the agent already has it.
     */
    withdrawQueued(agentId: AgentId, id: string, action: 'withdraw' | 'edit'): { ok: true } | { ok: false; reason: string } {
        const session = this.#running.get(agentId)?.session;
        const taken = session?.running ? session.withdrawPrompt(id, action === 'edit' ? 'discarded' : 'withdrawn') : 'gone';
        if (taken === 'not-yours') return { ok: false, reason: ONLY_YOURS };
        if (taken !== 'gone') {
            this.#emit(agentId);
            return { ok: true };
        }
        const status = this.#deliveryOf(agentId, id);
        if (status === 'withdrawn' || status === 'discarded') return { ok: false, reason: 'This message was already withdrawn.' };
        if (status === 'undelivered' || status === 'carried') return { ok: false, reason: 'This message is no longer queued: it was kept as not delivered. Remove it, or send it again.' };
        return { ok: false, reason: 'Too late to withdraw: the agent already has it. The turn ended and it was delivered before Withdraw arrived.' };
    }

    /** What became of one prompt, as this host's ledger for the agent says now. */
    #deliveryOf(agentId: AgentId, id: string): PromptDelivery | undefined {
        return promptDeliveries(this.ledgerFor(agentId)).get(id);
    }

    /**
     * A PROMPT FOR AN AGENT WITH NO SESSION TO TAKE IT, KEPT AS OWED (genie#1238): the resume prompt after a relaunch whose
     * start was refused (its previous run still ending, its folder gone) used to be dropped — `prompt` answered false and
     * nothing was written. It is recorded in the agent's thread as a message not delivered, so the chat shows it and the
     * next Restart delivers it (`deliverOwed`). Serialised with the other draft actions.
     */
    recordOwed(agentId: AgentId, text: string, by: string | null): Promise<void> {
        const record = (): Promise<void> => this.#writeOwed(agentId, text, by);
        return this.#inOrder(agentId, record);
    }

    /**
     * YOUR MESSAGE WHILE THE AGENT CHANGES ACCOUNTS (Tynn #1190): its old run is stopped and the new one is not up yet. Kept as carried,
     * ahead of the hand-over to the new run (`deliverOwed`, one line for both). `false`: no move, a command, or a file nobody can take.
     */
    #keepForMove(agentId: AgentId, text: string, by: string | null): boolean {
        return by === 'you' && this.#moving.has(agentId) && this.#keepForReturn(agentId, text, by);
    }

    /**
     * A message for an agent between two runs, kept as carried: its next run gets it, and the chat says that it waits. Answered when it is
     * written, or refused with why it could not be (Tynn #1535): then the text stays where it was typed.
     */
    async #keepCarried(agentId: AgentId, text: string, attachments: readonly Attachment[], by: string | null, sendId?: string, accepts = this.#endedReady.get(agentId)?.accepts): Promise<Sent> {
        const yours = by === null || by === 'you';
        if (yours && slashCommandOf(text) !== null) return { ok: false, reason: `${this.#shutdownPending ? 'Genie is about to stop' : 'The agent is about to start again'}, so this command was not sent. Send it once the agent is back.` };
        const built = attachments.length === 0 ? null : accepts ? promptContent(text, attachments, accepts, (bytes) => Buffer.from(bytes).toString('base64')) : undefined;
        if (built === undefined) return { ok: false, reason: null };
        if (built?.ok === false) return { ok: false, reason: built.reason };
        if (by === 'you') this.#onPersonTurn?.(agentId);
        const sent = built === null ? null : { content: typeof built.content === 'string' ? [{ type: 'text' as const, text: built.content }] : built.content, attachments: built.names };
        try { await this.#writeKept(agentId, randomUUID(), text, by, sent, undefined, sendId); return { ok: true }; }
        catch (error) { return { ok: false, reason: `Genie could not write this message down for the agent’s next run (${error instanceof Error ? error.message : String(error)}), so it was not sent. Send it again in a moment.` }; }
    }

    /** The same for one whose sender hears yes or no at once (a nudge, a flow, mail): its words are owed until they are written, whatever comes in between. */
    #keepForReturn(agentId: AgentId, text: string, by: string | null): boolean {
        if ((by === null || by === 'you') && slashCommandOf(text) !== null) return false;
        if (by === 'you') this.#onPersonTurn?.(agentId);
        const words = this.#owe(agentId, text, by);
        words.keep = true;
        void this.#writeKept(agentId, words.id, text, by, null, words).catch(() => { /* still owed: written before Genie ends (`#keepOwed`), or handed to the next run here */ });
        return true;
    }

    /** What could not be written yet, once more before this Genie ends. Lost only if that fails too, and then it is said. */
    async #keepOwed(): Promise<void> {
        await Promise.all([...this.#owedWords].flatMap(([agentId, owed]) => [...owed].filter((w) => w.keep === true).map(async (words) => {
            try { await this.#writeKept(agentId, words.id, words.text, words.by, null, words); }
            catch (error) { console.error(`[genie] a message from ${words.by ?? 'you'} for ${this.#currentRecord?.(agentId)?.name ?? agentId} could not be written down before Genie ended, and is lost: ${error instanceof Error ? error.message : String(error)}`); }
        })));
    }

    /** Into the agent's chat as carried, in its turn; tried again for a moment when the file is held. `words`: what is owed until then, and not written when it was handed over meanwhile. */
    async #writeKept(agentId: AgentId, id: string, text: string, by: string | null, sent: { content: readonly PromptBlock[]; attachments: readonly string[] } | null, words?: OwedWords, sendId?: string): Promise<void> {
        const waits = this.#endedReady.get(agentId), yours = by === null || by === 'you', run = randomUUID();
        if (waits) waits.writing += 1;
        const write = async (): Promise<void> => {
            for (let tried = 0; words === undefined || this.#owedWords.get(agentId)?.has(words) === true; tried += 1) {
                try {
                    await openAgentThread(this.#store(), agentId).record([
                        { kind: 'message', speaker: yours ? 'you' : 'peer', peerName: yours ? null : by, text, ...(sent ? { attachments: [...sent.attachments] } : {}), ...(sendId === undefined ? {} : { sendId }), pending: { id, content: sent ? JSON.parse(JSON.stringify(sent.content)) : null }, [RUN_FIELD]: run },
                        { kind: 'prompt_delivery', id, status: 'carried', [RUN_FIELD]: run },
                    ]);
                    if (words) this.#owedNoMore(agentId, words);
                    break;
                } catch (error) {
                    const wait = KEEP_AGAIN_MS[tried];
                    if (wait === undefined) throw error;
                    await new Promise<void>((resolve) => { setTimeout(resolve, wait); });
                }
            }
            if (this.#running.has(agentId)) this.#readHistoryAgain(agentId); else this.#histories.delete(agentId);
            this.#emit(agentId);
        };
        await this.#inOrder(agentId, () => write().finally(() => { if (waits) waits.writing -= 1; }));
    }

    /** The rows a session writes for a prompt it queued and could not deliver (`promptRow`, `#leaveQueuedAsDrafts`). */
    async #writeOwed(agentId: AgentId, text: string, by: string | null, id: string = randomUUID()): Promise<void> {
        const run = randomUUID();
        const yours = by === null || by === 'you';
        await openAgentThread(this.#store(), agentId).record([
            { kind: 'message', speaker: yours ? 'you' : 'peer', peerName: yours ? null : by, text, pending: { id, content: null }, [RUN_FIELD]: run },
            { kind: 'prompt_delivery', id, status: 'undelivered', [RUN_FIELD]: run },
        ]);
        this.#histories.delete(agentId);
        this.#emit(agentId);
    }

    /**
     * WHAT A RESTART OWES (genie#1238; the owner's beta.45 agents went Broken with the resume prompt for their interrupted
     * turn recorded `undelivered`, and Restart never sent it). Every prompt in this agent's record that was never
     * delivered — queued by a run that ended, or left `undelivered` when it broke — is handed to the run now in the map, in
     * the order written, keeping its id (`AgentSession.redeliver`), so its delivery row settles that message and nothing is
     * owed twice: one already waiting in this run is skipped, one sent or discarded is not owed. Serialised with the chat's
     * Send/Discard (`resolvePrompt`), so a draft is never both resent and sent. Resolves to how many were handed over; 0
     * when the agent has no running session. `only` narrows it to the prompts of the senders it accepts: a flow's prompts
     * at the agent's next run (Tynn #826), leaving the person's drafts for them.
     */
    deliverOwed(agentId: AgentId, then?: { text: string; by: string; turn?: true }, only?: (by: string | null) => boolean, kept = false): Promise<number> {
        // `then` (the word to carry on after a Restart cut a turn) goes AFTER what was owed. Owed from here on, whatever fails below.
        if (then) { this.#owe(agentId, then.text, then.by, then.turn, true); this.#emit(agentId); }
        // A Restart ended the move's new run before it was up: this run is told what the move cut.
        const here = this.#running.get(agentId);
        if (here && here.sayRunning !== true && this.#cutByMove.has(agentId) && (!this.#moving.has(agentId) || this.#moveStarted.has(agentId))) this.#oweCut(agentId);
        const waited = async (): Promise<number> => {
            const read = async (): Promise<{ entry: Running; rows: HistoryRow[] } | null> => {
                // This agent's rows only: no other agent writes to its chat.
                await this.settled(agentId);
                const entry = this.#running.get(agentId);
                return entry?.session.running ? { entry, ...await againWhenHeld(() => readOwedRows(this.#store(), agentId)) } : null;
            };
            let got: { entry: Running; rows: HistoryRow[] } | null;
            try {
                got = await this.#inTime(read);
                // What the run before was given and may not have read is decided first (Tynn #1214): also what an earlier Genie left.
                if (got !== null && await this.#settleUnread(agentId, got.rows)) got = await this.#inTime(read);
            }
            catch (error) {
                this.#running.get(agentId)?.session.notice(`Genie could not read this chat (${(error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.message : String(error))}), so a message that waited here may not have been sent. Press Restart to send it.`, { chat: true });
                return 0;
            }
            if (got === null) return 0;
            const { entry, rows } = got;
            // The run may have been stopped or replaced while the record was read: deliver only into the one asked for.
            if (this.#running.get(agentId) !== entry || !entry.session.running) return 0;
            const states = promptDeliveries(rows);
            let handed = 0;
            const waiting = heldPrompts(rows);
            // What the update held, and nothing older: a draft that was not delivered stays the person's to send. Theirs go first.
            const those = kept ? waiting.filter((p) => waitsForNextRun(states.get(p.id))).sort((a, b) => Number(b.by === 'you' || b.by === null) - Number(a.by === 'you' || a.by === null)) : waiting;
            for (const p of those) {
                // Written after all, though the write said it failed: the message is what is owed, not the words kept here.
                for (const words of this.#owedWords.get(agentId) ?? []) if (words.id === p.id) this.#owedNoMore(agentId, words);
                if (!isOwed(states.get(p.id))) continue;
                // `only`: whose prompts this delivery is for — the flows' own at an agent's next run (Tynn #826), never the person's drafts.
                if (only && !only(p.by)) continue;
                if (entry.session.hasQueuedPrompt(p.id)) continue;
                try {
                    // Held, then sent together below (Tynn #702): one at a time, each after the first waited for a turn of its own.
                    entry.session.redeliver(p.id, p.text, p.by, p.content ? { content: p.content, attachments: p.attachments } : null, { ...(p.mail ? { mail: p.mail } : {}), ...(this.#commandsLeft.has(p.id) ? { alone: true as const } : {}) }, { hold: true });
                    this.#commandsLeft.delete(p.id);
                    handed += 1;
                } catch {
                    // The run ended under us: what was not handed over stays owed for the next Restart.
                    break;
                }
            }
            if (handed > 0) {
                if (this.#running.get(agentId) === entry && entry.session.running) entry.session.flushOwed();
                this.#emit(agentId);
            }
            return handed;
        };
        // The words need nothing of the record but their place, after what waited in it.
        const deliver = async (): Promise<number> => {
            const entry = this.#running.get(agentId);
            if (entry) { entry.handing = (entry.handing ?? 0) + 1; if (entry.session.behindRunBefore) this.#emit(agentId); }
            try { return await waited(); } finally {
                if (entry) { entry.handing = (entry.handing ?? 1) - 1; if (entry.session.behindRunBefore) this.#emit(agentId); }
                await this.#handWords(agentId, only);
                this.#isBack(agentId);
            }
        };
        return this.#inOrder(agentId, deliver);
    }

    /** Its new run has what was kept over an update that was called off: from here on it is told directly. Not before what is still being written. */
    #isBack(agentId: AgentId): void {
        const waits = this.#endedReady.get(agentId);
        if (!waits || this.#shutdownPending || !this.#running.has(agentId)) return;
        if (waits.writing === 0) this.#endedReady.delete(agentId);
        else void this.deliverKept(agentId).catch(() => undefined);
    }

    /**
     * AFTER AN UPDATE OR A QUIT (Tynn #1535): what was held for this agent over it (carried by the run that ended, or kept while none
     * ran) is handed to the run now up, once, the person's messages first; `then` goes after it. The restore never did, so it waited
     * for the person's own Restart, in a chat that said it would be sent.
     */
    deliverKept(agentId: AgentId, then?: { text: string; by: string; turn?: true }): Promise<number> {
        return this.deliverOwed(agentId, then, undefined, true);
    }

    /**
     * The agent's RUN when its session can take a NEW turn now (`AgentSession.promptable`), else `null` — not running,
     * still starting, mid-turn, waiting on a person, broken.
     */
    promptable(agentId: AgentId): number | null {
        const entry = this.#running.get(agentId);
        return entry && entry.session.promptable ? entry.run : null;
    }

    /**
     * The agent's RUN when a message handed over now reaches it at its next step, as typed input does
     * (`AgentSession.deliverable`; mid-turn included), else `null` — not running, still starting, held on a limit, broken,
     * paused by the person's Stop until they act (genie#1565),
     * stopped. What the inbox push asks before it sends a notice (genie#1411).
     */
    deliverable(agentId: AgentId): number | null {
        const entry = this.#running.get(agentId);
        return entry && entry.session.deliverable ? entry.run : null;
    }

    /** A turn is in flight by Genie's own record (`AgentSession.inTurn`); `false` when the agent has no session. */
    inTurn(agentId: AgentId): boolean {
        return this.#running.get(agentId)?.session.inTurn ?? false;
    }

    /** A tool server as this agent's run was given it; `null` when it was not, or is no server on the network. Its headers hold a key. */
    toolServerOf(agentId: AgentId, name: string): { readonly url: string; readonly headers: Readonly<Record<string, string>> } | null {
        const server = this.#running.get(agentId)?.servers?.find((s) => s.name === name);
        return server && 'url' in server ? { url: server.url, headers: Object.fromEntries(server.headers.map((h) => [h.name, h.value])) } : null;
    }

    /**
     * WHEN GENIE MAY START IT AGAIN BY ITSELF (Tynn #1483): resolves true once its run is in no turn, or, `afterMs` from now on, between two steps
     * of one. Never in a call, an edit or a question, nor while a background agent of its own works. False: that run has ended.
     */
    whenBetween(agentId: AgentId, afterMs: number): Promise<boolean> {
        const entry = this.#running.get(agentId);
        if (!entry) return Promise.resolve(false);
        entry.restartAsk?.done(false);
        return new Promise((resolve) => {
            const ask: NonNullable<Running['restartAsk']> = { due: afterMs <= 0, timer: undefined, look: undefined, done: (may) => {
                clearTimeout(ask.timer); clearTimeout(ask.look);
                if (entry.restartAsk === ask) entry.restartAsk = undefined;
                resolve(may);
            } };
            entry.restartAsk = ask;
            if (!ask.due) { ask.timer = setTimeout(() => { ask.due = true; this.#lookBetween(agentId, entry); }, afterMs); ask.timer.unref?.(); }
            this.#lookBetween(agentId, entry);
        });
    }

    #lookBetween(agentId: AgentId, entry: Running): void {
        const ask = entry.restartAsk;
        if (!ask) return;
        if (this.#running.get(agentId) !== entry || (!entry.session.running && !entry.session.starting)) { ask.done(false); return; }
        if (ask.look || !this.#between(agentId, entry, ask.due)) return;
        if (!entry.session.inTurn) { ask.done(true); return; }
        // The provider writes the call's result to its conversation first, as before a move.
        ask.look = setTimeout(() => { ask.look = undefined; if (this.#between(agentId, entry, ask.due)) ask.done(true); }, MOVE_SETTLE_MS);
        ask.look.unref?.();
    }

    #between(agentId: AgentId, entry: Running, due: boolean): boolean {
        const { session } = entry;
        if (this.#moving.has(agentId) || entry.sayRunning === true || entry.readingCut !== undefined || entry.bring?.holds === true) return false;
        if ((session.inTurn && !due) || entry.background.kinds(entry.rows).includes('subagent')) return false;
        return moveWhen({
            usable: true, approval: session.pendingApproval !== null, accountBusy: false, limitIdle: session.limitIdle, editing: session.editing, starting: session.starting,
            inTurn: session.inTurn, inCall: session.openCalls.length > 0 || session.stopAskedByYou, begun: session.turnBegun,
            cooling: entry.provider !== 'codex' && session.cooling, failedIdle: false, due: false, last: false,
        }) === 'now';
    }

    /** Ending its run now would cut a turn that is to go on: not one the person is stopping. */
    cutsTurn(agentId: AgentId): boolean {
        const session = this.#running.get(agentId)?.session;
        return session?.inTurn === true && !session.stopAskedByYou;
    }

    /** Every prompt held for the agent's turn end, by id (`[]` with no session): what the agent host's window replica reads. */
    queuedPromptIds(agentId: AgentId): readonly string[] {
        return this.#running.get(agentId)?.session.queuedPromptIds ?? [];
    }

    /** The prompt held under `id` (`deliver`'s answer) is still waiting in the agent's current run. */
    hasQueuedPrompt(agentId: AgentId, id: string): boolean {
        return this.#running.get(agentId)?.session.hasQueuedPrompt(id) ?? false;
    }

    /** What this run was launched under; `null` = no session, or its launch has not read the verdict yet. */
    launchedUntrusted(agentId: AgentId): boolean | null {
        return this.#running.get(agentId)?.launchedUntrusted ?? null;
    }

    /** A word held for the next turn this run opens (`AgentSession.holdForNextWork`); `false` = no session to hold it. */
    holdForNextWork(agentId: AgentId, text: string): boolean {
        const entry = this.#running.get(agentId);
        if (!entry || !entry.session.running) return false;
        entry.heldGenie = { text };
        this.#holdAll(entry);
        return true;
    }

    /** True = it was still held, and now it is not. */
    withdrawHeld(agentId: AgentId): boolean {
        const entry = this.#running.get(agentId);
        if (entry?.heldGenie === undefined) return false;
        entry.heldGenie = undefined;
        this.#holdAll(entry);
        return true;
    }

    /** Work this run is holding (`AgentSession.workWaiting`); `false` when the agent has no session. */
    workWaiting(agentId: AgentId): boolean {
        return this.#running.get(agentId)?.session.workWaiting ?? false;
    }

    /** This run may take work again. */
    releaseWork(agentId: AgentId): void {
        const entry = this.#running.get(agentId);
        if (entry) this.#releaseWork(entry);
    }

    /** A restart now would cut nothing (`AgentSession.quiet`); `false` when the agent has no session. */
    quiet(agentId: AgentId): boolean {
        return this.#running.get(agentId)?.session.quiet ?? false;
    }

    /** The agent's current RUN while it has a session, promptable or not; `null` when it has none. */
    runOf(agentId: AgentId): number | null {
        return this.#running.get(agentId)?.run ?? null;
    }

    /** The agent's plan, reported through Genie's `plan` tool (`AgentSession.reportPlan`); `false` when it has no session. */
    reportPlan(agentId: AgentId, steps: readonly { content: string; status: string }[]): boolean {
        const entry = this.#running.get(agentId);
        if (!entry) return false;
        entry.session.reportPlan(steps);
        this.#emit(agentId);
        return true;
    }

    /**
     * The run's driver stopped itself and cannot take another prompt (`AgentSession.needsNewDriver`: Claude's cancel state
     * uncertain, prism-acp 0.37.0): the person's next message starts a new one (main/start-on-demand.ts).
     */
    needsNewDriver(agentId: AgentId): boolean {
        return this.#running.get(agentId)?.session.needsNewDriver ?? false;
    }

    /** A host-authored live command reference in this agent's ledger; never starts an absent session (#633). */
    commandStarted(agentId: AgentId, run: CommandRunRef): boolean {
        const entry = this.#running.get(agentId);
        if (!entry) return false;
        entry.session.commandStarted(run);
        this.#emit(agentId);
        return true;
    }

    /** A warning among the agent's activity, with `chat` in its chat too (`AgentSession.notice`); `false` when it has no session. */
    notice(agentId: AgentId, message: string, how: Parameters<AgentSession['notice']>[1] = {}): boolean {
        const entry = this.#running.get(agentId);
        if (!entry) return false;
        entry.session.notice(message, how);
        this.#emit(agentId);
        return true;
    }

    /** What this start left out is kept at every start; the chat hears of it when it is new, or another entry than before. */
    async #sayLeftOut(agentId: AgentId, left: readonly McpLeftOut[], session: AgentSession): Promise<void> {
        const fresh = await (this.#noteLeftOut?.(agentId, left) ?? Promise.resolve(left)).catch(() => left);
        const words = leftOutWords(fresh);
        if (words !== null) session.notice(words, { level: 'info', chat: true });
    }

    /** One line of Genie's in its chat, nothing being wrong (Tynn #1226). It is kept with the conversation, ended run or not. `switchedOff`: the entry its button puts back. */
    chatNotice(agentId: AgentId, words: string, switchedOff?: string): void {
        this.#running.get(agentId)?.session.notice(words, { level: 'info', chat: true, ...(switchedOff === undefined ? {} : { switchedOff }) });
        this.#emit(agentId);
    }

    /** `notice` in the chat, also for an agent that does not run: into its record, where its chat reads it. */
    async tell(agentId: AgentId, message: string): Promise<void> {
        if (this.notice(agentId, message, { chat: true })) return;
        await this.settled(agentId);
        await openAgentThread(this.#store(), agentId).record([{ kind: 'notice', level: 'warning', message, chat: true, [RUN_FIELD]: randomUUID() }]);
        this.#histories.delete(agentId);
        this.#emit(agentId);
    }

    /**
     * STOP THIS CALL (Tynn #855): end exactly the processes one running call started; the turn goes on and the agent is told
     * (`AgentSession.endToolCall`). `cause`: the person's Stop this call, or the no-output timeout.
     */
    async stopToolCall(agentId: AgentId, toolCallId: string, cause: 'you' | 'timeout'): Promise<{ ok: true; ended: number } | { ok: false; reason: string }> {
        const entry = this.#running.get(agentId);
        if (!entry || !entry.session.running) return { ok: false, reason: 'the agent is not running' };
        const result = await entry.session.endToolCall(toolCallId, cause);
        this.#emit(agentId);
        return result;
    }

    /** Every agent here whose chat is not being saved, running or not (Tynn #1251). */
    chatsNotSaved(): Array<{ readonly agentId: AgentId; readonly state: NotSaved }> {
        return chatsNotSaved(this.#store());
    }

    /** The person's button: save that chat now (core/unsaved-chat.ts `saveChatNow`). */
    async saveChat(agentId: AgentId): Promise<SaveAnswer> {
        const tree = this.#processTree ?? systemProcessTree;
        const answer = await saveChatNow(this.#store(), agentId, async (pid) => {
            const now = tree.read ? await tree.read() : tree.snapshot();
            const found = now?.find((p) => p.pid === pid)?.started;
            return found === undefined || found === START_UNKNOWN ? null : found;
        });
        this.#emit(agentId);
        return answer;
    }

    readonly #chatHomes: (provider: string) => readonly string[];
    /** One look at a time over every agent: a provider's file can be hundreds of megabytes. */
    #lookingBack: Promise<unknown> = Promise.resolve();
    readonly #putBacks = new Map<AgentId, { readonly thread: string; readonly done: Promise<void> }>();
    /** Agents whose ledger is to be read again: rows were put back in it. */
    readonly #reread = new Set<AgentId>();

    /**
     * WHAT THIS AGENT'S CHAT MISSED IS PUT BACK (Tynn #1251; core/put-back.ts), once per conversation and host, and `again` each time a
     * chat that was not being saved is saved again. In the background: no start waits for it. A failure is logged; the next host looks again.
     */
    putBack(agentId: AgentId, again = false): Promise<void> {
        const record = this.#currentRecord?.(agentId) ?? this.#running.get(agentId)?.startRecord ?? null;
        const store = this.#store(), provider = record?.provider ?? '', threadId = record?.threadId ?? null;
        if (threadId === null || !hasChatFile(provider) || !(store instanceof ThreadStore)) return Promise.resolve();
        const known = this.#putBacks.get(agentId);
        if (known?.thread === threadId && !again) return known.done;
        const look = async (): Promise<void> => {
            try {
                // Before it is asked: the answer may come while it is.
                this.#waitForKeys.add(agentId);
                if (await this.#keysRead?.() === false) return;
                this.#waitForKeys.delete(agentId);
                const file = await providerChatFile(provider, threadId, this.#chatHomes(provider));
                const answer = file === null ? null : await putBackMissed(store, agentId, { provider, threadId, file });
                if (answer === null || answer.rows === 0) return;
                console.log(`genie: ${answer.rows} missed messages were put back in ${agentId}'s chat from the provider's own file${answer.cut ? '; there were more, older ones' : ''}`);
                this.#reread.add(agentId);
                this.#emit(agentId);
            } catch (error) {
                console.error(`genie: what ${agentId}'s chat missed could not be put back: ${(error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.message : 'an error')}`);
            }
        };
        const done = this.#lookingBack.then(look);
        this.#lookingBack = done;
        this.#putBacks.set(agentId, { thread: threadId, done });
        return done;
    }

    /** Every API key is known now (Tynn #1452): the chats that waited for that are looked at. */
    keysAnswered(): void {
        const waiting = [...this.#waitForKeys];
        this.#waitForKeys.clear();
        for (const agentId of waiting) void this.putBack(agentId, true);
    }

    /** At this host's start: the chats' locks a killed Genie or a restart left are moved aside, before anything is written (Tynn #1251). */
    async clearGoneLocks(): Promise<number> {
        const store = this.#store();
        return store instanceof ThreadStore ? store.clearGoneLocks() : 0;
    }

    /** Is the agent's provider there (Tynn #855; `AgentSession.alive`): `dead` with no session. */
    async checkAlive(agentId: AgentId, timeoutMs = 10_000): Promise<Liveness> {
        const entry = this.#running.get(agentId);
        if (!entry) return 'dead';
        return entry.session.alive(timeoutMs);
    }

    /** End the agent's turn as stalled (Tynn #855; `AgentSession.endStalled`); `false` with no session or no turn. */
    endStalled(agentId: AgentId, reason: StalledReason, silentMs: number): boolean {
        const entry = this.#running.get(agentId);
        if (!entry) return false;
        const ended = entry.session.endStalled(reason, silentMs);
        if (ended) this.#emit(agentId);
        return ended;
    }

    /** Whether the agent's last turn ended on the PERSON's Stop (`AgentSession.stoppedByYou`); `false` with no session. */
    stoppedByYou(agentId: AgentId): boolean {
        return this.#running.get(agentId)?.session.stoppedByYou ?? false;
    }

    /** The mail that began a turn its provider stopped (`AgentSession.stoppedMail`, Tynn #1804). */
    stoppedMail(agentId: AgentId): readonly string[] {
        return this.#running.get(agentId)?.session.stoppedMail ?? [];
    }

    /** How the agent's last turn ended (`AgentSession.lastTurnEnd`); `null` when it has no session or no turn ended. */
    lastTurnEnd(agentId: AgentId): AgentSession['lastTurnEnd'] {
        return this.#running.get(agentId)?.session.lastTurnEnd ?? null;
    }

    /** `context`: what the prompt's ledger row carries beyond its text — a Genie notice's mail (the inbox push). */
    prompt(agentId: AgentId, text: string, by: string | null = null, context: PromptContext = {}): boolean {
        return this.handOff(agentId, text, by, context) !== null;
    }

    /**
     * A FLOW'S PROMPT, HANDED OVER NOW (Tynn #826): exactly as a typed message goes (`AgentSession.deliver`) — into the
     * running turn where the provider reads a message mid-turn (Claude), held by the session for that turn's end where it
     * refuses one (Codex), a new turn when idle. `replacing`: a prompt this flow handed earlier that is still held, dropped
     * first so one waits, never two. Answers `{ id: null }` when the agent has it, `{ id }` while it is held, and `null`
     * when there is no session to take it.
     */
    deliverFlowPrompt(agentId: AgentId, text: string, by: string, replacing: string | null): { id: string | null } | null {
        const entry = this.#running.get(agentId);
        if (!entry || !entry.session.running) return null;
        if (replacing !== null && entry.session.hasQueuedPrompt(replacing)) entry.session.discardPrompt(replacing);
        const id = entry.session.deliver(text, by);
        this.#emit(agentId);
        return { id };
    }

    /**
     * A FLOW'S PROMPT NO RUN COULD TAKE, KEPT (Tynn #826): owed in the agent's thread exactly as `recordOwed` keeps one,
     * so the chat shows it and the agent's next run gets it (the flows' `deliverOwed(…, only flows)`; any Restart too).
     * What this same flow kept earlier and is still owed is discarded first: one waits, never two.
     */
    keepFlowPrompt(agentId: AgentId, text: string, by: string): Promise<void> {
        const keep = async (): Promise<void> => {
            // This agent's rows only: no other agent writes to its chat.
            const { rows } = await this.#inTime(async () => { await this.settled(agentId); return readPromptRows(this.#store(), agentId); });
            const states = promptDeliveries(rows);
            const session = this.#running.get(agentId)?.session;
            for (const p of heldPrompts(rows)) {
                if (p.by === 'you' || p.by !== by || !isOwed(states.get(p.id))) continue;
                if (session?.running && session.hasQueuedPrompt(p.id)) session.discardPrompt(p.id);
                else await openAgentThread(this.#store(), agentId).record([{ kind: 'prompt_delivery', id: p.id, status: 'discarded', [RUN_FIELD]: randomUUID() }]);
            }
            await this.#writeOwed(agentId, text, by);
        };
        return this.#inOrder(agentId, keep);
    }

    /** Whether a prompt `deliverFlowPrompt` handed is still held, waiting for a turn. */
    isPromptQueued(agentId: AgentId, promptId: string): boolean {
        return this.#running.get(agentId)?.session.hasQueuedPrompt(promptId) ?? false;
    }

    /**
     * `prompt`, answering what became of it (`AgentSession.deliver`): `{ queued: null }` = the provider has it now (a new
     * turn, or folded into the running one); `{ queued: id }` = held, sent when a turn ends (`hasQueuedPrompt`); `null` =
     * no session to take it. The inbox push settles a notice by this (genie#1411).
     */
    handOff(agentId: AgentId, text: string, by: string | null = null, context: PromptContext = {}): { queued: string | null } | null {
        const entry = this.#running.get(agentId);
        if (!entry || this.#endedReady.has(agentId)) return this.#keptForNextRun(agentId, text, by, context) || this.#keepForMove(agentId, text, by) ? { queued: null } : null;
        if (!entry.session.running) return this.#keepForMove(agentId, text, by) ? { queued: null } : null;
        // The phone's text-only message comes this way: the same check as the composer's (Tynn #440).
        const command = this.#yourCommand(agentId, entry, text, by, false);
        if (command !== null) return command.ok ? { queued: null } : null;
        if (by === 'you') this.#onPersonTurn?.(agentId);
        const queued = entry.session.deliver(text, by, null, context);
        this.#emit(agentId);
        return { queued };
    }

    /**
     * STOP THE TURN, keep the agent: `Stop this turn` in the chat and the Agent view. The session stays in the map — its
     * slot and conversation stay. A confirmed cancel keeps its provider; an unconfirmed one ends the old run after
     * the session's bounded wait, preserving input for the existing same-conversation restart path (Tynn #661).
     * Ending the agent explicitly is `stop` below. `not-running` for an agent with no session here.
     */
    cancel(agentId: AgentId, by: string | null = 'you', intent: CancelIntent = 'stop'): CancelOutcome {
        const entry = this.#running.get(agentId);
        if (!entry) return { ok: false, reason: 'not-running' };

        // `intent`: a Stop latches the session until the person acts; an interrupt-and-send does not (Tynn #672 part 3).
        const outcome = entry.session.cancel(by, intent);
        // GENIE'S OWN TOOL CALLS END WITH THE TURN (Tynn #702): a call of Genie's the provider waits on (a long `services exec`)
        // returns at once with the reason, so the provider can answer the cancel before prism-acp gives up on it.
        if (outcome.ok) { try { this.#endToolCalls?.(agentId, intent); } catch { /* the cancel itself stands */ } }
        this.#emit(agentId);
        return outcome;
    }

    /** No reading is left in the active account's folder (Tynn #1378), or it was waited for long enough. */
    async #readingLeft(provider: string): Promise<void> {
        const active = this.#activeAccount?.(provider);
        if (active) await this.#folderFree?.(active);
    }

    /**
     * AN INTERRUPT THE PROVIDER NEVER CONFIRMED (Tynn #702): prism-acp ended that run. The agent is started again on the same
     * conversation, and what waited (kept `carried`) is sent, in order. After prism's own events for the run it ended, which
     * come in one go; a run that will not end, or a start refused, leaves what waited owed to the next Restart.
     */
    #restartForQueue(record: AgentRecord, cwd: string): void {
        const id = record.id;
        let again: AgainTry | undefined;
        setTimeout(() => {
            void (async () => {
                if (!this.#running.get(id)?.session.needsNewDriver) return;
                this.stop(id, { graceful: false, again: true });
                again = this.againTry(id);
                const verdict = await this.ended(id);
                if (verdict && !verdict.verified && verdict.survivors.length > 0) return;
                await this.#readingLeft(record.provider);
                if (!again.wanted()) return;
                const started = this.start(this.#currentRecord?.(id) ?? record, cwd, { why: 'provider-reload' });
                if (!started.ok) return;
                // The new session has had no turn of its own: the plan keepalive weighs it (Tynn #754).
                this.#onTurnEnd?.(id, 'restarted');
                await this.deliverOwed(id);
            })().catch(() => { /* what waited stays owed: the chat offers Send all now */ }).finally(() => { again?.over(); });
        }, 0);
    }

    /**
     * AN OVERLOADED AGENT THAT EXITED DURING THE WAIT (Tynn #1060; prism-acp 0.48.0 answers such a retry `session_exited`,
     * "reload with session/load"). Genie drives the driver in-process, so its reload is this: the old run is ended, the
     * agent starts again on the same conversation (the record's thread), and the prompt the overload failed is sent to the
     * new run, once — not written again as a message. A start refused leaves it unsent, and the chat says so.
     */
    #restartToResend(record: AgentRecord, cwd: string, failed: OverloadedPrompt): void {
        const id = record.id;
        const old = this.#running.get(id)?.session;
        let again: AgainTry | undefined;
        setTimeout(() => {
            void (async () => {
                if (old === undefined || this.#running.get(id)?.session !== old) return;
                const resend = { prompt: failed, kept: false };
                this.stop(id, { graceful: false, again: true, failed: resend });
                again = this.againTry(id);
                const verdict = await this.ended(id);
                if (verdict && !verdict.verified && verdict.survivors.length > 0) return;
                await this.#readingLeft(record.provider);
                if (!again.wanted()) return;
                const started = this.start(this.#currentRecord?.(id) ?? record, cwd, { why: 'overload-reload' });
                if (!started.ok) return;
                // An update came in between: it is kept, and handed over with the rest after it. Or a Stop did, and then Start: with the rest now.
                if (resend.kept) { if (!this.#endedReady.has(id)) await this.deliverOwed(id); return; }
                this.#onTurnEnd?.(id, 'restarted');
                const session = this.#running.get(id)?.session;
                if (!session?.running) return;
                session.redeliver(failed.id ?? randomUUID(), failed.text, failed.by, failed.sent, {}, { unwritten: true });
                session.notice('The provider was busy and this agent had exited, so Genie started it again on the same conversation and sent the last message again.', { whole: true });
                this.#emit(id);
            })().catch(() => { /* the failed prompt is not sent; the person sends it again */ }).finally(() => { again?.over(); });
        }, 0);
    }

    /**
     * Stop means stop.
     *
     * The session kills the driver and reaps its own subtree. The slot frees here, which is
     * what makes the count honest — the previous build returned `ok: true` while leaving the
     * provider alive, so the owner had agents they could not stop AND a capacity figure that
     * never came back down.
     */
    stop(agentId: AgentId, options: { graceful?: boolean; /** Kill first, look afterwards. */ now?: boolean; /** Genie ends: nothing is looked up or written behind it. */ ending?: boolean; /** For the update it is ready for (`endForShutdown`). */ ready?: boolean;
        /** Whoever stops it starts it again (`#startsAgain`). */ again?: boolean; /** For a new tool setting, over which the driver may have ended it in a turn. */ setting?: boolean; failed?: { readonly prompt: OverloadedPrompt; kept: boolean } } = {}): boolean {
        const entry = this.#running.get(agentId);
        const between = entry || options.again === true ? undefined : this.#startsAgain.get(agentId);
        if (entry || options.again !== true) this.#startsAgain.delete(agentId);
        // Restarted while it waits for the update: it comes back after it as it is, with what waits.
        else if (this.#shutdownPending && this.#endedReady.has(agentId)) return true;
        if (!entry) {
            const cutting = this.#cutting.delete(agentId);
            if (between) this.#stopBetween(agentId, between, cutting);
            // Both may hold: ended for a new setting, and an update began before its new run.
            const waited = this.#stopInWait(agentId), taken = !between && this.#takenOver(agentId);
            const left = options.again !== true && options.ending !== true && this.#endLeft(agentId);
            return waited || taken || (this.#waitingStarts?.stop(agentId) ?? false) || between !== undefined || left;
        }
        // Started again after an update that was called off, and stopped before it was handed what was kept.
        if (options.ending !== true && options.ready !== true && !(options.again === true && this.#shutdownPending) && !this.#moving.has(agentId) && this.#endedReady.delete(agentId)) void this.#keptBecomes(agentId, 'undelivered').catch(() => undefined);

        if (options.again === true) {
            const { session } = entry, move = this.#moving.has(agentId) ? this.#cutByMove.get(agentId) : undefined;
            this.#startsAgain.set(agentId, { tries: 0, taken: 0, accepts: entry.accepts, cut: move ? move.of.turnCut && !move.paused : (this.cutsTurn(agentId) && !session.limitIdle) || (options.setting === true && !session.running && (entry.startAgain?.cut ?? entry.midTurn === true)), failed: options.failed });
        }
        // A grace only for a provider that can end on its own, and never at quit or upgrade (`graceful: false`).
        const graceMs = options.graceful !== false && gracefulEndFor(entry.provider) ? this.#stopGraceMs : 0;
        this.#keepCutWork(agentId, entry);
        if (!this.#moving.has(agentId) && !this.#wayBack.has(agentId)) this.#commandAfterMove.delete(agentId);
        this.#neverBegan.delete(agentId);
        // Genie stops for an update or a quit, and starts it again: what waits here is carried, never "not delivered" (Tynn #1535). One that
        // somebody stops meanwhile does not come back, and what waited says that it was not sent (Tynn #1542).
        if (this.#shutdownPending && (options.ready === true || options.ending === true || options.again === true)) entry.session.carryToNextRun();
        const unread = entry.session.noteUnread(entry.provider, entry.startRecord?.threadId ?? null);
        entry.restartAsk?.done(false);
        for (const id of entry.session.waitingCommandIds) this.#commandsLeft.add(id);
        const ending = entry.session.stop('SIGTERM', { graceMs, now: options.now === true });
        this.#running.delete(agentId);
        // It was named as one that follows: it is not any more.
        if (entry.saidDoes !== undefined) this.#movesChanged();
        entry.holdLook?.cancel();
        // Its process is in its account's folder until the stop is over (`runningIn`).
        if (entry.launchedConfigDir !== undefined) this.#stoppingIn.set(agentId, { provider: entry.provider, dir: entry.launchedConfigDir });
        // Its last rows (a cancelled approval, the reply the exit closes) are still on their way to the thread.
        this.#stopped.add(entry.session);
        const done = (verdict: StopVerdict): void => {
            if (this.#ending.get(agentId) === ending) this.#ending.delete(agentId);
            this.#verdicts.set(agentId, verdict);
            if (!verdict.verified && verdict.commandsOnly !== true && verdict.survivors.length > 0) this.#leftovers.set(agentId, verdict.survivors);
            else { this.#leftovers.delete(agentId); this.#stoppingIn.delete(agentId); }
            this.#lifecycle?.ended(agentId, entry.run, verdict);
            /*
             * ITS LAST ROWS REACH THE WINDOW (Tynn #1089). The ledger of a stopped agent is its history, read once (`ledgerFor`),
             * and the window asks for it the moment the stop is announced — before the run's last rows (what it kept
             * "undelivered", a cancelled approval) are written. Read then, it stayed that way: the kept messages read as
             * queued, never "Not delivered" with Send all now. Read again once they are written, for a new run too.
             */
            void entry.session.settled().then(() => {
                if (this.#running.has(agentId)) { this.#readHistoryAgain(agentId); return; }
                this.#histories.delete(agentId);
                this.#emit(agentId);
            });
        };
        // Once it has ended. Genie ending has no time for it: its next start does it (`deliverOwed`).
        if (unread > 0 && options.ending !== true && !this.#shutdownPending) void this.#inOrder(agentId, async () => {
            await ending;
            const { rows } = await this.#inTime(async () => { await this.settled(agentId); return againWhenHeld(() => readPromptRows(this.#store(), agentId)); });
            await this.#settleUnread(agentId, rows);
        }).catch(() => { /* still written as open: the next hand-over looks again */ });
        // Known at once when no grace and no retry was needed (and then a start right after is not refused).
        const known = entry.session.stopVerdict;
        if (known) done(known);
        else {
            this.#ending.set(agentId, ending);
            void ending.then((v) => { done(v); this.#emit(agentId); });
        }
        if (this.#shutdownPending) this.#againAfterUpdate(agentId);
        this.#emit(agentId);
        return true;
    }

    /** Stop pressed again on one whose last stop left programs running (Tynn #1771): those are ended again, each only if it is still the same one. */
    #endLeft(agentId: AgentId): boolean {
        const left = this.#leftovers.get(agentId);
        if (!left || this.#ending.has(agentId)) return false;
        const tree = this.#processTree ?? systemProcessTree;
        const look = async (): Promise<readonly ProcessInfo[] | null> => (tree.read ? tree.read().catch(() => null) : tree.snapshot());
        const ending = (async (): Promise<StopVerdict> => {
            let still: readonly ProcessInfo[] = left;
            for (let attempt = 0; attempt < 4; attempt += 1) {
                const now = await look();
                if (now === null) break;
                still = stillRunning(left, now);
                if (still.length === 0) return { verified: true, ended: left.length };
                if (attempt === 3) break;
                if (tree.reap) await tree.reap(still, now); else tree.killTree(still, now);
                await new Promise((r) => setTimeout(r, 250));
            }
            return { verified: false, reason: `Still running after the stop: ${describeProcesses(still)}.`, survivors: still };
        })().catch((): StopVerdict => ({ verified: false, reason: 'They could not be ended.', survivors: left }));
        this.#ending.set(agentId, ending);
        this.#emit(agentId);
        void ending.then((verdict) => {
            this.#ending.delete(agentId);
            this.#verdicts.set(agentId, verdict);
            if (verdict.verified) { this.#leftovers.delete(agentId); this.#stoppingIn.delete(agentId); }
            else this.#leftovers.set(agentId, verdict.survivors);
            this.#emit(agentId);
        });
        return true;
    }

    /**
     * How the agent's last stop ended: waits for one still in its grace or verification. `null` when it was never
     * stopped here. Restart waits on this before it starts the next run (hosting plan 1.3).
     */
    ended(agentId: AgentId): Promise<StopVerdict | null> {
        return this.#ending.get(agentId) ?? Promise.resolve(this.#verdicts.get(agentId) ?? null);
    }

    /**
     * Resolves once every row this host's sessions have queued is in their threads — the running ones and the ones
     * stopped since, whose last rows are written AFTER the stop returns (see `AgentSession.settled`).
     *
     * A row is shown before it is written, so whatever removes or reads the store as finished — a test's teardown, a
     * quit — waits here first.
     *
     * A stopped session is forgotten only when its provider had EXITED (`exit` set) BEFORE this wait began — not merely
     * when it reads as not running. The exit handler is what writes the reply it closes, and `running` can read false
     * before that handler has run; an exit recorded before the wait had already queued its write, so the wait covered
     * it. One that exits during the wait stays, and the next `settled()` covers it. `of`: this agent's rows only.
     */
    async settled(of?: AgentId): Promise<void> {
        const sessions = [...[...this.#running.values()].map((e) => e.session), ...this.#stopped].filter((s) => of === undefined || s.agentId === of);
        const exited = sessions.filter((s) => this.#stopped.has(s) && s.exit !== null);
        await Promise.all(sessions.map((s) => s.settled()));
        for (const s of exited) this.#stopped.delete(s);
    }

    /**
     * WHAT A QUIT WAITS FOR after `stopAll()`: every stopped session's provider exit (each bounded by `exitWithinMs`),
     * then every row queued — `settled()`.
     *
     * `settled()` alone is not enough there. A stopped agent's reply is queued by its provider's EXIT, which arrives
     * after the stop returns; a wait that begins right after the stop has already looked, and the reply is lost with
     * the process. Measured in Electron on omarchy-test (2026-10-21): a thread write not awaited before the quit
     * proceeded reached the file 0 times in 20, and left the thread's lock file behind every time.
     *
     * And for what is still being decided about a stopped agent's messages (`#inOrder`, Tynn #1578): that is written after
     * the stop too, by no session, so `settled()` does not know of it. It may read a chat that does not answer: bounded the
     * same, and the next start decides it then.
     */
    async drained(exitWithinMs: number): Promise<void> {
        // Stops still reading, reaping or verifying (Genie's asynchronous tree, genie#1201): a quit before their kill would
        // leave the provider behind. Bounded by the caller's own wait.
        await Promise.all([...this.#ending.values()].map((e) => e.catch(() => undefined)));
        void this.#keepOwed();
        await Promise.all([this.#decidedWithin(exitWithinMs), ...[...this.#stopped].filter((s) => s.exit === null).map((s) => s.exitedWithin(exitWithinMs))]);
        await this.settled();
    }

    /**
     * WHAT A PROVIDER SWITCH CARRIES (Tynn story #380, core/carry-over.ts): the agent's recorded rows, read from THIS host's
     * own store once its writes have landed — the window never reads the thread log itself. The NEWEST rows, in order,
     * until either bound is reached: `limit` rows, or `maxBytes` of JSON, held to {@link HISTORY_ROWS_MAX_BYTES} whatever
     * the caller asks — one reply never puts megabytes on the engine link. `cut` says the byte bound left rows out. Tool
     * input and output and thinking are left out: the carry-over never uses them, and they are the bulk of a ledger.
     */
    async historyRows(agentId: AgentId, options: { limit: number; maxBytes: number }): Promise<{ rows: readonly { event: StreamEvent; at: number | null }[]; cut: boolean }> {
        // What was missed first, so a record that stopped is not taken for the recent chat (Tynn #1251). Bounded: the switch goes on without it.
        let late: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([this.putBack(agentId), new Promise<void>((done) => { late = setTimeout(done, PUT_BACK_WAIT_MS); })]);
        clearTimeout(late);
        await this.settled(agentId);
        const limit = Math.max(0, Math.min(HISTORY_LIMIT, Math.floor(options.limit)));
        const maxBytes = Math.max(0, Math.min(HISTORY_ROWS_MAX_BYTES, Math.floor(options.maxBytes)));
        const history = await readHistory(this.#store(), agentId, { limit });
        const slim = history.rows.flatMap((r): { event: StreamEvent; at: number | null }[] => {
            if (r.event.kind === 'think') return [];
            if (r.event.kind === 'tool') {
                const { rawInput: _input, output: _output, ...tool } = r.event;
                return [{ event: { ...tool, rawInput: null }, at: r.at }];
            }
            return [{ event: r.event, at: r.at }];
        });
        // Newest first, until the next row would pass the byte bound: `[` `]` and a comma between rows counted too.
        const kept: { event: StreamEvent; at: number | null }[] = [];
        let bytes = 2;
        for (let i = slim.length - 1; i >= 0; i -= 1) {
            const size = Buffer.byteLength(JSON.stringify(slim[i]), 'utf8') + (kept.length > 0 ? 1 : 0);
            if (bytes + size > maxBytes) return { rows: kept.reverse(), cut: true };
            bytes += size;
            kept.push(slim[i]!);
        }
        return { rows: kept.reverse(), cut: false };
    }

    /**
     * A TOOL ROW'S WHOLE OUTPUT, when a person opens the row (Tynn story #386). The row the window holds is a 16 KB
     * preview; the whole is the sidecar the session wrote beside the ledger, read here from this host's own store and
     * held to {@link TOOL_OUTPUT_MAX_BYTES}. A call with none kept (an older ledger's, or a store that keeps no files)
     * is a refusal with its reason.
     */
    async toolOutput(agentId: AgentId, toolCallId: string): Promise<ToolOutputReply> {
        await this.settled(agentId);
        const store = this.#store();
        if (!(store instanceof ThreadStore)) return { ok: false, reason: 'this agent’s history keeps no tool outputs' };
        try {
            const kept = await store.readToolOutput(threadKeyFor(agentId), toolCallId, TOOL_OUTPUT_MAX_BYTES);
            return kept === null ? { ok: false, reason: 'the whole output of this call was not kept' } : { ok: true, ...kept };
        } catch (error) {
            return { ok: false, reason: `the output file could not be read (${error instanceof Error ? error.message : String(error)})` };
        }
    }

    /**
     * ONE IMAGE A THREAD KEPT (Tynn #642): what a sent message's pill shows, read from this host's own store beside the
     * agent's ledger when the pill asks. An id this host did not make, or one no longer kept (the thread's bounds let the
     * oldest go), is a refusal with its reason.
     */
    async attachment(agentId: AgentId, attachmentId: string): Promise<AttachmentReply> {
        await this.settled(agentId);
        const store = this.#store();
        if (!(store instanceof ThreadStore)) return { ok: false, reason: 'this agent’s history keeps no images' };
        try {
            const kept = await store.readAttachment(threadKeyFor(agentId), attachmentId);
            return kept === null ? { ok: false, reason: 'this image is no longer kept' } : { ok: true, ...kept };
        } catch (error) {
            return { ok: false, reason: `the image could not be read (${error instanceof Error ? error.message : String(error)})` };
        }
    }

    /**
     * THE MESSAGES BEFORE THE LEDGER (Tynn #1252): the ledger is the newest rows, bounded, and tool rows and notices can be
     * nearly all of them. A page of what the chat shows from before `ask.before`, read from this host's own store when a chat
     * asks; the rows of the run now going are left out, they are live. Never waits for the writes still landing: they are
     * newer than anything asked for here, and a busy agent always has some. Before a ROW (a phone, Tynn #1254): the ledger
     * held here first, then the log.
     */
    async olderMessages(agentId: AgentId, asked: unknown): Promise<OlderReply> {
        const ask = olderAsk(asked);
        if (ask === null) return { ok: false, reason: 'olderMessages names where to read before' };
        try {
            const run = this.#running.get(agentId)?.runId;
            const held = typeof ask.before === 'string' ? readLedgerBefore(this.ledgerFor(agentId), ask) : undefined;
            if (held === null) return { ok: false, reason: 'the conversation moved on meanwhile' };
            // What the ledger still held is a page of its own; with nothing for the chat in it, the log's comes in the same answer.
            if (held && (typeof held.before !== 'number' || held.rows.some((r) => r.event.kind !== 'earlier'))) return { ok: true, rows: held.rows, before: held.before };
            const page = await readMessagesBefore(this.#store(), agentId, held ? { ...ask, before: held.before } : ask, run === undefined ? {} : { run });
            return { ok: true, rows: [...pageRows(agentId, page), ...(held?.rows ?? [])], before: page.before };
        } catch (error) {
            return { ok: false, reason: `the history could not be read (${error instanceof Error ? error.message : String(error)})` };
        }
    }

    #loadedFor(agentId: AgentId, before: number | null): boolean {
        const kept = this.#histories.get(agentId);
        return kept !== undefined && kept !== 'loading' && kept.before === before;
    }

    /** Reads what was recorded before this run. Of two reads on their way the later one counts. */
    #loadHistory(agentId: AgentId, entry: Running | undefined, before: number | null): void {
        const read = (this.#historyReads.get(agentId) ?? 0) + 1;
        this.#historyReads.set(agentId, read);
        void readHistory(this.#store(), agentId, { ...(before !== null ? { before } : {}), ...(entry ? { run: entry.runId } : {}), limit: HISTORY_LIMIT })
            .then((h) => {
                if (this.#historyReads.get(agentId) !== read) return;
                // NUMBERED as a person reads them (core/turn-numbers.ts): 1, 2, 3 … on from the turns the window cut off.
                const rows = numberTurns([
                    ...(h.earlier > 0 ? [{ id: `${agentId}:earlier`, event: { kind: 'earlier' as const, count: h.earlier, turns: h.earlierTurns }, at: null }] : []),
                    ...h.rows.map((r) => ({ id: `${agentId}:h${r.position}`, event: r.event, at: r.at })),
                ]);
                this.#histories.set(agentId, { before, rows, turns: lastNumberedTurn(rows) });
                this.#emit(agentId);
            })
            // Announced too (Tynn #659): a window waiting on the read must hear it is over, or it waits for good. And SAID
            // (Tynn #1252): an empty ledger read as "nothing was recorded", and the chat showed its mail cards alone.
            .catch(() => { if (this.#historyReads.get(agentId) !== read || this.#loadedFor(agentId, before)) return; this.#histories.set(agentId, { before, rows: [{ id: `${agentId}:earlier`, event: { kind: 'earlier', count: 0, turns: 0 }, at: null }], turns: 0 }); this.#emit(agentId); });
    }

    /**
     * THE LAST ROWS OF THE RUN BEFORE ARE WRITTEN NOW (Tynn #1248). A window that asked as the new run began read the record without
     * them, and that reading stood for the whole run: the chat never said "Restarting on". What is shown stays until the new one is in.
     */
    #readHistoryAgain(agentId: AgentId): void {
        const entry = this.#running.get(agentId);
        if (entry && (this.#histories.get(agentId) === 'loading' || this.#loadedFor(agentId, entry.startedAt))) this.#loadHistory(agentId, entry, entry.startedAt);
    }

    /**
     * WHAT THE AGENT VIEW AND THE CHAT SHOW: the agent's recorded history, then this run. Claude resumes a conversation
     * without replaying it, so this run alone showed one turn of an agent holding 740k tokens of context (the owner,
     * beta.21) — and a stopped agent showed nothing at all. The history is read from the thread the session writes,
     * once per run, and announced when it lands; until then this run's rows stand alone.
     */
    ledgerFor(agentId: AgentId): readonly TimedEvent[] {
        const entry = this.#running.get(agentId);
        const before = entry ? entry.startedAt : null;
        void this.putBack(agentId);
        // Not in the middle of a turn: what waits for its reply reads on from a place in these rows.
        if (this.#reread.has(agentId) && this.#histories.get(agentId) !== 'loading' && entry?.session.inTurn !== true) { this.#reread.delete(agentId); this.#histories.delete(agentId); }
        const cached = this.#histories.get(agentId);
        if (cached === undefined || (cached !== 'loading' && cached.before !== before)) {
            this.#histories.set(agentId, 'loading');
            this.#loadHistory(agentId, entry, before);
        }
        const loaded = cached !== undefined && cached !== 'loading' && cached.before === before ? cached : null;
        // Built ONCE per run (`#standInFor`), so serving it costs nothing per event: built per call, it walked the whole
        // ledger three times a read (test/agent-stream-perf.test.ts: 359,502 old rows read per event at 60k rows).
        if (loaded) this.#standIns.delete(agentId);
        const history = loaded ? loaded.rows : this.#standInFor(agentId, entry, before);
        if (!entry) { this.#lastShown.set(agentId, history); return history; }
        /*
         * SERVED FROM WHAT IS KEPT (the owner, 2026-10-20: the window lagged seconds behind a busy agent): built again only
         * when a row changed, from rows that keep their identity while unchanged — which is what lets main send the window
         * only the rows that changed (core/agent-push-wire.ts).
         */
        if (entry.ledger !== null && entry.ledger.history === loaded) return entry.ledger.rows;
        // Where this run begins: said once, when there is something before it to tell it from — recorded rows, or a
        // conversation the provider resumed (which it remembers even when Genie recorded none of it).
        // A move to the active account (Tynn #1011) says nothing: it is the same conversation, and its
        // chat says the move itself (Tynn #1248).
        const quiet = entry.marker.event.kind === 'run' && entry.marker.event.quiet === true;
        const marker: TimedEvent[] = !quiet && (history.length > 0 || entry.resumed) ? [entry.marker] : [];
        // This run's turns number on from the history's — once it is read; until then they keep the session's own numbers.
        let run: readonly TimedEvent[] = entry.rows;
        if (loaded) {
            if (entry.numbered === null || entry.numbered.base !== loaded.turns) {
                const state = { n: loaded.turns };
                entry.numbered = { base: loaded.turns, rows: entry.rows.map((r) => numberRow(r, state)), n: 0 };
                entry.numbered.n = state.n;
            }
            run = entry.numbered.rows;
        }
        const rows = [...history, ...marker, ...run];
        entry.ledger = { history: loaded, rows };
        this.#lastShown.set(agentId, rows);
        return rows;
    }

    /**
     * WHETHER THE LEDGER IS STILL WAITING ON ITS HISTORY (Tynn #659): the recorded history is being read and no rows already
     * shown stand in for it (#647), so what `ledgerFor` answers is not yet the agent's conversation — a window draws it as
     * loading, never as a chat of mail rows alone. Never asked, or read: not pending.
     */
    historyPending(agentId: AgentId): boolean {
        if (this.#histories.get(agentId) !== 'loading') return false;
        return (this.#standIns.get(agentId)?.rows.length ?? 0) === 0;
    }

    /**
     * The history to show while the real one is read (Tynn #647), built once for the run it stands in for (`before`) and
     * then served as it is: the ledger built over it is grown in place, so it is never walked again per event.
     */
    #standInFor(agentId: AgentId, entry: Running | undefined, before: number | null): readonly TimedEvent[] {
        const kept = this.#standIns.get(agentId);
        if (kept && kept.before === before) return kept.rows;
        const rows = this.#standIn(agentId, entry);
        this.#standIns.set(agentId, { before, rows });
        return rows;
    }

    /**
     * What this agent's ledger last showed, without this run's own rows and its marker (they follow it). Nothing shown yet →
     * nothing.
     */
    #standIn(agentId: AgentId, entry: Running | undefined): readonly TimedEvent[] {
        const shown = this.#lastShown.get(agentId);
        if (!shown) return NO_ROWS;
        if (!entry) return shown;
        const mine = new Set<TimedEvent>(entry.rows);
        if (entry.numbered) for (const r of entry.numbered.rows) mine.add(r);
        // A previous run's own rows were numbered from 0 (`<agent>:<n>`) as this run's are and will be. Built once, the
        // stand-in cannot see the ids this run has not made yet, so EVERY such row is renamed for this run, not only one
        // colliding now: no two rows of one ledger share an id as the run grows. The same object each time it is built
        // for this run, so the window is not sent it again.
        const prefix = `${agentId}:`;
        const runRow = (id: string) => id.startsWith(prefix) && /^\d+$/.test(id.slice(prefix.length));
        return shown.filter((r) => !mine.has(r) && r.id !== entry.marker.id).map((r) => {
            if (!runRow(r.id)) return r;
            const id = `${r.id}~before-run-${entry.run}`;
            let renamed = this.#renamedRows.get(r);
            if (!renamed || renamed.id !== id) { renamed = { ...r, id }; this.#renamedRows.set(r, renamed); }
            return renamed;
        });
    }

    /**
     * AN AGENT DELETED OR UNMOUNTED (Tynn #647 review): what its ledger last showed goes with it, so nothing of it stands in
     * again (and nothing of it is kept for the life of the host).
     */
    forgetShown(agentId: AgentId): void {
        this.#lastShown.delete(agentId);
        this.#standIns.delete(agentId);
    }

    /** THIS RUN's ledger only (what the doctor channel and file attribution read). Empty for one not running. */
    rowsFor(agentId: AgentId): readonly TimedEvent[] {
        return this.#running.get(agentId)?.rows ?? [];
    }

    /**
     * What the registry reads. `null` for an agent with no live session.
     *
     * Every field Genie has not been told is `null` here, and that is the last place the rule
     * can be lost: a `?? 0` in this method would turn "we have not heard" into "we looked and
     * it was none" for every row on the Dashboard at once.
     */
    /** The running agent's own model state (no extra process), or `null`: not running here, or its driver cannot say. */
    modelState(agentId: AgentId): Promise<SessionModelState> | null {
        return this.#running.get(agentId)?.session.modelState() ?? null;
    }

    /** Whether `modelState` / `switchModel` would answer (not `null`), read without asking the provider. */
    modelCaps(agentId: AgentId): { readonly state: boolean; readonly switch: boolean } {
        const session = this.#running.get(agentId)?.session;
        return { state: session?.canSayModels ?? false, switch: session?.canSwitchModel ?? false };
    }

    /** Switch the running agent's model without a restart, or `null`: not running here, or its driver cannot. */
    switchModel(agentId: AgentId, modelId: string): Promise<void> | null {
        return this.#running.get(agentId)?.session.switchModel(modelId) ?? null;
    }

    /**
     * Is it running, and since when: all the Deck asks of every asker on every refresh. Never the Dashboard's comms cell
     * (beta.59: `probe` scanned up to 2000 mails per Deck item, 1-2 s window-main stalls).
     */
    liveness(agentId: AgentId): EngineLiveness | null {
        const entry = this.#running.get(agentId);
        return entry ? { running: entry.session.running, startedAt: entry.startedAt } : null;
    }

    /** Its session for the list of who comes back after a stop of Genie's (shutdown-record.ts). */
    probeAtStop(agentId: AgentId): { readonly running: boolean; readonly turnState: string; readonly inTurn?: boolean | undefined } | null {
        // Between two runs it has none, or one that does not say whether its turn was cut. One the person stopped there is not among them.
        const again = this.#running.has(agentId) ? undefined : this.#startsAgain.get(agentId);
        if (again) return { running: false, turnState: 'idle', inTurn: again.cut };
        if (this.#waitsToGoOn(agentId)) return { running: false, turnState: 'idle', inTurn: this.#cutUntold(agentId) };
        const now = this.probe(agentId);
        // Its turn ends with the stop it was asked for, and is not gone on with.
        return now && this.#running.get(agentId)?.session.stopAskedByYou === true ? { ...now, inTurn: false } : now;
    }

    probe(agentId: AgentId): LiveSession | null {
        const entry = this.#running.get(agentId);
        const wayBack = this.#wayBack.get(agentId);
        if (wayBack) return wayBack;
        if (!entry) return this.#betweenRuns.get(agentId) ?? null;

        const { session, rows, startedAt, mcp } = entry;

        // The last usage report, if any. Not a running total we maintain — the provider's own
        // figure, or nothing. Every reading from the rows is KEPT as they arrive (core/live-readings.ts): a probe never
        // reads the ledger again.
        const { readings } = entry;
        const contextUsed: number | null = readings.usage?.used ?? null;
        const contextSize: number | null = readings.usage?.size ?? null;

        /*
         * A failure, with the provider's LAST WORDS attached when it said any.
         *
         * `recentStderr` is where a provider explains itself — `command not found`, a bad flag,
         * an expired login — and a reason of "the turn did not finish" with that text sitting
         * unread in memory is the difference between an actionable row and a shrug.
         */
        // The new account did not start it, and it is about to go back (Tynn #1248): it restarts, it is not broken.
        const goesBack = entry.sayRunning === true && entry.movedFrom !== undefined && (session.turnState === 'failed' || !session.running);
        const lastWords = session.recentStderr.at(-1);
        const failure =
            session.turnState === 'failed' && !goesBack
                ? {
                      reason:
                          session.failure ??
                          lastWords ??
                          'The turn did not finish, and the provider gave no reason.',
                      fixes: session.providerStop?.next === 'waits' ? [FRESH_FIX] : session.goesOn ? [] : ['Restart'],
                      // How the process ended, as node reported it — for the Process ended block.
                      exit: session.exit,
                      at: session.failedAt,
                      // Claude Code did not start (Tynn #1218): the card's cause, its words and how it ended.
                      ...startReasonOf(session),
                      ...(session.failedAtStart ? { atStart: true as const } : {}),
                      ...(session.failureNote === null ? {} : { note: session.failureNote }),
                  }
                : null;

        return {
            // The account it is really on, and where it moves (Tynn #1084).
            ...this.#accountView(entry),
            ...this.#activeOutOf(entry),
            // ITS OWN LOGIN'S limit (Tynn #1089): a run held on the spent account it is still in read the ACTIVE one's — open.
            limit: this.#limitOf(this.#runLogin(entry), entry.session.held),
            ...((refused) => ({ signedOut: entry.session.signedOut && refused === undefined, ...(refused ? { keyRefused: refused } : {}) }))(this.#keyRefused(entry)),
            // The turn its provider stopped, explained and counted (Tynn #859): the red stop line's words.
            providerStop: entry.session.providerStop,
            overloadRetry: entry.session.overloadRetry,
            // Its turn may have ended while what it started runs on: the header, the Dashboard and the chat say so.
            background: entry.background.count(rows),
            ...helpersOf(entry.helpers.view(session.running)),
            accountPaused: entry.session.accountPaused,
            // Its chat is not being saved (Tynn #1251): the chat says why, with the one button.
            notSaved: entry.session.notSaved,
            running: session.running,
            // A stricter tool setting ends it (Tynn #1192): the control says so before the press.
            ...(entry.unasked === true ? { asksNothing: true as const } : {}),
            turnState: session.turnState,
            // COOLING (core/session.ts COOLING_MS): derived here, once, so the window, the remote, the phone and a replica
            // of this probe all read the same status. Display only: `turnState` is `idle` while it is true.
            cooling: session.cooling,
            idleSince: session.idleSince,
            compactingSince: session.compactingSince,
            stoppedByYou: session.stoppedByYou,
            inTurn: session.inTurn,
            // Also while what waits for it cannot be read yet, because the run before is still writing (Tynn #1575).
            starting: session.starting || ((entry.handing ?? 0) > 0 && session.behindRunBefore && !session.inTurn),
            ...(this.#shutdownPending ? { waitsForUpdate: true as const } : {}),
            ...(entry.waitsForReading === true && !session.inTurn ? { waitsForReading: true as const } : {}),
            ...(entry.bring?.holds === true ? { bringsBack: true as const } : {}),
            startedAt,
            mcpServers: mcp,
            /*
             * The parked approval, straight from the session.
             *
             * Codex raises these for its approvals. Claude raises them only for an agent set to
             * `ask` — its shell commands, through prism-acp's `permissionPrompts` (0.10.0). Both
             * land here the same way, with nothing here to tell them apart.
             */
            pendingApproval: session.pendingApproval,
            parkedAt: session.parkedAt,
            failure,
            contextUsed,
            contextSize,
            // The Dashboard's Latest delivery (core/delivery.ts): its own commit, file, handoff or answer, newest first.
            lastDelivery: readings.delivery(rows, this.#clock()),
            ...commsFields(this.#comms?.(agentId, startedAt) ?? null),
            plan: readings.plan,
            planSteps: readings.planSteps,
            // The workspace dashboard's card (q_09d1f4a0): what started this turn, and the tool it is in now.
            ...(({ prompt, tool }) => ({ asked: prompt, tool }))(readings.turnNow()),
            // A HUNG CALL, A HUNG TURN (Tynn #855): the call it is in (command, start), the turn ended as stalled, the last event.
            call: session.runningCall,
            stalled: session.stalled,
            lastEventAt: session.lastEventAt,
            model: readings.model,
            extensions: session.extensions !== null && entry.notHere?.length ? { ...session.extensions, notHere: entry.notHere } : session.extensions,
            // Both, because each alone is a claim: the driver's declaration, and the driver this session actually holds.
            cancelTurn: entry.cancelDeclared && session.canCancelTurn,
            stopAsked: session.stopAsked,
            turnsEnded: session.turnsEndedThisRun,
            ...(goesBack ? BETWEEN_RUNS : {}),
        };
    }

    /** Turn count, for the Budget panel. `0` for an agent that has not run — a measured zero. */
    /** The provider's recent stderr, oldest first — what the process-ended block shows. Empty for one that is not running. */
    recentStderrFor(agentId: AgentId): readonly string[] {
        return this.#running.get(agentId)?.session.recentStderr ?? [];
    }

    turnsFor(agentId: AgentId): number {
        return this.#running.get(agentId)?.session.turns ?? 0;
    }

    /** Turns ended in this run only (doctor-mcp `askAndWait`); `turnsFor` numbers on from the recorded history. */
    turnsEndedThisRun(agentId: AgentId): number {
        return this.#running.get(agentId)?.session.turnsEndedThisRun ?? 0;
    }

    /**
     * Stop everything, at once (quit, upgrade): no grace, so the kill and the reap have run when this returns.
     */
    stopAll(onLeft?: (left: number) => void): Promise<void> {
        // One that is between two runs is not started again; what the provider was too busy for is kept for its next run.
        this.#cutting.clear();
        for (const [id, again] of this.#startsAgain) {
            again.stopped ??= { cutting: false, kept: new Set() };
            if (again.failed && !again.failed.kept) { again.failed.kept = true; this.#keepFailed(id, again.failed.prompt); }
        }
        for (const id of [...this.#betweenStarts.keys()]) this.#takeBetween(id);
        this.#waitingStarts?.stopAll();
        const ids = [...this.#running.keys()];
        for (const id of ids) this.stop(id, { graceful: false, ending: true });
        /*
         * WHEN THEY HAVE ENDED (genie#1201). With Genie's asynchronous process tree a stop's reap and verification finish
         * after this returns — off main, so the window keeps answering — and restart-to-install says how many are still
         * stopping and waits for them. `onLeft` counts down as each verdict lands; already-known verdicts count at once.
         */
        let left = ids.filter((id) => this.#ending.has(id)).length;
        onLeft?.(left);
        return Promise.all(ids.map((id) => {
            const ending = this.#ending.get(id);
            return ending ? ending.then(() => { left -= 1; onLeft?.(left); }, () => { left -= 1; onLeft?.(left); }) : Promise.resolve();
        })).then(() => {});
    }

    /** Its helpers may have changed (Tynn #1426): what is kept of them is kept, and one timer stands for the next end to tell. */
    #helpersMoved(agentId: AgentId, entry: Running): void {
        const memos = entry.helpers.takeMemo();
        if (memos !== null) void this.#helperLinks?.save(agentId, memos);
        // Not before it is known what of theirs is started again (Tynn #1119).
        const at = entry.readingCut === undefined ? entry.helpers.nextDue() : null;
        if (at === (entry.helpersDue?.at ?? null)) return;
        entry.helpersDue?.cancel();
        entry.helpersDue = at === null ? undefined : { at, cancel: this.#schedule(at - this.#clock(), () => { entry.helpersDue = undefined; this.#tellHelpers(agentId, entry); }) };
    }

    /** The ends that stood, each told once. One whose agent does not run is kept for its next run. */
    #tellHelpers(agentId: AgentId, entry: Running): void {
        if (this.#running.get(agentId) !== entry || !entry.session.running) return;
        const ends = entry.helpers.settle(this.#clock());
        // Kept as told before it is said: stopped between the two, it is not said again.
        this.#helpersMoved(agentId, entry);
        for (const end of ends) entry.session.notice(helperEndWords(end), { level: 'info', helper: end });
        this.#emit(agentId);
    }

    #emit(agentId: AgentId): void {
        for (const listener of this.#listeners) listener(agentId);
    }
}

/**
 * A row was appended: the readings and the numbered rows take it, and so does the ledger last served — GROWN IN PLACE,
 * not rebuilt (measured 2026-10-21: rebuilding 60k rows per change was 1.32 ms of an event's 1.18–2.12). The push reads
 * what changed from the length and last row it held (core/agent-push-wire.ts `rowsPatch`).
 */
function rowAdded(entry: Running): void {
    const index = entry.rows.length - 1;
    entry.readings.added(entry.rows, index);
    entry.background.changed(entry.rows[index]!.event);
    entry.holding.changed(entry.rows[index]!.event);
    if (entry.numbered !== null) {
        const state = { n: entry.numbered.n };
        entry.numbered.rows.push(numberRow(entry.rows[index]!, state));
        entry.numbered.n = state.n;
    }
    if (entry.ledger === null) return;
    // Built over the numbered rows once the history was read (`ledgerFor`); over this run's own until then.
    if (entry.ledger.history !== null && entry.numbered === null) { entry.ledger = null; return; }
    entry.ledger.rows.push(entry.ledger.history !== null ? entry.numbered!.rows[index]! : entry.rows[index]!);
}

/** The newest row was replaced (a reply or a thought grew): `before` is the event it held. */
function rowReplaced(entry: Running, before: StreamEvent): void {
    const index = entry.rows.length - 1;
    const row = entry.rows[index]!;
    entry.readings.replaced(entry.rows, index, before);
    entry.background.changed(before);
    entry.background.changed(entry.rows[index]!.event);
    entry.holding.changed(entry.rows[index]!.event);
    if (entry.numbered !== null) {
        // Only a turn, a stop or the earlier-rows marker carries or sets a number (core/turn-numbers.ts `numberRow`): a row
        // that was none of them and is none of them now (a reply growing, a tool call completing) keeps every number
        // where it was. Anything else is numbered again from the start — once per tool update over a 60k-row ledger was
        // most of what an event still cost (test/agent-stream-perf.test.ts).
        const numbers = (k: StreamEvent['kind']) => k === 'turn' || k === 'stopped' || k === 'earlier';
        const plain = !numbers(row.event.kind) && !numbers(before.kind);
        if (plain) entry.numbered.rows[index] = row;
        else entry.numbered = null;
    }
    if (entry.ledger === null) return;
    // Renumbered from the start: the ledger is built again. Otherwise its newest row is this one (only the newest is ever
    // replaced, which is what lets the push find the change without comparing the rows).
    if (entry.ledger.history !== null && entry.numbered === null) { entry.ledger = null; return; }
    entry.ledger.rows[entry.ledger.rows.length - 1] = row;
}

/** The session's list of helpers; absent while there are none, so nothing is claimed for a provider that reports none. */
function helpersOf(view: readonly HelperView[]): Pick<LiveSession, 'helpers'> {
    return view.length === 0 ? {} : { helpers: view };
}

/** A measured comms reading as the row fields; `null` (not measured) leaves all three `null`, never `0`. */
/** An agent's liveness, as the engine knows it: whether its session runs, and when that session started. */
export interface EngineLiveness {
    readonly running: boolean;
    readonly startedAt: number | null;
}

export function commsFields(c: Comms | null): { collaborators: number | null; commsAgeSeconds: number | null; links: Comms['links'] | null } {
    return { collaborators: c?.collaborators ?? null, commsAgeSeconds: c?.commsAgeSeconds ?? null, links: c?.links ?? null };
}

