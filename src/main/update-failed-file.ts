import type { UpdateFailedSource } from '../core/update-failed.js';

export function updateFailedFile(_home: string, _running: string, _log: (line: string) => void): UpdateFailedSource {
    return { read: () => null, clear: () => {} };
}

export function updateLogToOpen(_named: string, _logsDir: string, own: string): string {
    return own;
}
