import type { HandEvent, HandledMark, SecurityAlert, SecurityNoticeBook } from '../core/security-notices.js';
import type { IssueWatchSecurity } from './issue-watch-host.js';

export const SECURITY_RECHECK_MS = 10 * 60_000;
export const SECURITY_TICK_MS = 15_000;

export interface SecurityAlertsPorts {
    readonly book: SecurityNoticeBook;
    readonly read: (path: string) => Promise<unknown>;
    readonly every?: (run: () => void, ms: number) => () => void;
}

/** Tynn #1195, the shape only: genie-host does not use it yet. */
export class SecurityAlertsHost implements IssueWatchSecurity {
    constructor(_ports: SecurityAlertsPorts) {}
    heard(_alerts: readonly SecurityAlert[]): void {}
    gone(_keys: readonly string[]): void {}
    hand(_event: HandEvent): void {}
    unheld(): ReadonlySet<string> { return new Set(); }
    handled(_ref: string, _mark: HandledMark): boolean | 'ambiguous' { return false; }
    start(): () => void { return () => {}; }
}
