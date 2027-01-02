import { join } from 'node:path';
import { importedAgents, type AgentFile, type ImportedAgent, type SharedOnly } from '../core/agent-adoption.js';
import { agentConfigsOf } from '../core/agent-config.js';
import type { ArchivedAgent } from '../core/agent-archive.js';
import type { AcpProvider } from '../core/engine.js';
import type { IssueWatchSetting } from '../core/issue-watch.js';
import { isWider, stillShared, type WiderSettings } from '../core/shared-agent-settings.js';
import { moveAgentFrontmatter, type AgentConfigFs } from './agent-config-host.js';
import type { SharedAgents } from './tynn-shared-settings.js';

/**
 * "IT CAME WITH AGENTS" ON THE HOST (Add workspace parity item 6; Genie 1's agents:roster / agents:adopt). Reads a
 * workspace's `.agents/<name>/AGENT.md` files and the registry, and adopts one on request: registered in the registry with
 * its AGENT.md as its instructions, on the provider its project.json `agents.<name>` names (Tynn #694). Listing is reading
 * the workspace, so it first MOVES any old AGENT.md front matter into project.json (main/agent-config-host.ts) — the one
 * write here; adopting never writes anything else. Every port is injected; main.ts passes the real ones.
 */

export interface AgentAdoptionPorts extends AgentConfigFs {
    workspace(id: string): { id: string; path: string } | null;
    agentsOf(workspaceId: string): readonly { id?: string; name: string }[];
    register(input: { workspaceId: string; provider: AcpProvider; name: string; instructions: string }): Promise<{ id: string; name: string }>;
    /** The mount's Tynn half (agent-tynn-prep.ts `mount`, Tynn #1016), asked last: what the person took of the shared settings is then the agent's own. */
    mountInTynn?(agentId: string): Promise<string | null>;
    /** The workspace's sacred grant from its linked Tynn project (`sacred_agent_name`); a failure grants nothing. */
    sacredName?(workspaceId: string): Promise<string | null>;
    /** Set an adopted agent's IssueWatch from its config (Tynn #756, PR8). Absent: not applied. */
    setIssueWatch?(agentId: string, setting: IssueWatchSetting): Promise<unknown>;
    /**
     * The default someone CHOSE (by id), or null — an automatic one (the first agent, Tynn #1015) is not, so project.json's
     * declaration replaces it; and make one the default (Tynn #756, PR8). Absent: not applied.
     */
    chosenDefaultAgentOf?(workspaceId: string): string | null;
    setDefaultAgent?(workspaceId: string, agentId: string): Promise<unknown>;
    /** What Tynn has for this workspace's project, asked once per listing: its agents (Tynn #1016), and what they may do more than a new agent here (Tynn #1274); and giving an adopted agent what the person took of it. */
    sharedSettings?(workspaceId: string): Promise<SharedAgents>;
    applyShared?(agentId: string, wider: WiderSettings): Promise<unknown>;
    /** Deleted here and not archived in Tynn yet (Tynn #1275): such a name has a row of its own, whatever brings its files back. */
    isLeaving?(workspaceId: string, name: string): boolean;
    /** An agent of this name is about to be here: what is owed for the deleted one is not sent any more. `stays`: it is, and this one is refused in words (agent-archive.ts). */
    usedAgain?(workspaceId: string, name: string, stays?: boolean): Promise<string | null>;
}

type Refusal = { ok: false; reason: string };

/** A folder name that is a single path segment (anything else is never read, let alone registered). */
const SEGMENT = /^[^\\/]+$/;

async function sacredOf(ports: AgentAdoptionPorts, workspaceId: string): Promise<string | null> {
    try {
        return (await ports.sacredName?.(workspaceId)) ?? null;
    } catch {
        return null;
    }
}

const NO_SHARED: SharedAgents = { wider: () => null, agents: [] };
async function sharedOf(ports: AgentAdoptionPorts, workspaceId: string): Promise<SharedAgents> {
    try { return (await ports.sharedSettings?.(workspaceId)) ?? NO_SHARED; } catch { return NO_SHARED; }
}

/** The agents a workspace brought and has not registered — each with its reason when it cannot be adopted. */
export async function readImportedAgents(ports: AgentAdoptionPorts, workspaceId: string, /** `all`: one that is being deleted here too, for a mount by its name. */ options: { readonly all?: boolean; /** For who may not use the owner's Tynn (Tynn #1832): none of the project's agents that are not on this computer, and of those archived in Tynn only the ones with files or a place here. */ readonly hereOnly?: boolean } = {}): Promise<{ ok: true; agents: ImportedAgent[]; inTynn?: SharedOnly[]; archived?: ArchivedAgent[]; /** Tynn did not say: what it said last still stands. */ unanswered?: true } | Refusal> {
    const workspace = ports.workspace(workspaceId);
    if (!workspace) return { ok: false, reason: `no workspace ${workspaceId}` };
    // A move that cannot be made (no project.json, a newer schema) leaves the files as they are; the listing goes on.
    await moveAgentFrontmatter(ports, workspace.path);
    const dir = join(workspace.path, '.agents');
    let folders: readonly string[];
    try {
        folders = await ports.listDirs(dir);
    } catch {
        // No .agents/ (or a folder that moved): no file came with it — the ordinary case, not an error.
        folders = [];
    }
    const files: AgentFile[] = [];
    for (const folder of folders) {
        // Only a folder holding an AGENT.md is an agent: `_genie/` and `skills/` live here too.
        if (!SEGMENT.test(folder) || folder === '.' || folder === '..') continue;
        const text = await ports.readText(join(dir, folder, 'AGENT.md'));
        if (text !== null) files.push({ folder });
    }
    let manifest: unknown = null;
    try { manifest = JSON.parse((await ports.readText(join(workspace.path, 'project.json'))) ?? 'null'); } catch { manifest = null; }
    const [sacredName, shared] = await Promise.all([sacredOf(ports, workspaceId), sharedOf(ports, workspaceId)]);
    const agents = importedAgents({ files, registered: ports.agentsOf(workspaceId), configs: agentConfigsOf(manifest), sacredName });
    // The project's agents that are neither here nor in this workspace's files (Tynn #1016): shown, with nothing to press.
    const known = new Set([...ports.agentsOf(workspaceId), ...agents].map((a) => a.name.trim().toLowerCase()));
    const leaves = (name: string): boolean => ports.isLeaving?.(workspaceId, name) === true;
    const inTynn = options.hereOnly === true ? [] : shared.agents.filter((a) => !known.has(a.name.trim().toLowerCase()) && !leaves(a.name));
    const archived = (shared.archived ?? []).filter((a) => options.hereOnly !== true || known.has(a.name.trim().toLowerCase()));
    return {
        ok: true,
        agents: agents.filter((a) => options.all === true || !leaves(a.name)).map((a) => { const wider = a.refusal === null ? shared.wider(a.name, a.provider) : null; return wider ? { ...a, shared: wider } : a; }),
        ...(inTynn.length > 0 ? { inTynn } : {}),
        ...(archived.length > 0 ? { archived } : {}),
        ...(shared.unanswered ? { unanswered: true as const } : {}),
    };
}

/** The default agent project.json's `workspace` names, or null. */
async function declaredDefaultAgent(ports: AgentAdoptionPorts, workspaceId: string): Promise<string | null> {
    const folder = ports.workspace(workspaceId)?.path;
    if (!folder) return null;
    try {
        const manifest = JSON.parse((await ports.readText(join(folder, 'project.json'))) ?? 'null') as { workspace?: { defaultAgent?: unknown } } | null;
        const name = manifest?.workspace?.defaultAgent;
        return typeof name === 'string' ? name : null;
    } catch {
        return null;
    }
}

/** Adoptions in flight, by workspace and name: two clicks (or two windows) at once register the agent once. */
const inFlight = new Set<string>();

/**
 * Adopt one: re-read (the list may be stale), then register it exactly once — never a refused name, never a name the
 * workspace already has, never one with no AGENT.md here. `accepted`: the shared settings the person took on the mount step
 * (Tynn #1274); each is given only while Tynn still says what they were shown.
 */
export async function adoptAgent(ports: AgentAdoptionPorts, workspaceId: string, name: string, accepted?: WiderSettings, /** By somebody who may not use the owner's Tynn (Tynn #1832): what waits to be archived there stays. */ archiveStays = false): Promise<{ ok: true; id: string; name: string; note?: string; /** The part of it that is about its settings: the list says the rest by itself. */ settingsNote?: string } | Refusal> {
    const key = `${workspaceId}\u0000${name.toLowerCase()}`;
    if (inFlight.has(key)) return { ok: false, reason: `${name} is already being adopted` };
    inFlight.add(key);
    try {
        if (ports.agentsOf(workspaceId).some((a) => a.name.trim().toLowerCase() === name.toLowerCase())) return { ok: false, reason: `${workspaceId} already has an agent named ${name}` };
        const read = await readImportedAgents(ports, workspaceId, { all: true });
        if (!read.ok) return read;
        const agent = read.agents.find((a) => a.name === name);
        if (!agent) return { ok: false, reason: `${workspaceId} has no unregistered agent ${name} in .agents/` };
        if (agent.refusal !== null || agent.provider === null) return { ok: false, reason: agent.refusal ?? `${name} cannot be adopted` };
        const leaving = (await ports.usedAgain?.(workspaceId, agent.name, archiveStays)) ?? null;
        if (leaving !== null) return { ok: false, reason: leaving };
        const record = await ports.register({ workspaceId, provider: agent.provider, name: agent.name, instructions: agent.instructions });
        // What project.json says of this agent comes with it: how it hears IssueWatch, and whether it is the workspace's default
        // agent (only where nobody chose one: a person's choice here is never replaced; the automatic first agent is). Never a capability grant.
        if (agent.issueWatch && ports.setIssueWatch) await ports.setIssueWatch(record.id, agent.issueWatch);
        if (ports.setDefaultAgent && ports.chosenDefaultAgentOf?.(workspaceId) === null && (await declaredDefaultAgent(ports, workspaceId))?.toLowerCase() === agent.name.toLowerCase()) {
            await ports.setDefaultAgent(workspaceId, record.id);
        }
        const mounted = async (settings: string | null = null) => {
            const key = (await ports.mountInTynn?.(record.id).catch(() => null)) ?? null;
            const note = [settings, key].filter((n) => n !== null).join(' ');
            return { ok: true as const, id: record.id, name: record.name, ...(note ? { note } : {}), ...(settings === null ? {} : { settingsNote: settings }) };
        };
        if (!accepted) return mounted();
        const taken = stillShared(accepted, agent.shared ?? {});
        if (isWider(taken)) await ports.applyShared?.(record.id, taken);
        const all = Object.keys(taken).length === Object.keys(accepted).length;
        return mounted(all ? null : `Some of its shared settings changed or could not be read, so ${record.name} keeps this computer’s own for those. You can change them in its Settings.`);
    } finally {
        inFlight.delete(key);
    }
}
