import { readFileSync, renameSync, statSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import { compareTrackBuilds } from '../core/protocol-version.js';
import type { UpdateFailedRecord, UpdateFailedSource } from '../core/update-failed.js';

const FILE = 'host-update.json';
const PUT_AWAY = 'update-put-away.json';
/** The launcher's steps of an update that is not over (native/launcher/src/updates.rs IN_FLIGHT). */
const IN_FLIGHT: readonly string[] = ['draining', 'stopping', 'swapping', 'starting', 'rolling-back'];
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

interface Failure { readonly record: UpdateFailedRecord; readonly key: string }

/** What the launcher's file says; null = nothing failed. Throws, in words, for anything it does not write. */
function failureIn(value: unknown, home: string, writtenAt: () => number): Failure | null {
    const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
    if (!isObject(value)) throw new Error('it is no record of an update');
    const { hostUpdate, failed } = value;
    if (hostUpdate !== undefined && hostUpdate !== null && !isObject(hostUpdate)) throw new Error('its update is no record');
    const update = isObject(hostUpdate) ? hostUpdate : {};
    const text = (v: unknown, what: string): string | null => {
        if (v === undefined || v === null || v === '') return null;
        if (typeof v !== 'string') throw new Error(`its ${what} is no text`);
        return v;
    };
    const phase = text(update.phase, 'step'), why = text(failed, 'reason') ?? text(update.said, 'reason');
    if (phase !== null && IN_FLIGHT.includes(phase)) return null;
    const own = phase === 'failed' || phase === 'rolled-back';
    if (!own && phase !== null && phase !== 'done') throw new Error(`it names the step “${phase.slice(0, 40)}”`);
    // Refused before it began: the versions there, if any, are an earlier update's.
    if (!own && text(failed, 'reason') === null) return null;
    const from = own ? text(update.from, 'version') : null, to = own ? text(update.to, 'version') : null;
    const at = own && typeof update.at === 'number' && Number.isFinite(update.at) ? update.at * 1000 : null;
    // The launcher's sentence, and the log it ends with.
    const [reason, log] = (why ?? 'The update did not happen.').split(" The host's log: ");
    return {
        record: { at: at ?? writtenAt(), reason: reason!, log: log?.trim() || join(home, 'logs', 'genie-host.log'), launcher: true, ...(to === null ? {} : { to }), ...(from === null ? {} : { from }) },
        key: JSON.stringify(at === null ? [from, to, reason] : [from, to, at]),
    };
}

/**
 * THE LAUNCHER'S OWN RECORD OF THE HOST'S UPDATE (`<home>/runtime/host-update.json`, Tynn #1363) as a source of failed updates,
 * for a host the launcher started. It is only read: the launcher writes it, takes it away when the update is asked again or is
 * in, and holds its state in memory, so what was put away here is kept in a file of this host's own, by failure (from, to, at).
 * The reason is the launcher's sentence, so its Updates row and Genie's notice say the same.
 */
export function launcherFailedFile(home: string, build: string, log: (line: string) => void): UpdateFailedSource & { close(): void } {
    const runtime = join(home, 'runtime'), file = join(runtime, FILE), putAway = join(runtime, PUT_AWAY);
    let logged = '', watcher: FSWatcher | null = null;
    const listeners = new Set<() => void>();
    const failure = (): Failure | null => {
        let text = '';
        try {
            text = readFileSync(file, 'utf8');
            const found = failureIn(JSON.parse(text), home, () => Math.round(statSync(file).mtimeMs));
            logged = '';
            // That update, or a later one, is what runs: the launcher forgets it at its next start.
            return found?.record.to && compareTrackBuilds(build, found.record.to) >= 0 ? null : found;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') { logged = ''; return null; }
            const line = `updater: ${file} could not be read (${words(error)}); it is read again when it changes`;
            if (logged !== text + line) log(line);
            logged = text + line;
            return null;
        }
    };
    const seen = (key: string): boolean => {
        try { return (JSON.parse(readFileSync(putAway, 'utf8')) as { key?: unknown } | null)?.key === key; } catch { return false; }
    };
    return {
        read: () => { const found = failure(); return found === null || seen(found.key) ? null : found.record; },
        clear: () => {
            const found = failure();
            if (found === null) return;
            writeFileSync(`${putAway}.tmp`, JSON.stringify({ key: found.key }));
            renameSync(`${putAway}.tmp`, putAway);
        },
        onChange: (listener) => {
            listeners.add(listener);
            try {
                watcher ??= watch(runtime, { persistent: false }, (_type, name) => { if (name === null || name === FILE) for (const l of [...listeners]) l(); });
                watcher.on('error', (error) => { log(`updater: ${file} is not watched any more: ${words(error)}`); });
            } catch (error) { log(`updater: ${file} could not be watched: ${words(error)}`); }
            return () => { listeners.delete(listener); };
        },
        close: () => { watcher?.close(); watcher = null; listeners.clear(); },
    };
}

/** The window's own update, taken back by the launcher (Tynn #1364). */
export function launcherClientFailedFile(_home: string, _log: (line: string) => void): UpdateFailedSource & { close(): void } {
    return { read: () => null, clear: () => {}, close: () => {} };
}
