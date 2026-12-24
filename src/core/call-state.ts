import type { LiveSession } from './roster.js';
import type { TimedEvent } from './stream-view.js';

/**
 * WHERE A CALL WITHOUT AN END STANDS (Tynn #1296). The ledger holds what the provider said; a call it never answered stays
 * `in_progress` there for good, and a row that read only that said "running" of a turn long over. What is true of it is in
 * the session: a call can run only in the process that asked for it and, unless a subagent asked, in the turn that did.
 */
export type OpenCallState = 'running' | 'approval' | 'no-answer';

/** What the session says about its open calls: plain values, so a push that changes none of them draws nothing again. */
export interface CallsNow {
    /** The process is up. */
    readonly up: boolean;
    /** When it was started; `null` = not known. */
    readonly upSince: number | null;
    /** A turn is open. */
    readonly inTurn: boolean;
    /** The call an approval is asked for; `null` = none, or the request did not name it. */
    readonly asks: string | null;
}

export function callsNow(session: LiveSession | null): CallsNow {
    return {
        up: session?.running === true,
        upSince: session?.startedAt ?? null,
        // A turn open by Genie's own record counts, whatever the state word reads (Tynn #699); so does one that waits.
        inTurn: session !== null && (session.turnState === 'working' || session.inTurn === true || session.pendingApproval !== null),
        asks: session?.pendingApproval?.toolCallId ?? null,
    };
}

/** When the newest turn in `rows` began; `null` = no turn marker, or one without a time. */
export function lastTurnAt(rows: readonly TimedEvent[]): number | null {
    for (let i = rows.length - 1; i >= 0; i -= 1) if (rows[i]!.event.kind === 'turn') return rows[i]!.at;
    return null;
}

/** Where a call stands that the ledger has no end for; `undefined` = it has one, or the row is no call. */
export function openCallState(row: TimedEvent, now: CallsNow, turnAt: number | null): OpenCallState | undefined {
    const e = row.event;
    if (e.kind !== 'tool' || (e.status !== 'pending' && e.status !== 'in_progress')) return undefined;
    const before = (at: number | null): boolean => at !== null && row.at !== null && row.at < at;
    if (!now.up || before(now.upSince)) return 'no-answer';
    if (now.asks !== null && now.asks === e.toolCallId) return 'approval';
    // A subagent in the background works on after the turn that started it.
    if (e.parentToolCallId !== undefined) return 'running';
    return !now.inTurn || before(turnAt) ? 'no-answer' : 'running';
}
