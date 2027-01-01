import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseHostRecord } from '../src/core/engine-protocol.js';
import { inMemoryPair, parseMessage, type ServerConnection, type WireMessage } from '../src/core/remote-protocol.js';
import { hostRemoteApi, RemoteAccessHost, RemoteAccessService } from '../src/main/remote-access-host.js';
import { readWhenLetGo } from '../src/main/persons-file.js';
import { DeviceStore } from '../src/main/remote-devices.js';

/**
 * THE LIST OF PAIRED DEVICES IS DAMAGED, OR CANNOT BE READ (Tynn #1733). genie-host starts either way. Damaged: the file is kept whole
 * beside it and the devices are paired again. Not readable: nobody gets in, nothing is written, and it is read again when asked.
 */
const TSX = import.meta.resolve('tsx');
const NOW = Date.UTC(2026, 11, 31, 12);
const now = (): number => NOW;
let home = '', file = '', whole = '', token = '';
let n = 0;
const open = (at: () => number = now): Promise<DeviceStore> => DeviceStore.open(home, { now: at, random: () => `tok-${n++}` });
const inRuntime = async (): Promise<string[]> => (await readdir(join(home, 'runtime'))).sort();
const asides = async (): Promise<string[]> => (await inRuntime()).filter((name) => name.includes('.corrupt-'));
const bytes = (name: string): Promise<string> => readFile(join(home, 'runtime', name), 'utf8');
/** Not readable for a moment, on every system: a folder stands where the file is. */
const hold = async (): Promise<void> => { await rename(file, `${file}.held`); await mkdir(file); };
const letGo = async (): Promise<void> => { await rm(file, { recursive: true }); await rename(`${file}.held`, file); };

beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'genie-paired-1733-'));
    file = join(home, 'runtime', 'remote-devices.json');
    n = 0;
    const store = await open();
    token = store.pair('a phone').token;
    await store.flushed();
    whole = await readFile(file, 'utf8');
});
afterEach(async () => { await rm(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });

describe('a damaged list', () => {
    it.each([
        ['cut off in the middle', () => whole.slice(0, 40)],
        ['empty', () => ''],
        ['zeros', () => '\0'.repeat(200)],
        ['no list in it', () => '{}'],
        ['null', () => 'null'],
        ['a device without its token', () => JSON.stringify({ devices: [{ id: 'dev_1', label: 'a phone', pairedAt: 'x', lastSeenAt: 'x' }] })],
        ['a device never seen at any time', () => whole.replace(/"lastSeenAt": *"[^"]*"/, '"lastSeenAt":"never"')],
    ])('%s: no device is paired, and the file is kept as it was', async (_what, text) => {
        const damaged = text();
        await writeFile(file, damaged);
        const store = await open();
        expect(store.list()).toEqual([]);
        expect(store.check(token)).toEqual({ ok: false, expired: false });
        expect(await asides()).toEqual([`remote-devices.json.corrupt-${NOW}`]);
        expect(await bytes(`remote-devices.json.corrupt-${NOW}`)).toBe(damaged);
        expect(store.lost()).toEqual({ at: new Date(NOW).toISOString(), kept: `remote-devices.json.corrupt-${NOW}` });
        expect(store.unread()).toBeNull();
    });

    it('a device pairs again and is kept; the damaged file stays', async () => {
        await writeFile(file, '{');
        const store = await open(), again = store.pair('a phone').token;
        await store.flushed();
        expect((await open()).check(again)).toMatchObject({ ok: true });
        expect(await bytes(`remote-devices.json.corrupt-${NOW}`)).toBe('{');
    });

    it('it is said over restarts until it is put away', async () => {
        await writeFile(file, '{');
        const first = (await open()).lost();
        const later = await open(() => NOW + 60_000);
        expect(later.lost()).toEqual(first);
        expect([await later.dismissLost(), later.lost(), await later.dismissLost()]).toEqual([true, null, false]);
        expect((await open()).lost()).toBeNull();
        expect(await asides()).toHaveLength(1);
    });

    it('damaged twice in one moment: both files are kept', async () => {
        await writeFile(file, 'one'); await open();
        await writeFile(file, 'two'); await open();
        expect(await Promise.all((await asides()).map(bytes))).toEqual(['one', 'two']);
    });

    it('ended before the file was kept aside: the next start does it', async () => {
        await writeFile(file, '{');
        await writeFile(join(home, 'runtime', 'remote-devices-lost.json'), JSON.stringify({ at: new Date(NOW - 5).toISOString(), kept: `remote-devices.json.corrupt-${NOW - 5}` }));
        expect((await open()).lost()?.kept).toBe(`remote-devices.json.corrupt-${NOW}`);
        expect(await bytes(`remote-devices.json.corrupt-${NOW}`)).toBe('{');
    });
});

describe('a list that cannot be read now', () => {
    it('nobody is let in and nothing is written; read again, its devices are paired', async () => {
        await hold();
        const store = await open();
        expect(store.list()).toEqual([]);
        expect(store.check(token)).toEqual({ ok: false, expired: false });
        expect(store.unread()).toEqual({ why: expect.stringMatching(/^could not be read/), since: NOW });
        expect(store.lost()).toBeNull();
        store.pair('another');
        await store.flushed();
        expect(await inRuntime()).toEqual(['remote-devices.json', 'remote-devices.json.held']);
        await store.readAgain();
        expect(store.unread()).not.toBeNull();
        await letGo();
        expect(await readFile(file, 'utf8')).toBe(whole);
        await store.readAgain();
        expect(store.unread()).toBeNull();
        expect(store.check(token)).toMatchObject({ ok: true, device: { label: 'a phone' } });
        await store.flushed();
    });

    it('the next start has them too', async () => {
        await hold(); await open(); await letGo();
        expect((await open()).list().map((d) => d.label)).toEqual(['a phone']);
    });

    it('read again and damaged: kept aside then', async () => {
        await hold();
        const store = await open();
        await letGo(); await writeFile(file, '{');
        await store.readAgain();
        expect([store.unread(), store.lost()?.kept]).toEqual([null, `remote-devices.json.corrupt-${NOW}`]);
    });

    it('asked for twice at once, it is read once: a damaged one is kept aside one time', async () => {
        await hold();
        const store = await open();
        await letGo(); await writeFile(file, '{');
        await Promise.all([store.readAgain(), store.readAgain()]);
        expect([store.unread(), await asides()]).toEqual([null, [`remote-devices.json.corrupt-${NOW}`]]);
    });

    it('once it is known it is not read again: a revoked device stays out, whether that is written yet or not', async () => {
        const store = await open();
        store.revoke(store.list()[0]!.id);
        await store.readAgain();
        expect(store.check(token)).toEqual({ ok: false, expired: false });
        await store.flushed();
        // As when the write did not come through: the file still has it.
        await writeFile(file, whole);
        await store.readAgain();
        expect(store.check(token)).toEqual({ ok: false, expired: false });
        // Nor does a file that is gone or damaged since change what is known.
        const other = store.pair('another').token;
        await store.flushed();
        await hold();
        await store.readAgain();
        expect([store.unread(), store.check(other)]).toEqual([null, expect.objectContaining({ ok: true })]);
        await store.flushed().catch(() => undefined);
        await letGo(); await writeFile(file, '{');
        await store.readAgain();
        expect([store.lost(), await asides()]).toEqual([null, []]);
    });

    it('a write that failed stops none after it: a device revoked later is still out after a restart', async () => {
        const store = await open();
        await hold();
        expect(store.check(token)).toMatchObject({ ok: true });
        await expect(store.flushed()).rejects.toThrow();
        await letGo();
        expect(store.revoke(store.list()[0]!.id)).toBe(true);
        await store.flushed();
        expect((await open()).check(token)).toEqual({ ok: false, expired: false });
    });

    it('no list at all is a first start, with nothing to say', async () => {
        await rm(file);
        const store = await open();
        expect([store.list(), store.unread(), store.lost(), await inRuntime()]).toEqual([[], null, null, []]);
    });
});

describe('through the host', () => {
    let doors: Array<(c: ServerConnection) => void>;
    let clock = NOW;
    const host = (): Promise<RemoteAccessHost> => {
        doors = [];
        clock = NOW;
        const api = hostRemoteApi({ hostName: 'workshop', own: {}, alone: () => null });
        return RemoteAccessHost.open({ home, hostName: 'workshop', api, now: () => clock, transport: { onConnection: (cb) => { doors.push(cb); return () => {}; } } });
    };
    const hello = (with_: string): Promise<WireMessage> => new Promise((done, fail) => {
        const pair = inMemoryPair();
        for (const cb of doors) cb(pair.server);
        pair.client.onMessage((text) => { const r = parseMessage(text); if (r.ok) done(r.message); else fail(new Error(r.reason)); });
        pair.client.send(JSON.stringify({ kind: 'hello', auth: { kind: 'token', token: with_ }, label: 'a phone' }));
    });

    it('damaged: the device is told it is not paired, so it asks for a PIN again', async () => {
        await writeFile(file, '{');
        const access = await host();
        expect(await hello(token)).toMatchObject({ kind: 'refused', reason: 'this device is not paired with workshop' });
        expect(access.issuePin().code).toMatch(/^[0-9]{6}$/);
        await access.close();
    });

    it('not readable: the device keeps its pairing, no PIN is given out, and it gets in once the list is there', async () => {
        await hold();
        const access = await host(), service = new RemoteAccessService(access, { switch: {} as never, send: () => {} });
        const refused = await hello(token) as { kind: string; reason: string };
        expect(refused.kind).toBe('refused');
        expect(refused.reason).toMatch(/^workshop cannot read its list of paired devices now/);
        // At "not paired" a device forgets its pairing (core/mobile.ts, device-link-service.ts).
        expect(refused.reason).not.toMatch(/not paired/i);
        expect(access.status().devicesUnread?.why).toMatch(/^could not be read/);
        await expect(service.call('window', 'issuePin', [])).rejects.toThrow('Until that is put right, no device can be paired.');
        await expect(service.call('window', 'readDevices', [])).rejects.toThrow('Genie tried again. The list of devices paired with workshop could not be read');
        await letGo();
        // The device that connects has it read again: nobody has to be at the machine.
        clock += 5_000;
        expect(await hello(token)).toMatchObject({ kind: 'welcome', host: 'workshop' });
        expect(access.status()).not.toHaveProperty('devicesUnread');
        await access.close();
    });

    it('devices that keep connecting have it read once in five seconds; Try again reads it at once', async () => {
        await hold();
        const access = await host(), service = new RemoteAccessService(access, { switch: {} as never, send: () => {} });
        await letGo();
        // It is there again, but was read just now: nobody at the door has it read once more yet.
        clock += 4_999;
        for (const answer of await Promise.all([hello(token), hello('unknown'), hello(token)])) expect(answer).toMatchObject({ kind: 'refused', reason: expect.stringMatching(/^workshop cannot read/) });
        expect(await service.call('window', 'readDevices', [])).toBe(true);
        expect(await hello(token)).toMatchObject({ kind: 'welcome' });
        await access.close();
    });

    it('twenty at once: one read, no window is told of nothing new, and the next read is five seconds later', async () => {
        await hold();
        const access = await host();
        let said = 0;
        access.onChange(() => { said += 1; });
        clock += 5_000;
        expect((await Promise.all(Array.from({ length: 20 }, () => hello(token)))).every((m) => m.kind === 'refused')).toBe(true);
        expect(said).toBe(0);
        await letGo();
        clock += 4_999;
        expect(await hello(token)).toMatchObject({ kind: 'refused' });
        clock += 1;
        expect(await hello(token)).toMatchObject({ kind: 'welcome' });
        await access.close();
    });

    it('Try again reads it, and every window hears', async () => {
        await hold();
        const access = await host();
        const said: Array<string | undefined> = [];
        const service = new RemoteAccessService(access, { switch: {} as never, send: (_owner, event) => { said.push(event.status.devicesUnread?.why); } });
        await letGo();
        expect(await service.call('window', 'readDevices', [])).toBe(true);
        expect(said.at(-1)).toBeUndefined();
        expect(said.length).toBeGreaterThan(0);
        expect(access.status().devices.map((d) => d.label)).toEqual(['a phone']);
        await access.close();
    });
});

describe('a file another program holds for a moment', () => {
    const held = (code: string, times: number) => { let asked = 0; return { asked: () => asked, read: async () => { asked += 1; if (asked <= times) throw Object.assign(new Error(code), { code }); return Buffer.from('the list'); } }; };
    it.each([['EBUSY'], ['EPERM'], ['EACCES']])('on Windows %s is tried again, and read once it is let go', async (code) => {
        const it = held(code, 2);
        expect((await readWhenLetGo(file, { ...it, platform: 'win32' })).toString()).toBe('the list');
        expect(it.asked()).toBe(3);
    });
    it('held for longer is said after the last try; elsewhere, and for anything else, at once', async () => {
        const long = held('EBUSY', 99), linux = held('EACCES', 1), gone = held('ENOENT', 1);
        await expect(readWhenLetGo(file, { ...long, platform: 'win32' })).rejects.toMatchObject({ code: 'EBUSY' });
        await expect(readWhenLetGo(file, { ...linux, platform: 'linux' })).rejects.toMatchObject({ code: 'EACCES' });
        await expect(readWhenLetGo(file, { ...gone, platform: 'win32' })).rejects.toMatchObject({ code: 'ENOENT' });
        expect([long.asked(), linux.asked(), gone.asked()]).toEqual([4, 1, 1]);
    });
});

describe('the real genie-host', () => {
    let child: ChildProcess | null = null;
    afterEach(async () => {
        if (child !== null && child.exitCode === null) { const gone = new Promise((done) => child!.once('exit', done)); child.kill('SIGKILL'); await gone; }
        child = null;
    });
    const serves = async (): Promise<string> => {
        let log = '';
        const mine = child = spawn(process.execPath, ['--import', TSX, 'src/main/genie-host.ts'], {
            env: { ...process.env, GENIE_HOME: home, GENIE_HOST_BUILD: 'paired-1733', GENIE_HOST_IDLE_MS: '600000', GENIE_SPAWN_HOST_ENTRY: resolve('src/main/spawn-host.ts') }, stdio: ['ignore', 'pipe', 'pipe'],
        });
        mine.stdout?.on('data', (d) => { log += String(d); });
        mine.stderr?.on('data', (d) => { log += String(d); });
        for (const until = Date.now() + 120_000; Date.now() < until;) {
            if (mine.exitCode !== null) throw new Error(`genie-host ended with ${mine.exitCode}:\n${log.slice(-1_500)}`);
            const record = parseHostRecord(await readFile(join(home, 'runtime', 'host.json'), 'utf8').catch(() => null));
            if (record?.pid === mine.pid) return log;
            await new Promise((r) => setTimeout(r, 100));
        }
        throw new Error(`genie-host did not serve:\n${log.slice(-1_500)}`);
    };

    it('serves with a list that cannot be read, and leaves it alone', async () => {
        await hold();
        await serves();
        expect(await readFile(`${file}.held`, 'utf8')).toBe(whole);
        expect(await asides()).toEqual([]);
    }, 180_000);
});
