/** Stubs (Tynn #1251): every lock is held, as today. */
export type LockHeldWhy = 'alive' | 'shared' | 'unknown';
export type LockVerdict = { readonly state: 'free' } | { readonly state: 'gone'; readonly entry: string | null; readonly why: string }
    | { readonly state: 'held'; readonly why: LockHeldWhy; readonly entry: string | null; readonly pid: number | null; readonly takenAt: number | null };
export interface LockHere {
    readonly platform: NodeJS.Platform; readonly boot: string | null; readonly bootedAt: number | null; readonly processes: string | null; readonly local: boolean;
    pidIsDead(pid: number): boolean;
}
export const BOOT_DRIFT_MS = 0;
export async function onOwnDisk(_dir: string, _platform?: NodeJS.Platform): Promise<boolean> { return true; }
export async function lockHere(_dir: string): Promise<LockHere> { return { platform: process.platform, boot: '', bootedAt: Date.now(), processes: '', local: true, pidIsDead: () => false }; }
export function windowsBootOf(_id: string): number | null { return null; }
export async function judgeLock(_path: string, _here: LockHere): Promise<LockVerdict> { return { state: 'held', why: 'unknown', entry: null, pid: null, takenAt: null }; }
export async function setLockAside(_path: string, _entry: string | null, _here: LockHere): Promise<boolean> { return false; }
