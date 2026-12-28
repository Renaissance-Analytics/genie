import type { AccountPayment } from './account-payment.js';
import type { ActiveOutChoice, ActiveOutView } from './active-out.js';
import type { Headroom } from './headroom.js';

/** THE WAY BACK (Tynn #1428). Only its names so far: nothing goes back. */
/** One window of the account that was left. `window` null: the provider refused it, and did not say which limit it was. */
export interface BackWindow { readonly window: string | null; readonly leftPct: number; readonly resetsAtMs: number; readonly over: boolean }

export interface WayBack {
    readonly provider: string;
    /** The account to go back to, and the one that was taken for it. Any other active account is somebody's own choice. */
    readonly left: string;
    readonly taken: string;
    readonly at: number;
    /** The limits it was left for. */
    readonly spent: ReadonlyArray<{ readonly window: string | null; readonly resetsAtMs: number }>;
    /** What is known of every window: as it was left, then as it was read. */
    readonly windows: readonly BackWindow[];
    /** From when on a new reading counts, and the limit that resets then. */
    readonly dueAt: number;
    readonly dueWindow: string | null;
    readonly readAt?: number;
    readonly askedAt?: number;
    readonly refused?: { readonly reason: string; readonly signedIn: boolean | null };
}

/** After the reset, before it is asked for: the provider's clock need not be this one's. */
export const RESET_GRACE_MS = 5_000;
/** How long "Back on …" is said once no agent waits any more. */
export const BACK_SAID_MS = 10 * 60_000;
/** An agent that has not followed yet, and what it still does. */
export interface Follower { readonly name: string; readonly does: string }
export const followWords = (_agents: readonly Follower[]): string => '';
export const limitName = (_window: string | null): string => '';

interface Account { readonly id: string; readonly provider: string; readonly label: string; readonly signedIn?: boolean | null; readonly payment?: AccountPayment }

export interface SwitchBackPorts {
    readonly load: () => unknown;
    readonly save: (entries: readonly WayBack[]) => void;
    readonly now: () => number;
    readonly later: (run: () => void, ms: number) => () => void;
    readonly known: () => readonly Account[];
    readonly activeId: (provider: string) => string;
    /** The account's last reading; `at` null: from before this Genie started. */
    readonly reading: (accountId: string) => { readonly room: Headroom; readonly at: number | null } | null;
    readonly refusedUntil: (accountId: string) => number | null;
    readonly choice: () => ActiveOutChoice;
    /** Reads this account's usage now. The reading arrives like any other, and `check()` decides again. */
    readonly readUsage: (accountId: string) => void;
    /** The switch, made so that no agent is cut for it; `words` is what the agents are told. It opens no sign-in. */
    readonly switchBack: (accountId: string, words: string) => Promise<{ ok: boolean; reason?: string }>;
    /** What `view` answers has changed. */
    readonly changed: (provider: string) => void;
}

type Result = { ok: boolean; reason?: string };

export class SwitchBackService {
    constructor(_ports: SwitchBackPorts) { /* nothing is kept yet */ }
    entry(_provider: string): WayBack | null { return null; }
    leave<R extends Result>(_provider: string, _taken: string, make: () => Promise<R>): Promise<R> { return make(); }
    async back(_provider: string, _accountId: string): Promise<Result> { return { ok: false }; }
    ready(_provider: string): string | null { return null; }
    check(): void { /* nothing to look at yet */ }
    view(_provider: string, _following: readonly Follower[] = []): ActiveOutView | null { return null; }
    chatView(_provider: string): ActiveOutView | null { return null; }
}
