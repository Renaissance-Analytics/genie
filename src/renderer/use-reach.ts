import { useEffect, useState } from 'react';
import { NOTICE_INFO_MS } from '../core/genie-notices.js';
import { LOST_QUIET_MS, reachHere, type ReachHere } from '../core/reach-here.js';
import type { HereRow } from './components/ConnectMenu.js';
import type { ActOutcome, FeatureAction, RemoteSection } from './features.js';

/** The card's id among the bottom-left cards. */
export const REACH_CARD = 'reach-here';

export type ReachCardState =
    | { readonly kind: 'offer'; readonly refusal: string | null; readonly busy: boolean }
    | { readonly kind: 'working' } | { readonly kind: 'reachable' }
    /** `again`: it is still off, so Turn on is offered once more. `retries`: Genie itself goes on trying. `signIn`: signing in to Tynn is offered. */
    | { readonly kind: 'failed'; readonly reason: string; readonly again: boolean; readonly retries: boolean; readonly signIn?: true };

export interface Reach {
    readonly host: string;
    readonly here: ReachHere;
    readonly card: ReachCardState | null;
    /** The header says "Not reachable": the offer has not been answered, or remote access is on and nothing reaches this machine. `show` says why. */
    readonly mark: boolean;
    readonly row: HereRow | undefined;
    show(): void;
    turnOn(): void;
    notNow(): void;
    signIn(): void;
    /** Put the card away; an offer stays unanswered. */
    close(): void;
}

/**
 * THE OFFER TO MAKE THIS MACHINE REACHABLE (Tynn #1550), and what came of "Turn on": it is working until the relay has this
 * machine, then says so and goes; or it says why not, which stays until it is closed, also while Genie tries again. Closed, the
 * header's word stays for as long as this machine cannot be reached, and opens the reason again.
 * `run` is this machine's own host; `null` in a window that shows another machine, which then has none of this.
 */
export function useReach(remote: RemoteSection | null, values: Readonly<Record<string, unknown>> | null | undefined, run: ((action: FeatureAction) => Promise<ActOutcome>) | null): Reach | null {
    const here = reachHere(remote, values?.remote_access_asked === true);
    const quiet = values?.do_not_disturb === true;
    // `turned`: Turn on was pressed and its end is not said yet. `shut`: the offer was put away; `asked`: it was asked for in the header.
    const [turned, setTurned] = useState(false);
    const [failure, setFailure] = useState<{ readonly reason: string; readonly retries: boolean; readonly signIn?: true } | null>(null);
    const [seen, setSeen] = useState<'shut' | 'asked' | null>(null);
    const [answering, setAnswering] = useState(false);
    const [refusal, setRefusal] = useState<string | null>(null);

    // A lost link is said once it has been lost for a while: drawn again then.
    const [, later] = useState(0);
    const relay = remote?.tynnWorkstation?.registered ? remote.tynnWorkstation.relay : undefined, since = relay?.state === 'reconnecting' ? relay.since : null;
    useEffect(() => {
        if (since === null) return;
        const timer = setTimeout(() => later((n) => n + 1), Math.max(0, since + LOST_QUIET_MS - Date.now()));
        return () => clearTimeout(timer);
    }, [since]);

    const lost = remote?.tynnWorkstation?.registered === false ? remote.tynnWorkstation.reason : null;
    const why = here.kind === 'failed' ? here.reason : lost, retries = here.kind === 'failed' && here.retries, ended = here.kind === 'failed' && here.signIn === true;
    useEffect(() => { if (turned && why !== null) setFailure({ reason: why, retries, ...(ended ? { signIn: true as const } : {}) }); }, [turned, why, retries, ended]);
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
        void run({ kind: 'settings.set', key: 'remote_access', value: true }).then((r) => { if (!r.ok) setFailure({ reason: r.reason, retries: false }); });
    };
    const notNow = (): void => {
        setAnswering(true);
        setRefusal(null);
        void run({ kind: 'settings.set', key: 'remote_access_asked', value: true }).then((r) => { setAnswering(false); if (!r.ok) setRefusal(r.reason); });
    };
    // The reason, from the header: from here on it goes as after Turn on, so that it says when it is reachable.
    const show = (): void => { if (here.kind === 'failed') { setFailure({ reason: here.reason, retries: here.retries, ...(here.signIn ? { signIn: true as const } : {}) }); setTurned(true); } else setSeen('asked'); };
    // Its code comes back from the browser by itself, or is pasted in Settings, where a refusal is said too.
    const signIn = (): void => { void run({ kind: 'integrations.tynnSignIn' }); };
    const close = (): void => { setTurned(false); setFailure(null); setRefusal(null); setSeen('shut'); };
    const host = remote?.host ?? '';
    // Signed in again: that reason is over, and it is on its way.
    const said = failure?.signIn && here.kind === 'starting' ? null : failure;
    const card: ReachCardState | null = turned
        ? reachable ? { kind: 'reachable' } : said !== null ? { kind: 'failed', ...said, again: remote?.enabled !== true && lost === null } : { kind: 'working' }
        : here.kind === 'offer' && (seen === 'asked' || (seen === null && !quiet)) ? { kind: 'offer', refusal, busy: answering } : null;
    const mark = turned ? !reachable && said !== null && here.kind !== 'off' : here.kind === 'offer' || here.kind === 'failed';
    return { host, here, card, mark, row: here.kind === 'none' ? undefined : { host, at: here, onTurnOn: turnOn }, show, turnOn, notNow, signIn, close };
}
