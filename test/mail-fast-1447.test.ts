import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallContext } from '../src/core/remote-protocol.js';
import { LongWait } from '../src/main/feature-waits.js';
import { HostFeatures, type HostFeaturesPorts } from '../src/main/features-host.js';
import type { FeatureAction } from '../src/renderer/features.js';
import { groupTwoFixture, type GroupTwoFixture } from './helpers/features-host-group2.js';
import { fakeMailpit, settle } from './inbox-genie-mail-1135.fixtures.js';

/**
 * GENIE MAIL IS READ AT ONCE, WHATEVER ELSE GENIE IS DOING (Tynn #1447). Mailpit answered a list of 50 in 12 ms, and the page waited
 * for minutes: a window's actions went one after another, reading mail among them, and its answer was built with everything
 * else the host shows (the hosting and services part alone took 1.5 s on average on that machine).
 */
const owner: CallContext = Object.freeze({ connectionId: 'owner-1447', origin: 'local-window', profile: 'desktop', isOwner: true, workspaceId: null, readonly: false, label: 'fixture owner' });
const oneWorkspace: CallContext = Object.freeze({ ...owner, connectionId: 'one-1447', isOwner: false, workspaceId: 'ws-orbit' });
const HELD: FeatureAction = { kind: 'settings.set', key: 'publisher_checks_off', value: true };
const READS = [{ kind: 'mail.list' }, { kind: 'mail.read', id: 'm2' }, { kind: 'mail.pictures', id: 'm2', urls: [] }, { kind: 'mail.whose' }] as const satisfies readonly FeatureAction[];

let f: GroupTwoFixture, service: HostFeatures | null, mailpit: ReturnType<typeof fakeMailpit>, release: () => void;
beforeEach(async () => { f = await groupTwoFixture(); mailpit = fakeMailpit(); });
afterEach(async () => { release(); vi.useRealTimers(); await settle(); service?.close(); service = null; await f.close(); });
/** A host with real hosting and a Mailpit. `HELD` takes until `release()`. */
function make(over: Partial<HostFeaturesPorts> = {}): HostFeatures {
    const held = new Promise<void>((done) => { release = done; });
    service = new HostFeatures({ ...f.service.ports, mail: { ...mailpit.port, fetchPicture: async () => { throw new Error('no picture was asked for'); } }, refreshPlugins: () => held, ...over });
    return service;
}
/** What it came to by now; `'waits'` = not answered. */
async function byNow<T>(work: Promise<T>): Promise<T | 'waits'> {
    work.catch(() => {});
    return Promise.race([work, new Promise<'waits'>((r) => { setTimeout(() => { r('waits'); }, 400); })]);
}

describe('reading mail while another action of the same window runs', () => {
    it.each(READS)('$kind is answered; it does not wait for it', async (action) => {
        const host = make();
        const other = host.act(HELD, owner);
        expect(await byNow(other)).toBe('waits');
        const answer = await byNow(host.act({ ...action, alone: true }, owner));
        expect(answer).not.toBe('waits');
        expect(await byNow(other)).toBe('waits');
        const mail = (answer as Exclude<typeof answer, 'waits'>).mail!;
        const part = { 'mail.list': mail.list?.items.length, 'mail.read': mail.message?.id, 'mail.pictures': mail.pictures?.id, 'mail.whose': mail.whose?.all.length }[action.kind];
        expect(part).toBe({ 'mail.list': 4, 'mail.read': 'm2', 'mail.pictures': 'm2', 'mail.whose': 4 }[action.kind]);
        release();
        await other;
    });

    it('CONTROL: what changes the mail takes its turn behind what changes the mail, and behind nothing else (Tynn #1369)', async () => {
        const host = make();
        const other = host.act(HELD, owner);
        let answer!: () => void;
        const slow = new Promise<void>((r) => { answer = r; }), remove = mailpit.reader.remove;
        mailpit.reader.remove = async (ids) => { await slow; return remove(ids); };
        const first = host.act({ kind: 'mail.delete', ids: ['m4'] }, owner), second = host.act({ kind: 'mail.readAll' }, owner);
        expect(await byNow(second)).toBe('waits');
        expect(mailpit.pool).toHaveLength(4);
        answer();
        expect((await first).mail!.done).toEqual({ did: 'delete', asked: 1, left: 0 });
        expect((await second).mail!.done).toMatchObject({ did: 'read' });
        expect(await byNow(other)).toBe('waits');
        release();
        await other;
    });
});

describe('the answer', () => {
    it.each(READS)('$kind asked for alone: the mail and nothing else, and no other part is built for it', async (action) => {
        const parts: string[] = [];
        const host = make({ slowPart: { ms: 0, log: (part) => { parts.push(part); } } });
        f.hostingCalls.engineStatuses.mockClear();
        const answer = await host.act({ ...action, alone: true }, owner);
        expect(Object.keys(answer).sort()).toEqual(['mail', 'seq']);
        expect(answer.mail).toMatchObject({ available: expect.any(Boolean), changed: expect.any(Number) });
        expect(parts).toEqual([]);
        expect(f.hostingCalls.engineStatuses).not.toHaveBeenCalled();
        // CONTROL: this host does build them, and says so.
        await host.snapshot(owner);
        expect(parts).toContain('hosting/services');
        expect(f.hostingCalls.engineStatuses).toHaveBeenCalled();
    });

    it('a window of an older Genie asks as before and is given everything, for it takes the answer as such; nothing of it is kept', async () => {
        const host = make();
        const other = host.act(HELD, owner);
        const answer = await byNow(host.act({ kind: 'mail.list' }, owner));
        expect(answer).not.toBe('waits');
        expect(answer).toMatchObject({ mail: { list: { total: 4 } }, services: { instances: [] }, settings: {} });
        expect((await host.snapshot(owner)).mail!.list ?? null).toBeNull();
        release();
        await other;
    });

    it('newer than every answer before it, so a window knows which of two counts to show', async () => {
        const host = make();
        const before = (await host.snapshot(owner)).seq!;
        expect((await host.act({ kind: 'mail.list', alone: true }, owner)).seq!).toBeGreaterThan(before);
    });
});

describe('who may, as before', () => {
    it('no mail here: refused in words', async () => {
        const { mail: _none, ...rest } = make().ports;
        service!.close();
        service = new HostFeatures(rest);
        for (const action of READS) await expect(service.act({ ...action, alone: true }, owner), action.kind).rejects.toThrow(/Genie Mail/);
    });

    it('whose it all is takes full control of the machine, and setting Genie Mail up too; nothing else of it is asked', async () => {
        const open = vi.fn(async () => {});
        const host = make({ mail: { ...mailpit.port, reader: () => null, setup: { view: () => null, open, onChange: () => () => {} } } });
        await expect(host.act({ kind: 'mail.whose', alone: true }, oneWorkspace)).rejects.toThrow(/full control of this machine/);
        await host.act({ kind: 'mail.list', alone: true }, oneWorkspace);
        expect(open).not.toHaveBeenCalled();
        await host.act({ kind: 'mail.list', alone: true }, owner);
        expect(open).toHaveBeenCalledTimes(1);
    });

    it('a caller that was not let in is refused; one that asks without end is told to wait, and is heard again after', async () => {
        const host = make();
        await expect(host.act({ kind: 'mail.list', alone: true }, { ...owner, connectionId: '' })).rejects.toThrow(/admitted caller/);
        let answer!: () => void;
        const slow = new Promise<void>((r) => { answer = r; }), page = mailpit.reader.page;
        mailpit.reader.page = async (q) => { await slow; return page(q); };
        const asks = Array.from({ length: 32 }, () => host.act({ kind: 'mail.list', alone: true }, owner));
        await expect(host.act({ kind: 'mail.list', alone: true }, owner)).rejects.toThrow(/too many pending/);
        answer();
        await Promise.all(asks);
        expect((await host.act({ kind: 'mail.list', alone: true }, owner)).mail!.list!.total).toBe(4);
    });
});

describe('an action that waited long is said in the log: which, for which, how long, and nothing of what is in them', () => {
    const SECRET = 'invented-words-of-a-person', NEW_LINE = String.fromCharCode(10);
    /** About the same setting as `HELD`, so they wait for it. */
    const SAME = { ...HELD, value: SECRET } as unknown as FeatureAction, RESET: FeatureAction = { kind: 'settings.reset', key: 'publisher_checks_off' };
    it('while it still waits, and when its turn comes', async () => {
        const said: string[] = [];
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const host = make({ lifecycleLog: (line) => { said.push(line); } });
        const other = host.act(HELD, owner);
        const waits = host.act(RESET, owner);
        await settle();
        vi.advanceTimersByTime(4_000);
        expect(said).toEqual([]);
        vi.advanceTimersByTime(2_000);
        expect(said).toEqual(['features waiting action=settings.reset behind=settings.set ms=5000']);
        vi.advanceTimersByTime(60_000);
        release();
        await Promise.all([other, waits]);
        expect(said.slice(1)).toEqual(['features waited action=settings.reset behind=settings.set ms=66000']);
    });

    it('of several before it, the one that took longest is named; what is in them is not said', async () => {
        const said: string[] = [];
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const host = make({ lifecycleLog: (line) => { said.push(line); } });
        const all = [host.act(HELD, owner), host.act(RESET, owner), host.act(SAME, owner)];
        all[2]!.catch(() => {});
        await settle();
        vi.advanceTimersByTime(9_000);
        release();
        await Promise.allSettled(all);
        expect(said.filter((l) => l.startsWith('features waited action=settings.set'))).toEqual(['features waited action=settings.set behind=settings.set ms=9000']);
        expect(said.join()).not.toContain(SECRET);
        expect(said.join()).not.toContain('publisher_checks_off');
    });

    it('a kind that is no word is not written as it came', () => {
        const said: string[] = [];
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const wait = new LongWait(`x${NEW_LINE}${SECRET} y`, (line) => { said.push(line); });
        wait.waits(`y${NEW_LINE}${SECRET}`);
        vi.advanceTimersByTime(6_000);
        wait.over();
        expect(said).toEqual(['features waiting action=unknown behind=unknown ms=5000', 'features waited action=unknown behind=unknown ms=6000']);
    });

    it('one that was taken back before its turn is not said to have had it', () => {
        const said: string[] = [];
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const wait = new LongWait('settings.set', (line) => { said.push(line); });
        wait.waits('settings.set');
        vi.advanceTimersByTime(4_000);
        wait.drop();
        vi.advanceTimersByTime(60_000);
        expect(said).toEqual([]);
    });

    it('CONTROL: one about something else does not wait, and one that did not wait long is not said', async () => {
        const said: string[] = [];
        const host = make({ lifecycleLog: (line) => { said.push(line); } });
        const other = host.act(HELD, owner);
        expect(await byNow(host.act({ kind: 'knowledge.search', query: '' }, owner))).not.toBe('waits');
        const same = host.act(RESET, owner);
        release();
        await Promise.all([other, same]);
        expect(said).toEqual([]);
    });
});
