import { useCallback, useRef, useState } from 'react';

/** A Take Over the person asked for. `refused` null: it is being opened; else why it did not open, until they have read it. */
export interface TakeOverAsk { readonly agentId: string; readonly refused: string | null }
type Opened = { ok: true; terminalId: string; ticket?: string; route?: string };

export interface TakeOverPorts {
    ask(agentId: string): Promise<Opened | { ok: false; reason: string }>;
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
        void now.current.ask(agentId).catch((error: unknown) => ({ ok: false as const, reason: error instanceof Error ? error.message : String(error) })).then((answer) => {
            going.current.delete(agentId);
            put(agentId, answer.ok || now.current.saidElsewhere() ? null : { agentId, refused: answer.reason });
            if (answer.ok) now.current.opened(answer);
        });
    }, [put]);
    const dismiss = useCallback((agentId: string) => put(agentId, null), [put]);
    return { asks, start, dismiss };
}
