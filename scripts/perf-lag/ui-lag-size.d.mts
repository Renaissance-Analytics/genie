export interface TerminalSize { cols: number; rows: number }
export const UI_LAG_SIZES: Record<'linux' | 'win32', { main: TerminalSize; takeover: TerminalSize; tile: Tile | null }>;
export interface Tile { at: number[]; size: number[] }
export const SPACER: string;
export function onScreen<T extends { workspace?: { name?: string } }>(clients: T[]): T[];
export function paneFor(seen: { pane: number[]; screen: number[]; cols: number; rows: number }, want: TerminalSize): { width: number; height: number };
export function placeStep(clients: Array<Tile & { pid: number; title: string }>, pid: number, want: Tile): { do: 'placed' | 'wait' | 'stop' | 'spacer' | 'again'; why: string };
