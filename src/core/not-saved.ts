import type { DeckItem } from './deck.js';

/**
 * A CHAT THAT IS NOT BEING SAVED, as it is said (Tynn #1251; core/unsaved-chat.ts keeps its rows). Pure: the window reads this too.
 * What the chat, the Agent view and the notice say of it. `words` name the reason; `label` is the one button.
 */
export interface NotSaved {
    readonly words: string;
    readonly label: string;
    readonly since: number;
    /** Rows past the bound, gone for good. */
    readonly lost: number;
}
export type SaveAnswer = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export const KEPT_WORDS = 'Genie keeps what is new until it closes, and saves it as soon as it can.';

/** `Its 12 oldest new lines did not fit and are not saved.` */
export function lostWords(lost: number): string | null {
    return lost === 0 ? null : lost === 1 ? 'Its oldest new line did not fit and is not saved.' : `Its ${lost.toLocaleString('en-US')} oldest new lines did not fit and are not saved.`;
}

export const NOT_SAVED_DECK_PREFIX = 'chat-not-saved:';
export const SAVE_CHAT_OPTION = 'save-chat';

/** THE NOTICE: it waits on the person, so it stays until the chat is saved again. Its button is the chat's own. */
export function notSavedDeckItem(chat: { readonly agentId: string; readonly agentName: string; readonly workspaceId: string | null; readonly state: NotSaved }): DeckItem {
    const { state } = chat;
    return {
        id: `${NOT_SAVED_DECK_PREFIX}${chat.agentId}`,
        source: 'genie',
        notice: 'action',
        agentId: chat.agentId,
        agentName: chat.agentName,
        workspaceId: chat.workspaceId,
        title: `${chat.agentName}’s chat is not being saved`,
        blocking: false,
        priority: 'high',
        at: state.since,
        answer: { kind: 'inline', options: [{ id: SAVE_CHAT_OPTION, label: state.label, tone: 'ok' }] },
        forwardedFrom: null,
        detail: [state.words, lostWords(state.lost), KEPT_WORDS].filter((line) => line !== null).join('\n'),
    };
}
