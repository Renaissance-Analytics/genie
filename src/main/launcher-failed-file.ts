import { readFileSync, statSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import { renameOverSync } from '../core/atomic-rename.js';
import { compareTrackBuilds, parseTrackBuild } from '../core/protocol-version.js';
import type { UpdateFailedRecord, UpdateFailedSource } from '../core/update-failed.js';

const FILE = 'host-update.json';
const CLIENT_FILE = 'client-update.json';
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
        record: { at: at ?? writtenAt(), reason: reason!, log: log?.trim() || join(home, 'logs', 'genie-host.log'), launcher: true, ...(to === null ? {} : { to }), ...(from === null ? {} : { from }), ...(own && Array.isArray(update.steps) && update.steps.includes('stopping') ? { stopped: true as const } : {}) },
        key: JSON.stringify(at === null ? [from, to, reason] : [from, to, at]),
    };
}

/** Why the window's update was taken back, by the launcher's code for it (native/launcher/src/updates.rs CLIENT_CLOSED). */
const CLIENT_WHY: Readonly<Record<string, string>> = {
    'closed-as-it-started': 'The new version closed right after it started, three times in a row.',
};
const CLIENT_MAX = 4096;
const isBuild = (v: unknown): v is string => typeof v === 'string' && v.length <= 40 && !v.includes('+') && v.trim() === v && parseTrackBuild(v) !== null;

/** What the launcher's file of the window's update says: two builds, when, and a code for why. Nothing else in it is taken. */
function clientFailureIn(value: unknown, home: string): Failure {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('it is no record of an update');
    const { from, to, at, why } = value as Record<string, unknown>;
    if (!isBuild(from) || !isBuild(to)) throw new Error('a version in it is none');
    if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) throw new Error('its time is none');
    if (typeof why !== 'string' || !Object.hasOwn(CLIENT_WHY, why)) throw new Error('its reason is none that is known');
    return {
        record: { at: at * 1000, reason: CLIENT_WHY[why]!, log: join(home, 'logs', 'genie-browser.log'), to, from, launcher: true, window: true },
        key: JSON.stringify([from, to, at * 1000]),
    };
}

/**
 * THE LAUNCHER'S OWN RECORDS OF ITS UPDATES (`<home>/runtime/host-update.json`, Tynn #1363; `client-update.json`, Tynn #1364) as
 * sources of failed updates, for a host the launcher started. They are only read: the launcher writes them, takes one away when
 * the update is asked again or is in, and holds its state in memory, so what was put away here is kept in a file of this host's
 * own, by failure (from, to, at), one for each. The reason is the launcher's, so its Updates row and Genie's notice say the same.
 */
export function launcherFailedFile(home: string, build: string, log: (line: string) => void): Closable {
    return kept(home, FILE, 'key', log, (text, file) => {
        const found = failureIn(JSON.parse(text), home, () => Math.round(statSync(file).mtimeMs));
        // That update, or a later one, is what runs: the launcher forgets it at its next start.
        return found?.record.to && compareTrackBuilds(build, found.record.to) >= 0 ? null : found;
    });
}

/** The window's: whether it is in is the window's to say (core/update-failed.ts `updateIsInWindow`), as this host runs on. */
export function launcherClientFailedFile(home: string, log: (line: string) => void): Closable {
    return kept(home, CLIENT_FILE, 'client', log, (text) => {
        if (text.length > CLIENT_MAX) throw new Error('it is too long');
        return clientFailureIn(JSON.parse(text), home);
    });
}

type Closable = UpdateFailedSource & { close(): void };

function kept(home: string, name: string, slot: 'key' | 'client', log: (line: string) => void, failureOf: (text: string, file: string) => Failure | null): Closable {
    const runtime = join(home, 'runtime'), file = join(runtime, name), putAway = join(runtime, PUT_AWAY);
    let logged = '', watcher: FSWatcher | null = null;
    const listeners = new Set<() => void>();
    const failure = (): Failure | null => {
        let text = '';
        try {
            text = readFileSync(file, 'utf8');
            const found = failureOf(text, file);
            logged = '';
            return found;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') { logged = ''; return null; }
            const line = `updater: ${file} could not be read (${words(error)}); it is read again when it changes`;
            if (logged !== text + line) log(line);
            logged = text + line;
            return null;
        }
    };
    /** What was put away, of each file: `key` for the host's update, `client` for the window's. Unread, a notice is said again rather than never. */
    const readAway = (): unknown => {
        try { return JSON.parse(readFileSync(putAway, 'utf8')); } catch { return null; }
    };
    const away = (): Record<string, unknown> => {
        const v = readAway();
        return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
    };
    return {
        read: () => { const found = failure(); return found === null || away()[slot] === found.key ? null : found.record; },
        clear: () => {
            const found = failure();
            if (found === null) return;
            writeFileSync(`${putAway}.tmp`, JSON.stringify({ ...away(), [slot]: found.key }));
            renameOverSync(`${putAway}.tmp`, putAway);
        },
        onChange: (listener) => {
            listeners.add(listener);
            try {
                watcher ??= watch(runtime, { persistent: false }, (_type, changed) => { if (changed === null || changed === name) for (const l of [...listeners]) l(); });
                watcher.on('error', (error) => { log(`updater: ${file} is not watched any more: ${words(error)}`); });
            } catch (error) { log(`updater: ${file} could not be watched: ${words(error)}`); }
            return () => { listeners.delete(listener); };
        },
        close: () => { watcher?.close(); watcher = null; listeners.clear(); },
    };
}
