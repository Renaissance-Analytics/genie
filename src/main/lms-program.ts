import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { Lms } from './lmstudio-room.js';
import { execFileRunner, type RunOptions, type RunStreams } from './toolchain-runner.js';

/**
 * LM STUDIO'S OWN PROGRAM (Tynn #1610), which loads and unloads its models. It stands in the person's own folder of LM Studio,
 * where its installer puts it, and is started by its whole path: it is not on PATH everywhere, and a name alone could be another's.
 */
export interface LmsPorts {
    readonly home?: string;
    readonly platform?: NodeJS.Platform;
    readonly run?: (binary: string, args: readonly string[], options?: RunOptions) => Promise<{ readonly exitCode: number; readonly streams: RunStreams }>;
}

/** A question, or an unload. */
const SHORT_MS = 60_000;
/** A load reads the whole model from the disk. */
const LOAD_MS = 20 * 60_000;

const isFile = (path: string): boolean => { try { return statSync(path).isFile(); } catch { return false; } };

/** Its whole path, or `null` when it is not on this computer. */
export function lmsProgram(ports: LmsPorts = {}): string | null {
    const home = ports.home ?? homedir(), name = (ports.platform ?? process.platform) === 'win32' ? 'lms.exe' : 'lms';
    // LM Studio leaves this note when the person moved its folder.
    let moved = '';
    try { moved = readFileSync(join(home, '.lmstudio-home-pointer'), 'utf8').trim(); } catch { /* It was not moved. */ }
    return [...(isAbsolute(moved) ? [moved] : []), join(home, '.lmstudio')].map((folder) => join(folder, 'bin', name)).find(isFile) ?? null;
}

export function lmsHere(ports: LmsPorts = {}): Lms {
    const run = ports.run ?? execFileRunner;
    return async (args) => {
        const program = lmsProgram(ports);
        if (program === null) return { code: null, out: '', missing: true };
        try {
            const { exitCode, streams } = await run(program, args, { timeoutMs: args[0] === 'load' && !args.includes('--estimate-only') ? LOAD_MS : SHORT_MS });
            return { code: exitCode, out: streams.stdout + streams.stderr };
        } catch (error) {
            return { code: null, out: '', ...((error as NodeJS.ErrnoException).code === 'ENOENT' ? { missing: true as const } : {}) };
        }
    };
}
