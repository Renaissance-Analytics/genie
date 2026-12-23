import type { linkSync } from 'node:fs';
import type { AccountRecord } from '../core/accounts.js';
import type { AgentRecord } from '../core/identity.js';

/** Stub (Tynn #1244): nothing is joined, brought or looked for, as today. */
export type ChatProvider = 'claude' | 'codex';
export function joinChats(_configDir: string, _accountsRoot: string, _stores: Readonly<Record<string, string>>): void {}
export function chatIn(_provider: ChatProvider, _id: string, _root: string): string | null { return null; }
export function bringChat(_provider: ChatProvider, _id: string, _into: string, _places: readonly string[], _link?: typeof linkSync): 'there' | 'brought' | 'gone' { return 'gone'; }
export interface AgentChatsOptions {
    readonly places: (provider: ChatProvider) => { readonly store: string; readonly others: readonly string[] };
    readonly join: (account: AccountRecord, free: boolean) => void;
    readonly log: (line: string) => void;
}
export class AgentChats {
    constructor(_options: AgentChatsOptions) {}
    ready(_record: Pick<AgentRecord, 'provider' | 'threadId'>, _account: AccountRecord, _free: boolean): void {}
}
