import { canBeLeftOut, fromAccount, QUIT_BEFORE_ANSWER, startFailureWords, type DriverStartFailure, type GuardReport } from './plugin-guard.js';
import { providerName } from './provider-health.js';

/**
 * CLAUDE CODE QUIT AS IT STARTED (Tynn #1218). Its process ended before it answered Genie's first request. The driver says
 * so in its own words ("Claude exited before permission-hook initialization completed"), which name no cause and are never
 * shown. The cause is in what Claude Code wrote on stderr and in how it ended: this file makes one card of the two.
 *
 * A cause is known ONLY by a text Claude Code really writes, read in its published packages (2.0.10, 2.1.357). Anything else is shown as
 * Claude Code said it, with Try again. Nothing here is guessed.
 */
export type StartCause = 'too-old' | 'signed-out' | 'no-conversation' | 'settings' | 'unknown';
/** What the card's one button does. */
export type StartFix = 'update' | 'sign-in' | 'new-conversation' | 'repair' | 'switch-off' | 'retry' | `install-${InstallableCli}` | `repair-${InstallableCli}`;
/** The CLIs Genie can install, by their Toolchain names. */
export type InstallableCli = 'claude-code' | 'codex';

export interface StartFailure {
    readonly cause: StartCause;
    /** Genie's own sentence. */
    readonly words: string;
    /** Claude Code's last lines, with secrets taken out; empty = it said nothing. Untrusted text: shown only as a quote. */
    readonly said: readonly string[];
    /** `exit code 1`, `ended by SIGKILL`; `null` when Genie ended it, or nothing was reported. */
    readonly ended: string | null;
    /** The CLI that is not installed, which the button then installs. Beside `cause`, which an older window must know. */
    readonly install?: InstallableCli;
    /** Its own .claude.json is damaged: the button repairs it, after a yes (Tynn #1226). Beside `cause`, as `install` is. */
    readonly repair?: 'claude-config';
    /** A damaged entry of the workspace's .codex/config.toml: the button switches it off, after a yes (Tynn #1246). An older window offers Try again. */
    readonly switchOff?: 'codex-entry';
    /** A Claude plugin ended it (Tynn #1541): the next start leaves that out. An older window offers Try again, which does the same. */
    readonly without?: 'plugin';
    /** The CLI that is there and does not run at all: the button repairs it as the Toolchain page does (Tynn #1525). An older window offers Try again. */
    readonly broken?: InstallableCli;
}

/** What is said when an agent's private connections could not be made ready; what went wrong is never repeated (it can hold a key). */
export const PREPARATION_FAILED = 'The agent could not prepare its private MCP connection. Restart to try again.';

/**
 * THE CLI COULD NOT BE STARTED, in the words that reach a session: the driver's own on Linux and macOS; on Windows, where the
 * driver throws, Genie's sentence for any failure of the preparation. None of them says why: Genie looks for the file itself.
 */
export const LAUNCH_FAILED = new RegExp(`^(?:failed to spawn\\b|Codex app-server startup failed\\b|${PREPARATION_FAILED.replaceAll('.', '[.]')}$)`);

const CLI_PROVIDER: Readonly<Record<InstallableCli, string>> = { 'claude-code': 'claude', codex: 'codex' };

/** The card of an agent started where its CLI is not there. */
export function cliNotInstalled(tool: InstallableCli): StartFailure {
    return { cause: 'unknown', words: `${providerName(CLI_PROVIDER[tool])} is not installed on this computer, so the agent did not start.`, said: [], ended: null, install: tool };
}

/** The CLI of a provider that Genie can install and repair, or `null`. */
export const cliOf = (provider: string): InstallableCli | null => (Object.keys(CLI_PROVIDER) as InstallableCli[]).find((tool) => CLI_PROVIDER[tool] === provider) ?? null;

/** The card of an agent whose CLI is there and does not run at all (Tynn #1525), in the words of the check that ran it. */
export function cliDoesNotRun(tool: InstallableCli, words: string): StartFailure {
    const told = shownLine(words);
    return { cause: 'unknown', words: /[.!?]$/.test(told) ? told : `${told}.`, said: [], ended: null, broken: tool };
}

/** A start that failed and nothing known explains: the CLI itself may be what does not run, which only a check of it can tell. */
export const startUnexplained = (failure: string | null, card: StartFailure | null): boolean => (card === null ? failure !== null && LAUNCH_FAILED.test(failure)
    : card.cause === 'unknown' && card.install === undefined && card.repair === undefined && card.switchOff === undefined && card.without === undefined && card.broken === undefined);

/** What is said until its last lines are read, a moment later. */
export const QUIT_AT_START = 'Claude Code quit as it started.';

/** The driver's words for it become Genie's; any other problem is kept as it is. */
export function startProblemWords(problem: string): string {
    return QUIT_BEFORE_ANSWER.test(problem) ? QUIT_AT_START : problem;
}

/** The card of a start the driver itself ended, and says why (prism-acp 0.51.0). How the process ended says nothing then. */
export function refusedStart(failure: DriverStartFailure | undefined, problem: string): StartFailure | null {
    const words = startFailureWords(failure, problem);
    return words === null ? null : { cause: failure?.code === 'unsupported_version' ? 'too-old' : 'unknown', words, said: [], ended: null };
}

/** The card of a session the driver ended over a plugin (Tynn #1541). One of the claude.ai account's is let in by a new start, which reads that folder again. */
export function endedOverPlugin(report: GuardReport | null): StartFailure | null {
    if (report?.kind !== 'ended' || report.plugin === undefined) return null;
    const { words, plugin } = report;
    return { cause: 'unknown', words, said: [], ended: null, ...(plugin !== null && canBeLeftOut(plugin.source) && !fromAccount(plugin.source) ? { without: 'plugin' as const } : {}) };
}

/**
 * What Claude Code can say, finer than {@link StartCause}: that one goes to windows and phones of an older Genie, which know no
 * other value. A new reason is sent as the cause with the same button, and tells its own sentence (Tynn #1226).
 */
type Reason = Exclude<StartCause, 'unknown'> | 'config-damaged' | 'conversation-id' | 'mcp-server' | 'mcp-list';

/** Its own .claude.json only (Tynn #1226): a file of any other name is not the one the repair puts right. Up to the file's name. */
const CONFIG_FILE = /^(?:Claude configuration file at .+[\\/]\.claude\.json is corrupted|Configuration error in .+[\\/]\.claude\.json)(?=: |$)/;
/** What it says about that file which quotes nothing out of it. */
const CONFIG_KEPT = /^(?:The corrupted file has (?:already )?been backed up\b|No backup of this file was found\.$|A backup file exists at: )/;

/** In this order: a damaged settings file is behind whatever else is said, and a signed-out Claude Code asked for a conversation says both. */
const REASONS: ReadonlyArray<readonly [Reason, RegExp]> = [
    ['config-damaged', CONFIG_FILE],
    ['signed-out', /^Not logged in\b|\bPlease run \/login\b/],
    ['no-conversation', /^No conversation found (?:with session ID\b|to continue\b)/],
    ['conversation-id', /^Error: --resume requires a valid session ID\b/],
    ['too-old', /^error: unknown option '|^It looks like your version of Claude Code \(.+\) needs an update/],
    ['settings', /^Error processing (?:--)?settings: |^Error: (?:Settings file (?:not found|exceeds)|Invalid JSON provided to --settings)/],
    // Measured: 2.0.10 and 2.1.100 quit on a server they do not accept; from 2.1.294 on it starts without it.
    ['mcp-server', /: Does not adhere to MCP server configuration schema\b/],
    // Genie's own list (`--mcp-config`), written anew for every start. A project's .mcp.json is not read this way.
    ['mcp-list', /^Error: Invalid MCP configuration:/],
];

const WORDS: Readonly<Record<Reason | 'unknown', string>> = {
    'too-old': 'This Claude Code is too old for Genie: it does not know an option Genie starts it with.',
    'signed-out': 'Claude Code is signed out, so it did not start.',
    'no-conversation': 'Claude Code could not find this chat on this computer, so it did not start.',
    settings: 'Claude Code refused a settings file, so it did not start.',
    'config-damaged': 'Claude Code’s own settings file, .claude.json, is damaged, so it did not start.',
    'conversation-id': 'This chat has an id Claude Code does not accept, so it did not start.',
    'mcp-server': 'This Claude Code is too old for an MCP server this agent uses, so it did not start.',
    'mcp-list': 'Claude Code could not read the list of MCP servers Genie wrote for this start. Genie writes a new one each time.',
    unknown: QUIT_AT_START,
};

/** What each is sent as: the cause whose button puts it right. */
const SENT_AS: Readonly<Record<Reason, StartCause>> = {
    'too-old': 'too-old', 'signed-out': 'signed-out', 'no-conversation': 'no-conversation', settings: 'settings',
    'config-damaged': 'unknown', 'conversation-id': 'no-conversation', 'mcp-server': 'too-old', 'mcp-list': 'unknown',
};

export const START_FIXES: Readonly<Record<StartCause, { readonly fix: StartFix; readonly label: string; readonly busy: string }>> = {
    'too-old': { fix: 'update', label: 'Update Claude Code', busy: 'Updating…' },
    'signed-out': { fix: 'sign-in', label: 'Sign in again', busy: 'Opening…' },
    'no-conversation': { fix: 'new-conversation', label: 'Start a new conversation', busy: 'Starting…' },
    settings: { fix: 'retry', label: 'Try again', busy: 'Starting…' },
    unknown: { fix: 'retry', label: 'Try again', busy: 'Starting…' },
};

/** The card's one button. */
export function startFixOf(failure: StartFailure): { readonly fix: StartFix; readonly label: string; readonly busy: string } {
    if (failure.install !== undefined) return { fix: `install-${failure.install}`, label: `Install ${providerName(CLI_PROVIDER[failure.install])}`, busy: 'Installing…' };
    if (failure.broken !== undefined) return { fix: `repair-${failure.broken}`, label: `Repair ${providerName(CLI_PROVIDER[failure.broken])}`, busy: 'Repairing…' };
    if (failure.switchOff !== undefined) return { fix: 'switch-off', label: 'Start without the damaged entry', busy: 'Looking…' };
    if (failure.without !== undefined) return { fix: 'retry', label: 'Start without this plugin', busy: 'Starting…' };
    return failure.repair !== undefined ? { fix: 'repair', label: 'Repair it', busy: 'Looking…' } : START_FIXES[failure.cause];
}

const LINES = 8;
const LINE_CHARS = 300;
/** A crash can print a whole bundled file as one line: no more of it is read. */
const LINE_READ = 4000;
const OUT = '[hidden]';

const ESCAPES = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[ -/]*[@-~]`, 'g');
/** Control characters but the tab, and the ones that hide or turn text around. */
const UNSEEN = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;

/**
 * SECRETS IN WHAT IT SAID. The driver takes out only the API key it handed over itself. Claude Code also reads MCP servers
 * with their headers, settings with an `env`, proxies with a password, and its own login, and an error can quote any of them.
 */
const SECRETS: ReadonlyArray<readonly [RegExp, string]> = [
    [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, `$1 ${OUT}`],
    [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{8,}/g, OUT],
    [/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?/g, OUT],
    [/\b(?:gh[pousr]_|github_pat_|glpat-|xox[abprs]-|dop_v1_|vcp_)[A-Za-z0-9_-]{8,}/g, OUT],
    [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, OUT],
    // https://name:password@host
    [/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, `$1${OUT}@`],
    // token=…, "apiKey": "…", X-Api-Key: …, ANTHROPIC_AUTH_TOKEN=…
    [/((?:token|secret|password|passwd|passphrase|api[-_]?key|access[-_]?key|private[-_]?key|credentials?|authorization|cookie)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|(?!Bearer\b|Basic\b)[^\s,;&"'}]+)/gi, `$1${OUT}`],
    [/\b[A-Fa-f0-9]{32,}\b/g, OUT],
    // Any other long run of letters of both cases and digits: a key, never a word or a path.
    [/\b(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*[0-9])[A-Za-z0-9_-]{36,}/g, OUT],
];

/**
 * ITS .claude.json IS NEVER QUOTED. After the file's name comes the JSON reader's own message, which can hold a piece of the file,
 * and that is the person's: accounts, projects and servers with their keys. The line is cut before it.
 */
export const withoutConfigText = (line: string): string => CONFIG_FILE.exec(line.slice(0, LINE_READ).replace(ESCAPES, '').trim())?.[0] ?? line;

/** One line of a provider's stderr as it may be shown: plain text, no secrets, not longer than a line. */
export function shownLine(line: string): string {
    let out = line.slice(0, LINE_READ).replace(ESCAPES, '').replace(UNSEEN, '').trimEnd();
    for (const [pattern, put] of SECRETS) out = out.replace(pattern, put);
    return out.length > LINE_CHARS ? `${out.slice(0, LINE_CHARS - 1)}…` : out;
}

const endedWords = (code: number | null, signal: string | null): string | null => (signal ? `ended by ${signal}` : code === null ? null : `exit code ${code}`);

/**
 * The card, when `failure` (the session's, in Genie's words) is that Claude Code did not get through its start; `null` for
 * every other failure and every other provider. `stderr` is what this run wrote, oldest first.
 */
export function claudeStartFailure(failure: string | null, code: number | null, signal: string | null, stderr: readonly string[]): StartFailure | null {
    if (failure !== QUIT_AT_START) return null;
    const lines = stderr.map((line) => line.replace(ESCAPES, '').trim()).filter((line) => line !== '');
    const reason = REASONS.find(([, text]) => lines.some((line) => text.test(line)))?.[0];
    // Of a damaged .claude.json only the sentences that quote nothing out of it, each once.
    const told = reason === 'config-damaged' ? [...new Set(lines.filter((line) => CONFIG_FILE.test(line) || CONFIG_KEPT.test(line)).map(withoutConfigText))] : lines;
    // A crash prints its stack last: the frames push out the line that says what happened.
    const said = told.filter((line) => !/^at .+[:(]/.test(line)).slice(-LINES).map(shownLine);
    return {
        cause: reason === undefined ? 'unknown' : SENT_AS[reason],
        words: reason !== undefined ? WORDS[reason] : said.length === 0 ? 'Claude Code quit as it started and gave no reason.' : WORDS.unknown,
        said,
        ended: endedWords(code, signal),
        ...(reason === 'config-damaged' ? { repair: 'claude-config' as const } : {}),
    };
}
