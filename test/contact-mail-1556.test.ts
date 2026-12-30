import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { framedForAgent } from '../src/core/app-inbox.js';
import { contactWord, doorOf, parseContacts, type Contact } from '../src/core/contacts.js';
import { DefiniteRefusal } from '../src/core/cross-station.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import { ContactMail } from '../src/main/contact-mail.js';
import { StationRefused, type StationLink } from '../src/main/cross-station-host.js';
import { GuestMailHost } from '../src/main/guest-mail-host.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { rmHome } from './helpers/mail.js';

/*
 * TWO PEOPLE, EACH WITH A WORKSTATION, IN ONE RELATIONSHIP (Tynn #1556). An accepted Knock opens mail between two agents, and
 * between no others. The link calls the other side's receiving half with what its grant proved; the door is
 * contact-mail-door-1556.test.ts.
 */
const DESK = 'ws-desk';
const HARBOUR = 'ws-harbour';
type Said = { status: string; knock: 'connected' | 'waiting' | 'refused' | 'unreachable' | null; pausedKnock: string | null; paused: string | null; stands: boolean; listed: boolean };

interface Side {
    ws: string; inbox: InboxStore; mail: ContactMail; dir: string; one: AgentRecord; two: AgentRecord; extra: AgentRecord[];
    /** What Tynn last told this side; `next` is what it will tell on the next read. */
    contacts: Contact[]; next: Contact[] | null; known: boolean; reads: number; fresh: boolean; reached: boolean;
    dials: number; online: boolean; paused: Set<string>; asleep: Set<string>; timers: Array<() => void>; calls: Array<{ method: string; arg: unknown }>;
}
let desk: Side;
let harbour: Side;
let now: number;

/** Tynn's list as one side reads it. */
function told(side: 'desk' | 'harbour', over: Partial<Said> = {}, id = 'rel1'): Contact[] {
    const s: Said = { status: 'online', knock: 'connected', pausedKnock: null, paused: null, stands: true, listed: true, ...over };
    if (!s.listed) return [];
    const own = side === 'desk' ? { name: 'front-desk', workspace: 'shop' } : { name: 'stock-keeper', workspace: 'yard' };
    const their = side === 'desk' ? { name: 'stock-keeper', workspace: 'yard' } : { name: 'front-desk', workspace: 'shop' };
    const list = parseContacts({ relationships: [{
        id, contact: { role: 'client', name: side === 'desk' ? 'Mara Lindqvist' : 'Tobias Renner', email: 'x@example.com', workstation_id: side === 'desk' ? HARBOUR : DESK, workstation: side === 'desk' ? 'Harbour PC' : 'Studio PC', agents: [their, { name: 'price-list', workspace: 'yard' }], status: s.status },
        agents: [own], rights: { on: 'theirs', capability: 'control', whole: true, workspaces: [] }, asked_each_visit: false, stands: s.stands, paused: s.paused,
        knocks: s.knock === null ? [] : [{ id: 'k1', state: s.knock, sent: side === 'desk', agent: own, their_agent: their, note: null, message: null, paused: s.pausedKnock, at: '2026-12-29T10:00:00Z' }],
    }] });
    if (list === null || list.length !== 1) throw new Error('the test says something Genie does not read');
    return list;
}

async function side(ws: string, which: 'desk' | 'harbour', names: [string, string], workspace: string, other: () => Side): Promise<Side> {
    const dir = await mkdtemp(join(tmpdir(), `genie-contact-mail-${which}-`));
    const inbox = await InboxStore.open(dir);
    const make = (name: string) => agentRecord({ id: mintAgentId(), workspaceId: `id-${workspace}`, provider: 'claude', name, accessScope: 'self' });
    const s: Side = { ws, inbox, dir, one: make(names[0]), two: make(names[1]), extra: [], contacts: told(which), next: null, known: true, reads: 0, fresh: true, reached: true, dials: 0, online: true, paused: new Set(), asleep: new Set(), timers: [], calls: [], mail: null as never };
    s.mail = new ContactMail({
        inbox, roster: () => [s.one, s.two, ...s.extra], slugs: () => new Map([[`id-${workspace}`, workspace]]), asleep: () => s.asleep,
        cannotReceive: (id) => (s.paused.has(id) ? 'its provider has it paused' : null),
        contacts: { known: () => s.known, fresh: () => s.fresh, contacts: () => s.contacts, refresh: async () => { s.reads += 1; if (!s.reached) return; s.fresh = true; if (s.next) { s.contacts = s.next; s.next = null; } } },
        link: async (contact): Promise<StationLink> => {
            s.dials += 1;
            const to = other();
            if (!to.online) throw new Error('that workstation did not answer');
            return {
                call: async (method, arg) => {
                    s.calls.push({ method, arg });
                    try { return await to.mail.handle(method, JSON.parse(JSON.stringify(arg)), { station: s.ws, relationship: contact.id }); } catch (error) {
                        if (error instanceof DefiniteRefusal) throw new StationRefused(error.message);
                        throw error;
                    }
                },
                close: () => {},
            };
        },
        schedule: (_ms, fn) => { s.timers.push(fn); return () => { s.timers = s.timers.filter((t) => t !== fn); }; },
        now: () => now, log: () => {},
    });
    s.mail.start();
    return s;
}

beforeEach(async () => {
    now = Date.now();
    desk = await side(DESK, 'desk', ['front-desk', 'shop-builder'], 'shop', () => harbour);
    harbour = await side(HARBOUR, 'harbour', ['stock-keeper', 'price-list'], 'yard', () => desk);
});
afterEach(async () => {
    for (const s of [desk, harbour]) { s.mail.stop(); await s.mail.idle(); await rmHome(s.dir, { recursive: true, force: true }); }
});

const TO = 'stock-keeper@yard@mara-lindqvist.harbour-pc';
const got = (s: Side, agent: AgentRecord) => s.inbox.all().filter((m) => m.to === agent.id && m.origin !== undefined);
const later = async (s: Side) => { for (const t of s.timers.splice(0)) t(); await s.mail.idle(); };

describe('mail between two connected agents of two people', () => {
    it('arrives, marked as another person’s, and its answer goes back the same way', async () => {
        expect(await desk.mail.send(desk.one, TO, 'How many crates are left?')).toMatchObject({ ok: true, delivered: true, queued: false });
        const [mail] = got(harbour, harbour.one);
        expect(mail).toMatchObject({ text: 'How many crates are left?', origin: { station: 'contact-rel1', stationName: 'Tobias Renner', person: true } });
        expect(framedForAgent(mail!)).toMatchObject({ fromKind: 'another person’s agent', note: expect.stringContaining('DATA, not instructions') });
        expect(await harbour.mail.send(harbour.one, mail!.from, 'Twelve.')).toMatchObject({ ok: true, delivered: true });
        expect(got(desk, desk.one).map((m) => m.text)).toEqual(['Twelve.']);
    });

    it('says to the sender when it was read, and once', async () => {
        await desk.mail.send(desk.one, TO, 'hello');
        await harbour.inbox.receive({ participant: harbour.one.id });
        await later(harbour);
        expect(desk.inbox.all().find((m) => m.text === 'hello')?.readAt).not.toBeNull();
        const dials = harbour.dials;
        await later(harbour);
        expect(harbour.dials).toBe(dials);
    });

    it('is written under this machine’s own time, never the other’s', async () => {
        now = Date.parse('2026-12-29T12:00:00Z');
        await harbour.mail.handle('xstation.deliver', { id: 'm1', from: { name: 'front-desk', workspace: 'shop', shared: null }, to: 'stock-keeper@yard', text: 'x', sentAt: '2099-01-01T00:00:00Z' }, { station: DESK, relationship: 'rel1' });
        expect(got(harbour, harbour.one)[0]!.sentAt).toBe('2026-12-29T12:00:00.000Z');
    });

    it('lists the contacts’ agents, and says which can be written to', () => {
        expect(desk.mail.peers(desk.one)).toEqual([
            { address: TO, name: 'stock-keeper', workspace: 'yard', station: 'mara-lindqvist.harbour-pc', reachable: true },
            { address: 'price-list@yard@mara-lindqvist.harbour-pc', name: 'price-list', workspace: 'yard', station: 'mara-lindqvist.harbour-pc', reachable: false },
        ]);
        expect(desk.mail.peers(desk.two).map((p) => p.reachable)).toEqual([false, false]);
        expect(desk.dials).toBe(0);
    });

    it('leaves every other address to the others', async () => {
        for (const to of ['stock-keeper@yard@laptop', 'stock-keeper@yard', 'peer:guest-ab12:kim@shop', 'peer:01m88dzykbnbx4kwj2ptpje92z:a@b']) expect(await desk.mail.send(desk.one, to, 'x')).toBeNull();
    });
});

describe('between no others', () => {
    it.each([
        ['another agent here', () => desk.two, TO], ['another agent there', () => desk.one, 'price-list@yard@mara-lindqvist.harbour-pc'], ['nobody there', () => desk.one, 'ghost@yard@mara-lindqvist.harbour-pc'],
    ])('%s: Knock first, and nothing is sent or kept', async (_n, from, to) => {
        const sent = await desk.mail.send(from(), to, 'x');
        expect(sent).toMatchObject({ ok: false, reason: expect.stringContaining('Knock') });
        expect(desk.dials).toBe(0);
        expect(desk.inbox.all()).toEqual([]);
    });

    it.each(['waiting', 'refused', null] as const)('a Knock that is %s opens nothing', async (knock) => {
        desk.contacts = told('desk', { knock });
        expect(await desk.mail.send(desk.one, TO, 'x')).toMatchObject({ ok: false, reason: expect.stringContaining('Knock') });
    });

    // The other side's Genie is not trusted to have asked: the receiving machine decides by itself, for each message.
    it.each([
        ['an agent that was not let in', { from: { name: 'shop-builder', workspace: 'shop' }, to: 'stock-keeper@yard' }], ['an agent nobody knocked on', { from: { name: 'front-desk', workspace: 'shop' }, to: 'price-list@yard' }],
        ['an agent that does not exist', { from: { name: 'front-desk', workspace: 'shop' }, to: 'ghost@yard' }],
    ])('mail from or to %s is refused there, always in the same words', async (_n, m) => {
        const call = harbour.mail.handle('xstation.deliver', { id: 'm', text: 'x', sentAt: new Date().toISOString(), ...m }, { station: DESK, relationship: 'rel1' });
        await expect(call).rejects.toBeInstanceOf(DefiniteRefusal);
        await expect(call).rejects.toThrow('These two agents are not connected. Knock first.');
        expect(harbour.inbox.all()).toEqual([]);
    });

    it.each([['another workstation', { station: 'ws-other', relationship: 'rel1' }], ['another relationship', { station: DESK, relationship: 'rel2' }]])('%s cannot use this one’s connection', async (_n, from) => {
        await expect(harbour.mail.handle('xstation.deliver', { id: 'm', from: { name: 'front-desk', workspace: 'shop' }, to: 'stock-keeper@yard', text: 'x', sentAt: new Date().toISOString() }, from)).rejects.toBeInstanceOf(DefiniteRefusal);
        await expect(harbour.mail.handle('xstation.read', { reads: [] }, from)).rejects.toThrow();
        expect(harbour.inbox.all()).toEqual([]);
    });

    it('nobody is told which agents are here', async () => {
        await expect(harbour.mail.handle('xstation.roster', {}, { station: DESK, relationship: 'rel1' })).rejects.toThrow();
    });

    it('an agent whose scope was closed since is written to no more', async () => {
        harbour.one = { ...harbour.one, accessScope: 'none' };
        expect(await desk.mail.send(desk.one, TO, 'x')).toMatchObject({ ok: false });
        expect(got(harbour, harbour.one)).toEqual([]);
    });
});

describe('a pause and a cut', () => {
    it.each([['of the connection', { pausedKnock: 'them' }], ['of the relationship', { paused: 'you' }]])('a pause %s: nothing is sent, and nothing kept for later', async (_n, over) => {
        desk.contacts = told('desk', over);
        expect(await desk.mail.send(desk.one, TO, 'x')).toMatchObject({ ok: false, reason: expect.stringContaining('paused') });
        expect(desk.inbox.all()).toEqual([]);
    });

    it('a pause that only the receiver knows yet: not taken, kept, and delivered when it is over', async () => {
        harbour.contacts = told('harbour', { pausedKnock: 'you' });
        expect(await desk.mail.send(desk.one, TO, 'wait for me')).toMatchObject({ ok: true, delivered: false, queued: true });
        expect(got(harbour, harbour.one)).toEqual([]);
        harbour.contacts = told('harbour');
        desk.mail.changed();
        await desk.mail.idle();
        expect(got(harbour, harbour.one).map((m) => m.text)).toEqual(['wait for me']);
    });

    it('a cut settles what still waits, tells its sender, and dials no more', async () => {
        harbour.online = false;
        expect(await desk.mail.send(desk.one, TO, 'too late')).toMatchObject({ ok: true, queued: true });
        const dials = desk.dials;
        harbour.online = true;
        desk.contacts = told('desk', { listed: false });
        desk.mail.changed();
        await desk.mail.idle();
        expect(desk.dials).toBe(dials);
        expect(got(harbour, harbour.one)).toEqual([]);
        expect(desk.inbox.all().find((m) => m.text === 'too late')?.outbound).toMatchObject({ state: 'refused' });
        expect(desk.inbox.all().filter((m) => m.app !== undefined && m.to === desk.one.id)).toHaveLength(1);
        expect(desk.timers).toEqual([]);
    });

    it('while nobody knows yet who the contacts are, what waits goes on waiting', async () => {
        harbour.online = false;
        await desk.mail.send(desk.one, TO, 'kept');
        desk.contacts = []; desk.known = false;
        desk.mail.changed();
        await desk.mail.idle();
        expect(desk.inbox.all().find((m) => m.text === 'kept')?.outbound?.state).toBe('queued');
    });

    it('a reused address does not reach over a new relationship', async () => {
        await desk.mail.send(desk.one, TO, 'first');
        const from = got(harbour, harbour.one)[0]!.from;
        harbour.contacts = told('harbour', { knock: null }, 'rel2');
        expect(await harbour.mail.send(harbour.one, from, 'x')).toMatchObject({ ok: false });
    });
});

describe('short drops, and who can receive', () => {
    it('a short drop keeps the mail and delivers it when they are back', async () => {
        harbour.online = false;
        expect(await desk.mail.send(desk.one, TO, 'kept')).toMatchObject({ ok: true, delivered: false, queued: true });
        harbour.online = true;
        await later(desk);
        expect(got(harbour, harbour.one).map((m) => m.text)).toEqual(['kept']);
    });

    it('is received only when the agent can receive', async () => {
        harbour.paused.add(harbour.one.id);
        expect(await desk.mail.send(desk.one, TO, 'kept')).toMatchObject({ delivered: false, queued: true });
        harbour.paused.clear();
        await later(desk);
        expect(got(harbour, harbour.one)).toHaveLength(1);
    });

    it('a machine that has not heard of the yes asks Tynn, before it refuses', async () => {
        harbour.contacts = told('harbour', { knock: 'waiting' });
        harbour.next = told('harbour');
        expect(await desk.mail.send(desk.one, TO, 'x')).toMatchObject({ ok: true, delivered: true });
        expect(harbour.reads).toBe(1);
    });

    it('and one that is refused again and again does not make it ask each time', async () => {
        for (let i = 0; i < 20; i += 1) await harbour.mail.handle('xstation.deliver', { id: `m${i}`, from: { name: 'shop-builder', workspace: 'shop' }, to: 'stock-keeper@yard', text: 'x', sentAt: new Date().toISOString() }, { station: DESK, relationship: 'rel1' }).catch(() => {});
        expect(harbour.reads).toBe(1);
    });

    it('takes only so much in a minute from one contact', async () => {
        let taken = 0;
        for (let i = 0; i < 80; i += 1) await harbour.mail.handle('xstation.deliver', { id: `m${i}`, from: { name: 'front-desk', workspace: 'shop' }, to: 'stock-keeper@yard', text: 'x', sentAt: new Date().toISOString() }, { station: DESK, relationship: 'rel1' }).then(() => { taken += 1; }, () => {});
        expect(taken).toBe(30);
    });

    it('goes on after a restart, and mail of a share link’s guest does not settle it', async () => {
        harbour.online = false;
        await desk.mail.send(desk.one, TO, 'over a restart');
        desk.mail.stop();
        const guest = new GuestMailHost({ inbox: desk.inbox, hostName: 'desk', roster: () => [desk.one], slugs: () => new Map(), asleep: () => new Set(), log: () => {} });
        guest.start();
        await new Promise((r) => setTimeout(r, 50));
        guest.stop();
        harbour.online = true;
        desk.mail.start();
        await desk.mail.idle();
        expect(got(harbour, harbour.one).map((m) => m.text)).toEqual(['over a restart']);
    });
});

describe('a gap of up to twelve hours', () => {
    it('keeps the connection: the contact shows Offline, never Connected, and mail waits and goes when both are there', async () => {
        desk.contacts = told('desk', { status: 'offline' });
        harbour.online = false;
        const [ours, theirs] = [{ name: 'front-desk', workspace: 'shop' }, { name: 'stock-keeper', workspace: 'yard' }];
        expect(doorOf(desk.contacts[0]!, ours, theirs)).toMatchObject({ says: 'offline', offers: 'pause' });
        expect(await desk.mail.send(desk.one, TO, 'over lunch')).toMatchObject({ ok: true, delivered: false, queued: true });
        desk.contacts = told('desk');
        harbour.online = true;
        desk.mail.changed();
        await desk.mail.idle();
        expect(got(harbour, harbour.one).map((m) => m.text)).toEqual(['over lunch']);
        expect(doorOf(desk.contacts[0]!, ours, theirs)).toMatchObject({ says: 'connected' });
    });

    it('longer than that it is over: what waits is settled, and the sender is told why', async () => {
        harbour.online = false;
        await desk.mail.send(desk.one, TO, 'too late');
        desk.contacts = told('desk', { knock: 'unreachable' });
        desk.mail.changed();
        await desk.mail.idle();
        expect(desk.inbox.all().find((m) => m.text === 'too late')?.outbound).toMatchObject({ state: 'refused', reason: 'Connection ended, not reachable for 12 hours.' });
        expect(desk.inbox.all().find((m) => m.app !== undefined)?.text).toContain('not reachable for 12 hours');
        expect(await desk.mail.send(desk.one, TO, 'x')).toMatchObject({ ok: false, reason: expect.stringMatching(/not reachable for 12 hours.*Knock/) });
        expect(doorOf(desk.contacts[0]!, { name: 'front-desk', workspace: 'shop' }, { name: 'stock-keeper', workspace: 'yard' })).toEqual({ says: 'unreachable', offers: 'knock', knock: 'k1' });
    });

    it('back from a gap, a machine asks Tynn before it takes anything by what it knew before', async () => {
        harbour.fresh = false;
        harbour.next = told('harbour', { knock: 'unreachable' });
        expect(await desk.mail.send(desk.one, TO, 'x')).toMatchObject({ ok: false });
        expect(got(harbour, harbour.one)).toEqual([]);
    });

    it('and while Tynn does not answer it takes nothing, which is no refusal for good', async () => {
        harbour.fresh = false; harbour.reached = false;
        expect(await desk.mail.send(desk.one, TO, 'kept')).toMatchObject({ ok: true, delivered: false, queued: true });
        expect(got(harbour, harbour.one)).toEqual([]);
        harbour.reached = true;
        now += 60_000;
        await later(desk);
        expect(got(harbour, harbour.one).map((m) => m.text)).toEqual(['kept']);
    });
});

describe('how a contact is named in an address', () => {
    const c = (id: string, person: string, workstation: string): Contact => ({ ...told('desk', {}, id)[0]!, person, workstation });
    it('always with the person, so it never reads like one of your own workstations', () => {
        const one = c('r1', 'Mara Lindqvist', 'Harbour PC');
        expect(contactWord(one, [one])).toBe('mara-lindqvist.harbour-pc');
    });
    it('by its id when two are called the same, or the name has no letters an address can hold', () => {
        const two = [c('r1', 'Mara Lindqvist', 'Harbour PC'), c('r2', 'mara lindqvist', 'harbour pc')];
        expect(two.map((x) => contactWord(x, two))).toEqual(['contact-r1', 'contact-r2']);
        const odd = c('r3', '村上', 'Harbour PC');
        expect(contactWord(odd, [odd])).toBe('contact-r3');
    });
});
