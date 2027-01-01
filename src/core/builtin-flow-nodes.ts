import type { ElementDefinition } from './catalog.js';

/**
 * GENIE'S FLOW STEPS AS CATALOG ELEMENTS (ADF A5, Tynn #449) — pure, renderer-safe. The steps the flow palette offers and
 * the runner executes are `flow-node` elements of one builtin package, `ai.genie.flows`, registered through the catalog's
 * validator like everything else (main/genie-catalog.ts). What a flow may hold is read FROM the catalog
 * (core/catalog-projections.ts `catalogFlowKinds`, `catalogFlowTools`); this is the package's compiled declaration.
 *
 * Each step is offered because Genie's runner executes it: every kind has an executor test (test/flow-canvas-kinds.test.ts).
 * NOT offered, each because Genie cannot run it (Genie 1 refused the same set, main/flows/refusals.ts at v0.7.0-beta.342):
 * webhook_trigger (nowhere for a request to land), human_approval / user_input / rich_user_input (they park a run Genie
 * cannot resume), api_request / webhook_out (any URL), llm_call / llm_router / tool_use / embed_search (Genie does not call
 * models from a flow — prompt an agent instead), notify (somebody else's channels), memory_store / data_store (no store
 * decided), subflow / for_each (nested runs), fancy's terminal_* (no terminal host for flows — Run a command runs in the
 * workspace), lane (layout only).
 *
 * Genie's TOOLS as steps (genie#1204), `@genie/<tool>`: the tools of Genie 1's catalogue that Genie 2 has (Genie 1 name →
 * Genie 2 tool): manageTerminals, manageProcess → processes, manageSite → sites, manageService → services, knowledge,
 * checkIssues, openFileForUser, imDone, agentinbox, ForceTheQuestion. Not offered: Genie 1's runAgent, setEnv/checkEnv,
 * manageWorkspaces/provisionWorkspaces (Genie 2 has no such tool); Genie 2's thumbsUp and plan (an agent's own session),
 * createAgent, agentMcp, workspaceTabs and pages (the workspace's default agent only), flows and lists (an agent's own records), council (a vote is a member's own session's), compliance (its answers are an agent's own; a review's Flow has steps of its own) — a
 * flow cannot act as any of those callers.
 */

export const FLOW_PACKAGE_ID = 'ai.genie.flows';
const VERSION = '2.0.0';

/**
 * WHAT A STEP IS, DECLARED WITH THE STEP (Tynn #1144), and read by the one rule for templated values (core/flow-canvas.ts
 * `programValueProblems`):
 * - `program`: it runs a command or starts a program from its settings;
 * - `data`: its settings are only read, stored, shown, sent or moved;
 * - `trigger`: it starts a flow, on the person's or the clock's word;
 * - `outside trigger`: it starts a flow with words somebody else can write (a file's name, a message).
 * A step added here must say which: the type asks for it and test/flow-program-steps.test.ts fails without it.
 */
export type StepRole = 'program' | 'data' | 'trigger' | 'outside trigger';

/**
 * [executor kind, what the palette calls it, what it is, the settings that are fixed]. In a flow an outside trigger starts, a
 * fixed setting holds no `{{…}}` value: all of a program's are, and of a data step the ones named here.
 */
const STEPS: ReadonlyArray<readonly [string, string, StepRole, (readonly string[])?]> = [
    ['@particle-academy/manual_trigger', 'Run by hand', 'trigger'],
    ['@particle-academy/schedule_trigger', 'On a schedule', 'trigger'],
    ['genie/file_added', 'When a file is added', 'outside trigger'],
    ['genie/outside_mail', 'When an agent on another workstation writes', 'outside trigger'],
    ['genie/agent_prompt', 'Prompt an agent', 'data'],
    ['genie/terminal_run', 'Run a command', 'program'],
    ['genie/knowledge_add', 'Add to knowledge', 'data'],
    ['genie/file_move', 'Move a file', 'data', ['to']],
    ['@particle-academy/branch', 'Branch', 'data'],
    ['@particle-academy/switch_case', 'Switch', 'data'],
    ['@particle-academy/merge', 'Merge', 'data'],
    ['@particle-academy/transform', 'Transform', 'data'],
    ['@particle-academy/variable', 'Variable', 'data'],
    ['@particle-academy/wait', 'Wait', 'data'],
    ['@particle-academy/log', 'Log', 'data'],
    ['@particle-academy/output', 'Output', 'data'],
    ['@particle-academy/note', 'Note', 'data'],
];
/** Genie's tools a flow may call, each the `@genie/<tool>` step: [tool, what it is]. */
const TOOLS: ReadonlyArray<readonly [string, 'program' | 'data']> = [
    ['knowledge', 'data'],
    ['manageTerminals', 'program'],
    ['processes', 'program'],
    ['sites', 'program'],
    ['services', 'program'],
    ['checkIssues', 'data'],
    ['openFileForUser', 'data'],
    ['imDone', 'data'],
    ['agentinbox', 'data'],
    ['ForceTheQuestion', 'data'],
];

const ROLES: ReadonlyMap<string, StepRole> = new Map([...STEPS.map(([kind, , role]) => [kind, role] as const), ...TOOLS.map(([tool, role]) => [`@genie/${tool}`, role] as const)]);

/** What a step is, by its canonical kind; `null` when nobody declared it. */
export function stepRole(kind: string): StepRole | null {
    return ROLES.get(kind) ?? null;
}

const FIXED: ReadonlyMap<string, readonly string[]> = new Map(STEPS.flatMap(([kind, , , fixed]) => (fixed ? [[kind, fixed] as const] : [])));

/** The settings that hold no value in a flow an outside trigger starts: all of them for a program, or a step nobody declared. */
export function fixedSettings(kind: string): 'all' | readonly string[] {
    const role = stepRole(kind);
    return role === null || role === 'program' ? 'all' : (FIXED.get(kind) ?? []);
}

const slug = (kind: string) => kind.replace(/^@/, '').replace(/[^A-Za-z0-9_-]+/g, '-');
const REACH: ElementDefinition['reach'] = { scopes: ['workspace'], side: 'host', requiresWindow: false, remote: 'local' };

function step(id: string, name: string, description: string, payload: Record<string, unknown>): ElementDefinition {
    return {
        id: `${FLOW_PACKAGE_ID}.${id}`, kind: 'flow-node', version: VERSION, packageId: FLOW_PACKAGE_ID, source: 'builtin',
        docs: { name, description }, reach: REACH, permissions: { capabilities: [], network: [] }, payload,
    };
}

/** The `ai.genie.flows` package, as `Catalog.register` takes it. */
export function builtinFlowPackage(): { id: string; version: string; source: 'builtin'; contributions: ElementDefinition[] } {
    return {
        id: FLOW_PACKAGE_ID,
        version: VERSION,
        source: 'builtin',
        contributions: [
            ...STEPS.map(([kind, name]) => step(slug(kind), name, `The ${name} step (${kind}).`, { executor: kind })),
            ...TOOLS.map(([tool]) => step(`tool-${tool}`, `Genie: ${tool}`, `Genie's ${tool} tool as a step, run as the flow.`, { executor: `@genie/${tool}`, tool })),
        ],
    };
}
