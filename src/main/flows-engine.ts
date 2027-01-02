import type { Resolution } from '../core/inbox.js';
import { BuiltinFlows, builtinPorts, type BuiltinFlowsDeps } from './builtin-flows.js';
import { fileMover } from './flow-file-move.js';
import type { AgentHomes } from './placed-file.js';
import { startFileSource, type RawWatchEvent } from './flow-file-source.js';
import { FileTriggerWatches, nodeWatch } from './flow-file-watch.js';
import { agentPrompter, createFlowRunner, deliverKeptOnNextRun, flowSender, supervisedCommand, type AgentSessionsPort } from './flow-runner.js';
import { FlowScheduler } from './flow-scheduler.js';
import type { FlowStore } from './flow-store.js';
import type { ReviewSessions } from './review-session.js';
import { ensureFlowToolKinds, questionWaiter, type FlowToolCall } from './flow-tools.js';

/**
 * WHAT RUNS FLOWS (genie#1204; the host split, P3.3d): the scheduler, the runner and its ports, and the file trigger — one
 * composition for genie-host (where flows run, with or without a window) and the tests' (compose.ts). A run
 * prompts agents through the sessions it is given, runs commands on the supervisor it is given, writes knowledge, moves
 * files, calls Genie's tools as steps (late-bound: the tools are built after) and waits on a person's answer.
 */
export interface FlowsEngineDeps {
    readonly store: FlowStore;
    readonly now: () => number;
    readonly asleep: (workspaceId: string) => boolean;
    readonly workspacePath: (workspaceId: string) => string | null;
    /** The folders of every account of this Genie: "Move a file" puts nothing where one of them starts something from. */
    readonly agentHomes?: () => AgentHomes;
    readonly sessions: AgentSessionsPort;
    readonly resolve: (address: string) => Resolution;
    readonly agent: (id: string) => { name: string; workspaceId: string } | null;
    // Typed by what the runner asks of them, so a flow file names no hub (test/flows-acceptance-ci.test.ts holds the set).
    readonly supervisor: Parameters<typeof supervisedCommand>[0]['supervisor'] & { stop(id: string): unknown };
    readonly envFor: (workspaceId: string) => Readonly<Record<string, string>>;
    readonly addKnowledge: (entry: { title: string; body: string; [k: string]: unknown }) => Promise<{ id: string }>;
    readonly attention: Parameters<typeof questionWaiter>[0];
    /** SAFE MODE (Tynn #386; genie-host's): no schedule, file or interrupted run starts a flow while it is on. */
    readonly safeMode?: () => boolean;
    /** The workspace's verdict, read when a flow would fire (Tynn #364): one not trusted fires none. Absent = trusted. */
    readonly trust?: (workspaceId: string) => 'trusted' | 'untrusted' | 'unread';
    /**
     * A Codex agent in a workspace not trusted (genie#1519): a flow's prompt values reach it with Genie's skill names
     * escaped. The host's own verdict, read where the flows run. Absent = nothing escaped.
     */
    readonly escapesPromptValues?: (address: string) => boolean;
    /** Where a Flow that Genie brings hands in its report, and by what its agent hears (Tynn #513). Absent = none runs here. */
    readonly builtins?: Pick<BuiltinFlowsDeps, 'report' | 'env' | 'genieKey' | 'answers' | 'look' | 'mail' | 'runs' | 'trust'> & { readonly review: BuiltinFlowsDeps['review'] & Pick<ReviewSessions, 'ask'> };
}

export interface FlowsEngine {
    readonly scheduler: FlowScheduler;
    readonly builtins?: BuiltinFlows;
    /** Genie's tools as flow steps, once they are built; a step that comes first waits for them. */
    setToolCaller(call: FlowToolCall): void;
    stop(): void;
}

export function startFlowsEngine(deps: FlowsEngineDeps): FlowsEngine {
    ensureFlowToolKinds();
    let toolCall: FlowToolCall | null = null;
    let handTools: (call: FlowToolCall) => void = () => {};
    const toolsReady = new Promise<FlowToolCall>((resolve) => { handTools = resolve; });
    // Late-bound: the file source is started below, after the scheduler that its events start flows on.
    let expectArrival: (path: string) => void = () => {};
    const scheduler: FlowScheduler = new FlowScheduler({
        store: deps.store,
        now: deps.now,
        ...(deps.safeMode ? { safeMode: deps.safeMode } : {}),
        ...(deps.trust ? { trust: deps.trust } : {}),
        schedule: (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
        run: createFlowRunner({
            now: deps.now,
            asleep: deps.asleep,
            mayStep: () => scheduler.mayStep(),
            ports: (flow) => ({
                ...(deps.escapesPromptValues ? { escapesPromptValues: deps.escapesPromptValues } : {}),
                promptAgent: agentPrompter({ sessions: deps.sessions, resolve: deps.resolve, agent: deps.agent, asleep: deps.asleep, by: flowSender(flow.name) }),
                // One supervised process per flow: every run's output lands in the same kept log, after the runs before it.
                runCommand: supervisedCommand(
                    { supervisor: deps.supervisor, workspacePath: deps.workspacePath, envFor: deps.envFor },
                    { processId: `flow-run:${flow.id}`, name: `flow: ${flow.name}` },
                ),
                // STOP (Tynn #833): the flow's running command is its one supervised process.
                stopCommand: () => { deps.supervisor.stop(`flow-run:${flow.id}`); },
                // The person armed it (an agent never can), so what it writes is theirs.
                addKnowledge: async (entry) => deps.addKnowledge({ ...entry, source: 'user' }),
                // genie#1204: no shell; its own arrival is told to the file source first, so the move does not start the flow again.
                moveFile: fileMover({ workspacePath: deps.workspacePath, expectArrival: (path) => expectArrival(path), ...(deps.agentHomes ? { agentHomes: deps.agentHomes } : {}) }),
                // A step that comes before the tools are built WAITS for them (the runs resumed at boot, found by the Flows
                // acceptance suite).
                callTool: async (tool, args) => (toolCall ?? (await toolsReady))(flow, tool, args),
                // A flow's question holds the run until the person answers (genie#1204).
                awaitQuestion: questionWaiter(deps.attention),
            }),
        }),
    });
    scheduler.plan();
    // A flow's prompt KEPT because no run could take it goes when its agent next runs (Tynn #826).
    const offKept = deliverKeptOnNextRun(deps.sessions);
    // A run Genie quit under resumes now, when the step it reached is safe to run again (genie#1204).
    void scheduler.resumeInterrupted().catch((error: unknown) => console.error(`[flows] resume: ${error instanceof Error ? error.message : String(error)}`));
    // THE FILE TRIGGER (genie#1204): only the workspaces an armed file flow names are watched; what lands there becomes an
    // addition (de-duplicated, reported once it is finished) and starts the armed flows it matches.
    const fileListeners = new Set<(event: RawWatchEvent) => void>();
    const fileSource = startFileSource({
        subscribe: (listener) => { fileListeners.add(listener); return () => { fileListeners.delete(listener); }; },
        statFile: nodeWatch.statFile,
        emit: (event) => scheduler.fileAdded(event),
    });
    expectArrival = (path) => fileSource.expectArrival(path);
    const fileWatches = new FileTriggerWatches({
        store: deps.store,
        workspacePath: deps.workspacePath,
        watch: nodeWatch.watch,
        onEvent: (event) => { for (const l of fileListeners) l(event); },
    });
    // The Flows Genie brings, on the same runner over ports that only ask the run's own session (Tynn #513, #514).
    const { builtins: brings } = deps;
    const builtins = brings ? new BuiltinFlows({
        ...brings,
        run: createFlowRunner({
            now: deps.now,
            asleep: deps.asleep,
            mayStep: () => scheduler.mayStep(),
            ports: (flow) => builtinPorts(
                (_agent, text) => brings.review.ask(flow.workspaceId, text),
                // A value never names a skill to it: what a step hands on came out of the repo.
                flow.createdBy.kind === 'agent' ? flow.createdBy.id : '', () => true),
        }),
    }) : null;
    return {
        scheduler,
        ...(builtins ? { builtins } : {}),
        setToolCaller: (call) => { toolCall = call; handTools(call); },
        stop: () => { builtins?.quit(); offKept(); fileWatches.stop(); fileSource.stop(); scheduler.stop(); },
    };
}
