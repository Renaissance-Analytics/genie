import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { highestSeq, takeOver, type MailCopyMark, type MailState, type TakenOver } from '../core/mail-take-over.js';
import type { InboxMessage } from './inbox-store.js';
import { pendingMailLost, writeMailLost } from './mail-lost.js';

/**
 * THE MAIL, ONE ROW A MESSAGE (Tynn #1257). It was one file, mail.json, written whole for every send and every read mark: at
 * 23 MB each of them held genie-host's loop, and with it every agent and every window. Here a change writes what changed, in one
 * transaction that is on disk when it returns (WAL, synchronous FULL).
 *
 * MOVED ONCE from mail.json, in one transaction, and compared before it counts. mail.json is only read for it. A move that
 * fails leaves nothing behind and the mail where it was: `open` answers `null` and the store goes on with the file, as before.
 *
 * AN OLDER GENIE knows only mail.json, so a copy of the mail is kept there (mail-copy.ts). `seen` is that file as this database
 * knows it. When it is another one, an older Genie has written it: what it did is taken over (core/mail-take-over.ts).
 *
 * ONE WRITER. Whoever opens the mail takes it: a mark in the database, asked for in every write. A genie-host that is not quite
 * gone when the next one opens can therefore write nothing the next one does not know of; its write is refused, and said.
 *
 * ONE THAT CANNOT BE OPENED NOW (a backup or a virus scanner holds it) is asked for a few times and then thrown. mail.json is never
 * made the mail instead: that would be a second mailbox, and what comes in there would have to be told from the first.
 */

export interface MailChange {
    readonly put: readonly InboxMessage[];
    readonly removed: readonly string[];
}

/** mail.json's size and time, or `null` when it is not there. */
export function fileMark(file: string): string | null {
    try {
        const s = statSync(file);
        return `${s.size}:${s.mtimeMs}`;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
    }
}

export const TAKEN = 'another Genie has opened the mail since; nothing was written';

/** The databases open in this process, by file: opening one again ends the one before. */
export const openMailDbs = new Map<string, MailDb>();

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mail (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, added INTEGER NOT NULL, message TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS mail_seq ON mail (seq);
CREATE TABLE IF NOT EXISTS cursors (participant TEXT PRIMARY KEY, seq INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS gone (id TEXT PRIMARY KEY);
`;

/** The parts of the mail that are neither a message nor a cursor, each one row of `meta`. */
const PARTS = ['lastSeq', 'deletedKeys', 'v1Import'] as const;

export interface MailDbPorts {
    readonly dir: string;
    /** mail.json, read; an unreadable one is refused in its own words. */
    readJson(): Promise<MailState>;
    writeJson(mail: MailState): Promise<void>;
    readonly now: () => string;
    readonly say: (line: string) => void;
    /** How long is waited before each further try to open it. */
    readonly waits?: readonly number[];
}

/** Four seconds in all, off the loop: whoever holds a file for a look at it is done by then. */
const OPEN_WAITS: readonly number[] = [250, 500, 1_000, 2_000];
/** How long a write waits for whoever has the file, on the loop; while it is opened, less, for it is asked again. */
const BUSY_MS = 2_000, OPEN_BUSY_MS = 200;
/** A mail.json that is no mail is believed to be damaged once nobody has written it for this long. */
export const SETTLED_MS = 60_000;

export class MailDb {
    readonly #file: string;
    readonly #db: DatabaseSync;
    readonly #owner = randomUUID();
    #rev = 0;
    #seen: string | null = null;
    #copied = 0;
    #moved: MailCopyMark = { db: '', rev: 0, lastSeq: 0 };
    #written: Record<string, number> = {};
    readonly #parts = new Map<string, string>();
    #put!: StatementSync;
    #remove!: StatementSync;
    #gone!: StatementSync;
    #cursor!: StatementSync;
    #meta!: StatementSync;
    #ownerNow!: StatementSync;
    #closed = false;
    /** The log may still hold words of what was deleted. */
    #wipeOwed = true;

    private constructor(file: string) {
        this.#file = file;
        openMailDbs.get(resolve(file))?.close();
        this.#db = new DatabaseSync(file);
        openMailDbs.set(resolve(file), this);
    }

    /**
     * The mail, moved in or taken over when there is something to. `null`: it cannot be moved, and mail.json stays the
     * mail. Thrown: there is a mail and it cannot be opened now.
     */
    static async open(ports: MailDbPorts): Promise<OpenedMail | null> {
        for (const wait of ports.waits ?? OPEN_WAITS) {
            try { return await MailDb.#open(ports); } catch (error) {
                // No wait helps there.
                if (error instanceof MailDamaged) throw error;
                await new Promise((r) => { setTimeout(r, wait); });
            }
        }
        return MailDb.#open(ports);
    }

    static async #open(ports: MailDbPorts): Promise<OpenedMail | null> {
        mkdirSync(ports.dir, { recursive: true });
        const file = join(ports.dir, 'mail.db');
        if (!existsSync(file)) return MailDb.#move(file, ports);
        let db: MailDb | null = null;
        const read: InboxMessage[] = [];
        try {
            db = new MailDb(file);
            db.#take();
            const at = db.#one('moved');
            if (at === null) {
                // Made, and never filled: the move was cut off. Nothing in it counts.
                db.#db.exec('ROLLBACK');
                db.close();
                discard(file);
                return await MailDb.#move(file, ports);
            }
            const mail = db.#read(read);
            db.#opened();
            // What an older Genie left that cannot be written down now (a full disk) is left where it is, for the next time.
            const next = await db.follow(ports, mail).catch((error: unknown) => { ports.say(`what an older Genie did with the mail was not taken over yet: ${(error as Error).message}`); return null; });
            return { db, mail: next?.next ?? mail };
        } catch (error) {
            db?.close();
            if (!damaged(error)) throw error;
            // mail.json FIRST, while the damaged one is still in its place: when it cannot be read or written now, the next try has
            // everything again. What only the damaged one had is in it before anything is moved: a crash in between loses nothing.
            const { mail, mark } = await readMail(ports);
            const copyAt = mark === null ? null : new Date(Number(mark.slice(mark.indexOf(':') + 1))).toISOString();
            const more = takeOver(mail, { messages: read, cursors: {} }, { moved: { db: '', rev: 0, lastSeq: 0 }, addedAt: () => Infinity, gone: () => false, now: ports.now(), partial: true });
            const changes = more.added.length + more.updated.length > 0;
            if (changes && fileMark(join(ports.dir, 'mail.json')) !== mark) throw new Error('mail.json was written meanwhile; it is read again');
            const aside = `${file}.damaged-${stamp(ports.now())}`;
            // WHAT THE PERSON IS TOLD (Tynn #1684), written before anything is changed. One that is there and whose file is not: a try that was
            // cut off. Its time of the copy stays: mail.json may be younger since. What it counted is in mail.json only when that was written
            // after it; else the same messages were read again just now, and are counted once.
            const cut = pendingMailLost(ports.dir), taken = cut === null ? copyAt : cut.copyAt;
            const had = cut === null ? 0 : cut.mark === mark ? cut.had ?? 0 : cut.more, all = had + more.added.length;
            try {
                writeMailLost(ports.dir, { at: cut?.at ?? ports.now(), kept: basename(aside), copyAt: taken, more: all, mark, had });
            } catch (failed) { ports.say(`that the mail database was damaged could not be written down for the person: ${(failed as Error).message}`); }
            if (changes) await ports.writeJson(more.next);
            setDbAside(file, aside);
            ports.say(`the mail database is damaged and was set aside as ${aside} (${(error as Error).message}); ${taken === null
                ? `there was no copy of it, so the mail begins anew, with ${more.next.messages.length} messages that could still be read`
                : `the mail is taken from its copy, and with it ${all} messages its copy did not have`}`);
            return await MailDb.#move(file, ports);
        }
    }

    /** The database made, mail.json moved into it and compared, as one transaction. */
    static async #move(file: string, ports: MailDbPorts): Promise<OpenedMail | null> {
        const { mail: { copy: _mark, ...mail }, mark: seen } = await readMail(ports);
        let db: MailDb | null = null;
        let mine = false;
        try {
            db = new MailDb(file);
            db.#take();
            if (db.#one('moved') !== null) {
                // Another Genie moved it while this one read the file: that is the mail.
                db.#db.exec('ROLLBACK');
                db.close();
                return await MailDb.#open(ports);
            }
            mine = true;
            db.#moved = { db: randomUUID(), rev: 1, lastSeq: highestSeq(mail) };
            db.#seen = seen;
            db.#meta.run('moved', JSON.stringify(db.#moved));
            db.#meta.run('seen', JSON.stringify(seen));
            // mail.json has all of it: no copy is owed until something changes.
            db.#meta.run('copied', '1');
            db.#apply(mail, { put: mail.messages, removed: [] });
            const back = db.#db.prepare('SELECT id, seq, message FROM mail ORDER BY seq, rowid').all();
            const bySeq = [...mail.messages].sort((a, b) => a.seq - b.seq);
            if (back.length !== bySeq.length || back.some((r, i) => r['id'] !== bySeq[i]!.id || Number(r['seq']) !== bySeq[i]!.seq || r['message'] !== JSON.stringify(bySeq[i]))) {
                throw new Error(`${back.length} messages came back of ${bySeq.length}, or not the same ones`);
            }
            db.#opened();
            db.#rev = 1;
            db.#copied = 1;
            return { db, mail };
        } catch (error) {
            db?.close();
            // Somebody has it open: perhaps another Genie, moving the mail into it.
            if (!mine && busy(error)) throw error;
            if (mine) discard(file);
            ports.say(`the mail stays in mail.json for now: it could not be moved into its database (${(error as Error).message})`);
            return null;
        }
    }

    /**
     * mail.json when it is not the one this database knows: an older Genie went on with it. `null` = there is nothing new. Thrown
     * when it cannot be read or taken over now: it stays as it is, is not taken for known, and so is asked about again.
     */
    async follow(ports: Pick<MailDbPorts, 'dir' | 'readJson' | 'now' | 'say'>, mail: MailState | (() => MailState)): Promise<TakenOver | null> {
        const json = join(ports.dir, 'mail.json');
        const mark = fileMark(json);
        if (mark === this.#seen) return null;
        if (mark === null) { this.sawCopy(null, 0); return null; }
        let theirs: { mail: MailState; mark: string | null };
        try { theirs = await readMail(ports); } catch (error) {
            if (!(error instanceof MailDamaged)) throw error;
            ports.say(`the mail.json an older Genie left is damaged and was set aside as ${putAside(json, ports.now())}; nothing was taken over from it (${error.message})`);
            this.sawCopy(null, 0);
            return null;
        }
        // AFTER the last wait: what is sent meanwhile is in it.
        const over = takeOver(typeof mail === 'function' ? mail() : mail, theirs.mail, this.#facts(ports.now()));
        this.write(over.next, { put: [...over.updated, ...over.added], removed: over.removed.map((m) => m.id) }, theirs.mark);
        if (over.added.length + over.updated.length + over.removed.length > 0) {
            ports.say(`mail an older Genie kept was taken over: ${over.added.length} new, ${over.updated.length} read or settled there, ${over.removed.length} deleted there`);
        }
        return over;
    }

    /** One change, on disk when this returns; thrown when it is not, and then nothing of it is. */
    write(mail: MailState, change: MailChange, seen: string | null = this.#seen): void {
        if (this.#closed) throw new Error('the mail is closed: Genie is stopping; nothing was written');
        const [written, parts] = [this.#written, new Map(this.#parts)];
        this.#db.exec('BEGIN IMMEDIATE');
        try {
            if (this.#ownerNow.get()?.['value'] !== this.#owner) throw new Error(TAKEN);
            this.#apply(mail, change);
            if (seen !== this.#seen) this.#meta.run('seen', JSON.stringify(seen));
            this.#db.exec('COMMIT');
            this.#rev += 1;
            this.#seen = seen;
            if (change.removed.length > 0) this.#wipeOwed = true;
        } catch (error) {
            this.#written = written;
            this.#parts.clear();
            for (const [k, v] of parts) this.#parts.set(k, v);
            // A full disk may have ended it already.
            try { this.#db.exec('ROLLBACK'); } catch { /* it has */ }
            throw error;
        }
        this.wipe();
    }

    /**
     * The log still holds the words of what was deleted until it is emptied. That takes nobody reading, and it is NEVER WAITED FOR: this
     * is genie-host's loop, and the reader is the copy being made. What is in the way leaves it owed: the copy asks when it is done.
     */
    wipe(): void {
        if (!this.#wipeOwed || this.#closed) return;
        try {
            this.#db.exec('PRAGMA busy_timeout = 0');
            if (Number(this.#db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()?.['busy'] ?? 1) === 0) this.#wipeOwed = false;
        } catch { /* still owed */ } finally {
            this.#db.exec(`PRAGMA busy_timeout = ${BUSY_MS}`);
        }
    }

    /** The copy is there: mail.json as it is now is this database's own, and has its changes up to `rev`. */
    sawCopy(mark: string | null, rev?: number): void {
        if (this.#closed || this.#ownerNow.get()?.['value'] !== this.#owner) return;
        this.#meta.run('seen', JSON.stringify(mark));
        this.#seen = mark;
        if (rev === undefined) return;
        this.#meta.run('copied', String(rev));
        this.#copied = rev;
    }

    get file(): string { return this.#file; }
    get rev(): number { return this.#rev; }
    get seen(): string | null { return this.#seen; }
    /** The last change the copy has. */
    get copied(): number { return this.#copied; }

    close(): void {
        if (this.#closed) return;
        this.#closed = true;
        if (openMailDbs.get(resolve(this.#file)) === this) openMailDbs.delete(resolve(this.#file));
        this.#db.close();
    }

    /** Opened for writing, and this one's from here on: the transaction stays open for what follows. */
    #take(): void {
        const db = this.#db;
        db.exec(`PRAGMA busy_timeout = ${OPEN_BUSY_MS}`);
        db.exec('PRAGMA journal_mode = WAL');
        db.exec('PRAGMA synchronous = FULL');
        // What a person deletes is gone from the file, not only from its index.
        db.exec('PRAGMA secure_delete = ON');
        db.exec('BEGIN IMMEDIATE');
        db.exec(SCHEMA);
        this.#meta = db.prepare('INSERT INTO meta VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value');
        this.#ownerNow = db.prepare("SELECT value FROM meta WHERE key = 'owner'");
        this.#put = db.prepare('INSERT INTO mail (id, seq, added, message) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET seq = excluded.seq, message = excluded.message');
        this.#remove = db.prepare('DELETE FROM mail WHERE id = ?');
        this.#gone = db.prepare('INSERT OR IGNORE INTO gone VALUES (?)');
        this.#cursor = db.prepare('INSERT INTO cursors VALUES (?, ?) ON CONFLICT DO UPDATE SET seq = excluded.seq');
        this.#meta.run('owner', this.#owner);
    }

    /** What `#take` began is kept; from here on it is written to. */
    #opened(): void {
        this.#db.exec('COMMIT');
        this.#db.exec(`PRAGMA busy_timeout = ${BUSY_MS}`);
        this.wipe();
    }

    #one(key: string): unknown {
        const row = this.#db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
        return row ? JSON.parse(String(row['value'])) : null;
    }

    #read(into: InboxMessage[]): MailState {
        this.#moved = this.#one('moved') as MailCopyMark;
        this.#seen = this.#one('seen') as string | null;
        this.#rev = Number(this.#one('rev') ?? 1);
        this.#copied = Number(this.#one('copied') ?? 0);
        for (const row of this.#db.prepare('SELECT message FROM mail ORDER BY seq, rowid').iterate()) into.push(JSON.parse(String((row as { message: unknown }).message)) as InboxMessage);
        const cursors: Record<string, number> = {};
        for (const row of this.#db.prepare('SELECT participant, seq FROM cursors').all()) cursors[String(row['participant'])] = Number(row['seq']);
        this.#written = { ...cursors };
        const mail: MailState = { messages: into, cursors };
        for (const key of PARTS) {
            const value = this.#one(key);
            if (value === null) continue;
            this.#parts.set(key, JSON.stringify(value));
            (mail as unknown as Record<string, unknown>)[key] = value;
        }
        return mail;
    }

    #apply(mail: MailState, change: MailChange): void {
        const rev = this.#rev + 1;
        for (const id of change.removed) { this.#remove.run(id); this.#gone.run(id); }
        for (const m of change.put) this.#put.run(m.id, m.seq, rev, JSON.stringify(m));
        for (const [who, seq] of Object.entries(mail.cursors)) if (this.#written[who] !== seq) this.#cursor.run(who, seq);
        this.#written = { ...mail.cursors };
        for (const key of PARTS) {
            const value = mail[key] === undefined ? undefined : JSON.stringify(mail[key]);
            if (value === undefined || this.#parts.get(key) === value) continue;
            this.#meta.run(key, value);
            this.#parts.set(key, value);
        }
        this.#meta.run('rev', String(rev));
    }

    #facts(now: string): { moved: MailCopyMark; addedAt: (id: string) => number; gone: (id: string) => boolean; now: string } {
        const added = this.#db.prepare('SELECT added FROM mail WHERE id = ?');
        const gone = this.#db.prepare('SELECT 1 AS yes FROM gone WHERE id = ?');
        return { moved: this.#moved, addedAt: (id) => Number(added.get(id)?.['added'] ?? Infinity), gone: (id) => gone.get(id) !== undefined, now };
    }
}

export interface OpenedMail { readonly db: MailDb; readonly mail: MailState }

/** mail.json could be read, it is no mail, and nobody is writing it. `mark` = which file that was. */
export class MailDamaged extends Error {
    constructor(message: string, readonly mark: string | null) { super(message); }
}

/**
 * mail.json, and which one it is. Thrown when it cannot be read now, or is not whole and may still be being written: that passes. A
 * {@link MailDamaged} does not.
 */
async function readMail(ports: Pick<MailDbPorts, 'dir' | 'readJson'>): Promise<{ mail: MailState; mark: string | null }> {
    const json = join(ports.dir, 'mail.json');
    const mark = fileMark(json);
    try {
        const mail = await ports.readJson();
        if (!Array.isArray(mail?.messages) || typeof mail.cursors !== 'object' || mail.cursors === null) throw new Error('it holds no mail');
        return { mail, mark };
    } catch (error) {
        const why = (error as Error).message, code = (error as NodeJS.ErrnoException).code;
        if (code === undefined && fileMark(json) === mark && Date.now() - statSync(json).mtimeMs >= SETTLED_MS) throw new MailDamaged(why, mark);
        throw Object.assign(new Error(`mail.json cannot be read now, so it is left as it is and looked at again (${why})`), code === undefined ? {} : { code });
    }
}

/**
 * The database SET ASIDE, never removed. Its log goes first: one left behind would be taken for the next database's. REFUSED (Windows
 * renames no database another program has open): what was moved goes back, so that it is whole in its place, and this is thrown. What
 * cannot go back stays aside: what only that log had is in mail.json already.
 */
function setDbAside(file: string, aside: string): void {
    const moved: string[] = [];
    try {
        for (const end of ['-wal', '-shm', '']) if (existsSync(file + end)) { renameSync(file + end, aside + end); moved.push(end); }
    } catch (refused) {
        for (const end of moved) try { if (!existsSync(file + end)) renameSync(aside + end, file + end); } catch { /* it stays aside */ }
        throw refused;
    }
}

/** Renamed, never removed; under which name. */
function putAside(json: string, now: string): string {
    const aside = `${json}.damaged-${stamp(now)}`;
    renameSync(json, aside);
    return aside;
}

/** The person starts with an empty mailbox: the damaged mail.json they were told of (`mark`) is set aside. Thrown, in words, when it is no longer that. */
export async function setMailAside(ports: Pick<MailDbPorts, 'dir' | 'readJson' | 'now' | 'say'>, mark: string): Promise<void> {
    const found = await readMail(ports).then(() => null, (error: unknown) => error);
    if (found === null) throw new Error('The file with the mail can be read again, so nothing was set aside. Genie opens it by itself.');
    const json = join(ports.dir, 'mail.json');
    if (!(found instanceof MailDamaged) || found.mark !== mark || fileMark(json) !== mark) throw new Error('The file with the mail has changed since, so nothing was set aside. Look again.');
    ports.say(`the person started with an empty mailbox; the damaged mail.json was set aside as ${putAside(json, ports.now())} (${found.message})`);
}

const stamp = (now: string): string => now.replace(/[^0-9]/g, '');
const codeOf = (error: unknown): number => ((error as { errcode?: number }).errcode ?? 0) % 256;
/** SQLITE_BUSY, SQLITE_LOCKED. */
const busy = (error: unknown): boolean => codeOf(error) === 5 || codeOf(error) === 6;

/** Why the mail cannot be opened, for the person. */
export function whyClosed(error: unknown): string {
    if (error instanceof MailDamaged) return 'the file with the mail is damaged';
    const code = codeOf(error), errno = (error as NodeJS.ErrnoException).code;
    if (busy(error) || errno === 'EBUSY') return 'another program is using the file, for example a backup or a virus scanner';
    if (code === 13 || errno === 'ENOSPC') return 'the disk is full';
    if (code === 3 || code === 8 || code === 14 || errno === 'EACCES' || errno === 'EPERM' || errno === 'EROFS') return 'Genie is not allowed to open the file';
    // Its own words may name folders, and this is told to other machines' agents too: those are in the log.
    return 'the file with the mail cannot be read now';
}

/** SQLite's own words for a file that is not whole (SQLITE_CORRUPT 11, SQLITE_NOTADB 26), or a row that is no message any more. */
function damaged(error: unknown): boolean {
    return codeOf(error) === 11 || codeOf(error) === 26 || error instanceof SyntaxError;
}

function discard(file: string): void {
    for (const end of ['', '-wal', '-shm']) try { rmSync(file + end, { force: true }); } catch { /* the next start finds it unfilled and does this again */ }
}
