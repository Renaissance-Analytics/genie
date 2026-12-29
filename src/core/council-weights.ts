import type { DeckLine, RequestWeight } from './deck.js';

/**
 * THE VOTE WEIGHTS ON A CARD THAT ASKS FOR A COUNCIL, OR FOR OTHER MEMBERS IN ONE (Tynn #1288): the person changes them before
 * approving. What the agent asked for is kept beside them, and every change makes another thing to approve.
 */
/** By member: what the person chose, and over which number: what was asked, or what it had when nothing was asked of it. */
export type Chosen = Readonly<Record<string, { readonly to: number; readonly over: number }>>;
export const MAX_VOTE_WEIGHT = 1_000_000;

export const changedWeights = (weights: readonly RequestWeight[]): readonly RequestWeight[] => weights.filter((w) => w.weight !== w.asked);
/** What the person changed, said on the card before the rest. */
export const weightsSaid = (weights: readonly RequestWeight[]): readonly DeckLine[] => {
    const changed = changedWeights(weights);
    return changed.length ? [{ label: 'You changed', text: changed.map((w) => `${w.name}’s vote weight: ${w.weight}, asked for ${w.asked}`).join('; ') }] : [];
};

/** The person's numbers with this one: none is kept that is what was asked. A refusal in words, or the numbers. */
export function choose(weights: readonly RequestWeight[], chosen: Chosen, member: string, was: number, weight: number): Chosen {
    const now = weights.find((w) => w.id === member);
    if (!now) throw new Error('It is not a member of what is asked for here. Nothing was changed.');
    if (!Number.isInteger(weight) || weight < 0 || weight > MAX_VOTE_WEIGHT) throw new Error('A vote weight is a whole number from 0 to 1,000,000. Nothing was changed.');
    if (now.weight !== was) throw new Error(`${now.name}’s vote weight has changed since you read it: it is ${now.weight} now. Nothing was changed.`);
    const { [member]: _old, ...others } = chosen;
    return weight === now.asked ? others : { ...others, [member]: { to: weight, over: now.asked } };
}
/** The same for the agent, in its mail; nothing when all of it is as it asked. */
export const weightsTold = (weights: readonly RequestWeight[]): { readonly weights_changed?: readonly { readonly member: string; readonly asked: number; readonly approved: number }[] } => {
    const changed = changedWeights(weights);
    return changed.length ? { weights_changed: changed.map((w) => ({ member: w.name, asked: w.asked, approved: w.weight })) } : {};
};
