import { randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, realpathSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import type { ClaudeSharedSessionsRefusal } from '@particle-academy/prism-acp';
import type { AccountRecord } from '../core/accounts.js';
import { renameOverSync } from '../core/atomic-rename.js';
import { withOwnStores, withTrustedFolder } from '../core/codex-config.js';
import type { RemovedDir } from './claude-sign-ins.js';
import { ACCOUNT_DIR, keepsOwnChats, readText, removeLink, type PreparedAccountDir } from './claude-account-dirs.js';
import { removeTreeNoFollow } from './workspace-move-copy.js';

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
    realFolder: 'Chats are kept in one place on this computer, and this account\'s folder has some of its own. Genie leaves them as they are until nothing runs on this account.',
    linkedElsewhere: 'Chats are kept in one place on this computer, and this account\'s folder leads somewhere else. Genie leaves it as it is until nothing runs on this account.',
    occupied: 'Chats are kept in one place on this computer, and this account\'s folder cannot lead there: a file is in the way. Genie leaves it as it is.',
    configDirInvalid: 'The folder for this account could not be made ready (it is not a folder, or it is Codex\'s own main one).',
    linkFailed: 'The system refused to link this account\'s folder to the chats on this computer.',
};
const OWN_CHATS_LEFT = 'There are chats in this account\'s folder that are nowhere else, so it is left on disk for you to keep or delete.';
/** Links one folder to another: a junction on Windows, which needs no rights of its own. */
export type LinkFolder = (target: string, path: string) => void;
const linkFolder: LinkFolder = (target, path) => { symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir'); };
const refuse = (code: ClaudeSharedSessionsRefusal): PreparedAccountDir => ({ ok: false, code, reason: WORDS[code]! });
const same = (a: string, b: string): boolean => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
const real = (path: string): string | null => { try { return realpathSync.native(path); } catch { return null; } };
/** The main account's own folder, by its name or by where a link leads: never treated as an added account's. */
const isMain = (dir: string, mainHome: string): boolean => same(resolve(dir), resolve(mainHome)) || same(real(dir) ?? resolve(dir), real(mainHome) ?? resolve(mainHome));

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
 * REMOVE THE FOLDER GENIE MADE FOR A CODEX ACCOUNT, and nothing of the main account's (Tynn #1190). Its two links lead to every
 * conversation the main account has, so: both are looked at, then taken off AS LINKS, then CHECKED to be gone, and only then is anything of
 * the folder deleted. A folder with conversations of its own is the person's and stays whole. Measured on Linux and Windows with a real
 * Codex's files (0.180.0). `partial`: not finished, and the same call finishes it later. The one way a Codex account's folder is deleted.
 */
export async function removeCodexAccountDir(configDir: string, accountsRoot: string, unlink: (path: string) => void = removeLink): Promise<RemovedDir> {
    const dir = resolve(configDir);
    if (dirname(dir) !== resolve(accountsRoot) || !ACCOUNT_DIR.test(basename(dir))) return { ok: false, reason: 'That is not a folder Genie made for an account, so Genie leaves it as it is.' };
    try {
        const at = lstatSync(dir, { throwIfNoEntry: false });
        if (at === undefined) return { ok: true };
        if (at.isSymbolicLink() || !at.isDirectory()) return { ok: false, reason: 'The account\'s folder is not a plain folder, so Genie leaves it as it is.' };
        const isLink = (name: string): boolean => lstatSync(join(dir, name), { throwIfNoEntry: false })?.isSymbolicLink() === true;
        for (const name of CODEX_SHARED) {
            const st = lstatSync(join(dir, name), { throwIfNoEntry: false });
            if (st !== undefined && !st.isSymbolicLink() && !(st.isDirectory() && readdirSync(join(dir, name)).length === 0)) {
                return { ok: false, reason: OWN_CHATS_LEFT };
            }
        }
        if (keepsOwnChats(dir)) return { ok: false, reason: OWN_CHATS_LEFT };
        const links = CODEX_SHARED.filter(isLink);
        for (const name of links) unlink(join(dir, name));
        if (links.some(isLink)) return { ok: false, partial: true, reason: 'The links to the chats on this computer could not be taken off the account\'s folder, so nothing was deleted.' };
        await removeTreeNoFollow(dir);
        return { ok: true };
    } catch (error) {
        return { ok: false, partial: true, reason: `The account's folder could not be removed completely: ${error instanceof Error ? error.message : String(error)}` };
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
        renameOverSync(temp, file);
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
