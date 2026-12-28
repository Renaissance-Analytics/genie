import type { JsonObject, McpToolResult } from '@particle-academy/prism-mcp';
import { onlyOf, type LoadAnswer, type LoadOwner, type LoadProcess, type LoadStep } from '../core/computer-load.js';
import { ENDED_UNSEEN } from '../core/load-attribution.js';
import { OS_AGENT_NAME, OS_WORKSPACE } from '../core/os-agent.js';
import { builtinToolDefinition, declareBuiltinTool, type BuiltinTool } from './builtin-tool.js';
import { callerFrom } from './mcp-callers.js';
import { MIRRORED_TERMINAL_ID, type Caller, type Registration } from './mcp-tools.js';

/**
 * `computerLoad` (Tynn #1439): WHAT USES THE COMPUTER'S CPU AND MEMORY, AND WHO STARTED IT. It reads and changes nothing. The genie agent
 * sees everybody's; any other agent its own programs and nobody else's name. Local agents only: no guest and no other computer has it.
 */

export interface ComputerLoadPort {
    now(): LoadAnswer | null;
    history(): { readonly steps: readonly LoadStep[]; readonly names: ReadonlyMap<string, LoadOwner> };
}
export interface ComputerLoadToolDeps {
    readonly resolveCaller: (terminalId: string) => Caller | null;
    readonly load: ComputerLoadPort;
}

const ok = (payload: unknown): McpToolResult => ({ text: JSON.stringify(payload), isError: false });
const err = (message: string): McpToolResult => ({ text: JSON.stringify({ ok: false, error: message }), isError: true });
const two = (n: number): number => Math.round(n * 100) / 100;
const mb = (n: number): number => Math.round(n / 1_048_576);
const time = (at: number): string => new Date(at).toISOString();
const MOST_PROGRAMS = 12, MOST_PROCESSES = 20, MOST_OTHERS = 12, MOST_ORPHANS = 20;

const whose = (o: LoadOwner): Record<string, unknown> => ({ kind: o.kind, name: o.name, ...(o.workspace === null ? {} : { workspace: o.workspace }), id: o.id, ...(o.agent !== undefined && o.agent !== o.id ? { agent: o.agent } : {}) });
const program = (p: LoadProcess): Record<string, unknown> => ({ pid: p.pid, name: p.name, command: p.command, since: time(p.startedAtMs), cpuSeconds: two(p.cpuMs / 1000), memoryMb: mb(p.memoryBytes) });
/** The first ones, and how many more there are: a list that was cut says so. */
const some = <T>(name: string, all: readonly T[], most: number, view: (one: T) => unknown): Record<string, unknown> => ({ [name]: all.slice(0, most).map(view), ...(all.length > most ? { [`${name}NotShown`]: all.length - most } : {}) });

type Part = Pick<LoadAnswer, 'fromMs' | 'toMs' | 'cores' | 'owners' | 'notCounted'> & Partial<LoadAnswer>;
function answerOf(a: Part): Record<string, unknown> {
    return {
        ok: true, from: time(a.fromMs), to: time(a.toMs), processors: a.cores,
        ...(a.busyCores === undefined ? {} : { inUse: two(a.busyCores), memoryMb: mb(a.memoryBytes ?? 0), memoryInUseMb: mb(a.memoryUsedBytes ?? 0) }),
        owners: a.owners.map((o) => ({
            ...whose(o.owner), processors: two(o.cores), memoryMb: mb(o.memoryBytes), started: o.atLeast ? `at least ${o.started}` : o.started,
            ...some('programs', o.programs, MOST_PROGRAMS, (p) => ({ name: p.name, count: p.name === ENDED_UNSEEN && p.count === 0 ? 'not known' : p.count, cpuSeconds: two(p.cpuMs / 1000), ...(p.example ? { example: p.example } : {}) })),
            ...some('running', [...o.processes].sort((x, y) => y.cpuMs - x.cpuMs), MOST_PROCESSES, program),
            ...(o.notCounted === null ? {} : { notCounted: o.notCounted }),
        })),
        ...(a.others === undefined ? {} : some('others', a.others, MOST_OTHERS, (o) => ({ name: o.name, running: o.count, processors: two(o.cores), memoryMb: mb(o.memoryBytes) }))),
        ...(a.orphans === undefined ? {} : some('notAssignedToAnAgent', [...a.orphans].sort((x, y) => y.cpuMs - x.cpuMs), MOST_ORPHANS, program)),
        ...(a.notAssignedCores === undefined ? {} : { inUseByNobodyNamed: two(a.notAssignedCores) }),
        notCounted: a.notCounted,
    };
}

export function computerLoadTools(deps: ComputerLoadToolDeps): Registration[] {
    return [{
        definition: builtinToolDefinition(COMPUTER_LOAD_TOOL),
        handler: (args: JsonObject, context) => {
            const caller = callerFrom(args, context.headers, deps.resolveCaller);
            if (typeof caller === 'string') return Promise.resolve(err(caller));
            // A flow or an app has a person's reach elsewhere; here it is told nothing of anybody.
            if (caller.kind !== undefined) return Promise.resolve(err('only an agent of this computer reads what uses it'));
            const all = caller.workspaceId === OS_WORKSPACE && caller.agentName === OS_AGENT_NAME;
            const mine = (o: LoadOwner): boolean => o.agent === caller.agentId;
            const now = deps.load.now();
            if (now === null) return Promise.resolve(err('Genie has only begun to count; ask again in a few seconds'));
            const answer = answerOf(all ? now : onlyOf(now, mine));
            const minutes = args.minutes;
            if (minutes === undefined) return Promise.resolve(ok(answer));
            if (typeof minutes !== 'number' || !(minutes >= 1 && minutes <= 60)) return Promise.resolve(err('`minutes` is a number from 1 to 60'));
            const { steps, names } = deps.load.history(), from = now.toMs - minutes * 60_000;
            const sums = new Map<string, { cpuSeconds: number; started: number; most: number; at: number }>();
            for (const s of steps) if (s.toMs > from) for (const o of s.owners) {
                const was = sums.get(o.key) ?? { cpuSeconds: 0, started: 0, most: 0, at: s.fromMs };
                sums.set(o.key, { cpuSeconds: was.cpuSeconds + o.cores * (s.toMs - s.fromMs) / 1000, started: was.started + o.started, ...(o.cores > was.most ? { most: o.cores, at: s.fromMs } : { most: was.most, at: was.at }) });
            }
            const earlier = [...sums].flatMap(([key, v]) => { const o = names.get(key); return o && (all || mine(o)) ? [{ ...whose(o), cpuSeconds: two(v.cpuSeconds), started: v.started, mostProcessors: two(v.most), mostAt: time(v.at) }] : []; }).sort((a, b) => b.cpuSeconds - a.cpuSeconds);
            const first = steps.find((s) => s.toMs > from);
            return Promise.resolve(ok({ ...answer, earlier: { from: time(first?.fromMs ?? now.fromMs), owners: earlier } }));
        },
    }];
}

export const COMPUTER_LOAD_TOOL: BuiltinTool = declareBuiltinTool(
    'computerLoad',
    'What uses this computer’s CPU and memory right now, and who started it. Read only. For each agent, terminal, background process and site: its workspace, processors in use (1 is one processor in full use), memory, '
        + 'how many programs it started, and which, with their command lines (secrets hidden), also programs that ran for less than a second. Programs an agent left running are listed as left-over. '
        + '`notCounted` says what is missing from the numbers; `inUseByNobodyNamed` is what the computer was busy with and nobody is named for. '
        + 'With `minutes` (1 to 60) also what each used in that time and when it was the most. '
        + 'The genie agent sees everybody’s; every other agent sees its own programs only.',
    {
        type: 'object',
        properties: {
            terminalId: MIRRORED_TERMINAL_ID,
            minutes: { type: 'number', description: 'Also the last so many minutes, 1 to 60.' },
        },
    },
    'ComputerLoad',
);
export const COMPUTER_LOAD_TOOLS: readonly BuiltinTool[] = [COMPUTER_LOAD_TOOL];
