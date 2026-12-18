export interface ProcessRow { pid: number; ppid: number; created: number; name: string; cmd: string }
export interface EndPorts {
    table(): Promise<ProcessRow[]>;
    taskkillTree(pid: number): { status: number | null; out: string; err: string; ms: number };
    kill(pid: number): void;
    alive(pid: number): boolean;
    sleep(ms: number): Promise<void>;
    now(): number;
    log(line: string): void;
}
export interface EndResult { ok: boolean; left: ProcessRow[]; ended: number; ms: number; words: string }
export function parseProcessTable(text: string): ProcessRow[];
export const TABLE_END: string;
export const TABLE_SCRIPT: string;
export function tableScript(pids?: readonly number[] | null): string;
export function parseProcessRead(text: string, opts: { whole: boolean }): { ok: boolean; rows: ProcessRow[]; error: string | null };
/** A pid, or the process the run saw: its pid and the creation time it had then (null: it had gone when first seen). */
export type Root = number | { pid: number | null | undefined; created?: number | null };
export function treeOf(rows: readonly ProcessRow[], roots: readonly Root[], since: number): Map<number, ProcessRow>;
export function endOwnTree(input: { roots: ReadonlyArray<{ pid: number | null | undefined; created?: number | null; what: string }>; treeRoot?: Root | null; since: number; boundMs?: number; ports: EndPorts }): Promise<EndResult>;
export function endOwnRun(input: { app?: { pid?: number; created?: number | null } | null; hostPid?: Root | null; others?: readonly Root[]; since: number; boundMs?: number; log?: (line: string) => void }): Promise<EndResult>;
