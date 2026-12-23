import type { ChatDetail } from '../core/chat-view.js';
import { NO_OLDER, type OlderAsk, type OlderPages, type OlderReply } from '../core/older-chat.js';
import type { TimedEvent } from '../core/stream-view.js';
import type { GenieBridge } from './bridge.js';

export type AskOlder = (agentId: string, ask: OlderAsk) => Promise<OlderReply>;

/** THE PAGES OF ONE CHAT BEFORE ITS LEDGER (Tynn #1252): none are asked for yet (the red commit). */
export class OlderChat {
    constructor(_ask: AskOlder) {}
    get pages(): OlderPages { return NO_OLDER; }
    sync(_agentId: string, _ledger: readonly TimedEvent[]): void {}
    load(): void {}
    retry(): void {}
}

export function needsOlder(_pages: OlderPages, _ledger: readonly TimedEvent[], _lines: number): boolean {
    return false;
}

export function useOlderChat(_bridge: GenieBridge | null, _detail: ChatDetail | null, _lines: number): { pages: OlderPages | undefined; retry: () => void } {
    return { pages: undefined, retry: () => {} };
}
