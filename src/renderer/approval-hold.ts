import { createContext, useContext, useLayoutEffect, useSyncExternalStore } from 'react';

/** How long a request's buttons are off once it is drawn, and every other card's after an answer is pressed. */
export const REST_MS = 500;

/**
 * A PRESS IS FOR WHAT THE PERSON SAW (Tynn #1332). A card that has just come up, or that moved because the one below it went,
 * may lie under a mouse that is about to press again. So a request's answers rest for {@link REST_MS} from when it is first
 * drawn in this window, and all of them rest as long after an answer was pressed. The A and D keys ask here as the buttons do.
 */
export class ApprovalHold {
    private readonly drawnAt = new Map<string, 'resting' | 'rested'>();
    private readonly told = new Set<() => void>();
    private after: ReturnType<typeof setTimeout> | null = null;

    /** Whether the answers of this request are off now. One that was never drawn is one nobody has read. */
    readonly off = (request: string): boolean => this.after !== null || this.drawnAt.get(request) !== 'rested';
    /** An answer was pressed a moment ago, whichever request it was for. */
    readonly justPressed = (): boolean => this.after !== null;

    readonly drawn = (request: string): void => {
        if (this.drawnAt.has(request)) return;
        this.drawnAt.set(request, 'resting');
        setTimeout(() => { this.drawnAt.set(request, 'rested'); this.tell(); }, REST_MS);
    };

    readonly pressed = (): void => {
        if (this.after !== null) clearTimeout(this.after);
        this.after = setTimeout(() => { this.after = null; this.tell(); }, REST_MS);
        this.tell();
    };

    readonly subscribe = (tell: () => void): (() => void) => { this.told.add(tell); return () => { this.told.delete(tell); }; };
    private tell(): void { for (const one of [...this.told]) one(); }
}

/** The window's own. A card drawn outside a window (`null`) rests for nothing. */
export const ApprovalHoldContext = createContext<ApprovalHold | null>(null);

const never = (): (() => void) => () => {};
const live = (): boolean => false;

/** For the card that draws `request`: whether its answers are off, and what to say when one is pressed. */
export function useApprovalHold(request: string): { off: boolean; pressed: () => void } {
    const hold = useContext(ApprovalHoldContext);
    const off = useSyncExternalStore(hold?.subscribe ?? never, () => hold !== null && hold.off(request), live);
    useLayoutEffect(() => { hold?.drawn(request); }, [hold, request]);
    return { off, pressed: () => { hold?.pressed(); } };
}
