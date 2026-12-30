import type { Reading } from '../core/council-uses.js';

/** THE MANIFESTS AND LOCKFILES OF A WORKSPACE (Tynn #1442), read and never run. */
export const LIMITS = { bytes: 40_000_000, files: 2_000, folders: 20_000, depth: 12 };

export async function readUses(_folder: string, _limits: Partial<typeof LIMITS> = {}): Promise<Reading> {
    return { makes: [], uses: [], unread: [] };
}

/** What each of these agents' workspaces makes and uses: `folderOf` is where an agent works, or null. */
export function councilUses(_folderOf: (agent: string) => string | null): (agents: readonly string[]) => Promise<ReadonlyMap<string, Reading>> {
    return async () => new Map();
}
