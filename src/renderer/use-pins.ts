import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { PinAction, PinAnswer, PinView } from '../core/pins.js';
import type { PinsBridge } from './bridge.js';

/**
 * WHAT IS PINNED, AS THIS WINDOW DRAWS IT (Tynn #1611): what genie-host last answered, nothing more. What the person does is
 * posted to the host, and its answer comes back once the pins were read again, so a button stops working as its result shows.
 *
 * `pins` is null while the host has shown none: it is an older one, or this window may not see them. Then there is no
 * Pinned tab and no pin on a message, rather than an empty place that promises something.
 */
export interface PinsState {
    readonly pins: readonly PinView[] | null;
    /** Why the host cannot read them, in its words. */
    readonly problem: string | null;
    act(action: PinAction): Promise<PinAnswer>;
}
const NONE: PinsState = { pins: null, problem: null, act: async () => ({ ok: false, reason: 'This window has no connection to Genie yet' }) };

export const PinsContext = createContext<PinsState>(NONE);
export const usePinned = (): PinsState => useContext(PinsContext);

export function usePins(bridge: PinsBridge | undefined): PinsState {
    const [read, setRead] = useState<Pick<PinsState, 'pins' | 'problem'>>(NONE);
    const again = useRef<() => Promise<void>>(async () => {});
    useEffect(() => {
        setRead(NONE);
        if (!bridge) return;
        let live = true, asked = 0, shown = 0;
        // Reads can cross: the answer to an older one never replaces a newer one's.
        const ask = async (): Promise<void> => {
            const n = (asked += 1);
            const view = await bridge.list().catch(() => null);
            if (!live || n < shown || view === null) return;
            shown = n;
            setRead({ pins: view.pins, problem: view.problem ?? null });
        };
        again.current = ask;
        const off = bridge.subscribe(() => { void ask(); });
        return () => { live = false; again.current = async () => {}; off(); };
    }, [bridge]);
    const act = useCallback(async (action: PinAction): Promise<PinAnswer> => {
        if (!bridge) return NONE.act(action);
        const answer = await bridge.act(action);
        if (answer.ok) await again.current();
        return answer;
    }, [bridge]);
    return useMemo(() => ({ ...read, act }), [read, act]);
}
