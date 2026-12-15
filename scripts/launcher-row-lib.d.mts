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
