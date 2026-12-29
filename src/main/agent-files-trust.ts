import { parseTrustBook, type TrustBook } from '../core/envelope-sites.js';
import type { AgentFilesHealth, FilesHold, FilesPart, SyncSource } from '../core/agent-files-health.js';
import { nodeEnvelopeFs, type WorkspaceRef } from './envelope-sites-host.js';
import { ownTrust, trustRetryDelayMs, type OwnTrust, type TrustApi } from './hosting-trust.js';
import { MISSING_RECHECK_MS } from './missing-workspaces.js';
import { readJson } from './store.js';

/**
 * WHETHER GENIE MAY WRITE A WORKSPACE'S AGENT FILES NOW, WHY NOT, AND WHEN IT MAY AFTER ALL (Tynn #1231). The verdict is trust's
 * own (hosting-trust.ts `mayWriteInto`), read at each write as before: nothing here says yes for it. What is new is what
 * follows a no: it is recorded for the workspace's Settings with its reason, and the pass is told once the verdict moved, or
 * once a read that had failed succeeded. The second is a case of its own: a workspace the person trusted stays trusted while a
 * read fails, so no verdict moves when it can be read again.
 *
 * A FOLDER THAT IS NOT THERE IS A NO TOO (Tynn #1490): looked at before each part is written, and again until it is back; then the pass
 * is told. One that could not be looked at is not missing, and a hibernated workspace's is not looked at (missing-workspaces.ts).
 */
export type FilesTrustSource = Pick<TrustApi, 'mayWriteInto' | 'onVerdict' | 'onReadAgain'>;
export interface FilesTrustPorts {
    readonly workspaces: () => readonly WorkspaceRef[];
    readonly trust: FilesTrustSource;
    /** False: hosting did not start, and `trust` is `trustWithoutHosting`'s. */
    readonly hosting: boolean;
    readonly health: AgentFilesHealth;
    /** Whether a workspace's folder is there; a rejection: it could not be looked at. */
    readonly folderThere: (path: string) => Promise<boolean>;
    /** How long until a folder that was not there is looked at again. Absent = as the Dashboard does. */
    readonly againMs?: number;
    /** How long after trust speaks the pass is told: whoever gave the trust writes the files too, and goes first. Absent = 250. */
    readonly settleMs?: number;
}
export interface FilesTrust {
    /** Asked before each of the two parts is written. Never throws: what could not be read is a no with its reason. */
    may(folder: string, part: FilesPart, source?: SyncSource): Promise<boolean>;
    /** What Genie did not write into a workspace may be written now: `parts`, and no other (one asked for while the trust came was written then). */
    onMayWrite(listener: (workspaceId: string, parts: readonly FilesPart[]) => void): () => void;
    close(): void;
}

/** A write that was let through is under way for up to this many settle times: its other part follows the first. */
const UNDER_WAY = 20;

export function filesTrust(ports: FilesTrustPorts): FilesTrust {
    const { health, trust } = ports;
    const settleMs = ports.settleMs ?? 250;
    const listeners = new Set<(workspaceId: string, parts: readonly FilesPart[]) => void>();
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const asking = new Map<string, number>();
    const lastYes = new Map<string, number>();
    const againMs = ports.againMs ?? MISSING_RECHECK_MS;
    let closed = false;
    const gone = async (w: WorkspaceRef): Promise<boolean> => !w.asleep && !(await ports.folderThere(w.path).catch(() => true));
    const look = (id: string, after: number): void => {
        if (closed || timers.has(id)) return;
        const timer = setTimeout(async () => {
            const workspace = ports.workspaces().find((w) => w.id === id), folder = workspace?.path;
            const missing = workspace !== undefined && health.holds(workspace.path) === 'missing' && await gone(workspace);
            timers.delete(id);
            if (missing) { look(id, againMs); return; }
            if (closed || folder === undefined || health.holds(folder) === null) return;
            const quietFor = Date.now() - (lastYes.get(folder) ?? 0);
            if ((asking.get(folder) ?? 0) > 0) { look(id, settleMs); return; }
            if (quietFor < settleMs * UNDER_WAY) { look(id, settleMs * UNDER_WAY - quietFor); return; }
            const parts = health.heldParts(folder);
            for (const listener of [...listeners]) listener(id, parts);
        }, after);
        timer.unref?.();
        timers.set(id, timer);
    };
    const offs = [trust.onVerdict((id) => look(id, settleMs)), trust.onReadAgain?.((id) => look(id, settleMs)) ?? (() => {})];
    const verdict = async (workspace: WorkspaceRef): Promise<FilesHold | null> => {
        if (await gone(workspace)) return 'missing';
        try {
            if (await trust.mayWriteInto(workspace.path)) return null;
            if (ports.workspaces().find((w) => w.id === workspace.id)?.asleep) return 'asleep';
            return ports.hosting ? 'untrusted' : 'no-hosting';
        } catch {
            return ports.hosting ? 'unread' : 'no-hosting';
        }
    };
    return {
        may: async (folder, part, source = 'start') => {
            const workspace = ports.workspaces().find((w) => w.path === folder);
            // A folder that is no workspace is not trust's: it says so itself.
            if (!workspace) return trust.mayWriteInto(folder);
            asking.set(folder, (asking.get(folder) ?? 0) + 1);
            try {
                const why = await verdict(workspace);
                if (why === null) lastYes.set(folder, Date.now());
                health.hold(folder, part, why, Date.now(), source);
                if (why === 'missing') look(workspace.id, againMs);
                return why === null;
            } finally {
                asking.set(folder, asking.get(folder)! - 1);
            }
        },
        onMayWrite: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
        close: () => {
            closed = true;
            for (const off of offs) off();
            for (const timer of timers.values()) clearTimeout(timer);
            timers.clear();
            listeners.clear();
        },
    };
}

/**
 * TRUST WHEN HOSTING DID NOT START (Tynn #1231). The record of the person's yeses is hosting's, and with no hosting nothing
 * read it. It is read here by itself, tried again until it can be, and never written, moved or made: a record that is
 * missing or cannot be believed is not a yes. Then the same verdict as ever (`ownTrust`), for the agent files alone; nobody
 * can trust a workspace through it.
 */
export function trustWithoutHosting(input: { readonly recordFile: string; readonly workspaces: () => readonly WorkspaceRef[]; readonly retryMs?: (failures: number) => number; readonly everyMs?: number; readonly watchFolders?: boolean }):
    { readonly trust: FilesTrustSource; workspacesChanged(): void; close(): Promise<void> } {
    const verdictListeners = new Set<(workspaceId: string) => void>();
    const readListeners = new Set<(workspaceId: string) => void>();
    let own: OwnTrust | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;
    let failures = 0;
    const refuse = async (): Promise<never> => { throw new Error('workspace trust is not ready'); };
    const open = async (): Promise<void> => {
        const book: TrustBook | null = await readJson<unknown>(input.recordFile, null).then(parseTrustBook, () => null);
        if (closed) return;
        if (book === null) {
            timer = setTimeout(() => { void open(); }, (input.retryMs ?? trustRetryDelayMs)(++failures));
            timer.unref?.();
            return;
        }
        own = ownTrust({
            workspaces: input.workspaces,
            envelopeSites: { trustRecord: () => book, recordWorkspace: refuse, forgetWorkspaceTrust: refuse, approveSites: refuse },
            readText: nodeEnvelopeFs().readText,
            everyMs: input.everyMs, watchFolders: input.watchFolders, retryMs: input.retryMs,
        });
        own.api.onVerdict((id) => { for (const l of [...verdictListeners]) l(id); });
        own.api.onReadAgain?.((id) => { for (const l of [...readListeners]) l(id); });
    };
    void open();
    return {
        trust: {
            mayWriteInto: async (folder) => (own ? own.api.mayWriteInto(folder) : !input.workspaces().some((w) => w.path === folder)),
            onVerdict: (listener) => { verdictListeners.add(listener); return () => { verdictListeners.delete(listener); }; },
            onReadAgain: (listener) => { readListeners.add(listener); return () => { readListeners.delete(listener); }; },
        },
        workspacesChanged: () => { own?.workspacesChanged(); },
        close: async () => { closed = true; if (timer) clearTimeout(timer); await own?.close(); },
    };
}
