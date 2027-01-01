// Types for the parts of launcher-row-lib.mjs a TypeScript test imports (the tray panel's pixels, Tynn #788).
export interface Frame { w: number; h: number; px: Buffer }
export interface Bounds { x: number; y: number; w: number; h: number }
export const PANEL_RGB: number[];
export function parsePpm(buf: Buffer): Frame | null;
export function edgePixels(img: Frame, rgb?: number[], tol?: number): { n: number; off: number; first: string | null };
export const PAD_RGB: number[];
export function padEdgePixels(img: Frame, rgb?: number[], tol?: number): { n: number; off: number; first: string | null };
export function panelBounds(img: Frame, rgb?: number[], tol?: number, share?: number): Bounds | null;
export function pngOf(img: Frame): Buffer;
// The desktop kept quiet while a window is measured (beta.68's gate; test/launcher-quiet-desktop.test.ts).
export function omarchyShellEnv(base?: Record<string, string | undefined>, exists?: (path: string) => boolean, uid?: number): Record<string, string | undefined> | null;
export function notifierState(text: string): { toasts: number; dnd: boolean } | null;
export function firstRunPending(argvs: string[][]): boolean;
export interface JudgedFrame { off: number; n: number; toasts: number | null }
export function badFramesCause(frames: (JudgedFrame | null)[], limit: number): { bad: number; underToasts: number; withoutToasts: number; rewatch: boolean };
// Agents' providers apart from the hosts' own Codex identity reads (beta.68 gate 1217-093159-cf9bd4; test/launcher-row-provider-starts.test.ts).
export interface SeenProcess { pid: number; ppid: number; key: string; cmd?: string; at?: string }
export function providerStarts<T extends SeenProcess>(seen: Iterable<T>, hostPids: ReadonlySet<number>, known?: ReadonlySet<string>): { providers: T[]; identityReads: T[] };
export function hostsSince(host: number, log: string, at: number): Set<number>;
// Every host that booted, by its own line in lifecycle.log, also one that never served (Tynn #1272).
export function hostBootPids(log: string, at?: number): Set<number>;
// The spawn hosts genie-host names in its log: one of them runs an identity read made once they are up (Tynn #1153).
export function spawnHostPids(log: string): Set<number>;
// The process table, read fresh, a failed read said as one; the pids a run learned, as the processes they were (beta.68 gate,
// Windows version-skew; test/launcher-row-process-reads.test.ts).
export interface ProcessRead { ok: boolean; rows: Array<{ pid: number; ppid: number; created: number; name: string; cmd: string }>; error: string | null; tries: number }
export function readWithRetries(readOnce: () => Omit<ProcessRead, 'tries'> | ProcessRead, opts?: { tries?: number; pause?: number; log?: (line: string) => void; wait?: (ms: number) => void; what?: string }): ProcessRead;
export function readProcesses(pids?: readonly number[] | null): ProcessRead;
export function providerUnderHost(read: Pick<ProcessRead, 'ok' | 'rows' | 'error'> & { tries?: number }, pid: number | null, host: number): { ok: boolean; why: string };
export function identityOf(pid: number): number | null | undefined;
export class OwnPids implements Iterable<number> {
    constructor(identify?: (pid: number) => number | null | undefined);
    add(pid: number, created?: number | null): this;
    again(pid: number): this;
    has(pid: number): boolean;
    created(pid: number): number | null | undefined;
    gone(pid: number, isAlive?: (pid: number) => boolean): boolean;
    get size(): number;
    [Symbol.iterator](): Iterator<number>;
    roots(): Array<{ pid: number; created: number | null | undefined }>;
}
export function restoredStream(before: { size: number } | null, x: { running: boolean | null; pids: number[]; max: number; size: number } | null, seen: { pid: number; created: number | null | undefined }, identityNow: (pid: number) => number | null | undefined): { ok: boolean; why: string };
// The launcher's question has the keyboard, or no key is pressed (Tynn #1602; test/tray-question-front-1602.test.ts).
export interface FrontWindow { title: string; process: string; pid: number }
export function questionInFront(front: FrontWindow | null | undefined, pid: number | null): boolean;
