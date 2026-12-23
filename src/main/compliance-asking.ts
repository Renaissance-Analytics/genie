import type { AttentionStore } from './attention-store.js';
import type { ComplianceHost } from './compliance-host.js';

/** What "Which obligations apply" does with what it found (Tynn #515). A stand-in: it saves nothing and asks nobody yet. */
export interface AskingFor {
    readonly id: string;
    readonly name: string;
}

export interface ComplianceAskingPorts {
    readonly compliance: Pick<ComplianceHost, 'scope' | 'fill' | 'answer'>;
    readonly folderOf: (workspaceId: string) => string | null;
    readonly attention: Pick<AttentionStore, 'ask' | 'asked' | 'pending' | 'withdraw' | 'onLeave'>;
    /** Mail to the agent, when an answer could not be written. */
    readonly tell: (agentId: string, text: string) => Promise<void>;
    /** Null keeps the cards for this run only. */
    readonly file: string | null;
    readonly log?: (line: string) => void;
}

export class ComplianceAsking {
    constructor(_ports: ComplianceAskingPorts) { /* nothing listens yet */ }
    async refusal(_workspaceId: string): Promise<string | null> { return null; }
    async save(_workspaceId: string, _given: unknown, _agent: AskingFor): Promise<string> { return 'Nothing is done with it yet.'; }
    async resume(): Promise<void> { /* nothing is kept yet */ }
}
