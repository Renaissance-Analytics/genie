export function lineFreeAt(now: number, busyUntil: number, bytes: number, rate: number): number;
export interface SlowConnection { host: string; bytes: number; slowed: boolean; seconds: number; open: boolean }
export function startSlowDownloads(): Promise<{ port: number; url: string; setRate(bytesPerSecond: number): void; log(): SlowConnection[]; close(): Promise<void> }>;
