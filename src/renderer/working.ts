import { useEffect, useReducer, useState } from 'react';
import type { AtWork } from '../core/at-work.js';
import type { HostSays } from '../core/press-over.js';
import { useShownComputer } from './shown-computer.js';
import { refusalReason } from './site-actions.js';

/** Wraps what the PERSON does first (picking a folder): the wait for the host starts when they have. */
export type Theirs = <T>(choice: Promise<T>) => Promise<T>;

export interface Press {
    /** Safe to repeat: one that got no answer may be started anew. */
    readonly again?: boolean;
    /** The button that was pressed. */
    readonly by?: string;
    /** What the host lists while it is at it (HostSays.atWork): once it no longer does, a lost answer holds nothing. */
    readonly work?: { readonly action: string; readonly of: string };
    /** Whether the host shows its outcome now, and did not before. */
    readonly over?: (before: HostSays | null, now: HostSays) => boolean;
    /** The key its refusal is kept under, where a button's own changes with what is picked (Tynn #1547); its own when absent. */
    readonly refusedAs?: string;
    /** The computer it was asked of: only what that one says ends it. */
    readonly at?: string;
}

/** How long a button works before it says that no answer came (Tynn #1285). */
export const NO_ANSWER_MS = 30_000;

/**
 * A BUTTON THAT STARTS WORK SAYS SO FROM THE CLICK (Tynn #1238; the owner: "ALL ACTIONS NEED FEEDBACK"). Each piece of work has a
 * key. From the click until its action answers it is `on`: its control draws the work and a spinner, and the same key cannot be
 * started again, however fast the second click comes. An answer that says no, or a call that fails, is kept under the key until
 * the next try, so the control can say why nothing happened.
 */
export class Working {
    /** What runs, by key; `late` once NO_ANSWER_MS went by without an answer. */
    readonly #on = new Map<string, Press & { late: boolean; listed: 'never' | 'now' | 'before'; readonly wait: () => void }>();
    readonly #failed = new Map<string, Press & { reason: string }>();
    /** The buttons on screen, by key, in the order they came. */
    readonly #drawn = new Map<string, string[]>();
    readonly #carried = new Map<string, number>();
    readonly #said = new Map<string, HostSays>();
    readonly #listeners = new Set<() => void>();

    /** Start it; `false` when it is already running. */
    start(key: string, send: (theirs: Theirs) => unknown, press: Press = {}): boolean {
        const running = this.#on.get(key);
        if (running && !(press.again && running.late)) return false;
        let waited: ReturnType<typeof setTimeout> | undefined;
        const wait = () => { clearTimeout(waited); waited = setTimeout(() => { if (run.listed === 'before') { if (this.#on.get(key) === run) this.#on.delete(key); } else run.late = true; this.#emit(); }, NO_ANSWER_MS); };
        const run: Press & { late: boolean; listed: 'never' | 'now' | 'before'; readonly wait: () => void } = { ...press, late: false, listed: 'never', wait };
        this.#on.set(key, run);
        wait();
        this.#failed.delete(press.refusedAs ?? key);
        this.#emit();
        const end = (reason: string | null) => {
            clearTimeout(waited);
            // One that was started anew meanwhile answers for itself, and one that is over says no more.
            if (this.#on.get(key) !== run) return;
            this.#on.delete(key); if (reason !== null) this.#failed.set(press.refusedAs ?? key, { ...press, reason });
            this.#emit();
        };
        const theirs: Theirs = (choice) => { clearTimeout(waited); return choice.finally(wait); };
        void (async () => send(theirs))().then(
            (answer) => { end(answer !== null && typeof answer === 'object' && 'ok' in answer && answer.ok === false ? ('reason' in answer && typeof answer.reason === 'string' ? answer.reason : 'It did not work, and nothing said why.') : null); },
            (error: unknown) => { end(refusalReason(error)); },
        );
        return true;
    }

    /** The host said it was at this until now: the wait for its answer starts again. */
    heard(key: string): void { const run = this.#on.get(key); if (run) { run.late = false; run.wait(); this.#emit(); } }

    /** The host spoke: a press whose outcome it shows is over, and so is why one was refused. `at`: which computer spoke. */
    look(says: HostSays, at = ''): void {
        const before = this.#said.get(at) ?? null;
        // Each part of the window passes on what it reads; what it does not name stays as it was.
        const now: HostSays = { ...before, ...Object.fromEntries(Object.entries(says).filter(([, said]) => said !== undefined)) };
        this.#said.set(at, now);
        let ended = !sameWork(now.atWork, before?.atWork) || !sameWork(now.featuresAtWork, before?.featuresAtWork);
        for (const kept of [this.#on, this.#failed]) for (const [key, press] of kept) if ((press.at ?? '') === at && press.over?.(before, now)) { kept.delete(key); ended = true; }
        for (const run of this.#on.values()) {
            if ((run.at ?? '') !== at) continue;
            const listed = run.work !== undefined && this.theirs(run.work.action, run.work.of, at);
            if (listed) run.listed = 'now';
            // Done with it, and the answer is a moment away; if none comes the press is over all the same.
            else if (run.listed === 'now') { run.listed = 'before'; run.late = false; run.wait(); ended = true; }
        }
        if (ended) this.#emit();
    }

    /** A button of this key is on screen, until the returned call. `held`: whether its work has something to say now, that it waits or is late. */
    draw(key: string, button: string, held: () => boolean = () => false): () => void {
        this.#place(key, held, (drawn) => [...drawn, button]);
        return () => { this.#place(key, held, (drawn) => drawn.filter((b) => b !== button)); };
    }
    /** Told only when another button is the one to say something: a button drawn again tells nobody, so this never goes round. */
    #place(key: string, held: () => boolean, change: (drawn: readonly string[]) => string[]): void {
        const said = this.says(key), spoke = this.speaks(key), now = change(this.#drawn.get(key) ?? []);
        if (now.length > 0) this.#drawn.set(key, now); else this.#drawn.delete(key);
        if ((this.#failed.has(key) && this.says(key) !== said) || (this.speaks(key) !== spoke && held())) this.#emit();
    }
    /** The one button that says why: the pressed one, or the first there is when that is gone. */
    says(key: string): string | null {
        const by = this.#failed.get(key)?.by, drawn = this.#drawn.get(key) ?? [];
        return by !== undefined && drawn.includes(by) ? by : drawn[0] ?? null;
    }

    on(key: string): boolean { return this.#on.has(key); }
    /** The host says it is at it (HostSays.atWork), whoever asked: as it lists it. `at`: which computer's. */
    listed(action: string, of: string, at = ''): AtWork | null { const is = (w: AtWork) => w.action === action && w.of === of, said = this.#said.get(at); return said?.atWork?.find(is) ?? said?.featuresAtWork?.find(is) ?? null; }
    theirs(action: string, of: string, at = ''): boolean { return this.listed(action, of, at) !== null; }
    /** The one button that says what the work waits for: the pressed one, or the first there is. */
    speaks(key: string): string | null { const by = this.#on.get(key)?.by, drawn = this.#drawn.get(key) ?? []; return by !== undefined && drawn.includes(by) ? by : drawn[0] ?? null; }
    /** A line on screen says what this work waits for, until the returned call: its buttons then say nothing of it themselves. */
    carry(key: string, held: () => boolean = () => false): () => void {
        const count = (by: number) => { const was = this.carried(key), now = (this.#carried.get(key) ?? 0) + by; if (now > 0) this.#carried.set(key, now); else this.#carried.delete(key); if (this.carried(key) !== was && held()) this.#emit(); };
        count(1); return () => { count(-1); };
    }
    carried(key: string): boolean { return this.#carried.has(key); }
    /** No answer came for NO_ANSWER_MS, and none has since. */
    late(key: string): boolean { return this.#on.get(key)?.late === true; }
    /** The person read why it failed and put it away. */
    clear(key: string): void { if (this.#failed.delete(key)) this.#emit(); }
    failed(key: string): string | null { return this.#failed.get(key)?.reason ?? null; }
    subscribe(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
    #emit(): void { for (const listener of this.#listeners) listener(); }
}

/** Two readings of the host's list that say the same: nothing is drawn anew for the second. */
const sameWork = (a: HostSays['atWork'], b: HostSays['atWork']): boolean => a === b || (a?.length === b?.length && a !== undefined && b !== undefined && a.every((w, i) => w.action === b[i]!.action && w.of === b[i]!.of && w.waits === b[i]!.waits && w.back === b[i]!.back && w.late === b[i]!.late && w.stops === b[i]!.stops));

/**
 * One per surface, so work goes on being shown when the part that started it is closed and opened again; and one per computer
 * there, so what was asked of one is not another's (Tynn #1438).
 */
export function useWorking(on?: string): Working {
    const shown = useShownComputer(), at = on ?? shown;
    const [all] = useState(() => new Map<string, Working>());
    const working = all.get(at) ?? new Working();
    all.set(at, working);
    const [, draw] = useReducer((n: number) => n + 1, 0);
    useEffect(() => working.subscribe(draw), [working]);
    return working;
}
