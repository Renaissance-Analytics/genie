import type { JsonObject } from '@particle-academy/prism-harness';
import { maskKeys } from './account-key.js';
import { breather } from './breath.js';
import { isCompacted } from './compaction.js';
import { threadKeyFor, type AgentId } from './identity.js';
import { readSaid, type ProviderWithChats, type Said } from './provider-chat.js';
import type { StreamEvent } from './stream-event.js';
import { recordedLine, RECOVERED_FIELD, type ThreadStore } from './thread-store.js';
import { unsavedRowsOf, type LateRow } from './unsaved-chat.js';

/**
 * MISSED ROWS, PUT BACK (Tynn #1251, part 2). While a chat was not being saved, the provider kept its own file of the same conversation.
 * What was said in a GAP of Genie's record is put back from there, in its place, with the time it was said and marked as put back
 * (`recoveredFrom`). No row that is there is ever changed or moved: the store writes them between two rows (`ThreadStore.putIn`).
 *
 * A GAP is a stretch between two recorded rows in which the provider's file has something said that is not in the record, at least
 * {@link CLEAR_MS} from both. Genie writes rows all through a turn, so a stretch without one is a stretch without work, or one that was
 * not saved. Near its two ends the words themselves are compared, so what is there already is not put there again.
 *
 * Nothing from before the first row is ever put back: that was never Genie's record, or the person cleared it.
 */
const MINUTE = 60_000;
export const CLEAR_MS = MINUTE;
/** The newest of it is left for the next look: its rows may still be on their way to the record. */
export const SETTLE_MS = 2 * MINUTE;
/** How far apart the two may have written the same words. */
const SAME_MS = 10 * MINUTE;
/** Fewer characters than this inside other words prove nothing. */
const PART_CHARS = 20;

export interface PutBackAnswer {
    /** Messages and compactions put back. */
    readonly rows: number;
    /** There was more than one look brings back; the newest were taken. */
    readonly cut: boolean;
}

const plain = (words: string): string => words.replace(/\s+/g, ' ').trim();

/** What an event says, to be compared: whose words, and the words. `null` = nothing that is compared. */
const wordsOf = (event: StreamEvent): { readonly who: string; readonly words: string } | null =>
    event.kind === 'message' ? { who: event.speaker === 'agent' ? 'agent' : 'prompt', words: plain(event.text) } : event.kind === 'divider' && isCompacted(event) ? { who: 'divider', words: '' } : null;

export interface Gap { readonly after: number; readonly from: number; readonly to: number }
interface Recorded { readonly gaps: readonly Gap[]; readonly told: ReadonlyArray<{ readonly at: number; readonly event: StreamEvent }> }

/** The record, from its end back to before `first`: its gaps long enough to matter, and what it has that was said. */
async function recordedSince(store: ThreadStore, key: string, first: number, until: number): Promise<Recorded> {
    const gaps: Gap[] = [], told: Array<{ at: number; event: StreamEvent }> = [];
    const breath = breather();
    let later = until;
    for await (const lines of store.linesFromEnd(key)) {
        for (const line of lines) {
            const pause = breath();
            if (pause !== null) await pause;
            const row = recordedLine(line);
            if (row === null) continue;
            if (row.at < later) {
                if (later - row.at >= CLEAR_MS) gaps.push({ after: row.position, from: row.at, to: later });
                later = row.at;
            }
            if (row.said !== null) told.push({ at: row.at, event: row.said });
            if (row.at < first - SAME_MS) return { gaps, told };
        }
    }
    return { gaps, told };
}

/** What each gap misses, oldest first; the gaps that miss nothing are not in it. */
export async function missing(said: readonly Said[], recorded: Recorded, until: number): Promise<Array<{ readonly after: number; readonly said: readonly Said[] }>> {
    const breath = breather();
    // By the time they were said, so a long record is not looked through once per message.
    type Told = { readonly at: number; readonly who: string; readonly words: string };
    const near = new Map<number, Told[]>(), answered = new Set<Told>();
    for (const { at, event } of recorded.told) {
        const pause = breath();
        if (pause !== null) await pause;
        const what = wordsOf(event), slot = Math.floor(at / SAME_MS), there = near.get(slot);
        if (what === null) continue;
        if (there === undefined) near.set(slot, [{ at, ...what }]); else there.push({ at, ...what });
    }
    /**
     * Each recorded message answers for one said. The provider's words may have Genie's ahead of them. And a reply is one row where the
     * provider's file has a line for each part of it: that row answers for every part, so it stays.
     */
    const isThere = (one: Said): boolean => {
        const what = wordsOf(one.event)!, slot = Math.floor(one.at / SAME_MS);
        const rows = [slot, slot - 1, slot + 1].flatMap((s) => near.get(s) ?? []).filter((r) => !answered.has(r) && r.who === what.who && Math.abs(r.at - one.at) <= SAME_MS);
        const its = rows.find((r) => r.words === what.words) ?? rows.find((r) => r.words.length >= PART_CHARS && what.words.includes(r.words));
        if (its !== undefined) { answered.add(its); return true; }
        return what.who === 'agent' && what.words.length >= PART_CHARS && rows.some((r) => r.words.includes(what.words));
    };
    const absent: Said[] = [];
    for (const one of said) {
        const pause = breath();
        if (pause !== null) await pause;
        if (!isThere(one)) absent.push(one);
    }
    absent.sort((a, b) => a.at - b.at);
    let from = 0;
    return [...recorded.gaps].sort((a, b) => a.from - b.from).flatMap((gap) => {
        while (from < absent.length && absent[from]!.at <= gap.from) from += 1;
        let to = from;
        while (to < absent.length && absent[to]!.at < gap.to) to += 1;
        const inIt = absent.slice(from, to);
        const real = inIt.some((one) => one.at - gap.from >= CLEAR_MS && (gap.to === until || gap.to - one.at >= CLEAR_MS));
        return real ? [{ after: gap.after, said: inIt }] : [];
    });
}

/** The rows one thing said becomes: a prompt opens a turn, as it does when it is sent. `n` 0: a turn is numbered by its place (turn-numbers.ts). */
function rowsOf(one: Said, provider: ProviderWithChats): LateRow[] {
    const at = new Date(one.at).toISOString();
    const row = (event: StreamEvent): LateRow => ({ message: { ...(JSON.parse(JSON.stringify(event)) as JsonObject), [RECOVERED_FIELD]: provider }, at });
    const by = one.event.kind === 'message' && one.event.speaker === 'peer' ? one.event.peerName : 'you';
    return [...(one.prompt ? [row({ kind: 'turn', n: 0, by })] : []), row(one.event)];
}

/**
 * Compare this agent's record with the provider's file of the same conversation, and put back what the record misses. `null`: not now
 * (rows still wait to be written, and go first; or the chat changed under it). It remembers how far it has compared, so the next look reads only what is new.
 */
export async function putBackMissed(store: ThreadStore, agentId: AgentId, chat: { readonly provider: ProviderWithChats; readonly threadId: string; readonly file: string }, now = Date.now()): Promise<PutBackAnswer | null> {
    if (unsavedRowsOf(store, agentId).waiting) return null;
    const key = threadKeyFor(agentId), until = now - SETTLE_MS;
    const { said, cut } = await readSaid(chat.provider, chat.file, await store.comparedUpTo(key, chat.threadId));
    // An API key an agent repeated is in the provider's own file, and never in Genie's record (Tynn #1452): before the two are compared.
    const settled = said.filter((one) => one.at <= until).map(maskKeys);
    let rows = 0;
    if (settled.length > 0) {
        const gaps = await missing(settled, await recordedSince(store, key, settled[0]!.at, until), until);
        rows = gaps.reduce((n, gap) => n + gap.said.length, 0);
        const back = new Map<number, LateRow[]>(), breath = breather();
        for (const gap of gaps) {
            const these: LateRow[] = [];
            for (const one of gap.said) {
                const pause = breath();
                if (pause !== null) await pause;
                these.push(...rowsOf(one, chat.provider));
            }
            back.set(gap.after, these);
        }
        // Not all of it (the chat was cleared, or changed under every try): it is looked at again, and what is there by then is not put there twice.
        if (rows > 0 && !(await store.putIn(key, back))) return null;
    }
    await store.setComparedUpTo(key, chat.threadId, until);
    return { rows, cut };
}
