/** What a row reads of host.json to tell one host from another. */
export interface HostRun { readonly pid: number; readonly startedAt: number }
type Read = { readonly pid?: number; readonly startedAt?: number } | null | undefined;
export function sameHost(a: Read, b: Read): boolean;
export function newHostSince<T extends Read>(before: Read, now: T, isAlive: (pid: number) => boolean): (T & HostRun) | null;
