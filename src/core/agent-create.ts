import { agentPersonaText } from './agent-config.js';
import { agentNameRefusal } from './agent-names.js';
import { ACP_PROVIDERS } from './engine.js';

/**
 * A NEW AGENT, ASKED FOR (the owner, 2026-10-23: "it didn't give me any ux to choose name, purpose or anything that genie
 * 1 could even. it just created an agent with some dumb name and default settings"). Genie 1's NewAgentModal: a name,
 * shown as the folder it becomes; a purpose, required, written into the workspace's project.json and, once, as the committed AGENT.md; a starting provider. Its
 * rules, on Genie 2's: the name pattern and reserved list adoption already applies (core/agent-adoption.ts), claude or
 * codex, and never a name the workspace already has. Model, mode and permissions are set afterwards, in Settings, as in
 * Genie 1. The pure half — the host writes the file and registers (main/agent-create-host.ts).
 */

/** The folder a typed name becomes: lower-case, every run of anything else one dash, the ends trimmed (Genie 1's slug). */
export function agentSlug(name: string): string {
    return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

export interface NewAgentInput {
    /** Already a slug (agentSlug). */
    readonly name: string;
    readonly purpose: string;
    readonly provider: string;
    /** The names the workspace already has. */
    readonly existing: readonly string[];
    /** The workspace's one Tynn grant (`sacred_agent_name`), which unlocks exactly that reserved name. */
    readonly sacredName: string | null;
    /** The folders its agents use, by folder: a renamed one may still be in the folder of its old name (Tynn #1277). */
    readonly folders?: Readonly<Record<string, string>>;
}

/** Why this cannot be created, in words a person can act on — or `null`. */
export function newAgentRefusal(input: NewAgentInput): string | null {
    const refused = agentNameRefusal(input);
    if (refused !== null) return refused;
    if (input.purpose.trim() === '') return 'The agent needs a purpose: what it is for. It goes into its AGENT.md and the workspace’s project.json.';
    if (!(ACP_PROVIDERS as readonly string[]).includes(input.provider)) return `An agent here runs on ${ACP_PROVIDERS.join(' or ')}; "${input.provider}" is not one of them.`;
    return null;
}

/**
 * The AGENT.md a new agent starts with: ONLY its persona — the purpose, said once (Tynn #694). Its config (purpose,
 * provider) is written to the workspace's project.json `agents` (core/agent-config.ts), never into this file: front matter
 * here was loaded into the agent's context and said the purpose twice.
 */
export function agentFileText(input: { name: string; purpose: string }): string {
    return agentPersonaText(input.purpose);
}
