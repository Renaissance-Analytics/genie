import { useRef, useState } from 'react';
import type { Published } from '../core/agi-remote.js';
import { lineLost, whyNot } from './components/HostButton.js';
import { refusalReason } from './site-actions.js';

/** Said in the window, when the dialog that asked is gone. It may come an hour later, so it stays until it is closed. */
export interface AddedLater { readonly title: string; readonly body: string; readonly stays: true }

type Answer = { readonly ok: true; readonly published?: Published } | { readonly ok: false; readonly reason: string };

const unanswered = (name: string, reason: string | null): AddedLater => ({ title: `No answer about ${name}`, body: `It may still be added. Look in the sidebar before you try again.${reason === null ? '' : ` (${reason})`}`, stays: true });

/**
 * A WORKSPACE BEING ADDED, ASKED FOR IN A DIALOG THAT MAY BE CLOSED BEFORE IT IS DONE (Tynn #1285). Its answer belongs to the visit it
 * was asked in: afterwards it opens nothing, and only what went wrong is said, by `onLater`. The workspace itself is in the sidebar.
 *
 * A call that fails is NO ANSWER, never a no, and so is a connection that closed, which a window on another machine gets as an answer:
 * only the host's own answer says that it was not added. Until then it may go on there.
 */
export function useAdding(onLater: (said: AddedLater) => void) {
    const visit = useRef(0), turns = useRef(new Map<string, number>());
    /** By what was asked: how many have no answer from the host. */
    const open = useRef(new Map<string, number>());
    const [asked, setAsked] = useState(false), [error, setError] = useState<string | null>(null);
    return {
        /** Asked in this visit, and not answered. */
        asked, error, setError,
        /** The host may be at it, asked for here in any visit: it has not answered, or its answer was lost. */
        mayGoOn: (of: string): boolean => (open.current.get(of) ?? 0) > 0,
        /** The dialog closed, or is about something else now. */
        leave: () => { visit.current += 1; setAsked(false); setError(null); },
        /** `of`: which one it is, as its button says. `gone`: the host refused it after the dialog closed, and is not at it. */
        ask: async <R extends Answer>(of: string, name: string, send: () => Promise<R>, done: (added: Extract<R, { ok: true }>) => void, gone?: () => void): Promise<void> => {
            const at = visit.current, turn = (turns.current.get(of) ?? 0) + 1;
            turns.current.set(of, turn);
            open.current.set(of, (open.current.get(of) ?? 0) + 1);
            setAsked(true); setError(null);
            let answer: Answer;
            try {
                answer = await send();
                if (!answer.ok && lineLost(answer.reason)) throw new Error(answer.reason);
            } catch (why) {
                if (turns.current.get(of) !== turn) return;
                if (at === visit.current) { setAsked(false); setError(whyNot(why)); return; }
                onLater(unanswered(name, lineLost(why) ? null : refusalReason(why)));
                return;
            }
            open.current.set(of, Math.max(0, (open.current.get(of) ?? 0) - 1));
            const here = at === visit.current;
            if (answer.ok) {
                // Pressed again when no answer came: that press is refused, the workspace being there, and has nothing to say.
                turns.current.set(of, (turns.current.get(of) ?? turn) + 1); open.current.delete(of);
                if (here) { setAsked(false); done(answer as unknown as Extract<R, { ok: true }>); return; }
                const problems = answer.published?.problems ?? [];
                if (problems.length > 0) onLater({ title: `${name} was added`, body: problems.map((p) => p.message).join(' '), stays: true });
                return;
            }
            if (turns.current.get(of) !== turn) return;
            if (here) { setAsked(false); setError(answer.reason); return; }
            // A no to the second press says nothing about the first, when that one has no answer.
            if ((open.current.get(of) ?? 0) > 0) { onLater(unanswered(name, answer.reason)); return; }
            onLater({ title: 'The workspace was not added', body: `${name}: ${answer.reason}`, stays: true });
            gone?.();
        },
    };
}
