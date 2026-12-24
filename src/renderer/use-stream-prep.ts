import { useMemo, useRef } from 'react';
import { StreamPrep, type PreparedStream } from '../core/stream-prep.js';
import type { TimedEvent } from '../core/stream-view.js';

/**
 * A RAW ledger's activity, folded once (core/stream-prep.ts): a push reads only the rows it adds. A new object when the
 * ledger changed and the same one while it did not, so key on IT, not on its `rows`, which grow in place.
 */
export function useStreamPrep(ledger: readonly TimedEvent[]): PreparedStream {
    const prep = useRef<StreamPrep | null>(null);
    prep.current ??= new StreamPrep();
    return useMemo(() => prep.current!.update(ledger), [ledger]);
}
