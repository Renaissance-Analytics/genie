import { useEffect, useRef } from 'react';
import type { GenieBridge } from './bridge.js';
import type { Attached } from './reattach.js';

interface Asked {
    /** The terminal Show terminal was pressed for; `null`: none. */
    readonly asked: string | null;
    readonly workspaceId: string;
    readonly terminals: Pick<GenieBridge['terminals'], 'list' | 'attach'>;
    /** Those the window has. */
    readonly open: readonly { readonly id: string }[];
    /** Those that were open when the page was are not all back yet. */
    readonly joining: boolean;
    readonly show: (id: string) => void;
    readonly join: (terminal: Attached) => void;
    readonly refuse: (why: string) => void;
    /** It is in front, or there is nothing to bring there. */
    readonly shown?: (() => void) | undefined;
}

/**
 * THE TERMINAL THAT WAITS FOR THE PERSON, IN FRONT ON ONE PRESS (Tynn #1821). Once those that were open are back: an agent may have
 * opened it since, and then it is joined here. One that has ended is said to have, and nothing else is shown for it.
 */
export function useTerminalAsked(given: Asked): void {
    const { asked, workspaceId, terminals, open, joining } = given;
    const now = useRef(given);
    now.current = given;
    const here = asked !== null && open.some((t) => t.id === asked);
    useEffect(() => {
        if (asked === null || joining) return undefined;
        if (here) { now.current.show(asked); now.current.shown?.(); return undefined; }
        let live = true;
        const over = (why: string): void => { if (live) { now.current.refuse(why); now.current.shown?.(); } };
        terminals.attach(workspaceId, asked).then((t) => {
            if (!t) over('That terminal has ended.');
            else if (live) { now.current.join(t); now.current.shown?.(); }
        }, (error: unknown) => { over(error instanceof Error ? error.message : String(error)); });
        return () => { live = false; };
    }, [asked, here, joining, terminals, workspaceId]);
}
