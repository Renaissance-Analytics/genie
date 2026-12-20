import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ActivitySee } from '../core/activity-log.js';
import { NO_CUES, type SoundCues } from '../core/sound-cues.js';
import type { ActivityLogBridge } from './bridge.js';

/**
 * THE HOST'S ACTIVITY HISTORY, AS THIS WINDOW DRAWS IT (Tynn #1139). What the window shows is what genie-host last
 * answered, nothing more: the sidebar's cue icons, the Dashboard's Activity tab and each workspace dashboard's strip all
 * read these rows. A seen, a Clear or a Clear all is posted to the host, which keeps it for this person and says the log
 * changed; only then is the row drawn seen, here and in every other window. There is no copy kept here to drift from it.
 */
export interface ActivityLogView {
    readonly cues: SoundCues;
    see(what: ActivitySee): void;
}

export function useActivityLog(log: ActivityLogBridge | undefined): ActivityLogView {
    const [cues, setCues] = useState<SoundCues>(NO_CUES);
    useEffect(() => {
        if (!log) { setCues(NO_CUES); return; }
        let live = true;
        // Reads can cross: the answer to an older read never replaces a newer one's.
        let asked = 0;
        let shown = 0;
        const read = (): void => {
            const n = (asked += 1);
            void log.list().then((list) => {
                if (!live || n < shown) return;
                shown = n;
                setCues(list ?? NO_CUES);
            }, () => { /* the host could not be asked: what was drawn stays until it can */ });
        };
        const off = log.subscribe(read);
        return () => { live = false; off(); };
    }, [log]);
    const see = useCallback((what: ActivitySee): void => { void log?.see(what).catch(() => false); }, [log]);
    return useMemo(() => ({ cues, see }), [cues, see]);
}
