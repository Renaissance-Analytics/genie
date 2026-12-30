import type { JsonObject, McpToolResult } from '@particle-academy/prism-mcp';
import { PIN_LIMITS, pinMark, type PinView } from '../core/pins.js';
import { builtinToolDefinition, declareBuiltinTool, type BuiltinTool } from './builtin-tool.js';
import { callerFrom } from './mcp-callers.js';
import { MIRRORED_TERMINAL_ID, type Caller, type Registration } from './mcp-tools.js';
import type { PinStore } from './pin-store.js';

/**
 * THE `pin` MCP TOOL (Tynn #1611): what an agent pins for the person, on the Dashboard under Pinned.
 *
 * WHOSE A PIN IS comes from the session that calls, never from an argument. An agent is shown and changes its own pins
 * alone: another agent's, and the messages the person pinned, are answered as if they were not there.
 *
 * `remove` does not make a pin go away: the person is shown that its agent took it off, and puts it away.
 */
export type PinsForAgents = Pick<PinStore, 'add' | 'change' | 'withdraw' | 'listFor'>;
export interface PinToolDeps {
    readonly resolveCaller: (terminalId: string) => Caller | null;
    readonly pins: PinsForAgents;
}

const ok = (payload: object): McpToolResult => ({ text: JSON.stringify({ ok: true, ...payload }), isError: false });
const err = (message: string): McpToolResult => ({ text: JSON.stringify({ ok: false, error: message }), isError: true });

/** What each action takes; `!` marks what it needs. */
const TAKES = {
    add: ['kind!', 'title!', 'text', 'steps'],
    change: ['id!', 'title', 'text', 'steps'],
    remove: ['id!'],
    list: [],
} as const;
type Action = keyof typeof TAKES;
const ACTIONS = Object.keys(TAKES) as Action[];

function refusal(action: Action, args: JsonObject): string | null {
    const takes = TAKES[action].map((name) => ({ name: name.replace('!', ''), needed: name.endsWith('!') }));
    for (const name of Object.keys(args)) {
        if (name === 'action' || name === 'terminalId' || takes.some((t) => t.name === name)) continue;
        return `\`${name.slice(0, 40)}\` is not something \`${action}\` takes: it takes ${takes.map((t) => t.name).join(', ') || 'nothing'}. Nothing was done`;
    }
    const missing = takes.find((t) => t.needed && args[t.name] === undefined);
    if (missing) return `${action} needs \`${missing.name}\`. Nothing was done`;
    if (args.id !== undefined && typeof args.id !== 'string') return '`id` is a text. Nothing was done';
    return null;
}

/** Its own pin, as an agent is told of it. */
const told = (pin: PinView): object => ({
    id: pin.id, kind: pin.kind, title: pin.title, ...(pin.steps ? { steps: pin.steps } : { text: pin.text }),
    pinned_at: new Date(pin.pinnedAt).toISOString(), seen: pin.seen >= pin.rev,
    ...(pinMark(pin) === 'withdrawn' ? { taken_off: 'by you; the person still sees it, marked, until they put it away. `change` pins it again' } : {}),
});

export function pinTools(deps: PinToolDeps): Registration[] {
    return [{
        definition: builtinToolDefinition(PIN_TOOL),
        handler: async (args: JsonObject, context) => {
            const caller = callerFrom(args, context.headers, deps.resolveCaller);
            if (typeof caller === 'string') return err(caller);
            const action = ACTIONS.find((a) => a === args.action);
            if (!action) return err(`\`action\` is one of ${ACTIONS.join(', ')}`);
            const no = refusal(action, args);
            if (no) return err(no);
            const me = { agentId: caller.agentId, workspaceId: caller.workspaceId };
            const { title, text, steps } = args;
            if (action === 'list') return ok({ pins: deps.pins.listFor(me.agentId).map(told), at_most: PIN_LIMITS.agent });
            if (action === 'add') {
                if (args.kind !== 'info' && args.kind !== 'todo') return err('`kind` is info (a text to read) or todo (something the person has to do)');
                const r = await deps.pins.add(me, args.kind, { title, text, steps });
                return r.ok ? ok({ pin: told(r.pin), where: 'On the Dashboard, under Pinned. It stays until the person takes it off' }) : err(r.reason);
            }
            const r = action === 'change' ? await deps.pins.change(me, args.id as string, { title, text, steps }) : await deps.pins.withdraw(me, args.id as string);
            if (!r.ok) return err(r.reason);
            return ok({ pin: told(r.pin), what_now: action === 'change' ? 'The person sees that it changed' : 'The person sees that you took it off, and puts it away' });
        },
    }];
}

const PIN_TOOL: BuiltinTool = declareBuiltinTool(
    'pin',
    'Pin something for the person, on their Dashboard under Pinned, where they find it again without searching the chat. '
    + 'Use it when the person asks to pin something, for an answer they asked for and will want again, and for a to-do only they can do. Not for progress, a handoff (imDone) or everything you say: a pin is worth coming back to. '
    + 'A question or a decision you wait for is never a pin: ask it with ForceTheQuestion. '
    + '`add` takes `kind` info with a `title` and the whole `text` in Markdown, or `kind` todo with a `title` and `steps`, each step whole, with its link: Genie numbers them, and the person ticks the to-do off with one click (you are told by mail). '
    + 'A pin stays, over restarts too, until the person takes it off. '
    + '`change` writes one of yours anew and shows the person that it changed: do that when it is out of date, rather than pin a second one. '
    + '`remove` marks one of yours as taken off by you; the person still sees it until they put it away. `list` shows yours, never those of others. '
    + `At most ${PIN_LIMITS.agent} at a time: a full list refuses the new one and drops nothing. `
    + 'Never pin a password, a key or another secret: pins are kept as plain text on this computer.',
    {
        type: 'object',
        properties: {
            action: { type: 'string', enum: ACTIONS, description: 'add, change, remove or list.' },
            kind: { type: 'string', enum: ['info', 'todo'], description: 'add: info = a text to read; todo = something the person has to do.' },
            id: { type: 'string', description: 'change, remove: which of your pins, from `list` or the answer to `add`.' },
            title: { type: 'string', description: 'A few words that say what it is.' },
            text: { type: 'string', description: 'info: the whole text, in Markdown. It is shown whole.' },
            steps: { type: 'array', items: { type: 'string' }, description: 'todo: what to do, one step after the other, without numbers. Markdown links work.' },
            terminalId: { type: 'string', description: MIRRORED_TERMINAL_ID },
        },
        required: ['action'],
    },
    'Pin for the person',
);

/** This module's tools, for the catalog (main/genie-catalog.ts). */
export const PIN_TOOLS: readonly BuiltinTool[] = [PIN_TOOL];
