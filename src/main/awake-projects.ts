import { tynnProjectIdOf } from '../core/issue-watch.js';

export interface AwakeProjectsPorts {
    /** The workspaces awake here (a hibernated one is not among them). */
    readonly workspaces: () => readonly { readonly id: string; readonly path: string }[];
    /** A workspace's project.json; it throws when it cannot be read. */
    readonly manifest: (path: string) => string;
}

/**
 * THE TYNN PROJECTS WITH AN AWAKE WORKSPACE HERE (Tynn #1662), read when asked. One whose project.json cannot be read just now
 * (its drive is away) counts as linked to the project it had: its alerts do not go and come back with every hiccup.
 */
export function awakeProjects(ports: AwakeProjectsPorts): () => ReadonlySet<string> {
    const last = new Map<string, string | null>();
    return () => {
        const awake = ports.workspaces();
        for (const id of [...last.keys()]) if (!awake.some((w) => w.id === id)) last.delete(id);
        for (const { id, path } of awake) {
            try { last.set(id, tynnProjectIdOf(ports.manifest(path))); } catch { /* as it was */ }
        }
        return new Set([...last.values()].filter((p) => p !== null));
    };
}
