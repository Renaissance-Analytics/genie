import { answerFor, type DriverEvents, type PermissionOutcomeLike, type PermissionRequestLike } from '../core/session.js';
import { SETTING_UNSURE, SETTING_UNSURE_NO, type ShellLinesGate, type ShellLinesNow } from '../core/shell-lines.js';
import type { AgentId } from '../core/identity.js';
import { CommandFiles, type CommandFilePlaces } from './command-files.js';
import { skillSteps } from './skill-steps.js';

/**
 * WHICH CALLS THE AGENT'S TOOL SETTING ANSWERS (Tynn #1192). Claude Code asks about each call of the tools in
 * core/claude-tools.ts. Three kinds need no answer when they are harmless, and get a yes here at once:
 *
 * - a skill that is only words, or whose commands the session blocks (skill-steps.ts);
 * - a prompt for later, unless it starts with another skill;
 * - a write to a file, unless an agent or git runs something from it by itself or Genie keeps it for itself (command-files.ts).
 *
 * Every other call goes on to the setting, with a question that says what it is about.
 *
 * A call waits for a change to a stricter setting to be over (core/shell-lines.ts), and gets no yes by itself if that failed.
 * A skill called while the change is made is asked about with its commands.
 */

/** An agent's record changed, in any window or by a tool: its running session is told. */
export function followToolSetting(registry: { subscribeAgentRecords(listener: (id: AgentId) => void): unknown }, sessions: { toolSettingChanged(id: AgentId): void }): void {
    registry.subscribeAgentRecords((id) => { sessions.toolSettingChanged(id); });
}

/** The tool, and what it was given. */
function callOf(request: PermissionRequestLike): { readonly tool: string; readonly input: Readonly<Record<string, unknown>> } {
    const input = request.toolCall['rawInput'];
    return { tool: /^\w+(?=:|$)/.exec(String(request.toolCall['title'] ?? ''))?.[0] ?? '', input: typeof input === 'object' && input !== null ? input as Record<string, unknown> : {} };
}

const WRITES: Readonly<Record<string, string>> = { Write: 'file_path', Edit: 'file_path', MultiEdit: 'file_path', NotebookEdit: 'notebook_path' };
const LATER = ['ScheduleWakeup', 'CronCreate'];

/** The skill or command a prompt starts with, and the rest of the prompt. */
function namedIn(prompt: string): { readonly name: string; readonly args: string } | null {
    const named = /^\/(\S+)\s*([\s\S]*)$/.exec(prompt.trim());
    return named === null ? null : { name: named[1]!, args: named[2]! };
}

const saysYes = (request: PermissionRequestLike, outcome: PermissionOutcomeLike): boolean =>
    outcome.outcome === 'selected' && !request.options.some((o) => o['optionId'] === outcome.optionId && String(o['kind']).startsWith('reject'));

export function withToolSetting(events: DriverEvents, places: CommandFilePlaces, gate: ShellLinesGate): DriverEvents {
    const ask = events.onRequestPermission;
    if (!ask) return events;
    const files = new CommandFiles(places);

    /** `blocked`: the session blocked a file's own shell lines when the call was made. */
    const judge = async (request: PermissionRequestLike, now: ShellLinesNow, blocked: boolean): Promise<PermissionOutcomeLike> => {
        const { tool, input } = callOf(request);
        const asks = (title: string, command = ''): Promise<PermissionOutcomeLike> => ask({ ...request, toolCall: { ...request.toolCall, title, rawInput: { ...input, ...(command ? { command } : {}) } } });
        /** A yes at once, unless it is not certain that the setting is in force. */
        const goes = async (what: string): Promise<PermissionOutcomeLike> => {
            if (now.sure) return answerFor(request, 'allow');
            return now.answer === 'deny' ? { ...answerFor(request, 'deny'), reason: SETTING_UNSURE_NO } : asks(`${what}: ${SETTING_UNSURE}`);
        };
        const skill = async (said: string, name: string, args: string): Promise<PermissionOutcomeLike> => {
            const { steps, kept, unsure } = await skillSteps(name, args, places), left = blocked && now.sure ? kept : steps;
            // From then on a skill's file is one of the files (command-files.ts).
            if (LATER.includes(tool)) files.later = true;
            if (left.length === 0 && unsure === null) return goes(said);
            return asks(`${said}: ${[unsure, ...left].filter(Boolean).join(' ')}`, left.join('\n'));
        };
        const field = WRITES[tool], path = field === undefined ? undefined : input[field];
        if (typeof path === 'string') {
            const why = await files.why(path);
            return why === null ? goes(`${tool} ${path}`) : asks(`${tool} ${path}: ${why}`);
        }
        if (tool === 'Skill' && typeof input['skill'] === 'string') {
            const { args, skill: name } = input;
            return skill(`Skill ${name}`, name, typeof args === 'string' ? args : args === undefined ? '' : JSON.stringify(args));
        }
        if (LATER.includes(tool) && typeof input['prompt'] === 'string') {
            const named = namedIn(input['prompt']);
            return named === null ? goes(tool) : skill(`${tool} /${named.name}`, named.name, named.args);
        }
        return ask(request);
    };

    return {
        ...events,
        onRequestPermission: async (request) => {
            const answered = gate.asked(), blocked = gate.blocks;
            try {
                for (;;) {
                    const before = await gate.ready();
                    const outcome = await judge(request, before, blocked);
                    const after = await gate.ready();
                    // A yes from before the setting became stricter is judged again.
                    if (!saysYes(request, outcome) || !((before.mode === 'run' && after.mode === 'block') || (before.sure && !after.sure))) return outcome;
                }
            } finally { answered(); }
        },
    };
}
