import type { SessionStore } from '@particle-academy/prism-harness';
import type { AgentId } from './identity.js';
import type { OlderAsk } from './older-chat.js';
import type { HistoryRow } from './thread-store.js';

/** THE CONVERSATION BEFORE THE LEDGER (Tynn #1252): nothing reads it yet (the red commit). */
export interface MessagesPage {
    readonly rows: readonly HistoryRow[];
    readonly before: number | null;
}

export async function readMessagesBefore(_store: SessionStore, _agentId: AgentId, _ask: OlderAsk, _options: { run?: string; scanBytes?: number } = {}): Promise<MessagesPage> {
    return { rows: [], before: null };
}
