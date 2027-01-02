/**
 * THE MAIL, ONE ROW A MESSAGE (Tynn #1257): moved out of mail.json whole or not at all, kept through a kill at any moment, and never
 * lost, doubled or brought back by going to an older Genie and forward again. The older Genie here is the store 2.0.0-beta.69.1
 * shipped (fixtures/inbox-store-69-1.ts), on the same folder.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, rmdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { needsYouCount, noticeClass } from '../src/core/deck.js';
import { mintAgentId } from '../src/core/identity.js';
import { mailClosedDeckItem } from '../src/core/mail-closed.js';
import { AgentStoresService } from '../src/main/agent-stores-host.js';
import { answerDeck, type DeckAnswerPorts } from '../src/main/deck-answer.js';
import { InboxStore, type InboxMessage, type InboxStoreOptions } from '../src/main/inbox-store.js';
import { MAIL_COPY_SOURCE } from '../src/main/mail-copy.js';
import { InboxStore as Older } from './fixtures/inbox-store-69-1.js';
import { COPY_WAIT_MS, closeMail, rmHome, waitsForTheCopy } from './helpers/mail.js';

/** These tests start the worker that copies the mail. */
waitsForTheCopy();

let home: string;
let said: string[];
const [a, b, c] = [mintAgentId(), mintAgentId(), mintAgentId()];
const box = (): string => join(home, 'runtime', 'inbox');
const json = (): string => join(box(), 'mail.json');
const db = (): string => join(box(), 'mail.db');
const NOW = '2026-12-26T12:00:00.000Z';
const never = { quietMs: 3_600_000, longestMs: 3_600_000 };
const open = (options: InboxStoreOptions = {}): Promise<InboxStore> => InboxStore.open(home, () => NOW, () => null, { say: (l) => { said.push(l); }, copy: never, ...options });
const older = (): Promise<Older> => Older.open(home, () => NOW);
/** Genie is killed: nothing more is written, no copy made. */
const kill = (): void => { closeMail(home); };
const texts = (mail: readonly { readonly text: string }[]): string[] => mail.map((m) => m.text);
const send = (on: InboxStore | Older, from: string, to: string, text: string) => on.send({ from: from as never, to: to as never, text });
/** As genie-host has it: only mail not read yet is handed on. */
const seen = <T extends InboxStore | Older>(on: T): T => { on.setVisibility(() => true); return on; };
/** This much mail, there before Genie starts: the start moves it in one write, where as many sends are as many writes to the disk. */
const mailBefore = async (count: number, from: string, to: string, text: (i: number) => string): Promise<void> => {
    await mkdir(box(), { recursive: true });
    const messages = Array.from({ length: count }, (_, i) => ({ seq: i + 1, id: `msg_before_${i + 1}`, from, to, text: text(i), attachments: [], sentAt: NOW, readAt: null }));
    writeFileSync(json(), JSON.stringify({ messages, cursors: {}, lastSeq: count }));
};
const reads = async (on: InboxStore | Older, who: string): Promise<string[]> => texts((await on.receive({ participant: who as never })).messages);

beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'mail-1257-')); said = []; });
afterEach(async () => { vi.restoreAllMocks(); await rmHome(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

describe('the move out of mail.json', () => {
    it('everything 69.1 kept is there: messages, who read what, names of deleted mail; mail.json is untouched', async () => {
        const was = await older();
        for (let i = 0; i < 30; i += 1) await send(was, a, i % 3 ? b : c, `note ${i}`);
        await was.receive({ participant: b, limit: 7 });
        await was.send({ from: 'app:genie:councils' as never, to: b, text: 'x', key: 'k1', app: { source: { kind: 'genie', id: 'councils', name: 'Councils', workspaceId: 'w' }, label: 'l', subject: 's', level: 'info' } });
        await was.deleteThread('app:genie:councils' as never, b);
        const before = await readFile(json(), 'utf8'), at = statSync(json()).mtimeMs;
        const now = await open();
        expect(existsSync(db())).toBe(true);
        expect(now.snapshot()).toEqual(was.snapshot());
        expect(texts(now.unread(b))).toEqual(texts(was.unread(b)));
        expect([await readFile(json(), 'utf8'), statSync(json()).mtimeMs]).toEqual([before, at]);
        kill();
        const again = await open();
        expect(again.snapshot()).toEqual(was.snapshot());
        const next = await send(again, a, b, 'the next one');
        expect(next.seq).toBe(32);
    });

    it('a send writes that message and not the rest', async () => {
        await mailBefore(400, a, b, (i) => `note ${i} `.padEnd(3000, 'x'));
        const store = await open();
        expect(store.all()).toHaveLength(400);
        const wal = (): number => { try { return statSync(`${db()}-wal`).size; } catch { return 0; } };
        const before = wal();
        await send(store, a, b, 'one more');
        expect(existsSync(db())).toBe(true);
        expect(wal() - before).toBeLessThan(100_000);
    });

    it.each([
        ['made and never filled', () => { writeFileSync(db(), ''); }],
        ['killed before the commit', () => { const d = new DatabaseSync(db()); d.exec("PRAGMA journal_mode = WAL; CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta VALUES ('owner', 'nobody')"); d.close(); }],
    ])('%s: it is done again, whole', async (_when, leave) => {
        const was = await older();
        for (let i = 0; i < 5; i += 1) await send(was, a, b, `note ${i}`);
        leave();
        const store = await open();
        expect(texts(store.all())).toEqual(['note 0', 'note 1', 'note 2', 'note 3', 'note 4']);
        kill();
        expect(texts((await open()).all())).toHaveLength(5);
        expect(existsSync(db())).toBe(true);
    });

    it('a move that does not come out the same is dropped: the mail stays in mail.json and goes on there', async () => {
        await mkdir(box(), { recursive: true });
        const twice = { id: 'msg_1', from: a, to: b, text: 'one', attachments: [], sentAt: NOW, readAt: null };
        writeFileSync(json(), JSON.stringify({ messages: [{ seq: 1, ...twice }, { seq: 2, ...twice, text: 'two' }], cursors: {} }));
        const store = await open();
        expect(existsSync(db())).toBe(false);
        expect(said.join()).toContain('the mail stays in mail.json');
        await send(store, a, b, 'three');
        expect(texts(JSON.parse(await readFile(json(), 'utf8')).messages)).toEqual(['one', 'two', 'three']);
    });

    it('a first mail.json that cannot be read is left as it is: Genie starts, sends nothing, and says why', async () => {
        await mkdir(box(), { recursive: true });
        writeFileSync(json(), '{ "messages": [');
        const store = await open({ openWaits: [] });
        expect(store.closed()?.why).toBe('the file with the mail cannot be read now');
        await expect(send(store, a, b, 'x')).rejects.toThrow('nothing was sent');
        await store.close();
        expect(readdirSync(box())).toEqual(['mail.json']);
        expect(await readFile(json(), 'utf8')).toBe('{ "messages": [');
    });
});

describe('killed while it writes', () => {
    it('no message that was said to be kept is missing, and the file is whole', async () => {
        await send(await older(), a, b, 'the first');
        await open();
        kill();
        const child = join(home, 'w.cjs');
        await writeFile(child, `const { DatabaseSync } = require('node:sqlite'); const fs = require('node:fs');
const d = new DatabaseSync(process.argv[2]); d.exec('PRAGMA synchronous = FULL');
const add = d.prepare('INSERT INTO mail VALUES (?, ?, 2, ?)');
for (let n = Number(process.argv[3]); ; n += 1) { add.run('m' + n, n, JSON.stringify({ seq: n, id: 'm' + n, from: 'x', to: 'y', text: 'z'.repeat(3000), attachments: [], sentAt: 't', readAt: null })); fs.writeSync(1, n + String.fromCharCode(10)); }`);
        let from = 2, told = 0;
        for (let round = 0; round < 4; round += 1) {
            const p = spawn(process.execPath, [child, db(), String(from)], { stdio: ['ignore', 'pipe', 'inherit'] });
            let text = '';
            const some = new Promise<void>((r) => { p.stdout.on('data', (d: Buffer) => { text += d.toString(); if (text.split('\n').length > 5 + round) r(); }); });
            const closed = new Promise((r) => { p.on('close', r); });
            await some;
            p.kill('SIGKILL');
            await closed;
            told = Number(text.split('\n').slice(0, -1).at(-1));
            const store = await open();
            expect(store.all().filter((m) => m.seq <= told)).toHaveLength(told);
            from = store.all().at(-1)!.seq + 1;
            kill();
        }
    }, 60_000);

    it('a write the disk refused is thrown; the message is written with the next one', async () => {
        const store = await open();
        const other = new DatabaseSync(db());
        other.exec("CREATE TRIGGER full BEFORE INSERT ON mail WHEN NEW.message LIKE '%no room%' BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
        await expect(send(store, a, b, 'no room')).rejects.toThrow('disk is full');
        other.exec('DROP TRIGGER full');
        other.close();
        await send(store, a, b, 'after it');
        kill();
        expect(texts((await open()).all())).toEqual(['no room', 'after it']);
    });

    it('a damaged database is set aside, never removed; the mail comes from the copy and nothing stops the start', async () => {
        const store = await open();
        await send(store, a, b, 'in the copy');
        await store.close();
        const bytes = readFileSync(db());
        writeFileSync(db(), Buffer.concat([Buffer.from('not a database at all'), bytes.subarray(21)]));
        const back = await open();
        expect(texts(back.all())).toEqual(['in the copy']);
        expect(readdirSync(box()).filter((n) => n.startsWith('mail.db.damaged-'))).not.toEqual([]);
        expect(said.join()).toContain('damaged');
        await send(back, a, b, 'and on');
        kill();
        expect(texts((await open()).all())).toEqual(['in the copy', 'and on']);
    });

    it('what the copy lacks and the damaged one still gives is kept', async () => {
        const store = await open();
        await send(store, a, b, 'in the copy');
        await store.copyNow();
        await send(store, a, b, 'later');
        kill();
        const d = new DatabaseSync(db());
        d.exec("INSERT INTO mail VALUES ('broken', 9, 9, '{ not a message')");
        d.close();
        expect(texts((await open()).all())).toEqual(['in the copy', 'later']);
        expect(said.join()).toContain('1 messages its copy did not have');
    });

    /** Damaged, with one message its copy does not have. */
    async function brokenWithMore(): Promise<string> {
        const store = await open();
        await send(store, a, b, 'in the copy');
        await store.copyNow();
        await send(store, a, b, 'later');
        kill();
        const d = new DatabaseSync(db());
        d.exec("INSERT INTO mail VALUES ('broken', 9, 9, '{ not a message')");
        d.close();
        return readFileSync(json(), 'utf8');
    }
    const aside = (): string[] => readdirSync(box()).filter((n) => n.includes('.damaged-'));

    it('while the copy cannot be read, the damaged one stays where it is; then all of it is in the mail', async () => {
        const copy = await brokenWithMore();
        writeFileSync(json(), '{ "messages": [');
        const back = await open({ openWaits: [1, 1] });
        expect(back.closed()?.why).toBe('the file with the mail cannot be read now');
        expect(existsSync(db())).toBe(true);
        expect(aside()).toEqual([]);
        expect(readFileSync(json(), 'utf8')).toBe('{ "messages": [');
        writeFileSync(json(), copy);
        expect(await back.openNow()).toEqual({ ok: true });
        expect(texts(back.all())).toEqual(['in the copy', 'later']);
        expect(aside().length).toBeGreaterThan(0);
    });

    it('one try that cannot read the copy loses nothing for the next', async () => {
        const copy = await brokenWithMore();
        rmSync(json());
        await mkdir(json());
        setTimeout(() => { rmdirSync(json()); writeFileSync(json(), copy); }, 300);
        const back = await open();
        expect([back.closed(), texts(back.all())]).toEqual([null, ['in the copy', 'later']]);
    });

    it('what only the damaged one had is in mail.json before it is set aside: a crash right after loses nothing', async () => {
        await brokenWithMore();
        await open();
        kill();
        expect(texts(JSON.parse(readFileSync(json(), 'utf8')).messages)).toEqual(['in the copy', 'later']);
        for (const end of ['', '-wal', '-shm']) rmSync(db() + end, { force: true });
        expect(texts((await open()).all())).toEqual(['in the copy', 'later']);
    });
});

describe('a database that cannot be opened now', () => {
    /** Another program has the whole file, as a backup may. */
    const hold = (): DatabaseSync => { const d = new DatabaseSync(db()); d.exec('PRAGMA locking_mode = EXCLUSIVE'); d.exec('BEGIN EXCLUSIVE'); d.exec("INSERT INTO meta VALUES ('held', '1')"); return d; };
    const quick = { openWaits: [1], againMs: 3_600_000 };
    async function held(): Promise<DatabaseSync> {
        await send(await open(), a, b, 'kept');
        kill();
        return hold();
    }

    it('is asked for again, and nobody hears of a short one', async () => {
        const other = await held();
        setTimeout(() => { other.close(); }, 300);
        const store = await open();
        expect([store.closed(), texts(store.all())]).toEqual([null, ['kept']]);
    }, 15_000);

    it('Genie starts without it and says why; nothing is sent, read or begun in mail.json meanwhile', async () => {
        const other = await held();
        const before = existsSync(json());
        const store = await open(quick);
        const why = 'another program is using the file, for example a backup or a virus scanner';
        expect(store.closed()?.why).toBe(why);
        for (const did of [send(store, a, b, 'x'), store.receive({ participant: b }), store.deleteThread(a, b), store.peerRead('s2', ['x'], NOW), store.receiveFromStation({ station: 's2', stationName: 'Two', id: '1', from: a, to: b, text: 'x', sentAt: NOW })]) {
            await expect(did).rejects.toThrow(why);
        }
        expect(existsSync(json())).toBe(before);
        expect(await store.openNow()).toEqual({ ok: false, reason: `The agents’ mail still cannot be opened: ${why}.` });
        const heard = vi.fn(), changed: string[] = [];
        store.onOpen(heard);
        store.onChanged((c) => { changed.push(...texts(c.put)); });
        other.close();
        expect(await store.openNow()).toEqual({ ok: true });
        expect(store.closed()).toBeNull();
        expect(heard).toHaveBeenCalledTimes(1);
        expect(changed).toEqual(['kept']);
        expect(texts((await store.receive({ participant: b })).messages)).toEqual(['kept']);
    }, 15_000);

    it('it opens by itself once it can', async () => {
        const other = await held();
        const store = await open({ openWaits: [], againMs: 50 });
        expect(store.closed()).not.toBeNull();
        other.close();
        await vi.waitFor(() => { expect(store.closed()).toBeNull(); }, 10_000);
        expect(texts(store.all())).toEqual(['kept']);
    }, 15_000);

    it('the person is told with one button, which opens it or says why not', async () => {
        const item = mailClosedDeckItem({ why: 'the disk is full', since: 5 });
        expect([noticeClass(item), needsYouCount([item]), item.title]).toEqual(['action', 1, 'The agents’ mail cannot be opened']);
        expect(item.why).toContain('Reason: the disk is full.');
        let answer: { ok: true } | { ok: false; reason: string } = { ok: true };
        const openMail = vi.fn(async () => answer);
        const ports = { deckItems: () => [item], openMail } as unknown as DeckAnswerPorts;
        await answerDeck({ kind: 'deck.answer', item, optionId: 'open' }, ports);
        expect(openMail).toHaveBeenCalledTimes(1);
        answer = { ok: false, reason: 'still held' };
        await expect(answerDeck({ kind: 'deck.answer', item, optionId: 'open' }, ports)).rejects.toThrow('still held');
        const source = readFileSync('src/main/genie-host.ts', 'utf8');
        expect(source).toContain('...mailClosed(),');
        expect(source).toContain('openMail: (empty) => (empty ? own.inbox.startEmpty() : own.inbox.openNow()),');
    });
});

describe('the first move, from a mail.json that is damaged', () => {
    /** No mail in it, and nobody has written it for `age` ms. */
    async function wreck(text: string, age: number): Promise<void> {
        await mkdir(box(), { recursive: true });
        writeFileSync(json(), text);
        const at = new Date(Date.now() - age);
        utimesSync(json(), at, at);
    }
    const now = { openWaits: [], againMs: 3_600_000 };
    const options = (store: InboxStore) => (mailClosedDeckItem(store.closed()!).answer as unknown as { options: { id: string; label: string }[] }).options.map((o) => o.label);

    it.each([['no JSON', '{ "messages": ['], ['JSON that is no mail', '[]']])('%s: the person may start with an empty mailbox, and the file is kept beside it', async (_name, text) => {
        await wreck(text, 3_600_000);
        const store = await open(now);
        expect(store.closed()?.why).toBe('the file with the mail is damaged');
        expect(options(store)).toEqual(['Try again', 'Start with an empty mailbox']);
        const shown = mailClosedDeckItem(store.closed()!).why ?? '';
        expect(shown).toContain('The damaged file is kept beside it.');
        expect(shown).not.toMatch(/JSON|Move it|mail\.json/);
        // Nothing but that press sets it aside.
        expect((await store.openNow()).ok).toBe(false);
        expect([readdirSync(box()), readFileSync(json(), 'utf8')]).toEqual([['mail.json'], text]);
        expect(await store.startEmpty()).toEqual({ ok: true });
        expect([store.closed(), store.all()]).toEqual([null, []]);
        const kept = readdirSync(box()).filter((n) => n.startsWith('mail.json.damaged-'));
        expect(kept).toHaveLength(1);
        expect(readFileSync(join(box(), kept[0]!), 'utf8')).toBe(text);
        await send(store, a, b, 'the first');
        kill();
        expect(texts((await open()).all())).toEqual(['the first']);
    });

    it('it is refused when the file can be read by then, or is another one', async () => {
        await wreck('{ "messages": [', 3_600_000);
        const store = await open(now);
        await wreck('{ "messages": [ {', 3_600_000);
        expect(await store.startEmpty()).toEqual({ ok: false, reason: 'The file with the mail has changed since, so nothing was set aside. Look again.' });
        expect(readdirSync(box())).toEqual(['mail.json']);
        writeFileSync(json(), JSON.stringify({ messages: [{ seq: 1, id: 'msg_1', from: a, to: b, text: 'whole again', attachments: [], sentAt: NOW, readAt: null }], cursors: {} }));
        expect((await store.startEmpty()).ok).toBe(false);
        expect(readdirSync(box())).toEqual(['mail.json']);
        expect(await store.openNow()).toEqual({ ok: true });
        expect(texts(store.all())).toEqual(['whole again']);
        expect((await store.startEmpty()).ok).toBe(false);
        expect(texts(store.all())).toEqual(['whole again']);
    });

    it('it is refused when that very file can be read again', async () => {
        const whole = JSON.stringify({ messages: [], cursors: {} }), at = new Date(Date.now() - 3_600_000);
        await wreck(`${whole.slice(0, -1)} `, 3_600_000);
        utimesSync(json(), at, at);
        const store = await open(now);
        expect(options(store)).toEqual(['Try again', 'Start with an empty mailbox']);
        // The same size and time: which file it is does not tell the two apart.
        writeFileSync(json(), whole);
        utimesSync(json(), at, at);
        expect(await store.startEmpty()).toEqual({ ok: false, reason: 'The file with the mail can be read again, so nothing was set aside. Genie opens it by itself.' });
        expect(readdirSync(box())).toEqual(['mail.json']);
    });

    it('it is not offered for a file somebody may still be writing, or one that may not be read', async () => {
        await wreck('{ "messages": [', 0);
        const store = await open(now);
        expect(options(store)).toEqual(['Try again']);
        expect((await store.startEmpty()).ok).toBe(false);
        expect(readdirSync(box())).toEqual(['mail.json']);
        rmSync(json());
        await mkdir(json());
        utimesSync(json(), new Date(0), new Date(0));
        expect((await store.openNow()).ok).toBe(false);
        expect(options(store)).toEqual(['Try again']);
    });

    it('why it is closed never names a file, a folder or what a program said', async () => {
        await wreck('{ "messages": [', 0);
        const why = (await open(now)).closed()!.why;
        expect(why).not.toMatch(/[\\/]|JSON|json|Move/);
    });

    it('its button is the one that sets aside, and no other does', async () => {
        const item = mailClosedDeckItem({ why: 'the file with the mail is damaged', since: 5, damaged: '1:1' });
        const openMail = vi.fn(async () => ({ ok: true as const }));
        const ports = { deckItems: () => [item], openMail } as unknown as DeckAnswerPorts;
        await answerDeck({ kind: 'deck.answer', item, optionId: 'empty' }, ports);
        await answerDeck({ kind: 'deck.answer', item, optionId: 'open' }, ports);
        expect(openMail.mock.calls).toEqual([[true], [false]]);
    });
});

describe('the copy older versions read', () => {
    it('69.1 opens it: the same mail, the same unread, and its next number is above all', async () => {
        const store = seen(await open());
        for (let i = 0; i < 9; i += 1) await send(store, a, i % 2 ? b : c, `note ${i}`);
        await reads(store, b);
        await store.close();
        const back = seen(await older());
        expect(back.all()).toEqual(JSON.parse(await readFile(json(), 'utf8')).messages);
        expect(texts(back.all())).toHaveLength(9);
        expect([texts(back.unread(b)), texts(back.unread(c))]).toEqual([[], ['note 0', 'note 2', 'note 4', 'note 6', 'note 8']]);
        expect((await send(back, a, b, 'on 69.1')).seq).toBe(10);
    });

    it('is made once the mail was quiet for a while, at the latest after the longest wait, and not per message', async () => {
        const made: number[] = [];
        const { Worker } = await import('node:worker_threads');
        const store = await open({ copy: { quietMs: 400, longestMs: 1_500, startWorker: (source, workerData) => { made.push(Date.now()); return new Worker(source, { eval: true, workerData }); } } });
        const began = Date.now();
        while (Date.now() - began < 1_900) { await send(store, a, b, 'x'); await new Promise((r) => { setTimeout(r, 50); }); }
        expect(made.length).toBe(1);
        expect(made[0]! - began).toBeGreaterThanOrEqual(1_400);
        // One that began late has read all of it, and then no second is owed: what comes after it is in place is in no copy yet.
        await vi.waitFor(() => { expect(existsSync(json())).toBe(true); }, COPY_WAIT_MS);
        await send(store, a, b, 'after the first');
        await vi.waitFor(() => { expect(made.length).toBe(2); expect(JSON.parse(readFileSync(json(), 'utf8')).messages).toHaveLength(store.all().length); }, COPY_WAIT_MS);
        await new Promise((r) => { setTimeout(r, 900); });
        expect(made.length).toBe(2);
    });

    it('a clean stop makes it, and does not wait longer than its limit', async () => {
        const store = await open();
        await send(store, a, b, 'the last one');
        await store.close();
        expect(texts(JSON.parse(await readFile(json(), 'utf8')).messages)).toEqual(['the last one']);
        // One that never answers.
        const stuck = await open({ copy: { ...never, startWorker: () => ({ on: () => undefined, unref: () => undefined, terminate: async () => 0 }) as never } });
        await send(stuck, a, b, 'after');
        const began = Date.now();
        await stuck.close(200, 200, { beginsMs: 200 });
        expect(Date.now() - began).toBeLessThan(2_000);
        expect(texts(JSON.parse(await readFile(json(), 'utf8')).messages)).toEqual(['the last one']);
        expect(said.join()).toContain('had not begun within 200 ms');
    });

    it('a stop with nothing new writes nothing', async () => {
        await send(await older(), a, b, 'x');
        const at = statSync(json()).mtimeMs;
        await (await open()).close();
        expect(existsSync(db())).toBe(true);
        expect(statSync(json()).mtimeMs).toBe(at);
    });

    it('a deletion while it is made does not wait for it, and its words are out of the log once it is done', async () => {
        const store = await open();
        await send(store, a, b, 'a secret of ours');
        // The copy is at its reading.
        const reader = new DatabaseSync(db(), { readOnly: true });
        reader.exec('BEGIN');
        reader.prepare('SELECT count(*) FROM mail').get();
        const began = Date.now();
        await store.deleteThread(a, b);
        expect(Date.now() - began).toBeLessThan(1_000);
        const log = () => readFileSync(`${db()}-wal`, 'latin1') + readFileSync(db(), 'latin1');
        expect(log()).toContain('a secret of ours');
        reader.exec('COMMIT');
        reader.close();
        await store.copyNow();
        expect(log()).not.toContain('a secret of ours');
    });

    it('a deletion reaches it at once', async () => {
        const store = await open();
        await send(store, a, b, 'a secret of ours');
        await store.copyNow();
        expect(await readFile(json(), 'utf8')).toContain('a secret of ours');
        await store.deleteThread(a, b);
        await vi.waitFor(async () => { expect(await readFile(json(), 'utf8')).not.toContain('a secret of ours'); }, COPY_WAIT_MS);
    });

    it('the worker is source that runs as text, with no import of ours', () => {
        expect(MAIL_COPY_SOURCE).toContain('renameSync');
        expect(() => new Function('require', MAIL_COPY_SOURCE)).not.toThrow();
    });

    it('a file of another\'s is seen before anything is read or written: no database is opened for it', async () => {
        await mkdir(box(), { recursive: true });
        writeFileSync(json(), 'theirs');
        const { Worker } = await import('node:worker_threads');
        const worker = new Worker(MAIL_COPY_SOURCE, { eval: true, workerData: { db: join(box(), 'not-there.db'), json: json(), seen: '1:1', pid: 1 } });
        expect(await new Promise((heard) => { worker.on('message', (said: object) => { if (!('moving' in said)) heard(said); }); })).toEqual({ foreign: true });
        expect([readdirSync(box()), readFileSync(json(), 'utf8')]).toEqual([['mail.json'], 'theirs']);
    });
});

describe('damaged, and no new database can be made', () => {
    it('what was still read of it is in the mail, and in mail.json', async () => {
        const store = await open();
        await send(store, a, b, 'in the copy');
        await store.copyNow();
        await send(store, a, b, 'later');
        kill();
        const d = new DatabaseSync(db());
        d.exec("INSERT INTO mail VALUES ('broken', 9, 9, '{ not a message')");
        d.close();
        // The move does not come out: one message twice in the copy.
        const copy = JSON.parse(readFileSync(json(), 'utf8'));
        writeFileSync(json(), JSON.stringify({ ...copy, messages: [...copy.messages, copy.messages[0]] }));
        const back = await open();
        expect(existsSync(db())).toBe(false);
        expect(new Set(texts(back.all()))).toEqual(new Set(['in the copy', 'later']));
        expect(readFileSync(json(), 'utf8')).toContain('later');
        await send(back, a, b, 'and on');
        expect(readFileSync(json(), 'utf8')).toContain('and on');
    });
});

describe('back to 69.1 and forward again', () => {
    /** An update that fails its check: the new version took the mail, did a little, and 69.1 is back on the mail.json it left. */
    async function rolledBack(): Promise<Older> {
        const first = seen(await older());
        for (const t of ['one', 'two', 'three']) await send(first, a, b, t);
        await reads(first, b);
        await send(first, a, b, 'four');
        const store = seen(await open());
        await send(store, c, a, 'said on the new version');
        expect(await reads(store, b)).toEqual(['four']);
        kill();
        return seen(await older());
    }

    it('nothing is lost and nobody gets anything twice', async () => {
        const back = await rolledBack();
        await send(back, a, b, 'five');
        expect(await reads(back, b)).toEqual(['four', 'five']);
        await send(back, a, b, 'six');
        await send(back, b, c, 'for c');
        const store = seen(await open());
        expect(texts(store.all()).sort()).toEqual(['five', 'for c', 'four', 'one', 'said on the new version', 'six', 'three', 'two']);
        expect(new Set(store.all().map((m) => m.seq)).size).toBe(8);
        expect(await reads(store, b)).toEqual(['six']);
        expect(await reads(store, c)).toEqual(['for c']);
        expect(await reads(store, a)).toEqual(['said on the new version']);
        expect([await reads(store, a), await reads(store, b), await reads(store, c)]).toEqual([[], [], []]);
        // And what comes now reaches everybody.
        await send(store, a, b, 'seven');
        expect(await reads(store, b)).toEqual(['seven']);
    });

    it('a second start takes nothing over again', async () => {
        const back = await rolledBack();
        await send(back, a, b, 'five');
        const first = (await open()).snapshot();
        kill();
        said = [];
        expect((await open()).snapshot()).toEqual(first);
        expect(said.join()).not.toContain('taken over');
    });

    it('what the person deleted on 69.1 stays deleted, and what they deleted here does not come back', async () => {
        const back = await rolledBack();
        await back.deleteThread(a, b);
        await send(back, a, b, 'a new start');
        const store = await open();
        expect(texts(store.all())).toEqual(['said on the new version', 'a new start']);
        await store.copyNow();
        await store.deleteThread(a, b);
        kill();
        // 69.1 on a copy that still has it, before the deletion reached it.
        await send(await older(), b, c, 'on 69.1');
        expect(texts((await open()).all())).toEqual(['said on the new version', 'on 69.1']);
    });

    it('a mail.json that is new or from long ago deletes nothing', async () => {
        const was = await older();
        await send(was, a, b, 'one');
        const longAgo = await readFile(json(), 'utf8');
        for (const t of ['two', 'three']) await send(was, a, b, t);
        await open();
        kill();
        for (const text of [longAgo, JSON.stringify({ messages: [], cursors: {} })]) {
            await writeFile(json(), text);
            expect(texts((await open()).all())).toEqual(['one', 'two', 'three']);
            kill();
        }
    });

    it('mail to another workstation that 69.1 delivered is not sent again, and a repeat from one is still a repeat', async () => {
        const store = await open();
        const mine = await store.send({ from: a, to: 'agent-there' as never, text: 'to the other one', outbound: { station: 's2' } });
        await store.receiveFromStation({ station: 's2', stationName: 'Two', id: 'their-1', from: 'agent-there' as never, to: b, text: 'from there', sentAt: NOW });
        await store.close();
        const back = await older();
        await back.settleOutbound(mine.id, { state: 'delivered' });
        await back.receiveFromStation({ station: 's2', stationName: 'Two', id: 'their-2', from: 'agent-there' as never, to: b, text: 'the second', sentAt: NOW });
        const again = await open();
        expect(again.outboundFor()).toEqual([]);
        const repeat = await again.receiveFromStation({ station: 's2', stationName: 'Two', id: 'their-2', from: 'agent-there' as never, to: b, text: 'the second', sentAt: NOW });
        expect(repeat.repeat).toBe(true);
        expect(texts(again.all())).toEqual(['to the other one', 'from there', 'the second']);
    });

    it('named mail sent on both sides is one', async () => {
        const app = { source: { kind: 'genie' as const, id: 'councils', name: 'Councils', workspaceId: 'w' }, label: 'l', subject: 's', level: 'info' as const };
        const named = (on: InboxStore | Older) => on.send({ from: 'app:genie:councils' as never, to: b, text: 'a vote waits', key: 'vote-1', app });
        await send(await older(), a, b, 'before');
        await named(await open());
        kill();
        const back = seen(await older());
        await named(back);
        expect(await reads(back, b)).toEqual(['before', 'a vote waits']);
        const store = seen(await open());
        expect(texts(store.all())).toEqual(['before', 'a vote waits']);
        expect(await reads(store, b)).toEqual([]);
    });
});

describe('a mail.json an older Genie left that cannot be read', () => {
    /** 69.1 wrote after this version did, and this is what is in its file now. */
    async function left(text: string, age: number): Promise<void> {
        await send(await open(), a, b, 'here');
        kill();
        await mkdir(box(), { recursive: true });
        writeFileSync(json(), text);
        const at = (Date.now() - age) / 1000;
        utimesSync(json(), at, at);
    }

    it.each([['cut off', '{ "messages": ['], ['no mail', '{}'], ['nothing', 'null']])('damaged (%s): it is set aside, not written over, and the mail goes on', async (_what, text) => {
        await left(text, 3_600_000);
        const store = await open();
        expect(texts(store.all())).toEqual(['here']);
        const aside = readdirSync(box()).filter((n) => n.startsWith('mail.json.damaged-'));
        expect(aside).toHaveLength(1);
        expect(readFileSync(join(box(), aside[0]!), 'utf8')).toBe(text);
        expect(said.join()).toContain('set aside');
        await store.copyNow();
        expect(texts(JSON.parse(readFileSync(json(), 'utf8')).messages)).toEqual(['here']);
    });

    it('written a moment ago, perhaps not to its end: it is left, no copy goes over it, and it is taken over once it is whole', async () => {
        await left('{ "messages": [', 0);
        const store = await open();
        await send(store, a, b, 'and on');
        await store.copyNow();
        expect(readFileSync(json(), 'utf8')).toBe('{ "messages": [');
        expect(said.join()).toContain('looked at again');
        writeFileSync(json(), JSON.stringify({ messages: [{ seq: 1, id: 'msg_theirs', from: a, to: c, text: 'theirs', attachments: [], sentAt: NOW, readAt: null }], cursors: {} }));
        await store.copyNow();
        expect(texts(store.all())).toEqual(['here', 'and on', 'theirs']);
        expect(texts(JSON.parse(readFileSync(json(), 'utf8')).messages)).toEqual(['here', 'and on', 'theirs']);
    });

    it('one that may not be read now is left too, and asked for again after a while', async () => {
        await left(JSON.stringify({ messages: [], cursors: {} }), 3_600_000);
        // No timer of its own: its look would come after the kill and say the line waited for below.
        const store = await open();
        await store.copyNow();
        kill();
        rmSync(json());
        await mkdir(json());
        const again = await open({ copy: { quietMs: 200, longestMs: 400 } });
        expect(said.join()).toContain('looked at again');
        expect(readdirSync(box()).filter((n) => n.includes('damaged'))).toEqual([]);
        expect(statSync(json()).isDirectory()).toBe(true);
        // The opening says the same line. Looked at once more and still not to be read: only what is asked for after that finds it gone.
        said = [];
        await vi.waitFor(() => { expect(said.join()).toContain('was not taken over yet'); }, COPY_WAIT_MS);
        rmdirSync(json());
        await vi.waitFor(() => { expect(texts(JSON.parse(readFileSync(json(), 'utf8')).messages)).toEqual(['here']); }, COPY_WAIT_MS);
        await again.close();
    });
});

describe('two programs at the mail at once', () => {
    it('what an older Genie writes in the moment after the copy is never taken for ours', async () => {
        const theirs = JSON.stringify({ messages: [{ seq: 1, id: 'msg_theirs', from: a, to: c, text: 'theirs', attachments: [], sentAt: NOW, readAt: null }], cursors: {} });
        const { Worker } = await import('node:worker_threads');
        let once = true;
        const store = await open({ copy: { ...never, startWorker: (source, workerData) => {
            const between = once ? source.replace('fs.renameSync(temp, json);', `fs.renameSync(temp, json); fs.writeFileSync(json, ${JSON.stringify(theirs)});`) : source;
            expect(between === source).toBe(!once);
            once = false;
            return new Worker(between, { eval: true, workerData });
        } } });
        await send(store, a, b, 'ours');
        await store.copyNow();
        expect(readFileSync(json(), 'utf8')).toBe(theirs);
        await store.copyNow();
        expect(texts(store.all())).toEqual(['ours', 'theirs']);
        expect(texts(JSON.parse(readFileSync(json(), 'utf8')).messages)).toEqual(['ours', 'theirs']);
    });

    it('nor what it writes while the copy waits for whoever holds the file', async () => {
        const theirs = JSON.stringify({ messages: [{ seq: 1, id: 'msg_theirs', from: a, to: c, text: 'theirs', attachments: [], sentAt: NOW, readAt: null }], cursors: {} });
        const { Worker } = await import('node:worker_threads');
        let once = true;
        const store = await open({ copy: { ...never, startWorker: (source, workerData) => {
            // The first try is refused, as Windows does while the file is open somewhere, and they write before the next one.
            const held = once ? source.replace('fs.renameSync(temp, json);', `if (n === 0) { fs.writeFileSync(json, ${JSON.stringify(theirs)}); throw Object.assign(new Error('held'), { code: 'EBUSY' }); } fs.renameSync(temp, json);`) : source;
            expect(held === source).toBe(!once);
            once = false;
            return new Worker(held, { eval: true, workerData });
        } } });
        await send(store, a, b, 'ours');
        await store.copyNow();
        expect(texts(store.all())).toEqual(['ours', 'theirs']);
        expect(texts(JSON.parse(readFileSync(json(), 'utf8')).messages)).toEqual(['ours', 'theirs']);
    });

    it('the one before writes nothing more: its send is refused, and the next one has all that was kept', async () => {
        const first = await open();
        await send(first, a, b, 'kept');
        // Another process, so nothing here closes it: its handle is still open.
        const other = new DatabaseSync(db());
        other.prepare("UPDATE meta SET value = 'the next genie-host' WHERE key = 'owner'").run();
        other.close();
        await expect(send(first, a, b, 'too late')).rejects.toThrow('another Genie has opened the mail since; nothing was written');
        kill();
        expect(texts((await open()).all())).toEqual(['kept']);
    });

    it('a 69.1 host that is not quite gone writes mail.json: its mail arrives here, and the copy does not go over it', async () => {
        const was = await older();
        await send(was, a, b, 'one');
        const store = await open();
        const heard: string[] = [];
        store.onSend((_to, m) => { heard.push(m.text); });
        await send(store, a, b, 'two');
        await send(was, a, b, 'said late by the old one');
        await store.copyNow();
        expect(heard).toEqual(['two', 'said late by the old one']);
        const all = ['one', 'two', 'said late by the old one'];
        expect(texts(store.all())).toEqual(all);
        expect(texts(JSON.parse(await readFile(json(), 'utf8')).messages)).toEqual(all);
        kill();
        expect(texts((await open()).all())).toEqual(all);
    });
});

describe('what the windows are told of a change', () => {
    const service = (inbox: InboxStore) => {
        const events: { appended: InboxMessage[]; updated: InboxMessage[]; removed: string[] }[] = [];
        const s = new AgentStoresService({
            inbox, attention: { snapshot: () => ({}), onChange: () => () => {}, onLeave: () => () => {} }, knowledge: {},
            approvals: { onChange: () => () => {}, deckItems: () => [], autoApproved: () => [], lastCancelled: () => [] },
        } as never);
        s.onEvent((e) => { if (e.store === 'inbox' && e.kind === 'delta') events.push(e as never); });
        return events;
    };

    it('what changed, without a look at the rest', async () => {
        await mailBefore(200, a, c, (i) => `note ${i}`);
        const store = await open();
        expect(store.all()).toHaveLength(200);
        const version = new Set<string>();
        const hidden = new Set<string>();
        store.setVisibility((m) => !hidden.has(m.to), () => version);
        const events = service(store);
        const walk = vi.spyOn(Map.prototype, 'keys');
        let sent: InboxMessage;
        try {
            sent = await send(store, a, b, 'x');
            expect(walk).not.toHaveBeenCalled();
        } finally { walk.mockRestore(); }
        expect(events).toMatchObject([{ appended: [{ id: sent.id }], updated: [], removed: [] }]);
        await store.receive({ participant: b });
        expect(events[1]).toMatchObject({ appended: [], updated: [{ id: sent.id, readAt: NOW }], removed: [] });
        await store.deleteThread(a, b);
        expect(events[2]).toMatchObject({ appended: [], updated: [], removed: [sent.id] });
    });

    it('mail of a workspace that sleeps is not told, and is once it wakes', async () => {
        const store = await open();
        let version: ReadonlySet<string> = new Set([b]);
        store.setVisibility((m) => !version.has(m.to), () => version);
        const events = service(store);
        await send(store, a, b, 'while it sleeps');
        expect(events.flatMap((e) => texts(e.appended))).toEqual([]);
        version = new Set();
        await send(store, a, c, 'after');
        expect(events.flatMap((e) => texts(e.appended)).sort()).toEqual(['after', 'while it sleeps']);
    });
});
