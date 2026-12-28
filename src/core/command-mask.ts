import type { EnvValues } from './secret-scan.js';

export const HIDDEN = '[hidden]';

/** A command line to show (Tynn #1439). */
export function maskCommand(line: string, _env: EnvValues = []): string {
    return line;
}
