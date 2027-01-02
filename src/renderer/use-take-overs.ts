import { useCallback, useRef, useState } from 'react';
import type { NeedsTool } from '../core/provider-program.js';

/**
 * A Take Over the person asked for. `refused` null: it is being opened; else why it did not open, until they have read it. `needs`: what
 * they can install for it. `signIn`: it is the provider's sign-in that did not open for that (Tynn #1767).
 */
export interface TakeOverAsk { readonly agentId: string; readonly refused: string | null; readonly needs?: NeedsTool; readonly signIn?: true }
type Opened = { ok: true; terminalId: string; ticket?: string; route?: string };

export interface TakeOverPorts {
    ask(agentId: string): Promise<Opened | { ok: false; reason: string; needs?: NeedsTool }>;
    opened(answer: Opened): void;
    /** This window shows a refusal somewhere of its own already. */
    saidElsewhere(): boolean;
}

/**
 * THE TAKE OVERS BEING OPENED (Tynn #1230). The agent's Tynn key may take a while to come, so the press shows at once; another
 * press meanwhile asks for nothing more. What did not open stays said until it is read, and asking again starts over.
 */
export function useTakeOvers(ports: TakeOverPorts) {
    const [asks, setAsks] = useState<readonly TakeOverAsk[]>([]);
    const going = useRef(new Set<string>());
    const now = useRef(ports);
    now.current = ports;
    const put = useCallback((agentId: string, ask: TakeOverAsk | null) => setAsks((had) => [...had.filter((a) => a.agentId !== agentId), ...(ask ? [ask] : [])]), []);
    const start = useCallback((agentId: string): void => {
        if (going.current.has(agentId)) return;
        going.current.add(agentId);
        put(agentId, { agentId, refused: null });
        void now.current.ask(agentId).catch((error: unknown) => ({ ok: false as const, reason: error instanceof Error ? error.message : String(error), needs: undefined })).then((answer) => {
            going.current.delete(agentId);
            // What can be installed is offered here: where else it is said has no button for that.
            put(agentId, answer.ok || (answer.needs === undefined && now.current.saidElsewhere()) ? null : { agentId, refused: answer.reason, ...(answer.needs ? { needs: answer.needs } : {}) });
            if (answer.ok) now.current.opened(answer);
        });
    }, [put]);
    const dismiss = useCallback((agentId: string) => put(agentId, null), [put]);
    /** The provider's sign-in, asked elsewhere, misses what Genie can install. */
    const signInNeeds = useCallback((agentId: string, refused: string, needs: NeedsTool) => put(agentId, { agentId, refused, needs, signIn: true }), [put]);
    return { asks, start, dismiss, signInNeeds };
}
