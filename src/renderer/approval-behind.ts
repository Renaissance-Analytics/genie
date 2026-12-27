import { createContext } from 'react';

/** The approvals that wait behind "+N more" of the notices at the bottom left: no card of theirs is drawn there (Tynn #1342). */
export interface ApprovalsBehind {
    /** The Deck ids of those. */
    readonly ids: ReadonlySet<string>;
    readonly more: number;
    /** Draws them all, as the "+N more" button does. */
    readonly show: () => void;
}
/** The window's own; `null` where it has no such notices. */
export const ApprovalsBehindContext = createContext<ApprovalsBehind | null>(null);
