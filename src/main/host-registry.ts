import { slugsFor } from '../core/address.js';
import type { AgentId, AgentRecord } from '../core/identity.js';
import { workspaceNameFor } from './workspace-names.js';
import { folderName } from '../core/workspace-name.js';
import { WorkspaceMailVisibility, hibernatedRecipientRefusal, resolveAddress as resolveMailAddress } from '../core/inbox.js';
import type { Store, WorkspaceRecord } from './store.js';

type RegistryFiles = Pick<Store, 'readWorkspaces' | 'readAgents'> & Partial<Pick<Store, 'unreadAgents'>>;

/**
 * GENIE-HOST'S OWN VIEW OF THE REGISTRY (the host split, P3.2). The host is the one writer of workspaces.json and
 * agents.json (windows write through it, agent-stores-host.ts); this is what it reads of them — the roster its tools and
 * approvals use, a workspace's path and default agent — with or without a window. It re-reads after every write.
 *
 * The workspaces' address slugs come from their NAMES: project.json's `name`, else the folder (workspace-names.ts) — read
 * here as the window reads them, so an address resolves the same with no window (P3.3a). A name a window says wins.
 */
export class HostRegistry {
    readonly #store: RegistryFiles;
    #workspaces: readonly WorkspaceRecord[] = [];
    #agents: readonly AgentRecord[] = [];
    #unread: ReadonlySet<string> = new Set();
    readonly #mailVisibility = new WorkspaceMailVisibility();
    #names: ReadonlyMap<string, string> = new Map();
    readonly #recordListeners = new Set<(agentId: AgentId) => void>();

    constructor(store: RegistryFiles) {
        this.#store = store;
    }

    async refresh(): Promise<void> {
        this.#workspaces = await this.#store.readWorkspaces();
        const agents = await this.#store.readAgents(), was = new Map<string, string>(this.#agents.map((a) => [a.id, JSON.stringify(a)]));
        this.#agents = agents;
        this.#unread = new Set(this.#store.unreadAgents ?? []);
        const changed = agents.filter((a) => was.has(a.id) && was.get(a.id) !== JSON.stringify(a));
        for (const { id } of changed) for (const listener of this.#recordListeners) listener(id);
    }

    /** Which agent's record differs from the last read; told once this registry has the new one. */
    subscribeAgentRecords(listener: (agentId: AgentId) => void): () => void {
        this.#recordListeners.add(listener);
        return () => { this.#recordListeners.delete(listener); };
    }

    /** The workspaces' names as the window read them (project.json), for their address slugs. */
    setNames(names: ReadonlyMap<string, string>): void {
        this.#names = names;
    }

    listAgents(): readonly AgentRecord[] {
        return this.#agents.filter((record) => this.workspace(record.workspaceId)?.asleep !== true);
    }

    /** An agent by its id, in a hibernated workspace too: `find` knows only the awake ones. */
    anyAgent(id: string): AgentRecord | null { return this.#agents.find((a) => a.id === id) ?? null; }

    find(id: AgentId | string): AgentRecord | null {
        return this.listAgents().find((a) => a.id === id) ?? null;
    }

    /** Whether Genie has this agent at all: one asleep in a hibernated workspace is still registered (Tynn #864). Null: it has an entry it cannot read (#866). */
    registered(id: string): boolean | null { return this.#agents.some((a) => a.id === id) || (this.#unread.has(id) ? null : false); }

    listWorkspaces(): readonly WorkspaceRecord[] {
        return this.#workspaces.filter((workspace) => workspace.asleep !== true);
    }

    /** Internal lifecycle metadata; public rosters/selectors use listWorkspaces instead. */
    workspaceStates(): readonly WorkspaceRecord[] { return this.#workspaces; }

    /** Internal mail ownership lookup, including hidden records, without probing any folder. */
    mailParticipantVisible(id: string): boolean {
        return !this.mailVisibilityVersion().has(id);
    }

    mailVisibilityVersion(): ReadonlySet<string> { return this.#mailVisibility.read(this.#agents, this.#workspaces); }

    mailRefusal(text: string, workspaceScope?: string): string | null {
        const visible = this.listAgents().filter((r) => workspaceScope === undefined || r.workspaceId === workspaceScope);
        if (resolveMailAddress(text, visible, this.workspaceSlugs()).kind !== 'none') return null;
        const asleep = new Set(this.#workspaces.filter((w) => w.asleep === true).map((w) => w.id));
        const slugs = slugsFor(this.#workspaces.map((w) => ({ id: w.id, path: w.path, name: w.asleep === true ? w.hibernatedName ?? this.#names.get(w.id) ?? folderName(w.path) : this.#names.get(w.id) ?? workspaceNameFor(w.path) })));
        return hibernatedRecipientRefusal(text, this.#agents, asleep, slugs, workspaceScope);
    }

    workspace(id: string): WorkspaceRecord | null {
        return this.#workspaces.find((w) => w.id === id) ?? null;
    }

    /** The MCP servers off by default for this workspace's agents (Tynn #628): read at each launch. */
    workspaceMcpOff(workspaceId: string): string[] {
        return [...(this.workspace(workspaceId)?.mcpOff ?? [])];
    }

    /**
     * The workspace's default agent: the one recorded, else its first (or only) agent (Tynn #1015, the owner: "the first
     * or only agent in a workspace is automatically the default agent"). genie-host records the missing ones at boot
     * (Registry.assignMissingDefaults); this view says the same before and after. `null` = asleep, or no agents.
     */
    defaultAgentOf(workspaceId: string): string | null {
        const w = this.workspace(workspaceId);
        if (!w || w.asleep === true) return null;
        return w.defaultAgentId ?? this.#agents.find((a) => a.workspaceId === workspaceId)?.id ?? null;
    }

    /** The default someone CHOSE, or `null`: an automatic one (`defaultAgentAuto`) or none recorded is not. */
    chosenDefaultAgentOf(workspaceId: string): string | null {
        const w = this.workspace(workspaceId);
        return !w || w.asleep === true || w.defaultAgentAuto === true ? null : w.defaultAgentId ?? null;
    }

    workspaceSlugs(): Map<string, string> {
        return slugsFor(this.listWorkspaces().map((w) => ({ id: w.id, path: w.path, name: this.#names.get(w.id) ?? workspaceNameFor(w.path) })));
    }
}
