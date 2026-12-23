import { useSyncExternalStore } from 'react';
import type { DeckItem } from '../core/deck.js';
import { dropDraft, leftQuestions, putDraft, type QuestionDraft, type QuestionDrafts } from '../core/question-drafts.js';

/**
 * WHAT THE PERSON HAS WRITTEN IN A QUESTION ON THE DASHBOARD OR THE PHONE (Tynn #1250), held by the window rather than by the
 * row: a row is redrawn, folded, moved and taken away by whatever the agents do, and none of that may cost a character.
 * The question window keeps its own (question-main.tsx, main/question-window.ts); the rules are the same ones
 * (core/question-drafts.ts).
 *
 * One set per host this window drives: its questions are not another host's, so a switch never makes one look withdrawn.
 */
export interface AnswersPort {
    load(): Promise<Record<string, QuestionDrafts>>;
    save(host: string, id: string, draft: QuestionDraft | null): void;
}
export async function keepAnswersWith(_device: AnswersPort): Promise<void> {}
let host = '';
const byHost = new Map<string, QuestionDrafts>();
const NONE: QuestionDrafts = Object.freeze({});
/** Questions whose answer, Dismiss or message is on its way: their leaving is the person's own doing, not a loss. */
const going = new Set<string>();
const listeners = new Set<() => void>();
const tell = (): void => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const drafts = (): QuestionDrafts => byHost.get(host) ?? NONE;
const set = (next: QuestionDrafts): void => { byHost.set(host, next); tell(); };

/** The window drives this host now ('' = its own). */
export function answersOf(which: string): void {
    if (which === host) return;
    host = which;
    tell();
}

export function keepAnswer(id: string, draft: QuestionDraft): void { set(putDraft(drafts(), id, draft)); }

/** The person is done with it: closed, or what they wrote went where they sent it. */
export function letAnswerGo(id: string): void { set(dropDraft(drafts(), id)); }

/** The person sends it. Say how it went: sent, its draft goes; refused, it is kept as it was. */
export function answerGoing(id: string): (sent: boolean) => void {
    const from = host;
    going.add(id);
    tell();
    return (sent) => {
        going.delete(id);
        if (sent) byHost.set(from, dropDraft(byHost.get(from) ?? NONE, id));
        tell();
    };
}

export function keptAnswer(id: string): QuestionDraft | undefined { return drafts()[id]; }

/** What is written in one question: its row is redrawn with it, and no other. */
export function useKeptAnswer(id: string): QuestionDraft | undefined {
    const read = (): QuestionDraft | undefined => keptAnswer(id);
    return useSyncExternalStore(subscribe, read, read);
}

const NO_ITEMS: readonly DeckItem[] = Object.freeze([]);
let last: readonly DeckItem[] = NO_ITEMS;
/** The questions that left `items` while the person was writing in them; the same list as long as they are the same. */
export function leftAnswers(items: readonly DeckItem[] | null): readonly DeckItem[] {
    // No list yet says nothing about what is gone.
    const now = items === null ? NO_ITEMS : leftQuestions(drafts(), new Set([...items.map((i) => i.id), ...going]));
    const same = now.length === last.length && now.every((item, i) => item.id === last[i]!.id && item.revision === last[i]!.revision);
    if (!same) last = now;
    return last;
}

/** The Deck's items with those among them: what a surface that lists the person's questions draws. `null` stays `null`. */
export function useWithLeftAnswers(items: readonly DeckItem[] | null): readonly DeckItem[] | null {
    const read = (): readonly DeckItem[] => leftAnswers(items);
    const left = useSyncExternalStore(subscribe, read, read);
    return items === null || left.length === 0 ? items : [...items, ...left];
}
