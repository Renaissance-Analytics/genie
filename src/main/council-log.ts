import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { CouncilError, canonicalize, digest, generateKey, publicKeyOf, signText, verifyText } from '../core/council/index.js';
import { notReadBack, type Keychain } from './keychain.js';

/**
 * THE COUNCILS' EVENT LOG (Tynn #864, spec #499 §4.1): append-only, each row holding the hash of the one before it and
 * signed with this workstation's council key.
 *
 * Every change to a council is an event, and the tables beside the log are only what the events come to (`apply`), so
 * `verify` can make them again and compare. What each part catches, for a program that can write the file:
 *  - the triggers refuse UPDATE, DELETE and REPLACE while they are there;
 *  - the hashes show an edited, moved or missing row;
 *  - the signatures show a chain whose hashes were made right again;
 *  - the HEAD kept in the keychain shows rows cut off the end, which leave a chain that is whole in itself.
 *
 * THE KEY IS IN THE KEYCHAIN AND NOWHERE ELSE. It is made with the first event. A log that has events and no key is never
 * given a new one: it can be read, and nothing is written to it.
 */

const EVENT = 'genie/council-event.v1';

export interface CouncilEvent {
    readonly schema: typeof EVENT;
    readonly log: string;
    readonly seq: number;
    readonly at: string;
    readonly type: string;
    readonly council: string;
    /** The hash of the event before; '' for the first. */
    readonly prev: string;
    readonly body: Readonly<Record<string, unknown>>;
}

export type LogCheck = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** What a write may use: all of it inside one transaction. */
export interface LogWrite {
    readonly at: string;
    readonly secretKey: string;
    readonly publicKey: string;
    /** The hash of the last event, this change's own so far among them. */
    head(): string;
    emit(type: string, council: string, body: Record<string, unknown>): void;
}

/** A refusal whose events are kept: finding out that a member may not vote is itself recorded. */
export class RecordedRefusal extends CouncilError {}

export interface LogTables {
    /** The SQL that makes the tables beside the log. */
    readonly schema: string;
    readonly names: readonly string[];
    apply(db: DatabaseSync, event: CouncilEvent): void;
}

export interface CouncilLogOptions {
    readonly keychain: Pick<Keychain, 'get' | 'set'>;
    readonly tables: LogTables;
    readonly now: () => number;
    readonly log: (line: string) => void;
    /** Told once a change is kept. */
    readonly changed?: (() => void) | undefined;
}

interface Row { readonly seq: number; readonly text: string; readonly hash: string; readonly signature: string }
interface Head { readonly seq: number; readonly hash: string }
interface Held { readonly secretKey: string; readonly publicKey: string }

const START: Head = { seq: 0, hash: '' };
const LOG_SCHEMA = `
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, text TEXT NOT NULL, hash TEXT NOT NULL, signature TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT, 'the council log is append-only'); END;
    CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT, 'the council log is append-only'); END;
    -- REPLACE deletes without firing the trigger above, so a row may only ever go on the end.
    CREATE TRIGGER IF NOT EXISTS events_only_next BEFORE INSERT ON events WHEN NEW.seq IS NOT (SELECT coalesce(max(seq), 0) + 1 FROM events)
        BEGIN SELECT RAISE(ABORT, 'the council log is append-only'); END;
`;

const changed = (what: string): CouncilError => new CouncilError(`The council log was changed outside Genie (${what}), so nothing is written to it`);
const NO_KEY = 'This computer’s keychain does not hold the key these councils were signed with, so they can be read and not changed';

export class CouncilLog {
    readonly #db: DatabaseSync;
    readonly #o: CouncilLogOptions;
    readonly #id: string;
    #held: Held | null = null;
    /** The last event this process wrote or checked. */
    #last: Head = START;
    /** The same, and the end `verify` last found good; null before either. */
    #known: Head | null = null;
    #queue: Promise<unknown> = Promise.resolve();

    constructor(db: DatabaseSync, options: CouncilLogOptions) {
        this.#db = db;
        this.#o = options;
        db.exec('PRAGMA journal_mode = WAL');
        this.#transaction(() => {
            db.exec(LOG_SCHEMA);
            db.exec(options.tables.schema);
            db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('log', ?)").run(randomUUID());
        });
        this.#id = (db.prepare("SELECT value FROM meta WHERE key = 'log'").get() as { value: string }).value;
    }

    /** One change, as one transaction: everything `decide` emits, or nothing. Changes run one after another. */
    write<T>(decide: (write: LogWrite) => T): Promise<T> {
        return this.#next(async () => {
            const held = await this.#ready();
            const before = this.#last;
            let last = before;
            let refusal: RecordedRefusal | null = null;
            const at = new Date(Math.floor(this.#o.now() / 1000) * 1000).toISOString().replace('.000Z', 'Z');
            const result = this.#transaction(() => {
                const end = this.#end();
                if (end.seq !== before.seq || end.hash !== before.hash) throw changed('it does not end where Genie left it');
                try {
                    return decide({
                        at, ...held, head: () => last.hash,
                        emit: (type, council, body) => {
                            const event: CouncilEvent = { schema: EVENT, log: this.#id, seq: last.seq + 1, at, type, council, prev: last.hash, body };
                            const text = canonicalize(event);
                            const hash = digest(text);
                            this.#db.prepare('INSERT INTO events (seq, text, hash, signature) VALUES (?, ?, ?, ?)').run(event.seq, text, hash, signText(text, held.secretKey));
                            this.#o.tables.apply(this.#db, event);
                            last = { seq: event.seq, hash };
                        },
                    });
                } catch (error) {
                    if (!(error instanceof RecordedRefusal)) throw error;
                    refusal = error;
                    return undefined as T;
                }
            });
            if (last !== before) {
                this.#last = this.#known = last;
                // Behind until the next write when this fails: a head that is behind still shows every row up to it.
                const kept = await this.#o.keychain.set(`council/head/${this.#id}`, JSON.stringify(last));
                if (!kept.ok) this.#o.log(`councils: the end of the log could not be kept in the keychain: ${kept.reason}`);
            }
            if (last !== before) this.#o.changed?.();
            if (refusal) throw refusal;
            return result;
        });
    }

    /** A change to what is kept beside the log, in its turn with the others. No event, and nothing signed. */
    beside<T>(change: (now: number) => T): Promise<T> {
        return this.#next(async () => this.#transaction(() => change(Math.floor(this.#o.now() / 1000) * 1000)));
    }

    /** The whole log, and the tables beside it, against the key and the head in the keychain. Changes nothing. */
    verify(): Promise<LogCheck> {
        return this.#next(async () => {
            try {
                const { held, head } = await this.#kept();
                if (!held) return this.#end().seq === 0 && !head ? { ok: true } : { ok: false, reason: NO_KEY };
                const fault = this.#fault(held.publicKey, head);
                if (fault === null) this.#known = this.#end();
                return fault === null ? { ok: true } : { ok: false, reason: fault };
            } catch (error) {
                return { ok: false, reason: error instanceof Error ? error.message : String(error) };
            }
        });
    }

    /** Whether something else wrote to the log since this process last did, or checked it. */
    moved(): boolean {
        const end = this.#end();
        return this.#known !== null && (end.seq !== this.#known.seq || end.hash !== this.#known.hash);
    }

    /** The public half of the workstation's council key; null before there is one. */
    async publicKey(): Promise<string | null> {
        return this.#held?.publicKey ?? (await this.#kept()).held?.publicKey ?? null;
    }

    /** What happened, without what was said: an event's body can hold a ballot and its nonce. */
    headers(): readonly Pick<CouncilEvent, 'seq' | 'at' | 'type' | 'council'>[] {
        return this.#rows().map((row) => { const { seq, at, type, council } = JSON.parse(row.text) as CouncilEvent; return { seq, at, type, council }; });
    }

    /**
     * The event after `seq`, whole: for the store alone, since a body can hold a nonce. One that says it is another event than
     * the one in its place is refused: whoever reads on from the number it gives would read it again for ever.
     */
    after(seq: number): CouncilEvent | null {
        const row = this.#db.prepare('SELECT seq, text FROM events WHERE seq > ? ORDER BY seq LIMIT 1').get(seq) as Pick<Row, 'seq' | 'text'> | undefined;
        if (!row) return null;
        const event = JSON.parse(row.text) as CouncilEvent;
        if (event.seq !== row.seq) throw changed(`event ${row.seq} is not what was written`);
        return event;
    }

    /** When the last event of this type was recorded whose body says all of `body`; null when there is none. */
    lastAt(type: string, council: string, body: Readonly<Record<string, string | number>>): CouncilEvent | null {
        const rows = this.#db.prepare("SELECT text FROM events WHERE json_extract(text, '$.type') = ? AND json_extract(text, '$.council') = ? ORDER BY seq DESC").all(type, council) as { text: string }[];
        for (const { text } of rows) {
            const event = JSON.parse(text) as CouncilEvent;
            if (Object.entries(body).every(([key, value]) => event.body[key] === value)) return event;
        }
        return null;
    }

    /**
     * HOW FAR THE AGENTS HAVE BEEN TOLD (Tynn #866), beside the log and no part of it: the last event whose mail was sent.
     * It is the program's own bookmark, so nothing signs it; a wrong one could only repeat mail or leave it out.
     */
    told(): number { return Number(this.kept('told') ?? 0); }
    tell(seq: number): void { this.keep('told', String(seq)); }

    /** What is kept beside the log, unsigned: the bookmark, and what to call an agent that is gone. */
    kept(key: string): string | null { return (this.#db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null; }
    keep(key: `told` | `name/${string}`, value: string): void { this.#db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value); }

    #next<T>(run: () => Promise<T>): Promise<T> {
        const turn = this.#queue.then(run);
        this.#queue = turn.catch(() => {});
        return turn;
    }

    #transaction<T>(run: () => T): T {
        this.#db.exec('BEGIN IMMEDIATE');
        try {
            const result = run();
            this.#db.exec('COMMIT');
            return result;
        } catch (error) {
            try { this.#db.exec('ROLLBACK'); } catch { /* the error ended the transaction itself */ }
            throw error;
        }
    }

    #rows(): Row[] { return this.#db.prepare('SELECT seq, text, hash, signature FROM events ORDER BY seq').all() as unknown as Row[]; }
    #end(): Head { return (this.#db.prepare('SELECT seq, hash FROM events ORDER BY seq DESC LIMIT 1').get() as Head | undefined) ?? START; }

    async #kept(): Promise<{ held: Held | null; head: Head | null }> {
        const [key, head] = [await this.#o.keychain.get(`council/key/${this.#id}`), await this.#o.keychain.get(`council/head/${this.#id}`)];
        for (const read of [key, head]) if (read.kind === 'unavailable') throw new CouncilError(`This computer’s keychain did not answer, so the councils cannot be changed or checked now: ${read.reason}`);
        return {
            held: key.kind === 'value' ? { secretKey: key.value, publicKey: publicKeyOf(key.value) } : null,
            head: head.kind === 'value' ? (JSON.parse(head.value) as Head) : null,
        };
    }

    /** The key, once the log has been checked with it: made now when there is nothing for it to have signed. */
    async #ready(): Promise<Held> {
        if (this.#held) return this.#held;
        let { held, head } = await this.#kept();
        const empty = this.#end().seq === 0;
        if (!held) {
            if (!empty || head) throw new CouncilError(NO_KEY);
            const made = generateKey();
            await this.#keep('key', made.secret_key);
            held = { secretKey: made.secret_key, publicKey: made.public_key };
        }
        // Kept before the first event, so a log with events and no head is always one that was tampered with.
        if (!head && empty) await this.#keep('head', JSON.stringify(head = START));
        const fault = this.#fault(held.publicKey, head);
        if (fault !== null) throw changed(fault);
        this.#last = this.#known = this.#end();
        return (this.#held = held);
    }

    /** Only while the log is empty, so the button that was pressed makes a council, and pressing it again does so once the keychain keeps this. */
    async #keep(what: 'key' | 'head', value: string): Promise<void> {
        const name = `council/${what}/${this.#id}` as const;
        const kept = await this.#o.keychain.set(name, value);
        const why = kept.ok ? notReadBack(await this.#o.keychain.get(name), value) : kept.reason;
        if (why !== null) throw new CouncilError(`This computer’s keychain did not keep the council key, so no council was changed: ${why.replace(/[.]$/, '')}. Press the same button again.`);
    }

    /** What is wrong with the log or the tables beside it, or null. */
    #fault(publicKey: string, head: Head | null): string | null {
        const rows = this.#rows();
        if (!head) return rows.length ? 'the keychain has no record of where it ends' : null;
        const again = new DatabaseSync(':memory:');
        try {
            again.exec(this.#o.tables.schema);
            let prev = '';
            for (const [i, row] of rows.entries()) {
                if (row.seq !== i + 1) return `event ${i + 1} is missing`;
                if (digest(row.text) !== row.hash) return `event ${row.seq} is not what was written`;
                if (!verifyText(row.text, row.signature, publicKey)) return `event ${row.seq} was not signed by this workstation`;
                const event = JSON.parse(row.text) as CouncilEvent;
                if (event.schema !== EVENT || event.log !== this.#id || event.seq !== row.seq || event.prev !== prev) return `event ${row.seq} does not follow the one before it`;
                prev = row.hash;
                this.#o.tables.apply(again, event);
            }
            if (head.seq > rows.length) return `events after ${rows.length} are missing`;
            if (head.seq > 0 && rows[head.seq - 1]!.hash !== head.hash) return `event ${head.seq} is not what was written`;
            for (const name of this.#o.tables.names) {
                const all = (db: DatabaseSync): string => JSON.stringify(db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all());
                if (all(this.#db) !== all(again)) return `the ${name} are not what the log says`;
            }
            return null;
        } finally {
            again.close();
        }
    }
}
