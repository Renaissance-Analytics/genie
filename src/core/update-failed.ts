/** An update that was not installed: why, and which one. */
export interface UpdateFailedRecord {
    /** Epoch ms; it names this failure. */
    readonly at: number;
    readonly reason: string;
    /** Where the log of what installed it is. */
    readonly log: string;
    /** The version that was to be installed, and the one that ran then. A record of an older build has neither. */
    readonly to?: string | null;
    readonly from?: string | null;
}

/** Where a failed update is kept, and cleared by the person's Dismiss. The updater's file is one; another installer is one more. */
export interface UpdateFailedSource {
    read(): UpdateFailedRecord | null;
    /** Throws, in words, when it could not be cleared. */
    clear(): void | Promise<void>;
}

export function updateFailedOf(_value: unknown): UpdateFailedRecord | null {
    return null;
}

export function updateIsIn(_record: UpdateFailedRecord, _running: string): boolean {
    return false;
}
