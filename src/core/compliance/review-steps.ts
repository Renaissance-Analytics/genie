/**
 * WHAT GENIE'S OWN REVIEWS SHARE (Tynn #515, #516), pure: a review is a row of steps, each one question to a session that only
 * reads, and what comes back is taken for somebody's word until code has looked at it.
 */

/** One question to the session. `id` is the step's name in the Flow, and its answer's in what the run hands in. */
export interface ReviewStep {
    readonly id: string;
    readonly prompt: string;
}

const at = { x: 0, y: 0 };

/** A Flow document that asks these, one after the other. `agent`: whom each is for. */
export const stepsDocument = (agent: string, steps: readonly ReviewStep[]): unknown => ({
    version: 1,
    graph: {
        nodes: [{ id: 'start', kind: 'manual_trigger', position: at }, ...steps.map(({ id, prompt }) => ({ id, kind: 'genie/agent_prompt', position: at, config: { agent, prompt, waitForReply: true } }))],
        edges: steps.map(({ id }, i) => ({ id: `then-${id}`, source: i === 0 ? 'start' : steps[i - 1]!.id, target: id })),
    },
});

/** A review's answer, also with a fence or a word around it. Throws when there is none. */
export function readReply(reply: string): unknown {
    return JSON.parse(reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1)) as unknown;
}

/**
 * Looks a place up in the repo (main/repo-places.ts): `where` as the review named it, `words` out of the line it means.
 * Null: not there.
 */
export type LookUp = (where: string, words: string) => Promise<FoundPlace | null>;
export interface FoundPlace {
    /** The file and the line where they really stand ("src/orders.ts:12"). */
    readonly where: string;
    /** The words stand in a comment: they do nothing. */
    readonly comment: boolean;
    /** The words are Genie's own, as it writes them into a file of the person's: seen there, but no gap of the project (Tynn #1432). */
    readonly genies?: boolean;
}

/** A file that is written for people, or by agents about the work. What it says is a claim. A file of code may be called "security" too. */
const PROSE = /(?:^|\/)\.(?:ai|agents)\/|(?:\.(?:md|mdx|markdown|rst|txt|adoc|org|pdf|docx?)|(?:^|\/)(?:readme|licen[cs]e|notice|changelog|authors|contributing|security|agents|claude))$/i;
/** The file in "src/file.ts:12", with `/` on every system. */
export const fileOf = (where: string): string => where.replace(/[\x5c]/g, '/').replace(/:\d+(?:[-:]\d+)*$/, '');
export const isProse = (where: string): boolean => PROSE.test(fileOf(where));

/** Told to whoever is asked for places, so that none is named that Genie will not look at (main/repo-places.ts). */
export const NOT_LOOKED_UP = 'Genie does not look at files that git ignores, nor at what it writes for itself: its instructions in .agents/_genie, its own skills and MCP entries, and its earlier reports. Name no place there.';

/** What a control says to do, for whoever could take it for an order (the review of Tynn #506). */
export const asProposal = (text: string): string => `A proposal of what a team could do, and nothing for you to do now: ${text}`;
