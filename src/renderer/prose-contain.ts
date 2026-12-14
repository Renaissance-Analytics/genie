/**
 * PROSE THAT NEVER WIDENS ITS COLUMN (Tynn story #378). For a react-fancy ContentRenderer inside a column that scrolls
 * only up and down — the question window, its file drawer:
 *
 * - a code block scrolls sideways inside its own box (react-fancy gives `pre` `overflow-x: auto`; here it is also held to
 *   the column's width);
 * - a table becomes its own scroll box (`display: block`, at most the column's width, `overflow-x: auto`) — a Markdown
 *   table is not one by itself, so a wide one widened everything around it;
 * - long unbroken text wraps (`overflow-wrap: anywhere`, the rule the approval card already follows, genie#1503); a
 *   table's cells keep the ordinary rule, so a wide table scrolls rather than breaking every word into letters.
 */
export const CONTAINED_PROSE = '[&_pre]:max-w-full [&_pre]:overflow-x-auto [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto [&_table]:[overflow-wrap:normal] [overflow-wrap:anywhere]';

/**
 * A PERSON'S MESSAGE IN THE CHAT (Tynn issue #784), its column and its bubble — one definition for the thread's message and
 * the one held in the send buffer (ChatHeldSend), which is drawn where the message will be.
 *
 * The column is packed to the right (`self-end`, `items-end`), so the bubble is sized to fit its content, never
 * stretched. It wraps ANYWHERE: `break-word` (Tailwind `break-words`) breaks a long token only once the box is already as
 * wide as that token — it does not lower the box's min-content width — so a bearer token or a JSON line made the bubble
 * wider than its column, and, aligned to the end, it overflowed to the LEFT, where a scroller cannot reach: every line
 * started mid-word. `anywhere` lowers the min-content width, and `max-w-full min-w-0` hold the bubble to its column. The
 * person's own newlines are kept (`whitespace-pre-wrap`, the owner, 2026-10-21).
 */
export const PERSON_MESSAGE = 'flex min-w-0 max-w-[86%] flex-col items-end gap-1 self-end';
export const PERSON_TEXT = 'min-w-0 max-w-full whitespace-pre-wrap [overflow-wrap:anywhere]';
