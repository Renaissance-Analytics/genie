/** What a row reads of host.json to tell one host from another. */
export interface HostRun { readonly pid: number; readonly startedAt: number }
type Read = { readonly pid?: number; readonly startedAt?: number } | null | undefined;
export function sameHost(a: Read, b: Read): boolean;
type Kept = { readonly state: string; readonly pid: number | null; readonly since: number };
export function newRunSince<T extends Kept>(before: { readonly since: number } | null | undefined, now: T | null | undefined): T | null;
export const WHICH_RUN: string;
export function newHostSince<T extends Read>(before: Read, now: T, isAlive: (pid: number) => boolean): (T & HostRun) | null;
