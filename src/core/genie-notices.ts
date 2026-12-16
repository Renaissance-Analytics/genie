import type { DeckItem } from './deck.js';

// RED STUB (Tynn #1068): the shape only, so the test fails on its assertions; the rules land with the implementation.
export const NOTICE_INFO_MS = 12_000;
export interface NoticeState { readonly seen: readonly string[] }
export const EMPTY_NOTICES: NoticeState = { seen: [] };
export type NoticeEvent = { kind: 'items'; items: readonly DeckItem[]; onBoard: ReadonlySet<string>; dnd: boolean } | { kind: 'expand'; on: boolean } | { kind: 'expire'; id: string };
export interface NoticeStackView { readonly shown: readonly DeckItem[]; readonly more: number; readonly total: number; readonly expanded: boolean; readonly timed: readonly string[] }
export function isNoticeToast(_item: DeckItem, _onBoard: ReadonlySet<string>): boolean { return false; }
export function noticeReducer(state: NoticeState, _event: NoticeEvent): NoticeState { return state; }
export function noticeView(_state: NoticeState, _items: readonly DeckItem[], _onBoard: ReadonlySet<string>): NoticeStackView { return { shown: [], more: 0, total: 0, expanded: false, timed: [] }; }
