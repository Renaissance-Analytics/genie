/**
 * THE WORKSPACE AGENT FILES ARE GENIE-HOST'S TO KEEP (Tynn #898 step 2e-2, story #914). The owner: Genie 2 manages them all
 * and upgrades Genie 1's. This loop used to run in the window, which reached genie-host's writers through the engine
 * server's engine.features route, so with no window open nothing was written. It runs in genie-host now, with the same
 * rules:
 *  - every workspace once, when genie-host's MCP server has started (the config names its endpoint, the protocol its tools);
 *  - each workspace added after, whichever path added it, once, by watching the registry;
 *  - THE WORK MODEL (Tynn story #402): a Tynn sign-in or sign-out changes what the protocol tells every agent about where
 *    its work is planned, so every workspace's protocol is written again (only a changed file is);
 *  - SIGNING IN TO TYNN LATER: each workspace linked to a Tynn project has its config synced again, so one with no token
 *    yet gets it now (one that already carries a token is not minted again).
 *  - GENIE'S MCP SERVES (Tynn #1230): the config names its endpoint, so when the server comes up after this began, every
 *    workspace's config is written then. It used to stay failed until Genie was restarted.
 *  - GENIE MAY WRITE AFTER ALL (Tynn #1231): a workspace nothing was written into, because it was not trusted or its trust
 *    could not be read, is written the moment that ends (agent-files-trust.ts). It used to wait for the next start too.
 *  - AN EARLIER GENIE'S STOP HOOK: looked for once at the start in every workspace Genie has, also one it writes nothing into now.
 * A failure is said, by workspace, and never stops the others; the config is tried again by itself (`configAgain`).
 */
import type { FilesPart } from '../core/agent-files-health.js';

/** After a config that was not written: this long until the next try, then until the one after it, and so on; the last from then on. */
export const CONFIG_AGAIN_MS: readonly number[] = [15_000, 60_000, 120_000, 300_000];
/** The files that hold Genie's entry, by their target's id. */
const ENTRIES = new Set(['claude', 'cursor', 'codex']);
export interface NotWritten { readonly file: string; readonly why: string }

/**
 * TRIED AGAIN BY ITSELF: a file another program has open, or a person made read-only, is written once it can be. `heard` is told of
 * every config that ran, whoever asked for it.
 */
export function configAgain(ports: { write(path: string): Promise<unknown>; there(path: string): boolean; /** What `notWritten` says of it is another now. */ changed(path: string): void }): {
    heard(path: string, results: readonly { id: string; ok: boolean; label: string; error?: string }[]): void; notWritten(path: string): readonly NotWritten[]; stop(): void;
} {
    const open = new Map<string, { tries: number; timer: NodeJS.Timeout; not: readonly NotWritten[] }>();
    let stopped = false;
    const next = (path: string, tries: number, not: readonly NotWritten[]): void => {
        const timer = setTimeout(() => {
            if (stopped || !ports.there(path)) { open.delete(path); return; }
            // A run that is heard of has set the next one itself.
            void ports.write(path).catch(() => undefined).finally(() => { if (!stopped && open.get(path)?.timer === timer) next(path, tries + 1, not); });
        }, CONFIG_AGAIN_MS[Math.min(tries, CONFIG_AGAIN_MS.length - 1)]);
        timer.unref();
        open.set(path, { tries, timer, not });
    };
    return {
        heard: (path, results) => {
            if (stopped) return;
            const before = open.get(path), failed = results.filter((r) => !r.ok);
            clearTimeout(before?.timer);
            const not = failed.filter((r) => ENTRIES.has(r.id)).map((r) => ({ file: r.label, why: r.error ?? '' }));
            if (failed.length === 0) open.delete(path); else next(path, before === undefined ? 0 : before.tries + 1, not);
            if (JSON.stringify(not) !== JSON.stringify(before?.not ?? [])) ports.changed(path);
        },
        notWritten: (path) => open.get(path)?.not ?? [],
        stop: () => { stopped = true; for (const { timer } of open.values()) clearTimeout(timer); open.clear(); },
    };
}

export interface WorkspaceFilesSyncPorts {
    workspaces(): readonly { id: string; path: string }[];
    /** Those too that are asleep. */
    everyWorkspace(): readonly { id: string; path: string }[];
    removeEarlierHook(path: string): Promise<boolean>;
    onWorkspacesChanged(listener: () => void): () => void;
    tynnSignedIn(): boolean;
    onTynnChanged(listener: () => void): () => void;
    /** Genie's MCP server serves now, and did not when this began. */
    onMcpServing(listener: () => void): () => void;
    /** Genie may write now the parts it did not write into a workspace: trusted, or its trust read at last. */
    onMayWrite(listener: (workspaceId: string, parts: readonly FilesPart[]) => void): () => void;
    tynnProject(workspaceId: string): string | null;
    syncAgentDocs(path: string): Promise<unknown>;
    syncConfig(path: string): Promise<readonly { ok: boolean; label: string; error?: string | null }[]>;
    log(line: string): void;
}

export function syncWorkspaceFiles(ports: WorkspaceFilesSyncPorts): () => void {
    const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
    const docs = (w: { id: string; path: string }) => {
        void ports.syncAgentDocs(w.path).catch((error: unknown) => { ports.log(`[workspace-files] ${w.id} protocol: ${message(error)}`); });
    };
    const config = (w: { id: string; path: string }) => {
        void ports.syncConfig(w.path).then(
            (results) => { for (const r of results) if (!r.ok) ports.log(`[workspace-files] ${w.id} ${r.label}: ${r.error ?? 'failed'}`); },
            (error: unknown) => { ports.log(`[workspace-files] ${w.id}: ${message(error)}`); },
        );
    };
    for (const w of ports.everyWorkspace()) void ports.removeEarlierHook(w.path).catch((error: unknown) => { ports.log(`[workspace-files] ${w.id} Stop hook: ${message(error)}`); });
    const synced = new Set<string>();
    const syncNew = () => {
        for (const w of ports.workspaces()) {
            if (synced.has(w.path)) continue;
            synced.add(w.path);
            docs(w);
            config(w);
        }
    };
    syncNew();
    const offRegistry = ports.onWorkspacesChanged(syncNew);
    const offTynn = ports.onTynnChanged(() => {
        for (const w of ports.workspaces()) docs(w);
        if (!ports.tynnSignedIn()) return;
        for (const w of ports.workspaces()) if (ports.tynnProject(w.id) !== null) config(w);
    });
    const offMcp = ports.onMcpServing(() => { for (const w of ports.workspaces()) config(w); });
    const offMay = ports.onMayWrite((id, parts) => {
        for (const w of ports.workspaces()) {
            if (w.id !== id) continue;
            if (parts.includes('docs')) docs(w);
            if (parts.includes('config')) config(w);
        }
    });
    return () => { offRegistry(); offTynn(); offMcp(); offMay(); };
}
