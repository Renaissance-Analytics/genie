import { lstatSync, lutimesSync, readdirSync, readFileSync } from 'node:fs';
import { lstat, lutimes, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentRecord } from '../core/identity.js';
import { MANAGED_SETTINGS_DIRS } from './skill-steps.js';

/**
 * AN AGENT LEFT ALONE STILL HAS ITS CHAT (Tynn #1286). Claude Code deletes chats older than its period (`cleanupPeriodDays`, 30 days unless
 * set, 1 at the least), in the background of every session on the machine, whoever started it. What it goes by is the date of the file
 * (scripts/probes/claude-cleanup-probe.mjs). So Genie keeps THAT DATE fresh for the chats its agents go on with, and does nothing else:
 *
 *  - only the chat on an agent's record, the Claude one it left when it changed provider, and the folder of that name beside each. A
 *    deleted agent's chat, or one dropped for a new conversation, is on no record: it goes as it always did;
 *  - no file is made, opened or written, and no link followed. A chat that was deleted stays deleted;
 *  - where an organisation says how long chats are kept, no date is changed ({@link claudeRetentionFiles}).
 *
 * THE RULE IS MADE FOR THE SHORTEST PERIOD THERE IS, ONE DAY, whatever is set: any project's own settings file can set it, and a session
 * there then cleans up every project's chats. No chat gets older than the two below together, nine hours, while Genie runs.
 */
export const CHAT_DATE_OLD_MS = 6 * 3_600_000;
export const CHAT_DATE_LOOK_MS = 3 * 3_600_000;

const CHAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException | null)?.code ?? 'an error';

/**
 * WHERE AN ORGANISATION'S OWN SETTINGS FOR CLAUDE CODE CAN BE SEEN: its files on this computer, and what claude.ai last sent to each
 * account (Claude Code keeps that in the account's folder). One given by the system's device management, or worked out by a program of
 * the organisation's, is in no file and is not seen.
 */
export function claudeRetentionFiles(homes: readonly string[], dir: string | undefined = MANAGED_SETTINGS_DIRS[process.platform]): string[] {
    const files = homes.map((home) => join(home, 'remote-settings.json'));
    if (dir === undefined) return files;
    const parts = join(dir, 'managed-settings.d');
    let names: string[] = [];
    try { names = readdirSync(parts).filter((name) => name.endsWith('.json')); } catch { /* none */ }
    return [join(dir, 'managed-settings.json'), ...names.map((name) => join(parts, name)), ...files];
}

/** Whether one of them says how long chats are kept (`says`). One that is there and cannot be read may (`unread`). */
export function organisationSays(files: readonly string[]): 'says' | 'unread' | null {
    let unread = false;
    for (const file of files) {
        try { if (readFileSync(file, 'utf8').includes('"cleanupPeriodDays"')) return 'says'; } catch (error) { if (!['ENOENT', 'ENOTDIR'].includes(codeOf(error))) unread = true; }
    }
    return unread ? 'unread' : null;
}

export interface ChatDatesOptions {
    /** Claude Code's one folder of chats on this machine. */
    readonly store: () => string;
    /** Every agent there is, those of a hibernated workspace too. */
    readonly agents: () => readonly Pick<AgentRecord, 'provider' | 'threadId' | 'threadIds'>[];
    /** The files an organisation's rule would be in ({@link claudeRetentionFiles}). */
    readonly retention: () => readonly string[];
    readonly log: (line: string) => void;
    readonly now?: () => number;
}

export class ChatDates {
    readonly #o: ChatDatesOptions;
    #looking: Promise<void> | null = null;
    #told = false;
    constructor(options: ChatDatesOptions) { this.#o = options; }

    /** Every agent's chat, one file after the other and off the host's loop. Asked again while it looks, it is the same look. Never rejects. */
    look(): Promise<void> {
        this.#looking ??= this.#lookAtAll()
            .catch((error: unknown) => { this.#o.log(`chats: the dates of the agents' chats could not be looked after: ${codeOf(error)}`); })
            .finally(() => { this.#looking = null; });
        return this.#looking;
    }

    /**
     * RIGHT BEFORE A SESSION GOES ON WITH A CHAT: its own clean-up must not take it (the computer slept for weeks, say). The chat's file
     * at once, so it is done when the CLI starts; what is beside it follows. Never throws or rejects.
     */
    before(threadId: string): Promise<void> {
        if (!CHAT_ID.test(threadId) || this.#organisationSays()) return Promise.resolve();
        const store = this.#o.store();
        let projects: string[];
        try { projects = readdirSync(store, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => join(store, e.name)); } catch { return Promise.resolve(); }
        for (const project of projects) {
            try {
                const file = join(project, `${threadId}.jsonl`), at = lstatSync(file);
                if (at.isFile() && this.#isOld(at.mtimeMs)) lutimesSync(file, at.atime, this.#now());
            } catch { /* not in this one, or not to be changed: the start goes on */ }
        }
        return this.#beside(projects, threadId);
    }

    async #lookAtAll(): Promise<void> {
        if (this.#organisationSays()) return;
        const ids = new Set(this.#o.agents().flatMap((a) => (a.provider === 'claude' ? a.threadId : a.threadIds?.['claude']) ?? []).filter((id) => CHAT_ID.test(id)));
        if (ids.size === 0) return;
        const store = this.#o.store();
        // A link among them is no folder of Claude Code's own.
        const projects = (await readdir(store, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory()).map((e) => join(store, e.name));
        for (const id of ids) {
            for (const project of projects) await this.#freshen(join(project, `${id}.jsonl`), 'file');
            await this.#beside(projects, id);
        }
    }

    async #beside(projects: readonly string[], id: string): Promise<void> {
        for (const project of projects) await this.#freshen(join(project, id), 'folder');
    }

    /** One file, or a folder with all that is in it. By lstat, and the date is set on the name itself: a link is left and never followed. */
    async #freshen(path: string, kind: 'file' | 'folder' | 'any'): Promise<void> {
        const at = await lstat(path).catch(() => null);
        if (at === null || !(at.isFile() ? kind !== 'folder' : at.isDirectory() && kind !== 'file')) return;
        if (at.isDirectory()) for (const name of await readdir(path).catch(() => [])) await this.#freshen(join(path, name), 'any');
        // Gone since, or not to be changed: the next look asks again. It makes no file.
        if (this.#isOld(at.mtimeMs)) await lutimes(path, at.atime, this.#now()).catch(() => undefined);
    }

    #now(): Date { return new Date(this.#o.now?.() ?? Date.now()); }
    #isOld(mtimeMs: number): boolean { return this.#now().getTime() - mtimeMs > CHAT_DATE_OLD_MS; }

    /** Looked at each time: an organisation's rule can come at any moment. Logged when it is first seen. */
    #organisationSays(): boolean {
        const says = organisationSays(this.#o.retention()) !== null;
        if (says && !this.#told) this.#o.log('chats: this computer\'s organisation says how long chats are kept, so Genie leaves the dates of its agents\' chats as they are');
        this.#told = says;
        return says;
    }
}
