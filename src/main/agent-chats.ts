import { randomBytes } from 'node:crypto';
import { constants, copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, opendirSync, readdirSync, realpathSync, renameSync, rmdirSync, unlinkSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import type { AccountRecord } from '../core/accounts.js';
import { renameOverSync } from '../core/atomic-rename.js';
import type { AgentRecord } from '../core/identity.js';
import { ACCOUNT_DIR } from './claude-account-dirs.js';
import { codexFileIn, type ReadFolder } from './codex-threads.js';

/**
 * CHATS BELONG TO THE MACHINE, NEVER TO AN ACCOUNT (Tynn #1244; the owner: "the chat history does not belong to any accounts. It belongs
 * to the machine they run on."). What an agent knows is in Genie's own record of its chat (core/thread-store.ts, by agent, no account in
 * it). The provider's chat file is only the faster way to go on: Claude Code and Codex each keep theirs in one place here, the main
 * home's folder, and the folder of every account Genie adds only links to it. This file keeps that link true:
 *
 *  - {@link joinChats}: an account's folder that leads anywhere else is joined again. What was in the way is set aside WHOLE, under
 *    another name in the same folder: nothing in it is opened, merged or deleted.
 *  - {@link bringChat}: an agent's chat left elsewhere (a folder set aside, a store an account's link led to) is put where the CLI looks.
 *
 * A chat that is nowhere is no refusal: the agent starts a new one with what Genie recorded (session-host.ts `#openWithRecord`).
 * Only names are looked at; no chat is ever opened. Every id comes from an agent's record.
 */
export type ChatProvider = 'claude' | 'codex';

/** The folders each CLI keeps its chats in, under its home. The first is the one a chat is gone on with from. */
export const CHAT_FOLDERS: Readonly<Record<ChatProvider, readonly string[]>> = { claude: ['projects'], codex: ['sessions', 'archived_sessions'] };
const CHAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHAT_FILE = '.jsonl';

/** Read no further than its first name: what the CLI left there may be long. */
const isEmpty = (dir: string): boolean => { const open = opendirSync(dir); try { return open.readSync() === null; } finally { open.closeSync(); } };
const entries = (dir: string): string[] => { try { return readdirSync(dir); } catch { return []; } };
const real = (path: string): string | null => { try { return realpathSync.native(path); } catch { return null; } };
const same = (a: string | null, b: string | null): boolean => a !== null && b !== null && (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

/**
 * JOIN ONE ACCOUNT'S FOLDER TO THE MACHINE'S CHATS AGAIN. Only in a folder Genie made for an account. A link that leads somewhere else
 * (or nowhere) and a folder with something in it are renamed; an empty folder goes; a link that is right, and a file, are left. The
 * link itself is made by the caller. Never while anything runs in that folder: what it writes would be split over two places.
 */
export function joinChats(configDir: string, accountsRoot: string, stores: Readonly<Record<string, string>>): void {
    const dir = resolve(configDir);
    if (dirname(dir) !== resolve(accountsRoot) || !ACCOUNT_DIR.test(basename(dir))) return;
    if (lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() !== true) return;
    for (const [name, store] of Object.entries(stores)) {
        const own = join(dir, name);
        const at = lstatSync(own, { throwIfNoEntry: false });
        if (at === undefined) continue;
        if (at.isSymbolicLink()) {
            mkdirSync(store, { recursive: true, mode: 0o700 });
            if (same(real(own), real(store))) continue;
        } else if (!at.isDirectory()) continue;
        else if (isEmpty(own)) { rmdirSync(own); continue; }
        let aside = join(dir, `${name}-own`);
        for (let n = 2; lstatSync(aside, { throwIfNoEntry: false }) !== undefined; n += 1) aside = join(dir, `${name}-own-${n}`);
        renameSync(own, aside);
    }
}

/**
 * Where a chat is, below `root`, or `null`: `<project>/<id>.jsonl` for Claude Code, `<year>/<month>/<day>/…<id>.jsonl` for Codex. Asked on
 * the host's loop, so it is bounded: one name asked per project of Claude's, and Codex's days as {@link codexFileIn} looks through them.
 */
export function chatIn(provider: ChatProvider, id: string, root: string, read?: ReadFolder): string | null {
    if (!CHAT_ID.test(id)) return null;
    if (provider === 'claude') {
        const project = entries(root).find((name) => existsSync(join(root, name, `${id}${CHAT_FILE}`)));
        return project === undefined ? null : join(project, `${id}${CHAT_FILE}`);
    }
    try { return codexFileIn(id, root, read); } catch { return null; }
}

/** One file under a second name: a hard link, or a whole copy where the two folders are on different disks. Never over a file. */
function sameFileAt(from: string, to: string, link: typeof linkSync): void {
    mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
    if (existsSync(to)) return;
    try { link(from, to); return; } catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') return; }
    const temp = `${to}.genie-${randomBytes(6).toString('hex')}`;
    try { copyFileSync(from, temp, constants.COPYFILE_EXCL); renameOverSync(temp, to); } catch (error) { try { unlinkSync(temp); } catch { /* not made */ } throw error; }
}

/** What a Claude chat keeps beside it, in a folder of its name (its subagents, its long tool results). Links are not followed. */
function besideIt(from: string, to: string, link: typeof linkSync): void {
    let found;
    try { found = readdirSync(from, { withFileTypes: true }); } catch { return; }
    for (const entry of found) {
        if (entry.isDirectory()) besideIt(join(from, entry.name), join(to, entry.name), link);
        else if (entry.isFile()) sameFileAt(join(from, entry.name), join(to, entry.name), link);
    }
}
const folderOf = (chat: string): string => chat.slice(0, -CHAT_FILE.length);

/** Put a chat that is not in `into` there, from the first of `places` that has it. `gone`: none does. */
export function bringChat(provider: ChatProvider, id: string, into: string, places: readonly string[], link: typeof linkSync = linkSync): 'there' | 'brought' | 'gone' {
    if (chatIn(provider, id, into) !== null) return 'there';
    // One folder under several names (an account's link leads to the machine's own) is looked through once.
    const looked = [real(into)];
    for (const place of places) {
        const at = real(place);
        if (at === null || looked.some((done) => same(done, at))) continue;
        looked.push(at);
        const chat = chatIn(provider, id, place);
        if (chat === null) continue;
        // The chat itself last: once it is there, all of it is.
        if (provider === 'claude') besideIt(join(place, folderOf(chat)), join(into, folderOf(chat)), link);
        sameFileAt(join(place, chat), join(into, chat), link);
        return 'brought';
    }
    return 'gone';
}

export interface AgentChatsOptions {
    /** The machine's own chats of a provider, and every other folder one of Genie's agents' chats may have been left in. */
    readonly places: (provider: ChatProvider) => { readonly store: string; readonly others: readonly string[] };
    /** Make that account's folder lead to the machine's chats; `free`: nothing runs in it, so what is in the way may be set aside. */
    readonly join: (account: AccountRecord, free: boolean) => void;
    /** Right before Claude Code goes on with that chat: its file gets a fresh date (Tynn #1286, chat-dates.ts). */
    readonly fresh?: (threadId: string) => void;
    readonly log: (line: string) => void;
}

const isChatProvider = (provider: string): provider is ChatProvider => provider === 'claude' || provider === 'codex';
/** What a session host is given of all this. Nothing here throws: a chat that cannot be looked after never stops a start. */
export class AgentChats {
    readonly #o: AgentChatsOptions;
    constructor(options: AgentChatsOptions) { this.#o = options; }

    /** Before an agent starts or moves on `account`: the account's folder leads to the machine's chats, and the agent's own is among them. */
    ready(record: Pick<AgentRecord, 'provider' | 'threadId'>, account: AccountRecord, free: boolean): void {
        this.#try('an account\'s folder', () => { if (account.configDir !== undefined) this.#o.join(account, free); });
        const { provider, threadId: id } = record;
        if (!isChatProvider(provider) || id === null || !CHAT_ID.test(id)) return;
        this.#try('an agent\'s chat', () => {
            const { store, others } = this.#o.places(provider);
            const into = account.configDir === undefined ? store : join(account.configDir, CHAT_FOLDERS[provider][0]!);
            if (bringChat(provider, id, into, [store, ...others]) === 'brought') this.#o.log('chats: an agent\'s chat was put back where its CLI looks for it');
        });
        if (provider === 'claude') this.#try('the date of a chat', () => { this.#o.fresh?.(id); });
    }

    #try(what: string, run: () => void): void {
        try { run(); } catch (error) { this.#o.log(`chats: ${what} could not be looked after: ${(error as NodeJS.ErrnoException).code ?? 'an error'}`); }
    }
}
