import type { AgentRecord } from './identity.js';

/**
 * AN AGENT'S NAMES AND ITS FOLDER (Tynn #1277). A renamed agent keeps its old names for what still uses them. Its folder is the one
 * its record names: on another computer that is the old one until git brings the new one.
 */
export type NamedAgent = { readonly name: string; readonly instructions?: string | null; readonly formerNames?: readonly string[] };
export const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
export const personaFile = (folder: string): string => `.agents/${folder}/AGENT.md`;
/** The folder under `.agents/` that its record names, or null when it names none. */
export const ownFolder = (agent: Pick<AgentRecord, 'instructions'> | NamedAgent): string | null => /^\.agents\/([^/]+)\/AGENT\.md$/.exec(agent.instructions ?? '')?.[1] ?? null;
export const folderOf = (agent: NamedAgent): string => ownFolder(agent) ?? agent.name;
/** What its files and its entry in project.json may go by, the newest first. */
export const namesOf = (agent: NamedAgent): string[] => [...new Set([agent.name, folderOf(agent), ...(agent.formerNames ?? [])])];
/** Its entry in project.json's `agents`, or null. */
export const configKeyOf = (agents: Readonly<Record<string, unknown>>, agent: NamedAgent): string | null => namesOf(agent).find((name) => Object.hasOwn(agents, name)) ?? null;
/** Which folders the agents here use, by folder. */
export const foldersOf = (agents: readonly NamedAgent[]): Record<string, string> => Object.fromEntries(agents.map((a) => [folderOf(a).toLowerCase(), a.name]));

/** The one that was called `name` before; null = none, or several. Ask it when none is called that now. */
export const onceCalled = <A extends { readonly formerNames?: readonly string[] | undefined }>(agents: readonly A[], name: string): A | null => {
    const had = agents.filter((a) => a.formerNames?.some((n) => sameName(n, name)));
    return had.length === 1 ? had[0]! : null;
};

/** The old names that still mean it, as for an address: no agent of its workspace has one now, and none but it had it. */
export const stillCalled = <A extends { readonly name: string; readonly workspaceId: string; readonly formerNames?: readonly string[] | undefined }>(agent: A, agents: readonly A[]): string[] => {
    const here = agents.filter((a) => a.workspaceId === agent.workspaceId);
    return (agent.formerNames ?? []).filter((name) => !here.some((a) => sameName(a.name, name)) && onceCalled(here, name) === agent);
};

const KEPT = 10;
/** The names it had, once it is called `to`. */
export const formerAfter = (agent: NamedAgent, to: string): string[] => [...new Set([agent.name, ...(agent.formerNames ?? [])])].filter((name) => !sameName(name, to)).slice(0, KEPT);
