/**
 * WHAT A PAGE WAITS FOR, AND FOR HOW LONG (Tynn #984). The Toolchain is drawn when its rows are read; each row asks its program, and
 * somebody else for its newest version. On a dead line that held the page until the last question was given up on. A look waits a few
 * seconds; an answer that comes later is kept for its row, which is read again then.
 */
const SOON_MS = 3_000;
/** A late answer nobody came for is not served as news. */
const KEPT_MS = 5 * 60_000;

interface Question<T> { late: boolean; readonly answer: Promise<T | null> }

export class Soon<T> {
    readonly #asked = new Map<string, Question<T>>();
    readonly #kept = new Map<string, { readonly value: T; readonly at: number; readonly after: number }>();

    /** `changes`: how often something was installed or taken away that this tool's answer depends on. An answer kept from before the last time is not served. */
    constructor(private readonly ask: (tool: string, installed?: string | null) => Promise<T | null>, private readonly came: (tool: string) => void, private readonly ms = SOON_MS, private readonly changes: (tool: string) => number = () => 0) {}

    /** For a look at every tool. `null` after a few seconds; `came` says when the answer is there after all. `ask`: asked in this way instead. */
    readonly soon = async (tool: string, installed?: string | null, ask?: () => Promise<T | null>): Promise<T | null> => {
        const kept = this.late(tool, installed);
        if (kept !== null) return kept;
        const question = this.#question(tool, installed, ask);
        if (question.late) return null;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const end = new Promise<null>((resolve) => { timer = setTimeout(() => { question.late = true; resolve(null); }, this.ms); });
        return Promise.race([question.answer, end]).finally(() => clearTimeout(timer));
    };

    /** For one tool, asked by a person or by its late answer: waits as long as the question itself does. */
    readonly fully = async (tool: string, installed?: string | null): Promise<T | null> => this.late(tool, installed) ?? this.#question(tool, installed).answer;

    /** The answer that came after its look had gone on, once. */
    late(tool: string, installed?: string | null): T | null {
        const key = keyOf(tool, installed), kept = this.#kept.get(key);
        this.#kept.delete(key);
        return kept !== undefined && Date.now() - kept.at < KEPT_MS && kept.after === this.changes(tool) ? kept.value : null;
    }

    /** It is asked anew: an answer to a question from before is no news any more, whenever it comes. Whether one was still open (Tynn #1769). */
    drop(tool: string, installed?: string | null): boolean {
        const key = keyOf(tool, installed);
        this.#kept.delete(key);
        return this.#asked.delete(key);
    }

    #question(tool: string, installed: string | null | undefined, ask = () => this.ask(tool, installed)): Question<T> {
        const key = keyOf(tool, installed), open = this.#asked.get(key);
        if (open) return open;
        const question: Question<T> = { late: false, answer: ask().catch(() => null).then((value) => {
            if (this.#asked.get(key) !== question) return value;
            this.#asked.delete(key);
            if (question.late && value !== null) {
                this.#kept.set(key, { value, at: Date.now(), after: this.changes(tool) });
                this.came(tool);
            }
            return value;
        }) };
        this.#asked.set(key, question);
        return question;
    }
}

const keyOf = (tool: string, installed: string | null | undefined): string => `${tool} ${installed ?? ''}`;
