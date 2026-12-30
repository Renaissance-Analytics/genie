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
    "const fs = require('node:fs');",
    "const { basename, dirname, join } = require('node:path');",
    "const { DatabaseSync } = require('node:sqlite');",
    'const { db: file, json, seen, pid } = workerData;',
    "const mark = (f) => { try { const s = fs.statSync(f); return s.size + ':' + s.mtimeMs; } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };",
    "const temp = json + '.' + pid + '.copy.tmp';",
    "const on = () => { parentPort.postMessage({ moving: true }); };",
    'const run = async () => {',
    '    if (mark(json) !== seen) return { foreign: true };',
    '    const dir = dirname(json);',
    // What a copy that was cut off left: this name's own, of any process.
    "    for (const name of fs.readdirSync(dir)) if (name.startsWith(basename(json) + '.') && name.endsWith('.copy.tmp')) fs.rmSync(join(dir, name), { force: true });",
    '    const db = new DatabaseSync(file, { readOnly: true });',
    "    const fd = fs.openSync(temp, 'w');",
    '    on();',
    '    let rev = 0;',
    '    try {',
    "        db.exec('BEGIN');",
    '        const part = db.prepare(\'SELECT value FROM meta WHERE key = ?\');',
    '        const of = (key) => { const row = part.get(key); return row ? row.value : null; };',
    "        rev = Number(of('rev'));",
    '        let text = \'{"messages":[\', first = true;',
    "        for (const row of db.prepare('SELECT message FROM mail ORDER BY seq, rowid').iterate()) {",
    "            text += (first ? '' : ',') + row.message; first = false;",
    "            if (text.length > 1048576) { fs.writeSync(fd, text); text = ''; on(); }",
    '        }',
    '        const cursors = {};',
    "        for (const row of db.prepare('SELECT participant, seq FROM cursors').all()) cursors[row.participant] = Number(row.seq);",
    '        text += \'],"cursors":\' + JSON.stringify(cursors);',
    "        for (const key of ['lastSeq', 'deletedKeys', 'v1Import']) { const value = of(key); if (value !== null) text += ',\"' + key + '\":' + value; }",
    "        text += ',\"copy\":' + JSON.stringify({ db: JSON.parse(of('moved')).db, rev, lastSeq: Number(of('lastSeq') ?? 0) }) + '}';",
    '        fs.writeSync(fd, text);',
    '        on();',
    "        db.exec('COMMIT');",
    '        fs.fsyncSync(fd);',
    '        on();',
    '    } finally { fs.closeSync(fd); db.close(); }',
    '    const own = mark(temp);',
    '    for (let n = 0; ; n += 1) {',
    '        if (mark(json) !== seen) { fs.rmSync(temp, { force: true }); return { foreign: true }; }',
    '        try { fs.renameSync(temp, json); break; } catch (e) {',
    // Windows: a scanner holds the file for a moment.
    "            if (n >= 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { fs.rmSync(temp, { force: true }); throw e; }",
    // Tried again is not standing still.
    '            on();',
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
/** After a deletion. */
export const MAIL_COPY_SOON_MS = 1_000;
/**
 * A CLEAN STOP WAITS FOR ITS COPY while it goes on (Tynn #1577): no longer than STANDS once it stands still, and never longer than AT_STOP
 * in all, which is also how long one is tried again that another program holds. That is below what the launcher gives a step of the host's stop that does not move (native/launcher/src/host.rs, StopBounds):
 * above it, a slow disk would have Genie ended in the middle of an update.
 */
export const MAIL_COPY_AT_STOP_MS = 30_000;
export const MAIL_COPY_STANDS_MS = 15_000;
/** Another program has the file, for example a virus scanner: a stop tries again. Nothing else that failed is mended by waiting. */
const HELD = /^(?:EPERM|EBUSY|EACCES)[:]|database is locked/;
const HELD_AGAIN_MS = 250;

type CopyWorker = Pick<Worker, 'on' | 'terminate' | 'unref'>;
type Moving = { readonly moving: true };
type Said = { readonly foreign: true } | { readonly failed: string } | { readonly rev: number; readonly seen: string | null };

export interface MailCopyPorts {
    readonly db: Pick<MailDb, 'file' | 'rev' | 'seen' | 'copied' | 'sawCopy' | 'wipe'>;
    readonly dir: string;
    /** mail.json is an older Genie's: taken over before anything is written there. */
    readonly foreign: () => Promise<void>;
    readonly say: (line: string) => void;
    readonly quietMs?: number;
    readonly longestMs?: number;
    readonly startWorker?: (source: string, workerData: unknown) => CopyWorker;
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
    /** Why the last try failed, when another program has the file. */
    #held: string | null = null;

    constructor(ports: MailCopyPorts) {
        this.#ports = ports;
        // What a crash kept from the copy, or an older Genie's work that could not be taken over yet.
        if (this.#owed()) this.changed();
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
        const wait = this.#soon ? MAIL_COPY_SOON_MS : Math.max(0, Math.min(this.#ports.quietMs ?? MAIL_COPY_QUIET_MS, this.#since + (this.#ports.longestMs ?? MAIL_COPY_LONGEST_MS) - now));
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

    async #once(): Promise<void> {
        for (let tries = 0; tries < 2; tries += 1) {
            this.#since = null;
            this.#soon = false;
            const said = await this.#ask();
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

    #ask(): Promise<Said> {
        return new Promise((resolve) => {
            const start = this.#ports.startWorker ?? ((source: string, workerData: unknown): CopyWorker => new Worker(source, { eval: true, workerData }));
            let worker: CopyWorker;
            try {
                worker = start(MAIL_COPY_SOURCE, { db: this.#ports.db.file, json: join(this.#ports.dir, 'mail.json'), seen: this.#ports.db.seen, pid: process.pid });
            } catch (error) {
                resolve({ failed: (error as Error).message });
                return;
            }
            this.#worker = worker;
            worker.unref();
            const end = (said: Said): void => { this.#worker = null; resolve(said); };
            worker.on('message', (said: Said | Moving) => { this.#moved = performance.now(); if (!('moving' in said)) end(said); });
            worker.on('error', (error: Error) => end({ failed: error.message }));
            worker.on('exit', () => end({ failed: 'it was stopped' }));
        });
    }

    /** The last copy, at a clean stop. What is not ready when its time is over is left as it was, and that is said. */
    async stop(longestMs: number = MAIL_COPY_AT_STOP_MS, standsMs: number = MAIL_COPY_STANDS_MS): Promise<void> {
        this.#stopped = true;
        if (this.#timer) clearTimeout(this.#timer);
        this.#timer = null;
        const began = this.#moved = performance.now();
        let timer: ReturnType<typeof setTimeout> | undefined, over = false;
        const late = new Promise<string>((r) => {
            const look = (): void => {
                const now = performance.now(), all = began + longestMs - now, still = this.#moved + standsMs - now;
                if (all <= 0) r(`was not ready within ${longestMs} ms of the stop`);
                else if (still <= 0) r(`stood still for ${standsMs} ms at the stop`);
                else timer = setTimeout(look, Math.min(all, still));
            };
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
        clearTimeout(timer);
        if (why !== null) this.#ports.say(`the copy of the mail for older versions ${this.#held === null ? why : `was not put in place within ${longestMs} ms of the stop, because another program held the file (${this.#held})`}; the one before stays`);
        await this.#worker?.terminate();
    }
}
