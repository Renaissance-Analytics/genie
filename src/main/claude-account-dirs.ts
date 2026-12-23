import { lstatSync, mkdirSync, readdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { claudeAccounts, ClaudeSharedSessionsError, type ClaudeSharedSessionsRefusal } from '@particle-academy/prism-acp';

/**
 * A CLAUDE ACCOUNT'S DIRECTORY, MADE READY (Tynn #1011). Each account Genie adds signs in to a configuration directory of its
 * own (credentials stay apart), and that directory's `projects` is a link to ONE session store, the default home's `projects`,
 * so a thread resumes under whichever account is active.
 *
 * MEASURED before it was built (scripts/probes/claude-shared-store-probe.sh, Claude Code 2.1.330 on the Linux test VM, Azure jobs
 * 1121-173755-fb8c72 and 1121-174416-6e0d49): a thread started under directory A resumed under B with its history; B's requests
 * carried B's credential only; B's run opened nothing under A (strace, with positive controls); a directory with a real
 * `projects` of its own could not resume it. `--resume` reads only `projects/`.
 *
 * prism-acp owns the linking (0.46.0 `claudeAccounts.prepare(configDir, { sharedSessions: true })`): only `projects`, a junction
 * on Windows and a directory symlink elsewhere, never replacing, merging or reading anything, refusing with a typed code. Genie
 * makes the store and the directory's parent (prepare creates neither) and says each refusal in its own words.
 */

/** Every refusal prism-acp's `prepare` can give, with Genie's words for it. The words name no path. */
const REFUSAL_WORDS: Readonly<Record<ClaudeSharedSessionsRefusal, string>> = {
    realFolder: 'Chats are kept in one place on this computer, and this account\'s folder has some of its own. Genie leaves them as they are until nothing runs on this account.',
    linkedElsewhere: 'Chats are kept in one place on this computer, and this account\'s folder leads somewhere else. Genie leaves it as it is until nothing runs on this account.',
    occupied: 'Chats are kept in one place on this computer, and this account\'s folder cannot lead there: a file is in the way. Genie leaves it as it is.',
    unexpectedLink: 'This account\'s folder leads to the chats on this computer although it was meant not to, so Genie will not use it as it is.',
    storeMissing: 'The folder Claude Code keeps the chats on this computer in could not be found, so this account cannot be used yet.',
    storeInvalid: 'The chats on this computer are not in a place Genie can link to, so this account cannot be used.',
    configDirInvalid: 'The folder for this account could not be made ready (it is not a folder, or it is Claude Code\'s own default one).',
    linkFailed: 'The system refused to link this account\'s folder to the chats on this computer.',
};
export const SHARED_SESSIONS_REFUSALS = Object.keys(REFUSAL_WORDS) as readonly ClaudeSharedSessionsRefusal[];

export function sharedSessionsWords(code: ClaudeSharedSessionsRefusal): string {
    return REFUSAL_WORDS[code] ?? 'The folder for this account could not be made ready.';
}

export type PreparedAccountDir = { ok: true } | { ok: false; code: ClaudeSharedSessionsRefusal | 'unknown'; reason: string };

/** Make the account's directory ready, its history shared with `store`. Never throws: a refusal comes back with its words. */
export function prepareAccountDir(configDir: string, store: string): PreparedAccountDir {
    try {
        mkdirSync(store, { recursive: true });
        mkdirSync(dirname(configDir), { recursive: true });
        claudeAccounts.prepare(configDir, { sharedSessions: true, store });
        return { ok: true };
    } catch (error) {
        if (error instanceof ClaudeSharedSessionsError) return { ok: false, code: error.code, reason: sharedSessionsWords(error.code) };
        return { ok: false, code: 'unknown', reason: `The folder for this account could not be made ready: ${error instanceof Error ? error.message : String(error)}` };
    }
}

/**
 * WHETHER A FOLDER'S STATE STOPS A SIGN-IN IN IT (the review of #2139). The folder is made ready again before every sign-in,
 * so an account whose removal stopped half-way never signs in without its link to the machine's chats. One whose folder still
 * holds chats, or leads somewhere else, may sign in: it is joined to the machine's chats once nothing runs in it (Tynn #1244,
 * agent-chats.ts). Anything else (the link could not be made, the store is not there) stops the sign-in, in those words.
 */
export function signInFolderRefusal(prepared: PreparedAccountDir): string | null {
    if (prepared.ok || prepared.code === 'realFolder' || prepared.code === 'linkedElsewhere') return null;
    return prepared.reason;
}

/**
 * A small text file as UTF-8, `undefined` when there is none, `null` when it is there and cannot be read as that (Tynn #1189): one of
 * another encoding would be written back with its letters broken.
 */
export function readText(file: string): string | null | undefined {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file)); } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : null; }
}

/** Claude Code's own default for `cleanupPeriodDays` (code.claude.com settings reference). */
export const CLAUDE_CLEANUP_DEFAULT_DAYS = 30;

/** The default account's `cleanupPeriodDays`, read as that ONE key: nothing else in its settings is kept or copied. */
function defaultCleanupDays(defaultHome: string): number {
    try {
        const value = (JSON.parse(readFileSync(join(defaultHome, 'settings.json'), 'utf8')) as Record<string, unknown>)?.['cleanupPeriodDays'];
        return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : CLAUDE_CLEANUP_DEFAULT_DAYS;
    } catch {
        return CLAUDE_CLEANUP_DEFAULT_DAYS;
    }
}

/**
 * ONE CLEANUP PERIOD FOR A SHARED STORE (prism-acp 0.46.0's caveat). Claude Code deletes transcripts older than
 * `cleanupPeriodDays` under `projects/` whichever account is active, so with a shared store the SHORTEST setting among the
 * accounts prunes everyone's. Each directory Genie made carries the default account's value (Claude Code's 30 when it sets
 * none), in that directory's own `settings.json`, whose other keys are kept as they are.
 */
export function syncCleanupPeriod(configDir: string, defaultHome: string): void {
    const days = defaultCleanupDays(defaultHome);
    const file = join(configDir, 'settings.json');
    let current: Record<string, unknown> = {};
    const text = readText(file);
    if (text === null) return;
    // None yet: written fresh.
    if (text !== undefined) {
        let parsed: unknown;
        // A settings file that is not a JSON object is the person's to fix: never overwritten here.
        try { parsed = JSON.parse(text); } catch { return; }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
        current = parsed as Record<string, unknown>;
    }
    if (current['cleanupPeriodDays'] === days) return;
    writeFileSync(file, `${JSON.stringify({ ...current, cleanupPeriodDays: days }, null, 2)}\n`, { mode: 0o600 });
}

/** A directory Genie made for an account: `<accounts root>/<account id>`, nothing else. */
export const ACCOUNT_DIR = /^account_[0-9a-f]{32}$/;

const SET_ASIDE = /^(projects|sessions|archived_sessions)-own(?:-\d+)?$/;
/** What was set aside in an account's folder when it was joined to the machine's chats (Tynn #1244, agent-chats.ts), of one of its chat folders or of any. */
export function setAsideIn(configDir: string, name?: string): string[] {
    let entries: string[];
    try { entries = readdirSync(configDir); } catch { return []; }
    return entries.filter((entry) => { const found = SET_ASIDE.exec(entry); return found !== null && (name === undefined || found[1] === name); }).map((entry) => join(configDir, entry));
}
/** Whether chats of its own are among what was set aside: a folder, not a link to another place. */
export const keepsOwnChats = (configDir: string): boolean => setAsideIn(configDir).some((path) => lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true);

/** Remove a link as a link (a junction on Windows is removed with rmdir), never what it points to. */
export function removeLink(path: string): void {
    try { unlinkSync(path); } catch { rmdirSync(path); }
}

/** Remove a tree by lstat alone: a link is removed as a link and never followed; no file's contents are read. */
export function removeTree(path: string): void {
    for (const name of readdirSync(path)) {
        const entry = join(path, name);
        const st = lstatSync(entry);
        if (st.isSymbolicLink()) removeLink(entry);
        else if (st.isDirectory()) removeTree(entry);
        else unlinkSync(entry);
    }
    rmdirSync(path);
}

/**
 * REMOVE THE DIRECTORY GENIE MADE FOR AN ACCOUNT (Tynn #1011, "Sign out and remove"), after Claude Code has signed it out.
 * Its `projects` is a LINK to everyone's shared conversations: it is removed as a link and never followed, so nobody's
 * history goes with it (a recursive delete that followed it would empty the shared store: the junction trap). Only a
 * directory Genie made (`<accounts root>/account_<id>`) is ever touched; one that kept its OWN history (a real `projects`,
 * or one set aside in it) is not removed, since those chats are the person's. No file's contents are read.
 */
export function removeAccountDir(configDir: string, accountsRoot: string): { ok: true } | { ok: false; reason: string; partial?: boolean } {
    const dir = resolve(configDir);
    if (dirname(dir) !== resolve(accountsRoot) || !ACCOUNT_DIR.test(basename(dir))) {
        return { ok: false, reason: 'That is not a folder Genie made for an account, so Genie leaves it as it is.' };
    }
    try {
        const st = lstatSync(dir, { throwIfNoEntry: false });
        if (!st) return { ok: true };
        if (st.isSymbolicLink() || !st.isDirectory()) return { ok: false, reason: 'The account\'s folder is not a plain folder, so Genie leaves it as it is.' };
        const projects = lstatSync(join(dir, 'projects'), { throwIfNoEntry: false });
        if ((projects && !projects.isSymbolicLink()) || keepsOwnChats(dir)) {
            return { ok: false, reason: 'There are chats in this account\'s folder that are nowhere else, so it is left on disk for you to keep or delete.' };
        }
        removeTree(dir);
        return { ok: true };
    } catch (error) {
        // `partial`: started and not finished (a file in use, on Windows). The same removal can finish it later, so whoever
        // asked keeps the account until it has (never a forgotten account with half a folder nobody will come back for).
        return { ok: false, partial: true, reason: `The account's folder could not be removed completely: ${error instanceof Error ? error.message : String(error)}` };
    }
}
