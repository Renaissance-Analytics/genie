/**
 * IS THE MODEL SERVER BUSY, OR IS IT GONE? (Tynn #1610.) A model on a computer without a graphics card reads for minutes before its first
 * word, and Codex 0.180.0 waits without an end, also for a server that is not there any more. So the server is looked at, not the silence:
 * does it take a question, and if not, do its programs work? Busy is never called dead, however long it takes. Pure.
 */
export interface Look {
    readonly at: number;
    /** `refused`: nobody listens there. `silent`: no answer in time. */
    readonly door: 'answers' | 'refused' | 'silent';
    /** Processor time its programs used so far. `null`: not known (another computer, a container, somebody else's). Only asked when silent. */
    readonly work: { readonly at: number; readonly usedMs: number } | null;
    /** Told when it answers: all its loaded models run on the processor. A graphics card works without processor time. */
    readonly processorOnly?: boolean;
}
export type ServerState =
    | { readonly kind: 'fine' | 'busy' | 'gone' }
    /** `silent`: whether it works cannot be seen. */
    | { readonly kind: 'silent' | 'hanging'; readonly since: number };
export interface Seen {
    readonly state: ServerState;
    readonly at: number | null;
    readonly refused: number;
    readonly silentSince: number | null;
    readonly idleSince: number | null;
    readonly work: Look['work'];
    readonly processorOnly: boolean;
}
export const NOTHING_SEEN: Seen = { state: { kind: 'fine' }, at: null, refused: 0, silentSince: null, idleSince: null, work: null, processorOnly: false };

/** A server that starts anew refuses for a moment. */
const REFUSED = 3;
const IDLE_MS = 30_000;
/** Of one processor core. */
const WORKS = 0.05;
/** Longer between two looks: the computer slept, and nothing worked. */
const SLEPT_MS = 60_000;

export function judge(before: Seen, look: Look): Seen {
    const was = before.at !== null && look.at - before.at > SLEPT_MS ? NOTHING_SEEN : before, at = look.at;
    if (look.door === 'answers') return { ...NOTHING_SEEN, at, processorOnly: look.processorOnly === true };
    if (look.door === 'refused') { const refused = was.refused + 1; return { ...NOTHING_SEEN, at, refused, state: { kind: refused >= REFUSED ? 'gone' : 'fine' } }; }
    const silentSince = was.silentSince ?? at, { work } = look, { processorOnly } = was;
    if (work === null) return { ...NOTHING_SEEN, at, silentSince, processorOnly, state: { kind: 'silent', since: silentSince } };
    // Less than before: a part of it ended, so something happened.
    const used = was.work === null ? null : work.usedMs - was.work.usedMs;
    const still = used !== null && used >= 0 && used <= WORKS * (work.at - was.work!.at), idleSince = still ? was.idleSince ?? was.work!.at : null;
    // No work is a standstill only where the processor would do it. Otherwise it is not known, and no turn ends on a guess.
    return { at, refused: 0, silentSince, idleSince, work, processorOnly, state: idleSince !== null && work.at - idleSince >= IDLE_MS ? { kind: processorOnly ? 'hanging' : 'silent', since: silentSince } : { kind: 'busy' } };
}

/** For the person; `null`: nothing to say. `ends`: Genie ends the turn. `time`: the window's, for a person can sit in another time zone than the host. */
export function watchWords(name: string, state: ServerState, time: (at: number) => string): { readonly words: string; readonly ends: boolean } | null {
    if (!('since' in state)) return state.kind !== 'gone' ? null : { words: `${name} is not running any more. Start it again, then try again.`, ends: true };
    return state.kind === 'hanging'
        ? { words: `${name} does not answer any more and does no work. Start it again, then try again.`, ends: true }
        : { words: `${name} has not answered since ${time(state.since)}. Genie cannot see whether it still works. You can wait, or stop.`, ends: false };
}
