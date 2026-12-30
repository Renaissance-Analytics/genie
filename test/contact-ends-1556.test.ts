import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TynnTooOldLatch } from '../src/core/tynn-too-old.js';
import { CONTACTS_LASTING_MS, HostContacts } from '../src/main/host-contacts.js';
import { rmHome } from './helpers/mail.js';

/**
 * WHAT ENDS A CONNECTION (Tynn #1556): a short drop does not; a quit, or either side gone for long, does, and then it takes a
 * new Knock.
 */
const settle = async () => { for (let i = 0; i < 12; i += 1) await new Promise((r) => setTimeout(r, 0)); };
const knock = (id: string, state = 'connected', paused: string | null = null) => ({ id, state, sent: true, agent: { name: 'a', workspace: 'w' }, their_agent: { name: id, workspace: 'y' }, note: null, message: null, paused, at: '2026-12-29T10:00:00Z' });
const row = (id: string, status: string, knocks: unknown[]) => ({
    id, contact: { role: 'client', name: 'Mara Lindqvist', email: 'mara@example.com', workstation_id: 'ws-harbour', workstation: 'Harbour PC', agents: [], status },
    agents: [], rights: { on: 'theirs', capability: 'control', whole: true, workspaces: [] }, asked_each_visit: false, stands: true, paused: null, knocks,
});
let homes: string[] = [];
let open: HostContacts[] = [];
afterEach(async () => { for (const c of open) c.stop(); open = []; for (const h of homes) await rmHome(h, { recursive: true, force: true }); homes = []; });

async function machine() {
    const home = await mkdtemp(join(tmpdir(), 'contact-ends-'));
    homes.push(home);
    const world = { now: Date.parse('2026-12-29T10:00:00Z'), reached: true, status: 'online', knocks: [knock('k1'), knock('k2', 'waiting'), knock('k3', 'connected', 'you')] as unknown[] };
    const ended: string[] = [];
    let timers: Array<() => void> = [];
    const start = async () => {
        const contacts = await HostContacts.open({
            home, tynnHost: 'https://tynn.example', identity: async () => ({ workstationId: 'ws-1' }), authHeader: async () => 'x', now: () => world.now,
            fetch: async (url, init) => {
                if (!world.reached) throw new Error('no network');
                const say = (text: string) => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => text });
                if (init.method === 'DELETE') { ended.push(url.split('/').at(-1)!); return say('{}'); }
                return say(url.endsWith('/relationships') ? JSON.stringify({ relationships: [row('r1', world.status, world.knocks)] }) : '{}');
            },
            tooOld: new TynnTooOldLatch(), socket: () => { throw new Error('no socket'); }, onChange: () => {},
            schedule: (fn) => { timers.push(fn); return () => { timers = timers.filter((t) => t !== fn); }; },
        });
        open.push(contacts);
        await contacts.look();
        await settle();
        return contacts;
    };
    /** Time passes, with the host looking again on its own timer at the end of it. */
    const pass = async (ms: number) => { world.now += ms; for (const t of timers.splice(0)) t(); await settle(); };
    return { world, ended, start, pass };
}

describe('a connection', () => {
    it('stands while both are there, however long', async () => {
        const m = await machine();
        await m.start();
        for (let i = 0; i < 10; i += 1) await m.pass(CONTACTS_LASTING_MS / 2);
        expect(m.ended).toEqual([]);
    });

    it('stands over a short drop of theirs, and ends when they stay away; what waits is left alone', async () => {
        const m = await machine();
        await m.start();
        m.world.status = 'offline';
        await m.pass(60_000);
        await m.pass(60_000);
        m.world.status = 'online';
        await m.pass(60_000);
        m.world.status = 'offline';
        await m.pass(60_000);
        await m.pass(CONTACTS_LASTING_MS - 1);
        expect(m.ended).toEqual([]);
        await m.pass(1);
        expect(m.ended).toEqual(['k1', 'k3']);
    });

    it('stands over a short cut of our own network, and ends after a lasting one, also when only we were away', async () => {
        const m = await machine();
        await m.start();
        m.world.reached = false;
        await m.pass(CONTACTS_LASTING_MS / 2);
        m.world.reached = true;
        await m.pass(1);
        expect(m.ended).toEqual([]);
        m.world.reached = false;
        await m.pass(CONTACTS_LASTING_MS / 2);
        await m.pass(CONTACTS_LASTING_MS);
        m.world.reached = true;
        await m.pass(1);
        expect(m.ended).toEqual(['k1', 'k3']);
    });

    it('stands over a restart for an update, and ends when Genie was closed for long, also by a crash', async () => {
        const m = await machine();
        (await m.start()).stop();
        m.world.now += 60_000;
        (await m.start()).stop();
        expect(m.ended).toEqual([]);
        m.world.now += CONTACTS_LASTING_MS;
        await m.start();
        expect(m.ended).toEqual(['k1', 'k3']);
    });

    it('ends at a quit, at once, and a quit without a network does not hang', async () => {
        const m = await machine();
        const contacts = await m.start();
        await contacts.leave();
        expect(m.ended).toEqual(['k1', 'k3']);
        m.world.reached = false;
        await expect(contacts.leave()).resolves.toBeUndefined();
    });
});
