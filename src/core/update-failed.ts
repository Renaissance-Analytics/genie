import { compareVersions } from './host-version.js';
import { compareTrackBuilds } from './protocol-version.js';

/**
 * AN UPDATE THAT WAS NOT INSTALLED (Tynn #1361): kept on this machine, and said in its window until the person puts it away or
 * the update is in. It was cleared as soon as one window had been told, so closing that window lost it.
 */
export interface UpdateFailedRecord {
    /** Epoch ms; it names this failure. */
    readonly at: number;
    readonly reason: string;
    /** Where the log of what installed it is. */
    readonly log: string;
    /** The version that was to be installed, and the one that ran then. A record of an older build has neither. */
    readonly to?: string | null;
    readonly from?: string | null;
    /** The launcher's update: its Updates window shows it too, and the notice opens that. */
    readonly launcher?: true;
    /** The window's part alone was updated (Tynn #1364): `to` and `from` are its builds, so the window says whether it is in. */
    readonly window?: true;
    /** Everything had been stopped for it (Tynn #1146), so the host after it started it again. */
    readonly stopped?: true;
    /** Who of them runs again, in words, as it is now. */
    readonly back?: string;
}

/** Where a failed update is kept, and cleared by the person's Dismiss. The updater's file is one; another installer is one more. */
export interface UpdateFailedSource {
    /** The latest failure still to be said, read each time it is asked. Never throws. */
    read(): UpdateFailedRecord | null;
    /** Throws, in words, when it could not be cleared. */
    clear(): void | Promise<void>;
    /** Told when it may have changed while this host runs. Absent = it is only read as a window connects. */
    onChange?(listener: () => void): () => void;
}

/** `source`, whose update that stopped everything says with it who runs again, and says it anew as that changes (Tynn #1146). */
export function withWhatCameBack(source: UpdateFailedSource, back: () => string | null, onBack: (listener: () => void) => void): UpdateFailedSource {
    return {
        read: () => {
            const record = source.read(), words = record?.stopped ? back() : null;
            return record === null || words === null ? record : { ...record, back: words };
        },
        clear: () => source.clear(),
        onChange: (listener) => {
            let on = true;
            onBack(() => { if (on && source.read()?.stopped) listener(); });
            const off = source.onChange?.(listener);
            return () => { on = false; off?.(); };
        },
    };
}

const version = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

/** A record as it was written; null for anything else. */
export function updateFailedOf(value: unknown): UpdateFailedRecord | null {
    if (typeof value !== 'object' || value === null) return null;
    const v = value as Record<string, unknown>;
    if (typeof v.at !== 'number' || !Number.isFinite(v.at) || typeof v.reason !== 'string' || typeof v.log !== 'string') return null;
    const to = version(v.to), from = version(v.from);
    return { at: v.at, reason: v.reason, log: v.log, ...(to === null ? {} : { to }), ...(from === null ? {} : { from }) };
}

/** Whether what runs now is that update, or a later one: then nothing is left to say. With no version known, never. */
export function updateIsIn(record: UpdateFailedRecord, running: string): boolean {
    if (record.to) return compareVersions(running, record.to) >= 0;
    return record.from ? compareVersions(running, record.from) > 0 : false;
}

/** The same for a window: it is Genie `version`, of the client build `client` (null when no launcher started it). */
export function updateIsInWindow(record: UpdateFailedRecord, version: string, client: string | null): boolean {
    if (!record.window) return updateIsIn(record, version);
    return client !== null && Boolean(record.to) && compareTrackBuilds(client, record.to!) >= 0;
}

const latest = (records: readonly (UpdateFailedRecord | null)[]): UpdateFailedRecord | null =>
    records.reduce<UpdateFailedRecord | null>((last, r) => (r !== null && (last === null || r.at > last.at) ? r : last), null);

/**
 * The places a failed update is kept in (the updater's own record, the launcher's), as one: one notice, for the latest. Put
 * away is what was read: that update, in each place that tells of it. One to another version, or to none that is named, is
 * said next.
 */
export function latestFailed(sources: readonly UpdateFailedSource[]): UpdateFailedSource {
    return {
        read: () => latest(sources.map((s) => s.read())),
        clear: async () => {
            const kept = sources.map((s) => s.read()), shown = latest(kept);
            if (shown === null) return;
            for (const [i, r] of kept.entries()) if (r !== null && (r === shown || (r.to && r.to === shown.to))) await sources[i]!.clear();
        },
        onChange: (listener) => { const offs = sources.map((s) => s.onChange?.(listener)); return () => { for (const off of offs) off?.(); }; },
    };
}
