import type { ClaudeAccountCheck, ClaudeAccountDifference, ClaudeAccountMethod, ClaudeAccountStatus, ClaudeBilling } from '@particle-academy/prism-acp';
import type { AccountRecord } from './accounts.js';
import { claudePlanName, type ClaudePlanFacts } from './plan-name.js';

/**
 * CLAUDE ACCOUNTS AS CONFIGURATION DIRECTORIES (Tynn #1011, prism-acp 0.45.0 `claudeAccounts`). Claude Code keeps one sign-in
 * per configuration directory, so an account Genie adds is a directory of its own; the default account is the CLI's own
 * default (`configDir: null`). Genie keeps a label, what the CLI reported (email, organization), the method the person chose
 * and the path. Never a key, a token, or a read of a credential file: what is signed in is ASKED of the CLI (`describe`).
 *
 * THREADS ARE SHARED, CREDENTIALS ARE NOT: each account directory's session history is a link to one store (measured,
 * scripts/probes/claude-shared-store-probe.sh), so a thread resumes under whichever account is active. The owner: "agents
 * keep running when we switch. provider accounts never dictate agent operations, only rate limits."
 */

export type ClaudeLoginMethodChoice = 'subscription' | 'console';

export function isClaudeLoginMethod(value: unknown): value is ClaudeLoginMethodChoice {
    return value === 'subscription' || value === 'console';
}

/** The directory prism-acp is given for an account: its own, or `null` for the CLI's default. */
export function claudeConfigDirOf(account: Pick<AccountRecord, 'configDir'>): string | null {
    return account.configDir ?? null;
}

/** What the popover shows of an account, as the CLI reported it now. A field it did not report is `null`, never guessed. */
export interface ClaudeAccountLive {
    readonly signedIn: boolean;
    /** Somebody else is signed in where this account was, in the provider's main folder (Tynn #1325); then `signedIn` is false. */
    readonly elsewhere?: true;
    readonly method: ClaudeAccountMethod;
    readonly billing: ClaudeBilling;
    readonly email: string | null;
    readonly org: string | null;
    readonly plan: string | null;
    readonly loginExpiresAt: string | null;
    /** False when the CLI used another directory than the one it was given: the selection did not take. */
    readonly directoryMatched: boolean;
    /** prism-acp's own comparison with what the person chose (`check`/`compare`), typed: no text is parsed. */
    readonly check: { readonly state: 'ready' | 'signedOut' | 'mismatch'; readonly differences: readonly ClaudeAccountDifference[] };
}

export function claudeLiveOf(status: ClaudeAccountStatus & ClaudePlanFacts, check: ClaudeAccountCheck | null): ClaudeAccountLive {
    const state = check?.state ?? (status.signedIn ? 'ready' : 'signedOut');
    return {
        signedIn: status.signedIn,
        method: status.method,
        billing: status.billing,
        email: status.email ?? null,
        org: status.organizationName ?? status.organizationId ?? null,
        plan: claudePlanName(status),
        loginExpiresAt: status.loginExpiresAt,
        directoryMatched: status.configDirectoryMatches,
        check: { state, differences: check?.state === 'mismatch' ? [...check.differences] : [] },
    };
}

/** The words for a mismatch, one per typed difference, in the order prism-acp gave them. */
export function mismatchWords(differences: readonly ClaudeAccountDifference[]): string {
    const words: Record<ClaudeAccountDifference, string> = {
        directory: 'the status was taken for another account',
        configDirectory: 'Claude Code used another folder than the one chosen',
        method: 'it is billed another way than you chose',
        email: 'another email is signed in',
    };
    return differences.map((d) => words[d]).join('; ');
}

/**
 * WHETHER A RUNNING AGENT MOVES TO THE ACTIVE ACCOUNT NOW (Tynn #1011). A running `claude` has its directory fixed at spawn, so
 * the move is a new process on the SAME thread. Asked with a turn, a tool, an approval, a question or a queued message in hand it
 * answers `wait`; WHEN an agent goes is core/account-move.ts (Tynn #1248), which asks this once it goes. Its chat is the machine's,
 * so it goes on with it on any account; one that is gone from the machine never holds a move back: the agent goes on in a new chat
 * with what Genie recorded (Tynn #1244). Only when Genie could not look does it stay, and is told: a chat that may be there is not
 * given up unasked.
 */
export interface RespawnInput {
    readonly launchedConfigDir: string | null;
    readonly activeConfigDir: string | null;
    readonly inTurn: boolean;
    readonly pendingApproval: boolean;
    readonly pendingQuestion: boolean;
    readonly backgroundRunning: boolean;
    readonly queued: number;
    readonly threadId: string | null;
    readonly store: 'present' | 'absent' | 'indeterminate';
}

export type RespawnDecision =
    | { readonly kind: 'stay' }
    | { readonly kind: 'wait' }
    | { readonly kind: 'respawn'; readonly threadId: string | null }
    | { readonly kind: 'note'; readonly why: 'indeterminate' };

export function respawnDecision(input: RespawnInput): RespawnDecision {
    if (input.launchedConfigDir === input.activeConfigDir) return { kind: 'stay' };
    if (input.inTurn || input.backgroundRunning || input.pendingApproval || input.pendingQuestion || input.queued > 0) return { kind: 'wait' };
    if (input.threadId === null || input.store === 'absent') return { kind: 'respawn', threadId: null };
    if (input.store === 'present') return { kind: 'respawn', threadId: input.threadId };
    return { kind: 'note', why: input.store };
}

/** What an agent is told when it cannot move: it keeps running where it is. `restart`: Restart starts it there on a new chat (Tynn #1244). */
export function stayedWords(input: { from: string; to: string; why: string; provider?: string; restart?: boolean }): string {
    const name = input.provider === 'codex' ? 'Codex' : 'Claude';
    return `The active ${name} account is ${input.to} now, but this agent keeps running on ${input.from}: ${input.why}. ${input.restart === true ? `Its work is unchanged. Restart on ${input.to} now starts a new chat there with what Genie recorded.` : `Its chat and its work are unchanged. Switch to another ${name} account to move it.`}`;
}

/** NO TERMINAL FOR A CLAUDE SIGN-IN (Tynn #1011; the owner: "I should not see any terminals"): what the terminal path says now. */
export const CLAUDE_SIGNS_IN_IN_THE_BROWSER = 'Claude signs in in your browser now: use Sign in or Use another account in the Claude account menu.';

/**
 * WHERE A SIGN-IN MAY SEND THE PERSON'S BROWSER (Tynn #1011): https on Anthropic's own sign-in hosts only, the same rule
 * prism-acp's `claudeSignInUrl` applies before `onUrl` hears of it. Genie checks again before it opens anything.
 */
const SIGN_IN_HOSTS = new Set(['claude.ai', 'claude.com', 'platform.claude.com', 'console.anthropic.com']);
export function isClaudeSignInUrl(value: string): boolean {
    let url: URL;
    try { url = new URL(value); } catch { return false; }
    return url.protocol === 'https:' && SIGN_IN_HOSTS.has(url.hostname.toLowerCase()) && url.username === '' && url.password === '';
}

/**
 * THE EMAIL A SIGN-IN MAY PREFILL (prism-acp 0.47.0 `login({ email })`, which rejects anything but a plain address: no space,
 * no second @, none of ' " ` $ ; & | < > ( ) \ % ! ^, at most 254 characters). An address that is real but holds one of those
 * would make every sign-in of its account fail before it starts, so it is not sent: the sign-in runs without the hint and
 * the person types the address on Anthropic's page. `undefined` = send none.
 */
const PLAIN_EMAIL = /^[^\s@'"`$;&|<>()\\%!^]+@[^\s@'"`$;&|<>()\\%!^]+$/;
export function claudeEmailHint(email: string | null | undefined): string | undefined {
    return typeof email === 'string' && email.length <= 254 && PLAIN_EMAIL.test(email) ? email : undefined;
}

/** A sign-in Genie is running for an account (Tynn #1011): the browser is open on it, or the CLI asked for a pasted code. */
export interface ClaudeSignInView {
    readonly accountId: string;
    readonly label: string;
    readonly state: 'browser' | 'code';
    /** Whose sign-in it is: Claude's when absent. */
    readonly provider?: 'codex';
    /** Only while a code is asked for: what the code is sent back against. Never the code. */
    readonly requestId?: string;
    /** An account on somebody's cloud (Tynn #752): who signs it in. Claude Code or Codex when absent. */
    readonly by?: string;
    /** Tynn #1462: the AWS profile being set up for it now, before it can begin. */
    readonly settingUp?: string;
    /** That provider's page, opened by the window that presses, and the code to type there when it has one. */
    readonly page?: { readonly url: string; readonly code?: string };
}

/**
 * A sign-in that did not finish (Tynn #1160): why, and the same thing again for its Retry. An account added for it is gone by
 * then, so that one's Retry is "use another", never its id. Kept until it is tried again or dismissed (`cancel-sign-in`).
 */
export interface ClaudeSignInFailure {
    /** Which sign-in this is about, the same each time it is tried (an added account's id is new each time). Its notice carries it (Tynn #1165). */
    readonly key: string;
    /** Whose sign-in it was: Claude's when absent. */
    readonly provider?: 'codex';
    readonly accountId: string;
    readonly label: string;
    readonly reason: string;
    readonly retry: import('./account-settings.js').AccountsAction;
    /** Tynn #752: the program it needs is not on this machine: how it gets there. */
    readonly install?: import('./cloud-accounts.js').CloudInstall;
    /** It is being installed now; the sign-in goes on after. */
    readonly installing?: true;
    /** Tynn #1462: its AWS profile. `names`: it can be set up here, from the names (`typed`: those of the last try). `other`: one of that name is there and says something else. */
    readonly setUp?: { readonly profile: string; readonly state: 'names' | 'other'; readonly typed?: import('./cloud-accounts.js').AwsSetUp };
}
