import type { DeckItem } from '../core/deck.js';

/** What the person writes in a question on the Dashboard or the phone (Tynn #1250). Not held yet: these say what there is today. */
export function answersOf(_which: string): void {}
export function letAnswerGo(_id: string): void {}
export function answerGoing(_id: string): (sent: boolean) => void { return () => {}; }
export function useWithLeftAnswers(items: readonly DeckItem[] | null): readonly DeckItem[] | null { return items; }
