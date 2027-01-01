import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileMark, type MailDb } from './mail-db.js';

/**
 * THE COPY OF THE MAIL AN OLDER GENIE READS (Tynn #1257). The mail is in a database an older version does not know; it reads
 * mail.json. A person goes back to an older version mostly after something went wrong, so a copy made only at a clean stop would
 * be missing exactly then. It is made when the mail changed and has been quiet for some minutes, at the latest after a quarter of
 * an hour of changes, and once at a clean stop. After a crash an older version lacks at most that quarter of an hour, and this
 * version still has it.
 *
 * THE FIRST ONE comes soon after the start (Tynn #1684): with none, a damaged database has nothing to come back from. One that cannot be
 * read is none.
 *
 * ON A WORKER, never on genie-host's loop: written out whole it is the very write the database took away. The worker opens the
 * database to read, writes beside mail.json and renames over it, so there is a whole file at every moment.
 *
 * NEVER OVER ANOTHER'S WORK. If mail.json is not the file this version last saw there, an older Genie wrote it. The worker leaves it
 * and says so, and it is taken over first. What it calls its own is the size and time of the file it wrote, taken before the rename,
 * which keeps both: whatever is written there a moment later is another's.
 */

/** The worker's own source, as text, run with `eval`: a literal, never a function's `toString()` (files-watch-worker.ts says why). */
export const MAIL_COPY_SOURCE = [
    "const { parentPort, workerData } = require('node:worker_threads');",
    // FIRST, before a file is touched: a stop waits longer for a worker that has not begun than for one that stands still (Tynn #1684).
    "const on = (at) => { parentPort.postMessage({ moving: true, at }); };",
    "on('begun');",
    "const fs = require('node:fs');",
    "const { basename, dirname, join } = require('node:path');",
    "const { DatabaseSync } = require('node:sqlite');",
    'const { db: file, json, seen, pid, onlyNone } = workerData;',
    "const mark = (f) => { try { const s = fs.statSync(f); return s.size + ':' + s.mtimeMs; } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };",
    "const temp = json + '.' + pid + '.copy.tmp';",
    // Whether a Genie could take the mail from it.
    'const whole = () => {',
    "    try { const m = JSON.parse(fs.readFileSync(json, 'utf8')); return Array.isArray(m?.messages) && typeof m.cursors === 'object' && m.cursors !== null; }",
    "    catch (e) { if (e.code === 'ENOENT' || e instanceof SyntaxError) return false; throw e; }",
    '};',
    'const run = async () => {',
    '    if (mark(json) !== seen) return { foreign: true };',
    '    if (onlyNone && whole()) return { whole: true };',
    '    const dir = dirname(json);',
    // What a copy that was cut off left: this name's own, of any process.
    "    for (const name of fs.readdirSync(dir)) if (name.startsWith(basename(json) + '.') && name.endsWith('.copy.tmp')) fs.rmSync(join(dir, name), { force: true });",
    '    const db = new DatabaseSync(file, { readOnly: true });',
    "    const fd = fs.openSync(temp, 'w');",
    "    on('write');",
    '    let rev = 0;',
    '    try {',
    "        db.exec('BEGIN');",
    '        const part = db.prepare(\'SELECT value FROM meta WHERE key = ?\');',
    '        const of = (key) => { const row = part.get(key); return row ? row.value : null; };',
    "        rev = Number(of('rev'));",
    '        let text = \'{"messages":[\', first = true;',
    "        for (const row of db.prepare('SELECT message FROM mail ORDER BY seq, rowid').iterate()) {",
    "            text += (first ? '' : ',') + row.message; first = false;",
    "            if (text.length > 1048576) { fs.writeSync(fd, text); text = ''; on('write'); }",
    '        }',
    '        const cursors = {};',
    "        for (const row of db.prepare('SELECT participant, seq FROM cursors').all()) cursors[row.participant] = Number(row.seq);",
    '        text += \'],"cursors":\' + JSON.stringify(cursors);',
    "        for (const key of ['lastSeq', 'deletedKeys', 'v1Import']) { const value = of(key); if (value !== null) text += ',\"' + key + '\":' + value; }",
    "        text += ',\"copy\":' + JSON.stringify({ db: JSON.parse(of('moved')).db, rev, lastSeq: Number(of('lastSeq') ?? 0) }) + '}';",
    '        fs.writeSync(fd, text);',
    "        on('disk');",
    "        db.exec('COMMIT');",
    '        fs.fsyncSync(fd);',
    "        on('place');",
    '    } finally { fs.closeSync(fd); db.close(); }',
    '    const own = mark(temp);',
    '    for (let n = 0; ; n += 1) {',
    '        if (mark(json) !== seen) { fs.rmSync(temp, { force: true }); return { foreign: true }; }',
    '        try { fs.renameSync(temp, json); break; } catch (e) {',
    // Windows: a scanner holds the file for a moment.
    "            if (n >= 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { fs.rmSync(temp, { force: true }); throw e; }",
    // Tried again is not standing still.
    "            on('place');",
    '            await new Promise((again) => { setTimeout(again, 100); });',
    '        }',
    '    }',
    "    if (process.platform !== 'win32') { const d = fs.openSync(dir, 'r'); try { fs.fsyncSync(d); } finally { fs.closeSync(d); } }",
    '    return { rev, seen: own };',
    '};',
    'run().catch((e) => { try { fs.rmSync(temp, { force: true }); } catch {} return { failed: String(e && e.message || e) }; }).then((said) => { parentPort.postMessage(said); });',
].join('\n');

export const MAIL_COPY_QUIET_MS = 3 * 60_000;
export const MAIL_COPY_LONGEST_MS = 15 * 60_000;
/** How long after the start is over the copy is looked at, and the longest a change waits while there is none (Tynn #1684). */
export const MAIL_COPY_FIRST_MS = 30_000;
/** After a deletion. */
export const MAIL_COPY_SOON_MS = 1_000;
/**
 * A CLEAN STOP WAITS FOR ITS COPY while it goes on (Tynn #1577): no longer than STANDS once it stands still, and never longer than AT_STOP
 * in all from when it began, which is also how long one is tried again that another program holds. That is below what the launcher gives a step of the host's stop that does not move (native/launcher/src/host.rs, StopBounds):
 * above it, a slow disk would have Genie ended in the middle of an update.
 */
export const MAIL_COPY_AT_STOP_MS = 30_000;
export const MAIL_COPY_STANDS_MS = 15_000;
/**
 * BEFORE IT HAS BEGUN it does not stand still (Tynn #1684): on a busy disk Windows takes its time to read what a worker needs, and one
 * given up then left no copy at all. It is waited for this long, and whoever waits for the stop is told every TELL that it goes on.
 */
export const MAIL_COPY_BEGINS_MS = 60_000;
export const MAIL_COPY_TELL_MS = 5_000;
/** A stop the system asks for (SIGTERM, SIGINT) waits no longer than before #1684: AT_STOP in all, counted from the stop. */
export const MAIL_COPY_SYSTEM_STOP: MailCopyStop = { beginsMs: MAIL_COPY_STANDS_MS, fromTheStop: true };
const TELL_FIRST_MS = 1_000;
const NOT_BEGUN = 'Saving a copy of the agents’ mail. On a busy disk this can take a minute.', BEGUN = 'Saving a copy of the agents’ mail.';
/** The worker's step, for the log. */
const STEPS: Readonly<Record<string, string>> = { begun: 'before the mail was opened', write: 'while the mail was written out', disk: 'while it was written to the disk', place: 'while it was put in place' };
/** Another program has the file, for example a virus scanner: a stop tries again. Nothing else that failed is mended by waiting. */
const HELD = /^(?:EPERM|EBUSY|EACCES)[:]|database is locked/;
const HELD_AGAIN_MS = 250;

type CopyWorker = Pick<Worker, 'on' | 'terminate' | 'unref'>;
type Moving = { readonly moving: true; readonly at?: string };
type Said = { readonly whole: true } | { readonly foreign: true } | { readonly failed: string } | { readonly rev: number; readonly seen: string | null };

export interface MailCopyPorts {
    readonly db: Pick<MailDb, 'file' | 'rev' | 'seen' | 'copied' | 'sawCopy' | 'wipe'>;
    readonly dir: string;
    /** mail.json is an older Genie's: taken over before anything is written there. */
    readonly foreign: () => Promise<void>;
    readonly say: (line: string) => void;
    readonly quietMs?: number;
    readonly longestMs?: number;
    readonly firstMs?: number;
    readonly startWorker?: (source: string, workerData: unknown) => CopyWorker;
}

export interface MailCopyStop {
    readonly beginsMs?: number;
    /** The longest time in all counts from the stop itself, not from when the copy began: the system does not wait longer. */
    readonly fromTheStop?: boolean;
    readonly tellMs?: number;
    /** The stop goes on waiting: `left` is a smaller number each time, and `words` are for the person. */
    readonly waiting?: (left: number, words: string) => void;
}

export class MailCopier {
    readonly #ports: MailCopyPorts;
    #timer: ReturnType<typeof setTimeout> | null = null;
    /** When the first change came that no copy has. */
    #since: number | null = null;
    #soon = false;
    #running: Promise<void> | null = null;
    #worker: CopyWorker | null = null;
    #stopped = false;
    /** When the copy was last heard to go on. */
    #moved = 0;
    /** Whether the worker there is now has begun, and its step. */
    #begun = false;
    #step = 'begun';
    /** When the first one of a stop began. */
    #firstBegun: number | null = null;
    #startIsOver = false;
    /** A stop looks again: what it waits for has begun. */
    #look: (() => void) | null = null;
    /** Why the last try failed, when another program has the file. */
    #held: string | null = null;

    constructor(ports: MailCopyPorts) {
        this.#ports = ports;
        // What a crash kept from the copy, or an older Genie's work that could not be taken over yet.
        if (this.#owed()) this.changed();
    }

    /** The start is over: once Genie has been quiet for a moment the copy is looked at, and made when there is none that can be read. */
    startIsOver(): void {
        if (this.#stopped || this.#startIsOver) return;
        this.#startIsOver = true;
        setTimeout(() => { void this.#first(); }, this.#ports.firstMs ?? MAIL_COPY_FIRST_MS).unref?.();
    }

    async #first(): Promise<void> {
        while (this.#running) await this.#running;
        if (this.#stopped) return;
        this.#running = this.#once(true).finally(() => { this.#running = null; });
        await this.#running;
    }

    /** There is no copy at all; one that cannot be looked at now is not none. */
    #none(): boolean {
        try { return fileMark(join(this.#ports.dir, 'mail.json')) === null; } catch { return false; }
    }

    /** The copy lacks something, or is not ours. */
    #owed(): boolean {
        const { db, dir } = this.#ports;
        try { return db.copied !== db.rev || fileMark(join(dir, 'mail.json')) !== db.seen; } catch { return true; }
    }

    /** The mail changed. `soon`: something was deleted, and the copy still says it. */
    changed(soon = false): void {
        if (this.#stopped) return;
        const now = Date.now();
        this.#since ??= now;
        this.#soon ||= soon;
        const longest = this.#ports.longestMs ?? MAIL_COPY_LONGEST_MS;
        const most = this.#startIsOver && this.#none() ? Math.min(this.#ports.firstMs ?? MAIL_COPY_FIRST_MS, longest) : longest;
        const wait = this.#soon ? MAIL_COPY_SOON_MS : Math.max(0, Math.min(this.#ports.quietMs ?? MAIL_COPY_QUIET_MS, this.#since + most - now));
        if (this.#timer) clearTimeout(this.#timer);
        this.#timer = setTimeout(() => { this.#timer = null; void this.copy(); }, wait);
        this.#timer.unref?.();
    }

    /** One copy now, when there is something it lacks. One at a time: a second ask waits for the first and then looks again. */
    async copy(): Promise<void> {
        while (this.#running) await this.#running;
        if (!this.#owed()) return;
        this.#running = this.#once().finally(() => { this.#running = null; });
        await this.#running;
    }

    /** `onlyNone`: one that is there and can be read is left as it is; what it lacks keeps its own time. */
    async #once(onlyNone = false): Promise<void> {
        for (let tries = 0; tries < 2; tries += 1) {
            const [since, soon] = [this.#since, this.#soon];
            this.#since = null;
            this.#soon = false;
            const said = await this.#ask(onlyNone);
            if ('whole' in said) {
                this.#since = since ?? this.#since;
                this.#soon ||= soon;
                return;
            }
            // Nobody reads the database now: what a deletion could not empty meanwhile.
            this.#ports.db.wipe();
            this.#held = 'failed' in said && HELD.test(said.failed) ? said.failed : null;
            if ('failed' in said) {
                // A stop tries this one again, and says it once.
                if (this.#stopped && this.#held !== null) return;
                this.#ports.say(`the copy of the mail for older versions was not written: ${said.failed}`);
                // Not at once: the reason is mostly still there. The next change, or this wait, asks again.
                if (!this.#stopped) this.changed();
                return;
            }
            if ('foreign' in said) {
                try { await this.#ports.foreign(); } catch (error) {
                    this.#ports.say(`what an older Genie did with the mail was not taken over yet: ${(error as Error).message}`);
                    this.changed();
                    return;
                }
                continue;
            }
            this.#ports.db.sawCopy(said.seen, said.rev);
            if (this.#ports.db.rev !== said.rev) this.changed();
            return;
        }
        this.changed();
    }

    #ask(onlyNone: boolean): Promise<Said> {
        return new Promise((resolve) => {
            const start = this.#ports.startWorker ?? ((source: string, workerData: unknown): CopyWorker => new Worker(source, { eval: true, workerData }));
            let worker: CopyWorker;
            try {
                worker = start(MAIL_COPY_SOURCE, { db: this.#ports.db.file, json: join(this.#ports.dir, 'mail.json'), seen: this.#ports.db.seen, pid: process.pid, onlyNone });
            } catch (error) {
                resolve({ failed: (error as Error).message });
                return;
            }
            this.#worker = worker;
            this.#begun = false;
            this.#step = 'begun';
            this.#moved = performance.now();
            worker.unref();
            const end = (said: Said): void => { if (this.#worker === worker) this.#worker = null; resolve(said); };
            worker.on('message', (said: Said | Moving) => {
                this.#moved = performance.now();
                this.#firstBegun ??= this.#moved;
                const first = !this.#begun;
                this.#begun = true;
                if (!('moving' in said)) end(said);
                else if (said.at !== undefined) this.#step = said.at;
                if (first) this.#look?.();
            });
            worker.on('error', (error: Error) => end({ failed: error.message }));
            worker.on('exit', () => end({ failed: 'it was stopped' }));
        });
    }

    /** The last copy, at a clean stop. What is not ready when its time is over is left as it was, and that is said. */
    async stop(longestMs: number = MAIL_COPY_AT_STOP_MS, standsMs: number = MAIL_COPY_STANDS_MS, { beginsMs = MAIL_COPY_BEGINS_MS, fromTheStop = false, tellMs = MAIL_COPY_TELL_MS, waiting }: MailCopyStop = {}): Promise<void> {
        this.#stopped = true;
        if (this.#timer) clearTimeout(this.#timer);
        this.#timer = null;
        const asked = this.#moved = performance.now();
        // One that began before the stop is counted from the stop.
        this.#firstBegun = this.#worker !== null && this.#begun ? asked : null;
        let timer: ReturnType<typeof setTimeout> | undefined, over = false, tell = asked + Math.min(tellMs, TELL_FIRST_MS), left = Infinity;
        const late = new Promise<string>((r) => {
            const look = (): void => {
                clearTimeout(timer);
                // The first of a stop alone has that long to begin: one tried again, because another program holds the file, has what is left of the whole.
                const now = performance.now(), starting = this.#worker !== null && !this.#begun, waits = starting && this.#firstBegun === null, step = STEPS[this.#step] ?? this.#step;
                const begins = asked + beginsMs - now, all = (fromTheStop ? asked : this.#firstBegun ?? asked) + longestMs - now, still = starting ? Infinity : this.#moved + standsMs - now;
                if (waits && begins <= 0) return r(`had not begun within ${beginsMs} ms of the stop`);
                if ((!waits || fromTheStop) && all <= 0) return r(`was not ready within ${longestMs} ms of the stop, and was given up ${step}`);
                if (!waits && still <= 0) return r(`stood still for ${standsMs} ms at the stop, ${step}`);
                if (waiting && now >= tell) {
                    tell = now + tellMs;
                    left = Math.max(0, Math.min(left - 1, Math.ceil((waits && !fromTheStop ? begins + longestMs : all) / tellMs)));
                    waiting(left, waits ? NOT_BEGUN : BEGUN);
                }
                timer = setTimeout(look, Math.max(1, Math.min(waits ? (fromTheStop ? Math.min(begins, all) : begins) : Math.min(all, still), waiting ? tell - now : Infinity)));
            };
            this.#look = look;
            look();
        });
        const last = async (): Promise<null> => {
            for (;;) {
                await this.copy();
                if (this.#held === null || over) return null;
                await new Promise((r) => { setTimeout(r, HELD_AGAIN_MS); });
                if (over) return null;
            }
        };
        const why = await Promise.race([last(), late]);
        over = true;
        this.#look = null;
        clearTimeout(timer);
        if (why !== null) this.#ports.say(`the copy of the mail for older versions ${this.#held === null ? why : `was not put in place within ${longestMs} ms of the stop, because another program held the file (${this.#held})`}; ${this.#none() ? 'there is no earlier one' : 'the one before stays'}`);
        await this.#worker?.terminate();
    }
}
