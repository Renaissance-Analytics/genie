/** Red: the shape only (Tynn #1245). */
export const PHP_CACHE_LIMITS = { bytes: 1024 ** 3, entries: 60_000 } as const;

export interface PhpCachePorts {
    readonly toolchainDir: string;
    readonly versions: () => readonly string[];
    readonly prepare?: () => void;
    readonly log?: (line: string) => void;
    readonly limits?: { readonly bytes: number; readonly entries: number };
    readonly rename?: (from: string, to: string) => void;
    readonly mkdir?: (path: string) => void;
    readonly remove?: (path: string) => Promise<void>;
    readonly sleep?: (ms: number) => Promise<void>;
}

export class PhpCacheKeeper {
    constructor(readonly ports: PhpCachePorts) {}
    async pass(): Promise<void> {}
    drop(_version: string): void {}
    async idle(): Promise<void> {}
}

export function keepPhpCache(_keeper: Pick<PhpCacheKeeper, 'pass'>, _timers?: { after(ms: number, run: () => void): void; every(ms: number, run: () => void): void }): void {}
