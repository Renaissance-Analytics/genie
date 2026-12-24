import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renameOverSync } from '../core/atomic-rename.js';
import { unsafeBatchArgument } from '../core/program-lookup.js';

/**
 * WHAT GENIE SETS WHEN IT STARTS CLAUDE CODE ITSELF (Tynn #1253): no co-author line and no "Generated with" line. Empty texts
 * take them away (`attribution`, code.claude.com/docs/en/settings-reference). Given with `--settings`, so it is for that one
 * session: it stands above the person's own files and is written to none of them. Codex has no such setting: its line follows
 * the ChatGPT workspace's own switch, so for Codex the protocol's words are what stands against it.
 *
 * Take Over's terminals carry it. An agent's session does not yet: prism-acp writes that launch's one `--settings` and has no
 * option for more keys (0.48.0 to 0.50.1), and refuses a second one.
 */
export const CLAUDE_LAUNCH_SETTINGS = { attribution: { commit: '', pr: '' } } as const;

/** The file those settings are in, in a folder of Genie's own; `null`, and said in the log, when it cannot be written. */
export function claudeLaunchSettingsFile(folder: string, log: (line: string) => void = () => {}): string | null {
    const file = join(folder, 'settings.json'), temporary = `${file}.${process.pid}.tmp`, text = JSON.stringify(CLAUDE_LAUNCH_SETTINGS);
    try {
        if (current(file) === text) return file;
        mkdirSync(folder, { recursive: true });
        writeFileSync(temporary, text, 'utf8');
        renameOverSync(temporary, file);
        return file;
    } catch (error) {
        try { rmSync(temporary, { force: true }); } catch { /* the first error is the one to say */ }
        log(`Claude Code starts without Genie's launch settings: ${error instanceof Error ? error.message : String(error)}`);
        return null;
    }
}

function current(file: string): string | null {
    try { return readFileSync(file, 'utf8'); } catch { return null; }
}

/**
 * The command with them. When it starts a batch file (or a bare name, which may be one), a path with a character Windows reads as
 * part of a command is left out: the terminal would refuse the whole start (core/program-lookup.ts `unsafeBatchArgument`), and the
 * protocol says the same in words. A program named by its whole path is given any path (Tynn #1303).
 */
export function withClaudeLaunchSettings(command: string, file: string | null): string {
    if (file === null || /["\r\n]/.test(file)) return command;
    const word = /^\s*(?:"([^"]*)"|(\S+))/.exec(command), program = word?.[1] ?? word?.[2] ?? '', maybeBatch = !/[\\/]/.test(program) || /\.(cmd|bat)$/i.test(program);
    return maybeBatch && unsafeBatchArgument('.cmd', [file]) !== null ? command : `${command} --settings "${file}"`;
}
