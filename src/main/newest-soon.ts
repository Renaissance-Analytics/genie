import type { Latest } from '../core/toolchain-indexes.js';
import type { LatestIndex } from './toolchain-prober.js';

/**
 * WHAT IS NEWEST, WHILE A PAGE WAITS (Tynn #984). The Toolchain is drawn when its rows are read, and each row asks somebody else
 * for its newest version: on a dead line that held the page until the last question was given up on. A look waits a few seconds;
 * an answer that comes later is kept for its row, which is read again then.
 */
const SOON_MS = 3_000;
/** A late answer nobody came for is not served as news. */
const KEPT_MS = 5 * 60_000;

interface Question { late: boolean; readonly answer: Promise<Latest | null> }

export class NewestSoon {
    readonly #asked = new Map<string, Question>();
    readonly #kept = new Map<string, { readonly value: Latest; readonly at: number }>();

    constructor(private readonly ask: LatestIndex, private readonly came: (tool: string) => void) {}

    /** For a look at every tool. `null` after a few seconds; `came` says when the answer is there after all. */
    readonly soon: LatestIndex = async (tool, installed) => {
        const key = keyOf(tool, installed), kept = this.#take(key);
        if (kept !== null) return kept;
        const question = this.#question(tool, installed);
        if (question.late) return null;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const end = new Promise<null>((resolve) => { timer = setTimeout(() => { question.late = true; resolve(null); }, SOON_MS); });
        return Promise.race([question.answer, end]).finally(() => clearTimeout(timer));
    };

    /** For one tool, asked by a person or by its late answer: waits as long as the question itself does. */
    readonly fully: LatestIndex = async (tool, installed) => this.#take(keyOf(tool, installed)) ?? this.#question(tool, installed).answer;

    #question(tool: string, installed: string | null | undefined): Question {
        const key = keyOf(tool, installed), open = this.#asked.get(key);
        if (open) return open;
        const question: Question = { late: false, answer: this.ask(tool, installed).catch(() => null).then((value) => {
            this.#asked.delete(key);
            if (question.late && value !== null) {
                this.#kept.set(key, { value, at: Date.now() });
                this.came(tool);
            }
            return value;
        }) };
        this.#asked.set(key, question);
        return question;
    }

    #take(key: string): Latest | null {
        const kept = this.#kept.get(key);
        this.#kept.delete(key);
        return kept !== undefined && Date.now() - kept.at < KEPT_MS ? kept.value : null;
    }
}

const keyOf = (tool: string, installed: string | null | undefined): string => `${tool} ${installed ?? ''}`;
