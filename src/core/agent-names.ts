import { AGENT_NAME, RESERVED_AGENT_NAMES } from './agent-adoption.js';
import type { AgentConfigWrite } from './agent-config.js';
import { formatLike } from './envelope-sites.js';
import { SCHEMA_REVISION, stampSchema } from './workspace-model.js';

export * from './agent-folder.js';

/** Why an agent of this workspace cannot have this name (already a slug, agent-create.ts `agentSlug`), or null. */
export function agentNameRefusal(input: { readonly name: string; readonly existing: readonly string[]; readonly sacredName: string | null; /** The folders under .agents/ that agents here use, by folder (agent-folder.ts `foldersOf`). */ readonly folders?: Readonly<Record<string, string>> }): string | null {
    const { name } = input;
    if (name === '') return 'The agent needs a name.';
    if (!AGENT_NAME.test(name)) return `"${name}" cannot be an agent name: start with a letter, then lower-case letters, digits and dashes, at most 40.`;
    if (RESERVED_AGENT_NAMES.includes(name)) {
        const granted = (input.sacredName ?? '').trim().toLowerCase();
        if (granted !== name) return `"${name}" is a reserved name and cannot be used for an agent. Reserved: ${RESERVED_AGENT_NAMES.join(', ')}.`;
    }
    if (input.existing.some((n) => n.trim().toLowerCase() === name)) return `This workspace already has an agent named ${name}.`;
    if (input.folders && Object.hasOwn(input.folders, name)) return `The folder .agents/${name} is still used by ${input.folders[name]!} here.`;
    return null;
}

/** What a rename answers. `later`: renamed here, and Tynn hears of it when it can be asked. */
export type RenameAnswer = { readonly ok: true; readonly name: string; readonly later?: true } | { readonly ok: false; readonly reason: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * project.json's text with an agent's entry under its new name, in its place and with all that is in it, and the workspace's
 * default agent still the same one. `from`: what the entry may go by. Done already, or with no entry, nothing changes.
 */
export function agentConfigRenamed(text: string, from: string | readonly string[], to: string): AgentConfigWrite {
    let manifest: unknown;
    try { manifest = JSON.parse(text); } catch { return { ok: false, reason: 'project.json is not valid JSON' }; }
    if (!isRecord(manifest)) return { ok: false, reason: 'project.json is not a JSON object' };
    const names = (typeof from === 'string' ? [from] : from).filter((name) => name !== to);
    const agents = isRecord(manifest.agents) ? manifest.agents : {};
    const key = names.find((name) => Object.hasOwn(agents, name));
    if (key !== undefined && Object.hasOwn(agents, to)) return { ok: false, reason: `project.json already has an entry for ${to}` };
    const workspace = isRecord(manifest.workspace) ? manifest.workspace : {};
    const isDefault = typeof workspace.defaultAgent === 'string' && names.includes(workspace.defaultAgent);
    if (key === undefined && !isDefault) return { ok: true, text, changed: false, backup: null };
    const stamp = stampSchema(manifest, SCHEMA_REVISION);
    if (!stamp.ok) return stamp;
    const next = {
        ...stamp.manifest,
        ...(key === undefined ? {} : { agents: Object.fromEntries(Object.entries(agents).map(([name, entry]) => [name === key ? to : name, entry])) }),
        ...(isDefault ? { workspace: { ...workspace, defaultAgent: to } } : {}),
    };
    return { ok: true, text: formatLike(text, next), changed: true, backup: stamp.from === null && stamp.backup !== null ? { name: stamp.backup, text } : null };
}
