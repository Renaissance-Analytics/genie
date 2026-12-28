import type { DeckItem } from './deck.js';
import type { MainErrorBook } from './main-errors.js';

/**
 * AN ERROR IN GENIE-HOST THAT NOTHING CAUGHT, IN WORDS (Tynn #1362). genie-host logs it and keeps running (its MainErrorBook,
 * core/main-errors.ts), and says so in the main window of everyone with full control of this machine, on this computer or another.
 *
 * WHAT IS SAID IS FIXED. An error's message, stack and paths can hold a token or a private folder's name, so none of them is
 * ever here: only that it happened, how often, and where the log is. Dismiss puts it away on the host, for everyone.
 */
export const HOST_ERROR_DECK_PREFIX = 'genie:host-error:';
/** The item that says how many more there were than the book holds. */
export const HOST_ERRORS_MORE_ID = `${HOST_ERROR_DECK_PREFIX}more`;
/** A window that knows these items says so in its hello; one from before is sent none. */
export const CAP_HOST_ERRORS = 'host-errors';

export interface HostErrorViewer {
    /** The window is on this machine, so it can open the log; any other is told which machine has it. */
    readonly here: boolean;
    readonly host: string;
    readonly version: string;
}

/** The issue draft Report opens: what the person did, and the version. Nothing of the error. */
export function hostErrorReportUrl(version: string): string {
    const query = new URLSearchParams({ title: `[v${version}] Genie’s background host recovered from an internal error`, body: 'What were you doing when this happened?\n\nWhat did you expect, and what happened instead?\n\nTechnical details remain in your local Genie log. Review any details you choose to share before submitting this issue.' });
    return `https://github.com/Renaissance-Analytics/genie/issues/new?${query}`;
}

export function hostErrorItems(book: Pick<MainErrorBook, 'list' | 'replaced'>, viewer: HostErrorViewer): DeckItem[] {
    const log = `The details are in the log on ${viewer.here ? 'this computer' : viewer.host}.`;
    const openLog = viewer.here ? [{ id: 'open-log', label: 'Open the log', tone: 'neutral' as const }] : [];
    const report = { id: 'report', label: 'Report', tone: 'neutral' as const, link: hostErrorReportUrl(viewer.version) };
    const dismiss = { id: 'dismiss', label: 'Dismiss', tone: 'neutral' as const };
    const base = { source: 'genie' as const, notice: 'info' as const, agentId: null, agentName: null, workspaceId: null, blocking: false, priority: 'high' as const, forwardedFrom: null };
    const errors = book.list();
    const items: DeckItem[] = errors.map((e) => ({
        ...base,
        id: HOST_ERROR_DECK_PREFIX + e.id.slice(e.id.lastIndexOf(':') + 1),
        title: viewer.here ? 'Genie’s background host recovered from an internal error.' : `Genie on ${viewer.host} recovered from an internal error.`,
        detail: `Genie went on, but something may not have finished.${e.count > 1 ? ` This happened ${e.count} times.` : ''} ${log}`,
        at: e.firstAt,
        answer: { kind: 'inline', options: [...openLog, report, dismiss] },
    }));
    if (book.replaced > 0) {
        items.push({
            ...base,
            id: HOST_ERRORS_MORE_ID,
            title: `Genie’s background host${viewer.here ? '' : ` on ${viewer.host}`} recovered from ${book.replaced} more ${book.replaced === 1 ? 'error' : 'errors'} than Genie lists.`,
            detail: log,
            at: errors.reduce((last, e) => Math.max(last, e.lastAt), 0),
            answer: { kind: 'inline', options: [...openLog, dismiss] },
        });
    }
    return items;
}
