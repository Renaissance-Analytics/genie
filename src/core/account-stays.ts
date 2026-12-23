import type { DeckItem } from './deck.js';

/**
 * ONE CARD FOR A SWITCH THAT DID NOT TAKE (Tynn #1248). An agent the new account did not start goes back to the account it was on and
 * works on: it is not broken, and no card or red mark says so. What the person is told is this, once for the whole switch: how many
 * agents stay, where, and why. It grows as more go back. It only tells (`info`): each agent's header and chat go on saying it.
 */
export const ACCOUNT_STAYS_DECK_PREFIX = 'genie:account-stays:';

/** The agents of one provider that went back since the switch to `to` (main/session-host.ts `failedMoves`). */
export interface FailedMove {
    readonly provider: string;
    readonly to: { readonly id: string; readonly label: string };
    /** Where they stay, by name, each once. */
    readonly from: readonly string[];
    /** Why, in the provider's own words, each once. */
    readonly said: readonly string[];
    readonly count: number;
    /** When the first one went back: it tells this switch from the next one to the same account. */
    readonly at: number;
}

const idOf = (m: FailedMove): string => `${ACCOUNT_STAYS_DECK_PREFIX}${m.provider}:${m.to.id}:${m.at}`;
const named = (names: readonly string[]): string => (names.length < 2 ? names[0] ?? 'their account' : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`);

function cardFor(m: FailedMove): DeckItem {
    const one = m.count === 1;
    const did = `${one ? 'It' : 'They'} could not start on ${m.to.label}`;
    return {
        id: idOf(m),
        source: 'genie',
        notice: 'info',
        agentId: null,
        agentName: null,
        workspaceId: null,
        title: `${m.count} ${one ? 'agent stays' : 'agents stay'} on ${named(m.from)}. ${did}${m.said.length > 0 ? `: ${m.said[0]!}` : ''}`,
        blocking: false,
        priority: 'normal',
        at: m.at,
        answer: { kind: 'inline', options: [{ id: 'dismiss', label: 'Dismiss', tone: 'neutral' }] },
        forwardedFrom: null,
        detail: [...m.said, one ? 'Its chat and its work are unchanged, and it carries on there.' : 'Their chats and their work are unchanged, and they carry on there.'].join('\n'),
        provider: m.provider,
    };
}

/** The cards, and which of them the person put away. */
export class AccountStaysNotices {
    readonly #read: () => readonly FailedMove[];
    readonly #dismissed = new Set<string>();
    readonly #listeners = new Set<() => void>();

    constructor(read: () => readonly FailedMove[]) { this.#read = read; }

    items(): DeckItem[] {
        return this.#read().map(cardFor).filter((item) => !this.#dismissed.has(item.id));
    }

    dismiss(id: string): boolean {
        if (!this.items().some((item) => item.id === id)) return false;
        this.#dismissed.add(id);
        this.changed();
        return true;
    }

    /** Who stays has changed: the Deck is read again. */
    changed(): void {
        const now = new Set(this.#read().map(idOf));
        for (const id of this.#dismissed) if (!now.has(id)) this.#dismissed.delete(id);
        for (const listener of this.#listeners) { try { listener(); } catch { /* a listener's failure is its own */ } }
    }

    onChange(listener: () => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }
}
