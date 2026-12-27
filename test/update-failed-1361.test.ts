import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveDeckAnswer } from '../src/core/deck-resolve.js';
import { noticeClass } from '../src/core/deck.js';
import { memoryPair } from '../src/core/line-transport.js';
import { dismissMainError, MainErrorBook } from '../src/core/main-errors.js';
import { updateIsIn, type UpdateFailedRecord, type UpdateFailedSource } from '../src/core/update-failed.js';
import { SessionEngineClient } from '../src/main/session-engine-client.js';
import { SessionEngineServer } from '../src/main/session-engine-server.js';
import { SessionHost } from '../src/main/session-host.js';
import { updateFailedFile } from '../src/main/update-failed-file.js';
import { updateLogToOpen } from '../src/main/update-log.js';
import { UpdatesService, writeUpdateFailed } from '../src/main/updates-host.js';

/**
 * AN UPDATE THAT WAS NOT INSTALLED IS SAID UNTIL THE PERSON PUTS IT AWAY (Tynn #1361). It was cleared when the first window
 * had been told, so closing that window lost it.
 */
const TOKEN = 'f'.repeat(64);
let home: string, logs: string[];
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'genie-1361-update-')); logs = []; mkdirSync(join(home, 'runtime')); mkdirSync(join(home, 'logs')); });
afterEach(() => { rmSync(home, { recursive: true, force: true }); });
const FILE = () => join(home, 'runtime', 'update-failed.json');
const failed = (more: Partial<UpdateFailedRecord> = {}): UpdateFailedRecord => ({ at: 42, reason: 'Genie was still running after 30 s.', log: join(home, 'logs', 'genie-updater.log'), to: '2.0.0-beta.70', from: '2.0.0-beta.69', ...more });
const source = (running = '2.0.0-beta.69') => updateFailedFile(home, running, (line) => { logs.push(line); });

/** genie-host with that record, and windows on it: each with the book its process keeps, as main.ts fills it. */
function genieHost(record: UpdateFailedSource) {
    const service = new UpdatesService({
        host: { installDir: '/opt/genie', ownPid: 1, processes: async () => [], kill: () => true, channel: 'stable' } as never,
        startHelper: () => {}, defaultLaunch: { file: 'genie', args: [] }, windowConnected: () => true, exit: () => {}, failed: record, log: (line) => { logs.push(line); },
    });
    const server = new SessionEngineServer({ token: TOKEN, build: 't', updates: service });
    // As genie-host does once it is up: before that every call to the engine is refused.
    server.attach(new SessionHost({ userData: home, driverFor: () => null, processTree: { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) }, ...server.hostOptions() }));
    return {
        window: async (version = '2.0.0-beta.69', book = new MainErrorBook()) => {
            const [h, raw] = memoryPair();
            server.accept(h, { local: true });
            const client = new SessionEngineClient({});
            expect(await client.connect(raw, TOKEN)).toMatchObject({ ok: true });
            const replica = client.updates();
            replica.onFailedInstall((notice) => { book.updateFailed(notice !== null && updateIsIn(notice, version) ? null : notice); });
            await new Promise((r) => setTimeout(r, 0));
            return { book, titles: () => book.deckItems().map((i) => i.title.split('\n')[0]), dismiss: () => dismissMainError(book, book.deckItems()[0]!.id, (r) => replica.clearFailed(r.at)), close: () => raw.close() };
        },
    };
}

describe('a failed update stays until Dismiss', () => {
    it('the next window has it too, and so has the next start; after Dismiss neither', async () => {
        writeUpdateFailed(home, failed());
        const one = await genieHost(source()).window();
        expect(one.titles()).toEqual(['Genie’s update to 2.0.0-beta.70 was not installed.']);
        one.close();
        const next = await genieHost(source()).window();
        expect(next.titles()).toHaveLength(1);
        expect(await next.dismiss()).toBe(true);
        expect(next.titles()).toEqual([]);
        expect(existsSync(FILE())).toBe(false);
        expect((await genieHost(source()).window()).titles()).toEqual([]);
    });

    it('a window that connects again has it once', async () => {
        writeUpdateFailed(home, failed());
        const book = new MainErrorBook();
        let told = 0;
        book.onChange(() => { told++; });
        book.updateFailed(failed());
        book.updateFailed(failed());
        expect(book.deckItems()).toHaveLength(1);
        expect(told).toBe(1);
    });

    it('a later failure takes the place of the earlier one, there and in the window', async () => {
        writeUpdateFailed(home, failed());
        writeUpdateFailed(home, failed({ at: 43, reason: 'The disk is full.', to: '2.0.0-beta.71' }));
        const w = await genieHost(source()).window();
        expect(w.titles()).toEqual(['Genie’s update to 2.0.0-beta.71 was not installed.']);
        const book = new MainErrorBook();
        book.updateFailed(failed());
        book.updateFailed(failed({ at: 43, reason: 'The disk is full.', to: '2.0.0-beta.71' }));
        expect(book.deckItems()).toHaveLength(1);
        expect(book.deckItems()[0]!.title).toContain('beta.71');
    });

    it('one written while the host runs is said to the next window', async () => {
        const host = genieHost(source());
        expect((await host.window()).titles()).toEqual([]);
        writeUpdateFailed(home, failed());
        expect((await host.window()).titles()).toHaveLength(1);
    });

    it('Dismiss of one that has a later one behind it clears nothing', async () => {
        writeUpdateFailed(home, failed());
        const w = await genieHost(source()).window();
        writeUpdateFailed(home, failed({ at: 43 }));
        await expect(w.dismiss()).rejects.toThrow(/newer/);
        expect(existsSync(FILE())).toBe(true);
        expect(w.titles()).toHaveLength(1);
    });

    it('when it cannot be cleared the person is told, and the notice stays', async () => {
        const w = await genieHost({ read: () => failed(), clear: () => { throw new Error('the file is in use'); } }).window();
        await expect(w.dismiss()).rejects.toThrow('the file is in use');
        expect(w.titles()).toHaveLength(1);
    });
});

describe('it goes away by itself once the update is in', () => {
    it('that version or a later one running clears it; the one from before does not', () => {
        for (const [running, there] of [['2.0.0-beta.69', true], ['2.0.0-beta.70', false], ['2.0.0-beta.71', false], ['2.0.0', false]] as const) {
            writeUpdateFailed(home, failed());
            expect(source(running).read() !== null, running).toBe(there);
            expect(existsSync(FILE()), running).toBe(there);
        }
    });

    it('with only the version that ran, a later one clears it; a record of an older build waits for Dismiss', () => {
        expect(updateIsIn(failed({ to: null }), '2.0.0-beta.69')).toBe(false);
        expect(updateIsIn(failed({ to: null }), '2.0.0-beta.70')).toBe(true);
        expect(updateIsIn({ at: 1, reason: 'r', log: 'l' }, '9.9.9')).toBe(false);
    });

    it('a window that is already the new version does not say it', async () => {
        writeUpdateFailed(home, failed());
        const host = genieHost(source());
        expect((await host.window('2.0.0-beta.70')).titles()).toEqual([]);
        // CONTROL: the one from before does.
        expect((await host.window()).titles()).toHaveLength(1);
    });

    it('a window that had it lets go of it when the host has none any more', async () => {
        writeUpdateFailed(home, failed());
        const host = genieHost(source());
        const first = await host.window();
        expect(first.titles()).toHaveLength(1);
        first.close();
        // Put away in another window meanwhile; then the first one connects again, with what it had.
        expect(await (await host.window()).dismiss()).toBe(true);
        expect(first.titles()).toHaveLength(1);
        expect((await host.window('2.0.0-beta.69', first.book)).titles()).toEqual([]);
    });
});

describe('a record that cannot be read', () => {
    it('is put aside and logged, and stops nothing', async () => {
        for (const text of ['{ "at": 1, ', '[]', '{"at":"soon","reason":1}']) {
            logs = [];
            writeFileSync(FILE(), text);
            const s = source();
            expect(s.read()).toBeNull();
            expect(existsSync(FILE())).toBe(false);
            expect(readFileSync(`${FILE()}.unreadable`, 'utf8')).toBe(text);
            expect(logs.join('\n')).toContain('could not be read');
            expect((await genieHost(s).window()).titles()).toEqual([]);
        }
    });

    it('CONTROL: none at all is not one of those', () => {
        expect(source().read()).toBeNull();
        expect(logs).toEqual([]);
        expect(existsSync(`${FILE()}.unreadable`)).toBe(false);
    });
});

describe('its notice', () => {
    const book = () => { const b = new MainErrorBook(); b.updateFailed(failed()); return b; };

    it('needs the person, says what happened and why, and opens its log', () => {
        const item = book().deckItems()[0]!;
        expect(noticeClass(item)).toBe('action');
        expect(item.title.split('\n')).toEqual(['Genie’s update to 2.0.0-beta.70 was not installed.', 'Genie still runs 2.0.0-beta.69.']);
        expect(item.detail).toBe('Genie was still running after 30 s.');
        expect(item.answer.kind === 'inline' ? item.answer.options.map((o) => o.label) : []).toEqual(['Open the log', 'Dismiss']);
        expect(resolveDeckAnswer(item, 'open-update-log', '')).toEqual({ kind: 'open-lifecycle-log', id: item.id });
        expect(resolveDeckAnswer(item, 'dismiss', '')).toEqual({ kind: 'dismiss-main-error', id: item.id });
    });

    it('with no version known it names none', () => {
        const b = new MainErrorBook();
        b.updateFailed({ at: 1, reason: 'r', log: 'l' });
        expect(b.deckItems()[0]!.title.split('\n')).toEqual(['Genie’s update was not installed.', 'Genie still runs the version it had.']);
    });

    it('the log it names is opened only in Genie’s own log folder; else Genie’s own log is', () => {
        const folder = join(home, 'logs'), own = join(folder, 'genie-browser.log');
        const named = join(folder, 'genie-updater.log');
        writeFileSync(named, 'x');
        expect(updateLogToOpen(named, folder, own)).toBe(named);
        const outside = join(home, 'elsewhere.log');
        writeFileSync(outside, 'x');
        writeFileSync(join(folder, 'program.exe'), 'x');
        mkdirSync(join(folder, 'folder.log'));
        for (const other of [outside, join(folder, '..', 'elsewhere.log'), 'genie-updater.log', join(folder, 'program.exe'), join(folder, 'folder.log'), join(folder, 'missing.log'), folder, '']) expect(updateLogToOpen(other, folder, own), other).toBe(own);
    });
});
