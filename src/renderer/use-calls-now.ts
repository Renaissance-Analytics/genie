import { useMemo } from 'react';
import { callsNow, type CallsNow } from '../core/call-state.js';
import type { Fidelity } from '../core/dashboard-view.js';
import type { LiveSession } from '../core/roster.js';

/**
 * What the session says of its open calls (core/call-state.ts): the same object until one of its values changes, so a push
 * draws no row again for it. `undefined` unless Genie runs the agent itself: of any other it has no
 * record of turns.
 */
export function useCallsNow(session: LiveSession | null, fidelity: Fidelity | undefined): CallsNow | undefined {
    const { up, upSince, inTurn, asks } = callsNow(session);
    return useMemo(() => (fidelity !== 'declared' ? undefined : { up, upSince, inTurn, asks }), [fidelity, up, upSince, inTurn, asks]);
}
