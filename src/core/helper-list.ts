import type { HelperEnd, HelperView } from './helpers.js';

/**
 * THE WORDS OF THE LIST OF HELPERS ABOVE THE MESSAGE BOX (Tynn #1426), and whether the person folded it. The list itself is the
 * host's (`helpers.ts`), so a window, another workstation and the phone say the same.
 */
type Mark = 'works' | 'waits' | 'done' | 'failed' | 'stopped';

export interface HelperLine {
    readonly mark: Mark;
    /** It failed, and the person has not written since: said in red, whatever it did after. */
    readonly bad: boolean;
    readonly words: string;
    /** For how long it has worked; `null` once it does not. */
    readonly since: string | null;
}

/** `20 s`, `34 min`, `2 h 5 min`, `2 d 2 h`. */
export function elapsed(ms: number): string {
    const s = Math.max(0, Math.floor(ms / 1000)), m = Math.floor(s / 60), h = Math.floor(m / 60);
    if (s < 60) return `${s} s`;
    if (m < 60) return `${m} min`;
    if (h < 48) return m % 60 === 0 ? `${h} h` : `${h} h ${m % 60} min`;
    return h % 24 === 0 ? `${Math.floor(h / 24)} d` : `${Math.floor(h / 24)} d ${h % 24} h`;
}

const agoWords = (at: number, now: number): string => (now - at < 5_000 ? 'just now' : `${elapsed(now - at)} ago`);

function markOf(h: HelperView): Mark {
    if (h.state === 'working') return 'works';
    if (h.ended === 'failed') return 'failed';
    if (h.state === 'waits') return 'waits';
    if (h.ended === 'finished') return 'done';
    return h.failedAt === undefined ? 'stopped' : 'failed';
}

/** What one line says under its title. */
export function helperLine(h: HelperView, now: number): HelperLine {
    const mark = markOf(h), failed = h.failedAt === undefined ? null : agoWords(h.failedAt, now);
    const job = h.waitsFor === 'helper' ? 'a helper it started' : 'a command it started';
    const result = h.report === undefined ? '' : ` · ${h.report}`;
    const said = (): string => {
        if (mark === 'works') {
            const last = h.last === null ? 'Just started' : `${h.last.words} · ${agoWords(h.last.at, now)}`;
            return failed === null ? last : `Failed ${failed}, at work again${h.last === null ? '' : ` · ${last}`}`;
        }
        if (mark === 'waits') return `${failed === null ? 'Waits' : `Failed ${failed}, waits now`} for ${job}${h.last === null ? '' : ` · ${elapsed(now - h.last.at)}`}`;
        if (mark === 'failed') return `Failed${failed === null ? '' : ` ${failed}`}${h.state === 'waits' ? `, ${job} still runs` : ''}${result}`;
        if (mark === 'done') return `${failed === null ? 'Finished' : `Finished, after it failed ${failed}`}${result}`;
        return 'Stopped';
    };
    return { mark, bad: failed !== null, words: said(), since: h.state === 'stopped' ? null : elapsed(now - h.since) };
}

const SAID: ReadonlyArray<readonly [Mark, (n: number) => string]> = [
    ['works', () => 'at work'], ['waits', (n) => (n === 1 ? 'waits' : 'wait')], ['done', () => 'finished'], ['failed', () => 'failed'], ['stopped', () => 'stopped'],
];

/** `5 helpers at work`, or `5 helpers · 4 at work, 1 waits`. */
export function helperCounts(list: readonly HelperView[]): string {
    const marks = list.map(markOf), all = `${list.length} ${list.length === 1 ? 'helper' : 'helpers'}`;
    const kinds = SAID.map(([mark, words]) => { const n = marks.filter((m) => m === mark).length; return { n, words: words(n) }; }).filter((k) => k.n > 0);
    return kinds.length === 1 ? `${all} ${kinds[0]!.words}` : `${all} · ${kinds.map((k) => `${k.n} ${k.words}`).join(', ')}`;
}

/** Under a helper's result in the chat. */
export function helperEndFoot(end: HelperEnd): string {
    return `Helper ${end.outcome} after ${elapsed(end.at - end.since)}${end.failedAt === undefined ? '' : ', and after a failure'}`;
}

type FoldStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const foldKey = (agentId: string): string => `genie.chat.helpers-folded.${agentId}`;

/** Open unless the person folded it for this agent; storage that throws or is absent reads as never set. */
export function readHelpersFolded(storage: FoldStorage | null | undefined, agentId: string): boolean {
    try { return storage?.getItem(foldKey(agentId)) === '1'; } catch { return false; }
}

export function writeHelpersFolded(storage: FoldStorage | null | undefined, agentId: string, folded: boolean): void {
    try {
        if (folded) storage?.setItem(foldKey(agentId), '1');
        else storage?.removeItem(foldKey(agentId));
    } catch { /* a refused storage keeps the choice while the chat is open */ }
}
