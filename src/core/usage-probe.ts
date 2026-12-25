import type { AccountRecord } from './accounts.js';
import type { CliReading } from './cli-readings.js';
import type { Headroom } from './headroom.js';
import type { SignedOutBy } from './refused-sign-ins.js';
import { USAGE_FAILURE, usageFailureCode, type UsageFailure } from './usage-failure.js';

/** A reading of an account younger than this needs no probe; and no account is probed twice in it (Tynn #1084). */
export const PROBE_STALE_MS = 15 * 60_000;
/** While the Accounts panel stays open, it asks again this often (under the same rules). */
export const PANEL_RECHECK_MS = 5 * 60_000;

/**
 * An account's probe as the panel shows it: being read now, or why the last read failed. `null`: nothing to say. A failure's
 * `code` is what the panel says in words (core/usage-failure.ts, Tynn #789); `reason` is the raw detail, behind "details".
 */
export type UsageProbeState = { readonly state: 'reading' } | { readonly state: 'failed'; readonly code: string; readonly reason: string; readonly at: number };

export interface UsageProbePorts {
    /**
     * THE ONE READ (Tynn #1084): the account's own limits, as its provider reports them. Today a one-turn probe in its folder
     * (main/claude-usage-read.ts); prism-acp's own read when it has one, with nothing else here changing.
     */
    readonly read: (account: AccountRecord, reading?: CliReading) => Promise<Headroom>;
    /**
     * Its turn on the provider's CLI (Tynn #1163, core/cli-readings.ts): not while that CLI is being replaced, and done again,
     * whole, when an update had to end it, so whose home it is is asked again too. Absent: at once.
     */
    readonly turn?: <T>(account: AccountRecord, read: (reading: CliReading) => Promise<T>) => Promise<T>;
    /**
     * Why this account cannot be read here now (the default home is signed in to another), or `null` when it can. It may ask
     * Claude Code afresh (a live state not read yet must not refuse the account the person is signed in to).
     */
    readonly canRead: (account: AccountRecord) => UsageFailure | null | Promise<UsageFailure | null>;
    /** Whether a read of this account is paid for by use (Tynn #1205): then only the person asks for one. Absent: none is. */
    readonly costs?: (account: AccountRecord) => Promise<boolean>;
    /** When the account's last reading was shown (a real run's or a probe's), or `null` when it has none. */
    readonly lastReadingAt: (accountId: string) => number | null;
    /** The reading, offered under THAT account (never another's, #1070). */
    readonly offer: (account: AccountRecord, room: Headroom) => void;
    readonly begins?: () => number;
    readonly signedOut?: (account: AccountRecord, by: SignedOutBy, since: number) => void;
    /** Something the panel shows changed. */
    readonly changed: () => void;
    readonly now: () => number;
}

export interface UsageProbeAsk {
    /** The person asked for THIS account, now. */
    readonly manual?: boolean;
    /** Genie asks, and an earlier reading does not count: somebody just signed in. */
    readonly atOnce?: boolean;
}

export type UsageProbeOutcome = 'read' | 'skipped' | 'failed';

/**
 * WHEN AN ACCOUNT'S USAGE IS ASKED FOR (Tynn #1084). Claude reports an account's limits only in a turn, so an account no agent
 * has run on since a switch was never read ("Usage unknown: not read yet", for good). The triggers (a switch, an account's
 * first use, the Accounts panel opening and every 5 min while it stays open) all come here, and the rules are one:
 *  - an account with a reading of its own in the last 15 min is not asked (a real run keeps it fresh);
 *  - no account is asked twice in 15 min, whichever triggers asked and whether the last read worked;
 *  - one read at a time per account: triggers that arrive together share it.
 * "Check usage now" (`manual`) asks at once, whatever the 15-min rules say; it still shares a read under way.
 * WHERE A READ IS PAID FOR BY USE (Tynn #1205) none of the triggers reads it: only `manual`, which is the person's own click. One click
 * is one read: if an update of the CLI ends it once it was sent, it is not sent again, and the panel says it was ended.
 */
export class UsageProbes {
    readonly #p: UsageProbePorts;
    readonly #running = new Map<string, Promise<UsageProbeOutcome>>();
    readonly #askedAt = new Map<string, number>();
    /** Asked by Genie, and being found out whether that would cost: triggers that arrive together share the answer. */
    readonly #deciding = new Map<string, Promise<UsageProbeOutcome>>();
    readonly #failed = new Map<string, { code: string; reason: string; at: number }>();

    constructor(ports: UsageProbePorts) { this.#p = ports; }

    request(account: AccountRecord, options: UsageProbeAsk = {}): Promise<UsageProbeOutcome> {
        const under = this.#running.get(account.id);
        if (under) return under;
        if (options.manual === true) return this.#start(account);
        if (options.atOnce !== true) {
            const now = this.#p.now(), last = this.#p.lastReadingAt(account.id);
            if (last !== null && now - last < PROBE_STALE_MS) return Promise.resolve('skipped');
            const asked = this.#askedAt.get(account.id);
            if (asked !== undefined && now - asked < PROBE_STALE_MS) return Promise.resolve('skipped');
        }
        const { costs } = this.#p;
        if (!costs) return this.#start(account);
        const deciding = this.#deciding.get(account.id) ?? this.#unasked(account, costs).finally(() => { this.#deciding.delete(account.id); });
        this.#deciding.set(account.id, deciding);
        return deciding;
    }

    /** Genie's own asking: nothing is read, noted or shown when it would cost, or when that cannot be told. */
    async #unasked(account: AccountRecord, costs: (account: AccountRecord) => Promise<boolean>): Promise<UsageProbeOutcome> {
        const before = this.#askedAt.get(account.id);
        try { if (await costs(account)) return 'skipped'; } catch { return 'skipped'; }
        // The person may have asked meanwhile: that read is shared, or was this one.
        const under = this.#running.get(account.id);
        if (under) return under;
        return this.#askedAt.get(account.id) === before ? this.#start(account) : 'skipped';
    }

    #start(account: AccountRecord): Promise<UsageProbeOutcome> {
        this.#askedAt.set(account.id, this.#p.now());
        const run = this.#read(account).finally(() => { this.#running.delete(account.id); this.#p.changed(); });
        this.#running.set(account.id, run);
        this.#p.changed();
        return run;
    }

    async #read(account: AccountRecord): Promise<UsageProbeOutcome> {
        let sent = false;
        try {
            const once = async (reading?: CliReading): Promise<{ refused: UsageFailure } | { room: Headroom }> => {
                if (sent && await this.#isPaid(account)) return { refused: { code: USAGE_FAILURE.ended, detail: 'An update of the CLI ended this reading. A second one costs, or may cost, so it was not made again.' } };
                const refused = await this.#p.canRead(account);
                if (refused !== null) return { refused };
                reading?.signal.throwIfAborted();
                sent = true;
                return { room: await this.#p.read(account, reading) };
            };
            const got = await (this.#p.turn ? this.#p.turn(account, once) : once());
            if ('refused' in got) { const { refused } = got; this.#failed.set(account.id, { code: refused.code, reason: refused.detail, at: this.#p.now() }); return 'failed'; }
            const { room } = got;
            this.#failed.delete(account.id);
            this.#p.offer(account, room);
            return 'read';
        } catch (error) {
            this.#failed.set(account.id, { code: usageFailureCode(error), reason: error instanceof Error ? error.message : String(error), at: this.#p.now() });
            return 'failed';
        }
    }

    /** Whether a read of it costs; when that cannot be told, it does. */
    async #isPaid(account: AccountRecord): Promise<boolean> {
        try { return await this.#p.costs?.(account) ?? false; } catch { return true; }
    }

    state(accountId: string): UsageProbeState | null {
        if (this.#running.has(accountId)) return { state: 'reading' };
        const failed = this.#failed.get(accountId);
        return failed ? { state: 'failed', code: failed.code, reason: failed.reason, at: failed.at } : null;
    }

    /** Every account with something to show, for the panel. */
    states(): Readonly<Record<string, UsageProbeState>> {
        const out: Record<string, UsageProbeState> = {};
        for (const id of new Set([...this.#running.keys(), ...this.#failed.keys()])) { const s = this.state(id); if (s) out[id] = s; }
        return out;
    }

    signedInAgain(_accountId: string): void {}

    /** A forgotten account leaves (Tynn #484). */
    forget(accountId: string): void { this.#askedAt.delete(accountId); this.#failed.delete(accountId); }
}
