import { createContext, useContext, useEffect } from 'react';
import type { ToolchainRefusal } from './features.js';
import { useAtComputer } from './shown-computer.js';

/**
 * WHICH REFUSALS THE PERSON PUT AWAY (Tynn #1285). The host goes on saying why until the next press, so what was put away is known here,
 * and by the window rather than by the page: another page and back does not bring one back. Each computer has its own. One the host
 * says no more is forgotten, so it is said when it comes again.
 */
export const refusalKey = (r: ToolchainRefusal): string => `${r.tool} ${r.version ?? ''} ${r.reason}`;

type Told = { readonly refusals?: readonly ToolchainRefusal[] } | null | undefined;
export type PutAway = readonly [readonly string[], (next: (now: readonly string[]) => readonly string[]) => void];
const NONE: readonly string[] = [];

export function usePutAwayOf(at: string, toolchain: Told): PutAway {
    const state = useAtComputer(at, NONE), [, set] = state;
    // Nothing read yet says nothing.
    const told = toolchain ? JSON.stringify((toolchain.refusals ?? []).map(refusalKey)) : null;
    useEffect(() => {
        if (told === null) return;
        const said = JSON.parse(told) as string[];
        set((away) => (away.every((key) => said.includes(key)) ? away : away.filter((key) => said.includes(key))));
    }, [told, set]);
    return state;
}

/** The window's own; a page drawn without one keeps them itself. */
export const PutAwayContext = createContext<PutAway | null>(null);
export function usePutAway(toolchain: Told): PutAway {
    const own = usePutAwayOf('', toolchain);
    return useContext(PutAwayContext) ?? own;
}
