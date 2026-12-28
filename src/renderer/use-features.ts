import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { NO_FEATURES, type GenieBridge } from './bridge.js';
import { EMPTY_FEATURES, forgetHost, forgetNumber, newestSnapshot, withAnswer, type FeatureAction, type FeatureData } from './features.js';

/** Asks the host this window shows, and shows what it answers. */
export interface AskedHost { act(action: FeatureAction): Promise<FeatureData> }

/**
 * WHAT THE HOST SHOWS, AND THE ONE WAY TO ASK IT (Tynn #1459). Pushes and answers race, and both are taken by their number, the newest
 * one stays. So there is nothing here to set it with: `act` asks, takes the answer when it is the newest, and gives it to who asked
 * either way, for the action was done. `link` is the count of the times the connection to the same host was made again.
 */
export function useFeatures(bridge: GenieBridge | undefined, link: number): readonly [FeatureData, AskedHost] {
    const [data, setData] = useState<FeatureData>(EMPTY_FEATURES);
    const shown = useRef(bridge);
    useLayoutEffect(() => { shown.current = bridge; }, [bridge]);
    // The host may have started again, and counts from its own start then. Before anything it sends is taken.
    useLayoutEffect(() => { setData(forgetNumber); }, [link]);
    useEffect(() => {
        const features = bridge?.features ?? NO_FEATURES;
        let live = true;
        // Another host numbers its snapshots from its own start: forget this one's, so its first is taken.
        setData(forgetHost);
        // The NEWER snapshot wins, whichever lands last (genie#1393): pushes and a click's answer race.
        // A connection that failed is said by the local protocol's own banner, with Retry.
        void features.snapshot().then((d) => { if (live) setData((cur) => newestSnapshot(cur, d)); }, () => {});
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
