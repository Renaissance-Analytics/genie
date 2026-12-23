import { randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { ClaudeSharedSessionsRefusal } from '@particle-academy/prism-acp';
import type { AccountRecord } from '../core/accounts.js';
import { withOwnStores, withTrustedFolder } from '../core/codex-config.js';
import type { RemovedDir } from './claude-sign-ins.js';
import { readText, type PreparedAccountDir } from './claude-account-dirs.js';

/**
 * A CODEX ACCOUNT'S FOLDER, MADE READY (Tynn #1190). Each Codex account Genie adds runs in a CODEX_HOME of its own: its sign-in, its
 * settings and its database are its own. Only the conversations are shared: `sessions` and `archived_sessions` in it are links to the
 * main account's, so a conversation goes on under whichever account is active.
 *
 * MEASURED before it was built (Codex 0.179.0 and 0.180.0, stand-in API, Linux and Windows): with both linked a conversation goes on
 * from either account with all its turns, archived and brought back from either included. With only `sessions` linked, an account that
 * archives a conversation of the main one takes the file away from it: BOTH are linked, or the account is not made. A name given to a
 * conversation is in each account's own database, so it shows only in the account that gave it.
 */
export const CODEX_SHARED = ['sessions', 'archived_sessions'] as const;

const WORDS: Readonly<Partial<Record<ClaudeSharedSessionsRefusal, string>>> = {
    realFolder: 'This account already keeps its own conversations, so it cannot share the others\'. Genie leaves them exactly as they are.',
    linkedElsewhere: 'This account\'s conversations already point somewhere else, so Genie leaves them as they are.',
    occupied: 'Something that is not a folder is where this account\'s conversations go, so Genie leaves it as it is.',
    configDirInvalid: 'The folder for this account could not be made ready (it is not a folder, or it is Codex\'s own main one).',
    linkFailed: 'The system refused to link this account\'s conversations to the shared ones.',
};
/** Links one folder to another: a junction on Windows, which needs no rights of its own. */
export type LinkFolder = (target: string, path: string) => void;
const linkFolder: LinkFolder = (target, path) => { symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir'); };
const refuse = (code: ClaudeSharedSessionsRefusal): PreparedAccountDir => ({ ok: false, code, reason: WORDS[code]! });
const same = (a: string, b: string): boolean => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
const real = (path: string): string | null => { try { return realpathSync.native(path); } catch { return null; } };
/** The main account's own folder, by its name or by where a link leads: never treated as an added account's. */
const isMain = (dir: string, mainHome: string): boolean => same(resolve(dir), resolve(mainHome)) || same(real(dir) ?? resolve(dir), real(mainHome) ?? resolve(mainHome));

/** Stub (red): Genie cannot remove a Codex account's folder yet. */
export function removeCodexAccountDir(_configDir: string, _accountsRoot: string, _unlink?: (path: string) => void): RemovedDir { return { ok: false, partial: true, reason: 'Genie cannot remove a Codex account\'s folder yet.' }; }

/** Make the account's folder ready, its conversations the main home's. Never throws: a refusal comes back with its words. */
export function prepareCodexAccountDir(configDir: string, mainHome: string, link: LinkFolder = linkFolder): PreparedAccountDir {
    try {
        const dir = resolve(configDir);
        const at = lstatSync(dir, { throwIfNoEntry: false });
        // Linked to itself, the main home would lose every conversation it has.
        if (isMain(dir, mainHome) || (at !== undefined && (at.isSymbolicLink() || !at.isDirectory()))) return refuse('configDirInvalid');
        // Every answer first, so a refusal leaves the folder as it was.
        const missing: string[] = [];
        for (const name of CODEX_SHARED) {
            const store = join(mainHome, name), own = join(dir, name);
            mkdirSync(store, { recursive: true, mode: 0o700 });
            const st = lstatSync(own, { throwIfNoEntry: false });
            if (st === undefined) missing.push(name);
            else if (st.isSymbolicLink()) { if (!same(real(own) ?? '', real(store) ?? store)) return refuse('linkedElsewhere'); }
            else if (!st.isDirectory()) return refuse('occupied');
            // An empty one (Codex makes it by itself) holds nothing to lose.
            else if (readdirSync(own).length > 0) return refuse('realFolder');
            else missing.push(name);
        }
        mkdirSync(dirname(dir), { recursive: true });
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        for (const name of missing) {
            const own = join(dir, name);
            if (lstatSync(own, { throwIfNoEntry: false }) !== undefined) rmdirSync(own);
            try { link(realpathSync.native(join(mainHome, name)), own); } catch { return refuse('linkFailed'); }
        }
        edit(dir, (text) => withOwnStores(text));
        return { ok: true };
    } catch (error) {
        return { ok: false, code: 'unknown', reason: `The folder for this account could not be made ready: ${error instanceof Error ? error.message : String(error)}` };
    }
}

/**
 * WHY NOTHING MAY START ON AN ACCOUNT NOW, or `null`. Asked before EVERY start: a link lost since the last one is made again, and an
 * account that cannot share both stores starts nothing (its conversation would not be found, or what it archives would be taken from the
 * main account).
 */
export function accountStartRefusal(account: Pick<AccountRecord, 'provider' | 'label' | 'configDir'>, prepare: (configDir: string) => PreparedAccountDir): string | null {
    if (account.provider !== 'codex' || account.configDir === undefined) return null;
    const prepared = prepare(account.configDir);
    return prepared.ok ? null : `${account.label}: ${prepared.reason} Nothing was started. Switch to another Codex account, then start this agent again.`;
}

/** Change its config.toml whole or not at all; `null` from `change` (or a file that is not UTF-8 text) leaves it as it is. */
function edit(dir: string, change: (text: string) => string | null): boolean {
    const file = join(dir, 'config.toml');
    const text = readText(file);
    if (text === null) return false;
    const next = change(text ?? '');
    if (next === null) return false;
    if (next === text) return true;
    const temp = join(dir, `config.toml.genie-${randomBytes(6).toString('hex')}`);
    try {
        writeFileSync(temp, next, { mode: 0o600, flag: 'wx' });
        renameSync(temp, file);
    } catch (error) { rmSync(temp, { force: true }); throw error; }
    return true;
}

/**
 * A WORKSPACE TRUSTED IN GENIE IS TRUSTED IN THE ACCOUNT TOO (Tynn #1190). Without it Codex loads nothing of the folder's `.codex` for a
 * new account and asks the person again in Take Over; trust is given once. Only ever called for a workspace the person trusted, and
 * never written in the main account's folder: what that one trusts is between the person and Codex.
 */
export function trustFolderInCodexAccount(configDir: string, mainHome: string, folder: string): 'written' | 'there' | 'left' {
    if (isMain(configDir, mainHome)) return 'left';
    let outcome: 'written' | 'there' | 'left' = 'left';
    edit(configDir, (text) => {
        const next = withTrustedFolder(text, realpathSync.native(folder), process.platform === 'win32');
        if (typeof next === 'string') { outcome = next === 'there' ? 'there' : 'left'; return null; }
        outcome = 'written';
        return next.text;
    });
    return outcome;
}
