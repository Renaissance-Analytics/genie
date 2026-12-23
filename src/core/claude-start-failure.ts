import { CLAUDE_CLI_TOO_OLD } from './claude-cli-version.js';

/**
 * CLAUDE CODE QUIT AS IT STARTED (Tynn #1218). Its process ended before it answered Genie's first request. The driver says
 * so in its own words ("Claude exited before permission-hook initialization completed"), which name no cause and are never
 * shown. The cause is in what Claude Code wrote on stderr and in how it ended: this file makes one card of the two.
 *
 * A cause is known ONLY by a text Claude Code really writes, read in its published packages (2.0.10, 2.1.357). Anything else is shown as
 * Claude Code said it, with Try again. Nothing here is guessed.
 */
export type StartCause = 'too-old' | 'signed-out' | 'no-conversation' | 'conversation-id' | 'settings' | 'config-damaged' | 'mcp-list' | 'mcp-server' | 'unknown';
/** What the card's one button does. */
export type StartFix = 'update' | 'sign-in' | 'new-conversation' | 'repair' | 'retry';

export interface StartFailure {
    readonly cause: StartCause;
    /** Genie's own sentence. */
    readonly words: string;
    /** Claude Code's last lines, with secrets taken out; empty = it said nothing. Untrusted text: shown only as a quote. */
    readonly said: readonly string[];
    /** `exit code 1`, `ended by SIGKILL`; `null` when Genie ended it, or nothing was reported. */
    readonly ended: string | null;
}

/** What is said until its last lines are read, a moment later. */
export const QUIT_AT_START = 'Claude Code quit as it started.';

const DRIVER_WORDS = /^Claude exited before (?:permission-hook|restricted) initialization completed$/;

/** The driver's words for it become Genie's; any other problem is kept as it is. */
export function startProblemWords(problem: string): string {
    return DRIVER_WORDS.test(problem) ? QUIT_AT_START : problem;
}

/** In this order: a damaged settings file is behind whatever else is said, and a signed-out Claude Code asked for a conversation says both. */
const CAUSES: ReadonlyArray<readonly [Exclude<StartCause, 'unknown'>, RegExp]> = [
    // Its own .claude.json only (Tynn #1226): a file of any other name is not the one the repair puts right.
    ['config-damaged', /^Claude configuration file at .+[\\/]\.claude\.json is corrupted: |^Configuration error in .+[\\/]\.claude\.json: /],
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

const WORDS: Readonly<Record<StartCause, string>> = {
    'too-old': 'This Claude Code is too old for Genie: it does not know an option Genie starts it with.',
    'signed-out': 'Claude Code is signed out, so it did not start.',
    'no-conversation': 'Claude Code does not have this conversation on this account, so it did not start.',
    settings: 'Claude Code refused a settings file, so it did not start.',
    'conversation-id': 'The conversation this agent was in has an id Claude Code does not accept, so it did not start.',
    'config-damaged': 'Claude Code’s own settings file, .claude.json, is damaged, so it did not start.',
    'mcp-list': 'Claude Code could not read the list of MCP servers Genie wrote for this start. Genie writes a new one each time.',
    'mcp-server': 'This Claude Code is too old for an MCP server this agent uses, so it did not start.',
    unknown: QUIT_AT_START,
};

export const START_FIXES: Readonly<Record<StartCause, { readonly fix: StartFix; readonly label: string; readonly busy: string }>> = {
    'too-old': { fix: 'update', label: 'Update Claude Code', busy: 'Updating…' },
    'signed-out': { fix: 'sign-in', label: 'Sign in again', busy: 'Opening…' },
    'no-conversation': { fix: 'new-conversation', label: 'Start a new conversation', busy: 'Starting…' },
    settings: { fix: 'retry', label: 'Try again', busy: 'Starting…' },
    'conversation-id': { fix: 'new-conversation', label: 'Start a new conversation', busy: 'Starting…' },
    'config-damaged': { fix: 'repair', label: 'Repair it', busy: 'Looking…' },
    'mcp-list': { fix: 'retry', label: 'Try again', busy: 'Starting…' },
    'mcp-server': { fix: 'update', label: 'Update Claude Code', busy: 'Updating…' },
    unknown: { fix: 'retry', label: 'Try again', busy: 'Starting…' },
};

/** Its advice to mend the file by hand: the card's button does that. */
const BY_HAND = /^Fix the JSON in .+, or move the file aside\b/;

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
    // It answered, with a version Genie cannot use (core/claude-cli-version.ts): the driver ended it, so how it ended says nothing.
    if (failure === CLAUDE_CLI_TOO_OLD) return { cause: 'too-old', words: CLAUDE_CLI_TOO_OLD, said: [], ended: null };
    if (failure !== QUIT_AT_START) return null;
    const lines = stderr.map((line) => line.replace(ESCAPES, '').trim()).filter((line) => line !== '');
    const cause = CAUSES.find(([, text]) => lines.some((line) => text.test(line)))?.[0] ?? 'unknown';
    // A crash prints its stack last: the frames push out the line that says what happened.
    const told = cause === 'config-damaged' ? [...new Set(lines)].filter((line) => !BY_HAND.test(line)) : lines;
    const said = told.filter((line) => !/^at .+[:(]/.test(line)).slice(-LINES).map(shownLine);
    return { cause, words: cause === 'unknown' && said.length === 0 ? 'Claude Code quit as it started and gave no reason.' : WORDS[cause], said, ended: endedWords(code, signal) };
}
