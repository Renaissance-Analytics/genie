import { answerFor, type DriverEvents, type PermissionRequestLike } from '../core/session.js';
import { CommandFiles, type CommandFilePlaces } from './command-files.js';
import { skillSteps } from './skill-steps.js';

/**
 * WHICH CALLS THE AGENT'S TOOL SETTING ANSWERS (Tynn #1192). Claude Code asks about each call of the tools in
 * core/claude-tools.ts. Three kinds need no answer when they are harmless, and get a yes here at once:
 *
 * - a skill that is only words (skill-steps.ts);
 * - a prompt for later, unless it starts with a skill that is more than words;
 * - a write to a file, unless Claude Code runs something from it by itself or Genie keeps it for itself (command-files.ts).
 *
 * Every other call goes on to the setting, with a question that says what it is about.
 */

/** The tool, and what it was given. */
function callOf(request: PermissionRequestLike): { readonly tool: string; readonly input: Readonly<Record<string, unknown>> } {
    const input = request.toolCall['rawInput'];
    return { tool: /^\w+(?=:|$)/.exec(String(request.toolCall['title'] ?? ''))?.[0] ?? '', input: typeof input === 'object' && input !== null ? input as Record<string, unknown> : {} };
}

const WRITES: Readonly<Record<string, string>> = { Write: 'file_path', Edit: 'file_path', MultiEdit: 'file_path', NotebookEdit: 'notebook_path' };
const LATER = ['ScheduleWakeup', 'CronCreate'];

export function withToolSetting(events: DriverEvents, places: CommandFilePlaces): DriverEvents {
    const ask = events.onRequestPermission;
    if (!ask) return events;
    const files = new CommandFiles(places);
    return {
        ...events,
        onRequestPermission: async (request) => {
            const { tool, input } = callOf(request);
            const asks = (title: string, command = ''): ReturnType<typeof ask> => ask({ ...request, toolCall: { ...request.toolCall, title, rawInput: { ...input, ...(command ? { command } : {}) } } });
            const skill = async (said: string, name: string, args: string): ReturnType<typeof ask> => {
                const { steps, unsure } = await skillSteps(name, args, places);
                if (steps.length === 0 && unsure === null) return answerFor(request, 'allow');
                return asks(`${said}: ${[unsure, ...steps].filter(Boolean).join(' ')}`, steps.join('\n'));
            };
            const field = WRITES[tool], path = field === undefined ? undefined : input[field];
            if (typeof path === 'string') {
                const why = await files.why(path);
                return why === null ? answerFor(request, 'allow') : asks(`${tool} ${path}: ${why}`);
            }
            if (tool === 'Skill' && typeof input['skill'] === 'string') {
                const { args } = input;
                return skill(`Skill ${input['skill']}`, input['skill'], typeof args === 'string' ? args : args === undefined ? '' : JSON.stringify(args));
            }
            if (LATER.includes(tool) && typeof input['prompt'] === 'string') {
                const named = /^\/(\S+)\s*([\s\S]*)$/.exec(input['prompt'].trim());
                if (named === null) return answerFor(request, 'allow');
                // From then on its file is read at a time nobody is asked.
                files.later = true;
                return skill(`${tool} /${named[1]}`, named[1]!, named[2]!);
            }
            return ask(request);
        },
    };
}
