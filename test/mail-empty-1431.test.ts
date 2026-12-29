import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { idsShown, keptDays, olderMail, whoseMail } from '../src/core/genie-mail-keep.js';
import type { CallContext } from '../src/core/remote-protocol.js';
import { sectionOf } from '../src/core/settings-nav.js';
import { SETTINGS } from '../src/core/settings.js';
import { AttentionStore } from '../src/main/attention-store.js';
import { PersonMail, settingsMailKeep, type MailKeepPort } from '../src/main/feature-mail.js';
import { HostFeatures } from '../src/main/features-host.js';
import { FlowStore } from '../src/main/flow-store.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { KnowledgeStore } from '../src/main/knowledge-store.js';
import { MailpitEvents, type EventSocket } from '../src/main/mailpit-events.js';
import { mailpitReader, type MailpitSummary } from '../src/main/mailpit-reader.js';
import { mailTools, type MailPort } from '../src/main/mcp-tools-mail.js';
import type { Caller } from '../src/main/mcp-tools.js';
import { SettingsStore } from '../src/main/settings-store.js';
import { rmHome } from './helpers/mail.js';
import { fakeMailpit, INBOXES, NAMES, settle, summary, who } from './inbox-genie-mail-1135.fixtures.js';

/**
 * GENIE MAIL CAN BE EMPTIED (Tynn #1431). The owner, 2026-12-27, over an Inbox of 16 test invitations: "Genie mail needs a
 * way to purge the emails so they don't pile up".
 *
 * Held here, in the host:
 *  1. MAILPIT TAKES AN EMPTY LIST AS "EVERY MAIL", for deleting and for marking read: neither is ever sent;
 *  2. what the question counts is every mail, not the 100 on the page, and what goes is exactly what it counted;
 *  3. a delete that stops half way says how many are left, from Mailpit's own list;
 *  4. how long mail is kept: nothing goes by age before the person chose; the host counts, with no window open;
 *  5. who may: somebody with full control of the machine.
 *
 * What the real Mailpit 1.30 does with these: test/mailpit-measure/mail-empty-1431.accept.ts. The page itself has its own tests.
 */
const NOW = Date.parse('2026-12-28T12:00:00Z');
const DAY = 86_400_000;
const HOUR = 3_600_000;
const at = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();
const orbit = (id: string, over: Partial<MailpitSummary> = {}) => summary(id, { To: [who('app@orbit.mail.gen')], From: who('a@example.test'), Created: at(1), ...over });
const cedar = (id: string, over: Partial<MailpitSummary> = {}) => summary(id, { To: [who('app@cedar.mail.gen')], From: who('a@example.test'), Created: at(1), ...over });
const many = (n: number, make: (id: string) => MailpitSummary, name: string) => Array.from({ length: n }, (_, i) => make(`${name}${i}`));
const removedBy = (asked: readonly string[]) => asked.filter((a) => a.startsWith('remove:')).flatMap((a) => a.slice('remove:'.length).split(','));

describe('1. an empty list is never sent: Mailpit reads it as every mail', () => {
    const recording = () => {
        const sent: Array<{ method: string; body: unknown }> = [];
        const reader = mailpitReader('http://127.0.0.1:4102', (async (_url: string, init?: RequestInit) => { sent.push({ method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null }); return new Response('ok'); }) as unknown as typeof fetch);
        return { sent, reader };
    };

    it.each([['no id', []], ['a blank id', ['']], ['a blank id among others', ['m1', '  ']]])('%s: refused before anything is sent, for deleting and for marking read', async (_what, ids) => {
        const { sent, reader } = recording();
        await expect(reader.remove(ids)).rejects.toThrow(/every mail/);
        await expect(reader.markRead(ids)).rejects.toThrow(/every mail/);
        expect(sent).toEqual([]);
    });

    it('something that is no list at all is refused the same way', async () => {
        const { sent, reader } = recording();
        for (const ids of [undefined, null, 'm1', {}]) {
            await expect(reader.remove(ids as never)).rejects.toThrow(/every mail/);
            await expect(reader.markRead(ids as never)).rejects.toThrow(/every mail/);
        }
        expect(sent).toEqual([]);
    });

    it('CONTROL: ids are sent as they are, and marking says read, not unread', async () => {
        const { sent, reader } = recording();
        await reader.remove(['m1', 'm2']);
        await reader.markRead(['m3']);
        expect(sent).toEqual([{ method: 'DELETE', body: { IDs: ['m1', 'm2'] } }, { method: 'PUT', body: { IDs: ['m3'], Read: true } }]);
    });

    it('an agent’s `mail` delete never comes to an empty list: not for a mail that is not there, another workspace’s, or one with no id', async () => {
        const held = [orbit('mine'), cedar('theirs'), orbit('')];
        const deletes: unknown[] = [];
        const reader = mailpitReader('http://127.0.0.1:4102', (async (_url: string, init?: RequestInit) => {
            if (init?.method === 'DELETE') { deletes.push(JSON.parse(String(init.body))); return new Response('ok'); }
            return Response.json({ messages: held, messages_count: held.length });
        }) as unknown as typeof fetch);
        const port: MailPort = { inboxes: (ws) => INBOXES.filter((i) => i.workspaceId === ws), create: async () => { throw new Error('not here'); }, rotate: async () => { throw new Error('not here'); }, remove: async () => {}, smtp: () => ({ host: 'mail.gen', port: 1 }), reader: () => reader };
        const [tool] = mailTools({ resolveCaller: () => ({ agentId: 'agent-a', workspaceId: 'ws-orbit', workspacePath: '/w/a' }) as Caller, mail: port });
        const call = (id: unknown) => tool!.handler({ action: 'delete', terminalId: 't', ...(id === undefined ? {} : { id }) } as never, { server: 'genie', tool: 'mail', headers: {} });
        for (const id of ['gone', 'theirs', '', '  ', [], null, undefined]) expect((await call(id)).isError, JSON.stringify(id)).toBe(true);
        expect(deletes).toEqual([]);
        // CONTROL: its own mail goes, and that one alone.
        expect((await call('mine')).isError).toBe(false);
        expect(deletes).toEqual([{ IDs: ['mine'] }]);
    });
});

describe('2. whose mail: every mail counted, by workspace', () => {
    const source = { id: 'shared', sendApiClosed: true };
    const name = (id: string) => NAMES[id] ?? null;

    it('each workspace with its own ids, the largest first; what is no workspace’s only under all', () => {
        const got = whoseMail([orbit('o1'), cedar('c1'), cedar('c2'), summary('x1', { To: [who('stranger@example.test')], From: who('b@example.test') })], INBOXES, source, name);
        expect(got.all).toEqual(['o1', 'c1', 'c2', 'x1']);
        expect(got.workspaces).toEqual([{ workspaceId: 'ws-cedar', name: 'cedar-shop', ids: ['c1', 'c2'], shared: 0 }, { workspaceId: 'ws-orbit', name: 'orbit-api', ids: ['o1'], shared: 0 }]);
    });

    it('a mail from one workspace to another is in both, and each says so', () => {
        const both = cedar('b1', { Username: 'app@orbit.mail.gen' });
        const got = whoseMail([both, orbit('o1')], INBOXES, source, name);
        expect(got.workspaces.map((w) => [w.name, w.ids, w.shared])).toEqual([['orbit-api', ['b1', 'o1'], 1], ['cedar-shop', ['b1'], 1]]);
    });

    it('two inboxes of ONE workspace on one mail are one mail, shared with nobody; a workspace with no mail is not listed', () => {
        const got = whoseMail([orbit('o1', { To: [who('app@orbit.mail.gen'), who('signup@orbit.mail.gen')] })], INBOXES, source, name);
        expect(got.workspaces).toEqual([{ workspaceId: 'ws-orbit', name: 'orbit-api', ids: ['o1'], shared: 0 }]);
    });

    it('two workspaces of one name stay two', () => {
        const got = whoseMail([orbit('o1'), cedar('c1')], INBOXES, source, () => 'shop');
        expect(got.workspaces.map((w) => [w.workspaceId, w.name, w.ids])).toEqual([['ws-orbit', 'shop', ['o1']], ['ws-cedar', 'shop', ['c1']]]);
    });

    it('the host reads past the 100 the page lists', async () => {
        const f = fakeMailpit({ messages: [...many(16, orbit, 'o'), ...many(240, cedar, 'c')] });
        const got = await new PersonMail(f.port, () => {}).whose();
        expect(got.all).toHaveLength(256);
        expect(got.workspaces.map((w) => [w.name, w.ids.length])).toEqual([['cedar-shop', 240], ['orbit-api', 16]]);
    });

    it('with no Mailpit to read it is refused in words, never answered with none', async () => {
        await expect(new PersonMail({ reader: () => null, inboxes: () => INBOXES, workspaceName: () => null }, () => {}).whose()).rejects.toThrow(/Genie Mail is not running/);
    });
});

describe('2. one workspace’s mail at a time', () => {
    const stray = (id: string, over: Partial<MailpitSummary> = {}) => summary(id, { To: [who('stranger@example.test')], From: who('b@example.test'), ...over });
    const listed = async (messages: MailpitSummary[], show?: string | null, port: Partial<ReturnType<typeof fakeMailpit>['port']> = {}) => {
        const f = fakeMailpit({ messages });
        return await new PersonMail({ ...f.port, ...port }, () => {}).list(undefined, { show });
    };

    it('every workspace that has mail, by name so none moves as mail comes; then what is no workspace’s; counted past the 100 of the page', async () => {
        const got = await listed([...many(16, orbit, 'o'), ...many(240, (id) => cedar(id, { Read: id !== 'c0' }), 'c'), stray('x1'), stray('x2', { Read: true })]);
        expect(got.groups).toEqual([{ id: 'ws-cedar', name: 'cedar-shop', count: 240, unread: 1 }, { id: 'ws-orbit', name: 'orbit-api', count: 16, unread: 16 }, { id: '', name: 'No workspace', count: 2, unread: 1 }]);
        expect([got.show, got.total, got.unread, got.items.length]).toEqual([null, 258, 18, 100]);
    });

    it('with all of it some workspace’s there is no such button', async () => {
        expect((await listed([orbit('o1')])).groups!.map((g) => g.id)).toEqual(['ws-orbit']);
    });

    it('a workspace’s newest 100 are of ITS mail, however much of another’s is newer', async () => {
        const got = await listed([...many(240, cedar, 'c'), ...many(120, orbit, 'o')], 'ws-orbit');
        expect(got.items.map((i) => i.id)).toEqual(many(100, orbit, 'o').map((m) => m.ID));
        expect([got.show, got.total]).toEqual(['ws-orbit', 360]);
        expect(got.groups!.find((g) => g.id === 'ws-orbit')!.count).toBe(120);
    });

    it('what is no workspace’s can be shown by itself', async () => {
        expect((await listed([orbit('o1'), stray('x1'), cedar('c1')], '')).items.map((i) => i.id)).toEqual(['x1']);
    });

    it('a workspace with no mail (any more): none, and never all of it', async () => {
        const got = await listed([orbit('o1')], 'ws-gone');
        expect([got.items, got.show, got.total]).toEqual([[], 'ws-gone', 1]);
    });

    it('two workspaces of one name are told apart by their mail address', async () => {
        expect((await listed([orbit('o1'), cedar('c1')], null, { workspaceName: () => 'shop' })).groups!.map((g) => [g.id, g.name])).toEqual([['ws-cedar', 'shop (cedar)'], ['ws-orbit', 'shop (orbit)']]);
    });

    it('the question names what is no workspace’s too', async () => {
        const f = fakeMailpit({ messages: [orbit('o1'), stray('x1')] });
        const whose = await new PersonMail(f.port, () => {}).whose();
        expect(whose.none).toEqual(['x1']);
        expect([idsShown(whose, null), idsShown(whose, ''), idsShown(whose, 'ws-orbit'), idsShown(whose, 'ws-gone')]).toEqual([['o1', 'x1'], ['x1'], ['o1'], []]);
    });
});

describe('2. what goes is exactly what was counted', () => {
    it('a mail that arrives while the question is open stays', async () => {
        const f = fakeMailpit({ messages: [...many(3, orbit, 'o'), ...many(2, cedar, 'c')] });
        const mail = new PersonMail(f.port, () => {});
        const asked = (await mail.whose()).workspaces.find((w) => w.workspaceId === 'ws-orbit')!;
        f.arrive(orbit('late'));
        expect(await mail.remove(asked.ids)).toEqual({ did: 'delete', asked: 3, left: 0 });
        expect(f.pool.map((m) => m.ID)).toEqual(['late', 'c0', 'c1']);
    });

    it('240 go in parts, every one of them once, and the count and an open page are told', async () => {
        const f = fakeMailpit({ messages: [...many(240, cedar, 'c'), ...many(16, orbit, 'o')] });
        let told = 0;
        const mail = new PersonMail(f.port, () => { told += 1; });
        await mail.refresh();
        const before = mail.section();
        expect(await mail.remove(many(240, cedar, 'c').map((m) => m.ID))).toEqual({ did: 'delete', asked: 240, left: 0 });
        expect(removedBy(f.asked).sort()).toEqual(many(240, cedar, 'c').map((m) => m.ID).sort());
        expect(f.asked.filter((a) => a.startsWith('remove:')).length).toBeGreaterThan(1);
        expect(mail.section().unread).toBe(16);
        expect(mail.section().changed).toBeGreaterThan(before.changed);
        expect(told).toBeGreaterThan(0);
    });

    it('one that somebody else took meanwhile is not sent: Mailpit refuses the whole list over it', async () => {
        const f = fakeMailpit({ messages: many(3, orbit, 'o') });
        const mail = new PersonMail(f.port, () => {});
        f.vanish('o1');
        expect(await mail.remove(['o0', 'o1', 'o2'])).toEqual({ did: 'delete', asked: 3, left: 0 });
        expect(removedBy(f.asked)).toEqual(['o0', 'o2']);
        expect(f.pool).toEqual([]);
    });

    it('all of them gone already: nothing is sent, least of all an empty list', async () => {
        const f = fakeMailpit({ messages: [orbit('o0'), cedar('keep')] });
        const mail = new PersonMail(f.port, () => {});
        f.vanish('o0');
        expect(await mail.remove(['o0'])).toEqual({ did: 'delete', asked: 1, left: 0 });
        expect(f.asked.filter((a) => a.startsWith('remove:'))).toEqual([]);
        expect(f.pool.map((m) => m.ID)).toEqual(['keep']);
    });

    it('the same id twice is one mail', async () => {
        const f = fakeMailpit({ messages: many(2, orbit, 'o') });
        expect(await new PersonMail(f.port, () => {}).remove(['o0', 'o0'])).toEqual({ did: 'delete', asked: 1, left: 0 });
        expect(f.pool.map((m) => m.ID)).toEqual(['o1']);
    });

    it.each([['nothing', []], ['no list', undefined], ['a word', 'o0'], ['a blank', ['o0', '']], ['a number', [1]], ['an id too long', ['x'.repeat(300)]], ['far too many', Array.from({ length: 20_001 }, (_, i) => `m${i}`)]])('a request with %s is refused, and Mailpit is not asked', async (_what, ids) => {
        const f = fakeMailpit({ messages: many(2, orbit, 'o') });
        await expect(new PersonMail(f.port, () => {}).remove(ids as never)).rejects.toThrow(/no mail was deleted/i);
        expect(f.asked).toEqual([]);
        expect(f.pool).toHaveLength(2);
    });

    it('two deletes at once: one after the other, so neither names a mail the other took', async () => {
        const f = fakeMailpit({ messages: many(150, orbit, 'o') });
        const mail = new PersonMail(f.port, () => {});
        const ids = f.pool.map((m) => m.ID);
        expect(await Promise.all([mail.remove(ids), mail.remove(ids)])).toEqual([{ did: 'delete', asked: 150, left: 0 }, { did: 'delete', asked: 150, left: 0 }]);
        expect(removedBy(f.asked)).toHaveLength(150);
    });
});

describe('3. a delete that stops half way', () => {
    it('says why and how many of them are still there, read from Mailpit; the open page is told', async () => {
        const f = fakeMailpit({ messages: many(240, cedar, 'c') });
        const real = f.reader.remove;
        let calls = 0;
        f.reader.remove = async (ids) => { calls += 1; if (calls > 1) throw new Error('fetch failed'); return real(ids); };
        const mail = new PersonMail(f.port, () => {});
        const before = mail.section().changed;
        const done = await mail.remove(f.pool.map((m) => m.ID));
        expect(done).toMatchObject({ did: 'delete', asked: 240, left: f.pool.length, problem: expect.stringContaining('fetch failed') });
        expect(f.pool.length).toBeGreaterThan(0);
        expect(f.pool.length).toBeLessThan(240);
        expect(mail.section().changed).toBeGreaterThan(before);
        // CONTROL: the rest go when it is asked again.
        f.reader.remove = real;
        expect(await mail.remove(f.pool.map((m) => m.ID))).toMatchObject({ left: 0 });
        expect(f.pool).toEqual([]);
    });

    it('Mailpit gone altogether: how many are left is not known, and no number is made up', async () => {
        const f = fakeMailpit({ messages: many(5, orbit, 'o') });
        f.reader.remove = async () => { f.reader.page = async () => { throw new Error('connect ECONNREFUSED'); }; throw new Error('connect ECONNREFUSED'); };
        const done = await new PersonMail(f.port, () => {}).remove(['o0', 'o1']);
        expect(done).toEqual({ did: 'delete', asked: 2, left: null, problem: 'connect ECONNREFUSED' });
    });

    it('a Mailpit that says yes and deletes nothing is not asked for ever', async () => {
        const f = fakeMailpit({ messages: many(5, orbit, 'o') });
        let calls = 0;
        f.reader.remove = async () => { calls += 1; if (calls > 20) throw new Error('asked for ever'); };
        const done = await new PersonMail(f.port, () => {}).remove(['o0', 'o1']);
        expect(done).toMatchObject({ left: 2, problem: expect.stringMatching(/still/) });
        expect(calls).toBe(1);
    });
});

describe('mark all read', () => {
    it('marks those unread at the press, past the page’s 100, and deletes nothing', async () => {
        const f = fakeMailpit({ messages: [...many(150, orbit, 'o'), orbit('seen', { Read: true })] });
        const mail = new PersonMail(f.port, () => {});
        expect(await mail.readAll()).toEqual({ did: 'read', asked: 150, left: 0 });
        expect(f.pool).toHaveLength(151);
        expect(mail.section().unread).toBe(0);
        expect(f.asked.filter((a) => a.startsWith('markRead:')).join()).not.toContain('seen');
    });

    it('none unread: nothing is sent (an empty list would be every mail)', async () => {
        const f = fakeMailpit({ messages: [orbit('seen', { Read: true })] });
        expect(await new PersonMail(f.port, () => {}).readAll()).toEqual({ did: 'read', asked: 0, left: 0 });
        expect(f.asked.filter((a) => a.startsWith('markRead:'))).toEqual([]);
    });

    it('one that arrives after the press stays unread', async () => {
        const f = fakeMailpit({ messages: many(2, orbit, 'o') });
        const real = f.reader.markRead;
        f.reader.markRead = async (ids) => { f.arrive(orbit('late')); return real(ids); };
        const mail = new PersonMail(f.port, () => {});
        await mail.readAll();
        expect(f.pool.filter((m) => !m.Read).map((m) => m.ID)).toEqual(['late']);
        expect(mail.section().unread).toBe(1);
    });

    it('of the workspace that is shown, and of no other; what is no workspace’s by itself; a workspace that is gone: nothing', async () => {
        const messages = () => [...many(3, orbit, 'o'), ...many(2, cedar, 'c'), summary('x1', { To: [who('stranger@example.test')], From: who('b@example.test') })];
        for (const [show, marked] of [['ws-orbit', ['o0', 'o1', 'o2']], ['', ['x1']], ['ws-gone', []]] as const) {
            const f = fakeMailpit({ messages: messages() });
            expect(await new PersonMail(f.port, () => {}).readAll(show)).toEqual({ did: 'read', asked: marked.length, left: 0 });
            expect(f.pool.filter((m) => m.Read).map((m) => m.ID), show).toEqual(marked);
        }
    });

    it('stopping half way says how many are left', async () => {
        const f = fakeMailpit({ messages: many(150, orbit, 'o') });
        const real = f.reader.markRead;
        let calls = 0;
        f.reader.markRead = async (ids) => { calls += 1; if (calls > 1) throw new Error('fetch failed'); return real(ids); };
        const done = await new PersonMail(f.port, () => {}).readAll();
        expect(done).toMatchObject({ did: 'read', asked: 150, left: f.pool.filter((m) => !m.Read).length, problem: 'fetch failed' });
        expect(done.left).toBeGreaterThan(0);
    });
});

describe('mail somebody else took away reaches an open page', () => {
    it('deleted by an agent, by Mailpit’s own limit or in its web inbox: the count is read again and the page told', async () => {
        const f = fakeMailpit({ messages: many(3, orbit, 'o') });
        const mail = new PersonMail(f.port, () => {});
        const stop = mail.watch();
        await settle();
        const before = mail.section();
        f.vanish('o1');
        await vi.waitFor(() => { expect(mail.section().unread).toBe(2); });
        expect(mail.section().changed).toBeGreaterThan(before.changed);
        stop();
    });

    it('Mailpit’s events for it are heard, a burst of them is one word, and `new` stays a message', async () => {
        vi.useFakeTimers();
        try {
            const on = new Map<string, (e: unknown) => void>();
            const events = new MailpitEvents({ url: () => 'http://127.0.0.1:4102', connect: () => ({ addEventListener: (type: string, fn: (e: unknown) => void) => { on.set(type, fn); }, close: () => {} }) as EventSocket });
            const came: string[] = [];
            let gone = 0;
            const sub = events.subscribe((m) => { came.push(m.ID); }, () => { gone += 1; });
            const say = (Type: string, Data: unknown) => on.get('message')!({ data: JSON.stringify({ Type, Data }) });
            on.get('open')!({});
            for (let i = 0; i < 240; i++) say('delete', { ID: `m${i}` });
            await vi.advanceTimersByTimeAsync(2_000);
            expect(gone).toBe(1);
            say('prune', null);
            await vi.advanceTimersByTimeAsync(2_000);
            say('truncate', null);
            await vi.advanceTimersByTimeAsync(2_000);
            expect(gone).toBe(3);
            // CONTROL: a mail that was read, the statistics, and a new one are not that.
            say('update', { ID: 'm1', Read: true });
            say('stats', {});
            say('new', orbit('n1'));
            await vi.advanceTimersByTimeAsync(2_000);
            expect(gone).toBe(3);
            expect(came).toEqual(['n1']);
            say('delete', { ID: 'm9' });
            sub.close();
            await vi.advanceTimersByTimeAsync(2_000);
            expect(gone).toBe(3);
        } finally { vi.useRealTimers(); }
    });
});

describe('4. how long mail is kept', () => {
    /** A setting held in memory, as `settingsMailKeep` answers it. */
    const keeping = (start: string | null) => {
        let value = start;
        const listeners = new Set<() => void>();
        const keep: MailKeepPort = {
            days: () => (value === null ? null : keptDays(value)), chosen: () => value !== null,
            choose: async (v) => { value = v; for (const l of [...listeners]) l(); }, onChange: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
        };
        return { keep, value: () => value, listeners };
    };
    const mixed = () => [orbit('new', { Created: at(1) }), orbit('d29', { Created: at(29.9) }), cedar('d31', { Created: at(30.1), Read: true }), cedar('d100', { Created: at(100) }), orbit('undated', { Created: 'not a date' })];
    beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
    afterEach(() => { vi.useRealTimers(); });

    it('the choices, read strictly: anything else keeps by age for ever', () => {
        expect(['7', '30', '90', 'none', '', '0', '-1', '1e9', 'x', true].map((v) => keptDays(v as never))).toEqual([7, 30, 90, null, null, null, null, null, null, null]);
    });

    it('older than the days, by when Mailpit took it; one with no date it can read is not old', () => {
        expect(olderMail(mixed(), 30, NOW)).toEqual(['d31', 'd100']);
        expect(olderMail(mixed(), null, NOW)).toEqual([]);
    });

    it('older mail goes at the start and every hour, with no window open and nothing asked of it', async () => {
        const f = fakeMailpit({ messages: mixed() });
        const mail = new PersonMail({ ...f.port, keep: keeping('30').keep }, () => {});
        await vi.advanceTimersByTimeAsync(60_000);
        expect(f.pool.map((m) => m.ID)).toEqual(['new', 'd29', 'undated']);
        await vi.advanceTimersByTimeAsync(4 * HOUR);
        expect(f.pool.map((m) => m.ID)).toEqual(['new', 'undated']);
        expect(mail.section().unread).toBe(2);
        mail.close();
        f.pool.push(orbit('old', { Created: at(300) }));
        await vi.advanceTimersByTimeAsync(24 * HOUR);
        expect(f.pool.map((m) => m.ID)).toContain('old');
    });

    it('nobody chose yet: nothing goes, however old; the list says how many are older than 30 days', async () => {
        const f = fakeMailpit({ messages: [...many(150, orbit, 'o'), ...many(41, (id) => cedar(id, { Created: at(45) }), 'old')] });
        const k = keeping(null);
        const mail = new PersonMail({ ...f.port, keep: k.keep }, () => {});
        await vi.advanceTimersByTimeAsync(48 * HOUR);
        expect(f.pool).toHaveLength(191);
        expect(k.value()).toBeNull();
        expect(f.asked.filter((a) => a.startsWith('remove:'))).toEqual([]);
        expect((await mail.list()).askKeep).toEqual({ days: 30, older: 41 });
        mail.close();
    });

    it('asked with none that old too: the first choice is the person’s either way', async () => {
        const mail = new PersonMail({ ...fakeMailpit({ messages: [orbit('o1')] }).port, keep: keeping(null).keep }, () => {});
        expect((await mail.list()).askKeep).toEqual({ days: 30, older: 0 });
        mail.close();
    });

    it('chosen, whichever: the list asks no more', async () => {
        for (const v of ['7', '30', 'none']) {
            const mail = new PersonMail({ ...fakeMailpit({ messages: mixed() }).port, keep: keeping(v).keep }, () => {});
            expect((await mail.list()).askKeep, v).toBeUndefined();
            mail.close();
        }
    });

    it('a Mailpit with no mail in it yet starts at 30 days, unasked', async () => {
        const f = fakeMailpit({ messages: [] });
        const k = keeping(null);
        const mail = new PersonMail({ ...f.port, keep: k.keep }, () => {});
        await vi.advanceTimersByTimeAsync(60_000);
        expect(k.value()).toBe('30');
        expect((await mail.list()).askKeep).toBeUndefined();
        mail.close();
    });

    it('after the end of the host nothing is looked at and nothing is chosen, though it is empty by then', async () => {
        const f = fakeMailpit({ messages: [orbit('o1')] });
        const k = keeping(null);
        const mail = new PersonMail({ ...f.port, keep: k.keep }, () => {});
        await vi.advanceTimersByTimeAsync(60_000);
        mail.close();
        f.pool.length = 0;
        await vi.advanceTimersByTimeAsync(24 * HOUR);
        expect(k.value()).toBeNull();
    });

    it('…but not one that does not answer, and not one that is not there: that is no empty one', async () => {
        const f = fakeMailpit({ messages: [] });
        f.reader.page = async () => { throw new Error('connect ECONNREFUSED'); };
        for (const reader of [() => f.reader, () => null]) {
            const k = keeping(null);
            const mail = new PersonMail({ ...f.port, reader, keep: k.keep }, () => {});
            await vi.advanceTimersByTimeAsync(3 * HOUR);
            expect(k.value()).toBeNull();
            mail.close();
        }
    });

    it('the choice acts at once; "No time limit" takes nothing', async () => {
        const f = fakeMailpit({ messages: mixed() });
        const k = keeping(null);
        const mail = new PersonMail({ ...f.port, keep: k.keep }, () => {});
        await vi.advanceTimersByTimeAsync(60_000);
        await k.keep.choose('none');
        await vi.advanceTimersByTimeAsync(1_000);
        expect(f.pool).toHaveLength(5);
        await k.keep.choose('30');
        await vi.advanceTimersByTimeAsync(1_000);
        expect(f.pool.map((m) => m.ID)).toEqual(['new', 'd29', 'undated']);
        mail.close();
        expect(k.listeners.size).toBe(0);
    });

    it('Mailpit not up yet when Genie starts: tried again within minutes, not after an hour', async () => {
        const f = fakeMailpit({ messages: mixed() });
        const page = f.reader.page;
        f.reader.page = async () => { throw new Error('connect ECONNREFUSED'); };
        const mail = new PersonMail({ ...f.port, keep: keeping('30').keep }, () => {});
        await vi.advanceTimersByTimeAsync(90_000);
        f.reader.page = page;
        await vi.advanceTimersByTimeAsync(6 * 60_000);
        expect(f.pool.map((m) => m.ID)).toEqual(['new', 'd29', 'undated']);
        mail.close();
    });

    it('nothing old: nothing is sent and no window is told', async () => {
        const f = fakeMailpit({ messages: [orbit('o1')] });
        let told = 0;
        const mail = new PersonMail({ ...f.port, keep: keeping('30').keep }, () => { told += 1; });
        await vi.advanceTimersByTimeAsync(10 * HOUR);
        expect(f.asked.filter((a) => a.startsWith('remove:'))).toEqual([]);
        expect(told).toBe(0);
        mail.close();
    });
});

describe('4. the setting', () => {
    const def = SETTINGS.find((s) => s.key === 'mail_kept_days')!;

    it('is the host’s, on General, with its four choices; what stands before a choice is that nothing goes by age', () => {
        expect(def).toMatchObject({ scope: 'host', type: 'enum', options: ['7', '30', '90', 'none'], default: 'none', label: 'Keep Genie Mail for' });
        expect(def.type === 'enum' && def.optionLabels).toEqual({ 7: '7 days', 30: '30 days', 90: '90 days', none: 'No time limit' });
        expect(sectionOf(def.key)).toBe('general');
    });

    it('says that it is for good, and the limit that holds whatever is chosen', () => {
        expect(def.description).toMatch(/for good/);
        expect(def.description).toMatch(/500/);
    });

    it('no number that nothing keeps to is left in the code', async () => {
        const source = await readFile(join(import.meta.dirname, '../src/core/mail.ts'), 'utf8');
        expect(source).not.toMatch(/CAPS/);
    });

    it('chosen or not is told apart, "No time limit" chosen by the person included, and survives a restart', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'genie-mail-keep-'));
        try {
            const store = await SettingsStore.open(dir);
            const keep = settingsMailKeep(store);
            expect([keep.chosen(), keep.days()]).toEqual([false, null]);
            let told = 0;
            const off = keep.onChange(() => { told += 1; });
            await store.set('do_not_disturb', true);
            expect(told).toBe(0);
            await store.set('mail_kept_days', 'none');
            expect([keep.chosen(), keep.days(), told]).toEqual([true, null, 1]);
            await keep.choose('30');
            expect([keep.chosen(), keep.days(), told]).toEqual([true, 30, 2]);
            off();
            const again = settingsMailKeep(await SettingsStore.open(dir));
            expect([again.chosen(), again.days()]).toEqual([true, 30]);
        } finally { await rm(dir, { recursive: true, force: true }); }
    });
});

describe('5. who may, through the window’s own actions', () => {
    const owner: CallContext = Object.freeze({ connectionId: 'owner-1431', origin: 'local-window', profile: 'desktop', isOwner: true, workspaceId: null, readonly: false, label: 'fixture owner' });
    const full: CallContext = Object.freeze({ ...owner, connectionId: 'full-1431', isOwner: false });
    const oneWorkspace: CallContext = Object.freeze({ ...owner, connectionId: 'one-1431', isOwner: false, workspaceId: 'ws-orbit' });
    const looks: CallContext = Object.freeze({ ...owner, connectionId: 'looks-1431', readonly: true });
    let dir: string, knowledge: KnowledgeStore, service: HostFeatures | null = null;
    const make = async (mail: ReturnType<typeof fakeMailpit>['port']) => {
        const settings = await SettingsStore.open(dir), inbox = await InboxStore.open(dir);
        knowledge = KnowledgeStore.open(dir);
        service = new HostFeatures({ settings, knowledge, flows: await FlowStore.open(dir), inbox, attention: await AttentionStore.open(dir, inbox), roster: () => [],
            resolveAddress: () => ({ kind: 'none' }) as never, mailRefusal: () => null, workspaceIds: () => ['ws-orbit'], runFlow: async () => {}, refreshPlugins: async () => {}, applyRemote: async () => {}, mail });
        return service;
    };
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-mail-1431-')); });
    afterEach(async () => { service?.close(); service = null; knowledge?.close(); await rmHome(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

    it.each([['a link to one workspace, with Control', oneWorkspace], ['somebody who may only look', looks]])('%s: refused in words, and Mailpit is not asked', async (_who, context) => {
        const f = fakeMailpit();
        const host = await make(f.port);
        for (const action of [{ kind: 'mail.whose' }, { kind: 'mail.delete', ids: ['m4'] }, { kind: 'mail.readAll' }] as const) await expect(host.act(action, context), action.kind).rejects.toThrow(/full control of this machine/);
        expect(f.asked.filter((a) => !a.startsWith('page:'))).toEqual([]);
        expect(f.pool).toHaveLength(4);
    });

    it.each([['the owner', owner], ['somebody with full control of the machine', full]])('%s: counts, deletes, marks read; each answer is the asker’s alone', async (_who, context) => {
        const f = fakeMailpit();
        const host = await make(f.port);
        const whose = (await host.act({ kind: 'mail.whose' }, context)).mail!.whose!;
        expect(whose.workspaces.map((w) => [w.name, w.ids])).toEqual([['orbit-api', ['m4', 'm2']], ['cedar-shop', ['m3']]]);
        const gone = (await host.act({ kind: 'mail.delete', ids: whose.workspaces[0]!.ids }, context)).mail!;
        // The list comes with it, so the rows go as the answer does.
        expect(gone.done).toEqual({ did: 'delete', asked: 2, left: 0 });
        expect(gone.list!.items.map((i) => i.id)).toEqual(['m3', 'm1']);
        f.arrive(summary('m5', { To: [who('app@orbit.mail.gen')] }));
        const read = (await host.act({ kind: 'mail.readAll' }, context)).mail!;
        expect(read.done).toEqual({ did: 'read', asked: 1, left: 0 });
        expect(read.unread).toBe(0);
        const later = (await host.snapshot(context)).mail!;
        expect([later.whose ?? null, later.done ?? null, later.list ?? null]).toEqual([null, null, null]);
    });

    it('the list that comes with it is of the workspace that is shown; marking read keeps to it', async () => {
        const f = fakeMailpit();
        const host = await make(f.port);
        const gone = (await host.act({ kind: 'mail.delete', ids: ['m4'], show: 'ws-orbit' }, owner)).mail!;
        expect([gone.list!.show, gone.list!.items.map((i) => i.id)]).toEqual(['ws-orbit', ['m2']]);
        const read = (await host.act({ kind: 'mail.readAll', show: 'ws-cedar' }, owner)).mail!;
        expect([read.done, read.list!.items.map((i) => i.id)]).toEqual([{ did: 'read', asked: 0, left: 0 }, ['m3']]);
        expect(f.pool.find((m) => m.ID === 'm2')!.Read).toBe(false);
        expect((await host.act({ kind: 'mail.list', show: 'ws-cedar' }, owner)).mail!.list!.items.map((i) => i.id)).toEqual(['m3']);
    });

    it('something that names no workspace is refused, never taken as all of them', async () => {
        const f = fakeMailpit();
        const host = await make(f.port);
        for (const show of [1, {}, ['ws-orbit'], true, 'x'.repeat(300)]) for (const kind of ['mail.readAll', 'mail.list'] as const) await expect(host.act({ kind, show } as never, owner), JSON.stringify(show)).rejects.toThrow(/which workspace/);
        expect(f.asked.filter((a) => a.startsWith('markRead:'))).toEqual([]);
    });

    it('Mailpit gone after a delete that stopped: the answer still comes, with what is known', async () => {
        const f = fakeMailpit();
        f.reader.remove = async () => { f.reader.page = async () => { throw new Error('connect ECONNREFUSED'); }; throw new Error('connect ECONNREFUSED'); };
        const host = await make(f.port);
        const answer = (await host.act({ kind: 'mail.delete', ids: ['m4'] }, owner)).mail!;
        expect(answer.done).toEqual({ did: 'delete', asked: 1, left: null, problem: 'connect ECONNREFUSED' });
        expect(answer.list ?? null).toBeNull();
    });
});
