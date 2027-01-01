export interface WalkKit { press(selector: string): Promise<void>; has(selector: string): Promise<boolean>; until(selector: string, ms?: number): Promise<void>; escape(): Promise<void> }
export interface WalkPage {
    readonly id: string;
    readonly route: string;
    readonly ready: string;
    readonly only?: string;
    readonly see?: string;
    readonly once?: (kit: WalkKit) => Promise<void>;
    readonly open?: (kit: WalkKit) => Promise<void>;
    readonly close?: (kit: WalkKit) => Promise<void>;
}
export const PAGES: readonly WalkPage[];
export const NO_PAGE: Readonly<Record<string, string>>;
export const WIDTHS: readonly (readonly [number, number])[];
export const LOOKS: readonly string[];
