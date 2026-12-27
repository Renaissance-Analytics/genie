import { callerFrom } from './mcp-callers.js';
import { relative, resolve } from 'node:path';
import { confinePath, OutsideWorkspaceError } from './workspace-confine.js';
import type { JsonObject, McpToolResult } from '@particle-academy/prism-mcp';
import type { PlanStepRecord, StepWait } from '../core/identity.js';
import { builtinToolDefinition, declareBuiltinTool, type BuiltinTool } from './builtin-tool.js';
import { MIRRORED_TERMINAL_ID, type Caller, type Registration, type ToolContext, type ToolHandler } from './mcp-tools.js';

/**
 * THE ATTENTION TOOL (§6.3). `openFileForUser` puts a file in front of the person: the path is CONFINED to the caller's
 * workspace by the shared check (workspace-confine.ts — after links too, genie#1354), so an agent cannot open the host's own files through it, and a refusal names whose workspace.
 * (`submitFeedback` was removed — the owner, 2026-10-18; the person's Feedback window files to Tynn, Tynn #760.)
 */

export interface AttentionToolsDeps {
    readonly resolveCaller: (terminalId: string) => Caller | null;
    /**
     * Put the file in front of the person — in GENIE, that workspace's own file panel (genie#922): main is handed the
     * workspace and the path RELATIVE to it, never just an absolute path the OS's default app would take.
     */
    readonly openFile: (target: { workspaceId: string; path: string; absolutePath: string; line: number | null }) => Promise<{ ok: true } | { ok: false; reason: string }>;
    /** Hand the caller's plan to its session (`SessionHost.reportPlan`); `false` = it has no running session. Absent = refused. */
    readonly reportPlan?: (agentId: string, steps: readonly PlanStepRecord[]) => boolean | Promise<boolean>;
    /** The caller's KEPT plan (identity.ts `plan`), running or not; `null` = it has reported none. Absent = cannot read. */
    readonly readPlan?: (agentId: string) => readonly PlanStepRecord[] | null;
    /** The agent here that a step's `waits_for` names, or why there is none, in words (Tynn #1377). Absent = a step cannot name one. */
    readonly findAgent?: (name: string, callerId: string) => { readonly id: string; readonly name: string } | string;
    readonly now?: () => number;
}

/** The statuses a plan step may have — the ones ACP plan entries use, and the column draws (✓ ◐ ○). */
const PLAN_STATUSES = ['pending', 'in_progress', 'completed'] as const;

const SPAN = /^([0-9]{1,4}) *(m|min|minutes?|h|hours?)$/i;
/** A step's `waits_for` as Genie keeps it (Tynn #1377), or why it cannot, in words. The same wait said again keeps when it began. */
export function stepWaitOf(raw: unknown, find: AttentionToolsDeps['findAgent'], caller: string, now: number, before: StepWait | undefined): StepWait | string {
    const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const agent = (str(r.agent) ?? '').trim(), what = (str(r.what) ?? '').replace(/\s+/g, ' ').trim().slice(0, 200), until = (str(r.until) ?? '').trim();
    if ((agent === '') === (what === '')) return 'waits_for needs either `agent` (its name) or `what` (what you wait for, in a few words)';
    if (agent !== '' && until !== '') return 'waits_for: `until` goes with `what`; for an agent Genie wakes you when it answers or stops';
    let at: string | undefined;
    if (until !== '') {
        const span = SPAN.exec(until), ms = span ? now + Number(span[1]) * (/^h/i.test(span[2]!) ? 3_600_000 : 60_000) : Date.parse(until);
        if (Number.isNaN(ms)) return `waits_for: "${until}" is not a time; use one like 2026-12-27T14:30:00Z, or a span like 30m or 2h`;
        if (ms <= now) return `waits_for: ${until} is over already`;
        at = new Date(ms).toISOString();
    }
    const found = agent === '' ? null : find ? find(agent, caller) : 'this Genie cannot wait for an agent';
    if (typeof found === 'string') return `waits_for: ${found}. For anything Genie does not know here, use \`what\``;
    if (found?.id === caller) return 'waits_for: that is you';
    const same = before !== undefined && (found ? before.agent === found.id : before.what === what);
    return { ...(found ? { agent: found.id, name: found.name } : { what }), ...(at ? { until: at } : {}), since: same ? before.since : new Date(now).toISOString() };
}
/** A kept wait as its agent reads it back, in the words it gave. */
const saidWait = (w: StepWait): Record<string, string> => ({ ...(w.agent !== undefined ? { agent: w.name ?? w.agent } : { what: w.what ?? '' }), ...(w.until ? { until: w.until } : {}) });

const ok = (payload: unknown): McpToolResult => ({ text: JSON.stringify(payload), isError: false });
const err = (message: string): McpToolResult => ({ text: JSON.stringify({ ok: false, error: message }), isError: true });
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

export function attentionTools(deps: AttentionToolsDeps): Registration[] {
    const withCaller = (body: (caller: Caller, args: JsonObject, context: ToolContext) => McpToolResult | Promise<McpToolResult>): ToolHandler => async (args, context) => {
        const caller = callerFrom(args, context.headers, deps.resolveCaller);
        if (typeof caller === 'string') return err(caller);
        try {
            return await body(caller, args, context);
        } catch (error) {
            return err((error as Error).message);
        }
    };

    const openFileForUser: Registration = {
        definition: builtinToolDefinition(OPEN_FILE_FOR_USER_TOOL),
        handler: withCaller(async (caller, args) => {
            const requested = str(args.path);
            if (!requested) return err('openFileForUser needs `path`');
            // The SHARED check (genie#1354, workspace-confine.ts): lexical, then after links — a symlink or junction inside the
            // workspace that leads out of it is refused, and a name that only starts with two dots (`..config`) is inside.
            let abs: string;
            try {
                abs = await confinePath(caller.workspacePath, requested, 'Genie opens nothing there');
            } catch (error) {
                if (error instanceof OutsideWorkspaceError) return err(`${requested} is outside ${caller.agentName}’s workspace (${caller.workspacePath}); Genie opens nothing there`);
                throw error;
            }
            const line = typeof args.line === 'number' && args.line > 0 ? Math.floor(args.line) : null;
            const rel = relative(resolve(caller.workspacePath), abs).split(/[\\/]/).join('/');
            const r = await deps.openFile({ workspaceId: caller.workspaceId, path: rel, absolutePath: abs, line });
            return r.ok ? ok({ ok: true, path: abs, line }) : err(r.reason);
        }),
    };

    /*
     * THE PLAN (the owner, 2026-10-20: "why would you build an ActivePlan column and feature but then not include any way
     * for you to use it?"). The caller's whole plan, every call: what it shows replaces what it showed. The steps reach
     * the caller's OWN session as a plan event, so the Active Plan column and the Stream show them for any provider.
     *
     * READ BACK without `steps` (the owner, 2026-10-21: "The plan loaded in genie should survive a restart, how else will
     * agents know what to pick up on."): the plan Genie keeps for the caller, across relaunches and fresh conversations.
     */
    const plan: Registration = {
        definition: builtinToolDefinition(PLAN_TOOL),
        handler: withCaller(async (caller, args) => {
            // No `steps` at all: a READ of the kept plan. An empty or malformed `steps` is still a write, and refused below.
            if (args.steps === undefined) {
                if (!deps.readPlan) return err('this Genie cannot read plans back');
                const kept = deps.readPlan(caller.agentId);
                if (!kept || kept.length === 0) return ok({ ok: true, steps: null, note: `${caller.agentName} has no plan kept; report one with steps` });
                return ok({ ok: true, steps: kept.map((s) => ({ content: s.content, status: s.status, ...(s.waits ? { waits_for: saidWait(s.waits) } : {}) })), step: kept.filter((s) => s.status === 'completed').length, of: kept.length });
            }
            const raw = Array.isArray(args.steps) ? args.steps : null;
            if (!raw || raw.length === 0) return err('plan needs `steps`: the whole list, each { content, status }');
            const steps: PlanStepRecord[] = [], before = deps.readPlan?.(caller.agentId) ?? [];
            for (const [i, s] of raw.entries()) {
                const r = (typeof s === 'object' && s !== null ? s : {}) as Record<string, unknown>;
                const content = typeof r.content === 'string' ? r.content.trim() : '';
                const status = typeof r.status === 'string' ? r.status : '';
                if (content === '') return err(`step ${i + 1} has no content`);
                if (!(PLAN_STATUSES as readonly string[]).includes(status)) return err(`step ${i + 1}: status "${status}" is not one of ${PLAN_STATUSES.join(', ')}`);
                // Done: it waits for nothing any more.
                if (r.waits_for === undefined || r.waits_for === null || status === 'completed') { steps.push({ content, status }); continue; }
                const waits = stepWaitOf(r.waits_for, deps.findAgent, caller.agentId, (deps.now ?? Date.now)(), before.find((k) => k.content === content)?.waits);
                if (typeof waits === 'string') return err(`step ${i + 1}: ${waits}`);
                steps.push({ content, status, waits });
            }
            if (!deps.reportPlan) return err('this Genie cannot show plans');
            if (!(await deps.reportPlan(caller.agentId, steps))) return err(`${caller.agentName} has no running session to show a plan in`);
            return ok({ ok: true, step: steps.filter((s) => s.status === 'completed').length, of: steps.length });
        }),
    };

    return [openFileForUser, plan];
}


// ---------------------------------------------------------------- compiled declarations (ADF A2, Tynn #446)
// What these tools ARE, as data: the catalog registers them (main/genie-catalog.ts); the factory above binds handlers.
export const OPEN_FILE_FOR_USER_TOOL: BuiltinTool = declareBuiltinTool(
    'openFileForUser',
    'Open a file from your workspace for the person in your workspace’s file panel, optionally at a line. It never moves their view or keyboard: your workspace’s row pulses, and the file is open when they go there. The path must be inside your workspace; anything outside is refused.',
    { type: 'object', properties: { terminalId: MIRRORED_TERMINAL_ID, path: { type: 'string' }, line: { type: 'number' } }, required: ['path'] },
    'Open file for user'
);
export const PLAN_TOOL: BuiltinTool = declareBuiltinTool(
    'plan',
    'Show your plan in your Active Plan column: the WHOLE list each time, every step with a status — pending, in_progress (the one you are on) or completed. Call it when you start work with more than one step, and again as each step starts or finishes. Genie keeps your latest plan across restarts and new conversations: call it without `steps` to read that plan back — do this when you start, to pick up where you left off.',
    {
        type: 'object',
        properties: {
            terminalId: MIRRORED_TERMINAL_ID,
            steps: { type: 'array', items: { type: 'object', properties: { content: { type: 'string' }, status: { type: 'string', enum: [...PLAN_STATUSES] }, waits_for: {
                type: 'object',
                description: 'The step cannot go on before this is done. Genie leaves you alone meanwhile, and wakes you when that agent answers or stops.',
                properties: {
                    agent: { type: 'string', description: 'The agent you wait for: its name, or name@workspace' },
                    what: { type: 'string', description: 'Anything else you wait for, in a few words: a test run, a review' },
                    until: { type: 'string', description: 'With `what` only: when to look again, a time (2026-12-27T14:30:00Z) or a span (30m, 2h)' },
                },
            } }, required: ['content', 'status'] } },
        },
    },
    'Plan'
);
/** This module's tools, in the order its factory returns them. */
export const ATTENTION_TOOLS: readonly BuiltinTool[] = [OPEN_FILE_FOR_USER_TOOL, PLAN_TOOL];
