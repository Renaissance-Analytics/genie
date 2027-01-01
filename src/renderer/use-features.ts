import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { NO_FEATURES, type GenieBridge } from './bridge.js';
import { askedAgain, EMPTY_FEATURES, forgetHost, newestSnapshot, settingsUnread, withAnswer, type FeatureAction, type FeatureData } from './features.js';

/** Asks the host this window shows, and shows what it answers. */
export interface AskedHost { act(action: FeatureAction): Promise<FeatureData> }

/** Not while the line to this computer's own host is being made: what it refused then is asked for again. */
const lineIsUp = (bridge: GenieBridge | undefined): boolean => bridge?.localProtocol?.state().phase !== 'starting';

/**
 * WHAT THE HOST SHOWS, AND THE ONE WAY TO ASK IT (Tynn #1459). Pushes and answers race, and both are taken by their number, the newest
 * one stays. So there is nothing here to set it with: `act` asks, takes the answer when it is the newest, and gives it to who asked
 * either way, for the action was done. `link` counts how often the connection of the same bridge was made again (local-session.ts
 * `revision`). Another machine's window has a new bridge for each connection, so it needs no count.
 */
export function useFeatures(bridge: GenieBridge | undefined, link: number): readonly [FeatureData, AskedHost] {
    const [data, setData] = useState<FeatureData>(() => forgetHost(EMPTY_FEATURES));
    const shown = useRef(bridge);
    useLayoutEffect(() => { shown.current = bridge; }, [bridge]);
    // The host may have started again, and counts from its own start then. What it sent before this window knew of the new link was
    // measured against the old count, and maybe passed over: it is asked for what it has now. An answer of the run before cannot come
    // any more: the end of a link refuses every call still open on it (remote-bridge.ts, `transport.onClose`).
    const known = useRef(link);
    useLayoutEffect(() => {
        if (known.current === link) return;
        known.current = link;
        setData(askedAgain);
        if (!bridge) return;
        void (bridge.features ?? NO_FEATURES).snapshot().then((d) => { if (shown.current === bridge) setData((cur) => newestSnapshot(cur, d)); }, () => { if (shown.current === bridge && lineIsUp(bridge)) setData(settingsUnread); });
    }, [link, bridge]);
    useEffect(() => {
        // Another host numbers its snapshots from its own start: forget this one's, so its first is taken.
        setData(forgetHost);
        // No host is no answer: a window whose link dropped has none until it is back, and waits for that one's settings (Tynn #1768).
        if (!bridge) return;
        const features = bridge.features ?? NO_FEATURES;
        let live = true;
        // The NEWER snapshot wins, whichever lands last (genie#1393): pushes and a click's answer race.
        // A connection that failed is said by the local protocol's own banner, with Retry.
        // One that dropped is made again, and the host is asked again above: until then its settings are still waited for.
        void features.snapshot().then((d) => { if (live) setData((cur) => newestSnapshot(cur, d)); }, () => { if (live && lineIsUp(bridge)) setData(settingsUnread); });
        const off = features.subscribe((d) => { if (live) setData((cur) => newestSnapshot(cur, d)); });
        return () => { live = false; off(); };
    }, [bridge]);
    const host = useMemo<AskedHost>(() => ({
        act: async (action) => {
            const answer = await (bridge?.features ?? NO_FEATURES).act(action);
            // Of a host this window has left, it says nothing about the one it shows now.
            if (shown.current === bridge) setData((cur) => withAnswer(cur, answer));
            return answer;
        },
    }), [bridge]);
    return [data, host];
}
