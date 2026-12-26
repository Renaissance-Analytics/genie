import { useRef, useState } from 'react';
import type { Published } from '../core/agi-remote.js';
import { whyNot } from './components/HostButton.js';

/** Said in the window, when the dialog that asked is gone. */
export interface AddedLater { readonly title: string; readonly body: string; readonly stays?: true }

type Answer = { readonly ok: true; readonly published?: Published } | { readonly ok: false; readonly reason: string };

/**
 * A WORKSPACE BEING ADDED, ASKED FOR IN A DIALOG THAT MAY BE CLOSED BEFORE IT IS DONE (Tynn #1285). Its answer belongs to the visit it
 * was asked in: afterwards it opens nothing, and only what went wrong is said, by `onLater`. The workspace itself is in the sidebar.
 */
export function useAdding(onLater: (said: AddedLater) => void) {
    const visit = useRef(0), turns = useRef(new Map<string, number>());
    const [asked, setAsked] = useState(false), [error, setError] = useState<string | null>(null);
    return {
        /** Asked in this visit, and not answered. */
        asked, error, setError,
        /** The dialog closed, or is about something else now. */
        leave: () => { visit.current += 1; setAsked(false); setError(null); },
        /** `of`: which one it is, as its button says. `gone`: it was refused after the dialog closed. */
        ask: async <R extends Answer>(of: string, name: string, send: () => Promise<R>, done: (added: Extract<R, { ok: true }>) => void, gone?: () => void): Promise<void> => {
            const at = visit.current, turn = (turns.current.get(of) ?? 0) + 1;
            turns.current.set(of, turn);
            setAsked(true); setError(null);
            let answer: Answer;
            try { answer = await send(); } catch (why) { answer = { ok: false, reason: whyNot(why) }; }
            const here = at === visit.current;
            if (answer.ok) {
                // Pressed again when no answer came: that press is refused, the workspace being there, and has nothing to say.
                turns.current.set(of, (turns.current.get(of) ?? turn) + 1);
                if (here) { setAsked(false); done(answer as unknown as Extract<R, { ok: true }>); return; }
                const problems = answer.published?.problems ?? [];
                if (problems.length > 0) onLater({ title: `${name} was added`, body: problems.map((p) => p.message).join(' ') });
                return;
            }
            if (turns.current.get(of) !== turn) return;
            if (here) { setAsked(false); setError(answer.reason); return; }
            onLater({ title: 'The workspace was not added', body: `${name}: ${answer.reason}` });
            gone?.();
        },
    };
}
