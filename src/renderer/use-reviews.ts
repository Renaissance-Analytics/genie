import { useCallback, useEffect, useRef, useState } from 'react';
import type { ComplianceBridge, FlowGiven, ReviewsReply, RunReply } from '../core/compliance-view.js';
import { NOT_THERE, saidOf, wordsOf } from './use-compliance.js';

/**
 * THE REVIEWS OF ONE WORKSPACE, FROM ITS HOST (Tynn #520). The page keeps nothing of a run: the host says that one started, went
 * on or ended, and it is read again. So a run that an agent or another window started shows here as well.
 */
export type HostRead<T> = { readonly state: 'reading' } | { readonly state: 'failed'; readonly reason: string } | { readonly state: 'ready'; readonly value: T };
type Answer = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** One answer of the host, asked for when it is first shown and when the window comes back into view. */
export function useHostRead<R extends Answer>(ask: (() => Promise<R>) | undefined): { readonly read: HostRead<Extract<R, { ok: true }>>; readonly again: () => Promise<void> } {
    const [read, setRead] = useState<HostRead<Extract<R, { ok: true }>>>({ state: 'reading' });
    /** An answer to an older question is dropped. */
    const turn = useRef(0);
    const again = useCallback(async (): Promise<void> => {
        const mine = ++turn.current;
        if (!ask) { setRead({ state: 'failed', reason: NOT_THERE }); return; }
        const got = await ask().catch((error: unknown) => ({ ok: false as const, reason: wordsOf(error) }));
        if (turn.current === mine) setRead(got.ok ? { state: 'ready', value: got as Extract<R, { ok: true }> } : { state: 'failed', reason: saidOf(got.reason) });
    }, [ask]);
    useEffect(() => {
        setRead({ state: 'reading' });
        void again();
        const onFocus = () => { void again(); };
        window.addEventListener('focus', onFocus);
        return () => { turn.current += 1; window.removeEventListener('focus', onFocus); };
    }, [again]);
    return { read, again };
}

export interface Reviews {
    readonly read: HostRead<Extract<ReviewsReply, { ok: true }>>;
    readonly again: () => void;
    /** What was pressed, until the host answered and it shows. */
    readonly busy: { readonly flow: string; readonly what: 'run' | 'stop' } | null;
    /** `during`: the start of the run that was going once the host had answered; null, none was. */
    readonly refused: { readonly flow: string; readonly what: 'run' | 'stop'; readonly reason: string; readonly during: string | null } | null;
    /** `given`: what the person filled in, for a Flow that needs it. */
    readonly run: (flow: string, given?: FlowGiven) => void;
    readonly stop: (flow: string) => void;
}

/** `after`: what the person last answered elsewhere on the page, which may have ended a run here; it is read again then. */
export function useReviews(bridge: ComplianceBridge | undefined, workspaceId: string, after: unknown = null): Reviews {
    const latest = useRef<ReviewsReply | null>(null);
    const ask = useCallback(async () => (latest.current = await bridge!.reviews(workspaceId)), [bridge, workspaceId]);
    const { read, again } = useHostRead<ReviewsReply>(bridge ? ask : undefined);
    const [busy, setBusy] = useState<Reviews['busy']>(null);
    const [refused, setRefused] = useState<Reviews['refused']>(null);
    const pressed = useRef(false);
    useEffect(() => bridge?.onRuns((id) => { if (id === workspaceId) void again(); }), [bridge, workspaceId, again]);
    useEffect(() => { if (after !== null) void again(); }, [after, again]);

    const press = useCallback((what: 'run' | 'stop', flow: string, given?: FlowGiven): void => {
        if (!bridge || pressed.current) return;
        pressed.current = true;
        setBusy({ flow, what });
        setRefused(null);
        void (what === 'stop' ? bridge.stop(workspaceId, flow) : given === undefined ? bridge.run(workspaceId, flow) : bridge.run(workspaceId, flow, given)).catch((error: unknown): RunReply => ({ ok: false, reason: wordsOf(error) })).then(async (got) => {
            // What holds now is read before the button is itself again, so it is never offered for what is under way.
            await again();
            pressed.current = false;
            setBusy(null);
            const now = latest.current?.ok ? latest.current.reviews.find((r) => r.id === flow)?.running ?? null : null;
            setRefused(got.ok ? null : { flow, what, reason: saidOf(got.reason), during: now?.started ?? null });
        });
    }, [bridge, workspaceId, again]);
    return { read, again: useCallback(() => { void again(); }, [again]), busy, refused, run: useCallback((flow, given) => press('run', flow, given), [press]), stop: useCallback((flow) => press('stop', flow), [press]) };
}
