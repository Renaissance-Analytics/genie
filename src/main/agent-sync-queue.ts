import type { AgentSyncView, SyncAnswer, SyncChoice, SyncedHere, SyncKey } from '../core/agent-sync-state.js';
import type { AgentRecord } from '../core/identity.js';
import type { TynnSessionPort } from './tynn-agent-token.js';

export interface SyncFile { read(): Promise<string | null>; write(text: string): Promise<void>; setAside(): Promise<void> }
export interface SyncBinding { readonly userId: string; readonly projectId: string; readonly remoteId: string }
export type SyncReason = 'start' | 'signed-in' | 'bound' | 'write' | 'retry';
export interface AgentSyncPorts {
    readonly file: SyncFile;
    agents(): readonly AgentRecord[];
    bindings(agent: AgentRecord): Promise<readonly SyncBinding[]>;
    purposeOf(agent: AgentRecord): Promise<string | null>;
    tynn(): TynnSessionPort | null;
    applyNarrower(agentId: string, settings: SyncedHere): Promise<void>;
    schedule(ms: number, run: () => void): () => void;
    newId(): string;
    log?(line: string): void;
    onView?(agentId: string): void;
}

/** Not built yet (Tynn #1005): the tests come first. */
export function agentSyncQueue(_ports: AgentSyncPorts) {
    return {
        async look(_reason: SyncReason): Promise<void> {},
        async settled(): Promise<void> {},
        view(_agentId: string): AgentSyncView | null { return null; },
        async resolve(_agent: AgentRecord, _key: SyncKey, _choice: SyncChoice, _seen: string, _apply: (settings: SyncedHere) => Promise<SyncAnswer>): Promise<SyncAnswer> { return { ok: false, reason: 'not built' }; },
        async startAnew(): Promise<SyncAnswer> { return { ok: false, reason: 'not built' }; },
    };
}
