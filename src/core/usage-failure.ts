/**
 * WHY AN ACCOUNT'S USAGE COULD NOT BE READ, AS A CODE AND AS WORDS (Tynn #789). The owner's Accounts popover showed
 * `Could not read usage: Claude Code reported no usage for this account (the turn failed {"reason":"oauth_org_not_allowed",...`:
 * raw JSON, off the card's edge, with no next step. A failed read now carries a code beside its raw detail, and the panel
 * says the code in plain words, with what to do where there is something to do; the raw detail stays behind "details".
 *
 * A code is either the provider's own reason, verbatim (prism-acp's TurnFailure.reason: Claude Code's assistant `error`), or
 * one of Genie's own below, for a failure the provider never saw.
 */
export const USAGE_FAILURE = {
    /** Claude Code did not answer in time. */
    timeout: 'timeout',
    /** Claude Code ended before it reported the account's usage. */
    ended: 'ended',
    /** Claude Code could not be started or spoken to. */
    cannotAsk: 'cannot-ask',
    /** The turn ended cleanly, with no rate-limit report. */
    noReading: 'no-reading',
    /** Claude Code could not be asked who is signed in. */
    whoUnknown: 'who-unknown',
    /** The default home is signed in to another account now (a default-home account is read only while it is its own). */
    homeOtherAccount: 'home-other-account',
    /** Claude Code says the account is not signed in. */
    signedOut: 'signed-out',
    /** A failure that named no code. */
    unknown: 'unknown',
} as const;

/** A failed read: its code, and the raw detail (for "details", never the sentence). */
export interface UsageFailure {
    readonly code: string;
    readonly detail: string;
}

/** The provider's main folder is signed in to another account: found by a read, or by a look at who is signed in. */
export const homeOtherAccount = (provider: string): UsageFailure => ({ code: USAGE_FAILURE.homeOtherAccount, detail: `${provider === 'codex' ? 'Codex' : 'Claude Code'}'s default home is signed in to another account now` });

/** The provider's CLI says nobody is signed in there. */
export const nobodySignedIn = (provider: string): UsageFailure => ({ code: USAGE_FAILURE.signedOut, detail: `${provider === 'codex' ? 'Codex' : 'Claude Code'} says nobody is signed in here` });

/** A read that failed, with its code. Its message is the raw detail. */
export class UsageReadError extends Error {
    readonly code: string;
    constructor(code: string, detail: string) {
        super(detail);
        this.name = 'UsageReadError';
        this.code = code;
    }
}

/** The code a thrown value carries, or `unknown`. */
export function usageFailureCode(error: unknown): string {
    const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
    return typeof code === 'string' && code !== '' ? code : USAGE_FAILURE.unknown;
}

export interface UsageFailureWords {
    /** The same in a few words, for the one line a card keeps for it (Tynn #1591): 24 characters at most, or a narrow card cuts them. */
    readonly short: string;
    /** What happened, in one plain sentence. */
    readonly words: string;
    /** What the person can do about it, when there is something; `null` when nothing they do would help. */
    readonly next: string | null;
}

const CHECK_AGAIN = 'Try Check usage now in a few minutes.';

/** Claude Code's own reasons (prism-acp 0.48.0's CLAUDE_KINDS, and `server_error`), then Genie's own. */
const WORDS: Readonly<Record<string, UsageFailureWords>> = {
    oauth_org_not_allowed: { short: "Blocked by organization", words: "This account's organization doesn't allow Claude Code to use this sign-in, so its usage can't be read.", next: 'Ask an admin of the organization to allow Claude Code, or switch to another account.' },
    authentication_failed: { short: "Sign-in was refused", words: "Claude refused this account's sign-in, so its usage can't be read.", next: 'Sign in to this account again.' },
    cloud_credential_error: { short: "Credentials refused", words: "The cloud credentials for this account were refused, so its usage can't be read.", next: "Check the account's cloud credentials, then Check usage now." },
    billing_error: { short: "Billing problem", words: "There is a billing problem on this account, so its usage can't be read.", next: "Check the account's billing on claude.ai or in the Console." },
    account_on_hold: { short: "Account is on hold", words: "This account is on hold, so its usage can't be read.", next: 'See the notice on claude.ai or in the Console.' },
    verification_required: { short: "Needs verification", words: 'This account needs to be verified before it can be used.', next: 'Finish the verification on claude.ai or in the Console, then Check usage now.' },
    rate_limit: { short: "At its limit", words: "This account is at a limit right now, so its usage couldn't be read.", next: 'Check usage again after the limit resets.' },
    overloaded: { short: "Claude was too busy", words: "Claude was too busy to answer, so this account's usage couldn't be read.", next: CHECK_AGAIN },
    server_error: { short: "Claude had an error", words: "Claude's service had an error, so this account's usage couldn't be read.", next: CHECK_AGAIN },
    [USAGE_FAILURE.timeout]: { short: "No answer in time", words: "Claude Code didn't answer in time, so this account's usage couldn't be read.", next: CHECK_AGAIN },
    [USAGE_FAILURE.ended]: { short: "Stopped too early", words: "Claude Code stopped before it reported this account's usage.", next: CHECK_AGAIN },
    [USAGE_FAILURE.cannotAsk]: { short: "Claude didn't start", words: "Genie couldn't start Claude Code to read this account's usage.", next: 'Check that Claude Code is installed, then Check usage now.' },
    [USAGE_FAILURE.noReading]: { short: "No usage reported", words: "Claude Code answered but didn't report this account's usage.", next: CHECK_AGAIN },
    [USAGE_FAILURE.whoUnknown]: { short: "Sign-in not known", words: "Genie couldn't ask Claude Code which account is signed in, so this one wasn't read.", next: CHECK_AGAIN },
    [USAGE_FAILURE.homeOtherAccount]: { short: "On another account", words: "Claude Code's default sign-in is on another account now, so this one can't be read.", next: 'Sign in to this account to read its usage.' },
    [USAGE_FAILURE.signedOut]: { short: "Nobody is signed in", words: "This account isn't signed in to Claude Code, so its usage can't be read.", next: 'Sign in to this account.' },
};

const GENERIC: UsageFailureWords = { short: "Could not be read", words: "Claude Code couldn't read this account's usage.", next: 'Try Check usage now; if it keeps failing, open the details below.' };

/** The same for Codex (Tynn #1190), which gives no reasons of its own: only Genie's codes. */
const CODEX_WORDS: Readonly<Record<string, UsageFailureWords>> = {
    [USAGE_FAILURE.timeout]: { short: "No answer in time", words: "Codex didn't answer in time, so this account's usage couldn't be read.", next: CHECK_AGAIN },
    [USAGE_FAILURE.ended]: { short: "Stopped too early", words: "Codex stopped before it reported this account's usage.", next: CHECK_AGAIN },
    [USAGE_FAILURE.cannotAsk]: { short: "Codex didn't start", words: "Genie couldn't start Codex to read this account's usage.", next: 'Check that Codex is installed, then Check usage now.' },
    [USAGE_FAILURE.noReading]: { short: "No usage reported", words: "Codex answered but didn't report this account's usage.", next: CHECK_AGAIN },
    [USAGE_FAILURE.whoUnknown]: { short: "Sign-in not known", words: "Genie couldn't ask Codex which account is signed in, so this one wasn't read.", next: CHECK_AGAIN },
    [USAGE_FAILURE.homeOtherAccount]: { short: "On another account", words: "Codex's main sign-in is on another account now, so this one can't be read.", next: 'Sign in to this account to read its usage.' },
    [USAGE_FAILURE.signedOut]: { short: "Nobody is signed in", words: "This account isn't signed in to Codex, so its usage can't be read.", next: 'Sign in to this account.' },
};
const CODEX_GENERIC: UsageFailureWords = { short: "Could not be read", words: "Codex couldn't read this account's usage.", next: GENERIC.next };

/** A failed read's code, in words. Any code not known here (a reason the provider added since) reads as the generic sentence. */
export function usageFailureWords(code: string, provider = 'claude'): UsageFailureWords {
    if (provider === 'codex') return Object.hasOwn(CODEX_WORDS, code) ? CODEX_WORDS[code]! : CODEX_GENERIC;
    return Object.hasOwn(WORDS, code) ? WORDS[code]! : GENERIC;
}
