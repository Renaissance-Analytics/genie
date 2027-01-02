import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { framedForAgent } from '../src/core/app-inbox.js';
import { contactAddress, contactWord, doorOf, parseContacts, type Contact } from '../src/core/contacts.js';
import { DefiniteRefusal, peerShown } from '../src/core/cross-station.js';
import { agentRecord, asAgentId, type AgentId, type AgentRecord } from '../src/core/identity.js';
import { ContactMail } from '../src/main/contact-mail.js';
import { StationLater, StationRefused, type StationLink } from '../src/main/cross-station-host.js';
import { GuestMailHost } from '../src/main/guest-mail-host.js';
import { HostRegistry } from '../src/main/host-registry.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { rmHome } from './helpers/mail.js';

/*
 * TWO PEOPLE, EACH WITH A WORKSTATION, IN ONE RELATIONSHIP (Tynn #1556). An accepted Knock opens mail between two agents, and
 * between no others. The link calls the other side's receiving half with what its grant proved; the door is
 * contact-mail-door-1556.test.ts.
 */
const DESK = 'ws-desk';
const HARBOUR = 'ws-harbour';
const id = (n: string) => asAgentId(`agent_${n.repeat(32)}`)!;
const FRONT = id('1');
const KEEPER = id('3');
const PRICES = id('5');
/** To an agent: no word of a step that this Genie does not have. */
const NOT_YET = /^(?!.*[Kk]nock).*cannot write to each other with this Genie yet[.] Nothing was sent[.]$/;
type Said = { status: string; knock: 'connected' | 'waiting' | 'refused' | 'unreachable' | null; pausedKnock: string | null; paused: string | null; stands: boolean; listed: boolean; front: object; keeper: object };

interface Side {
    ws: string; inbox: InboxStore; mail: ContactMail; dir: string; one: AgentRecord; two: AgentRecord; extra: AgentRecord[];
    /** What Tynn last told this side; `next` is what it will tell on the next read. */
    contacts: Contact[]; next: Contact[] | null; known: boolean; reads: number; fresh: boolean; reached: boolean;
    dials: number; online: boolean; paused: Set<string>; asleep: Set<string>; timers: Array<() => void>; calls: Array<{ method: string; arg: unknown }>;
    /** The host's own registry, where a test is about what that says; else the agents above, `asleep` those in a hibernated workspace. */
    registry: HostRegistry | null;
}
let desk: Side;
let harbour: Side;
let now: number;

/** Tynn's list as one side reads it. */
function told(side: 'desk' | 'harbour', over: Partial<Said> = {}, id = 'rel1'): Contact[] {
    const s: Said = { status: 'online', knock: 'connected', pausedKnock: null, paused: null, stands: true, listed: true, front: {}, keeper: {}, ...over };
    if (!s.listed) return [];
    const front = { id: FRONT, name: 'front-desk', workspace: 'shop', ...s.front };
    const keeper = { id: KEEPER, name: 'stock-keeper', workspace: 'yard', ...s.keeper };
    const [own, their] = side === 'desk' ? [front, keeper] : [keeper, front];
    const list = parseContacts({ relationships: [{
        id, contact: { role: 'client', name: side === 'desk' ? 'Mara Lindqvist' : 'Tobias Renner', email: 'x@example.com', workstation_id: side === 'desk' ? HARBOUR : DESK, workstation: side === 'desk' ? 'Harbour PC' : 'Studio PC', agents: [their, { id: PRICES, name: 'price-list', workspace: 'yard' }], status: s.status },
        agents: [own], rights: { on: 'theirs', capability: 'control', whole: true, workspaces: [] }, asked_each_visit: false, stands: s.stands, paused: s.paused,
        knocks: s.knock === null ? [] : [{ id: 'k1', state: s.knock, sent: side === 'desk', agent: own, their_agent: their, note: null, message: null, paused: s.pausedKnock, at: '2026-12-29T10:00:00Z' }],
    }] });
    if (list === null || list.length !== 1) throw new Error('the test says something Genie does not read');
    return list;
}

async function side(ws: string, which: 'desk' | 'harbour', names: [[string, AgentId], [string, AgentId]], workspace: string, other: () => Side): Promise<Side> {
    const dir = await mkdtemp(join(tmpdir(), `genie-contact-mail-${which}-`));
    const inbox = await InboxStore.open(dir);
    const make = ([name, agent]: [string, AgentId]) => agentRecord({ id: agent, workspaceId: `id-${workspace}`, provider: 'claude', name, accessScope: 'self' });
    const s: Side = { ws, inbox, dir, one: make(names[0]), two: make(names[1]), extra: [], contacts: told(which), next: null, known: true, reads: 0, fresh: true, reached: true, dials: 0, online: true, paused: new Set(), asleep: new Set(), timers: [], calls: [], registry: null, mail: null as never };
    s.mail = new ContactMail({
        inbox,
        agent: (id: string) => {
            if (s.registry) return s.registry.mailStanding(id);
            const record = [s.one, s.two, ...s.extra].find((a) => a.id === id) ?? null;
            return record === null || record.accessScope === 'none' ? { at: 'gone' as const, record } : { at: s.asleep.has(record.workspaceId) ? 'away' as const : 'here' as const, record };
        },
        cannotReceive: (id) => (s.paused.has(id) ? 'its provider has it paused' : null),
        contacts: { known: () => s.known, fresh: () => s.fresh, contacts: () => s.contacts, refresh: async () => { s.reads += 1; if (!s.reached) return false; s.fresh = true; if (s.next) { s.contacts = s.next; s.next = null; } return true; } },
        link: async (contact): Promise<StationLink> => {
            s.dials += 1;
            const to = other();
            if (!to.online) throw new Error('that workstation did not answer');
            return {
                call: async (method, arg) => {
                    s.calls.push({ method, arg });
                    try { return await to.mail.handle(method, JSON.parse(JSON.stringify(arg)), { station: s.ws, relationship: contact.id }); } catch (error) {
                        if (error instanceof DefiniteRefusal) throw new StationRefused(error.message);
                        // The wire carries the word for "not now, for this message" (contact-mail-door-1556.test.ts).
                        if ((error as { code?: unknown }).code === 'later') throw new StationLater((error as Error).message);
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
    desk = await side(DESK, 'desk', [['front-desk', FRONT], ['shop-builder', id('2')]], 'shop', () => harbour);
    harbour = await side(HARBOUR, 'harbour', [['stock-keeper', KEEPER], ['price-list', PRICES]], 'yard', () => desk);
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
        await harbour.mail.handle('xstation.deliver', { id: 'm1', from: { id: FRONT }, to: KEEPER, text: 'x', sentAt: '2099-01-01T00:00:00Z' }, { station: DESK, relationship: 'rel1' });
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
    ])('%s: refused in words that promise no way in, and nothing is sent or kept', async (_n, from, to) => {
        const sent = await desk.mail.send(from(), to, 'x');
        expect(sent).toMatchObject({ ok: false, reason: expect.stringMatching(NOT_YET) });
        expect(desk.dials).toBe(0);
        expect(desk.inbox.all()).toEqual([]);
    });

    it.each(['waiting', 'refused', null] as const)('a Knock that is %s opens nothing', async (knock) => {
        desk.contacts = told('desk', { knock });
        expect(await desk.mail.send(desk.one, TO, 'x')).toMatchObject({ ok: false, reason: expect.stringMatching(NOT_YET) });
    });

    // The other side's Genie is not trusted to have asked: the receiving machine decides by itself, for each message.
    it.each([
        ['an agent that was not let in', { from: { id: id('2') }, to: KEEPER }], ['an agent nobody knocked on', { from: { id: FRONT }, to: PRICES }],
        ['an agent that does not exist', { from: { id: FRONT }, to: id('9') }], ['an agent by its name alone', { from: { id: FRONT }, to: 'stock-keeper@yard' }],
    ])('mail from or to %s is refused there, always in the same words', async (_n, m) => {
        const call = harbour.mail.handle('xstation.deliver', { id: 'm', text: 'x', sentAt: new Date().toISOString(), ...m }, { station: DESK, relationship: 'rel1' });
        await expect(call).rejects.toBeInstanceOf(DefiniteRefusal);
        await expect(call).rejects.toThrow(/^These two agents are not connected[.]$/);
        expect(harbour.inbox.all()).toEqual([]);
    });

    it.each([['another workstation', { station: 'ws-other', relationship: 'rel1' }], ['another relationship', { station: DESK, relationship: 'rel2' }]])('%s cannot use this one’s connection', async (_n, from) => {
        await expect(harbour.mail.handle('xstation.deliver', { id: 'm', from: { id: FRONT }, to: KEEPER, text: 'x', sentAt: new Date().toISOString() }, from)).rejects.toBeInstanceOf(DefiniteRefusal);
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

    it.each([['cut', { listed: false }], ['paused', { paused: 'you' as const }], ['held', { stands: false }]])('%s while mail is being handed over: what was read here is not told there any more', async (_n, over) => {
        await harbour.mail.send(harbour.one, 'front-desk@shop@tobias-renner.studio-pc', 'new prices');
        await desk.inbox.receive({ participant: desk.one.id });
        const handle = harbour.mail.handle.bind(harbour.mail);
        harbour.mail.handle = async (method, arg, from) => { const done = await handle(method, arg, from); if (method === 'xstation.deliver') desk.contacts = told('desk', over); return done; };
        await desk.mail.send(desk.one, TO, 'thanks');
        await desk.mail.idle();
        expect(desk.calls.map((c) => c.method)).toEqual(['xstation.deliver']);
        expect(harbour.inbox.all().find((m) => m.text === 'new prices')?.readAt).toBeNull();
    });
    it('CONTROL: where nothing ended, it is told in the same go', async () => {
        await harbour.mail.send(harbour.one, 'front-desk@shop@tobias-renner.studio-pc', 'new prices');
        await desk.inbox.receive({ participant: desk.one.id });
        await desk.mail.send(desk.one, TO, 'thanks');
        await desk.mail.idle();
        expect(desk.calls.map((c) => c.method)).toEqual(['xstation.deliver', 'xstation.read']);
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
        for (let i = 0; i < 20; i += 1) await harbour.mail.handle('xstation.deliver', { id: `m${i}`, from: { id: id('2') }, to: KEEPER, text: 'x', sentAt: new Date().toISOString() }, { station: DESK, relationship: 'rel1' }).catch(() => {});
        expect(harbour.reads).toBe(1);
    });

    it('takes only so much in a minute from one contact', async () => {
        let taken = 0;
        for (let i = 0; i < 80; i += 1) await harbour.mail.handle('xstation.deliver', { id: `m${i}`, from: { id: FRONT }, to: KEEPER, text: 'x', sentAt: new Date().toISOString() }, { station: DESK, relationship: 'rel1' }).then(() => { taken += 1; }, () => {});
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

/** The registry of a host whose one workspace can be put to sleep, whose entries can go bad, and whose agents can leave. */
async function registryOf(s: Side) {
    const files = { asleep: false, agents: [s.one, s.two], damagedAgents: [] as Array<{ id?: string; workspaceId?: string; fault: string }>, unreadAgents: [] as string[], fails: false };
    const store = {
        readWorkspaces: async () => [{ id: s.one.workspaceId, path: s.dir, ...(files.asleep ? { asleep: true, hibernatedName: 'Yard' } : {}) }],
        readAgents: async () => { if (files.fails) throw new Error('the file is locked'); return files.agents; },
        get damagedAgents() { return files.damagedAgents; }, get unreadAgents() { return files.unreadAgents; },
    };
    s.registry = new HostRegistry(store as unknown as ConstructorParameters<typeof HostRegistry>[0]);
    const set = async (over: Partial<typeof files>, say = () => s.mail.changed()) => { Object.assign(files, over); await s.registry!.refresh().catch(() => {}); say(); await s.mail.idle(); };
    await set({});
    return set;
}
const waitingOf = (s: Side, text: string) => s.inbox.all().find((m) => m.text === text)?.outbound;

describe('an agent that is only away', () => {
    it('the one written to sleeps in a hibernated workspace: kept, and it arrives when that is woken', async () => {
        const set = await registryOf(harbour);
        await set({ asleep: true });
        expect(await desk.mail.send(desk.one, TO, 'when you wake')).toMatchObject({ ok: true, delivered: false, queued: true });
        expect(got(harbour, harbour.one)).toEqual([]);
        await later(desk);
        expect(waitingOf(desk, 'when you wake')?.state).toBe('queued');
        await set({ asleep: false });
        await later(desk);
        expect(got(harbour, harbour.one).map((m) => m.text)).toEqual(['when you wake']);
    });

    it('woken, it tells the one whose mail it turned away, which comes at once and not at its next try', async () => {
        const set = await registryOf(harbour);
        await set({ asleep: true });
        await desk.mail.send(desk.one, TO, 'when you wake');
        expect(desk.timers).toHaveLength(1);
        // Something else changed, and it still sleeps: nobody is dialled.
        harbour.mail.agentsChanged(); await harbour.mail.idle();
        expect(harbour.dials).toBe(0);
        await set({ asleep: false }, () => harbour.mail.agentsChanged());
        harbour.mail.agentsChanged(); await harbour.mail.idle(); await desk.mail.idle();
        expect(got(harbour, harbour.one).map((m) => m.text)).toEqual(['when you wake']);
        expect(waitingOf(desk, 'when you wake')?.state).toBe('delivered');
        // The try that was still to come is not made any more, and it is told once.
        expect(desk.timers).toEqual([]);
        harbour.mail.agentsChanged(); await harbour.mail.idle();
        expect(harbour.dials).toBe(1);
    });

    it('that word cannot be said: it is said once, and the mail comes at the next try', async () => {
        const set = await registryOf(harbour);
        await set({ asleep: true });
        await desk.mail.send(desk.one, TO, 'when you wake');
        desk.online = false;
        await set({ asleep: false }, () => harbour.mail.agentsChanged());
        harbour.mail.agentsChanged(); await harbour.mail.idle();
        harbour.mail.agentsChanged(); await harbour.mail.idle();
        expect(harbour.dials).toBe(1);
        expect(got(harbour, harbour.one)).toEqual([]);
        await later(desk);
        expect(got(harbour, harbour.one)).toHaveLength(1);
    });

    it('told so again and again, the sender does not try each time', async () => {
        harbour.paused.add(harbour.one.id);
        await desk.mail.send(desk.one, TO, 'hello');
        const word = async () => { await desk.mail.handle('xstation.read', { reads: [] }, { station: HARBOUR, relationship: 'rel1' }); await desk.mail.idle(); };
        const dials = desk.dials;
        await word(); await word(); await word();
        expect(desk.dials).toBe(dials + 1);
        now += 11_000;
        await word();
        expect(desk.dials).toBe(dials + 2);
        // With nothing that waits, no word makes it dial.
        harbour.paused.clear();
        await later(desk);
        now += 11_000;
        const done = desk.dials;
        await word();
        expect(desk.dials).toBe(done);
    });

    it('the one that wrote is put to sleep while its mail waits: nothing is settled, and it goes when that is woken', async () => {
        const set = await registryOf(desk);
        harbour.online = false;
        await desk.mail.send(desk.one, TO, 'over the night');
        harbour.online = true;
        await set({ asleep: true });
        await later(desk);
        expect(waitingOf(desk, 'over the night')?.state).toBe('queued');
        expect(got(harbour, harbour.one)).toEqual([]);
        await set({ asleep: false });
        expect(got(harbour, harbour.one).map((m) => m.text)).toEqual(['over the night']);
    });

    it.each([
        ['its entry cannot be read', { agents: [] as AgentRecord[], damagedAgents: [{ id: KEEPER, fault: 'broken' }], unreadAgents: [KEEPER as string] }],
        ['the list cannot be read', { fails: true }],
    ])('%s: kept, not refused', async (_n, over) => {
        const set = await registryOf(harbour);
        if ('fails' in over) harbour.registry = new HostRegistry({ readWorkspaces: async () => [], readAgents: async () => { throw new Error('locked'); } } as unknown as ConstructorParameters<typeof HostRegistry>[0]);
        else await set(over);
        expect(await desk.mail.send(desk.one, TO, 'kept')).toMatchObject({ ok: true, delivered: false, queued: true });
    });

    it('its sender’s entry cannot be read: a connection that ended settles the mail once the sender can be told', async () => {
        const set = await registryOf(desk);
        harbour.online = false;
        await desk.mail.send(desk.one, TO, 'too late');
        desk.contacts = told('desk', { listed: false });
        await set({ agents: [desk.two], damagedAgents: [{ id: FRONT, fault: 'broken' }], unreadAgents: [FRONT] });
        expect(waitingOf(desk, 'too late')?.state).toBe('queued');
        await set({ agents: [desk.one, desk.two], damagedAgents: [], unreadAgents: [] });
        expect(waitingOf(desk, 'too late')?.state).toBe('refused');
        expect(desk.inbox.all().filter((m) => m.app !== undefined && m.to === FRONT)).toHaveLength(1);
    });

    it('a sender asleep is told that the connection ended', async () => {
        const set = await registryOf(desk);
        harbour.online = false;
        await desk.mail.send(desk.one, TO, 'too late');
        desk.contacts = told('desk', { listed: false });
        await set({ asleep: true });
        expect(waitingOf(desk, 'too late')?.state).toBe('refused');
        expect(desk.inbox.all().filter((m) => m.app !== undefined && m.to === FRONT)).toHaveLength(1);
    });

    it('one that is really gone, or takes mail from nobody, awake or asleep, is refused for good', async () => {
        const set = await registryOf(harbour);
        await set({ agents: [harbour.two] });
        expect(await desk.mail.send(desk.one, TO, 'gone')).toMatchObject({ ok: false });
        now += 60_000;
        await set({ agents: [{ ...harbour.one, accessScope: 'none' }, harbour.two], asleep: true });
        expect(await desk.mail.send(desk.one, TO, 'closed')).toMatchObject({ ok: false });
        expect(got(harbour, harbour.one)).toEqual([]);
    });

    it('asleep is said only between connected agents: to others the words are the same', async () => {
        await (await registryOf(harbour))({ asleep: true });
        await expect(harbour.mail.handle('xstation.deliver', { id: 'm', from: { id: id('2') }, to: KEEPER, text: 'x', sentAt: new Date().toISOString() }, { station: DESK, relationship: 'rel1' })).rejects.toThrow(/^These two agents are not connected[.]$/);
    });
});

/** The agent here is connected with both of theirs. */
function withBoth(which: 'desk' | 'harbour', over: Partial<Said> = {}): Contact[] {
    const [c] = told(which, over), prices = { id: PRICES, name: 'price-list', workspace: 'yard' };
    return [{ ...c!, knocks: [...c!.knocks, { ...told(which)[0]!.knocks[0]!, id: 'k2', ...(which === 'desk' ? { theirs: prices } : { ours: prices }) }] }];
}
const TO_PRICES = 'price-list@yard@mara-lindqvist.harbour-pc';
const delivers = (s: Side, to: string) => s.calls.filter((c) => c.method === 'xstation.deliver' && (c.arg as { to: string }).to === to).length;

describe('one agent that cannot take its mail holds up nobody else', () => {
    /** Why the one there does not take it now, and how that ends. */
    const WHY: Array<[string, () => void | Promise<void>, () => void]> = [
        ['its workspace is hibernated', () => { harbour.asleep.add(harbour.one.workspaceId); harbour.two = { ...harbour.two, workspaceId: 'id-other' }; }, () => { harbour.asleep.clear(); }],
        ['it cannot receive', () => { harbour.paused.add(KEEPER); }, () => { harbour.paused.clear(); }],
        ['its connection is paused, which only they know yet', () => { harbour.contacts = withBoth('harbour', { pausedKnock: 'you' }); }, () => { harbour.contacts = withBoth('harbour'); }],
        ['they asked Tynn a moment ago, and it had not heard the yes', async () => {
            harbour.contacts = withBoth('harbour', { knock: 'waiting' });
            expect(await desk.mail.send(desk.one, TO, 'too early')).toMatchObject({ ok: false });
            now += 1_000;
        }, () => { harbour.contacts = withBoth('harbour'); }],
    ];
    beforeEach(() => { desk.contacts = withBoth('desk'); harbour.contacts = withBoth('harbour'); });

    it.each(WHY)('%s: what waits for the other one arrives, and its own stays', async (_n, begin, end) => {
        await begin();
        harbour.online = false;
        await desk.mail.send(desk.one, TO, 'for the keeper');
        await desk.mail.send(desk.one, TO_PRICES, 'for the prices');
        harbour.online = true;
        await later(desk);
        expect(got(harbour, harbour.two).map((m) => m.text)).toEqual(['for the prices']);
        expect(waitingOf(desk, 'for the keeper')?.state).toBe('queued');
        end();
        await later(desk);
        expect(got(harbour, harbour.one).map((m) => m.text)).toEqual(['for the keeper']);
        expect(desk.timers).toEqual([]);
    });

    it.each(WHY)('%s: a NEW message to the other one goes at once, while the next try for the first is still to come', async (_n, begin) => {
        await begin();
        expect(await desk.mail.send(desk.one, TO, 'for the keeper')).toMatchObject({ ok: true, delivered: false, queued: true });
        expect(desk.timers).toHaveLength(1);
        expect(await desk.mail.send(desk.one, TO_PRICES, 'for the prices')).toMatchObject({ ok: true, delivered: true, queued: false });
        expect(waitingOf(desk, 'for the keeper')?.state).toBe('queued');
        expect(desk.timers).toHaveLength(1);
    });

    it('what was read here is told there all the same, and soon', async () => {
        await harbour.mail.send(harbour.two, 'front-desk@shop@tobias-renner.studio-pc', 'new prices');
        expect(got(desk, desk.one).map((m) => m.text)).toEqual(['new prices']);
        harbour.paused.add(KEEPER);
        await desk.mail.send(desk.one, TO, 'for the keeper');
        await desk.inbox.receive({ participant: desk.one.id });
        // A wait of its own, beside the next try for the keeper.
        expect(desk.timers).toHaveLength(2);
        await later(desk);
        expect(harbour.inbox.all().find((m) => m.text === 'new prices')?.readAt).not.toBeNull();
        expect(waitingOf(desk, 'for the keeper')?.state).toBe('queued');
    });

    it('its own messages keep their order: after the first that was not taken, the next is not tried before it', async () => {
        harbour.online = false;
        for (const text of ['first', 'second']) await desk.mail.send(desk.one, TO, text);
        harbour.online = true;
        harbour.paused.add(KEEPER);
        await later(desk);
        expect(delivers(desk, KEEPER)).toBe(1);
        const dials = desk.dials;
        // Nor is it dialled for again by a third one to the same agent.
        expect(await desk.mail.send(desk.one, TO, 'third')).toMatchObject({ delivered: false, queued: true });
        expect(desk.dials).toBe(dials);
        harbour.paused.clear();
        await later(desk);
        expect(got(harbour, harbour.one).map((m) => m.text)).toEqual(['first', 'second', 'third']);
    });

    it('a workstation that is not reached, or cannot ask Tynn, still ends the try for all: a new message waits for the next', async () => {
        harbour.online = false;
        await desk.mail.send(desk.one, TO, 'for the keeper');
        const dials = desk.dials;
        expect(await desk.mail.send(desk.one, TO_PRICES, 'for the prices')).toMatchObject({ delivered: false, queued: true });
        expect(desk.dials).toBe(dials);
        harbour.online = true;
        harbour.fresh = harbour.reached = false;
        await later(desk);
        expect([delivers(desk, KEEPER), delivers(desk, PRICES)]).toEqual([1, 0]);
    });
    it('the same when they ask Tynn about the first one, and get no answer', async () => {
        harbour.contacts = withBoth('harbour', { knock: 'waiting' });
        harbour.online = false;
        await desk.mail.send(desk.one, TO, 'for the keeper');
        await desk.mail.send(desk.one, TO_PRICES, 'for the prices');
        harbour.online = true;
        harbour.reached = false;
        await later(desk);
        expect([harbour.reads, delivers(desk, KEEPER), delivers(desk, PRICES)]).toEqual([1, 1, 0]);
    });
});

describe('something was written about the agents here', () => {
    const waits = async () => {
        const set = await registryOf(desk);
        harbour.online = false;
        await desk.mail.send(desk.one, TO, 'waits');
        await desk.mail.idle();
        return set;
    };
    it('that changes nothing for mail: nobody is dialled, and the next try stays where it was', async () => {
        const set = await waits();
        const [dials, timers] = [desk.dials, [...desk.timers]];
        for (let i = 0; i < 3; i += 1) await set({}, () => desk.mail.agentsChanged());
        expect(desk.dials).toBe(dials);
        expect(desk.timers).toEqual(timers);
    });
    it('its sender was put to sleep and is woken: it goes at once', async () => {
        const set = await waits();
        await set({ asleep: true });
        harbour.online = true;
        await set({ asleep: false }, () => desk.mail.agentsChanged());
        expect(got(harbour, harbour.one).map((m) => m.text)).toEqual(['waits']);
    });
});

describe('a refusal for good needs Tynn’s answer from after the message came', () => {
    it('an old list, still in its time, and a read that fails: kept', async () => {
        harbour.contacts = told('harbour', { knock: 'waiting' });
        harbour.reached = false;
        expect(await desk.mail.send(desk.one, TO, 'kept')).toMatchObject({ ok: true, delivered: false, queued: true });
        harbour.reached = true;
        harbour.next = told('harbour');
        now += 60_000;
        await later(desk);
        expect(got(harbour, harbour.one).map((m) => m.text)).toEqual(['kept']);
    });

    it('a second message within ten seconds of a refused one, and the yes came between: kept, then delivered', async () => {
        harbour.contacts = told('harbour', { knock: 'waiting' });
        expect(await desk.mail.send(desk.one, TO, 'too early')).toMatchObject({ ok: false });
        now += 5_000;
        harbour.next = told('harbour');
        expect(await desk.mail.send(desk.one, TO, 'after the yes')).toMatchObject({ ok: true, delivered: false, queued: true });
        expect(harbour.reads).toBe(1);
        now += 15_000;
        await later(desk);
        expect(got(harbour, harbour.one).map((m) => m.text)).toEqual(['after the yes']);
    });
});

describe('a gap of up to twelve hours', () => {
    it('keeps the connection: the contact shows Offline, never Connected, and mail waits and goes when both are there', async () => {
        desk.contacts = told('desk', { status: 'offline' });
        harbour.online = false;
        const [ours, theirs] = [{ id: FRONT }, { id: KEEPER }];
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
        expect(await desk.mail.send(desk.one, TO, 'x')).toMatchObject({ ok: false, reason: expect.stringMatching(/^Connection ended, not reachable for 12 hours[.] Nothing was sent[.]$/) });
        expect(doorOf(desk.contacts[0]!, { id: FRONT }, { id: KEEPER })).toEqual({ says: 'unreachable', offers: 'knock', knock: 'k1' });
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

describe('an agent that is renamed or moved is the same agent', () => {
    const renamed = { keeper: { name: 'store-keeper', workspace: 'depot' } };
    const NEW = 'store-keeper@depot@mara-lindqvist.harbour-pc';

    it('its connection goes on: the contact sees the new name, writes to it, and an answer to older mail reaches it', async () => {
        await harbour.mail.send(harbour.one, 'front-desk@shop@tobias-renner.studio-pc', 'Twelve crates.');
        const older = got(desk, desk.one)[0]!;
        harbour.one = { ...harbour.one, name: 'store-keeper' };
        harbour.contacts = told('harbour', renamed);
        desk.contacts = told('desk', renamed);
        expect(desk.mail.peers(desk.one)[0]).toMatchObject({ address: NEW, name: 'store-keeper', reachable: true });
        expect(await desk.mail.send(desk.one, NEW, 'by its new name')).toMatchObject({ ok: true, delivered: true });
        expect(await desk.mail.send(desk.one, older.from, 'as an answer')).toMatchObject({ ok: true, delivered: true });
        const mail = got(harbour, harbour.one);
        expect(mail.map((x) => x.text)).toEqual(['by its new name', 'as an answer']);
        // One conversation, whatever it is called.
        expect(new Set(desk.inbox.all().map((x) => (x.from === FRONT ? x.to : x.from)))).toEqual(new Set([older.from]));
        // Its old name is nobody's now.
        expect(await desk.mail.send(desk.one, TO, 'x')).toMatchObject({ ok: false });
    });

    it('mail that waited over the change still arrives', async () => {
        harbour.online = false;
        await desk.mail.send(desk.one, TO, 'kept');
        desk.one = { ...desk.one, name: 'reception' };
        desk.contacts = told('desk', { ...renamed, front: { name: 'reception' } });
        harbour.contacts = told('harbour', { ...renamed, front: { name: 'reception' } });
        harbour.online = true;
        desk.mail.changed();
        await desk.mail.idle();
        expect(got(harbour, harbour.one)[0]).toMatchObject({ text: 'kept', origin: { agentName: 'reception@shop' } });
    });

    it('another agent that takes the old name is not it', async () => {
        desk.contacts = told('desk', { keeper: { id: id('7') } });
        desk.contacts = [{ ...desk.contacts[0]!, knocks: told('desk')[0]!.knocks }];
        expect(await desk.mail.send(desk.one, TO, 'x')).toMatchObject({ ok: false, reason: expect.stringMatching(NOT_YET) });
    });
});

describe('what a contact is told of the workspaces here', () => {
    it('nothing with the mail: it carries ids, and no name', async () => {
        await desk.mail.send(desk.one, TO, 'hello');
        const said = desk.calls.find((c) => c.method === 'xstation.deliver')!.arg;
        expect(said).toEqual({ id: expect.any(String), from: { id: FRONT }, to: KEEPER, text: 'hello', sentAt: expect.any(String) });
    });

    it('an agent whose workspace is not told has an address without one, and is shown without one', async () => {
        desk.contacts = told('desk', { keeper: { workspace: null } });
        const address = 'stock-keeper@contact@mara-lindqvist.harbour-pc';
        expect(desk.mail.peers(desk.one)[0]).toMatchObject({ address, workspace: 'contact', reachable: true });
        expect(await desk.mail.send(desk.one, address, 'hi')).toMatchObject({ ok: true, delivered: true });
        const sent = desk.inbox.all().find((x) => x.text === 'hi')!;
        expect(peerShown(sent.to, sent.outbound)).toBe('stock-keeper@Mara Lindqvist');
    });

    it('two of one name are told apart by their ids', () => {
        const contact = { ...told('desk', { keeper: { workspace: null } })[0]! };
        const twins = { ...contact, theirs: [contact.theirs[0]!, { id: PRICES, name: 'stock-keeper', workspace: null }] };
        expect(twins.theirs.map((t) => contactAddress(twins, t, [twins]))).toEqual([`${KEEPER}@contact@mara-lindqvist.harbour-pc`, `${PRICES}@contact@mara-lindqvist.harbour-pc`]);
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
