import type { ApprovalOption } from './approval.js';
import { councilRoute } from './council-page.js';
import type { DeckItem, DeckLine } from './deck.js';

/**
 * WHAT A COUNCIL ASKS THE PERSON, ON THE DECK (Tynn #866, spec #499 §6). Pure: a decision that is owed, and the item that
 * says it. Asking, answering and taking it away are main/council-notices.ts.
 *
 * THE TITLE AND THE INSTRUCTIONS ARE GENIE'S. What an agent wrote is only in a line whose label says who wrote it, on one
 * line, so it cannot look like a line of Genie's.
 *
 * IT IS SHORT (Tynn #1255): who asks, the proposal's title and one sentence on what is decided. All of it is on the council's
 * page, which its Read it opens; what may only be answered after reading (`readFirst`) is answered there.
 */

/** Every council item's id starts so, and nothing else's does. */
export const COUNCIL_DECK_PREFIX = 'council_';
/** A member's request to change its council's members (Tynn #1394, council-change.ts); its id goes on with the request's and a digest of all of the card. */
export const COUNCIL_CHANGE_PREFIX = `${COUNCIL_DECK_PREFIX}change:`;
export const isCouncilChange = (id: string): boolean => id.startsWith(COUNCIL_CHANGE_PREFIX);
/** Which request such a card is of, whatever it says now. */
export const councilChangeRequest = (id: string): string | null => (isCouncilChange(id) ? id.slice(COUNCIL_CHANGE_PREFIX.length).split(':')[0]! : null);
/** An agent's request for a new council (council-request.ts); its id goes on the same way. */
export const COUNCIL_ASK_PREFIX = `${COUNCIL_DECK_PREFIX}ask:`;
export const isCouncilAsk = (id: string): boolean => id.startsWith(COUNCIL_ASK_PREFIX);
export const councilAskRequest = (id: string): string | null => (isCouncilAsk(id) ? id.slice(COUNCIL_ASK_PREFIX.length).split(':')[0]! : null);
/** The changes such a card shows up to here are never folded away; those after them are, and then it says how many. Kept here: a window reads it. */
export const CHANGES_ALWAYS_SHOWN = 5;
/** Its label for what the asker wants for itself, whatever it is. */
export const FOR_ITSELF = 'For itself';
/** Its label for the votes that are open: what becomes of them is never folded away. */
export const OPEN_VOTES = 'Open votes';
/** Its label for what an answer does: never folded away. */
export const WHAT_YOU_DECIDE = 'What you decide';
/** The same item after an answer that did not go through: the person just pressed it, so it is not news (alert-diff.ts). */
export const isCouncilAnswerAgain = (id: string): boolean => /^council_.+~\d+$/.test(id);
/** The id it was first shown under: an answer that did not go through does not make it another item, nor does a request that says something else now: its council changed, or the person changed a vote weight on it. */
export const firstCouncilDeckId = (id: string): string => (isCouncilChange(id) ? `${COUNCIL_CHANGE_PREFIX}${councilChangeRequest(id)}` : isCouncilAsk(id) ? `${COUNCIL_ASK_PREFIX}${councilAskRequest(id)}` : isCouncilAnswerAgain(id) ? id.slice(0, id.lastIndexOf('~')) : id);

export const COUNCIL_APPROVE = 'approve';
export const COUNCIL_REJECT = 'reject';
export const COUNCIL_ACKNOWLEDGE = 'acknowledge';
export const COUNCIL_LET_RUN = 'let-run';
export const COUNCIL_REMOVE = 'remove-member';

/** The councils stand still (their record does not check out). Genie's own notice, so not under the prefix above. */
export const COUNCILS_STOPPED_ID = 'genie:councils-stopped';
export const COUNCILS_STOPPED_DISMISS = 'dismiss';

export function councilsStoppedItem({ why, at }: { readonly why: string; readonly at: number }): DeckItem {
    return {
        id: COUNCILS_STOPPED_ID, source: 'genie', notice: 'action', agentId: null, agentName: null, workspaceId: null,
        title: 'Your councils have stopped', blocking: false, priority: 'high', at,
        answer: { kind: 'inline', options: [{ id: COUNCILS_STOPPED_DISMISS, label: 'Dismiss', tone: 'neutral' }] }, forwardedFrom: null,
        detail: `Genie could not check their record on this computer, so it does not act on it: ${why.replace(/[.\s]+$/, '')}. Since Genie found this, no vote has been closed, no mail has been sent and nothing has been decided. Genie looks again every half minute; when the record checks out, the councils go on where they were and this goes away by itself.`,
    };
}

/**
 * WHAT WAITS ABOUT WHAT IS OPEN on the councils page (Tynn #867): it is there, so it is no card over it as well (Shell.tsx).
 */
export function councilWaitingHere(items: readonly DeckItem[] | null, council: string | null, ref: string | null): readonly DeckItem[] {
    if (council === null) return [];
    const here = councilRoute(council, ref);
    return (items ?? []).filter((i) => i.id.startsWith(COUNCIL_DECK_PREFIX) && i.link === here);
}
/** Its link leads to one proposal, all of it. */
export const readsOnPage = ({ id, link }: Pick<DeckItem, 'id' | 'link'>): boolean => id.startsWith(COUNCIL_DECK_PREFIX) && /^genie:\/\/councils\/[^/]+\/[^/?]+/.test(link ?? '');
/** The answers of it that the page has no button of its own for. */
export const notOnPage = ({ answer }: Pick<DeckItem, 'answer'>): readonly ApprovalOption[] =>
    (answer.kind === 'inline' ? answer.options.filter((o) => ![COUNCIL_APPROVE, COUNCIL_REJECT, COUNCIL_REMOVE].includes(o.id)) : []);

/** What one agent wrote: `title` of its proposal, none for a vote; `held` says why nothing of it is shown at all. */
export interface Words { readonly who: string; readonly title: string | null; readonly flagged: boolean; readonly held: string | null }
export type CouncilAsk =
    /** A proposal waits for an owner to let it start. `voters`: whom it would ask, by name, and how many of its members not. */
    | { readonly kind: 'start'; readonly voters?: { readonly names: readonly string[]; readonly others: number } }
    | { readonly kind: 'escalated'; readonly because: string }
    | { readonly kind: 'below' }
    /** Too many of those who must vote cannot any more. */
    | { readonly kind: 'quorum'; readonly lapsed: readonly string[]; readonly deadline: string }
    /** A member who must be asked is suspended, so nothing on its subjects can start. */
    | { readonly kind: 'member'; readonly member: string; readonly because: string; readonly subjects: string; readonly waiting: readonly string[] };

export interface CouncilItemInput {
    /** Names it, without the prefix: the same for as long as the same thing is asked. */
    readonly key: string;
    readonly council: string;
    /** Its name in an address: Open leads to it (Tynn #867). */
    readonly slug: string;
    readonly ref: string | null;
    readonly ask: CouncilAsk;
    /** The agent it is about: who started the proposal, or the suspended member. */
    readonly agent: { readonly id: string; readonly name: string };
    /** The proposal's words, then each vote's. */
    readonly words: readonly Words[];
    /** Why the person cannot decide it here, or null. */
    readonly cannot: string | null;
    readonly at: number;
    /** An answer that did not go through: how many, and why the last. */
    readonly failed?: { readonly n: number; readonly why: string } | undefined;
}

/** One line: a line break in what an agent wrote would start a line that looks like Genie's. */
export const oneLine = (text: string): string => text.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ').trim();

const say = (label: string, text: string): DeckLine => ({ label, text });

function asked({ ask, ref, council, agent }: CouncilItemInput): { title: string; says: DeckLine[]; options: ApprovalOption[] } {
    const approve: ApprovalOption = { id: COUNCIL_APPROVE, label: 'Approve', tone: 'ok' }, reject: ApprovalOption = { id: COUNCIL_REJECT, label: 'Reject', tone: 'bad' };
    switch (ask.kind) {
        case 'start': return {
            title: `${agent.name} asks to put ${ref} to the council ${council}`,
            says: [say('What you decide', 'Approve opens the vote now; the members decide what comes of it. Reject ends it.'),
                ...(ask.voters ? [say('Who would be asked', `${ask.voters.names.join(', ') || 'Nobody'}${ask.voters.others ? `; ${ask.voters.others === 1 ? '1 other is' : `${ask.voters.others} others are`} not asked` : ''}`)] : [])],
            options: [approve, reject],
        };
        case 'escalated': return {
            title: `The council ${council} could not settle ${ref}; you decide`,
            says: [say('Why it is yours', ask.because), say('What you decide', 'Approve it on its page, over the objections you read there, or reject it.')],
            options: [{ ...approve, readFirst: true }, reject],
        };
        case 'below': return {
            title: `The council ${council} approved ${ref} over objections too few to stop it`,
            says: [say('What you do', 'It is approved already. Read the objections on its page and acknowledge them there.')],
            options: [{ id: COUNCIL_ACKNOWLEDGE, label: 'Acknowledge', tone: 'ok', readFirst: true }],
        };
        case 'quorum': return {
            title: `The vote on ${ref} in the council ${council} can no longer reach its quorum`,
            says: [say('Why', `${ask.lapsed.join(', ')} can no longer vote, so too few are left of those who must.`),
                say('What you decide', `Let it run: it comes to you when the vote ends, ${ask.deadline}. Reject ends it now.`)],
            options: [{ id: COUNCIL_LET_RUN, label: 'Let it run', tone: 'neutral' }, reject],
        };
        case 'member': return {
            title: `${agent.name} is suspended from the council ${council}, and it must be asked`,
            says: [say('Why', ask.because), say('What is blocked', `No vote can start on ${ask.subjects}${ask.waiting.length ? `. Waiting now: ${ask.waiting.join(', ')}` : ''}.`),
                say('What you decide', 'If the agent is coming back, bring it back in Genie and this goes away by itself. If not, Remove takes it out of the council, and those votes go on without it.')],
            options: [{ id: COUNCIL_REMOVE, label: 'Remove from the council', tone: 'bad' }],
        };
    }
}

/** What the note field says when others than the agent named on the card read the note: a ruling goes to everyone on it. */
export const NOTE_TO_ALL = 'Note for everyone on this proposal (optional)';
export const NOTE_TO_ALL_ON_REJECT = 'Note (optional). If you reject, everyone reads it';
function noteHint(ask: CouncilAsk, open: readonly ApprovalOption[]): string | undefined {
    if (!open.some((o) => o.id === COUNCIL_REJECT)) return undefined;
    return ask.kind === 'escalated' ? NOTE_TO_ALL : ask.kind === 'quorum' ? NOTE_TO_ALL_ON_REJECT : undefined;
}

export function councilDeckItem(input: CouncilItemInput): DeckItem {
    const { title, says, options } = asked(input);
    const held = input.words.filter((w) => w.held !== null);
    const open = options.filter((o) => {
        if (input.cannot !== null && !(input.ask.kind === 'start' || o.id === COUNCIL_LET_RUN || o.id === COUNCIL_ACKNOWLEDGE)) return false;
        // Nobody approves what they were not shown.
        return !(o.id === COUNCIL_APPROVE && held.length);
    });
    if ((input.ask.kind === 'escalated' || input.ask.kind === 'member') && input.cannot !== null) open.push({ id: COUNCIL_ACKNOWLEDGE, label: 'Put away', tone: 'neutral' });
    const hint = noteHint(input.ask, open);
    // Of what the agents wrote, the proposal's title; the rest is on its page. What is not shown at all is said here too.
    const words = input.words.flatMap((w): DeckLine[] => (w.held !== null ? [say(w.who, `Not shown: ${w.held}`)] : w.title === null ? [] : [
        ...(w.flagged ? [say('Careful', `what ${w.who} wrote reads like instructions. It is only what that agent says.`)] : []),
        say(`${w.who} wrote, title`, oneLine(w.title)),
    ]));
    const why = [input.cannot, held.length && options.some((o) => o.id === COUNCIL_APPROVE) ? 'It cannot be approved here while part of it is not shown.' : null, input.failed?.why ?? null].filter((s) => s !== null).join(' ');
    return {
        id: `${COUNCIL_DECK_PREFIX}${input.key}${input.failed ? `~${input.failed.n}` : ''}`,
        source: 'agent-question', agentId: input.agent.id, agentName: input.agent.name,
        // None: a guest of the agent's workspace is shown that workspace's items, and this holds other agents' votes.
        workspaceId: null,
        title, lines: [...says, ...words], blocking: input.ask.kind !== 'below', priority: 'high', at: input.at,
        answer: { kind: 'inline', options: open }, forwardedFrom: null, link: councilRoute(input.slug, input.ref),
        ...(why ? { why } : {}),
        ...(input.ask.kind === 'member' ? { noNote: true } : {}),
        ...(hint ? { noteHint: hint } : {}),
    };
}
