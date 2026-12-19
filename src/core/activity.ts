import type { DeckItem } from './deck.js';
import type { CueKind, CueNames, SoundCue, SoundCues } from './sound-cues.js';

/** STUB (Tynn #1134): the rules land in the next commit; these answer nothing yet, so the tests fail on what they check. */
export type ActivityKind = 'all' | 'replies' | 'plans' | 'flows' | 'questions' | 'alerts';
export type ActivityGroup = Exclude<ActivityKind, 'all'>;
export const ACTIVITY_KINDS: readonly { readonly kind: ActivityKind; readonly label: string; readonly icon: string | null }[] = [];
export function activityGroupOf(_kind: CueKind): ActivityGroup | null | undefined { return undefined; }
export function activityDay(_at: number, _now: number): string { return ''; }
export interface ActivityNeeds { readonly tone: 'warn' | 'bad'; readonly badge: string; readonly action: 'answer' | 'review' | 'retry' }
export type Waiting = ReadonlyMap<string, DeckItem> | null;
export function activityNeeds(_cue: SoundCue, _waiting: Waiting): ActivityNeeds | null { return null; }
export function activityContext(_cue: SoundCue): { step: string | null; text: string } { return { step: null, text: '' }; }
export interface ActivityEvent {
    readonly type: 'event';
    readonly key: string;
    readonly kind: CueKind;
    readonly newest: SoundCue;
    readonly ids: readonly string[];
    readonly count: number;
    readonly unseen: boolean;
    readonly subject: string;
    readonly event: string;
    readonly workspaceId: string | null;
    readonly needs: ActivityNeeds | null;
}
export interface ActivityDayLine { readonly type: 'day'; readonly key: string; readonly label: string }
export interface ActivityFilter { readonly kind: ActivityKind; readonly workspace: string }
export interface ActivityViewModel {
    readonly items: readonly (ActivityEvent | ActivityDayLine)[];
    readonly counts: Record<ActivityKind, number>;
    readonly workspaces: readonly { id: string; name: string; count: number }[];
    readonly total: number;
    readonly fresh: number;
    readonly needs: number;
}
export function activityView(_cues: SoundCues, _filter: ActivityFilter, _ctx: { now: number; names?: CueNames | undefined; waiting?: Waiting | undefined }): ActivityViewModel {
    return { items: [], counts: { all: 0, replies: 0, plans: 0, flows: 0, questions: 0, alerts: 0 }, workspaces: [], total: 0, fresh: 0, needs: 0 };
}
export function activityTabCounts(_cues: SoundCues, _waiting: Waiting): { fresh: number; needs: number } { return { fresh: 0, needs: 0 }; }
