import type { AgentId } from './identity.js';
import type { ProviderWithChats } from './provider-chat.js';
import type { ThreadStore } from './thread-store.js';

/** Stubs (Tynn #1251, part 2): nothing is put back, as today. */
export const SETTLE_MS = 120_000;
export async function putBackMissed(_store: ThreadStore, _agentId: AgentId, _chat: { readonly provider: ProviderWithChats; readonly threadId: string; readonly file: string }, _now?: number): Promise<{ readonly rows: number; readonly cut: boolean } | null> { return { rows: 0, cut: false }; }
