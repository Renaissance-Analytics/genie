import { CONTROLS } from './compliance/content/controls.js';
import { chosenOf, planReport, planSteps } from './compliance/evidence-plan.js';
import { gapReport, gapSteps } from './compliance/gap-review.js';
import type { AnsweredBy } from './compliance/profile.js';
import { askedOf, questionnaireReport, questionSteps } from './compliance/questionnaire.js';
import { readReply, stepsDocument, type LookUp } from './compliance/review-steps.js';
import { WHICH_APPLY_PROMPT } from './compliance/which-apply.js';

/**
 * THE FLOWS GENIE BRINGS ITSELF (Tynn #513), pure: read-only reviews, each ending in one report, or in answers about the
 * workspace (Tynn #515).
 *
 * THIS SOURCE IS THE EXCEPTION TO ARMING, AND ALL OF IT. A flow in the store runs only once a person armed it. One of
 * these runs when an agent asks, because it can do nothing but ask a session that only reads, and hand in a report. It is
 * looked up by its id in the list below, which is compiled into Genie: the store is never asked, and nothing in a stored
 * flow (its id, its name, a field) makes it one of these.
 */
export interface BuiltinFlow {
    readonly id: `builtin:${string}`;
    readonly title: string;
    /** What it looks at, in a line. */
    readonly says: string;
    /** A flow document: a Manual trigger and steps out of BUILTIN_STEPS. A prompt goes to RUN_AGENT. */
    readonly document: unknown;
    /** What the run hands in: a report, or what it found about the deciding questions (main/compliance-asking.ts). */
    readonly hands_in: 'report' | 'answers';
    /** That, out of what each step handed on, by the step's id. `look` finds a place in the repo. The door it goes to checks it. */
    readonly report: (outputs: Readonly<Record<string, unknown>>, look: LookUp) => unknown;
    /** What whoever runs it has to give first (Tynn #517). None: it takes nothing, and what is given is ignored. */
    readonly needs?: FlowNeeds;
    /** The document and the report of one run, out of what was given. `by`: who gave it, in the host's word. With `needs` only. */
    readonly prepare?: (given: unknown, by: AnsweredBy) => ({ readonly ok: true } & Pick<BuiltinFlow, 'document' | 'report'>) | { readonly ok: false; readonly reason: string };
}

/** The controls it is about, or the questions somebody else asked. */
export type FlowNeeds = 'controls' | 'questions';

/** Whom every prompt of one names: the run's own session, in place of the agent that asked. */
export const RUN_AGENT = 'the-agent-that-runs-it';

type Run = Pick<BuiltinFlow, 'document' | 'report'>;
const planOf = (chosen: Parameters<typeof planSteps>[0], by: AnsweredBy): Run => ({ document: stepsDocument(RUN_AGENT, planSteps(chosen)), report: (outputs, look) => planReport(chosen, by, outputs, look) });
const draftOf = (asked: Parameters<typeof questionSteps>[0], by: AnsweredBy): Run => ({ document: stepsDocument(RUN_AGENT, questionSteps(asked)), report: (outputs, look) => questionnaireReport(asked, by, outputs, look) });

export const BUILTIN_FLOWS: readonly BuiltinFlow[] = [
    {
        id: 'builtin:which-obligations-apply', title: 'Which obligations apply', hands_in: 'answers',
        says: 'Which laws, contracts and standards concern this workspace. Genie looks in the repo and asks you the rest.',
        document: stepsDocument(RUN_AGENT, [{ id: 'look', prompt: WHICH_APPLY_PROMPT }]),
        report: (outputs) => readReply((outputs.look as { reply: string }).reply),
    },
    {
        id: 'builtin:repo-gap-review', title: 'Repo gap review', hands_in: 'report',
        says: 'What the code shows and what it leaves open about sign-in, tenants, data, AI and logs, with the file and the line. What a repo cannot show is listed as unknown.',
        document: stepsDocument(RUN_AGENT, gapSteps()),
        report: (outputs, look) => gapReport(outputs, look),
    },
    {
        id: 'builtin:evidence-plan', title: 'Evidence plan', hands_in: 'report', needs: 'controls',
        says: 'For the controls you choose: who has each in hand, what would show it, and how often to collect that.',
        ...planOf(CONTROLS.map((control) => ({ control, owner: null })), 'person'),
        prepare: (given, by) => { const read = chosenOf(given, by); return read.ok ? { ok: true, ...planOf(read.chosen, by) } : read; },
    },
    {
        id: 'builtin:customer-questionnaire', title: 'Customer questionnaire', hands_in: 'report', needs: 'questions',
        says: 'A draft of answers to a customer\'s questions, with what is implemented, planned and unverified kept apart. Genie sends nothing to anybody.',
        ...draftOf([{ n: 1, question: 'What do you do to protect our data?', answer: null }], 'person'),
        prepare: (given, by) => { const read = askedOf(given, by); return read.ok ? { ok: true, ...draftOf(read.asked, by) } : read; },
    },
];

/** What one may be made of: none of these runs a program, calls a tool, moves a file or writes knowledge. */
export const BUILTIN_STEPS: ReadonlySet<string> = new Set([
    '@particle-academy/manual_trigger', 'genie/agent_prompt',
    ...['branch', 'switch_case', 'merge', 'transform', 'variable', 'log', 'output', 'note'].map((kind) => `@particle-academy/${kind}`),
]);

/** Ids of this shape are never a stored flow's: a record in the flows file that has one is kept there, and is not a flow. */
export const isBuiltinFlowId = (id: string): boolean => id.startsWith('builtin:');
