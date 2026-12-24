import { useMemo } from 'react';
import { callsNow, type CallsNow } from '../core/call-state.js';
import type { LiveSession } from '../core/roster.js';

/**
 * What the session says of its open calls (core/call-state.ts): the same object until one of its values changes, so a push
 * draws no row again for it. `undefined` for an agent in its own terminal: Genie has no record of its turns.
 */
export function useCallsNow(session: LiveSession | null, fidelity: 'declared' | 'observed' | undefined): CallsNow | undefined {
    const { up, upSince, inTurn, asks } = callsNow(session);
    return useMemo(() => (fidelity === 'observed' ? undefined : { up, upSince, inTurn, asks }), [fidelity, up, upSince, inTurn, asks]);
}
