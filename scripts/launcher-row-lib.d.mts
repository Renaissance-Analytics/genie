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
export function providerStarts<T extends SeenProcess>(seen: Iterable<T>, hostPids: ReadonlySet<number>): { providers: T[]; identityReads: T[] };
