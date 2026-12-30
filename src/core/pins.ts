import { looksLikeQuestion } from './attention.js';

/**
 * WHAT IS PINNED FOR THE PERSON (Tynn #1611). Three kinds, in one place (the Dashboard's Pinned tab): a text an agent wants
 * read, a to-do an agent has for the person, and a chat message the person wants to keep at hand.
 *
 * - It stays until the PERSON takes it off or ticks it. An agent that takes its own pin off only marks it so: the person still
 *   sees it, with who took it off, until they put it away.
 * - An agent changes its own pins, nobody else's. What it changed after the person saw it carries a mark.
 * - A full list refuses the new one, in words, and drops nothing.
 *
 * The rules, pure: genie-host keeps the pins (main/pin-store.ts) and every window draws what it answers.
 */
export type PinKind = 'info' | 'todo' | 'message';
export type PinnedWho = 'you' | 'agent' | 'peer' | 'mail';

export interface Pin {
    readonly id: string;
    readonly kind: PinKind;
    readonly title: string;
    /** Markdown; a message `who: 'you'` wrote is plain text. A to-do has `steps` instead. */
    readonly text: string;
    readonly steps?: readonly string[];
    /** The agent that pinned it, or whose chat the message is in. Its name and its workspace's are kept: either may be gone later. */
    readonly agentId: string;
    readonly agentName: string;
    readonly workspaceId: string;
    readonly workspaceName: string;
    /** When it was pinned; of a message, when it was said. */
    readonly at: number;
    readonly pinnedAt: number;
    readonly who?: PinnedWho;
    /** Who speaks in a message between agents, as the chat says it. */
    readonly from?: string;
    /** Goes up with each change by its agent; `seen` is the last one the person had before them (0 = none). */
    readonly rev: number;
    readonly seen: number;
    /** Its agent took it off, then: it waits for the person to put it away. */
    readonly withdrawnAt?: number;
    /** The person took it off or ticked it, then. Kept a while, so it can be put back. */
    readonly offAt?: number;
    /** A ticked to-do whose agent has been told. */
    readonly told?: true;
}

/** As a window is given it: only what is still pinned. */
export type PinView = Omit<Pin, 'offAt' | 'told'>;
export interface PinsView {
    readonly pins: readonly PinView[];
    /** Why the pins cannot be read, in words. */
    readonly problem?: string;
}

export type PinAction =
    | { readonly kind: 'message'; readonly agentId: string; readonly who: PinnedWho; readonly at: number | null; readonly text: string; readonly from?: string }
    | { readonly kind: 'off'; readonly id: string }
    | { readonly kind: 'back'; readonly id: string }
    | { readonly kind: 'see'; readonly id: string; readonly rev: number };
export type PinAnswer = { readonly ok: true; readonly id: string } | { readonly ok: false; readonly reason: string };

export const PIN_LIMITS = { agent: 10, person: 100 } as const;
export const PIN_SIZES = { title: 120, text: 20_000, steps: 20, step: 1_000, message: 100_000 } as const;
/** How long a pin that was taken off can be put back. */
export const PIN_BACK_MS = 7 * 24 * 3_600_000;
/** A ticked to-do's agent is told after this: one click on the wrong one, undone, tells nobody. */
export const PIN_TOLD_AFTER_MS = 15_000;

export const isPinned = (pin: Pin): boolean => pin.offAt === undefined;

/** What an agent gives, checked: the fields, or why not, in words. `before`: what is changed. */
export function pinFields(kind: 'info' | 'todo', given: { readonly title?: unknown; readonly text?: unknown; readonly steps?: unknown }, before?: Pin): { readonly title: string; readonly text: string; readonly steps?: readonly string[] } | string {
    const title = given.title === undefined ? before?.title ?? '' : typeof given.title === 'string' ? given.title.replace(/\s+/g, ' ').trim() : '';
    if (title === '') return '`title` is needed: a few words that say what it is';
    if (title.length > PIN_SIZES.title) return `the title has ${title.length} characters; at most ${PIN_SIZES.title}. Put the rest in ${kind === 'todo' ? '`steps`' : '`text`'}`;
    if (kind === 'info') {
        if (given.steps !== undefined) return '`steps` is for a to-do; a text goes in `text`';
        const text = given.text === undefined ? before?.text ?? '' : typeof given.text === 'string' ? given.text.trim() : '';
        if (text === '') return '`text` is needed: the whole text the person is to read, in Markdown';
        if (text.length > PIN_SIZES.text) return `the text has ${text.length} characters; at most ${PIN_SIZES.text}. Nothing was pinned; shorten it`;
        return { title, text };
    }
    if (given.text !== undefined) return '`text` is for information; what is to be done goes in `steps`';
    // "Do the DNS change" is an order; a question that begins the same way ends with its mark.
    if (looksLikeQuestion(title) && !/^do [^?]*$/i.test(title)) return 'a question is never a to-do: ask it with ForceTheQuestion';
    if (given.steps !== undefined && !(Array.isArray(given.steps) && given.steps.every((s) => typeof s === 'string'))) return '`steps` is a list of texts, one for each step';
    // The number is the list's to give.
    const steps = given.steps === undefined ? before?.steps ?? [] : (given.steps as string[]).map((s) => s.trim().replace(/^[0-9]{1,2}[.)] +/, '')).filter((s) => s !== '');
    if (steps.length === 0) return '`steps` is needed: what to do, one step after the other, each whole';
    if (steps.length > PIN_SIZES.steps) return `there are ${steps.length} steps; at most ${PIN_SIZES.steps}`;
    if (steps.some((s) => s.length > PIN_SIZES.step)) return `a step has more than ${PIN_SIZES.step} characters`;
    return { title, text: '', steps };
}

/** Why there is no room, and what to do about it. */
export const agentFull = (): string => `You have ${PIN_LIMITS.agent} pins, and that is the most. Nothing was pinned, and nothing was dropped: change one of yours (action change), or ask the person to take one off`;
export const personFull = (): string => `${PIN_LIMITS.person} messages are pinned, and that is the most. Nothing was dropped. Take one off on the Dashboard, under Pinned, then pin this one`;

/** Its steps as one numbered Markdown list; a step of several lines stays one step. */
export const stepsMarkdown = (steps: readonly string[]): string => steps.map((s, n) => `${n + 1}. ${s.replace(/\n/g, '\n   ')}`).join('\n');

/** The first words of a message, as the list of pins names it: without Markdown's marks. */
export function messageTitle(text: string): string {
    const line = text.split('\n').map((l) => l.replace(/^[#>\s*+-]+/, '').replace(/[*_`]/g, '').trim()).find((l) => l !== '') ?? '';
    return line.length > PIN_SIZES.title ? `${line.slice(0, PIN_SIZES.title - 1).trimEnd()}…` : line;
}

/**
 * THE PIN OF A CHAT MESSAGE. A message's id is new after every restart, so it is known by its chat, who said it, its text and
 * when: the same words said twice are told apart by the time, which a read back from the disk can move a little.
 */
const SAME_TIME_MS = 5_000;
export function pinOfMessage<T extends Pick<Pin, 'kind' | 'agentId' | 'who' | 'text' | 'at'>>(pins: readonly T[], m: { readonly agentId: string; readonly who: PinnedWho; readonly at: number | null; readonly text: string }): T | null {
    let best: T | null = null, off = Infinity;
    for (const pin of pins) {
        if (pin.kind !== 'message' || pin.agentId !== m.agentId || pin.who !== m.who || pin.text !== m.text) continue;
        const by = m.at === null ? 0 : Math.abs(pin.at - m.at);
        if (by <= SAME_TIME_MS && by < off) { best = pin; off = by; }
    }
    return best;
}

export type PinMark = 'new' | 'changed' | 'withdrawn';
/** What is to be said of it: its agent took it off, the person has never had it before them, or not as it is now. */
export function pinMark(pin: Pick<Pin, 'kind' | 'rev' | 'seen' | 'withdrawnAt'>): PinMark | null {
    if (pin.withdrawnAt !== undefined) return 'withdrawn';
    if (pin.kind === 'message') return null;
    return pin.seen === 0 ? 'new' : pin.rev > pin.seen ? 'changed' : null;
}

/** The pins of the workspaces that are awake: a hibernated one is shown nowhere but in the sidebar's own view, and its pins are back with it. */
export const pinsShown = <T extends { readonly workspaceId: string }>(pins: readonly T[], hibernated: ReadonlySet<string>): readonly T[] => (hibernated.size === 0 ? pins : pins.filter((p) => !hibernated.has(p.workspaceId)));

/** Has the person something here they have not seen? */
export const pinsFresh = (pins: readonly PinView[]): boolean => pins.some((p) => p.seen < p.rev && p.kind !== 'message');

/**
 * THE LIST WHILE IT IS LOOKED AT (Tynn #1611): newest first when it is opened, and from then on nothing in it moves. What
 * comes goes below the rest; what goes keeps its place, marked, until the list is opened again.
 */
export interface HeldPin { readonly pin: PinView; readonly off: boolean }
export function holdPins(held: readonly HeldPin[] | null, now: readonly PinView[]): readonly HeldPin[] {
    const newest = [...now].sort((a, b) => b.pinnedAt - a.pinnedAt);
    if (held === null) return newest.map((pin) => ({ pin, off: false }));
    const left = new Map(newest.map((p) => [p.id, p]));
    const kept = held.map(({ pin }) => { const is = left.get(pin.id); left.delete(pin.id); return { pin: is ?? pin, off: is === undefined }; });
    return [...kept, ...[...left.values()].reverse().map((pin) => ({ pin, off: false }))];
}
