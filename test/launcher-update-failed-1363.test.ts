import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { memoryPair } from '../src/core/line-transport.js';
import { dismissMainError, MainErrorBook } from '../src/core/main-errors.js';
import { latestFailed, type UpdateFailedRecord } from '../src/core/update-failed.js';
import { answerDeck, type DeckAnswerPorts } from '../src/main/deck-answer.js';
import { launcherFailedFile } from '../src/main/launcher-failed-file.js';
import { SessionEngineClient } from '../src/main/session-engine-client.js';
import { SessionEngineServer } from '../src/main/session-engine-server.js';
import { SessionHost } from '../src/main/session-host.js';
import { updateFailedFile } from '../src/main/update-failed-file.js';
import { UpdatesService, writeUpdateFailed } from '../src/main/updates-host.js';

/**
 * AN UPDATE BY THE LAUNCHER THAT FAILED OR WAS TAKEN BACK IS SAID BY GENIE ITSELF (Tynn #1363). The launcher keeps it in
 * `runtime/host-update.json` (native/launcher/src/updates.rs `keep`) and said it in its own Updates window alone.
 */
const TOKEN = 'f'.repeat(64), OLD = '2026.12.18-1', NEW = '2026.12.23-1';
let home: string, logs: string[];
const ends: (() => void)[] = [];
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'genie-1363-')); logs = []; mkdirSync(join(home, 'runtime')); mkdirSync(join(home, 'logs')); });
afterEach(() => { for (const end of ends.splice(0)) end(); rmSync(home, { recursive: true, force: true }); });
const FILE = () => join(home, 'runtime', 'host-update.json');
const LOG = () => join(home, 'logs', 'genie-host.log');

/** As the launcher writes it: beside it, then in its place. */
const keep = (value: unknown): void => {
    writeFileSync(`${FILE()}.tmp`, typeof value === 'string' ? value : JSON.stringify(value));
    renameSync(`${FILE()}.tmp`, FILE());
};
const BACK = () => `The new host closed as it started, so Genie went back to ${OLD}. The host's log: ${LOG()}`;
const update = (phase: string, more: Record<string, unknown> = {}) => ({ phase, from: OLD, to: NEW, said: null, agents: { count: 1, names: ['kai'] }, steps: ['draining', phase], at: 1_766_700_000, ...more });
const takenBack = (more: Record<string, unknown> = {}) => ({ hostUpdate: update('rolled-back', { said: BACK(), ...more }), failed: BACK() });
const source = (build = OLD) => { const s = launcherFailedFile(home, build, (line) => { logs.push(line); }); ends.push(() => s.close()); return s; };
const settle = () => new Promise((r) => setTimeout(r, 20));
async function until(label: string, ready: () => boolean): Promise<void> {
    for (const end = Date.now() + 5_000; Date.now() < end;) { if (ready()) return; await settle(); }
    throw new Error(`waited for ${label}`);
}

/** genie-host as it is wired under the launcher, and a window with the book its process keeps. */
function genieHost(build = OLD) {
    const service = new UpdatesService({
        host: { installDir: '/opt/genie', ownPid: 1, processes: async () => [], kill: () => true, channel: 'stable' } as never,
        startHelper: () => {}, defaultLaunch: { file: 'genie', args: [] }, windowConnected: () => true, exit: () => {}, log: (line) => { logs.push(line); },
        failed: latestFailed([updateFailedFile(home, '2.0.0', (line) => { logs.push(line); }), source(build)]),
    });
    const server = new SessionEngineServer({ token: TOKEN, build: 't', updates: service });
    // As genie-host does once it is up: before that every call to the engine is refused.
    server.attach(new SessionHost({ userData: home, driverFor: () => null, processTree: { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) }, ...server.hostOptions() }));
    return async () => {
        const [h, raw] = memoryPair();
        server.accept(h, { local: true });
        const client = new SessionEngineClient({});
        expect(await client.connect(raw, TOKEN)).toMatchObject({ ok: true });
        const book = new MainErrorBook(), replica = client.updates();
        replica.onFailedInstall((notice) => { book.updateFailed(notice); });
        await settle();
        return { book, titles: () => book.deckItems().map((i) => i.title), dismiss: () => dismissMainError(book, book.deckItems()[0]!.id, (r) => replica.clearFailed(r.at)) };
    };
}
const TITLE = `Genie’s update to ${NEW} was not installed.\nGenie still runs ${OLD}.`;

describe('an update the launcher took back', () => {
    it('is said in the window, with both versions and why in the launcher’s own words, until Dismiss', async () => {
        keep(takenBack());
        const host = genieHost();
        const one = await host();
        expect(one.titles()).toEqual([TITLE]);
        expect(one.book.deckItems()[0]!.detail).toBe(`The new host closed as it started, so Genie went back to ${OLD}.`);
        const again = await host();
        expect(again.titles()).toEqual([TITLE]);
        expect(await again.dismiss()).toBe(true);
        expect((await host()).titles()).toEqual([]);
        // Also at the next start: what was put away is kept.
        expect((await genieHost()()).titles()).toEqual([]);
    });

    it('Dismiss leaves the launcher’s own file as it was', async () => {
        keep(takenBack());
        const before = readFileSync(FILE(), 'utf8');
        await (await genieHost()()).dismiss();
        expect(readFileSync(FILE(), 'utf8')).toBe(before);
    });

    it('the same version failing a second time is said again', async () => {
        keep(takenBack());
        const host = genieHost();
        await (await host()).dismiss();
        keep(takenBack({ at: 1_766_800_000 }));
        expect((await host()).titles()).toEqual([TITLE]);
    });

    it('one that did not happen at all is said too, and one without versions names none', async () => {
        keep({ hostUpdate: update('failed', { said: 'x' }), failed: 'The host did not take the update: it is busy. Nothing was stopped.' });
        expect(source().read()).toMatchObject({ to: NEW, from: OLD, reason: 'The host did not take the update: it is busy. Nothing was stopped.', log: LOG(), launcher: true });
        keep({ hostUpdate: null, failed: 'There is no host update ready to apply.' });
        const bare = source().read()!;
        expect(bare.reason).toBe('There is no host update ready to apply.');
        expect([bare.to ?? null, bare.from ?? null]).toEqual([null, null]);
    });

    it('it is gone by itself once that version runs, or the launcher asks again', async () => {
        keep(takenBack());
        expect(source(NEW).read()).toBeNull();
        expect(source('2026.12.24-1').read()).toBeNull();
        expect(source(OLD).read()).not.toBeNull();
        rmSync(FILE());
        expect(source().read()).toBeNull();
    });
});

describe('while it runs', () => {
    it('nothing is said before the launcher’s record says that it failed', () => {
        for (const phase of ['draining', 'stopping', 'swapping', 'starting', 'rolling-back', 'done']) {
            keep({ hostUpdate: update(phase), failed: null });
            expect(source().read(), phase).toBeNull();
            keep({ hostUpdate: update(phase), failed: phase === 'done' ? null : 'an earlier one' });
            expect(source().read(), `${phase}, with an earlier failure`).toBeNull();
        }
        expect(logs).toEqual([]);
        // CONTROL
        keep(takenBack());
        expect(source().read()).not.toBeNull();
    });

    it('a window that is open is told as it fails, and lets go of it when the update is asked again', async () => {
        keep({ hostUpdate: update('draining'), failed: null });
        const w = await genieHost()();
        expect(w.titles()).toEqual([]);
        keep(takenBack());
        await until('the notice', () => w.titles().length === 1);
        keep({ hostUpdate: update('draining', { at: 1_766_800_000 }), failed: null });
        await until('it to go', () => w.titles().length === 0);
    });
});

describe('a file that cannot be read', () => {
    it('is no notice, one line in the log, and is read again as it changes', () => {
        const s = source();
        for (const [bad, why] of [['{"hostUpdate": {"phase": "rol', 'half'], ['7', 'number'], [{ hostUpdate: update('sideways'), failed: 'x' }, 'phase'], [{ hostUpdate: 'x', failed: 'y' }, 'shape'], [{ hostUpdate: update('failed', { to: { a: 1 } }), failed: 'x' }, 'version'], [{ hostUpdate: update('failed'), failed: ['x'] }, 'words']] as const) {
            logs = [];
            keep(bad);
            expect(s.read(), why).toBeNull();
            expect(s.read(), why).toBeNull();
            expect(logs, why).toHaveLength(1);
            expect(existsSync(FILE()), why).toBe(true);
        }
        keep(takenBack());
        expect(s.read()).toMatchObject({ to: NEW });
    });

    it('CONTROL: none at all is not one of those', () => {
        expect(source().read()).toBeNull();
        expect(logs).toEqual([]);
    });
});

describe('the updater’s record and the launcher’s', () => {
    const older = (to: string): UpdateFailedRecord => ({ at: 1, reason: 'Genie was still running.', log: 'l', to, from: '2.0.0' });
    it('of one update are one notice, and one Dismiss puts both away', async () => {
        writeUpdateFailed(home, older(NEW));
        keep(takenBack());
        const host = genieHost();
        const w = await host();
        expect(w.titles()).toEqual([TITLE]);
        expect(await w.dismiss()).toBe(true);
        await settle();
        expect(w.titles()).toEqual([]);
        expect((await host()).titles()).toEqual([]);
        // CONTROL: the updater's alone is said.
        writeUpdateFailed(home, older(NEW));
        expect((await host()).titles()).toEqual([`Genie’s update to ${NEW} was not installed.\nGenie still runs 2.0.0.`]);
    });
    it('of two updates: Dismiss puts away the one that was read, and the other is said, in every window', async () => {
        writeUpdateFailed(home, older('2.0.1'));
        keep(takenBack());
        const OTHER = 'Genie’s update to 2.0.1 was not installed.\nGenie still runs 2.0.0.';
        const host = genieHost();
        const w = await host(), beside = await host();
        expect(w.titles()).toEqual([TITLE]);
        expect(await w.dismiss()).toBe(true);
        await until('the other one', () => w.titles()[0] === OTHER && beside.titles()[0] === OTHER);
        expect((await host()).titles()).toEqual([OTHER]);
        expect(await w.dismiss()).toBe(true);
        await until('none', () => w.titles().length === 0 && beside.titles().length === 0);
        expect((await host()).titles()).toEqual([]);
    });
    it('that name no version are two', async () => {
        writeUpdateFailed(home, { at: 1, reason: 'Genie was still running.', log: 'l' });
        keep({ hostUpdate: null, failed: 'There is no host update ready to apply.' });
        const w = await genieHost()();
        expect(w.book.deckItems()).toHaveLength(1);
        await w.dismiss();
        await until('the other one', () => w.book.list()[0]?.update?.at === 1);
    });
});

describe('its buttons', () => {
    const answer = async (openUpdates: () => Promise<string | null>) => {
        keep(takenBack());
        const { book } = await genieHost()();
        const item = book.deckItems()[0]!;
        const ports = { deckItems: () => [], mainErrors: { deckItems: () => book.deckItems(), dismiss: () => true, openUpdates } } as unknown as DeckAnswerPorts;
        return { item, press: () => answerDeck({ kind: 'deck.answer', item, optionId: 'open-updates' }, ports) };
    };
    it('are Open the log, Updates and Dismiss, and Updates opens the launcher’s window', async () => {
        let opened = 0;
        const { item, press } = await answer(async () => { opened++; return null; });
        expect(item.answer.kind === 'inline' ? item.answer.options.map((o) => o.label) : []).toEqual(['Open the log', 'Updates', 'Dismiss']);
        await press();
        expect(opened).toBe(1);
    });
    it('a launcher that does not answer is said', async () => {
        const { press } = await answer(async () => 'Genie’s launcher did not answer.');
        await expect(press()).rejects.toThrow('Genie’s launcher did not answer.');
    });
    it('an update that was not the launcher’s has no Updates', () => {
        const book = new MainErrorBook();
        book.updateFailed({ at: 1, reason: 'r', log: 'l' });
        const item = book.deckItems()[0]!;
        expect(item.answer.kind === 'inline' ? item.answer.options.map((o) => o.label) : []).toEqual(['Open the log', 'Dismiss']);
    });
});
