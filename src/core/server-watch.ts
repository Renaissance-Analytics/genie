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
}
export const NOTHING_SEEN: Seen = { state: { kind: 'fine' }, at: null, refused: 0, silentSince: null, idleSince: null, work: null };

/** A server that starts anew refuses for a moment. */
const REFUSED = 3;
const IDLE_MS = 30_000;
/** Of one processor core. */
const WORKS = 0.05;
/** Longer between two looks: the computer slept, and nothing worked. */
const SLEPT_MS = 60_000;

export function judge(before: Seen, look: Look): Seen {
    const was = before.at !== null && look.at - before.at > SLEPT_MS ? NOTHING_SEEN : before, at = look.at;
    if (look.door === 'answers') return { ...NOTHING_SEEN, at };
    if (look.door === 'refused') { const refused = was.refused + 1; return { ...NOTHING_SEEN, at, refused, state: { kind: refused >= REFUSED ? 'gone' : 'fine' } }; }
    const silentSince = was.silentSince ?? at, { work } = look;
    if (work === null) return { ...NOTHING_SEEN, at, silentSince, state: { kind: 'silent', since: silentSince } };
    // Less than before: a part of it ended, so something happened.
    const used = was.work === null ? null : work.usedMs - was.work.usedMs;
    const still = used !== null && used >= 0 && used <= WORKS * (work.at - was.work!.at), idleSince = still ? was.idleSince ?? was.work!.at : null;
    return { at, refused: 0, silentSince, idleSince, work, state: idleSince !== null && work.at - idleSince >= IDLE_MS ? { kind: 'hanging', since: silentSince } : { kind: 'busy' } };
}

/** For the person; `null`: nothing to say. `ends`: Genie ends the turn. */
export function watchWords(name: string, state: ServerState): { readonly words: string; readonly ends: boolean } | null {
    if (state.kind === 'fine' || state.kind === 'busy') return null;
    if (state.kind === 'gone') return { words: `${name} is not running any more. Start it again, then try again.`, ends: true };
    const at = new Date(state.since), since = `${name} has not answered since ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
    return state.kind === 'hanging'
        ? { words: `${since} and does no work. Start it again, then try again.`, ends: true }
        : { words: `${since}. Genie cannot see whether it still works. You can wait, or stop.`, ends: false };
}
