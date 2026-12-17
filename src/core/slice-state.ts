/**
 * A SLICE'S STATE, AS GENIE NAMES IT (Tynn #933, PM G-0; PM cutover, workspace-ux 0.15.0, PM GC-1 Tynn #1099).
 *
 * A Slice's states, from the corpus: proposed → ready → running → awaiting review → accepted, plus blocked, rejected,
 * cancelled and failed. Since the PM cutover `state` is the only state Tynn sends ("There is no legacy status"): Genie
 * reads `state` and nothing else. A value it does not know shows as unknown, never guessed.
 */
export const SLICE_STATES = ['proposed', 'ready', 'running', 'awaiting_review', 'accepted', 'blocked', 'rejected', 'cancelled', 'failed'] as const;
export type SliceState = (typeof SLICE_STATES)[number];

/** Tynn's own labels (SliceState::label()). */
export const SLICE_STATE_LABEL: Readonly<Record<SliceState, string>> = {
    proposed: 'Proposed', ready: 'Ready', running: 'Running', awaiting_review: 'Awaiting review', accepted: 'Accepted',
    blocked: 'Blocked', rejected: 'Rejected', cancelled: 'Cancelled', failed: 'Failed',
};

/** A `state` Tynn sent that is none of the nine (a newer Tynn's, or not a state at all): shown as it is, never guessed. */
export const UNKNOWN_SLICE_STATE = 'unknown';
/** What a story shows: one of Tynn's states, or unknown. */
export type ShownSliceState = SliceState | typeof UNKNOWN_SLICE_STATE;
export const sliceStateLabel = (state: ShownSliceState): string => (state === UNKNOWN_SLICE_STATE ? 'Unknown' : SLICE_STATE_LABEL[state]);

const isSliceState = (v: unknown): v is SliceState => typeof v === 'string' && (SLICE_STATES as readonly string[]).includes(v);

/** The row's Slice state: its `state` when it is one of the nine, else unknown. */
export function sliceStateOf(row: { readonly state?: unknown }): ShownSliceState {
    return isSliceState(row.state) ? row.state : UNKNOWN_SLICE_STATE;
}
