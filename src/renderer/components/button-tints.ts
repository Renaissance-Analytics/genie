/**
 * A TINT IN THE DARK THEME (Tynn #1365). Fancy's plain Button brings a dark background, border and text of its own, and a class
 * for the light theme does not replace them. So a Button whose tint says something says it a second time, for the dark theme.
 */
export const WARNING_IN_DARK = 'dark:border-[var(--warning)] dark:bg-[var(--warning)]/10 dark:text-[var(--fg-1)] dark:hover:bg-[var(--warning)]/20';
export const DANGER_IN_DARK = 'dark:border-[var(--danger)] dark:bg-[var(--danger)]/10 dark:text-[var(--fg-1)] dark:hover:bg-[var(--danger)]/20';
/** What is chosen among a few: seen as chosen while the mouse is still on it too. Its border is the choice's own, in both themes. */
export const CHOSEN_IN_DARK = 'dark:bg-[var(--violet-500)]/25 dark:text-[var(--fg-1)] dark:hover:bg-[var(--violet-500)]/35';
