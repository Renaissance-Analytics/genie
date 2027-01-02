import type { HandEvent, HandledMark, SecurityAlert, SecurityNoticeBook } from '../core/security-notices.js';
import { OS_WORKSPACE } from '../core/os-agent.js';
import type { IssueWatchSecurity } from './issue-watch-host.js';

/** How often GitHub is asked about every alert it has not closed. */
export const SECURITY_RECHECK_MS = 10 * 60_000;
/** How often the alerts are looked at for what time alone changes: a day passed, nobody took it. */
export const SECURITY_TICK_MS = 15_000;

export interface SecurityAlertsPorts {
    readonly book: SecurityNoticeBook;
    /** An alert's own record on GitHub, on the person's sign-in; it throws when GitHub cannot be read. */
    readonly read: (path: string) => Promise<unknown>;
    /** The Tynn projects with an awake workspace here (main/awake-projects.ts, Tynn #1662). Absent = every project is here. */
    readonly awake?: () => ReadonlySet<string>;
    readonly every?: (run: () => void, ms: number) => () => void;
    /** The Tynn project of a workspace; `null` = it is in none. */
    readonly projectOf: (workspaceId: string) => string | null;
}

/**
 * GENIE-HOST'S SECURITY ALERTS (Tynn #1118, #1195): the book (core/security-notices.ts) fed by IssueWatch and its delivery, and
 * re-read from GitHub, whose word alone closes one or opens it again: when it arrives, when it leaves Tynn's list or comes
 * back to it, when an agent says it dealt with it, and every ten minutes. All but the last read just that alert, at once,
 * whether or not a pass is under way.
 */
export class SecurityAlertsHost implements IssueWatchSecurity {
    readonly #ports: SecurityAlertsPorts;
    #pass: Promise<void> | null = null;
    #awake: ReadonlySet<string> | null = null;
    readonly #woke = new Set<(projectIds: readonly string[]) => void>();

    constructor(ports: SecurityAlertsPorts) {
        this.#ports = ports;
        this.look();
    }

    /** Which workspaces are awake, read again: at the start, when one falls asleep or wakes, and with the clock. */
    look(): void {
        if (!this.#ports.awake) return;
        const now = this.#ports.awake(), was = this.#awake;
        this.#awake = now;
        const back = this.#ports.book.here(now);
        if (back.length > 0) this.#reread(back);
        const woke = [...now].filter((id) => was !== null && !was.has(id));
        if (woke.length > 0) for (const l of [...this.#woke]) l(woke);
    }

    here(projectId: string): boolean {
        return this.#awake?.has(projectId) ?? true;
    }

    onWoke(listener: (projectIds: readonly string[]) => void): () => void {
        this.#woke.add(listener);
        return () => { this.#woke.delete(listener); };
    }

    heard(alerts: readonly SecurityAlert[]): void {
        if (this.#ports.book.add(alerts)) this.#reread(alerts.map((a) => a.key));
    }

    listed(projectId: string, keys: readonly string[]): void {
        const again = this.#ports.book.listed(keys, projectId);
        if (again.length > 0) this.#reread(again);
    }

    offered(keys: readonly string[]): void {
        this.#ports.book.offered(keys);
    }

    onReopened(listener: (key: string) => void): () => void {
        return this.#ports.book.onReopened(listener);
    }

    gone(keys: readonly string[]): void {
        this.#ports.book.unlisted(keys);
        this.#reread(keys);
    }

    hand(event: HandEvent): void {
        this.#ports.book.hand(event);
    }

    unheld(): ReadonlySet<string> {
        return this.#ports.book.unheld();
    }

    /**
     * An agent's word on an alert (`checkIssues` handled): shown beside it, and GitHub is asked. It answers for its own workspace's alerts
     * (Tynn #1762): those of the workspace's Tynn project; one whose project is not known yet, when it was given to this agent. Genie's own
     * assistant looks after every workspace and answers for any.
     */
    handled(ref: string, mark: HandledMark, by: { readonly workspaceId: string; readonly agentId: string }): boolean | 'ambiguous' {
        const project = by.workspaceId === OS_WORKSPACE ? null : this.#ports.projectOf(by.workspaceId);
        const own = (alert: SecurityAlert): boolean => by.workspaceId === OS_WORKSPACE
            || ((alert.projects ?? []).length > 0 ? project !== null && alert.projects!.includes(project) : (alert.hands ?? []).some((h) => h.id === by.agentId));
        const hit = this.#ports.book.handled(ref, mark, own);
        if (hit === null) return false;
        if (typeof hit === 'string') return hit;
        this.#reread([hit.key]);
        return true;
    }

    /** The passes and the clock, from now; the answer stops them. */
    start(): () => void {
        const every = this.#ports.every ?? ((run, ms) => { const timer = setInterval(run, ms); timer.unref?.(); return () => { clearInterval(timer); }; });
        const stops = [every(() => { this.#all(); }, SECURITY_RECHECK_MS), every(() => { this.look(); this.#ports.book.tick(); }, SECURITY_TICK_MS)];
        this.#all();
        return () => { for (const stop of stops) stop(); };
    }

    #reread(keys: readonly string[]): void {
        void this.#ports.book.recheck(this.#ports.read, keys);
    }

    #all(): void {
        this.#pass ??= this.#ports.book.recheck(this.#ports.read).finally(() => { this.#pass = null; });
    }
}
