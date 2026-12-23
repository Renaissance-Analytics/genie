import type { DeckItem } from '../core/deck.js';

export function openedHere(_item: DeckItem, _optionId: string, _elsewhere: boolean, _open: (url: string) => void): boolean {
    return false;
}
