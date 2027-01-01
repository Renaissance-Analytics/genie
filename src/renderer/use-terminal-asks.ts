import { useEffect, useRef } from 'react';
import { ASKING_TAIL, needsPerson, showTerminalRoute, TERMINAL_NEEDS_YOU } from '../core/terminal-surface.js';
import type { GenieBridge } from './bridge.js';
import type { Raise } from './small-notices.js';

/** How long a computer has to say whether a terminal still asks. */
const ANSWER_MS = 3_000;

/**
 * Whether it still runs, and what it printed last still asks. One that was opened for the person waits for them as long as it
 * runs. A computer that does not answer has not said that it is gone, so it is said: nothing is hidden on a guess (Tynn #1768).
 */
async function stillAsks(bridge: GenieBridge | undefined, workspaceId: string, terminalId: string, forPerson: boolean): Promise<boolean> {
    if (!bridge) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const asked = bridge.terminals.attach(workspaceId, terminalId).then((now) => now !== null && (forPerson || needsPerson(now.scrollback.slice(-ASKING_TAIL))), () => true);
    return Promise.race([asked, new Promise<boolean>((done) => { timer = setTimeout(() => done(true), ANSWER_MS); })]).finally(() => clearTimeout(timer));
}

/**
 * A TERMINAL AN AGENT STARTED NEEDS THE PERSON (Tynn #722): main sends it to the window in use. A one-click Show terminal opens
 * that workspace's Terminals tab; nothing moves on its own (core/view-requests.ts). During Do Not Disturb it waits, and is said
 * when that ends if it still asks (Tynn #1768, small-notices.ts).
 */
export function useTerminalAsks(bridge: GenieBridge | undefined, raise: Raise): void {
    // It is asked about on the link there is then: the one it came over may have been made again since.
    const link = useRef(bridge);
    link.current = bridge;
    useEffect(() => bridge?.onAction?.((action) => {
        if (action.kind !== TERMINAL_NEEDS_YOU || !action.workspaceId) return;
        const workspaceId = action.workspaceId, terminalId = action.terminalId ?? '', route = showTerminalRoute(workspaceId);
        raise({
            key: `terminal:${terminalId}`, needs: true, still: () => stillAsks(link.current, workspaceId, terminalId, action.forPerson === true),
            toast: { title: `${action.agentName ?? 'An agent'} needs you in a terminal`, body: 'A terminal is waiting for you: a login, a code or a question.', action: { label: 'Show terminal', run: () => { window.location.hash = `#${route}`; } } },
        });
    }), [bridge, raise]);
}
