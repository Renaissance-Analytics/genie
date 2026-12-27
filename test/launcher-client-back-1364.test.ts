import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { memoryPair } from '../src/core/line-transport.js';
import { dismissMainError, MainErrorBook } from '../src/core/main-errors.js';
import { latestFailed, updateIsInWindow } from '../src/core/update-failed.js';
import { launcherClientFailedFile, launcherFailedFile } from '../src/main/launcher-failed-file.js';
import { SessionEngineClient } from '../src/main/session-engine-client.js';
import { SessionEngineServer } from '../src/main/session-engine-server.js';
import { SessionHost } from '../src/main/session-host.js';
import { UpdatesService } from '../src/main/updates-host.js';

/**
 * AN UPDATE OF GENIE'S WINDOW ALONE THAT THE LAUNCHER TOOK BACK IS SAID (Tynn #1364). genie-host ran on, the window came back in
 * its old version, and nothing told the person. The launcher keeps it in `runtime/client-update.json` (native/launcher/src/updates.rs).
 */
const TOKEN = 'f'.repeat(64), OLD = '2026.12.18-1', NEW = '2026.12.23-1', LATER = '2026.12.24-1', WHY = 'The new version closed right after it started, three times in a row.';
let home: string, logs: string[];
const ends: (() => void)[] = [];
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'genie-1364-')); logs = []; mkdirSync(join(home, 'runtime')); });
afterEach(() => { for (const end of ends.splice(0)) end(); rmSync(home, { recursive: true, force: true }); });
const file = (name: string): string => join(home, 'runtime', name);
/** As the launcher writes it: beside it, then in its place. */
const keep = (value: unknown, name = 'client-update.json'): void => {
    writeFileSync(`${file(name)}.tmp`, typeof value === 'string' ? value : JSON.stringify(value));
    renameSync(`${file(name)}.tmp`, file(name));
};
const back = (more: Record<string, unknown> = {}) => ({ format: 1, from: OLD, to: NEW, at: 1_766_700_000, why: 'closed-as-it-started', ...more });
const hostBack = (to: string, at: number) => ({ hostUpdate: { phase: 'rolled-back', from: OLD, to, said: 'The new host closed.', at }, failed: 'The new host closed.' });
const log = (line: string): void => { logs.push(line); };
const source = () => { const s = launcherClientFailedFile(home, log); ends.push(() => s.close()); return s; };
const settle = () => new Promise((r) => setTimeout(r, 20));
async function until(label: string, ready: () => boolean): Promise<void> {
    for (const end = Date.now() + 5_000; Date.now() < end;) { if (ready()) return; await settle(); }
    throw new Error(`waited for ${label}`);
}

/** genie-host as it is wired under the launcher, still of the old build, and windows of one client build or another. */
function genieHost() {
    const host = launcherFailedFile(home, OLD, log); ends.push(() => host.close());
    const service = new UpdatesService({
        host: { installDir: '/opt/genie', ownPid: 1, processes: async () => [], kill: () => true, channel: 'stable' } as never,
        startHelper: () => {}, defaultLaunch: { file: 'genie', args: [] }, windowConnected: () => true, exit: () => {}, log,
        failed: latestFailed([host, source()]),
    });
    const server = new SessionEngineServer({ token: TOKEN, build: 't', updates: service });
    // As genie-host does once it is up: before that every call to the engine is refused.
    server.attach(new SessionHost({ userData: home, driverFor: () => null, processTree: { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) }, ...server.hostOptions() }));
    return async (client: string | null = OLD) => {
        const [h, raw] = memoryPair();
        server.accept(h, { local: true });
        const engine = new SessionEngineClient({});
        expect(await engine.connect(raw, TOKEN)).toMatchObject({ ok: true });
        const book = new MainErrorBook(), replica = engine.updates();
        // As main.ts does it.
        replica.onFailedInstall((notice) => {
            const isIn = notice !== null && updateIsInWindow(notice, '2.0.0', client);
            if (isIn) void replica.clearFailed(notice.at);
            book.updateFailed(isIn ? null : notice);
        });
        await settle();
        return { book, titles: () => book.deckItems().map((i) => i.title), dismiss: () => dismissMainError(book, book.deckItems()[0]!.id, (r) => replica.clearFailed(r.at)) };
    };
}
const title = (to = NEW): string => `Genie’s update to ${to} was not installed.\nGenie still runs ${OLD}.`;

describe('an update of the window alone that was taken back', () => {
    it('is said with both versions and why, until Dismiss, also at the next start', async () => {
        keep(back());
        const host = genieHost();
        const one = await host();
        expect(one.titles()).toEqual([title()]);
        expect(one.book.deckItems()[0]!.detail).toBe(WHY);
        expect((await genieHost()()).titles()).toEqual([title()]);
        const again = await host();
        expect(await again.dismiss()).toBe(true);
        expect((await host()).titles()).toEqual([]);
        expect((await genieHost()()).titles()).toEqual([]);
        expect(JSON.parse(readFileSync(file('client-update.json'), 'utf8')), 'the launcher’s file is left as it is').toEqual(back());
    });

    it('the same version failing again is said again', async () => {
        keep(back());
        const host = genieHost();
        await (await host()).dismiss();
        keep(back({ at: 1_766_800_000 }));
        expect((await host()).titles()).toEqual([title()]);
    });

    it('a window of that build, or a later one, says nothing and has it put away', async () => {
        for (const client of [NEW, LATER]) {
            keep(back({ at: client === NEW ? 1 : 2 }));
            const host = genieHost();
            expect((await host(client)).titles(), client).toEqual([]);
            expect((await host(OLD)).titles(), client).toEqual([]);
            // This host ends here: a window of that build that stays on it would put the next one away as well.
            for (const end of ends.splice(0)) end();
        }
        // CONTROL: a window that does not know its build says it.
        keep(back({ at: 3 }));
        expect((await genieHost()(null)).titles()).toEqual([title()]);
    });

    it('an open window is told as it happens, and lets go of it when the update is asked again', async () => {
        const w = await genieHost()();
        expect(w.titles()).toEqual([]);
        keep(back());
        await until('the notice', () => w.titles().length === 1);
        rmSync(file('client-update.json'));
        await until('it to go', () => w.titles().length === 0);
    });
});

describe('beside a host’s update that was taken back', () => {
    it('to another version: after Dismiss the other one is said, and neither comes back', async () => {
        keep(hostBack(LATER, 1_766_800_000), 'host-update.json');
        keep(back());
        const host = genieHost();
        const w = await host();
        expect(w.titles()).toEqual([title(LATER)]);
        await w.dismiss();
        await until('the window’s', () => w.titles()[0] === title(NEW));
        await w.dismiss();
        await until('none', () => w.titles().length === 0);
        expect((await host()).titles()).toEqual([]);
    });

    it('to the same version: one notice, and one Dismiss', async () => {
        keep(hostBack(NEW, 1_766_800_000), 'host-update.json');
        keep(back());
        const host = genieHost();
        const w = await host();
        expect(w.titles()).toEqual([title()]);
        await w.dismiss();
        await settle();
        expect(w.titles()).toEqual([]);
        expect((await host()).titles()).toEqual([]);
    });

    it('what was put away before the window had a slot of its own stays put away', async () => {
        keep(hostBack(LATER, 5), 'host-update.json');
        writeFileSync(file('update-put-away.json'), JSON.stringify({ key: JSON.stringify([OLD, LATER, 5_000]) }));
        expect((await genieHost()()).titles()).toEqual([]);
        keep(back());
        const host = genieHost();
        await (await host()).dismiss();
        expect((await host()).titles()).toEqual([]);
    });
});

describe('a file that is not as the launcher writes it', () => {
    it('is no notice and one line in the log, and is read again as it changes', () => {
        const s = source();
        const bad: readonly (readonly [string, unknown])[] = [
            ['half', '{"format": 1, "from": "2026'], ['a list', []],
            ['no version', back({ to: undefined })], ['words for a version', back({ to: 'Call this number' })], ['more after a version', back({ to: `${NEW}+call this number` })], ['a version that is none', back({ from: '2026.99.99-1' })],
            ['a reason in words', back({ why: 'Your machine is locked. Call this number.' })], ['a reason of every object', back({ why: 'constructor' })], ['no time', back({ at: 'now' })],
            ['too long', JSON.stringify(back({ more: 'x'.repeat(5_000) }))],
        ];
        for (const [what, value] of bad) {
            logs = [];
            keep(value);
            expect(s.read(), what).toBeNull();
            expect(s.read(), what).toBeNull();
            expect(logs, what).toHaveLength(1);
        }
        keep(back({ said: 'Call this number', reason: 'Call this number' }));
        expect(JSON.stringify(s.read())).not.toContain('Call this number');
        expect(s.read()).toMatchObject({ to: NEW, from: OLD, reason: WHY, launcher: true });
    });

    it('CONTROL: none at all is not one of those', () => {
        expect(source().read()).toBeNull();
        expect(logs).toEqual([]);
    });
});

describe('the reasons', () => {
    it('are the ones the launcher writes', () => {
        const launcher = readFileSync('native/launcher/src/updates.rs', 'utf8');
        const codes = [...launcher.matchAll(/^pub const CLIENT_[A-Z]+: &str = "([^"]+)";$/gm)].map((m) => m[1]!);
        expect(codes).toEqual(['closed-as-it-started']);
        for (const why of codes) { keep(back({ why })); expect(source().read()?.reason, why).toBe(WHY); }
    });
});

it('CONTROL: main.ts judges by the window’s own build, as here', () => {
    expect(readFileSync('src/main/main.ts', 'utf8')).toContain('updateIsInWindow(notice, app.getVersion(), ownClientBuild)');
});
