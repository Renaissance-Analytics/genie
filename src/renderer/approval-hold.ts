import { approvalKey, type ApprovalShown } from '../core/approval-answering.js';
import { createContext, useContext, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { useShown } from './kept-tabs.js';
import { CardReadContext } from './card-read.js';

/** How long a request's buttons are off once it is on the screen, and every other card's after an answer is pressed. */
export const REST_MS = 500;
/** The longest a request rests after it first came up, however often a card of it does, and where no frame is drawn. */
export const REST_AT_MOST_MS = 1_500;

/** Once what was just drawn is on the screen: the second frame says that the first has been painted. */
function afterPaint(then: () => void): () => void {
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(then); });
    return () => cancelAnimationFrame(frame);
}

/**
 * A PRESS IS FOR WHAT THE PERSON SAW (Tynn #1332). A card that has just come up, or that moved because the one below it went,
 * may lie under a mouse that is about to press again. So a request's answers rest for {@link REST_MS} from when it is on the
 * screen, and all of them rest as long after an answer was pressed. The A and D keys ask here as the buttons do.
 *
 * The chat, the page and a notice draw one request a moment apart, so while it rests each card of it that comes up begins the
 * rest again, for {@link REST_AT_MOST_MS} in all. Once live it is live: no later card of it turns its buttons off.
 */
export class ApprovalHold {
    private readonly requests = new Map<string, 'live' | { readonly end: ReturnType<typeof setTimeout>; stop: () => void }>();
    private readonly told = new Set<() => void>();
    /** How many cards of each request are on the screen. */
    private readonly cards = new Map<string, number>();
    /** How many of those the person has not read down to their answers. */
    private readonly unread = new Map<string, number>();
    private after: ReturnType<typeof setTimeout> | null = null;

    /** Whether the answers of this request are off now. One that was never drawn is one nobody has read. */
    readonly off = (request: string): boolean => this.after !== null || this.requests.get(request) !== 'live';
    /** An answer was pressed a moment ago, whichever request it was for. */
    readonly justPressed = (): boolean => this.after !== null;

    /**
     * Whether a card of it is on the screen (Tynn #1342): A and D answer what the person can read, never one that waits behind
     * "+N more" or in a folded chat. One from a host that gives requests no id is taken to be there.
     */
    readonly onScreen = (approval: ApprovalShown): boolean => !approval.request || (this.cards.get(approvalKey(approval)) ?? 0) > (this.unread.get(approvalKey(approval)) ?? 0);
    /** Whether a key may answer it now. */
    readonly answers = (approval: ApprovalShown): boolean => this.onScreen(approval) && (approval.request ? !this.off(approvalKey(approval)) : !this.justPressed());

    /** A card of this request has come up. What it answers is called when that card is gone again. */
    readonly drawn = (request: string): (() => void) => {
        this.count(request, 1);
        this.rest(request);
        return () => this.count(request, -1);
    };

    /** A card of this request is on the screen and its answers are held, so no key answers it there either (Tynn #1744). */
    readonly held = (request: string): (() => void) => {
        const by = (n: 1 | -1): void => { const now = (this.unread.get(request) ?? 0) + n; if (now > 0) this.unread.set(request, now); else this.unread.delete(request); this.tell(); };
        by(1);
        return () => by(-1);
    };

    private count(request: string, by: 1 | -1): void {
        const was = this.cards.get(request) ?? 0;
        if (was + by > 0) this.cards.set(request, was + by); else this.cards.delete(request);
        if (was === 0 || was + by === 0) this.tell();
    }

    private rest(request: string): void {
        const was = this.requests.get(request);
        if (was === 'live') return;
        const rest = was ?? { end: setTimeout(() => this.live(request), REST_AT_MOST_MS), stop: () => {} };
        this.requests.set(request, rest);
        rest.stop();
        rest.stop = afterPaint(() => { const over = setTimeout(() => this.live(request), REST_MS); rest.stop = () => clearTimeout(over); });
    }

    private live(request: string): void {
        const rest = this.requests.get(request);
        if (rest === undefined || rest === 'live') return;
        clearTimeout(rest.end);
        rest.stop();
        this.requests.set(request, 'live');
        this.tell();
    }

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

/**
 * A CARD OF THE COLUMN THAT HAS JUST COME UP takes no answer for {@link REST_MS}, whichever kind it is (Tynn #1744): it may stand where the
 * one before it stood, under a mouse that is about to press. `ApprovalHold` lets a request be live at once in a second place; the corner is not one.
 */
export const RestsContext = createContext(false);

/** Whether a card that is `up` still rests; from the first frame it is drawn in. Another request (`of`) in the same card rests again. Outside a window nothing does. */
export function useComesUp(up: boolean, of: string): boolean {
    const window_ = useContext(ApprovalHoldContext) !== null, [rested, setLive] = useState<string | null>(null), live = rested === of;
    if (!up && rested !== null) setLive(null);
    useLayoutEffect(() => {
        if (!up || !window_) return undefined;
        let over: ReturnType<typeof setTimeout> | undefined;
        const most = setTimeout(() => setLive(of), REST_AT_MOST_MS), stop = afterPaint(() => { over = setTimeout(() => setLive(of), REST_MS); });
        return () => { stop(); clearTimeout(most); clearTimeout(over); };
    }, [up, of, window_]);
    return window_ && up && !live;
}

/** For the card that draws `request`: whether its answers are off, and what to say when one is pressed. */
export function useApprovalHold(request: string): { off: boolean; pressed: () => void } {
    const hold = useContext(ApprovalHoldContext);
    const off = useSyncExternalStore(hold?.subscribe ?? never, () => hold !== null && hold.off(request), live);
    const shown = useShown(), rests = useContext(RestsContext);
    useLayoutEffect(() => (shown ? hold?.drawn(request) : undefined), [hold, request, shown]);
    const { unread } = useContext(CardReadContext);
    useLayoutEffect(() => (shown && unread ? hold?.held(request) : undefined), [hold, request, shown, unread]);
    return { off: off || rests, pressed: () => { hold?.pressed(); } };
}

/** For what says that A and D answer `approval`: whether a card of it is on the screen. */
export function useAnswerKeys(approval: ApprovalShown | null): boolean {
    const hold = useContext(ApprovalHoldContext);
    const now = (): boolean => approval !== null && (hold === null || hold.onScreen(approval));
    return useSyncExternalStore(hold?.subscribe ?? never, now, now);
}
