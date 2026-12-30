import { useEffect, useState } from 'react';
import { NOTICE_INFO_MS } from '../core/genie-notices.js';
import { reachHere, type ReachHere } from '../core/reach-here.js';
import type { HereRow } from './components/ConnectMenu.js';
import type { ActOutcome, FeatureAction, RemoteSection } from './features.js';

/** The card's id among the bottom-left cards. */
export const REACH_CARD = 'reach-here';

export type ReachCardState =
    | { readonly kind: 'offer'; readonly refusal: string | null; readonly busy: boolean }
    | { readonly kind: 'working' } | { readonly kind: 'reachable' }
    /** `again`: it is still off, so Turn on is offered once more; otherwise Genie itself goes on trying. */
    | { readonly kind: 'failed'; readonly reason: string; readonly again: boolean };

export interface Reach {
    readonly host: string;
    readonly here: ReachHere;
    readonly card: ReachCardState | null;
    /** The offer has not been answered: the header says "Not reachable" and opens it. */
    readonly waiting: boolean;
    readonly row: HereRow | undefined;
    show(): void;
    turnOn(): void;
    notNow(): void;
    /** Put the card away; an offer stays unanswered. */
    close(): void;
}

/**
 * THE OFFER TO MAKE THIS MACHINE REACHABLE (Tynn #1550), and what came of "Turn on": it is working until the relay has this
 * machine, then says so and goes; or it says why not, which stays until it is closed, also while Genie tries again.
 * `run` is this machine's own host; `null` in a window that shows another machine, which then has none of this.
 */
export function useReach(remote: RemoteSection | null, values: Readonly<Record<string, unknown>> | null | undefined, run: ((action: FeatureAction) => Promise<ActOutcome>) | null): Reach | null {
    const here = reachHere(remote, values?.remote_access_asked === true);
    const quiet = values?.do_not_disturb === true;
    // `turned`: Turn on was pressed and its end is not said yet. `shut`: the offer was put away; `asked`: it was asked for in the header.
    const [turned, setTurned] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);
    const [seen, setSeen] = useState<'shut' | 'asked' | null>(null);
    const [answering, setAnswering] = useState(false);
    const [refusal, setRefusal] = useState<string | null>(null);

    const lost = remote?.tynnWorkstation?.registered === false ? remote.tynnWorkstation.reason : null;
    const why = here.kind === 'failed' ? here.reason : lost;
    useEffect(() => { if (turned && why !== null) setFailure(why); }, [turned, why]);
    const reachable = here.kind === 'reachable';
    useEffect(() => {
        if (!turned || !reachable) return;
        const timer = setTimeout(() => { setTurned(false); setFailure(null); }, NOTICE_INFO_MS);
        return () => clearTimeout(timer);
    }, [turned, reachable]);

    if (!run) return null;
    const turnOn = (): void => {
        setTurned(true);
        setFailure(null);
        setRefusal(null);
        void run({ kind: 'settings.set', key: 'remote_access', value: true }).then((r) => { if (!r.ok) setFailure(r.reason); });
    };
    const notNow = (): void => {
        setAnswering(true);
        setRefusal(null);
        void run({ kind: 'settings.set', key: 'remote_access_asked', value: true }).then((r) => { setAnswering(false); if (!r.ok) setRefusal(r.reason); });
    };
    const show = (): void => setSeen('asked');
    const close = (): void => { setTurned(false); setFailure(null); setRefusal(null); setSeen('shut'); };
    const host = remote?.host ?? '';
    const card: ReachCardState | null = turned
        ? reachable ? { kind: 'reachable' } : failure !== null ? { kind: 'failed', reason: failure, again: remote?.enabled !== true && lost === null } : { kind: 'working' }
        : here.kind === 'offer' && (seen === 'asked' || (seen === null && !quiet)) ? { kind: 'offer', refusal, busy: answering } : null;
    return { host, here, card, waiting: here.kind === 'offer' && !turned, row: here.kind === 'none' ? undefined : { host, at: here, onTurnOn: turnOn }, show, turnOn, notNow, close };
}
