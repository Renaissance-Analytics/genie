import type { DeckItem } from './deck.js';
import type { IwItem } from './issue-watch.js';

/** Tynn #1118 (stub, red first): a security alert as a notice of Genie's. */
export const SECURITY_DECK_PREFIX = 'genie:security:';

export interface HandledMark { readonly by: string; readonly verb: string; readonly note: string; readonly at?: number }

export interface SecurityAlert {
    readonly key: string;
    readonly ref: string;
    readonly title: string;
    readonly repo: string | null;
    readonly severity: string | null;
    readonly url: string;
    readonly at: number;
    readonly handled: HandledMark | null;
}

export function securityAlertOf(_item: IwItem, _at: number): SecurityAlert {
    throw new Error('not yet');
}

export function handledLine(_mark: Pick<HandledMark, 'by' | 'verb' | 'note'>): string {
    return '';
}

export class SecurityNoticeBook {
    add(_alerts: readonly SecurityAlert[]): boolean { return false; }
    handled(_ref: string, _mark: HandledMark): boolean { return false; }
    dismiss(_id: string): boolean { return false; }
    items(): DeckItem[] { return []; }
    onChange(_listener: () => void): () => void { return () => {}; }
}
