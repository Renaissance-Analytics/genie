/**
 * THE FLOWS GENIE BRINGS ITSELF (Tynn #513), pure: read-only reviews, each ending in one report.
 *
 * THIS SOURCE IS THE EXCEPTION TO ARMING, AND ALL OF IT. A flow in the store runs only once a person armed it. One of
 * these runs when an agent asks, because it can do nothing but ask a session that only reads, and hand in a report. It is
 * looked up by its id in the list below, which is compiled into Genie: the store is never asked, and nothing in a stored
 * flow (its id, its name, a field) makes it one of these.
 *
 * None ships yet. The first is "Which obligations apply" (Tynn #515), on what #514 settled: the session a run is done in.
 */
export interface BuiltinFlow {
    readonly id: `builtin:${string}`;
    readonly title: string;
    /** What it looks at, in a line. */
    readonly says: string;
    /** A flow document: a Manual trigger and steps out of BUILTIN_STEPS. A prompt goes to RUN_AGENT. */
    readonly document: unknown;
    /** The report, out of what each step handed on, by the step's id. The report's own door checks it. */
    readonly report: (outputs: Readonly<Record<string, unknown>>) => unknown;
}

export const BUILTIN_FLOWS: readonly BuiltinFlow[] = [];

/** Whom every prompt of one names: the run's own session, in place of the agent that asked. */
export const RUN_AGENT = 'the-agent-that-runs-it';

/** What one may be made of: none of these runs a program, calls a tool, moves a file or writes knowledge. */
export const BUILTIN_STEPS: ReadonlySet<string> = new Set([
    '@particle-academy/manual_trigger', 'genie/agent_prompt',
    ...['branch', 'switch_case', 'merge', 'transform', 'variable', 'log', 'output', 'note'].map((kind) => `@particle-academy/${kind}`),
]);

/** Ids of this shape are never a stored flow's: a record in the flows file that has one is kept there, and is not a flow. */
export const isBuiltinFlowId = (id: string): boolean => id.startsWith('builtin:');
