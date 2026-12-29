import type { MoveResult } from './agent-config-host.js';
import type { Kept } from './workspace-color-host.js';

/**
 * WHAT A GENIE WINDOW ASKS GENIE-HOST TO WRITE INTO A project.json (Tynn #1370): the colour its pass gave a workspace without one, and
 * the agents' settings moved out of AGENT.md. A window's own process wrote both itself, beside genie-host's writes of the same file,
 * and two processes share no turn. genie-host is the only one that writes it now; WHEN these two are written stays the window's, so a
 * host with no window open gives no workspace a colour in its file, as before.
 *
 * It is asked by one local method (main/host-api.ts) that only main's own client may call: `['color', workspaceId, '#rrggbb']` or
 * `['agentSettings', workspaceId]`. A person's own choices have their own methods.
 */
export interface ProjectJsonWrites {
    color(workspaceId: string, color: string): Promise<Kept>;
    agentSettings(workspaceId: string): Promise<MoveResult>;
}

type Refusal = { ok: false; reason: string };

export async function answerProjectJsonWrite(writes: ProjectJsonWrites | undefined, args: unknown[], context: { readonly own?: true } | undefined): Promise<Kept | MoveResult | Refusal> {
    if (!writes) return { ok: false, reason: 'this host writes no project.json' };
    if (context?.own !== true) throw new Error('This is asked by Genie itself on this computer, never by its own window or by another machine.');
    const [what, id, color] = args;
    if (typeof id !== 'string' || id === '') return { ok: false, reason: 'name a workspace' };
    if (what === 'color' && args.length === 3 && typeof color === 'string') return writes.color(id, color);
    if (what === 'agentSettings' && args.length === 2) return writes.agentSettings(id);
    return { ok: false, reason: 'that is not something Genie writes into a project.json' };
}
