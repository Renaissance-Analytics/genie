import type { DisplayPost } from '../core/artboard.js';
import type { DeckItem } from '../core/deck.js';
import { visualRefsOf } from '../core/question-visuals.js';

/** One empty list, so a window that drives nothing reports once, not on every render. */
const NONE: readonly DeckItem[] = Object.freeze([]);

/**
 * WHAT THIS WINDOW REPORTS TO ITS MAIN PROCESS'S QUESTION WINDOW (Tynn #726 part 1): driving another machine, that
 * machine and its Deck (main keeps only the live questions, main/remote-questions.ts); otherwise nothing, which takes back
 * what it reported before.
 */
export function remoteQuestionFeed(input: { connected: boolean; host: string | null; items: readonly DeckItem[] | null }): { host: string; items: readonly DeckItem[] } {
    if (!input.connected || !input.host) return { host: input.host ?? '', items: NONE };
    return { host: input.host, items: input.items ?? NONE };
}

/** How an answer the question window sent back came out, for main: ok, or the host's refusal in its own words. */
export async function answerOutcome(act: () => Promise<unknown>): Promise<{ ok: true } | { ok: false; reason: string }> {
    try {
        await act();
        return { ok: true };
    } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
}

/**
 * A connected machine's question's VISUALS (Tynn #835), for this window's question window (`deck.visuals`): read from that
 * machine through this window's connection with `questions.visuals`, as its own windows read them (Tynn #796: it was its
 * ArtBoard's reader, which only a machine's own window has, so every visual read "could not be loaded"). `null` = no
 * longer connected. A read that fails is the reason.
 */
export async function deckVisualsAnswer(item: DeckItem, bridge: { readonly questions?: { visuals(id: string): Promise<{ ok: true; posts: DisplayPost[] } | { ok: false; reason: string }> } | undefined } | null): Promise<{ ok: true; posts: DisplayPost[] } | { ok: false; reason: string }> {
    try {
        if (visualRefsOf(item.answer.kind === 'form' ? item.answer.questions ?? [] : []).length === 0) return { ok: true, posts: [] };
        if (!bridge) return { ok: false, reason: 'this window is no longer connected to that machine' };
        if (!bridge.questions) return { ok: false, reason: 'that machine cannot show a question’s visuals' };
        return await bridge.questions.visuals(item.id);
    } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
}
