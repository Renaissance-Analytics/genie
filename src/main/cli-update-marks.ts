import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renameOverSync } from '../core/atomic-rename.js';

/**
 * WHICH AGENT CLIs ARE BEING REPLACED (Tynn #1153): `runtime/cli-updates.json`, a provider in it from before its installer
 * runs until the CLI was checked and runs. A host that is killed, or a machine that goes down, in between leaves the provider
 * there, and the next start checks it first and repairs it when it does not run.
 */
export const CLI_UPDATE_MARKS_FILE = 'cli-updates.json';

export function readCliUpdateMarks(runtime: string): readonly string[] {
    try {
        const raw: unknown = JSON.parse(readFileSync(join(runtime, CLI_UPDATE_MARKS_FILE), 'utf8'));
        return Array.isArray(raw) ? raw.filter((p): p is string => typeof p === 'string') : [];
    } catch { return []; }
}

export function writeCliUpdateMark(runtime: string, provider: string, on: boolean): void {
    const file = join(runtime, CLI_UPDATE_MARKS_FILE);
    const others = readCliUpdateMarks(runtime).filter((p) => p !== provider);
    const next = on ? [...others, provider] : others;
    if (next.length === 0) { rmSync(file, { force: true }); return; }
    const part = `${file}.${process.pid}.part`;
    writeFileSync(part, JSON.stringify(next));
    renameOverSync(part, file);
}
