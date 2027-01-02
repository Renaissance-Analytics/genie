import { useContext } from 'react';
import type { DeckItem } from '../../core/deck.js';
import { pressOfFeature } from '../../core/feature-press.js';
import { RestsContext } from '../approval-hold.js';
import { useHeldWords } from '../card-read.js';
import { Acts } from '../only-look.js';
import { HostButton } from './HostButton.js';

/**
 * THE OPTION OF AN ITEM THAT IS A PIECE OF WORK OF THE HOST (Tynn #1616; `DeckItem.press`), wherever the item is shown: it works
 * from the press until the host has answered, says how far the host is also when somebody else pressed, and says why not at the
 * button. `null` for any other item, and in a window that may only look.
 */
export function DeckPress({ item, onAnswer, className = '' }: { readonly item: DeckItem; readonly onAnswer: (item: DeckItem, optionId: string) => unknown; readonly className?: string }) {
    const rests = useContext(RestsContext), held = useHeldWords(), press = item.press, option = item.answer.kind === 'inline' ? item.answer.options.find((o) => o.id === press?.option) : undefined;
    if (press === undefined || option === undefined) return null;
    return (
        <Acts>
            <HostButton {...pressOfFeature({ kind: 'deck.answer', item, optionId: option.id })} underWay={press.words !== undefined} busyWords={press.words} type="button" size="xs" color="blue" icon="key-round"
                data-approval-option={option.id} disabled={rests} {...held} className={className} run={() => onAnswer(item, option.id)}>{option.label}</HostButton>
        </Acts>
    );
}
