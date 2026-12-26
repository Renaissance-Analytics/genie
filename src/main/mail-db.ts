import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { highestSeq, takeOver, type MailCopyMark, type MailState, type TakenOver } from '../core/mail-take-over.js';
import type { InboxMessage } from './inbox-store.js';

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
    readonly now: () => string;
    readonly say: (line: string) => void;
}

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

    private constructor(file: string) {
        this.#file = file;
        openMailDbs.get(resolve(file))?.close();
        this.#db = new DatabaseSync(file, { timeout: 2_000 });
        openMailDbs.set(resolve(file), this);
    }

    /** The mail, moved in or taken over when there is something to; `null` when it cannot be moved, and mail.json stays the mail. */
    static async open(ports: MailDbPorts): Promise<{ db: MailDb; mail: MailState } | null> {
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
            db.#db.exec('COMMIT');
            // What an older Genie left that cannot be written down now (a full disk) is left where it is, for the next time.
            const next = await db.follow(ports, mail).catch((error: unknown) => { ports.say(`what an older Genie did with the mail was not taken over yet: ${(error as Error).message}`); return null; });
            return { db, mail: next?.next ?? mail };
        } catch (error) {
            db?.close();
            if (!damaged(error)) throw error;
            // SET ASIDE, never removed: the copy goes back at most a quarter of an hour, and what can still be read of the
            // damaged one is taken over on top of it.
            const aside = `${file}.damaged-${ports.now().replace(/[^0-9]/g, '')}`;
            for (const end of ['', '-wal', '-shm']) if (existsSync(file + end)) renameSync(file + end, aside + end);
            ports.say(`the mail database is damaged and was set aside as ${aside} (${(error as Error).message}); the mail is taken from its copy, with ${read.length} messages still read from the damaged one`);
            const made = await MailDb.#move(file, ports);
            if (made === null || read.length === 0) return made;
            const more = takeOver(made.mail, { messages: read, cursors: {} }, { ...made.db.#facts(ports.now()), partial: true });
            made.db.write(more.next, { put: [...more.added, ...more.updated], removed: [] });
            return { db: made.db, mail: more.next };
        }
    }

    /** The database made, mail.json moved into it and compared, as one transaction. */
    static async #move(file: string, ports: MailDbPorts): Promise<{ db: MailDb; mail: MailState } | null> {
        const json = join(ports.dir, 'mail.json');
        const seen = fileMark(json);
        const { copy: _mark, ...mail } = await ports.readJson();
        let db: MailDb | null = null;
        let mine = false;
        try {
            db = new MailDb(file);
            db.#take();
            if (db.#one('moved') !== null) {
                // Another Genie moved it while this one read the file: that is the mail.
                db.#db.exec('ROLLBACK');
                db.close();
                return await MailDb.open(ports);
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
            db.#db.exec('COMMIT');
            db.#rev = 1;
            db.#copied = 1;
            return { db, mail };
        } catch (error) {
            db?.close();
            if (mine) discard(file);
            ports.say(`the mail stays in mail.json for now: it could not be moved into its database (${(error as Error).message})`);
            return null;
        }
    }

    /** mail.json when it is not the one this database knows: an older Genie went on with it. `null` = there is nothing new. */
    async follow(ports: Pick<MailDbPorts, 'dir' | 'readJson' | 'now' | 'say'>, mail: MailState | (() => MailState)): Promise<TakenOver | null> {
        const mark = fileMark(join(ports.dir, 'mail.json'));
        if (mark === this.#seen || mark === null) return null;
        let theirs: MailState;
        try { theirs = await ports.readJson(); } catch (error) {
            // It is the older Genie's file and the mail is here: it takes nothing down, and the next copy replaces it.
            ports.say(`mail.json cannot be read, so nothing is taken over from it: ${(error as Error).message}`);
            this.sawCopy(mark);
            return null;
        }
        // AFTER the last wait: what is sent meanwhile is in it.
        const over = takeOver(typeof mail === 'function' ? mail() : mail, theirs, this.#facts(ports.now()));
        this.write(over.next, { put: [...over.updated, ...over.added], removed: over.removed.map((m) => m.id) }, mark);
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
            // The log still holds the words of what was deleted, until it is written over. A reader (the copy) may be in the way: then
            // the next one does it.
            if (change.removed.length > 0) try { this.#db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* the next one */ }
        } catch (error) {
            this.#written = written;
            this.#parts.clear();
            for (const [k, v] of parts) this.#parts.set(k, v);
            // A full disk may have ended it already.
            try { this.#db.exec('ROLLBACK'); } catch { /* it has */ }
            throw error;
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

/** SQLite's own words for a file that is not whole (SQLITE_CORRUPT 11, SQLITE_NOTADB 26), or a row that is no message any more. */
function damaged(error: unknown): boolean {
    const code = (error as { errcode?: number }).errcode;
    return (typeof code === 'number' && (code % 256 === 11 || code % 256 === 26)) || error instanceof SyntaxError;
}

function discard(file: string): void {
    for (const end of ['', '-wal', '-shm']) try { rmSync(file + end, { force: true }); } catch { /* the next start finds it unfilled and does this again */ }
}
