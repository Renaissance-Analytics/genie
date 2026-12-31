import { withoutSignIn, type AccountRecord } from './accounts.js';
import { GaveWay, type CliReading } from './cli-readings.js';
import type { Headroom } from './headroom.js';
import { signedOutBy, type SignedOutBy } from './refused-sign-ins.js';
import { USAGE_FAILURE, usageFailureCode, type UsageFailure } from './usage-failure.js';

/** A reading of an account younger than this needs no probe; and no account is probed twice in it (Tynn #1084). */
export const PROBE_STALE_MS = 15 * 60_000;
/** While the Accounts panel stays open, it asks again this often (under the same rules). */
export const PANEL_RECHECK_MS = 5 * 60_000;
/** A refused sign-in is read once more this long after, before it is said that it ended (Tynn #1378). */
export const REFUSED_AGAIN_MS = 5 * 60_000;

/**
 * An account's probe as the panel shows it: being read now, `again` = the provider refused it and it is read once more soon, or why
 * the last read failed. `null`: nothing to say. A failure's
 * `code` is what the panel says in words (core/usage-failure.ts, Tynn #789); `reason` is the raw detail, behind "details"; `at` is absent
 * where no read said it, but a look at who is signed in (Tynn #1579).
 */
export type UsageProbeState = { readonly state: 'reading' } | { readonly state: 'again'; readonly at: number } | { readonly state: 'failed'; readonly code: string; readonly reason: string; readonly at?: number };

export interface UsageProbePorts {
    /**
     * THE ONE READ (Tynn #1084): the account's own limits, as its provider reports them. Today a one-turn probe in its folder
     * (main/claude-usage-read.ts); prism-acp's own read when it has one, with nothing else here changing.
     */
    readonly read: (account: AccountRecord, reading?: CliReading) => Promise<Headroom>;
    /**
     * Its turn on the provider's CLI (Tynn #1163, core/cli-readings.ts): not while that CLI is being replaced, and done again,
     * whole, when an update had to end it, so whose home it is is asked again too. `givesWay`: Genie asks, not the person, so an
     * agent that wants to start there takes its place (Tynn #1378), and it ends as `GaveWay`. Absent: at once.
     */
    readonly turn?: <T>(account: AccountRecord, read: (reading: CliReading) => Promise<T>, givesWay: boolean) => Promise<T>;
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
    /** Taken as a read begins, and given back with how it ended (Tynn #1325). */
    readonly begins?: () => number;
    /** The read said something of the sign-in itself: nobody is signed in there, or the provider refused what is saved. */
    readonly signedOut?: (account: AccountRecord, by: SignedOutBy, since: number) => void;
    /** Whether an agent works in the account's folder now (a turn, a start) or a Take Over is open in it: nothing reads beside them (Tynn #1378). */
    readonly inUse?: (account: AccountRecord) => boolean;
    /** Whether a sign-in the provider refused is read once more before that is said. Absent: it is said at once. */
    readonly onceMore?: (account: AccountRecord) => boolean;
    readonly log?: (line: string) => void;
    readonly later?: (run: () => void, ms: number) => () => void;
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
 *  - an account in whose folder an agent works now, or a Take Over is open, is not read by Genie: the agent's own turns say its usage.
 *    One whose agents all rest is.
 * "Check usage now" (`manual`) asks at once, whatever these rules say; it still shares a read under way.
 * A REFUSED SIGN-IN IS READ ONCE MORE, some minutes later, before it is said to be over (Tynn #1378): one that is only refused for a moment
 * is not the person's to mend. Not where a read costs, and not where the provider's CLI says that nobody is signed in.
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
    /** Refused once: read again at the end of the wait. */
    readonly #again = new Map<string, { readonly at: number; due: boolean; readonly cancel: () => void }>();

    /** Asked for once the agents there are at rest; `#waits`: those the panel already says are read. */
    readonly #soon = new Map<string, Promise<UsageProbeOutcome>>();
    readonly #waits = new Set<string>();

    /** When the last read that worked was asked for. */
    readonly #readAt = new Map<string, number>();

    constructor(ports: UsageProbePorts) { this.#p = ports; }

    request(account: AccountRecord, options: UsageProbeAsk = {}): Promise<UsageProbeOutcome> {
        // On somebody's cloud, and with an API key, there are no limits to read (Tynn #752, #1452): a turn would cost, and say nothing.
        if (withoutSignIn(account)) return Promise.resolve('skipped');
        const under = this.#running.get(account.id);
        // One under way when somebody signed in began with the sign-in that is gone: it is read again after that one (Tynn #1325).
        if (under && options.atOnce === true) return under.then(() => this.request(account, options));
        // The person is answered, also when the one under way was Genie's own and gave way to an agent.
        if (under) return options.manual === true ? under.then((how) => (how === 'skipped' ? this.request(account, options) : how)) : under;
        if (options.manual === true) return this.#start(account, true);
        if (this.#p.inUse?.(account) === true) return Promise.resolve('skipped');
        if (options.atOnce !== true && this.#isRecent(account.id)) return Promise.resolve('skipped');
        const { costs } = this.#p;
        if (!costs) return this.#start(account);
        const found = this.#deciding.get(account.id);
        if (found) return found;
        const deciding = this.#unasked(account, costs).finally(() => { this.#deciding.delete(account.id); });
        this.#deciding.set(account.id, deciding);
        return deciding;
    }

    /**
     * Read once the agents there are at rest (`rests`): after a switch they move first, and one that starts is not read beside (Tynn
     * #1378). Meanwhile the panel says that it is being read, as it is about to be.
     */
    soon(account: AccountRecord, rests: () => Promise<void>): Promise<UsageProbeOutcome> {
        const { id } = account, found = this.#soon.get(id);
        if (found) return found;
        if (withoutSignIn(account) || this.#isRecent(id)) return Promise.resolve('skipped');
        const run = (async (): Promise<UsageProbeOutcome> => {
            if (await this.#isPaid(account)) return 'skipped';
            this.#waits.add(id);
            this.#p.changed();
            await rests();
            return this.request(account);
        })().finally(() => { this.#soon.delete(id); if (this.#waits.delete(id)) this.#p.changed(); });
        this.#soon.set(id, run);
        return run;
    }

    /** Read, or asked for, in the last 15 minutes. */
    #isRecent(accountId: string): boolean {
        const now = this.#p.now(), last = this.#p.lastReadingAt(accountId), asked = this.#askedAt.get(accountId);
        return (last !== null && now - last < PROBE_STALE_MS) || (asked !== undefined && now - asked < PROBE_STALE_MS);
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

    #start(account: AccountRecord, manual = false): Promise<UsageProbeOutcome> {
        const before = this.#askedAt.get(account.id);
        this.#askedAt.set(account.id, this.#p.now());
        const run = this.#read(account, manual).then((how) => {
            // Not read after all: the next occasion asks again.
            if (how === 'skipped') { if (before === undefined) this.#askedAt.delete(account.id); else this.#askedAt.set(account.id, before); }
            return how;
        }).finally(() => { this.#running.delete(account.id); this.#p.changed(); });
        this.#running.set(account.id, run);
        this.#p.changed();
        return run;
    }

    async #read(account: AccountRecord, manual: boolean): Promise<UsageProbeOutcome> {
        let sent = false, askedAt = 0;
        const since = this.#p.begins?.() ?? 0;
        const failed = async (code: string, reason: string): Promise<void> => {
            if (signedOutBy(code) === 'refused' && await this.#onceMore(account)) return;
            this.#stopWaiting(account.id);
            this.#failed.set(account.id, { code, reason, at: this.#p.now() });
            // Said together: the card never has the one without the other (Tynn #1325).
            const by = signedOutBy(code);
            if (by !== null) this.#p.signedOut?.(account, by, since);
        };
        try {
            const once = async (reading?: CliReading): Promise<{ refused: UsageFailure } | { room: Headroom } | 'sent' | 'in use'> => {
                // Whether a second one costs is asked outside this turn: that asks the CLI too, in the same folder.
                if (sent) return 'sent';
                if (!manual && this.#p.inUse?.(account) === true) return 'in use';
                const refused = await this.#p.canRead(account);
                if (refused !== null) return { refused };
                reading?.signal.throwIfAborted();
                sent = true;
                askedAt = this.#p.now();
                return { room: await this.#p.read(account, reading) };
            };
            const turn = () => (this.#p.turn ? this.#p.turn(account, once, !manual) : once());
            let got = await turn();
            while (got === 'sent') {
                if (await this.#isPaid(account)) { await failed(USAGE_FAILURE.ended, 'This reading was ended for an update of the CLI, or for an agent starting on this account. A second one costs, or may cost, so it was not made again.'); return 'failed'; }
                sent = false;
                got = await turn();
            }
            if (got === 'in use') { this.#stopWaiting(account.id); return 'skipped'; }
            if ('refused' in got) { const { refused } = got; await failed(refused.code, refused.detail); return 'failed'; }
            const { room } = got;
            this.#stopWaiting(account.id);
            this.#failed.delete(account.id);
            this.#p.offer(account, room);
            this.#readAt.set(account.id, askedAt);
            return 'read';
        } catch (error) {
            if (error instanceof GaveWay) { this.#stopWaiting(account.id); return 'skipped'; }
            await failed(usageFailureCode(error), error instanceof Error ? error.message : String(error));
            return 'failed';
        }
    }

    /** The sign-in was refused: whether it is read once more before that is said. */
    async #onceMore(account: AccountRecord): Promise<boolean> {
        const { id } = account, now = this.#p.now(), waiting = this.#again.get(id);
        // Asked by the person meanwhile, and refused again: the later try still decides.
        if (waiting) { if (!waiting.due) return true; this.#p.log?.(`account usage: ${id}: refused again`); return false; }
        if (this.#p.onceMore?.(account) !== true || await this.#isPaid(account)) return false;
        const again = (): void => { const mine = this.#again.get(id); if (mine) mine.due = true; void this.request(account, { atOnce: true }).then((how) => { if (how === 'skipped') { this.#stopWaiting(id); this.#p.changed(); } }); };
        const later = this.#p.later ?? ((run: () => void, ms: number) => { const timer = setTimeout(run, ms); timer.unref?.(); return () => { clearTimeout(timer); }; });
        this.#again.set(id, { at: now + REFUSED_AGAIN_MS, due: false, cancel: later(again, REFUSED_AGAIN_MS) });
        this.#failed.delete(id);
        this.#p.log?.(`account usage: ${id}: refused; it is read once more in ${REFUSED_AGAIN_MS / 60_000} minutes`);
        return true;
    }

    #stopWaiting(accountId: string): void { this.#again.get(accountId)?.cancel(); this.#again.delete(accountId); }

    /** Whether a read of it costs; when that cannot be told, it does. */
    async #isPaid(account: AccountRecord): Promise<boolean> {
        try { return await this.#p.costs?.(account) ?? false; } catch { return true; }
    }

    state(accountId: string): UsageProbeState | null {
        if (this.#running.has(accountId) || this.#waits.has(accountId)) return { state: 'reading' };
        const again = this.#again.get(accountId);
        if (again) return { state: 'again', at: again.at };
        const failed = this.#failed.get(accountId);
        return failed ? { state: 'failed', code: failed.code, reason: failed.reason, at: failed.at } : null;
    }

    /** Every account with something to show, for the panel. */
    states(): Readonly<Record<string, UsageProbeState>> {
        const out: Record<string, UsageProbeState> = {};
        for (const id of new Set([...this.#running.keys(), ...this.#waits, ...this.#again.keys(), ...this.#failed.keys()])) { const s = this.state(id); if (s) out[id] = s; }
        return out;
    }

    /** Somebody is signed in to it again: a read that ended because nobody was is over, and it may be read again (Tynn #1325). */
    signedInAgain(accountId: string): void {
        if (this.#again.has(accountId)) { this.#stopWaiting(accountId); this.#askedAt.delete(accountId); }
        const failed = this.#failed.get(accountId);
        if (!failed || signedOutBy(failed.code) === null) return;
        this.#failed.delete(accountId); this.#askedAt.delete(accountId);
    }

    /** When the account's last read that worked was ASKED for (Tynn #1643): what it says is not older than that. `null`: none since Genie started. */
    readAt(accountId: string): number | null { return this.#readAt.get(accountId) ?? null; }

    /** A forgotten account leaves (Tynn #484). */
    forget(accountId: string): void { this.#readAt.delete(accountId); this.#stopWaiting(accountId); this.#askedAt.delete(accountId); this.#failed.delete(accountId); }
}
