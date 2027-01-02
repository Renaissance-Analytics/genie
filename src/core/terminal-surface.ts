import type { DeckItem } from './deck.js';

/**
 * A TERMINAL AN AGENT STARTS FOR THE PERSON (Tynn #722; the owner, 2026-11-14: an agent said "The publish is running in a
 * Genie terminal you can see. It's paused at npm's two-factor step", but no terminal had opened anywhere the owner could
 * see). Two parts, both here so they are tested without a window:
 *
 * - `needsPerson`: does a terminal's output ask the PERSON for something (a 2FA code, a password, a yes/no, a login)?
 * - what the tool tells the agent: whether the terminal is on the person's screen. It never says "on screen" for a terminal
 *   only running in the background — an agent believed it was visible and told the person so.
 *
 * An agent never moves the person's view (core/view-requests.ts), so "brought in front of them" is an item that waits (Tynn #1821,
 * main/terminal-asks.ts) with a one-click Show terminal, not a navigation.
 */

/** Lines a terminal prints when it is waiting for a person, not for the machine. */
const PROMPTS: readonly RegExp[] = [
    /one[- ]time (?:password|code|passcode)/i,
    /\b(?:2fa|two[- ]factor|otp)\b/i,
    /(?:verification|authentication|security|authenticator) code/i,
    /^\s*(?:\S+ )?(?:password|passphrase)\b[^\n]*:\s*$/im,
    /enter (?:the |your )?(?:pass(?:word|phrase)|code|pin|token)/i,
    /(?:username|login|email) for ['"]?\S+['"]?:\s*$/im,
    /\[(?:y\/n|y\/N|Y\/n|yes\/no)\]\s*\??\s*$/m,
    /\((?:y\/n|yes\/no)\)\s*\??\s*$/im,
    /press (?:enter|return|any key)/i,
];

/** Does this text from a terminal ask the person for something? */
export function needsPerson(text: string): boolean {
    return PROMPTS.some((p) => p.test(text));
}

/** The workspace's Terminals tab: where a Show terminal button goes. */
export function showTerminalRoute(workspaceId: string): string {
    return `genie://workspace/${workspaceId}?view=terminals`;
}

/** How much of a terminal's output is looked at: what it printed last. */
export const ASKING_TAIL = 400;
/** The marks a terminal draws with: colours, moves of the cursor, its title. */
const MARKS = /\x1b(?:\[[0-9;?<=>]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[ -/]*[0-9:;<=>?@A-Z^-~])/g;

/** Empty lines; with a move of the cursor to a line and a column after them they are the rest of a screen that was drawn to its end. */
const REST = /(?:\r?\n(?:\x1b\[[0-9;]*[Km])*)+(?:\x1b\[[0-9]+;([0-9]+)H)?/g;
/** Where a screen is drawn again from its top. */
const HOME = /\x1b\[(?:1;1)?H/g;
/** A move of the cursor to a place: without one there is no such screen to look for. */
const MOVED = /\x1b\[[0-9;]*H/;
/** What stands on the line that `raw` ends with. */
const lastLine = (raw: string): string => (raw.split(/\n|\x1b\[[0-9;]*H/).at(-1) ?? '').replace(MARKS, '').split('\r').findLast((part) => part !== '')?.trimEnd() ?? '';

/**
 * What is seen of it: without the marks, and of a line that was drawn over (a wheel that turns) what stands there now. The console of
 * Windows draws the empty lines below a prompt too and goes back up to it: with the cursor behind the prompt's last letter it stands open.
 */
export function seenTail(raw: string): string {
    const open = !MOVED.test(raw) ? raw : raw.replace(REST, (rest: string, column: string | undefined, at: number) => {
        if (column === undefined) return rest;
        const line = lastLine(raw.slice(Math.max(0, at - 1_000), at));
        return line !== '' && Number(column) > line.length ? '' : rest;
    });
    const lines = open.replace(HOME, '\n').replace(MARKS, '').replace(/\r+\n/g, '\n').split('\n');
    return lines.map((line) => line.split('\r').filter((part) => part !== '').at(-1) ?? '').join('\n').slice(-ASKING_TAIL);
}

/** A row of a screen that is drawn over ends so. */
const ROW = '\x1b[K\r\n';
/** The end of a drawing: a move of the cursor to its place, or something printed after the right edge of the last empty line. */
const ENDED = /\x1b\[K\x1b\[(?:[0-9]+;[0-9]+H|[0-9]+C(?:\x1b\[[0-9;?]*[A-Za-z])*[^\x1b])/;

/**
 * The console of Windows draws a screen row by row, and its text can come in parts: where a drawing begins after which nothing says yet
 * where the cursor stands, or -1. The console hides the cursor for that time. When the PROGRAM hid it, no mark ever shows it again, and a
 * drawing ends at the right edge of its last empty line: what is printed next says where the cursor stands.
 */
export function halfDrawn(raw: string): number {
    const hidden = raw.lastIndexOf('\x1b[?25l'), home = Math.max(raw.lastIndexOf('\x1b[H'), raw.lastIndexOf('\x1b[1;1H'));
    if (Math.max(hidden, home) <= raw.lastIndexOf('\x1b[?25h')) return -1;
    // The console hides it right before it goes to the top; a program did so some time before.
    const own = hidden >= 0 && hidden < home && /^(?:\x1b\[8;[0-9]+;[0-9]+t)?$/.test(raw.slice(hidden + 6, home));
    const from = own ? hidden : Math.max(hidden, home), part = raw.slice(from), rows = part.lastIndexOf(ROW);
    const row = rows < 0 ? part : part.slice(rows + ROW.length);
    if (row.includes('\n') || ENDED.test(row)) return -1;
    // Of a first row: it is no drawing without the move to the top, nor when it wipes the screen.
    if (rows < 0 && (home < from || /\x1b\[[0-3]?J/.test(row))) return -1;
    return (rows < 0 || !own) && needsPerson(row.replace(MARKS, '')) ? -1 : from;
}

/** The line that no line end has closed. */
export const openLine = (tail: string): string => tail.slice(tail.lastIndexOf('\n') + 1).trim();
/** After an answer: "Checking the one-time password…" asks nothing, a line that still stands open does ("Password: "). */
export const asksAgain = (tail: string): boolean => needsPerson(openLine(tail));

/**
 * The line that stood open when the person said Done, drawn again: whole, a piece of it, or with what was typed since. A screen that is
 * drawn anew may end the line before it with a move of the cursor only, so other words can stand in front.
 */
export const sameLine = (open: string, done: string): boolean => open.includes(done) || done.startsWith(open);

/** An agent's terminal that waits for the person, by its terminal (main/terminal-asks.ts). */
export const TERMINAL_ASK_DECK_PREFIX = 'terminal-asks:';
/** Brings that terminal to the front, in the window that is pressed; it waits on. */
export const SHOW_TERMINAL_OPTION = 'show-terminal';

export const terminalAskItem = (ask: { readonly terminalId: string; readonly workspaceId: string; readonly agentId: string; readonly agentName: string; readonly since: number }): DeckItem => ({
    id: `${TERMINAL_ASK_DECK_PREFIX}${ask.terminalId}`,
    source: 'genie',
    notice: 'action',
    agentId: ask.agentId,
    agentName: ask.agentName,
    workspaceId: ask.workspaceId,
    title: `${ask.agentName} needs you in a terminal`,
    blocking: false,
    priority: 'high',
    at: ask.since,
    answer: { kind: 'inline', options: [{ id: SHOW_TERMINAL_OPTION, label: 'Show terminal', tone: 'ok' }, { id: 'done', label: 'Done', tone: 'neutral' }] },
    forwardedFrom: null,
    why: 'A terminal is waiting for you: a login, a code or a question.',
    terminal: ask.terminalId,
});

/** What a `manageTerminals` create says about where the terminal is. */
export type TerminalVisibility = 'background' | 'offered' | 'held' | 'later';

/**
 * The words in the tool's result. `offered`: a Show terminal button is in front of the person; the terminal itself is NOT
 * on their screen until they click it. `held`: Do not disturb is on, and the button comes when it goes off (Tynn #1768).
 * `later`: no window of Genie is open now, and the button is there when one is (Tynn #1821).
 * `background`: nothing was shown; the agent must not say they can see it.
 */
export function visibilityNote(visibility: TerminalVisibility): string {
    if (visibility === 'held') return 'Do not disturb is on, so the person sees nothing of this terminal now. When it goes off and the terminal still runs, a Show terminal button comes up. Do not say they can see it, and say that it waits for them.';
    if (visibility === 'later') return 'No window of Genie is open now, so the person sees nothing of this terminal yet. A Show terminal button is there when they open Genie. Do not say they can see it, and say that it waits for them.';
    return visibility === 'offered'
        ? 'A Show terminal button is now in front of the person. The terminal is NOT on their screen until they click it; do not say they can see it, and say that it waits for them.'
        : 'This terminal is only running in the background. It is NOT on the person’s screen; do not tell them they can see it. If it needs them, create it with forPerson: true, or ask them with ForceTheQuestion.';
}
