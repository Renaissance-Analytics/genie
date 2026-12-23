import type { DeckItem } from './deck.js';

/** Stubs (Tynn #1251). */
export interface NotSaved { readonly words: string; readonly label: string; readonly since: number; readonly lost: number }
export type SaveAnswer = { readonly ok: true } | { readonly ok: false; readonly reason: string };
export const KEPT_WORDS = '';
export const NOT_SAVED_DECK_PREFIX = 'chat-not-saved:';
export const SAVE_CHAT_OPTION = 'save-chat';
export function notSavedDeckItem(chat: { readonly agentId: string; readonly agentName: string; readonly workspaceId: string | null; readonly state: NotSaved }): DeckItem {
    return { id: `${NOT_SAVED_DECK_PREFIX}${chat.agentId}`, source: 'genie', notice: 'info', agentId: null, agentName: null, workspaceId: null, title: '', blocking: false, priority: 'normal', at: 0, answer: { kind: 'inline', options: [{ id: SAVE_CHAT_OPTION, label: '', tone: 'ok' }] }, forwardedFrom: null };
}
