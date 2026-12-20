import type { ActivitySee } from '../core/activity-log.js';
import { NO_CUES, type SoundCues } from '../core/sound-cues.js';
import type { ActivityLogBridge } from './bridge.js';

/** The host's activity history, as this window draws it (Tynn #1139). */
export interface ActivityLogView {
    readonly cues: SoundCues;
    see(what: ActivitySee): void;
}

export function useActivityLog(_log: ActivityLogBridge | undefined): ActivityLogView {
    return { cues: NO_CUES, see: () => {} };
}
