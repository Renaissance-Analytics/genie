/** WORK THAT MAY NOT RUN BESIDE OTHER WORK (Tynn #1369): not built yet, everything runs at once. */
/** What a wait says, and how to end it. */
export interface LaneWait { readonly for: string; /** Absent: the wait is inside of work that has begun. */ readonly takeBack?: () => void; /** That work can be ended. */ readonly end?: () => void }
/** Told to whoever asked: it waits; it runs (`end` where the work can be ended); it is over. */
export type LaneSays = { readonly waits: LaneWait } | { readonly runs: { readonly end?: () => void } } | null;

export interface LaneWork<T> {
    readonly lanes: readonly string[];
    /** What it is, for whoever waits for it: "the PHP install". Of a lane it holds, where one text does not fit them all. */
    readonly says: string | ((lane: string) => string);
    /** Two with the same words here are one piece of work. */
    readonly same?: string | undefined;
    /** A stop: it waits for nothing, and what is asked after it waits for it. */
    readonly first?: boolean;
    /** It can be ended while it runs: its programs and downloads listen to the signal. */
    readonly endable?: boolean;
    readonly run: (signal: AbortSignal) => T | Promise<T>;
}

/** Who asked took it back before it was started. */
export class TakenBack extends Error {
    constructor() { super('It was taken back before it had started'); this.name = 'TakenBack'; }
}

/** A lane every other one may be waited for with: what holds it asks for no further lane. */
export const LAST_LANE = 'packages';

export class WorkLanes {
    constructor(_said: (says: LaneSays) => void = () => {}) {}
    run<T>(work: LaneWork<T>): Promise<T> { return (async () => work.run(new AbortController().signal))(); }
    free(_lane: string): boolean { return true; }
    signal(): AbortSignal | undefined { return undefined; }
}
