import { lstatSync } from 'node:fs';
import { dirname, extname, isAbsolute, resolve } from 'node:path';

/** The log a record names, when it is a log file in Genie's own folder of them; else Genie's own log. The path is read from a file. */
export function updateLogToOpen(named: string, logsDir: string, own: string): string {
    if (!isAbsolute(named) || extname(named).toLowerCase() !== '.log') return own;
    const file = resolve(named);
    if (dirname(file) !== resolve(logsDir)) return own;
    try { return lstatSync(file).isFile() ? file : own; } catch { return own; }
}
