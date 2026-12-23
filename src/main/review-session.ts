import type { AccountRecord } from '../core/accounts.js';
import type { CliReading } from '../core/cli-readings.js';
import type { AgentRecord } from '../core/identity.js';
import type { SessionDriverFactory } from '../core/session.js';
import type { SweepIoAsync } from './leftover-sweep.js';
import { realDriverFor } from './session-host.js';

/** Shapes only: the session a review is done in (Tynn #514). It is launched as any agent is, and ends nothing. */
export interface ReviewExtras { readonly account?: AccountRecord | undefined; readonly serversOff?: readonly string[] }

export function reviewDriverFor(record: Pick<AgentRecord, 'provider' | 'model'>, cwd: string, _id: string, _extras: ReviewExtras = {}): SessionDriverFactory {
    return realDriverFor(record as AgentRecord, cwd, null)!;
}
export async function codexServersOf(_cwd: string, _home?: string): Promise<string[]> { return []; }

export interface ReviewSessionsPorts {
    readonly agent: (id: string) => AgentRecord | null;
    readonly agentsIn: (workspaceId: string) => readonly AgentRecord[];
    readonly folder: (workspaceId: string) => string | null;
    /** The workspace is trusted now. Asked again before each step. */
    readonly trusted: (workspaceId: string) => boolean;
    /** Why nothing starts on that provider just now, or null. */
    readonly blocked?: (provider: string) => string | null;
    readonly driver: (record: AgentRecord, cwd: string, id: string) => SessionDriverFactory | Promise<SessionDriverFactory>;
    /** Runs of a provider's CLI that an update of it waits for, and ends (core/cli-readings.ts). */
    readonly run?: <T>(provider: string, read: (reading: CliReading) => Promise<T>) => Promise<T>;
    /** The ids of the sessions under way; null keeps none. */
    readonly file: string | null;
    readonly platform?: string;
    readonly stepMs?: number;
    readonly processes?: SweepIoAsync;
    readonly log?: (line: string) => void;
}

export class ReviewSessions {
    readonly #ports: ReviewSessionsPorts;
    constructor(ports: ReviewSessionsPorts) { this.#ports = ports; }
    refusal(_agentId: string): string | null { return null; }
    async open(workspaceId: string, agentId: string, _signal?: AbortSignal): Promise<void> {
        const record = this.#ports.agent(agentId)!, cwd = this.#ports.folder(workspaceId)!;
        (await this.#ports.driver(record, cwd, 'x'))({ cwd, events: {} }).start();
    }
    async ask(_workspaceId: string, step: string): Promise<string> { return step; }
    async end(_workspaceId: string): Promise<void> { /* nothing yet */ }
    async endAll(): Promise<void> { /* nothing yet */ }
    async sweep(): Promise<void> { /* nothing yet */ }
}
