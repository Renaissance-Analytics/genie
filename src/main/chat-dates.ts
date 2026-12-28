import type { AgentRecord } from '../core/identity.js';

/** Stand-in: the tests come first (Tynn #1286). */
export const CHAT_DATE_OLD_MS = 6 * 3_600_000;
export const CHAT_DATE_LOOK_MS = 3 * 3_600_000;

export interface ChatDatesOptions {
    readonly store: () => string;
    readonly agents: () => readonly Pick<AgentRecord, 'provider' | 'threadId' | 'threadIds'>[];
    readonly retention: () => readonly string[];
    readonly log: (line: string) => void;
    readonly now?: () => number;
}

export function claudeRetentionFiles(_homes: readonly string[], _dir?: string): string[] { return []; }

export class ChatDates {
    constructor(_options: ChatDatesOptions) {}
    look(): Promise<void> { return Promise.resolve(); }
    before(_threadId: string): Promise<void> { return Promise.resolve(); }
}
