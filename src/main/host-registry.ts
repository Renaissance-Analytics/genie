import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AwakeSlugs, slugsFor } from '../core/address.js';
import { couldBe, type DamagedRow, type Doubt, type LookedFor } from '../core/agent-whereabouts.js';
import type { OwnAgent } from '../core/contacts.js';
import type { AgentId, AgentRecord } from '../core/identity.js';
import { tynnProjectIdOf } from '../core/issue-watch.js';
import { isOsAgent } from '../core/os-agent.js';
import { workspaceNameFor } from './workspace-names.js';
import { folderName } from '../core/workspace-name.js';
import { workspaceLabel } from '../core/workspace-label.js';
import { WorkspaceMailVisibility, hibernatedRecipientRefusal, resolveAddress as resolveMailAddress } from '../core/inbox.js';
import type { Store, WorkspaceRecord } from './store.js';

type RegistryFiles = Pick<Store, 'readWorkspaces' | 'readAgents'> & Partial<Pick<Store, 'unreadAgents' | 'damagedAgents'>>;

/** `record` is null when this Genie cannot say who it is. */
export interface MailStanding { readonly at: 'here' | 'away' | 'gone'; readonly record: AgentRecord | null }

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
    #damaged: readonly DamagedRow[] = [];
    /** Why the list as it is now was not read, or null: only a list that was read says that an agent is not here. */
    #unreadList: string | null = 'agents.json was not read yet';
    #reads = 0;
    #shown = 0;
    readonly #mailVisibility = new WorkspaceMailVisibility();
    #names: ReadonlyMap<string, string> = new Map();
    readonly #recordListeners = new Set<(agentId: AgentId) => void>();

    constructor(store: RegistryFiles) {
        this.#store = store;
    }

    async refresh(): Promise<void> {
        const read = ++this.#reads;
        let changed: readonly AgentRecord[] = [];
        try {
            const workspaces = await this.#store.readWorkspaces();
            const agents = await this.#store.readAgents();
            // One that began later is already shown, and has the newer list.
            if (read < this.#shown) return;
            this.#shown = read;
            this.#workspaces = workspaces;
            const was = new Map<string, string>(this.#agents.map((a) => [a.id, JSON.stringify(a)]));
            this.#agents = agents;
            this.#unread = new Set(this.#store.unreadAgents ?? []);
            this.#damaged = this.#store.damagedAgents ?? [];
            this.#unreadList = null;
            changed = agents.filter((a) => was.has(a.id) && was.get(a.id) !== JSON.stringify(a));
        } catch (error) {
            if (read > this.#shown) this.#unreadList = error instanceof Error ? error.message : String(error);
            throw error;
        }
        for (const { id } of changed) for (const listener of this.#recordListeners) listener(id);
    }

    /** Which agent's record differs from the last read; told once this registry has the new one. */
    subscribeAgentRecords(listener: (agentId: AgentId) => void): () => void {
        this.#recordListeners.add(listener);
        return () => { this.#recordListeners.delete(listener); };
    }

    /** The list is read again when it could not be read whole, or does not have this agent (Tynn #1315): what was wrong may be mended. */
    async readAgainFor(id: string): Promise<void> {
        if (this.#unreadList === null && this.#damaged.length === 0 && this.#agents.some((a) => a.id === id)) return;
        await this.refresh().catch(() => {});
    }

    /**
     * IS THIS AGENT STILL HERE (Tynn #1315)? One in a hibernated workspace is, and so is one whose folder is away: it is this
     * list that says so, never the disk. `false` is said only of a list that was read, in which no damaged row could be it.
     */
    whereabouts(agent: LookedFor): boolean | Doubt {
        if (this.#agents.some((a) => a.id === agent.id)) return true;
        if (this.#unreadList !== null) return { why: 'list', fault: this.#unreadList };
        const row = this.#damaged.find((r) => couldBe(r, agent, (id) => this.#tynnProjectOf(id)));
        if (!row) return false;
        const workspace = row.workspaceId === undefined ? null : this.workspace(row.workspaceId);
        return { why: 'entry', sure: row.id === agent.id, workspace: workspace ? this.#names.get(workspace.id) ?? workspaceNameFor(workspace.path) : null, fault: row.fault };
    }

    #tynnProjectOf(workspaceId: string): string | undefined {
        const path = this.workspace(workspaceId)?.path;
        if (path === undefined) return undefined;
        try { return tynnProjectIdOf(readFileSync(join(path, 'project.json'), 'utf8')) ?? undefined; } catch { return undefined; }
    }

    /** The workspaces' names as the window read them (project.json), for their address slugs. */
    setNames(names: ReadonlyMap<string, string>): void {
        this.#names = names;
    }

    listAgents(): readonly AgentRecord[] {
        return this.#agents.filter((record) => this.workspace(record.workspaceId)?.asleep !== true);
    }

    /** Every agent there is, those in a hibernated workspace too (Tynn #1286). */
    everyAgent(): readonly AgentRecord[] { return this.#agents; }

    /**
     * The agents another person's workstation may be shown, by their addresses, those in a hibernated workspace too (Tynn
     * #1555). Never Genie's own, nor one that takes mail from nobody. Null until the list was read whole.
     */
    ownAgents(): readonly OwnAgent[] | null {
        if (this.#unreadList !== null || this.#damaged.length > 0 || this.#unread.size > 0) return null;
        const slugs = slugsFor(this.#named());
        return this.#workspaces.flatMap((w) => {
            const project = this.#tynnProjectOf(w.id);
            const named = w.asleep === true || this.#names.has(w.id) || existsSync(w.path);
            return this.#agents.filter((a) => a.workspaceId === w.id && a.accessScope !== 'none' && !isOsAgent(a))
                .map((a) => ({ id: a.id, name: a.name, workspace: named ? slugs.get(w.id) ?? null : null, ids: project === undefined ? [w.id] : [w.id, project] }));
        });
    }

    /** An agent by its id, in a hibernated workspace too: `find` knows only the awake ones. */
    anyAgent(id: string): AgentRecord | null { return this.#agents.find((a) => a.id === id) ?? null; }

    find(id: AgentId | string): AgentRecord | null {
        return this.listAgents().find((a) => a.id === id) ?? null;
    }

    /** Whether Genie has this agent at all: one asleep in a hibernated workspace is still registered (Tynn #864). Null: it has an entry it cannot read (#866). */
    registered(id: string): boolean | null { return this.#agents.some((a) => a.id === id) || (this.#unread.has(id) ? null : false); }

    /** Off this computer's list for good: its id comes back to no agent. Said only of a list that was read whole; one asleep is on it. */
    goneForGood(id: string): boolean {
        return this.#unreadList === null && this.#damaged.length === 0 && this.#unread.size === 0 && !this.#agents.some((a) => a.id === id);
    }

    /**
     * Whether mail between this agent and another person's can go now (Tynn #1556). `away`: it is still an agent here and
     * cannot be reached for now: its workspace is hibernated, or its entry or the list cannot be read. `gone` is for good: it
     * has left a list that was read whole, or takes mail from nobody.
     */
    mailStanding(id: string): MailStanding {
        const record = this.anyAgent(id);
        if (record === null) return { at: this.goneForGood(id) ? 'gone' : 'away', record };
        if (record.accessScope === 'none') return { at: 'gone', record };
        return { at: this.#unreadList !== null || this.#unread.has(id) || this.workspace(record.workspaceId)?.asleep === true ? 'away' : 'here', record };
    }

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
        return hibernatedRecipientRefusal(text, this.#agents, asleep, slugsFor(this.#named()), workspaceScope);
    }

    /** Every workspace by the name its address is made of; a hibernated one by its last, for its folder is not read. */
    #named(): { id: string; path: string; name: string; asleep: boolean }[] {
        return this.#workspaces.map((w) => ({ id: w.id, path: w.path, asleep: w.asleep === true, name: w.asleep === true ? w.hibernatedName ?? this.#names.get(w.id) ?? folderName(w.path) : this.#names.get(w.id) ?? workspaceNameFor(w.path) }));
    }

    /** A workspace as the sidebar names it; the id only for one this host does not have. */
    nameOf(id: string): string { return workspaceLabel(this.#named(), id); }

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

    workspaceSlugs(): AwakeSlugs {
        return new AwakeSlugs(this.#named());
    }
}
