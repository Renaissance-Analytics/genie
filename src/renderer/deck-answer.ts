import type { DeckItem } from '../core/deck.js';
import { isDeckItemGone } from '../core/deck-answer-wire.js';
import type { QuestionImageDraft } from '../core/question-images.js';
import type { FeatureData } from './features.js';
import type { GenieBridge } from './bridge.js';

/**
 * A FILLED QUESTION FORM, ANSWERED (Tynn #652): the one call the desktop's Deck and the phone both make — the labels picked
 * and one note per question, as one feature action. main checks it (a question with neither an option nor a note, a label
 * that is not an option) and rejects with the reason, which the caller says beside the Answer button.
 */
export function answerDeckForm(features: Pick<GenieBridge['features'], 'act'>, item: DeckItem, selections: string[][], notes: string[], images?: readonly QuestionImageDraft[]): Promise<FeatureData> {
    // Images pasted into the notes (Tynn #1105) go with it; the bridge stages their bytes.
    return features.act({ kind: 'deck.answerForm', item, selections, notes, note: '', ...(images && images.length > 0 ? { images } : {}) });
}

/**
 * A person's answer to one of the host's own items, awaited where they gave it (Tynn #519): null once it is done, else why
 * not, in words. One that was answered already is done.
 */
export async function answerWaiting(features: Pick<GenieBridge['features'], 'act'>, item: DeckItem, optionId: string, took?: (data: FeatureData) => void): Promise<string | null> {
    try {
        const data = await features.act({ kind: 'deck.answer', item, optionId });
        took?.(data);
        return null;
    } catch (error) {
        // Electron wraps a handler's throw as "Error invoking remote method '<channel>': Error: <reason>".
        const reason = (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '');
        return isDeckItemGone(reason) ? null : reason;
    }
}
