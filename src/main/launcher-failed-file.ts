import type { UpdateFailedSource } from '../core/update-failed.js';

export function launcherFailedFile(_home: string, _build: string, _log: (line: string) => void): UpdateFailedSource & { close(): void } {
    return { read: () => null, clear: () => {}, onChange: () => () => {}, close: () => {} };
}
