import type { JsonObject, SessionStore } from '@particle-academy/prism-harness';
import type { AgentId } from './identity.js';
import type { NotSaved, SaveAnswer } from './not-saved.js';

/** Stubs (Tynn #1251): what cannot be written is dropped, as today. */
export const KEEP_ROWS = 0;
export interface LateRow { readonly message: JsonObject; readonly at: string }
export class UnsavedRows {
    readonly unsaved: number = 0;
    readonly state: NotSaved | null = null;
    bound(_options: { readonly keepRows?: number; readonly keepBytes?: number; readonly againMs?: number }): void {}
    listen(_listener: (state: NotSaved | null, lost: number) => void): void {}
    async add(_rows: readonly LateRow[], _error?: unknown): Promise<void> {}
    async flush(): Promise<boolean> { return false; }
}
export function unsavedRowsOf(_store: SessionStore, _agentId: AgentId): UnsavedRows { return new UnsavedRows(); }
export async function saveChatNow(_store: SessionStore, _agentId: AgentId, _startedAt: (pid: number) => Promise<number | null>): Promise<SaveAnswer> { return { ok: false, reason: '' }; }
