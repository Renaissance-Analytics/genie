import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { CAP_HOST_ERRORS, HOST_ERROR_DECK_PREFIX, hostErrorReportUrl } from '../src/core/host-errors.js';
import { dismissedByTime } from '../src/core/genie-notices.js';
import { describeThrown } from '../src/core/main-errors.js';
import { remoteOffer } from '../src/core/protocol-version.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { inMemoryPair, LOCAL_EVENTS, parseMessage, type CallContext, type PreAuth, type ServerConnection, type WireMessage } from '../src/core/remote-protocol.js';
import { HostErrors, LINES_A_MINUTE, QUIET_MS, TOLD_AGAIN_MAX_MS } from '../src/main/host-errors.js';
import { Registry } from '../src/main/registry.js';
import { Store } from '../src/main/store.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost } from '../src/main/remote-host.js';
import { openedHere } from '../src/renderer/opened-here.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';
import { CALLER_A, presentationFixture } from './helpers/features-host-presentation.js';

/** WHO IS SHOWN WHAT GENIE-HOST SURVIVED, AND WHAT THEY MAY DO WITH IT (Tynn #1362), against the real RemoteHost and feature host. */
const FROM_HOST = { id: 'genie:limit-alert:one', source: 'genie', title: 'The host’s own notice', workspaceId: null } as DeckItem;
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0)); };
/** A clock moved by hand: what is due runs as it passes. */
function clock() {
    let now = 1_000_000;
    let due: { at: number; fn: () => void }[] = [];
    return {
        now: () => now,
        schedule: (ms: number, fn: () => void) => { const one = { at: now + ms, fn }; due.push(one); return () => { due = due.filter((d) => d !== one); }; },
        pass: (ms: number) => { const end = now + ms; for (;;) { const next = due.filter((d) => d.at <= end).sort((a, b) => a.at - b.at)[0]; if (!next) break; due = due.filter((d) => d !== next); now = Math.max(now, next.at); next.fn(); } now = end; },
    };
}
/** A process of its own to install the handler on. */
function running(time = clock()) {
    const target = new EventEmitter(), lines: string[] = [];
    const errors = new HostErrors({ host: 'studio', version: '2.0.0-beta.70' }, time);
    errors.install(target, (line) => { lines.push(line); });
    return { errors, lines, time, raise: (e: unknown) => { target.emit('uncaughtException', e); }, reject: (e: unknown) => { target.emit('unhandledRejection', e); } };
}

describe('who is shown it', () => {
    let dir: string, devices: DeviceStore, host: RemoteHost, accept: (c: ServerConnection) => void, push: (channel: string, payload: unknown) => void, it1362: ReturnType<typeof running>;
    const snapshot = () => ({ agents: [], workspaces: [], deckItems: [FROM_HOST], signals: {} });
    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'genie-1362-who-'));
        devices = await DeviceStore.open(dir, { now: Date.now, random: () => 'device-1362' });
        it1362 = running();
        push = () => {};
        host = new RemoteHost({ api: { invoke: async (method) => (method === 'snapshot' ? snapshot() : null), onEvent: (l) => { push = l; return () => {}; }, workspaceOfAgent: () => null },
            hostName: 'studio', baton: new Baton(), devices, pins: new PairingPins({ now: Date.now, random: () => 0.482913 }), confirm: allowEveryPairing, hostErrors: (here) => it1362.errors.items(here),
            protocol: () => remoteOffer('host', null, [`${CAP_HOST_ERRORS}@1`]), transport: { onConnection: (l) => { accept = l; return () => {}; } } });
        it1362.raise(new Error('disk is full'));
    });
    afterEach(async () => { await devices.flushed(); await rm(dir, { recursive: true, force: true }); });

    async function connect(preAuth: PreAuth, more: object = {}, knows = true) {
        const pair = inMemoryPair(), frames: WireMessage[] = [];
        pair.client.onMessage((t) => { const r = parseMessage(t); if (r.ok) frames.push(r.message); });
        accept({ ...pair.server, preAuth });
        const { schema, minSchema, capabilities } = remoteOffer('client', null, knows ? [`${CAP_HOST_ERRORS}@1`] : []);
        pair.client.send(JSON.stringify({ kind: 'hello', auth: { kind: preAuth.kind === 'local' ? 'local' : 'relay' }, schema, minSchema, capabilities, ...more }));
        await vi.waitFor(() => expect(frames.some((f) => f.kind === 'welcome')).toBe(true));
        let id = 0;
        return {
            read: async (): Promise<DeckItem[]> => {
                const n = ++id;
                pair.client.send(JSON.stringify({ kind: 'call', id: n, method: 'snapshot', args: [] }));
                await vi.waitFor(() => expect(frames.some((f) => f.kind === 'result' && f.id === n)).toBe(true));
                return (frames.find((f) => f.kind === 'result' && f.id === n) as unknown as { value: { deckItems: DeckItem[] } }).value.deckItems;
            },
            pushed: (): DeckItem[] | undefined => {
                const e = frames.filter((f) => f.kind === 'event' && (f.channel === LOCAL_EVENTS.snapshot || f.channel === 'snapshot')).at(-1) as { payload: { deckItems?: DeckItem[]; snapshot?: { deckItems: DeckItem[] } } } | undefined;
                return e?.payload.snapshot?.deckItems ?? e?.payload.deckItems;
            },
            everything: () => JSON.stringify(frames),
        };
    }
    const away: PreAuth = { label: 'laptop', isOwner: true, station: 'ws_laptop', workspaceId: null, readonly: false };
    const here: PreAuth = { kind: 'local', label: 'this window', isOwner: true, workspaceId: null, readonly: false, window: 'main' };
    const say = async () => { push('snapshot', snapshot()); push(LOCAL_EVENTS.snapshot, snapshot()); await settle(); };
    const only = (items: readonly DeckItem[] | undefined) => (items ?? []).filter((i) => i.id.startsWith(HOST_ERROR_DECK_PREFIX));

    it('this computer’s main window: with Open the log, read and pushed, before the host’s own notices', async () => {
        const w = await connect(here);
        const read = await w.read();
        expect(read.map((i) => i.title)).toEqual(['Genie recovered from an internal error.', FROM_HOST.title]);
        expect(read[0]).toMatchObject({ notice: 'info', detail: 'Genie went on, but something may not have finished. The details are in the log on this computer.' });
        expect(read[0]!.answer).toMatchObject({ options: [{ id: 'open-log' }, { id: 'report' }, { id: 'dismiss' }] });
        await say();
        expect(only(w.pushed())).toHaveLength(1);
    });

    it.each<[string, PreAuth]>([
        ['the owner on another computer', away],
        ['a guest with full control of the whole machine', { ...away, isOwner: false, guest: 'guest-1' }],
    ])('%s: with the machine’s name, and no Open the log', async (_name, who) => {
        const w = await connect(who);
        const [item] = only(await w.read());
        expect(item).toMatchObject({ title: 'Genie on studio recovered from an internal error.', detail: 'Genie went on, but something may not have finished. The details are in the log on studio.' });
        expect((item!.answer as unknown as { options: { id: string }[] }).options.map((o) => o.id)).toEqual(['report', 'dismiss']);
        await say();
        expect(only(w.pushed())).toHaveLength(1);
    });

    it.each<[string, PreAuth, object, boolean]>([
        ['a guest who may only look', { ...away, isOwner: false, readonly: true, guest: 'guest-1' }, {}, true],
        ['the owner on a link that may only look', { ...away, readonly: true }, {}, true],
        ['a guest of one workspace', { ...away, isOwner: false, workspaceId: 'shop', guest: 'guest-1' }, {}, true],
        ['a phone', away, { profile: 'mobile' }, true],
        ['a window of this computer that shows another machine', { ...here, window: 'remote' }, {}, true],
        ['a main window from before this', here, {}, false],
        ['a window elsewhere from before this', away, {}, false],
    ])('%s: nothing, not even that there is one', async (_name, who, more, knows) => {
        const w = await connect(who, more, knows);
        await w.read(); await say();
        expect(w.everything()).not.toContain(HOST_ERROR_DECK_PREFIX);
        expect(w.everything()).not.toContain('internal error');
    });

    it('somebody the person here set to watch only: nothing from then on', async () => {
        const w = await connect(away);
        expect(only(await w.read())).toHaveLength(1);
        host.setMode('laptop', 'view');
        expect(only(await w.read())).toEqual([]);
        await say();
        expect(only(w.pushed())).toEqual([]);
    });
});

describe('its time in one window', () => {
    it('is up without a Dismiss, so the next window still has it; another of Genie’s own notices is put away', () => {
        const r = running();
        r.raise(new Error('disk is full'));
        for (const here of [true, false]) expect(dismissedByTime(r.errors.items(here)[0]!)).toBe(false);
        expect(dismissedByTime({ ...r.errors.items(true)[0]!, id: FROM_HOST.id })).toBe(true);
    });
});

describe('what its buttons do', () => {
    const elsewhere: CallContext = { ...CALLER_A, connectionId: 'elsewhere', origin: 'relay' };
    async function rig() {
        const f = await presentationFixture(), it1362 = running();
        Object.assign(f.deck, { hostErrors: it1362.errors });
        it1362.raise(new Error('disk is full'));
        const press = (optionId: string, context: CallContext, id = it1362.errors.items(true)[0]!.id) => f.invoke({ kind: 'deck.answer', item: { id } as DeckItem, optionId }, context);
        return { f, it1362, press };
    }

    it('Dismiss from another computer clears it for everyone; the same error later counts from one', async () => {
        const { f, it1362, press } = await rig();
        try {
            const same = new Error('again'); it1362.raise(same); it1362.raise(same);
            const id = it1362.errors.items(true).find((i) => i.detail!.includes('2 times'))!.id;
            expect(await press('dismiss', elsewhere, id)).toMatchObject({ ok: true });
            expect(it1362.errors.items(true).map((i) => i.id)).not.toContain(id);
            it1362.raise(same);
            expect(it1362.errors.items(true).find((i) => i.id === id)!.detail).not.toContain('times');
        } finally { await f.close(); }
    });

    it.each<[string, Partial<CallContext>]>([
        ['may only look', { isOwner: false, readonly: true }],
        ['was set to watch only', { viewOnly: true }],
        ['has one workspace', { isOwner: false, workspaceId: 'work' }],
    ])('somebody who %s dismisses nothing and learns nothing', async (_name, less) => {
        const { f, it1362, press } = await rig();
        try {
            const gone = await press('dismiss', { ...elsewhere, ...less }, `${HOST_ERROR_DECK_PREFIX}0000`);
            const refused = await press('dismiss', { ...elsewhere, ...less });
            expect(refused.ok).toBe(false);
            expect(refused).toEqual(gone);
            expect(it1362.errors.items(true)).toHaveLength(1);
        } finally { await f.close(); }
    });

    it('Open the log and Report happen in the window they were pressed in', async () => {
        const { f, it1362, press } = await rig();
        try {
            const id = it1362.errors.items(true)[0]!.id;
            expect(await press('open-log', CALLER_A)).toMatchObject({ ok: true });
            expect(await press('report', CALLER_A)).toMatchObject({ ok: true });
            expect(f.calls).toEqual([{ owner: CALLER_A.connectionId, effect: 'log', value: id }, { owner: CALLER_A.connectionId, effect: 'external', value: hostErrorReportUrl('2.0.0-beta.70') }]);
            // It is still there: only Dismiss clears it.
            expect(it1362.errors.items(true)).toHaveLength(1);
        } finally { await f.close(); }
    });

    it('from another computer Report opens in that computer’s window, and Open the log is refused', async () => {
        const { f, it1362, press } = await rig();
        try {
            const opened: string[] = [];
            expect(openedHere(it1362.errors.items(false)[0]!, 'report', true, (url) => { opened.push(url); })).toBe(true);
            expect(opened).toEqual([hostErrorReportUrl('2.0.0-beta.70')]);
            expect(await press('open-log', elsewhere)).toMatchObject({ ok: false });
            expect(f.calls).toEqual([]);
        } finally { await f.close(); }
    });
});

/** An error of the file system as Node raises it, with the frame it came from. */
const fsError = (code: string, words: string, call: string, path: string, frame = 'at rmSync (node:fs:1230:18)') => {
    const message = `${code}: ${words}, ${call} '${path}'`;
    return Object.assign(new Error(message), { code, stack: `Error: ${message}\n    ${frame}\n    at release (/app/dist/genie-host.js:10:5)` });
};
const said = (message: string) => Object.assign(new Error(message), { stack: `Error: ${message}\n    at read (/app/dist/genie-host.js:1:1)` });
const TMP = '/home/someone/.genie/cache/tmp/4242-1700000000000', WIN = 'C:\\Users\\some one\\.genie\\cache\\tmp\\';

describe('the same fault with another path', () => {
    it.each<[string, Error, Error]>([
        ['two throwaway folders', fsError('EPERM', 'operation not permitted', 'rmdir', `${TMP}/genie-login-claude-zKn3jY`), fsError('EPERM', 'operation not permitted', 'rmdir', `${TMP}/genie-login-claude-w8Val4`)],
        ['two folders on Windows, with a space', fsError('EPERM', 'operation not permitted', 'rmdir', `${WIN}genie-login-claude-zKn3jY`), fsError('EPERM', 'operation not permitted', 'rmdir', `${WIN}genie-login-claude-w8Val4`)],
        ['a file moved, both its names', said("EPERM: operation not permitted, rename '/a/b.111.tmp' -> '/a/b'"), said("EPERM: operation not permitted, rename '/c/d.222.tmp' -> '/c/d'")],
        ['a path with no quotes', said('cannot read /srv/one/notes.txt: it is gone'), said('cannot read /srv/two/list.txt: it is gone')],
        ['a random name with no path', said('take-over-zKn3jY could not be read'), said('take-over-w8Val4 could not be read')],
        ['an id', said('no session 0f8fad5b-d9cb-469f-a165-70867728950e'), said('no session 7c9e6679-7425-40de-944b-e07fc1f90ae7')],
    ])('%s: one, two times', (_name, a, b) => {
        const r = running();
        r.raise(a); r.raise(b);
        expect(r.errors.items(true).map((i) => i.detail)).toEqual([expect.stringContaining('This happened 2 times.')]);
        // CONTROL: the log has both, whole.
        for (const e of [a, b]) expect(r.lines.join('\n')).toContain(e.message);
    });

    it.each<[string, unknown, unknown]>([
        ['another reason for the same path', fsError('EPERM', 'operation not permitted', 'rmdir', TMP), fsError('EBUSY', 'resource busy or locked', 'rmdir', TMP)],
        ['another thing done to it', fsError('EPERM', 'operation not permitted', 'rmdir', TMP), fsError('EPERM', 'operation not permitted', 'unlink', TMP)],
        ['raised in another place', fsError('EPERM', 'operation not permitted', 'rmdir', TMP), fsError('EPERM', 'operation not permitted', 'rmdir', TMP, 'at rm (node:internal/fs/promises:1:1)')],
        ['a short number', 'the site on 8080 did not answer', 'the site on 8081 did not answer'],
        ['another address', 'no answer from https://one.test/a', 'no answer from https://two.test/a'],
        ['ordinary words with a dash', 'the read-Folder step failed', 'the read-Ticket step failed'],
    ])('%s: two', (_name, a, b) => {
        const r = running();
        r.raise(a); r.raise(b);
        expect(r.errors.items(true)).toHaveLength(2);
    });

    it('a message made to be slow to compare is not', () => {
        const r = running(), began = performance.now();
        for (const part of ["'", "'/", '/', '-a', 'C:/', "' ", 'a1', '0f']) r.raise(part.repeat(2_000));
        expect(performance.now() - began).toBeLessThan(1_000);
    });
});

describe('a full disk', () => {
    const full = () => Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    let dir: string;
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1362-full-')); });
    afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

    it('is said like any other, though the log cannot be written and what else listens writes to the disk too', async () => {
        const registry = new Registry(new Store(dir));
        await registry.load({ name: 'studio', healthy: true });
        const target = new EventEmitter(), time = clock(), errors = new HostErrors({ host: 'studio', version: '1' }, time);
        errors.install(target, () => { throw full(); });
        // As genie-host composes them: what keeps the activity list listens before the windows do.
        let wrote = 0;
        const windows: string[][] = [];
        registry.subscribe(() => { wrote++; throw full(); });
        registry.subscribe(() => { windows.push(errors.items(true).map((i) => i.title)); });
        wrote = 0; windows.length = 0;
        errors.onChange(() => { registry.touch(); });
        target.emit('uncaughtException', full());
        time.pass(0);
        expect(wrote).toBe(1);
        expect(windows).toEqual([['Genie recovered from an internal error.']]);
        // Whoever changed something still hears that a listener failed.
        expect(() => { registry.touch(); }).toThrow(/ENOSPC/);
        expect(windows).toHaveLength(2);
    });
});

it('the issue draft is titled in the words of the notice, with the version and nothing of the error', () => {
    expect(new URL(hostErrorReportUrl('2.0.0-beta.70')).searchParams.get('title')).toBe('[v2.0.0-beta.70] Genie recovered from an internal error');
});

describe('recording is safe', () => {
    it('nothing of an error is in what is shown, whatever it carries', () => {
        const r = running();
        const e = Object.assign(new Error('token-1362 in /home/someone/private-1362'), { code: 'ESECRET1362' });
        r.raise(e); r.reject('token-1362'); r.reject({ password: 'token-1362' });
        for (const here of [true, false]) expect(JSON.stringify(r.errors.items(here))).not.toMatch(/token-1362|private-1362|ESECRET1362|someone/);
        // CONTROL: the log has it.
        expect(r.lines.join('\n')).toContain('token-1362 in /home/someone/private-1362');
        expect(r.errors.items(true)).toHaveLength(3);
    });

    it('a value that throws when it is read is recorded, and raises nothing', () => {
        const r = running();
        const bad = Object.defineProperty(new Error('x'), 'message', { get() { throw new Error('read me not'); } });
        const worse = new Proxy({}, { get() { throw new Error('no'); }, getPrototypeOf() { throw new Error('no'); }, ownKeys() { throw new Error('no'); } });
        for (const v of [bad, worse, Object.create(null), undefined, null, Symbol('s'), 1n]) { expect(() => r.raise(v)).not.toThrow(); expect(() => r.reject(v)).not.toThrow(); }
        expect(r.errors.items(true).length).toBeGreaterThan(5);
    });

    it('a very large one is cut before it is compared or logged', () => {
        const r = running();
        r.raise(new Error('m'.repeat(5_000_000)));
        r.reject(Array.from({ length: 100_000 }, (_, i) => ({ i })));
        for (const line of r.lines) expect(line.length).toBeLessThan(20_000);
        const { message, stack, topFrame } = describeThrown(new Error('m'.repeat(5_000_000)));
        expect(message.length).toBeLessThan(5_000); expect(stack!.length).toBeLessThan(17_000);
        expect(topFrame).toMatch(/^at /);
    });

    it('a log that cannot be written changes nothing', () => {
        const target = new EventEmitter(), errors = new HostErrors({ host: 'studio', version: '1' }, clock());
        errors.install(target, () => { throw new Error('EPIPE'); });
        expect(() => target.emit('uncaughtException', new Error('a'))).not.toThrow();
        expect(errors.items(true)).toHaveLength(1);
    });

    it('the same one ten thousand times is one, with how often, and a few lines in the log', () => {
        const r = running(), same = new Error('write EPIPE');
        for (let n = 0; n < 10_000; n++) r.raise(same);
        expect(r.errors.items(true)).toHaveLength(1);
        expect(r.errors.items(true)[0]!.detail).toContain('This happened 10000 times.');
        expect(r.lines.length).toBeLessThan(20);
    });

    it('ten thousand different ones: twenty are kept, how many more is said, and the log takes no more than its share', () => {
        const r = running();
        for (let n = 0; n < 10_000; n++) r.raise(new Error(`number ${n}`));
        const items = r.errors.items(true);
        expect(items).toHaveLength(21);
        expect(items.at(-1)!.title).toBe('Genie recovered from 9980 more errors than it lists.');
        expect(r.errors.items(false).at(-1)!.title).toBe('Genie on studio recovered from 9980 more errors than it lists.');
        expect(r.lines).toHaveLength(LINES_A_MINUTE);
        r.time.pass(60_000); r.raise(new Error('later'));
        expect(r.lines.at(-1)).toContain(`(${10_000 - LINES_A_MINUTE} more errors were not written here)`);
        expect(r.errors.dismiss(items.at(-1)!.id)).toBe(true);
        expect(r.errors.items(true)).toHaveLength(20);
    });

    it('the windows are told after the handler, never in it, and an error in that very telling does not go round for ever', () => {
        const r = running();
        const told: number[] = [];
        // Each telling breaks in a way nothing catches, as an error in building a snapshot would.
        r.errors.onChange(() => { told.push(r.time.now()); r.raise(new Error('the telling broke')); });
        const began = r.time.now();
        r.raise(new Error('first'));
        expect(told).toEqual([]);
        r.time.pass(0);
        expect(told).toEqual([began]);
        r.time.pass(10 * 60_000);
        expect(told.length).toBeLessThan(10 * 60_000 / TOLD_AGAIN_MAX_MS + 10);
        // The last state is always told.
        expect(told.length).toBeGreaterThan(20);
    });

    it('after a quiet time the next one is told at once; one from before anybody listened is told when they do', () => {
        const r = running();
        r.raise(new Error('early'));
        r.time.pass(5_000);
        const told: number[] = [];
        r.errors.onChange(() => { told.push(r.time.now()); });
        r.time.pass(0);
        expect(told).toHaveLength(1);
        for (let n = 0; n < 50; n++) { r.raise(new Error(`n ${n}`)); r.time.pass(1_000); }
        r.time.pass(QUIET_MS + TOLD_AGAIN_MAX_MS);
        told.length = 0;
        const at = r.time.now();
        r.raise(new Error('after a while')); r.time.pass(0);
        expect(told).toEqual([at]);
    });

    it('a telling that throws, and Dismiss: said at once, whatever was said before it', () => {
        const r = running();
        let told = 0;
        r.errors.onChange(() => { told++; throw new Error('no window'); });
        r.raise(new Error('a'));
        expect(() => r.time.pass(0)).not.toThrow();
        for (let n = 0; n < 20; n++) { r.raise(new Error(`n ${n}`)); r.time.pass(400); }
        const before = told;
        expect(r.errors.dismiss(r.errors.items(true)[0]!.id)).toBe(true);
        expect(told).toBe(before + 1);
        expect(r.errors.dismiss('genie:main-error:x')).toBe(false);
    });
});
