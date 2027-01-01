import { useEffect, useRef } from 'react';
import { ASKING_TAIL, needsPerson, showTerminalRoute, TERMINAL_NEEDS_YOU } from '../core/terminal-surface.js';
import type { GenieBridge } from './bridge.js';
import type { AlertShown } from './use-alerts.js';

interface Ask { readonly on: GenieBridge; readonly workspaceId: string; readonly terminalId: string; readonly agentName: string; readonly forPerson: boolean }

/**
 * Whether it still runs, and what it printed last still asks. One that was opened for the person waits for them as long as it
 * runs. `null`: the computer did not say, and that is not "gone".
 */
async function stillAsks(ask: Ask): Promise<boolean | null> {
    try {
        const now = await ask.on.terminals.attach(ask.workspaceId, ask.terminalId);
        return now !== null && (ask.forPerson || needsPerson(now.scrollback.slice(-ASKING_TAIL)));
    } catch { return null; }
}

/**
 * A TERMINAL AN AGENT STARTED NEEDS THE PERSON (Tynn #722): main sends it to the window in use. A one-click Show terminal opens
 * that workspace's Terminals tab; nothing moves on its own (core/view-requests.ts).
 *
 * `quiet`: Do Not Disturb is on, or not known yet. It waits here then, and is said when that goes off, if it still asks (Tynn
 * #1768). It is said only while the window shows the computer it came from: after a switch it waits until the window is back.
 */
export function useTerminalAsks(bridge: GenieBridge | undefined, quiet: boolean, show: (toast: AlertShown) => void): void {
    const held = useRef(new Map<string, Ask>());
    const now = useRef({ bridge, quiet, show });
    now.current = { bridge, quiet, show };
    const say = useRef((ask: Ask): void => {
        if (now.current.quiet || now.current.bridge !== ask.on) { held.current.set(ask.terminalId, ask); return; }
        const route = showTerminalRoute(ask.workspaceId);
        now.current.show({ title: `${ask.agentName} needs you in a terminal`, body: 'A terminal is waiting for you: a login, a code or a question.', action: { label: 'Show terminal', run: () => { window.location.hash = `#${route}`; } } });
    });
    useEffect(() => bridge?.onAction?.((action) => {
        if (action.kind !== TERMINAL_NEEDS_YOU || !action.workspaceId) return;
        say.current({ on: bridge, workspaceId: action.workspaceId, terminalId: action.terminalId ?? '', agentName: action.agentName ?? 'An agent', forPerson: action.forPerson === true });
    }), [bridge]);
    useEffect(() => {
        if (quiet) return;
        for (const ask of [...held.current.values()].filter((a) => a.on === bridge)) {
            held.current.delete(ask.terminalId);
            void stillAsks(ask).then((asking) => {
                if (asking === null) held.current.set(ask.terminalId, ask);
                else if (asking) say.current(ask);
            });
        }
    }, [quiet, bridge]);
}
