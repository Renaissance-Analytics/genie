import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ActivityCleared, ActivitySee } from '../core/activity-log.js';
import { NO_CUES, type SoundCues } from '../core/sound-cues.js';
import type { ActivityLogBridge } from './bridge.js';

/**
 * THE HOST'S ACTIVITY HISTORY, AS THIS WINDOW DRAWS IT (Tynn #1139). What the window shows is what genie-host last
 * answered, nothing more: the sidebar's cue icons, the Dashboard's Activity tab and each workspace dashboard's strip all
 * read these rows. A seen or a Clear is posted to the host, which keeps it for this person and says the log changed; only then
 * is the row drawn seen, or gone, here and in every other window. There is no copy kept here to drift from it.
 */
export interface ActivityLogView {
    readonly cues: SoundCues;
    see(what: ActivitySee): void;
    /** Rows off this person's Activity list. Its answer comes once the list was read again, so a row leaves as its button stops working. */
    clear(ids: readonly string[]): Promise<ActivityCleared>;
}

export function useActivityLog(log: ActivityLogBridge | undefined): ActivityLogView {
    const [cues, setCues] = useState<SoundCues>(NO_CUES);
    const again = useRef<() => Promise<void>>(async () => {});
    useEffect(() => {
        if (!log) { setCues(NO_CUES); return; }
        let live = true;
        // Reads can cross: the answer to an older read never replaces a newer one's.
        let asked = 0;
        let shown = 0;
        const read = (): Promise<void> => {
            const n = (asked += 1);
            return log.list().then((list) => {
                if (!live || n < shown) return;
                shown = n;
                setCues(list ?? NO_CUES);
            }, () => { /* the host could not be asked: what was drawn stays until it can */ });
        };
        again.current = read;
        const off = log.subscribe(() => { void read(); });
        return () => { live = false; again.current = async () => {}; off(); };
    }, [log]);
    const see = useCallback((what: ActivitySee): void => { void log?.see(what).catch(() => false); }, [log]);
    const clear = useCallback(async (ids: readonly string[]): Promise<ActivityCleared> => {
        if (!log) return { ok: false, reason: 'Nothing was cleared: this window has no connection to Genie yet.' };
        const answer = await log.clear(ids);
        if (answer.ok) await again.current();
        return answer;
    }, [log]);
    return useMemo(() => ({ cues, see, clear }), [cues, see, clear]);
}
