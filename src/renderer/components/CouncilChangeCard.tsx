import type { DeckItem } from '../../core/deck.js';
import { heldAs, refusedOn, whyBesides, type RefusedAnswer } from '../../core/sent-answers.js';
import { ApprovalCard } from './ApprovalCard.js';

/**
 * WHAT A MEMBER ASKS FOR IN THIS COUNCIL (Tynn #1394), on the council's own page: the Deck's own card, so what is read and
 * what is pressed is the same in both. While it is here it is no card over the page (Shell.tsx).
 */
export function CouncilChangeCard({ item, refused, onAnswer }: { item: DeckItem; refused: RefusedAnswer | null | undefined; onAnswer: (item: DeckItem, optionId: string, note?: string) => void }) {
    if (item.answer.kind !== 'inline') return null;
    return (
        <div data-council-change={item.id} className="-m-3">
            <ApprovalCard compact keys={false} heldAs={heldAs(item)} {...refusedOn(refused, item)} agentName={item.agentName ?? undefined} answering={null} lines={item.lines} weights={item.weights && { item: item.id, members: item.weights }}
                approval={{ question: item.title, options: item.answer.options, why: whyBesides(item, refused) }} onAnswer={(optionId, note) => onAnswer(item, optionId, note)} />
        </div>
    );
}
