import type { DeckItem } from '../core/deck.js';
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

/** A person's answer to one of the host's own items: null once it is done, else why not, in words (Tynn #519). */
export async function answerWaiting(_features: Pick<GenieBridge['features'], 'act'>, _item: DeckItem, _optionId: string, _took?: (data: FeatureData) => void): Promise<string | null> {
    return 'not built yet';
}
