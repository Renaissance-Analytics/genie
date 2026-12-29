import { useCallback, useEffect, useRef } from 'react';
import { approvalKey, refusalWords, withAnswer, type AnswerRefused, type ApprovalAnswered, type ApprovalAnswering, type ApprovalRefusal, type ApprovalShown } from '../core/approval-answering.js';
import { SILENT_MS } from '../core/sent-answers.js';
import { useAtComputer } from './shown-computer.js';

const NONE: readonly ApprovalAnswering[] = [];
type Send = (agentId: string, optionId: string, note: string, request: string | null) => Promise<ApprovalAnswered>;

/**
 * THE ANSWERS A WINDOW HAS SENT, and the host's last refusal (`core/approval-answering.ts`). Every surface of the window (the
 * agent's page, its chat, the Deck's rows, the notices, the A/D keys) answers through `answer`, with the approval it shows.
 *
 * FROM THE PRESS UNTIL THE CARD GOES ITS BUTTONS ARE OFF (Tynn #1332): the host's yes comes before the next picture, so a
 * taken answer stays in `answering`, and a second press is the first one. A refusal ends it, and so does a host that says
 * nothing for {@link SILENT_MS}. All of it is the computer's it was answered on (`at`, shown-computer.ts). A host from before requests had ids asks again under the same name: there the yes ends it.
 */
export function useApprovalAnswers(send: Send, at = ''): {
    answering: readonly ApprovalAnswering[];
    refusal: ApprovalRefusal | null;
    answer: (agentId: string, optionId: string, note: string, approval: ApprovalShown | null) => Promise<AnswerRefused | null>;
} {
    const [answering, setAnswering] = useAtComputer<readonly ApprovalAnswering[]>(at, NONE);
    const [refusal, setRefusal] = useAtComputer<ApprovalRefusal | null>(at, null);
    const going = useRef(new Map<string, Promise<AnswerRefused | null>>());
    const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
    useEffect(() => () => { for (const t of timers.current) clearTimeout(t); }, []);
    const how = useRef(send);
    how.current = send;
    const answer = useCallback((agentId: string, optionId: string, note: string, approval: ApprovalShown | null): Promise<AnswerRefused | null> => {
        const key = approvalKey(approval), request = approval?.request ?? null, name = `${at} ${agentId} ${key}`;
        const already = going.current.get(name);
        if (already) return already;
        const flight: ApprovalAnswering = { agentId, key, optionId };
        const over = (): void => {
            if (going.current.get(name) === went) going.current.delete(name);
            setAnswering((now) => now.filter((f) => f !== flight));
        };
        const quiet = setTimeout(() => { timers.current.delete(quiet); over(); }, SILENT_MS);
        const heard = (): void => { clearTimeout(quiet); timers.current.delete(quiet); };
        const refused = (reason: string, next?: string): AnswerRefused => {
            heard();
            over();
            setRefusal({ agentId, key, reason, ...(next ? { next } : {}) });
            return { reason, ...(next ? { next } : {}) };
        };
        const went: Promise<AnswerRefused | null> = how.current(agentId, optionId, note, request).then(
            (r) => {
                if (!r.ok) return refused(refusalWords(r), r.waiting);
                heard();
                if (request === null) over();
                else setAnswering((now) => withAnswer(now, flight));
                return null;
            },
            // Electron wraps a handler's throw as "Error invoking remote method '<channel>': Error: <reason>".
            (error: unknown) => refused(refusalWords({ ok: false, reason: (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '') })),
        );
        timers.current.add(quiet);
        going.current.set(name, went);
        setAnswering((now) => withAnswer(now, flight));
        setRefusal(null);
        return went;
    }, [at, setAnswering, setRefusal]);
    return { answering, refusal, answer };
}
