/**
 * MAIL AFTER A DAMAGED DATABASE (Tynn #1684). The copy of the mail was given up when the worker that makes it had not begun after 15 s
 * of a stop; with no copy, a damaged database opened as an empty mailbox and nobody was told. Now: a first copy is made soon after the
 * start; a stop waits for a worker that has not begun, and says so as it waits; and the person is told what was lost and where it is.
 */
import { existsSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { resolveDeckAnswer } from '../src/core/deck-resolve.js';
import { mintAgentId } from '../src/core/identity.js';
import { MAIL_LOST_DECK_ID, isKeptMail, mailLostDeckItem, type MailLost } from '../src/core/mail-lost.js';
import { stopProgress } from '../src/core/stop-progress.js';
import { answerDeck, type DeckAnswerPorts } from '../src/main/deck-answer.js';
import { InboxStore, type InboxStoreOptions } from '../src/main/inbox-store.js';
import { MAIL_COPY_AT_STOP_MS, MAIL_COPY_BEGINS_MS, MAIL_COPY_STANDS_MS, MAIL_COPY_SYSTEM_STOP, MAIL_COPY_TELL_MS } from '../src/main/mail-copy.js';
import { MailDb } from '../src/main/mail-db.js';
import { readMailLost } from '../src/main/mail-lost.js';
import { COPY_WAIT_MS, closeMail, heardOf, rmHome, tookSinceHeard, waitsForTheCopy } from './helpers/mail.js';

/** These tests start the worker that copies the mail. */
waitsForTheCopy();

let home: string; let said: string[]; let made: number;
const [a, b] = [mintAgentId(), mintAgentId()];
const NOW = '2026-12-26T12:00:00.000Z';
const box = (): string => join(home, 'runtime', 'inbox');
const at = (name: string): string => join(box(), name);
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'mail-1684-')); said = []; made = 0; });
afterEach(async () => { await rmHome(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

const never = { quietMs: 3_600_000, longestMs: 3_600_000, firstMs: 3_600_000 };
/** The product's own worker, after `before`. */
const open = (copy: InboxStoreOptions['copy'] = never, before = '', options: InboxStoreOptions = {}): Promise<InboxStore> => InboxStore.open(home, () => NOW, () => null, {
    say: (l) => { said.push(l); }, ...options,
    copy: { ...copy, startWorker: (source, workerData) => { made += 1; return heardOf(new Worker(`${before}\n${source}`, { eval: true, workerData })); } },
});
const beginsAfter = (ms: number): string => `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${ms});`;
const send = (on: InboxStore, text: string) => on.send({ from: a as never, to: b as never, text });
const texts = (on: InboxStore): string[] => on.all().map((m) => m.text);
const copied = (): string[] => (JSON.parse(readFileSync(at('mail.json'), 'utf8')) as { messages: Array<{ text: string }> }).messages.map((m) => m.text);
const took = async (what: () => Promise<unknown>): Promise<number> => { const from = Date.now(); await what(); return Date.now() - from; };
/** Its first page is no database any more: nothing of it can be read. */
const damage = (): void => { const bytes = readFileSync(at('mail.db')); writeFileSync(at('mail.db'), Buffer.concat([Buffer.from('not a database at all'), bytes.subarray(21)])); };
const pause = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });

describe('a stop, while the worker of the copy has not begun', () => {
    it('waits for it, past the time one may stand still: the copy is there, and the mail comes back from it', async () => {
        const store = await open(never, beginsAfter(3_000));
        await send(store, 'in the copy');
        await store.close(20_000, 500);
        expect(copied()).toEqual(['in the copy']);
        damage();
        expect(texts(await open())).toEqual(['in the copy']);
    });

    it('says so as it waits, each time with less left, and then how far the copy is', async () => {
        const heard: Array<[number, string]> = [];
        const store = await open(never, beginsAfter(2_000));
        await send(store, 'in the copy');
        await store.close(20_000, 1_500, { tellMs: 300, waiting: (left, words) => { heard.push([left, words]); } });
        expect(heard.length).toBeGreaterThan(3);
        expect(heard[0]![1]).toBe('Saving a copy of the agents’ mail. On a busy disk this can take a minute.');
        const lefts = heard.map(([left]) => left);
        expect(new Set(lefts).size, 'the launcher takes only a change for progress').toBe(lefts.length);
    });

    it('has a longest time for that too: the log says which step it waited for, and the copy before stays', async () => {
        const first = await open(); await send(first, 'before'); await first.close(); closeMail(home);
        const store = await open(never, beginsAfter(20_000)); await send(store, 'after');
        expect(await took(() => store.close(20_000, 200, { beginsMs: 800 }))).toBeLessThan(5_000);
        expect(copied()).toEqual(['before']);
        expect(said.join()).toContain('had not begun within 800 ms of the stop; the one before stays');
    });

    it('with no copy before it, the log does not say that one stays', async () => {
        const store = await open(never, beginsAfter(20_000)); await send(store, 'after');
        await store.close(20_000, 200, { beginsMs: 400 });
        expect(said.join()).toContain('there is no earlier one');
        expect(said.join()).not.toContain('the one before stays');
    });

    it('one that DIED ends the wait at once', async () => {
        const store = await open(never, 'process.exit(3);'); await send(store, 'after');
        expect((await tookSinceHeard(() => store.close(20_000, 15_000))).since).toBeLessThan(3_000);
        expect(said.join()).toContain('it was stopped');
    });

    it('one that has begun and then stands still is given up as before, and the log names the step', async () => {
        const wait = 'const fs0 = require("node:fs"); const sync0 = fs0.fsyncSync; fs0.fsyncSync = (fd) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20000); sync0(fd); };';
        const store = await open(never, wait); await send(store, 'after');
        expect((await tookSinceHeard(() => store.close(20_000, 500))).since).toBeLessThan(6_000);
        expect(said.join()).toMatch(/stood still for 500 ms at the stop, while it was written to the disk/);
    });

    it('the times: one constant for "not begun", told more often than the launcher needs, all of it within what an update gives the host', () => {
        const source = (...path: string[]): string => readFileSync(join(__dirname, '..', ...path), 'utf8');
        const host = source('src', 'main', 'genie-host.ts'), launcher = source('native', 'launcher', 'src', 'host.rs');
        const stall = Number(/DEFAULT: StopBounds = StopBounds [{] stall: Duration::from_secs[(]([0-9]+)[)]/.exec(launcher)?.[1]) * 1_000;
        const gone = Number(/HOST_GONE: Duration = Duration::from_secs[(]([0-9]+)[)]/.exec(launcher)?.[1]) * 1_000;
        const of = (name: string): number => Number(new RegExp(`const ${name} = ([0-9_]+);`).exec(host)?.[1]?.replaceAll('_', ''));
        expect(MAIL_COPY_BEGINS_MS).toBe(60_000);
        expect(MAIL_COPY_TELL_MS + 10_000).toBeLessThan(stall);
        expect(MAIL_COPY_STANDS_MS + 10_000).toBeLessThan(stall);
        expect(of('QUIT_READING_MS') + 30_000 + MAIL_COPY_BEGINS_MS + MAIL_COPY_AT_STOP_MS + of('SAVES_ON_STOP_MS')).toBeLessThan(gone);
    });

    it('genie-host tells the launcher; a stop the system asks for (SIGTERM, SIGINT) waits no longer than before', () => {
        const host = readFileSync(join(__dirname, '..', 'src', 'main', 'genie-host.ts'), 'utf8'), close = host.slice(host.indexOf('await own.inbox.close('), host.indexOf("stopping.step('saves')"));
        expect(close).toContain("stopping.step('mail', left, words)");
        expect(close).toMatch(/why === 'SIGTERM' \|\| why === 'SIGINT' \? MAIL_COPY_SYSTEM_STOP : /);
        expect(MAIL_COPY_SYSTEM_STOP).toEqual({ beginsMs: 15_000, fromTheStop: true });
        const written: string[] = [];
        const progress = stopProgress('x', { pid: 7, now: () => 1, write: (_f, text) => { written.push(text); } });
        progress.step('mail', 12, 'Saving a copy.'); progress.step('saves');
        expect(written.map((w) => JSON.parse(w) as unknown)).toEqual([{ pid: 7, step: 'mail', remaining: 12, at: 1, said: 'Saving a copy.' }, { pid: 7, step: 'saves', remaining: 0, at: 1 }]);
    });
});

describe('the first copy', () => {
    const soon = { ...never, firstMs: 150 };
    it('is made once the start is over, with no other wait: a Genie that is then killed has it', async () => {
        const store = await open(soon);
        await send(store, 'in the copy');
        await pause(700);
        expect([made, existsSync(at('mail.json'))], 'nothing before the start is over').toEqual([0, false]);
        store.startIsOver();
        expect(made, 'and nothing on its path').toBe(0);
        await vi.waitFor(() => { expect(copied()).toEqual(['in the copy']); }, COPY_WAIT_MS);
        closeMail(home); damage();
        expect(texts(await open())).toEqual(['in the copy']);
    });

    it('mail that comes in while there is none yet is in it soon too', async () => {
        const store = await open(soon);
        store.startIsOver();
        await vi.waitFor(() => { expect(copied()).toEqual([]); }, COPY_WAIT_MS);
        await rm(at('mail.json'));
        await send(store, 'later');
        await vi.waitFor(() => { expect(copied()).toEqual(['later']); }, COPY_WAIT_MS);
    });

    it('one that is there and can be read is left alone, also when it lacks something: that keeps its own time', async () => {
        const first = await open(); await send(first, 'before'); await first.close(); closeMail(home);
        const store = await open(soon); await send(store, 'after');
        const was = statSync(at('mail.json')).mtimeMs;
        store.startIsOver();
        await vi.waitFor(() => { expect(made).toBe(2); }, COPY_WAIT_MS);
        await pause(700);
        expect([statSync(at('mail.json')).mtimeMs, copied(), made]).toEqual([was, ['before'], 2]);
    });

    it('one of ours that cannot be read any more is made again', async () => {
        const first = await open(); await send(first, 'kept'); await first.close(); closeMail(home);
        const s = statSync(at('mail.json'));
        writeFileSync(at('mail.json'), Buffer.alloc(s.size));
        // The disk lost its bytes, not its size and time: it is still the file this database knows.
        const d = new DatabaseSync(at('mail.db')), now = statSync(at('mail.json')); d.prepare("UPDATE meta SET value = ? WHERE key = 'seen'").run(JSON.stringify(`${now.size}:${now.mtimeMs}`)); d.close();
        const store = await open(soon);
        store.startIsOver();
        await vi.waitFor(() => { expect(copied()).toEqual(['kept']); }, COPY_WAIT_MS);
        expect(texts(store)).toEqual(['kept']);
    });

    it('one an older Genie left damaged is set aside, and a whole one made', async () => {
        const first = await open(); await send(first, 'kept'); await first.close(); closeMail(home);
        const hourAgo = new Date(Date.now() - 3_600_000);
        writeFileSync(at('mail.json'), '{ "messages": ['); utimesSync(at('mail.json'), hourAgo, hourAgo);
        const store = await open(soon);
        store.startIsOver();
        await vi.waitFor(() => { expect(copied()).toEqual(['kept']); }, COPY_WAIT_MS);
        expect(readdirSync(box()).filter((n) => n.startsWith('mail.json.damaged-'))).toHaveLength(1);
    });

    it('mail that opens only after the start gets it too', async () => {
        const first = await open(); await send(first, 'kept'); closeMail(home);
        const other = new DatabaseSync(at('mail.db'));
        other.exec('PRAGMA locking_mode = EXCLUSIVE'); other.exec('BEGIN EXCLUSIVE'); other.exec("INSERT INTO meta VALUES ('held', '1')");
        const store = await open(soon, '', { openWaits: [], againMs: 3_600_000 });
        expect(store.closed()).not.toBeNull();
        store.startIsOver();
        other.close();
        expect(await store.openNow()).toEqual({ ok: true });
        await vi.waitFor(() => { expect(copied()).toEqual(['kept']); }, COPY_WAIT_MS);
    });

    it('genie-host says that its start is over when its agents are back, in both ways a start ends', () => {
        const host = readFileSync(join(__dirname, '..', 'src', 'main', 'genie-host.ts'), 'utf8');
        const ends = host.split('\n').filter((l) => l.includes('updateHold.back()'));
        expect(ends).toHaveLength(2);
        for (const line of ends) expect(line).toContain('own.inbox.startIsOver()');
    });
});

describe('a damaged database', () => {
    const lostBy = async (copy: boolean): Promise<InboxStore> => {
        const store = await open(); await send(store, 'first');
        if (copy) { await store.copyNow(); const then = new Date('2026-12-26T11:30:00.000Z'); utimesSync(at('mail.json'), then, then); }
        closeMail(home); damage();
        return open();
    };
    const kept = (): string => readdirSync(box()).find((n) => /^mail[.]db[.]damaged-[0-9]+$/.test(n))!;

    it('and no copy: a new empty mailbox, said with where the old file is; the log speaks of no copy', async () => {
        const store = await lostBy(false);
        expect(texts(store)).toEqual([]);
        expect(store.lost()).toEqual({ at: NOW, kept: kept(), copyAt: null, more: 0 });
        expect(said.join()).toContain('there was no copy of it');
        expect(said.join()).not.toContain('taken from its copy');
        await send(store, 'it works');
        expect(texts(store)).toEqual(['it works']);
    });

    it('and a copy: how old the copy is', async () => {
        // The copy's time was changed here, so it is read as another's first: that is what a restored file looks like too.
        const store = await lostBy(true);
        expect(texts(store)).toEqual(['first']);
        expect(store.lost()).toEqual({ at: NOW, kept: kept(), copyAt: '2026-12-26T11:30:00.000Z', more: 0 });
    });

    it('what the damaged one still gave is counted', async () => {
        const store = await open(); await send(store, 'in the copy'); await store.copyNow(); await send(store, 'later'); closeMail(home);
        const d = new DatabaseSync(at('mail.db')); d.exec("INSERT INTO mail VALUES ('broken', 9, 9, '{ not a message')"); d.close();
        const back = await open();
        expect(texts(back)).toEqual(['in the copy', 'later']);
        expect(back.lost()?.more).toBe(1);
    });

    /** One message in the copy, one only in the damaged database, which can still be read. */
    const oneLater = async (): Promise<string> => {
        const store = await open(); await send(store, 'in the copy'); await store.copyNow();
        const then = new Date('2026-12-26T11:30:00.000Z'); utimesSync(at('mail.json'), then, then);
        await send(store, 'later'); closeMail(home);
        const d = new DatabaseSync(at('mail.db')); d.exec("INSERT INTO mail VALUES ('broken', 9, 9, '{ not a message')"); d.close();
        return then.toISOString();
    };
    /** As the store opens it, with what writes mail.json and what the time is. */
    const openDb = async (writeJson: (mail: unknown) => Promise<void>, now = NOW) => MailDb.open({
        dir: box(), now: () => now, say: (line: string) => { said.push(line); }, waits: [], writeJson,
        readJson: async () => (existsSync(at('mail.json')) ? JSON.parse(readFileSync(at('mail.json'), 'utf8')) : { messages: [], cursors: {} }),
    } as never);
    const refuse = async (): Promise<void> => { throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }); };
    const write = async (mail: unknown): Promise<void> => { writeFileSync(at('mail.json'), JSON.stringify(mail)); };

    it('mail.json that could not be written at first: what the damaged one gave is counted once, however often it is tried', async () => {
        const then = await oneLater();
        for (let i = 0; i < 3; i += 1) await expect(openDb(refuse)).rejects.toThrow('EBUSY');
        const back = await openDb(write);
        expect(back!.mail.messages.map((m) => m.text)).toEqual(['in the copy', 'later']);
        expect(readMailLost(box())).toEqual({ at: NOW, kept: kept(), copyAt: then, more: 1 });
        back!.db.close();
    });

    it('mail.json was written and the move was cut off, twice: the count and the time of the copy stay', async () => {
        const then = await oneLater();
        // Cut off right after mail.json is written: the damaged one is still in its place at the next try.
        const cutOff = async (mail: unknown): Promise<void> => { await write(mail); throw new Error('cut off'); };
        await expect(openDb(cutOff)).rejects.toThrow('cut off');
        // The next one has nothing to write, and cannot set the damaged one aside: there is a folder where it would go.
        const now = '2026-12-26T12:00:05.000Z', inTheWay = `mail.db.damaged-${now.replace(/[^0-9]/g, '')}`;
        await mkdir(join(box(), inTheWay, 'x'), { recursive: true });
        await expect(openDb(write, now)).rejects.toThrow();
        await rm(join(box(), inTheWay), { recursive: true });
        const back = await openDb(write, '2026-12-26T12:00:09.000Z');
        expect(back!.mail.messages.map((m) => m.text)).toEqual(['in the copy', 'later']);
        expect(readMailLost(box())).toEqual({ at: NOW, kept: kept(), copyAt: then, more: 1 });
        back!.db.close();
    });

    it('is said until the person closes it: after a restart too, and not after that', async () => {
        const store = await lostBy(false), was = store.lost();
        closeMail(home);
        const again = await open();
        expect(again.lost()).toEqual(was);
        const told: unknown[] = [];
        const off = again.onLost(() => { told.push(again.lost()); });
        expect(await again.dismissLost()).toBe(true);
        expect(told, 'every window hears of it at once').toEqual([null]);
        off();
        expect([again.lost(), existsSync(at(was!.kept))]).toEqual([null, true]);
        closeMail(home);
        expect((await open()).lost()).toBeNull();
    });

    it('one that was cut off before the old file was set aside goes on with what it wrote: the copy is as old as it was then', async () => {
        const store = await open(); await send(store, 'first'); await store.copyNow(); closeMail(home); damage();
        const cut = { at: '2026-12-26T11:59:00.000Z', kept: 'mail.db.damaged-1', copyAt: '2026-12-26T08:00:00.000Z', more: 3 };
        writeFileSync(at('mail-lost.json'), JSON.stringify(cut));
        expect((await open()).lost()).toEqual({ ...cut, kept: kept() });
    });

    it('genie-host tells its windows and the phone when the notice goes', () => {
        const host = readFileSync(join(__dirname, '..', 'src', 'main', 'genie-host.ts'), 'utf8');
        expect(host).toContain('own.inbox.onLost(() => phoneRegistry.touch())');
        expect(host).toContain('own.inbox.onLost(listener)');
    });

    it('CONTROL: mail that opens as it should says nothing', async () => {
        const store = await open(); await send(store, 'x'); closeMail(home);
        const back = await open();
        expect([back.lost(), await back.dismissLost()]).toEqual([null, false]);
    });

    it('a file that is not there any more is not said to be kept', async () => {
        const store = await lostBy(false), name = store.lost()!.kept;
        closeMail(home); await rm(at(name));
        expect((await open()).lost()).toBeNull();
    });
});

describe('the notice of it', () => {
    const none: MailLost = { at: NOW, kept: 'mail.db.damaged-20261226120000000', copyAt: null, more: 0 };
    const optionsOf = (item: DeckItem) => (item.answer.kind === 'inline' ? item.answer.options : []);
    const why = (lost: MailLost): string => mailLostDeckItem(lost, (at) => at.slice(0, 16)).why ?? '';

    it('stays until it is closed, with a button that shows the file', () => {
        const item = mailLostDeckItem(none);
        expect([item.id, item.notice, item.priority, item.title]).toEqual([MAIL_LOST_DECK_ID, 'action', 'high', 'The agents’ mail was damaged']);
        expect(optionsOf(item).map((o) => o.label)).toEqual(['Show the old file', 'Dismiss']);
    });

    it('says in plain words what happened, and names no file', () => {
        expect(why(none)).toBe('Genie could not read the agents’ mail any more, and there was no copy to take it from. So Genie started with a new, empty mailbox.\nThe old file is kept.');
        expect(why({ ...none, copyAt: '2026-12-26T11:30:00.000Z' })).toBe('Genie could not read the agents’ mail any more, so it took the mail from its copy of 2026-12-26T11:30.\nMail after that time is only in the old file, which is kept.');
        expect(why({ ...none, copyAt: '2026-12-26T11:30:00.000Z', more: 2 })).toContain('Genie could still read 2 later messages in the old file, and they are here too. Any others are only in the old file, which is kept.');
        expect(why({ ...none, more: 1 })).toContain('Genie could still read 1 message in the old file, and it is here.');
        for (const lost of [none, { ...none, more: 1 }, { ...none, copyAt: NOW, more: 2 }]) expect(JSON.stringify(mailLostDeckItem(lost))).not.toMatch(/mail[.]db|JSON|json|database|SQL/);
    });

    it('its two buttons', async () => {
        const item: DeckItem = mailLostDeckItem(none), calls: string[] = [];
        const [show, dismiss] = optionsOf(item).map((o) => o.id);
        expect([resolveDeckAnswer(item, show!), resolveDeckAnswer(item, dismiss!)]).toEqual([{ kind: 'show-kept-mail' }, { kind: 'dismiss-mail-lost' }]);
        const ports = (window: boolean): DeckAnswerPorts => ({
            deckItems: () => [item], mailLost: { kept: () => none.kept, dismiss: async () => { calls.push('dismiss'); return true; } },
            ...(window ? { mainErrors: { dismiss: () => true, showKeptMail: async (name: string) => { calls.push(name); return null; } } } : {}),
        }) as unknown as DeckAnswerPorts;
        const press = (option: string, window = true) => answerDeck({ kind: 'deck.answer', item: { id: item.id }, optionId: option } as never, ports(window));
        await press(show!); await press(dismiss!);
        expect(calls).toEqual([none.kept, 'dismiss']);
        await expect(press(show!, false)).rejects.toThrow('The old file is on the computer Genie runs on. Open Genie there to see it.');
    });

    it('a window shows only a file of this kind, whatever it is asked for', () => {
        expect(['mail.db.damaged-20261226120000000', 'mail.db', '../mail.db.damaged-1', 'mail.db.damaged-1/../../x', 'C:/x', ''].map(isKeptMail)).toEqual([true, false, false, false, false, false]);
    });
});
