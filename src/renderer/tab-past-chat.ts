/**
 * WHAT LIES BEHIND THE OPEN CHAT IS NOT REACHED WITH TAB (Tynn #1316). In a narrow window the chat stands over the page, and the
 * page beside it stays in use. A control that would get the focus unseen, under the chat, is passed over: forwards to the next
 * one that can be seen and then into the chat, backwards to the one before. Only the Tab key is followed; a press and Genie's own
 * moves of the focus are left as they are.
 */
export function useTabPastChat(_over: boolean): void { /* not yet */ }
