import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TYNN_VERSION_HEADER } from '../src/core/tynn-api-version.js';
import { CONTACTS_RECHECK_MS, CONTACTS_WAKE_LOOK_MS, HostContacts, workstationCalls } from '../src/main/host-contacts.js';
import type { SocketLike } from '../src/main/issue-watch-client.js';
import { TynnTooOldLatch } from '../src/core/tynn-too-old.js';
import { generateHostKeypair } from '../src/main/workstation-identity.js';
import { WorkstationService } from '../src/main/workstation-service.js';
import type { OwnAgent } from '../src/core/contacts.js';
import type { AgentRecord } from '../src/core/identity.js';
import { HostRegistry } from '../src/main/host-registry.js';
import { rmHome } from './helpers/mail.js';

/**
 * THE HOST HOLDS THE CONTACTS (Tynn #1555, #1556): it signs its own calls with this workstation's key, listens on this
 * workstation's channel, and reads again on every push, with no window open and nobody signed in.
 */
const settle = async () => { for (let i = 0; i < 12; i += 1) await new Promise((r) => setTimeout(r, 0)); };
const row = (id: string) => ({
    id, contact: { role: 'client', name: 'Mara Lindqvist', email: 'mara@example.com', workstation_id: 'ws-harbour', workstation: 'Harbour PC', agents: [], status: 'online' },
    agents: [], rights: { on: 'theirs', capability: 'control', whole: true, workspaces: [] }, asked_each_visit: false, stands: true, paused: null, knocks: [],
});
const answer = (status: number, text: string) => ({ ok: status < 300, status, headers: { get: () => null }, text: async () => text });

describe("a call signed with this workstation's key", () => {
    function calls(over: { status?: number; text?: string; id?: string | null } = {}) {
        const sent: Array<{ url: string; method: string; headers: Record<string, string>; body?: unknown }> = [];
        const tooOld = new TynnTooOldLatch();
        let n = 0;
        const call = workstationCalls({
            tynnHost: 'https://tynn.example/',
            workstation: () => (over.id === undefined ? 'ws 1' : over.id),
            authHeader: async () => { n += 1; return `Workstation ${n}:sig`; },
            fetch: async (url, init) => { sent.push({ url, method: init.method, headers: init.headers, body: init.body }); return answer(over.status ?? 200, over.text ?? '{"ok":1}'); },
            tooOld,
        });
        return { call, sent, tooOld };
    }

    it('goes to this workstation at Tynn, signed anew each time, naming the API date', async () => {
        const c = calls();
        expect(await c.call('PUT', '/relationships/r1/pause', { paused: true })).toEqual({ status: 200, body: { ok: 1 } });
        await c.call('GET', '/broadcasting-config');
        expect(c.sent.map((s) => [s.method, s.url, s.headers['authorization'], s.body])).toEqual([
            ['PUT', 'https://tynn.example/api/v1/workstations/ws%201/relationships/r1/pause', 'Workstation 1:sig', '{"paused":true}'],
            ['GET', 'https://tynn.example/api/v1/workstations/ws%201/broadcasting-config', 'Workstation 2:sig', undefined],
        ]);
        expect(Object.keys(c.sent[0]!.headers).map((h) => h.toLowerCase())).toContain(TYNN_VERSION_HEADER.toLowerCase());
    });

    it('sends nothing while this computer is no workstation', async () => {
        const c = calls({ id: null });
        await expect(c.call('GET', '/relationships')).rejects.toThrow();
        expect(c.sent).toEqual([]);
    });

    it('answers the status when the body is not JSON', async () => {
        expect(await calls({ status: 502, text: '<html>' }).call('GET', '/x')).toEqual({ status: 502, body: null });
    });

    it('stops asking once Tynn says that this Genie is too old', async () => {
        const c = calls({ status: 426, text: '{"code":"update_genie","min_genie":"2.0.0"}' });
        await expect(c.call('GET', '/relationships')).rejects.toThrow();
        expect(c.tooOld.current()).toMatchObject({ minGenie: '2.0.0' });
        await expect(c.call('GET', '/relationships')).rejects.toThrow();
        expect(c.sent).toHaveLength(1);
    });
});

describe('which workstation this is', () => {
    it('is none once Tynn has removed it, though its key is still here', async () => {
        const { privateKeyPem } = generateHostKeypair();
        let removed = false;
        const service = new WorkstationService({
            store: { canWrite: () => true, read: async () => ({ workstationId: 'ws-1', privateKeyPem }), write: async () => {}, removed: async () => removed },
            request: async () => { throw new Error('not asked'); },
            host: () => 'https://tynn.example', hostname: () => 'Harbour PC', machineKey: async () => null,
        });
        expect(await service.standing('https://tynn.example')).toMatchObject({ workstationId: 'ws-1' });
        removed = true;
        expect(await service.standing('https://tynn.example')).toBeNull();
    });
});

describe('the contacts of a running host', () => {
    class Socket implements SocketLike {
        closed = false;
        #on: Record<string, Array<(e: { data?: unknown }) => void>> = {};
        send() {}
        close() { this.closed = true; }
        addEventListener(type: string, fn: (e: { data?: unknown }) => void) { (this.#on[type] ??= []).push(fn); }
        drops() { for (const fn of this.#on['close'] ?? []) fn({}); }
        says(event: string, data: unknown = {}, channel?: string) { for (const fn of this.#on['message'] ?? []) fn({ data: JSON.stringify({ event, data: JSON.stringify(data), ...(channel === undefined ? {} : { channel }) }) }); }
    }
    let homes: string[] = [];
    let running: HostContacts[] = [];
    afterEach(async () => { for (const c of running) c.stop(); running = []; for (const h of homes) await rmHome(h, { recursive: true, force: true }); homes = []; });

    async function host(first: string | null = 'ws-1') {
        const home = await mkdtemp(join(tmpdir(), 'host-contacts-'));
        homes.push(home);
        const world = { now: 1_000_000, id: first as string | null, broken: false, refuses: false, silent: false, /** Tynn keeps the list it is told, as the real one does. */ takes: false, lists: { 'ws-1': [row('r1')], 'ws-2': [row('r2')] } as Record<string, unknown[]>, hold: null as Promise<void> | null };
        const asked: string[] = [];
        const told: Array<{ path: string; agents: unknown }> = [];
        const here = { agents: null as OwnAgent[] | null };
        const sockets: Socket[] = [];
        const timers: Array<{ fn: () => void; ms: number; off: boolean }> = [];
        let changes = 0;
        const lost: string[][] = [];
        const contacts = await HostContacts.open({
            home,
            tynnHost: 'https://tynn.example',
            identity: async () => { if (world.broken) throw new Error('the keychain is locked'); return world.id === null ? null : { workstationId: world.id }; },
            authHeader: async () => 'Workstation 1:sig',
            fetch: async (url, init) => {
                const path = url.replace('https://tynn.example/api/v1/workstations/', '');
                asked.push(`${init.method} ${path}`);
                if (path.endsWith('/broadcasting-config')) return answer(200, '{"broadcaster":"reverb","key":"k","host":"ws.example"}');
                if (path.endsWith('/broadcasting-auth')) return answer(200, '{"auth":"signed"}');
                if (init.method === 'DELETE') return answer(200, '{"cut":true}');
                if (init.method === 'PUT') {
                    const { agents } = JSON.parse(init.body as string) as { agents: unknown }, [station, , id] = path.split('/');
                    told.push({ path, agents });
                    if (world.takes) world.lists[station!] = world.lists[station!]!.map((r) => ((r as { id: string }).id === id ? { ...(r as object), agents } : r));
                    return answer(world.refuses ? 503 : 200, '{}');
                }
                const list = world.lists[path.split('/')[0]!] ?? [];
                if (world.silent) throw new Error('no network');
                if (world.hold !== null) await world.hold;
                return answer(200, JSON.stringify({ relationships: list }));
            },
            tooOld: new TynnTooOldLatch(),
            now: () => world.now,
            agents: () => here.agents,
            socket: () => { const s = new Socket(); sockets.push(s); return s; },
            schedule: (fn, ms) => { const t = { fn, ms, off: false }; timers.push(t); return () => { t.off = true; }; },
            onChange: () => { changes += 1; },
            onLost: () => { lost.push(contacts.book.contacts().filter((c) => c.stands).map((c) => c.id)); },
        });
        running.push(contacts);
        const live = async () => {
            const s = sockets.at(-1)!;
            s.says('pusher:connection_established', { socket_id: '1.2' });
            await settle();
            s.says('pusher_internal:subscription_succeeded', {}, `private-workstation.${world.id}`);
            await settle();
            return s;
        };
        const reads = () => asked.filter((a) => a.startsWith('GET') && a.endsWith('/relationships')).length;
        const ids = () => contacts.book.contacts().map((c) => c.id);
        // The host's own look, set as it opens and again by each look. By its length alone it is not known: a socket's deadline is as long.
        let own = timers[0]!;
        const look = () => { own.off = true; own.fn(); own = timers.at(-1)!; expect(own).toMatchObject({ ms: CONTACTS_WAKE_LOOK_MS, off: false }); };
        return { contacts, world, asked, told, here, sockets, timers, live, look, reads, ids, lost, changes: () => changes };
    }

    it('reads them at once, and again when it is live and at each push', async () => {
        const h = await host();
        await h.contacts.look();
        await settle();
        expect(h.ids()).toEqual(['r1']);
        const before = h.reads();
        const s = await h.live();
        expect(h.reads()).toBe(before + 1);
        h.world.lists['ws-1'] = [];
        s.says('relationship.changed', { relationship_id: 'r1', what: 'cut' }, 'private-workstation.ws-1');
        await settle();
        expect(h.ids()).toEqual([]);
        expect(h.changes()).toBeGreaterThan(0);
    });

    it('knows whether what it holds is from now: a gap makes it old until Tynn answers again', async () => {
        const h = await host();
        expect(h.contacts.fresh()).toBe(false);
        await h.contacts.look();
        await settle();
        expect(h.contacts.fresh()).toBe(true);
        h.world.now += 2 * CONTACTS_RECHECK_MS;
        expect(h.contacts.fresh()).toBe(false);
        await h.contacts.book.refresh();
        expect(h.contacts.fresh()).toBe(true);
    });

    it('a channel that drops makes it old at once, until Tynn answers again', async () => {
        const h = await host();
        await h.contacts.look();
        await settle();
        const s = await h.live();
        h.world.silent = true;
        s.drops();
        expect(h.contacts.fresh()).toBe(false);
        await settle();
        expect(h.contacts.fresh()).toBe(false);
        h.world.silent = false;
        await h.contacts.book.refresh();
        expect(h.contacts.fresh()).toBe(true);
    });

    it('it asks by itself when the channel drops, and an answer asked for before the drop does not count', async () => {
        const h = await host();
        await h.contacts.look();
        await settle();
        const s = await h.live();
        let release: () => void = () => {};
        h.world.hold = new Promise<void>((r) => { release = r; });
        void h.contacts.book.refresh();
        await settle();
        const before = h.reads();
        s.drops();
        h.world.silent = true;
        release();
        await settle();
        expect(h.reads()).toBe(before + 1);
        expect(h.contacts.fresh()).toBe(false);
    });

    it('a network that never gets a socket goes by its reads: a dial that fails makes nothing old', async () => {
        const h = await host();
        await h.contacts.look();
        await settle();
        h.sockets.at(-1)!.drops();
        expect(h.contacts.fresh()).toBe(true);
    });

    it('after a sleep of two minutes it is old before any timer has run, and asked for by itself', async () => {
        const h = await host();
        await h.contacts.look();
        await settle();
        h.world.now += 2 * 60_000;
        expect(h.contacts.fresh()).toBe(false);
        await h.contacts.book.refresh();
        expect(h.contacts.fresh()).toBe(true);
        h.world.now += 2 * 60_000;
        const before = h.reads();
        h.look();
        await settle();
        expect(h.reads()).toBeGreaterThan(before);
        expect(h.contacts.fresh()).toBe(true);
    });

    it('while the machine is awake its own look every few seconds asks Tynn nothing', async () => {
        const h = await host();
        await h.contacts.look();
        await settle();
        const before = h.reads();
        for (let i = 0; i < 8; i += 1) {
            h.world.now += CONTACTS_WAKE_LOOK_MS + 500;
            h.look();
        }
        await settle();
        expect([h.reads(), h.contacts.fresh()]).toEqual([before, true]);
    });

    it('looked at again as the same workstation, it keeps its line', async () => {
        const h = await host();
        await h.contacts.look();
        await settle();
        const s = await h.live();
        await h.contacts.look();
        await settle();
        expect(h.sockets).toHaveLength(1);
        expect(s.closed).toBe(false);
    });

    it('as another workstation it knows nothing of the first one\'s contacts, not even from an answer still on its way', async () => {
        const h = await host();
        let release: () => void = () => {};
        h.world.hold = new Promise<void>((r) => { release = r; });
        await h.contacts.look();
        await settle();
        h.world.id = 'ws-2';
        await h.contacts.look();
        h.world.hold = null;
        release();
        await settle();
        expect(h.ids()).toEqual(['r2']);
        expect(h.asked).toContain('GET ws-2/broadcasting-config');
    });

    it('has none once this computer is no workstation any more, and hears nothing', async () => {
        const h = await host();
        await h.contacts.look();
        await settle();
        const s = await h.live();
        h.world.id = null;
        await h.contacts.look();
        expect(h.contacts.book.known()).toBe(false);
        expect(h.ids()).toEqual([]);
        expect(s.closed).toBe(true);
    });

    it('takes a key that cannot be read for no answer, and looks again by itself', async () => {
        const h = await host();
        h.world.broken = true;
        await h.contacts.look();
        expect(h.asked).toEqual([]);
        h.world.broken = false;
        h.timers.filter((t) => !t.off && t.ms === CONTACTS_RECHECK_MS).at(-1)!.fn();
        await settle();
        expect(h.ids()).toEqual(['r1']);
        // A line it has is not given up because the key cannot be read just now.
        h.world.broken = true;
        await h.contacts.look();
        expect(h.ids()).toEqual(['r1']);
    });

    it('reads now and then without a push, for a network that lets calls through and no socket', async () => {
        const h = await host();
        await h.contacts.look();
        await settle();
        const before = h.reads();
        h.timers.filter((t) => !t.off && t.ms === CONTACTS_RECHECK_MS).at(-1)!.fn();
        await settle();
        expect(h.reads()).toBe(before + 1);
        expect(h.timers.filter((t) => !t.off && t.ms === CONTACTS_RECHECK_MS).length).toBeGreaterThan(0);
    });

    it('cuts with the key of this workstation, so it works with nobody signed in', async () => {
        const h = await host();
        await h.contacts.look();
        await settle();
        expect(await h.contacts.book.cut('r1')).toEqual({ ok: true, told: true });
        expect(h.asked).toContain('DELETE ws-1/relationships/r1');
    });

    // What a contact has open here ends with the relationship: whoever holds its connections is told at once, not at their next look.
    it('says at once that a contact no longer stands, whoever ended it, and only then', async () => {
        const h = await host();
        h.world.lists['ws-1'] = [row('r1'), row('r3'), row('r4')];
        await h.contacts.look();
        await settle();
        const s = await h.live();
        const push = async (...list: unknown[]) => { h.world.lists['ws-1'] = list; s.says('relationship.changed', {}, 'private-workstation.ws-1'); await settle(); };
        await push(row('r1'), { ...row('r3'), paused: 'ours' }, row('r4'));
        expect(h.lost).toEqual([]);
        // Cut here: said before Tynn has heard it.
        h.world.silent = true;
        const cut = h.contacts.book.cut('r1');
        expect(h.lost).toEqual([['r3', 'r4']]);
        await cut;
        h.world.silent = false;
        // Cut by them, then one that stays in the list and no longer stands.
        await push(row('r4'));
        await vi.waitFor(() => expect(h.lost.at(-1)).toEqual(['r4']));
        await push({ ...row('r4'), stands: false });
        expect(h.lost).toEqual([['r3', 'r4'], ['r4'], []]);
        await push({ ...row('r4'), stands: false });
        await push(row('r4'));
        expect(h.lost).toHaveLength(3);
    });

    it('a contact on another workstation than before is not the one that was let in', async () => {
        const h = await host();
        await h.contacts.look();
        await settle();
        const s = await h.live();
        h.world.lists['ws-1'] = [{ ...row('r1'), contact: { ...row('r1').contact, workstation_id: 'ws-loft' } }];
        s.says('relationship.changed', {}, 'private-workstation.ws-1');
        await settle();
        expect(h.lost).toEqual([['r1']]);
    });

    // WHICH AGENTS HERE A CONTACT SEES (Tynn #1555): Tynn ends the connection of one that leaves the list, so nothing leaves it by a guess.
    const mine = (name: string, workspace: string, ids: string[] = [workspace]): OwnAgent => ({ id: `agent-${name}`, name, workspace, ids });
    const plain = (...of: Array<[string, string | null]>) => of.map(([name, workspace]) => ({ id: `agent-${name}`, name, workspace }));
    const rights = (whole: boolean, ...ids: string[]) => ({ on: 'yours', capability: 'control', whole, workspaces: ids.map((id) => ({ id, name: id })) });

    it('tells Tynn the agents of the workspaces it gave, by either id of a workspace, and only when that changed', async () => {
        const h = await host();
        h.here.agents = [mine('front-desk', 'shop', ['w1', 'tynn-shop']), mine('writer', 'atlas', ['w2'])];
        h.world.lists['ws-1'] = [{ ...row('r1'), rights: rights(false, 'tynn-shop') }];
        await h.contacts.look();
        await settle();
        expect(h.told).toEqual([{ path: 'ws-1/relationships/r1/agents', agents: plain(['front-desk', 'shop']) }]);
        h.world.lists['ws-1'] = [{ ...row('r1'), agents: plain(['front-desk', 'shop']), rights: rights(false, 'tynn-shop') }];
        await h.contacts.book.refresh();
        await settle();
        expect(h.told).toHaveLength(1);
        h.here.agents = [...h.here.agents, mine('till', 'shop', ['w1', 'tynn-shop'])];
        h.contacts.agentsChanged();
        await settle();
        expect(h.told.at(-1)).toEqual({ path: 'ws-1/relationships/r1/agents', agents: plain(['front-desk', 'shop'], ['till', 'shop']) });
    });

    it('gives all of them with the whole workstation, but none whose name Tynn would refuse the list for', async () => {
        const h = await host();
        h.here.agents = [mine('writer', 'atlas'), mine('front-desk', 'shop'), mine('<b>', 'shop'), mine('-x', 'shop')];
        h.world.lists['ws-1'] = [{ ...row('r1'), rights: rights(true) }];
        await h.contacts.look();
        await settle();
        expect(h.told.map((t) => t.agents)).toEqual([plain(['writer', 'atlas'], ['front-desk', 'shop'])]);
    });

    it('shows no agent by itself where nothing here was given, and takes away one that is gone', async () => {
        const h = await host();
        h.here.agents = [mine('front-desk', 'shop'), mine('writer', 'atlas')];
        h.world.lists['ws-1'] = [{ ...row('r1'), agents: plain(['front-desk', null], ['gone', null]) }, { ...row('r3'), agents: [] }];
        await h.contacts.look();
        await settle();
        // Not at the first look: that would end its connection for a folder that cannot be read for a moment.
        expect(h.told).toEqual([]);
        h.world.now += CONTACTS_RECHECK_MS;
        await h.contacts.book.refresh();
        await settle();
        expect(h.told).toEqual([{ path: 'ws-1/relationships/r1/agents', agents: plain(['front-desk', null]) }]);
    });

    it('a renamed agent is told with its new name at once, and its workspace only to who was given it', async () => {
        const h = await host();
        h.here.agents = [{ ...mine('reception', 'front'), id: 'agent-front-desk' }];
        h.world.lists['ws-1'] = [{ ...row('r1'), agents: plain(['front-desk', null]) }, { ...row('r2'), agents: plain(['front-desk', 'shop']), rights: rights(false, 'front') }];
        await h.contacts.look();
        await settle();
        expect(h.told.map((t) => t.agents)).toEqual([[{ id: 'agent-front-desk', name: 'reception', workspace: null }], [{ id: 'agent-front-desk', name: 'reception', workspace: 'front' }]]);
    });

    it('an agent moved out of what was given stays while it is connected, and where it went is not told', async () => {
        const h = await host();
        const [desk] = plain(['front-desk', 'shop']);
        const their = { id: 'agent-their', name: 'stock-keeper', workspace: null };
        const knock = (state: string) => ({ id: 'k1', state, sent: true, agent: desk, their_agent: their, note: null, message: null, paused: null, at: '2026-12-29T10:00:00Z' });
        h.here.agents = [mine('front-desk', 'another-client')];
        h.world.lists['ws-1'] = [{ ...row('r1'), agents: [desk], rights: rights(false, 'shop'), knocks: [knock('connected')] }, { ...row('r2'), agents: [desk], rights: rights(false, 'shop') }];
        await h.contacts.look();
        await settle();
        expect(h.told).toEqual([{ path: 'ws-1/relationships/r1/agents', agents: plain(['front-desk', null]) }]);
        h.world.now += CONTACTS_RECHECK_MS;
        await h.contacts.book.refresh();
        await settle();
        expect(h.told.at(-1)).toEqual({ path: 'ws-1/relationships/r2/agents', agents: [] });
    });

    it('the person picks which of their agents a contact sees where they are the one who visits', async () => {
        const h = await host();
        h.here.agents = [mine('front-desk', 'shop'), mine('writer', 'atlas')];
        h.world.lists['ws-1'] = [{ ...row('r1'), agents: [] }, { ...row('r2'), rights: rights(true), agents: plain(['front-desk', 'shop'], ['writer', 'atlas']) }];
        await h.contacts.look();
        await settle();
        expect(await h.contacts.show('r1', ['agent-writer', 'agent-nobody'], [])).toEqual({ ok: true });
        expect(h.told).toEqual([{ path: 'ws-1/relationships/r1/agents', agents: plain(['writer', null]) }]);
        // Where the contact visits, what was given says it.
        expect(await h.contacts.show('r2', [], [])).toMatchObject({ ok: false });
        expect(h.told).toHaveLength(1);
    });

    describe('one that cannot be seen here for a moment, while the person changes another', () => {
        /** `till` is on the contact's list and not found here; `front-desk` and `writer` are. */
        async function away() {
            const h = await host();
            h.world.takes = true;
            h.here.agents = [mine('front-desk', 'shop'), mine('writer', 'atlas')];
            h.world.lists['ws-1'] = [{ ...row('r1'), agents: plain(['front-desk', null], ['till', null]) }];
            await h.contacts.look();
            await settle();
            expect(h.told).toEqual([]);
            return h;
        }
        const names = (h: Awaited<ReturnType<typeof host>>) => (h.told.at(-1)!.agents as Array<{ name: string }>).map((a) => a.name).sort();

        it('stays: nobody took it off', async () => {
            const h = await away();
            expect(await h.contacts.show('r1', ['agent-front-desk', 'agent-writer'], [])).toEqual({ ok: true });
            expect(names(h)).toEqual(['front-desk', 'till', 'writer']);
            // The others are here and were taken off: they go at once.
            expect(await h.contacts.show('r1', [], ['agent-front-desk', 'agent-writer'])).toEqual({ ok: true });
            expect(names(h)).toEqual(['till']);
        });
        it('one that is here, and that the page neither ticked nor took off, stays: the person was not asked about it', async () => {
            const h = await away();
            await h.contacts.show('r1', ['agent-writer'], []);
            expect(names(h)).toEqual(['front-desk', 'till', 'writer']);
            // Back since the page was drawn: it stays, under the name it has now.
            h.here.agents = [mine('front-desk', 'shop'), mine('writer', 'atlas'), { ...mine('counter', 'shop'), id: 'agent-till' }];
            const before = h.told.length;
            await h.contacts.show('r1', ['agent-writer'], ['agent-front-desk']);
            // Said by the press itself, not put right by a later look.
            expect((h.told[before]!.agents as Array<{ name: string }>).map((a) => a.name).sort()).toEqual(['counter', 'writer']);
            expect(names(h)).toEqual(['counter', 'writer']);
        });
        it('still gone after five minutes: it leaves', async () => {
            const h = await away();
            h.world.now += CONTACTS_RECHECK_MS - 1;
            await h.contacts.show('r1', ['agent-front-desk'], []);
            expect(names(h)).toEqual(['front-desk', 'till']);
            h.world.now += 1;
            await h.contacts.show('r1', ['agent-front-desk'], []);
            expect(names(h)).toEqual(['front-desk']);
        });
        it('one that is ticked, but called now what Tynn would not take, waits too', async () => {
            const h = await away();
            h.here.agents = [{ ...mine('<b>', 'shop'), id: 'agent-front-desk' }, mine('writer', 'atlas')];
            await h.contacts.show('r1', ['agent-front-desk', 'agent-writer'], []);
            expect(names(h)).toEqual(['front-desk', 'till', 'writer']);
            await h.contacts.show('r1', ['agent-writer'], ['agent-front-desk']);
            expect(names(h)).toEqual(['till', 'writer']);
        });
        it('first missed by the change itself: the five minutes begin there', async () => {
            const h = await away();
            h.here.agents = [mine('writer', 'atlas')];
            await h.contacts.show('r1', ['agent-writer'], []);
            expect(names(h)).toEqual(['front-desk', 'till', 'writer']);
            h.world.now += CONTACTS_RECHECK_MS;
            await h.contacts.show('r1', ['agent-writer'], []);
            expect(names(h)).toEqual(['writer']);
        });
        it('taken off by the person just as it went: it goes at once, and does not come back with it', async () => {
            const h = await away();
            await h.contacts.show('r1', ['agent-front-desk'], ['agent-till']);
            expect(names(h)).toEqual(['front-desk']);
        });
    });

    it('an agent taken off while another contact is being told is not brought back by the list from before', async () => {
        const h = await host();
        h.here.agents = [mine('front-desk', 'shop'), mine('writer', 'atlas')];
        h.world.lists['ws-1'] = [{ ...row('r1'), agents: plain(['front-desk', null]) }, { ...row('r2'), agents: plain(['front-desk', null], ['writer', null]) }];
        await h.contacts.look();
        await settle();
        const named = [{ id: 'agent-front-desk', name: 'reception', workspace: null }];
        let go = () => {};
        h.world.hold = new Promise<void>((done) => { go = done; });
        // Renamed: both contacts are to be told, and Tynn is slow over the first.
        h.here.agents = [{ ...mine('reception', 'shop'), id: 'agent-front-desk' }, mine('writer', 'atlas')];
        h.contacts.agentsChanged();
        await settle();
        expect(h.told.map((t) => t.path)).toEqual(['ws-1/relationships/r1/agents']);
        const off = h.contacts.show('r2', ['agent-front-desk'], ['agent-writer']);
        await settle();
        h.world.lists['ws-1'] = [{ ...row('r1'), agents: named }, { ...row('r2'), agents: named }];
        h.world.hold = null;
        go();
        expect(await off).toEqual({ ok: true });
        await settle();
        expect(h.told.filter((t) => t.path.includes('/r2/')).map((t) => t.agents)).toEqual([named]);
    });

    it('one that was away for a moment keeps its place', async () => {
        const h = await host();
        h.here.agents = [];
        h.world.lists['ws-1'] = [{ ...row('r1'), agents: plain(['front-desk', 'shop']), rights: rights(true) }];
        await h.contacts.look();
        await settle();
        h.here.agents = [mine('front-desk', 'shop')];
        h.contacts.agentsChanged();
        await settle();
        h.here.agents = [];
        h.world.now += CONTACTS_RECHECK_MS;
        await h.contacts.book.refresh();
        await settle();
        expect(h.told).toEqual([]);
    });

    it('takes nothing away while the list of agents here cannot be read whole', async () => {
        const h = await host();
        h.world.lists['ws-1'] = [{ ...row('r1'), agents: plain(['front-desk', 'shop']), rights: rights(true) }];
        await h.contacts.look();
        await settle();
        expect(h.told).toEqual([]);
    });

    it('keeps one whose folder is away: what its workspace is called cannot be read now', async () => {
        const h = await host();
        h.here.agents = [{ id: 'agent-front-desk', name: 'front-desk', workspace: null, ids: ['w1'] }];
        h.world.lists['ws-1'] = [{ ...row('r1'), agents: plain(['front-desk', 'shop']), rights: rights(false, 'w1') }];
        await h.contacts.look();
        await settle();
        expect(h.told).toEqual([]);
    });

    it('a list Tynn did not take is said again later, not at once and over again', async () => {
        const h = await host();
        h.here.agents = [mine('front-desk', 'shop')];
        h.world.refuses = true;
        h.world.lists['ws-1'] = [{ ...row('r1'), rights: rights(true) }];
        await h.contacts.look();
        await settle();
        await h.contacts.book.refresh();
        await settle();
        expect(h.told).toHaveLength(1);
        h.world.now += CONTACTS_RECHECK_MS;
        await h.contacts.book.refresh();
        await settle();
        expect(h.told).toHaveLength(2);
    });

    it('does nothing after it was stopped', async () => {
        const h = await host();
        await h.contacts.look();
        await settle();
        h.contacts.stop();
        const n = h.asked.length;
        for (const t of h.timers.filter((x) => !x.off)) t.fn();
        await h.contacts.look();
        await settle();
        expect(h.asked).toHaveLength(n);
        expect(h.sockets.every((s) => s.closed)).toBe(true);
    });
});

describe('the agents of this workstation by their addresses, as contacts are shown them', () => {
    const agent = (name: string, workspaceId: string, more: object = {}) => ({ id: `${workspaceId}-${name}`, name, workspaceId, ...more }) as unknown as AgentRecord;
    const registry = async (agents: AgentRecord[], more: object = {}) => {
        const home = await mkdtemp(join(tmpdir(), 'own-agents-'));
        const r = new HostRegistry({
            readWorkspaces: async () => [{ id: 'w1', path: home }, { id: 'w2', path: home, asleep: true, hibernatedName: 'Atlas docs' }, { id: 'w3', path: join(home, 'away') }],
            readAgents: async () => agents, ...more,
        } as unknown as ConstructorParameters<typeof HostRegistry>[0]);
        r.setNames(new Map([['w1', 'Shop front']]));
        return { r, home };
    };

    it('has those of a sleeping workspace too, leaves out one nobody may write to, and does not guess a name of a folder that is away', async () => {
        const { r, home } = await registry([agent('front-desk', 'w1'), agent('writer', 'w2'), agent('quiet', 'w1', { accessScope: 'none' }), agent('till', 'w3')]);
        // Not read yet: not the same as having none.
        expect(r.ownAgents()).toBeNull();
        await r.refresh();
        expect(r.ownAgents()).toEqual([
            { id: 'w1-front-desk', name: 'front-desk', workspace: 'shop-front', ids: ['w1'] },
            { id: 'w2-writer', name: 'writer', workspace: 'atlas-docs', ids: ['w2'] },
            { id: 'w3-till', name: 'till', workspace: null, ids: ['w3'] },
        ]);
        await rmHome(home, { recursive: true, force: true });
    });

    it('says nothing while an entry of the list cannot be read', async () => {
        const { r, home } = await registry([agent('front-desk', 'w1')], { damagedAgents: [{ id: 'x', fault: 'broken' }] });
        await r.refresh();
        expect(r.ownAgents()).toBeNull();
        await rmHome(home, { recursive: true, force: true });
    });
});
