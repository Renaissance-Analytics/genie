import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { refusalReason } from './site-actions.js';

/**
 * WHAT THE PERSON TYPED STAYS (Tynn #1287). Three small keepers for the fields and forms of the window; src/core/typed-text.ts
 * names every field and what becomes of its words.
 */

/**
 * A field over a value the host holds. Untouched it follows the host; typed in, it keeps what was typed until the host holds the
 * same, or `put` sets it. So a change from elsewhere never takes the words away.
 */
export function useTyped<T>(now: T): { readonly value: T; readonly put: (value: T) => void } {
    const [typed, setTyped] = useState<{ readonly value: T } | null>(null);
    useEffect(() => { setTyped((t) => (t !== null && Object.is(t.value, now) ? null : t)); }, [now]);
    return { value: typed === null ? now : typed.value, put: (value) => setTyped(Object.is(value, now) ? null : { value }) };
}

/**
 * A browser's address field. It says where the page is, until the person types in it: then a page that moves by itself leaves it
 * alone. Escape puts the page's address back. Once opened, or left behind for the page, it says where the page is again.
 */
export function useAddress(url: string) {
    const [typed, setTyped] = useState<string | null>(null);
    const field = useRef({ here: false, sent: false });
    useEffect(() => { if (!field.current.here || field.current.sent) setTyped(null); field.current.sent = false; }, [url]);
    return {
        value: typed ?? url,
        opened: () => { field.current.sent = true; },
        props: {
            value: typed ?? url,
            onValueChange: (text: string) => { field.current.sent = false; setTyped(text); },
            onFocus: () => { field.current.here = true; },
            onBlur: () => { field.current.here = false; },
            onKeyDown: (event: KeyboardEvent) => { if (event.key === 'Escape') setTyped(null); },
        },
    };
}

/** Why the host said no, or `null` for a yes. */
export async function refusalOf(ask: () => unknown): Promise<string | null> {
    try {
        const answer = await ask();
        if (answer === null || typeof answer !== 'object' || !('ok' in answer) || answer.ok !== false) return null;
        return 'reason' in answer && typeof answer.reason === 'string' ? answer.reason : 'It was not saved, and nothing said why.';
    } catch (error) { return refusalReason(error); }
}

/** A form's one question to the host: asked once at a time, `done` only after a yes, and a no kept until the next try. */
export function useSend(): { readonly busy: boolean; readonly refused: string | null; readonly send: (ask: () => unknown, done: () => void, saved?: () => void) => Promise<void> } {
    const [state, setState] = useState<{ busy: boolean; refused: string | null }>({ busy: false, refused: null });
    const waits = useRef(false), shown = useRef(false);
    useEffect(() => { shown.current = true; return () => { shown.current = false; }; }, []);
    const send = async (ask: () => unknown, done: () => void, saved?: () => void): Promise<void> => {
        if (waits.current) return;
        waits.current = true;
        setState({ busy: true, refused: null });
        const refused = await refusalOf(ask);
        waits.current = false;
        // What was typed was for this save, also when the form is closed by now.
        if (refused === null) saved?.();
        // Closed by the person meanwhile: its answer is not the next form's.
        if (!shown.current) return;
        setState({ busy: false, refused });
        if (refused === null) done();
    };
    return { ...state, send };
}

/**
 * ONE OPEN FORM IS SENT ONCE (Tynn #1547): a second press while the host is at it asks nothing. It can be sent again after the answer,
 * with its problems mended, and the same form opened anew is another one.
 */
export function useSentOnce<A extends unknown[]>(send: (...what: A) => unknown): { readonly busy: boolean; readonly refused: string | null; readonly submit: (...what: A) => void } {
    const { busy, refused, send: ask } = useSend();
    return { busy, refused, submit: (...what) => { void ask(() => send(...what), () => {}); } };
}

/**
 * ONE FORM FOR EACH THING IT IS OPENED FOR (Tynn #1547). Opened for another one while it is open, the first is put aside as it is,
 * with what was typed in it and why it was refused, and is there again when it is opened for that one again. Closed, it is gone. `aside`: another form is in front of it, and it only waits.
 */
export function FormOfEach<T>({ open, of, aside = false, children }: { readonly open: T | null; readonly aside?: boolean; readonly of: (one: T) => string; readonly children: (one: T) => ReactNode }) {
    const [{ was, kept }, keep] = useState<{ readonly was: T | null; readonly kept: ReadonlyMap<string, T> }>({ was: null, kept: new Map() });
    if (open !== was && !aside) {
        const next = new Map(kept);
        if (open !== null) next.set(of(open), open); else if (was !== null) next.delete(of(was));
        keep({ was: open, kept: next });
    }
    const now = open === null ? null : of(open);
    return <>{[...kept].map(([key, one]) => <div key={key} hidden={key !== now}>{children(one)}</div>)}</>;
}

/** The no, beside the field it is about. */
export function FormRefused({ reason }: { reason: string | null }) {
    return reason === null ? null : <p role="alert" data-form-refused="" className="m-0 text-xs text-[var(--danger)]">{reason}</p>;
}
