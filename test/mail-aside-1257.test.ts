/**
 * A DAMAGED mail.db WHOSE RENAME IS REFUSED (Tynn #1257), as Windows does while another program has it open: an ordinary error, the
 * database whole in its place with its log, and the next try loses nothing, also when only its log went.
 */
import type * as Fs from 'node:fs';
import { closeSync, existsSync, openSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mintAgentId } from '../src/core/identity.js';
import { InboxStore, type InboxStoreOptions } from '../src/main/inbox-store.js';
import { closeMail, rmHome, waitsForTheCopy } from './helpers/mail.js';

/** These tests start the worker that copies the mail. */
waitsForTheCopy();

/** `refuse`: a rename the system refuses. `asked`: before a file is looked for. */
const fs = vi.hoisted(() => ({ refuse: null as ((from: string, to: string) => boolean) | null, asked: null as ((path: string) => void) | null }));
vi.mock('node:fs', async (original) => {
    const real = await original<typeof Fs>();
    const renameSync: typeof real.renameSync = (from, to) => {
        if (fs.refuse?.(String(from), String(to))) throw Object.assign(new Error(`EBUSY: resource busy or locked, rename '${String(from)}'`), { code: 'EBUSY' });
        real.renameSync(from, to);
    };
    const existsSync: typeof real.existsSync = (path) => { fs.asked?.(String(path)); return real.existsSync(path); };
    return { ...real, default: { ...real, renameSync, existsSync }, renameSync, existsSync };
});

let home: string;
const [a, b] = [mintAgentId(), mintAgentId()];
const box = (): string => join(home, 'runtime', 'inbox');
const db = (): string => join(box(), 'mail.db');
const WHY = 'another program is using the file, for example a backup or a virus scanner';
let ms = 0;
const open = (options: InboxStoreOptions = {}): Promise<InboxStore> => InboxStore.open(home, () => new Date(Date.UTC(2026, 11, 26) + (ms += 1)).toISOString(), () => null, { say: () => undefined, copy: { quietMs: 3_600_000, longestMs: 3_600_000 }, openWaits: [], againMs: 3_600_000, ...options });
const send = (on: InboxStore, text: string) => on.send({ from: a, to: b, text });
const texts = (on: InboxStore): string[] => on.all().map((m) => m.text);
const aside = (): string[] => readdirSync(box()).filter((n) => n.startsWith('mail.db.damaged-')).sort();
const breakIt = (): void => { const d = new DatabaseSync(db()); d.exec("INSERT INTO mail VALUES ('broken', 9, 9, '{ not a message')"); d.close(); };

beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'mail-aside-')); });
afterEach(async () => { fs.refuse = null; fs.asked = null; closeMail(home); await rmHome(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

/** One message in the database and its copy; a later one, and the damage, only in the database's log. */
async function laterOnlyInTheLog(): Promise<{ main: Buffer; log: Buffer }> {
    const first = await open();
    await send(first, 'in the copy');
    await first.copyNow();
    closeMail(home);
    const store = await open();
    await send(store, 'later');
    breakIt();
    const was = { main: readFileSync(db()), log: readFileSync(`${db()}-wal`) };
    expect(was.log.includes('later')).toBe(true);
    expect(was.main.includes('later')).toBe(false);
    closeMail(home);
    const back = (): void => { writeFileSync(db(), was.main); writeFileSync(`${db()}-wal`, was.log); };
    back();
    // Closing it empties the log into it. Here that was refused, as it is while somebody else has it open: both are as they were.
    fs.asked = (path) => { if (path === `${db()}-wal`) { fs.asked = null; back(); } };
    return was;
}

describe('a damaged database that cannot be set aside', () => {
    it('its log was renamed and it was refused: the log is put back, both are whole, and the next try has all of it', async () => {
        const was = await laterOnlyInTheLog();
        const tried: string[] = [];
        // Of the database only: what the person is to be told is written beside it, before (Tynn #1684).
        fs.refuse = (from) => { if (from.startsWith(db())) tried.push(from.slice(db().length)); return from === db(); };
        const store = await open();
        expect(tried.slice(0, 2)).toEqual(['-wal', '']);
        expect(store.closed()?.why).toBe(WHY);
        expect(store.closed()?.damaged).toBeUndefined();
        expect(aside()).toEqual([]);
        expect(readFileSync(db()).equals(was.main)).toBe(true);
        expect(readFileSync(`${db()}-wal`).equals(was.log)).toBe(true);
        fs.refuse = null;
        expect(await store.openNow()).toEqual({ ok: true });
        expect(texts(store)).toEqual(['in the copy', 'later']);
        expect(aside().length).toBeGreaterThan(0);
    });

    it('its log was renamed and could not be put back, as after a crash between the two: the next try loses nothing', async () => {
        await laterOnlyInTheLog();
        fs.refuse = (from) => from === db() || from.includes('.damaged-');
        const store = await open();
        expect(store.closed()?.why).toBe(WHY);
        expect(existsSync(db())).toBe(true);
        expect(existsSync(`${db()}-wal`)).toBe(false);
        expect(aside().some((n) => n.endsWith('-wal'))).toBe(true);
        fs.refuse = null;
        expect(await store.openNow()).toEqual({ ok: true });
        expect(texts(store)).toEqual(['in the copy', 'later']);
        await send(store, 'and on');
        closeMail(home);
        expect(texts(await open())).toEqual(['in the copy', 'later', 'and on']);
    });

    // Nothing is made up here: the system itself allows or refuses the rename.
    async function damagedAndCopied(): Promise<void> {
        const store = await open();
        await send(store, 'in the copy');
        await store.copyNow();
        await send(store, 'later');
        closeMail(home);
        breakIt();
    }

    it('while a reader like the one that makes the copy has it open: Windows refuses and nothing has moved, elsewhere it is set aside; nothing is lost', async () => {
        await damagedAndCopied();
        const reader = new DatabaseSync(db(), { readOnly: true });
        try {
            reader.exec('BEGIN');
            reader.prepare('SELECT count(*) FROM mail').get();
            const store = await open();
            if (process.platform === 'win32') {
                expect(store.closed()?.why).toBe(WHY);
                expect(existsSync(db())).toBe(true);
                expect(aside()).toEqual([]);
                expect(reader.prepare('SELECT count(*) AS n FROM mail').get()).toEqual({ n: 3 });
                reader.close();
                expect(await store.openNow()).toEqual({ ok: true });
            } else {
                expect(store.closed()).toBeNull();
                reader.close();
            }
            expect(texts(store)).toEqual(['in the copy', 'later']);
            expect(aside().length).toBeGreaterThan(0);
            await send(store, 'and on');
            closeMail(home);
            expect(texts(await open())).toEqual(['in the copy', 'later', 'and on']);
        } finally { try { reader.close(); } catch { /* it is closed */ } }
    });

    it('while a scanner that lets others rename has it open, it is set aside', async () => {
        await damagedAndCopied();
        const scanner = openSync(db(), 'r');
        try {
            const store = await open();
            expect(store.closed()).toBeNull();
            expect(texts(store)).toEqual(['in the copy', 'later']);
            expect(aside().length).toBeGreaterThan(0);
        } finally { closeSync(scanner); }
    });
});
