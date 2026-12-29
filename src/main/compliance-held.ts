import { readFile } from 'node:fs/promises';
import { choiceHolds, choiceOnceSeen, COMPLIANCE_DECK_PREFIX, consentItem, type Asked, type RepoSeen, type TakenOut, type WriteChoice } from '../core/compliance/consent.js';
import { realDay } from '../core/compliance/validate.js';
import type { DeckItem } from '../core/deck.js';
import type { Settled, WriteOutcome } from './compliance-files.js';
import { writeJsonAtomic } from './store.js';

/**
 * WHAT WAITS FOR A PERSON BEFORE IT IS WRITTEN (Tynn #511), and what they chose. One Deck item a workspace. The writes are
 * kept in memory and end with the host; the choices are a file in Genie's own home, not a setting and not in the repo,
 * since a guest can change the one and an agent the other.
 *
 * This only remembers and shows. The person's answer goes to the door (compliance-files.ts `answer`).
 */

/** Answers to questions, by one who gives them. */
export interface Said {
    readonly by: string;
    readonly about: readonly string[];
    /** The answers to these of them, in the words of the mail. */
    readonly words: (about: readonly string[]) => string;
}

export interface HeldWrite {
    /** Writes to the same thing: a later one goes after these. */
    readonly key: string;
    /** What it is, in the item's words. */
    readonly what: string;
    readonly folder: string;
    readonly name: string;
    /** What its agent hears by how it ended (compliance-mail.ts), or null when nobody is to hear. */
    readonly note: string | null;
    /** Whoever else is to know how it ended: the run it is the report of (compliance-runs.ts). */
    readonly settled?: Settled | null;
    /** Of one who answers, one answer to a question waits: the last, since any before it would only be written over. */
    readonly said?: Said | null;
    /** `said`: what of it is left to say. */
    readonly run: (said: Said | null) => Promise<WriteOutcome>;
}

export interface Hold {
    readonly told: 'public' | 'not_known';
    readonly repo: string;
    readonly line: string | null;
    /** Git already has the file, and the folder can be taken out: what goes then. */
    readonly tracked: TakenOut | false;
}

interface Asking extends Hold {
    readonly n: number;
    readonly at: number;
    readonly failed: string | null;
    readonly more: boolean;
}

export interface ComplianceHeldPorts {
    /** Where the choices are kept; null keeps them for this run only. */
    readonly file: string | null;
    /** Null: no such workspace any more, and its item is not shown. */
    readonly workspaceName: (workspaceId: string) => string | null;
    readonly now?: () => number;
}

/** What may wait in one workspace. An agent that keeps trying does not fill the host. */
const MAX_WAITING = 50;
const sameOut = (a: Hold['tracked'], b: Hold['tracked']): boolean => (a && b ? a.folder === b.folder && a.reports === b.reports : a === b);
const day = (at: number): string => new Date(at).toISOString().slice(0, 10);

function choicesOf(raw: unknown): Map<string, WriteChoice> {
    const entries = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? Object.entries(raw) : [];
    return new Map(entries.flatMap(([id, given]): [string, WriteChoice][] => {
        const c = given as Partial<WriteChoice> | null;
        return (c?.told === 'public' || c?.told === 'not_known') && typeof c.repo === 'string' && realDay(c.on) ? [[id, { told: c.told, repo: c.repo, on: c.on }]] : [];
    }));
}

export class ComplianceHeld {
    readonly #ports: ComplianceHeldPorts;
    readonly #waiting = new Map<string, HeldWrite[]>();
    readonly #asking = new Map<string, Asking>();
    readonly #listeners = new Set<() => void>();
    #choices: Map<string, WriteChoice> | null = null;
    /** Never used twice, in this run or an earlier one, so an answer to an item that said something else finds nothing. */
    #n: number;
    /** While what waited is being written nobody is told: they are told once, when it is there to be read. */
    #quiet = 0;
    #unsaid = false;

    constructor(ports: ComplianceHeldPorts = { file: null, workspaceName: (id) => id }) {
        this.#ports = ports;
        this.#n = this.#now();
    }

    onChange(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }

    items(): DeckItem[] {
        return [...this.#asking].flatMap(([workspaceId, a]) => {
            const waiting = this.#waiting.get(workspaceId) ?? [];
            const workspaceName = this.#ports.workspaceName(workspaceId);
            if (waiting.length === 0 || workspaceName === null) return [];
            const asked: Asked = { id: idOf(workspaceId, a), workspaceId, workspaceName, told: a.told, line: a.line, tracked: a.tracked, at: a.at, failed: a.failed, more: a.more, waiting: [...new Set(waiting.map((w) => w.what))] };
            return [consentItem(asked)];
        });
    }

    /** The question this item asks, or null when it asks nothing any more. */
    asked(itemId: string): { readonly workspaceId: string; readonly hold: Hold; readonly waiting: readonly HeldWrite[] } | null {
        for (const [workspaceId, hold] of this.#asking) {
            const waiting = this.#waiting.get(workspaceId) ?? [];
            if (idOf(workspaceId, hold) === itemId && waiting.length > 0) return { workspaceId, hold, waiting };
        }
        return null;
    }

    /** Whether the person said "Write anyway" for the repo as it is seen now. */
    async agreed(workspaceId: string, seen: RepoSeen): Promise<boolean> {
        const choices = await this.#read();
        const choice = choices.get(workspaceId) ?? null;
        if (choice !== null && choiceOnceSeen(choice, seen) !== choice) {
            // Kept for this run at once; a file that cannot be written does not stop a write that is allowed.
            choices.set(workspaceId, choiceOnceSeen(choice, seen));
            await this.#save(workspaceId, choiceOnceSeen(choice, seen)).catch(() => undefined);
        }
        return choiceHolds(choice, seen);
    }

    /** "Write anyway", to what the item said. Thrown when it cannot be kept. */
    async choose(workspaceId: string, hold: Hold): Promise<void> {
        await this.#save(workspaceId, { told: hold.told, repo: hold.repo, on: day(this.#now()) });
    }

    room(workspaceId: string, write: Saying): boolean { return this.replacedBy(workspaceId, write).left.length < MAX_WAITING; }

    /** What waits once this does too: `left`, of which `cut` lost the questions this answers; `gone` had no other. */
    replacedBy(workspaceId: string, write: Saying): { readonly left: readonly HeldWrite[]; readonly cut: readonly HeldWrite[]; readonly gone: readonly HeldWrite[] } {
        const waiting = this.#waiting.get(workspaceId) ?? [];
        const left = waiting.map((w) => without(w, write));
        return { left: left.filter((w) => w !== null), cut: left.filter((w, i) => w !== null && w !== waiting[i]) as HeldWrite[], gone: waiting.filter((_, i) => left[i] === null) };
    }

    /** The same question keeps its item; another question is another item. What is said again waits once, after what came in between. */
    hold(workspaceId: string, write: HeldWrite, why: Hold): void {
        const waiting = this.replacedBy(workspaceId, write).left;
        const was = this.#asking.get(workspaceId);
        // A line that helps one of the writes is worth offering.
        const line = why.line ?? (waiting.length > 0 ? was?.line ?? null : null);
        const tracked = why.tracked || (waiting.length > 0 && was ? was.tracked : false);
        this.#waiting.set(workspaceId, [...waiting, write]);
        if (!was || was.told !== why.told || was.repo !== why.repo || was.line !== line || !sameOut(was.tracked, tracked)) this.#asking.set(workspaceId, { ...why, line, tracked, n: ++this.#n, at: this.#now(), failed: null, more: false });
        this.#changed();
    }

    /** An answer did not do it: the question stays, says why, and can be answered again. `again`: the same answer may do it yet. `tracked`: what goes with it now, where that is not what was said. */
    failed(workspaceId: string, why: string, again: boolean, tracked?: TakenOut): void {
        const was = this.#asking.get(workspaceId);
        if (was) this.#asking.set(workspaceId, { ...was, ...(again ? { tracked: tracked ?? was.tracked } : { line: null, tracked: false }), failed: why, more: tracked !== undefined, n: ++this.#n });
        this.#changed();
    }

    /** What changes in here is told at its end, once. */
    async quietly<T>(run: () => Promise<T>): Promise<T> {
        this.#quiet += 1;
        try {
            return await run();
        } finally {
            this.#quiet -= 1;
            if (this.#quiet === 0 && this.#unsaid) { this.#unsaid = false; this.#changed(); }
        }
    }

    /** What waits for this key, taken out in order. */
    take(workspaceId: string, key: string): readonly HeldWrite[] {
        const waiting = this.#waiting.get(workspaceId) ?? [];
        const mine = waiting.filter((w) => w.key === key);
        if (mine.length > 0) { this.#waiting.set(workspaceId, waiting.filter((w) => w.key !== key)); this.#changed(); }
        return mine;
    }

    waits(workspaceId: string, key: string): boolean { return (this.#waiting.get(workspaceId) ?? []).some((w) => w.key === key); }

    /** Everything that waits here, and the question with it: it is answered. */
    takeAll(workspaceId: string): readonly HeldWrite[] {
        const waiting = this.#waiting.get(workspaceId) ?? [];
        this.#waiting.delete(workspaceId);
        this.#asking.delete(workspaceId);
        this.#changed();
        return waiting;
    }

    async #read(): Promise<Map<string, WriteChoice>> {
        if (this.#choices === null) {
            let raw: unknown = null;
            // A file that cannot be read holds no choice: the person is asked again.
            if (this.#ports.file !== null) try { raw = JSON.parse(await readFile(this.#ports.file, 'utf8')); } catch { /* none */ }
            this.#choices = choicesOf(raw);
        }
        return this.#choices;
    }

    async #save(workspaceId: string, choice: WriteChoice): Promise<void> {
        const next = new Map(await this.#read()).set(workspaceId, choice);
        if (this.#ports.file !== null) await writeJsonAtomic(this.#ports.file, Object.fromEntries(next));
        this.#choices = next;
    }

    #now(): number { return (this.#ports.now ?? Date.now)(); }

    #changed(): void {
        if (this.#quiet > 0) { this.#unsaid = true; return; }
        for (const listener of [...this.#listeners]) { try { listener(); } catch { /* the next change says it again */ } }
    }
}

type Saying = Pick<HeldWrite, 'key' | 'said'>;
/** One that waits, without what `newer` says again: itself where that is nothing of it, null where it is all. */
function without(waits: HeldWrite, { key, said: newer }: Saying): HeldWrite | null {
    const { said } = waits;
    if (!said || !newer || waits.key !== key || said.by !== newer.by) return waits;
    const about = said.about.filter((id) => !newer.about.includes(id));
    return about.length === said.about.length ? waits : about.length === 0 ? null : { ...waits, said: { ...said, about } };
}
const idOf = (workspaceId: string, a: { readonly n: number }): string => `${COMPLIANCE_DECK_PREFIX}${workspaceId}:${a.n}`;
