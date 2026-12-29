import type { PromptBlock } from './prompt-content.js';
import type { NoticeMail } from './stream-event.js';

/**
 * WHAT AN AGENT WAS GIVEN AND MAY NOT HAVE READ WHEN ITS RUN ENDED (Tynn #1214). A provider takes a message at once and reads it at its next
 * step; one it had not read ends with its process. {@link HandedPrompts} is what a run knows of that, and {@link fateOf} what the provider's
 * own file of the conversation says: a message in it is never sent again, one that is not in it goes to the next run, and one that cannot be
 * told is kept in the chat for the person.
 */
export interface HandedPrompt {
    readonly id: string;
    readonly text: string;
    readonly by: string | null;
    readonly sent: { readonly content: readonly PromptBlock[]; readonly attachments: readonly string[] } | null;
    readonly mail: readonly NoticeMail[] | undefined;
    /** When the provider got it, by this machine's clock. */
    readonly at: number;
    /** Its row in the chat holds what is needed to send it again. */
    readonly kept: boolean;
    /** Never sent again from here: somebody else tells it again. */
    readonly retold: boolean;
    /** It began the turn, not joined one. */
    opening: boolean;
    /** Nothing says yet that the agent read it. */
    open: boolean;
}

/** What is written of one when its run ends, for the look at the file: also by a later Genie. */
export interface GivenTo {
    readonly provider: string;
    readonly chat: string | null;
    /** From when on the file is read, and which of the messages with these words since then it is (the first is 1). */
    readonly since: number;
    readonly nth: number;
    readonly opening?: true;
    /** The run was ended to start the next one at once: it reads as waiting, not as undelivered. */
    readonly carry?: true;
}

export class HandedPrompts {
    /** Since the turn began, the oldest first: what was read too, to tell two with the same words apart. */
    #all: HandedPrompt[] = [];

    /** A new turn begins: what was before it is over. `null`: with something that is no message (a command). */
    opened(prompt: Omit<HandedPrompt, 'opening' | 'open'> | null): void {
        this.#all = prompt === null ? [] : [{ ...prompt, opening: true, open: true }];
    }

    joined(prompt: Omit<HandedPrompt, 'opening' | 'open'>): HandedPrompt {
        const given = { ...prompt, opening: false, open: true };
        this.#all.push(given);
        return given;
    }

    /** One that waited began a turn of its own. */
    began(prompt: HandedPrompt | undefined): void {
        for (const p of this.#all) if (p.opening) { p.opening = false; p.open = false; }
        if (prompt) prompt.opening = true;
    }

    /** The provider was busy, and the turn's own message was sent once more. */
    openedAgain(): void {
        for (const p of this.#all) if (p.opening) p.open = true;
    }

    /** The agent has the message its turn began with. */
    openingRead(): void {
        for (const p of this.#all) if (p.opening) p.open = false;
    }

    /** Its run ends: what may not have been read, each once. `stopped`: the person had stopped the turn, so what began it is not begun again. */
    leave(stopped: boolean): Array<{ readonly prompt: HandedPrompt; readonly since: number; readonly nth: number }> {
        const all = this.#all;
        this.#all = [];
        return all.filter((p) => p.open && !p.retold && !(stopped && p.opening)).map((prompt) => {
            const alike = all.filter((p) => givenWords(p.text, p.sent?.content ?? null) === givenWords(prompt.text, prompt.sent?.content ?? null));
            return { prompt, since: alike[0]!.at, nth: alike.indexOf(prompt) + 1 };
        });
    }
}

/** A prompt in the provider's file: its words, without what Genie put above them, and how many pictures it had. */
export interface ReadPrompt { readonly words: string; readonly images: number }

const plain = (text: string): string => text.replace(/\r\n?/g, '\n').trim();
/** The words a provider was given for a message, its files' own lines included. */
export const givenWords = (text: string, content: readonly PromptBlock[] | null): string =>
    plain(content === null ? text : content.map((b) => (b.type === 'text' ? b.text : '')).join(''));

/** Fewer characters than this inside other words prove nothing. */
const PART_CHARS = 20;
const LETTER = /[\p{L}\p{N}]/u;
/** `part` stands in `whole` as words of its own. */
function standsIn(whole: string, part: string): boolean {
    for (let at = whole.indexOf(part); at !== -1; at = whole.indexOf(part, at + 1)) {
        if (!LETTER.test(whole[at - 1] ?? ' ') && !LETTER.test(whole[at + part.length] ?? ' ')) return true;
    }
    return false;
}

/** What became of the `nth` message with these words, by what the file has since the first of them. */
export function fateOf(words: string, nth: number, inFile: readonly ReadPrompt[]): 'read' | 'unread' | 'unknown' {
    let sure = 0, maybe = 0;
    for (const p of inFile) {
        const said = plain(p.words);
        // Only pictures: nothing tells one from another.
        if (words === '') { if (said === '' && p.images > 0) sure += 1; else if (p.images > 0) maybe += 1; }
        else if (said === words || (words.length >= PART_CHARS && said.includes(words))) sure += 1;
        else if (words.length < PART_CHARS && standsIn(said, words)) maybe += 1;
    }
    return sure >= nth ? 'read' : sure + maybe >= nth ? 'unknown' : 'unread';
}
