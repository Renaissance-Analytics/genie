import type { AgentPermissions, AgentRecord } from './identity.js';

/**
 * THE SETTINGS OF A SHARED AGENT, AS A MOUNTING MACHINE TAKES THEM (Tynn #1274). An agent belongs to its workspace, and
 * Tynn holds its settings. A machine that mounts it takes them, except that a setting which lets the agent do MORE than it
 * may here already is the person's to accept: named on the mount step in plain words, all accepted with one click. Mounted
 * without that click, the agent keeps this machine's own. Nothing asks again. Pure.
 */
export interface SharedAgentSettings {
    readonly permissions?: AgentPermissions;
    readonly mode?: AgentRecord['mode'];
    readonly autoApprove?: boolean;
    readonly accessScope?: AgentRecord['accessScope'];
    readonly model?: string;
}
/** The settings that can widen what an agent may do. The mode is not one: it is no permission (core/identity.ts `mode`). */
export const WIDER_KEYS = ['autoApprove', 'permissions', 'accessScope'] as const;
export type WiderKey = (typeof WIDER_KEYS)[number];
export type WiderSettings = Pick<SharedAgentSettings, WiderKey>;

/** What an agent has on this machine: its record, or what a newly registered one has (`NEW_AGENT_SETTINGS`). */
export type OwnSettings = Pick<AgentRecord, 'provider' | 'accessScope'> & Partial<Pick<AgentRecord, 'permissions' | 'autoApprove'>>;

const TOOLS: Record<AgentPermissions, number> = { edits: 0, ask: 1, all: 2 };
/** `specific` names agents by this machine's ids, which never travel: it allows fewer than the whole workspace. */
const REACH: Record<AgentRecord['accessScope'], number> = { none: 0, specific: 1, self: 2, all: 3 };

/** The shared settings in two: those that apply by themselves, and those that let the agent do more than it may here. */
export function splitShared(settings: SharedAgentSettings, own: OwnSettings): { plain: SharedAgentSettings; wider: WiderSettings } {
    const { autoApprove, permissions, accessScope, ...rest } = settings;
    const wide: Record<WiderKey, boolean> = {
        autoApprove: autoApprove === true && own.autoApprove !== true,
        // A tool setting is Claude's alone; another provider's agent never takes one.
        permissions: permissions !== undefined && own.provider === 'claude' && TOOLS[permissions] > TOOLS[own.permissions ?? 'all'],
        accessScope: accessScope !== undefined && REACH[accessScope] > REACH[own.accessScope],
    };
    const pick = (yes: boolean) => ({
        ...(permissions !== undefined && wide.permissions === yes ? { permissions } : {}),
        ...(autoApprove !== undefined && wide.autoApprove === yes ? { autoApprove } : {}),
        ...(accessScope !== undefined && wide.accessScope === yes ? { accessScope } : {}),
    });
    return { plain: { ...rest, ...pick(false) }, wider: pick(true) };
}

export const isWider = (wider: WiderSettings): boolean => WIDER_KEYS.some((key) => wider[key] !== undefined);

/** What each wider setting means, said of the agent. */
export function widerWords(wider: WiderSettings): string[] {
    return [
        ...(wider.autoApprove === true ? ['works without asking you first'] : []),
        ...(wider.permissions === 'all' ? ['may use every tool'] : wider.permissions === 'ask' ? ['may ask you to run shell commands'] : []),
        ...(wider.accessScope === 'all' ? ['takes messages from agents in every workspace']
            : wider.accessScope === 'self' ? ['takes messages from agents in this workspace']
                : wider.accessScope === 'specific' ? ['takes messages from chosen agents'] : []),
    ];
}

/** The one line of the mount step. */
export function widerLine(wider: WiderSettings): string {
    const words = widerWords(wider);
    const said = words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0] ?? '';
    return `Shared in Tynn: ${said}.`;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** What a window says the person accepted, or null when it is not that. */
export function acceptedWider(raw: unknown): WiderSettings | null {
    if (!isRecord(raw)) return null;
    const wider: WiderSettings = {
        ...(raw.autoApprove === true ? { autoApprove: true } : {}),
        ...(raw.permissions === 'all' || raw.permissions === 'ask' ? { permissions: raw.permissions } : {}),
        ...(raw.accessScope === 'all' || raw.accessScope === 'self' || raw.accessScope === 'specific' ? { accessScope: raw.accessScope } : {}),
    };
    return isWider(wider) ? wider : null;
}

/** Of what the person accepted, what Tynn still says: only a setting that was named to them, at the value they saw. */
export function stillShared(accepted: WiderSettings, now: WiderSettings): WiderSettings {
    return Object.fromEntries(WIDER_KEYS.filter((key) => accepted[key] !== undefined && accepted[key] === now[key]).map((key) => [key, now[key]]));
}

/** The project roles that cannot change an agent. Any other word may be one that can. */
const CANNOT_CHANGE: ReadonlySet<unknown> = new Set(['contributor', 'viewer', 'client']);

/**
 * Does Tynn's Details answer (`GET /projects/{id}/home?section=details`) show that `userId` is the only person who can
 * change this project's agents? Tynn does not say who set an agent's settings, so this is the one case they are known to be
 * the person's own. Only for a project a PERSON owns: for an organization's or a team's, the answer leaves out the owners and
 * admins who come in through it. Anything unclear is no.
 */
export function onlyMaintainerIn(answer: unknown, projectId: string, userId: string): boolean {
    if (!isRecord(answer) || answer.project_id !== projectId || !isRecord(answer.details)) return false;
    const { identity, members } = answer.details;
    if (!isRecord(identity) || identity.owner_type !== 'User' || !Array.isArray(members)) return false;
    const can = members.filter((m) => !isRecord(m) || !CANNOT_CHANGE.has(m.role));
    return can.length === 1 && isRecord(can[0]) && String(can[0].id) === userId && can[0].role === 'owner';
}
