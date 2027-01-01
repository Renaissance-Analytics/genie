import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { doorOf, mayWrite, missedKnocks, overWith, parseContacts, type Contact } from '../src/core/contacts.js';
import { ContactBook, type ContactBookPorts, type TynnAnswer } from '../src/main/contact-book.js';
import { ProxyRouteError } from '../src/main/host-https-fetch.js';
import { CHANNEL_RETRY_MS, WorkstationChannel, type WorkstationChannelPorts } from '../src/main/workstation-channel.js';
import type { SocketLike } from '../src/main/issue-watch-client.js';
import { rmHome } from './helpers/mail.js';

/**
 * CONTACTS WITHOUT THEIR PAGE (Tynn #1555, #1556, #1558): what Tynn says about a contact and what may be done with it, the store
 * that keeps it, and this workstation's own channel. The pages are decided by pictures and are not here.
 */
const DESK = { id: 'agent_1', name: 'front-desk', workspace: 'design' };
const KEEPER = { id: 'agent_3', name: 'stock-keeper', workspace: 'docs' };
const knock = (over: Record<string, unknown> = {}) => ({ id: 'k1', state: 'waiting', sent: true, agent: DESK, their_agent: KEEPER, note: null, message: null, paused: null, at: '2026-12-29T10:00:00+00:00', ...over });
const row = (over: Record<string, unknown> = {}, contact: Record<string, unknown> = {}) => ({
    id: 'r1',
    contact: { role: 'client', name: 'Mara Lindqvist', email: 'mara@example.com', workstation_id: 'ws-harbour', workstation: 'Harbour PC', agents: [KEEPER], status: 'online', ...contact },
    agents: [DESK], rights: { on: 'theirs', capability: 'control', whole: true, workspaces: [], asked_each_visit: false },
    asked_each_visit: false, stands: true, paused: null, knocks: [], accepted_at: '2026-12-29T09:00:00+00:00', ...over,
});
const one = (over: Record<string, unknown> = {}, contact: Record<string, unknown> = {}): Contact => parseContacts({ relationships: [row(over, contact)] })![0]!;
/** On Windows a write that is refused is tried again for some 2.5 s before it has failed (store.ts), and these tests have up to three. */
const REFUSED = 30_000;
const settle = async () => { for (let i = 0; i < 8; i += 1) await new Promise((r) => setTimeout(r, 0)); };

describe('what Tynn says about contacts', () => {
    it('reads a contact whole', () => {
        expect(one({ knocks: [knock()] })).toMatchObject({ id: 'r1', person: 'Mara Lindqvist', email: 'mara@example.com', workstation: 'Harbour PC', role: 'client', status: 'online', theirs: [KEEPER], ours: [DESK], knocks: [{ id: 'k1', state: 'waiting', ours: DESK, theirs: KEEPER }] });
    });

    it('takes an answer that is not one for no answer, never for "no contacts"', () => {
        for (const bad of [null, 'x', {}, { relationships: 'none' }]) expect(parseContacts(bad)).toBeNull();
        expect(parseContacts({ relationships: [] })).toEqual([]);
    });

    it('leaves out what it does not understand, and never guesses a status, a role or a yes', () => {
        expect(parseContacts({ relationships: [row({ id: 7 }), row({}, { role: 'king' }), row()] })).toHaveLength(1);
        expect(one({}, { status: 'dancing' }).status).toBe('offline');
        expect(one({ knocks: [knock({ state: 'sure' }), knock({ agent: { name: 'x' } })] }).knocks).toEqual([]);
        // An unknown pause is a pause.
        expect(one({ knocks: [knock({ state: 'connected', paused: 'later' })] }).knocks[0]!.paused).toBe('them');
    });
});

describe('what may be done between two agents', () => {
    const door = (over: Record<string, unknown> = {}, contact: Record<string, unknown> = {}) => doorOf(one(over, contact), DESK, KEEPER);

    it('says each state, and the one thing the person can do about it', () => {
        expect(door()).toEqual({ says: 'online', offers: 'knock' });
        expect(door({}, { status: 'dnd' })).toEqual({ says: 'dnd', offers: 'knock' });
        expect(door({}, { status: 'offline' })).toEqual({ says: 'offline', offers: null });
        expect(door({ knocks: [knock()] })).toEqual({ says: 'waiting', offers: 'withdraw', knock: 'k1' });
        expect(door({ knocks: [knock({ sent: false, note: 'The spring prices changed.' })] })).toEqual({ says: 'knocked', offers: 'answer', knock: 'k1' });
        expect(door({ knocks: [knock({ state: 'connected' })] })).toEqual({ says: 'connected', offers: 'pause', knock: 'k1' });
        expect(door({ knocks: [knock({ state: 'connected', paused: 'you' })] })).toEqual({ says: 'paused-by-you', offers: 'resume', knock: 'k1' });
        // Never an offer to undo the other side's pause.
        expect(door({ knocks: [knock({ state: 'connected', paused: 'them' })] })).toEqual({ says: 'paused-by-them', offers: 'pause', knock: 'k1' });
        expect(door({ knocks: [knock({ state: 'connected', paused: 'both' })] })).toEqual({ says: 'paused-by-both', offers: 'resume', knock: 'k1' });
    });

    it('keeps a refusal and its message until it is closed, and a new Knock can be made', () => {
        expect(door({ knocks: [knock({ state: 'refused', message: 'Ask again on Monday.' })] })).toEqual({ says: 'refused', offers: 'knock', knock: 'k1', message: 'Ask again on Monday.' });
        expect(door({ knocks: [knock({ state: 'refused' })] }, { status: 'offline' })).toMatchObject({ says: 'refused', offers: null });
    });

    it('says that a Knock was not answered to who sent it, and to the other that it was missed, with the way to knock back', () => {
        expect(door({ knocks: [knock({ state: 'missed' })] })).toEqual({ says: 'not-answered', offers: 'knock', knock: 'k1' });
        expect(door({ knocks: [knock({ state: 'missed', sent: false, note: 'Prices.' })] })).toEqual({ says: 'missed', offers: 'knock', knock: 'k1' });
        expect(door({ knocks: [knock({ state: 'missed', sent: false })] }, { status: 'offline' })).toMatchObject({ says: 'missed', offers: null });
        expect(mayWrite(one({ knocks: [knock({ state: 'missed' })] }), DESK, KEEPER)).toBe(false);
    });

    it('shows what is going on now before what is over, whatever comes first in the list', () => {
        const old = [knock({ id: 'k0', state: 'missed', sent: false }), knock({ id: 'k1', state: 'refused' })];
        for (const [state, says] of [['waiting', 'waiting'], ['connected', 'connected']] as const) {
            const now = knock({ id: 'k2', state });
            for (const knocks of [[...old, now], [now, ...old]]) expect(door({ knocks })).toMatchObject({ says, knock: 'k2' });
        }
        expect(mayWrite(one({ knocks: [...old, knock({ id: 'k2', state: 'connected' })] }), DESK, KEEPER)).toBe(true);
        // Of two that are over, the newer one.
        expect(door({ knocks: old })).toMatchObject({ says: 'refused', knock: 'k1' });
    });

    it('lists the Knocks that were missed here until each is closed, also once somebody has knocked back', () => {
        const contact = one({ knocks: [knock({ id: 'k0', state: 'missed', sent: false, note: 'Prices.' }), knock({ id: 'k1', state: 'missed' }), knock({ id: 'k2' })] });
        expect(missedKnocks([contact]).map((m) => [m.contact.id, m.knock.id, m.knock.note])).toEqual([['r1', 'k0', 'Prices.']]);
    });

    it('says of one of their agents what is over with it, whichever of ours it was with, and nothing while something is going on', () => {
        const over = (...knocks: Array<Record<string, unknown>>) => { const k = overWith(one({ knocks }), KEEPER); return k && [k.id, k.state]; };
        const other = { id: 'agent_2', name: 'docs-writer', workspace: null };
        expect(over()).toBeNull();
        expect(over(knock({ state: 'unreachable' }))).toEqual(['k1', 'unreachable']);
        expect(over(knock({ state: 'missed' }))).toEqual(['k1', 'missed']);
        // Tynn lists the oldest first: the newest is said.
        expect(over(knock({ id: 'k0', state: 'missed' }), knock({ id: 'k1', state: 'unreachable', agent: other }))).toEqual(['k1', 'unreachable']);
        for (const state of ['connected', 'waiting']) for (const now of [knock({ id: 'k2', state }), knock({ id: 'k2', state, agent: other })]) {
            expect(over(knock({ state: 'unreachable' }), now)).toBeNull();
            expect(over(now, knock({ state: 'unreachable' }))).toBeNull();
        }
        // A refusal after it is the last word, and not one of these two.
        expect(over(knock({ state: 'missed' }), knock({ id: 'k2', state: 'refused' }))).toBeNull();
        expect(overWith(one({ knocks: [knock({ state: 'unreachable' })] }), { id: 'agent_other' })).toBeNull();
    });

    it('follows a pause of the whole relationship: nothing can be knocked, and only who paused resumes it', () => {
        expect(door({ paused: 'you' })).toEqual({ says: 'paused-by-you', offers: 'resume-all' });
        expect(door({ paused: 'them' })).toEqual({ says: 'paused-by-them', offers: null });
        expect(door({ paused: 'you', knocks: [knock({ state: 'connected' })] })).toMatchObject({ says: 'paused-by-you', offers: 'resume-all' });
    });

    it('lets them write only when connected, paused by nobody, in a relationship that stands', () => {
        const write = (over: Record<string, unknown>) => mayWrite(one(over), DESK, KEEPER);
        const yes = { knocks: [knock({ state: 'connected' })] };
        expect(write(yes)).toBe(true);
        expect(write({})).toBe(false);
        expect(write({ knocks: [knock()] })).toBe(false);
        expect(write({ knocks: [knock({ state: 'refused' })] })).toBe(false);
        for (const paused of ['you', 'them', 'both', 'later']) {
            expect(write({ knocks: [knock({ state: 'connected', paused })] })).toBe(false);
            expect(write({ ...yes, paused })).toBe(false);
        }
        expect(write({ ...yes, stands: false })).toBe(false);
        expect(mayWrite(one(yes), { ...DESK, id: 'agent_2' }, KEEPER)).toBe(false);
        expect(mayWrite(one(yes), DESK, { ...KEEPER, id: 'agent_4' })).toBe(false);
    });
});

describe('the contact store', () => {
    let homes: string[] = [];
    afterEach(async () => { for (const h of homes) await rmHome(h, { recursive: true, force: true }); homes = []; });

    async function book(opts: { file?: string; answers?: Record<string, TynnAnswer | (() => TynnAnswer | Promise<TynnAnswer>)>; cut?: () => Promise<TynnAnswer> } = {}) {
        let file = opts.file;
        if (file === undefined) { const home = await mkdtemp(join(tmpdir(), 'contacts-')); homes.push(home); file = join(home, 'contacts.json'); }
        const asked: string[] = [];
        const answers = opts.answers ?? {};
        const cuts: string[] = [], logged: string[] = [];
        let changed = 0;
        const ports: ContactBookPorts = {
            file,
            host: async (method, path, body) => {
                if (method === 'DELETE' && !path.includes('/knocks/')) { cuts.push(path.slice(1)); return opts.cut ? opts.cut() : { status: 200, body: {} }; }
                asked.push(`${method} ${path}${body === undefined ? '' : ` ${JSON.stringify(body)}`}`);
                const a = answers[`${method} ${path}`] ?? (method === 'GET' ? { status: 200, body: { relationships: [row()] } } : { status: 200, body: {} });
                return typeof a === 'function' ? a() : a;
            },
            onChange: () => { changed += 1; },
            log: (line) => logged.push(line),
        };
        const store = new ContactBook(ports);
        await store.load();
        return { store, logged, asked, cuts, file, answers, changed: () => changed };
    }

    it('knows nobody before Tynn has answered, and says that it does not know', async () => {
        const { store } = await book();
        expect(store.contacts()).toEqual([]);
        expect(store.known()).toBe(false);
        await store.refresh();
        expect(store.known()).toBe(true);
        expect(store.contacts().map((c) => c.person)).toEqual(['Mara Lindqvist']);
    });

    it('keeps what it knew while Tynn cannot be reached, and drops it when Tynn no longer knows this workstation', async () => {
        const b = await book();
        await b.store.refresh();
        b.answers['GET '] = () => { throw new Error('offline'); };
        await b.store.refresh();
        expect(b.store.contacts()).toHaveLength(1);
        b.answers['GET '] = { status: 503, body: null };
        await b.store.refresh();
        expect(b.store.contacts()).toHaveLength(1);
        b.answers['GET '] = { status: 404, body: null };
        await b.store.refresh();
        expect(b.store.contacts()).toEqual([]);
        expect(b.store.known()).toBe(false);
    });

    it('reads one at a time, and again when something changed meanwhile, so an older answer never wins', async () => {
        let release: (() => void) | null = null;
        let n = 0;
        const b = await book({ answers: { 'GET ': async () => {
            n += 1;
            if (n === 1) { await new Promise<void>((r) => { release = r; }); return { status: 200, body: { relationships: [row()] } }; }
            return { status: 200, body: { relationships: [] } };
        } } });
        const first = b.store.refresh();
        const second = b.store.refresh();
        await settle();
        expect(n).toBe(1);
        release!();
        await Promise.all([first, second]);
        expect(n).toBe(2);
        expect(b.store.contacts()).toEqual([]);
    });

    it('knocks, answers, pauses and ends by the calls Tynn has, then reads again', async () => {
        const b = await book();
        await b.store.refresh();
        await b.store.knock('r1', DESK, KEEPER, 'Prices changed.');
        await b.store.answer('r1', 'k1', false, 'Not now.');
        await b.store.pause('r1', 'k1', true);
        await b.store.pause('r1', null, false);
        await b.store.close('r1', 'k1');
        expect(b.asked.filter((a) => !a.startsWith('GET'))).toEqual([
            'POST /r1/knocks {"agent":"agent_1","to":"agent_3","note":"Prices changed."}',
            'POST /r1/knocks/k1/answer {"yes":false,"message":"Not now."}',
            'PUT /r1/knocks/k1/pause {"paused":true}',
            'PUT /r1/pause {"paused":false}',
            'DELETE /r1/knocks/k1',
        ]);
        expect(b.asked.filter((a) => a.startsWith('GET'))).toHaveLength(6);
    });

    it('says why Tynn refused, in Tynn\'s words, and never that it worked', async () => {
        const b = await book({ answers: { 'POST /r1/knocks': { status: 409, body: { error: 'offline', message: 'They are offline. Knock when they are back.' } } } });
        await b.store.refresh();
        expect(await b.store.knock('r1', DESK, KEEPER, null)).toEqual({ ok: false, reason: 'They are offline. Knock when they are back.' });
        b.answers['POST /r1/knocks'] = () => { throw new Error('no route'); };
        expect(await b.store.knock('r1', DESK, KEEPER, null)).toEqual({ ok: false, reason: 'No answer came from Tynn. It may have been done all the same: look at your contacts, they are read again.' });
        expect(b.logged.join()).toContain('no route');
        b.answers['POST /r1/knocks'] = () => { throw new ProxyRouteError('tynn.example could not be reached through the proxy old.example:3128 (ECONNREFUSED).', 'old.example:3128', true); };
        expect(await b.store.knock('r1', DESK, KEEPER, null)).toEqual({ ok: false, reason: 'No answer came from Tynn. It may have been done all the same: look at your contacts, they are read again. This computer’s settings name the proxy old.example:3128, and Genie cannot get through it. Check the proxy settings.' });
        b.answers['POST /r1/knocks'] = { status: 502, body: null };
        expect(await b.store.knock('r1', DESK, KEEPER, null)).toEqual({ ok: false, reason: 'Tynn could not answer this just now. Look at your contacts, then try again in a moment.' });
        expect(b.logged.join()).toContain('502');
        // Whatever became of it, the list shown is asked for anew.
        expect(b.asked.filter((a) => a.startsWith('GET'))).toHaveLength(5);
    });

    it('says when the next Knock is possible after too many, and only when Tynn said a time', async () => {
        const next = '2026-12-29T11:40:00+00:00';
        const message = 'You knocked 20 times in an hour. The next Knock is possible in 40 minutes.';
        const b = await book({ answers: { 'POST /r1/knocks': { status: 429, body: { error: 'too_many_knocks', message, next_at: next } } } });
        await b.store.refresh();
        expect(await b.store.knock('r1', DESK, KEEPER, null)).toEqual({ ok: false, reason: message, nextAt: Date.parse(next) });
        b.answers['POST /r1/knocks'] = { status: 429, body: { message, next_at: 'soon' } };
        expect(await b.store.knock('r1', DESK, KEEPER, null)).toEqual({ ok: false, reason: message });
    });

    it('takes the Knock that waits already for its own: when they knocked first, the way on is to answer', async () => {
        const theirs = { status: 200, body: { relationships: [row({ knocks: [knock({ sent: false })] })] } };
        const b = await book();
        b.answers['POST /r1/knocks'] = () => { b.answers['GET '] = theirs; return { status: 200, body: { knock: knock({ sent: false }) } }; };
        await b.store.refresh();
        expect(await b.store.knock('r1', DESK, KEEPER, null)).toEqual({ ok: true });
        expect(doorOf(b.store.contacts()[0]!, DESK, KEEPER)).toMatchObject({ says: 'knocked', offers: 'answer' });
    });

    it('is over here at once when cut, even when Tynn cannot be reached, and after a restart', async () => {
        const b = await book({ cut: async () => { throw new Error('offline'); } });
        await b.store.refresh();
        const cutting = b.store.cut('r1');
        // Before anything was awaited.
        expect(b.store.contacts()).toEqual([]);
        expect(await cutting).toEqual({ ok: true, told: false });
        await b.store.refresh();
        expect(b.store.contacts()).toEqual([]);
        expect(JSON.parse(await readFile(b.file, 'utf8'))).toEqual({ cut: ['r1'] });

        const again = await book({ file: b.file });
        await again.store.refresh();
        expect(again.store.contacts()).toEqual([]);
        // And Tynn hears it now.
        expect(again.cuts).toEqual(['r1']);
    });

    it('tells Tynn also when the cut cannot be written down, and writes it down later', async () => {
        const home = await mkdtemp(join(tmpdir(), 'contacts-'));
        homes.push(home);
        // A folder where the file would be: nothing can be written there.
        const file = join(home, 'contacts.json');
        const b = await book({ file });
        await b.store.refresh();
        await mkdir(join(file, 'in-the-way'), { recursive: true });
        expect(await b.store.cut('r1')).toEqual({ ok: true, told: true });
        expect(b.cuts).toEqual(['r1']);
        expect(b.store.contacts()).toEqual([]);
        await expect(b.store.refresh()).resolves.toBe(true);
        expect(b.store.contacts()).toEqual([]);
        await rm(file, { recursive: true, force: true });
        await b.store.refresh();
        expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ cut: ['r1'] });
    }, REFUSED);

    it('a cut neither written down nor told is over here now, and says that it may not last', async () => {
        const home = await mkdtemp(join(tmpdir(), 'contacts-'));
        homes.push(home);
        const file = join(home, 'contacts.json');
        const b = await book({ file, cut: async () => { throw new Error('offline'); }, answers: { 'GET ': { status: 200, body: { relationships: [row({ knocks: [knock({ state: 'connected' })] })] } } } });
        await b.store.refresh();
        expect(b.store.mayWrite('r1', DESK, KEEPER), 'CONTROL').toBe(true);
        await mkdir(join(file, 'in-the-way'), { recursive: true });
        const cutting = b.store.cut('r1');
        const before = b.changed();
        expect(b.store.unsaved(), 'while it is tried, nobody says that it failed').toEqual([]);
        expect(b.store.listed().map((c) => c.id), 'and it is in the list as long').toEqual(['r1']);
        await expect(cutting).rejects.toThrow('This is cut only until Genie is started again: it could not be saved on this computer, and Tynn did not answer. Cut it again in a while.');
        // Nobody of it may do anything, and it is still in the list, so that it can be cut again.
        expect([b.store.contacts(), b.store.mayWrite('r1', DESK, KEEPER)]).toEqual([[], false]);
        expect([b.store.listed().map((c) => c.id), b.store.unsaved()]).toEqual([['r1'], ['r1']]);
        expect(b.changed(), 'whoever shows the list is told that it failed').toBeGreaterThan(before);
        await rm(file, { recursive: true, force: true });
        expect(await b.store.cut('r1')).toEqual({ ok: true, told: false });
        expect([b.store.listed(), b.store.unsaved()]).toEqual([[], []]);
        // Tynn alone is enough too.
        const other = join(home, 'other.json'), heard = await book({ file: other, cut: async () => ({ status: 200, body: { cut: true } }) });
        await heard.store.refresh();
        await mkdir(join(other, 'in-the-way'), { recursive: true });
        expect(await heard.store.cut('r1')).toEqual({ ok: true, told: true });
        expect(heard.store.listed()).toEqual([]);
    }, REFUSED);

    describe('a cut Tynn answers with "not there"', () => {
        /** As tynn.ai words every 404, whatever it is about. */
        const gone = async (): Promise<TynnAnswer> => ({ status: 404, body: { message: 'Not Found' } });
        const lists = (...rows: unknown[]): TynnAnswer => ({ status: 200, body: { relationships: rows } });
        const CUT_ONLY_HERE = 'This is cut only until Genie is started again: it could not be saved on this computer, and Tynn could not take it just now. Cut it again in a while.';
        /** The contact is listed; from the cut on, the list is answered with `then`. `saved`: whether the cut can be written down. */
        async function cutting(then: TynnAnswer | (() => TynnAnswer | Promise<TynnAnswer>), saved: boolean) {
            const home = await mkdtemp(join(tmpdir(), 'contacts-'));
            homes.push(home);
            const b = await book({ file: join(home, 'contacts.json'), cut: gone });
            await b.store.refresh();
            expect(b.store.contacts().map((c) => c.id), 'CONTROL').toEqual(['r1']);
            if (!saved) await mkdir(join(b.file, 'in-the-way'), { recursive: true });
            b.answers['GET '] = then;
            return b;
        }
        const silent = () => { throw new Error('offline'); };

        it('is told once the list no longer names it: there is nothing left for it to end', async () => {
            const b = await cutting(lists(row({ id: 'r2' })), true);
            expect(await b.store.cut('r1')).toEqual({ ok: true, told: true });
            expect(b.store.contacts().map((c) => c.id)).toEqual(['r2']);
            expect(JSON.parse(await readFile(b.file, 'utf8'))).toEqual({ cut: [] });
        });
        it('is told then also where it could not be written down', async () => {
            const b = await cutting(lists(), false);
            expect(await b.store.cut('r1')).toEqual({ ok: true, told: true });
            expect([b.store.listed(), b.store.unsaved()]).toEqual([[], []]);
        }, REFUSED);
        for (const [why, then] of [
            ['the list is "not there" either', gone], ['the list still names it', lists(row())], ['no list comes', silent],
            ['the list cannot be given', { status: 503, body: null }], ['a row of the list has no id', lists({ contact: {} })],
        ] as const) {
            it(`is not told where ${why}: it stays over here, and Tynn is told again`, async () => {
                const b = await cutting(then, true);
                expect(await b.store.cut('r1')).toEqual({ ok: true, told: false });
                expect([b.store.contacts(), b.store.mayWrite('r1', DESK, KEEPER)]).toEqual([[], false]);
                expect(JSON.parse(await readFile(b.file, 'utf8'))).toEqual({ cut: ['r1'] });
                const before = b.cuts.length;
                b.answers['GET '] = lists(row());
                await b.store.refresh();
                expect(b.cuts.length, 'told again at the next read, once, and not without end').toBe(before + 1);
                expect(b.store.contacts()).toEqual([]);
            });
            it(`nor where it could not be written down, and ${why}: that is said, and the contact can be cut again`, async () => {
                const b = await cutting(then, false);
                await expect(b.store.cut('r1')).rejects.toThrow(CUT_ONLY_HERE);
                b.answers['GET '] = lists(row());
                await b.store.refresh();
                expect([b.store.contacts(), b.store.listed().map((c) => c.id), b.store.unsaved()]).toEqual([[], ['r1'], ['r1']]);
            }, REFUSED);
        }
        it('asked while another read is out: the list that counts was asked for after Tynn answered the cut', async () => {
            let land = (_: TynnAnswer) => {};
            const b = await cutting(() => new Promise<TynnAnswer>((r) => { land = r; }), true);
            const old = b.store.refresh();
            const cut = b.store.cut('r1');
            await new Promise((r) => setTimeout(r, 50));
            b.answers['GET '] = lists();
            land(lists(row()));
            await old;
            expect(await cut).toEqual({ ok: true, told: true });
        });
    });
    it('a cut that was not written down, and that Tynn answered but did not take, does not say that Tynn did not answer', async () => {
        const home = await mkdtemp(join(tmpdir(), 'contacts-'));
        homes.push(home);
        const file = join(home, 'contacts.json'), b = await book({ file, cut: async () => ({ status: 503, body: null }) });
        await b.store.refresh();
        await mkdir(join(file, 'in-the-way'), { recursive: true });
        await expect(b.store.cut('r1')).rejects.toThrow('This is cut only until Genie is started again: it could not be saved on this computer, and Tynn could not take it just now. Cut it again in a while.');
    }, REFUSED);
    it('keeps a cut while Tynn lists it in a row this Genie cannot read', async () => {
        const b = await book({ cut: async () => { throw new Error('offline'); } });
        await b.store.refresh();
        await b.store.cut('r1');
        for (const unread of [row({}, { role: 'a role of later' }), { id: 'r1' }, { contact: {} }, 'a row']) {
            b.answers['GET '] = { status: 200, body: { relationships: [unread] } };
            await b.store.refresh();
            expect(JSON.parse(await readFile(b.file, 'utf8')), JSON.stringify(unread)).toEqual({ cut: ['r1'] });
        }
        // And it is over still when that row can be read again.
        b.answers['GET '] = { status: 200, body: { relationships: [row()] } };
        await b.store.refresh();
        expect(b.store.contacts()).toEqual([]);
        b.answers['GET '] = { status: 200, body: { relationships: [row({ id: 'r7' }, { role: 'a role of later' })] } };
        await b.store.refresh();
        expect(JSON.parse(await readFile(b.file, 'utf8')), 'CONTROL: another row that cannot be read keeps none').toEqual({ cut: [] });
    });
    it('forgets a cut once Tynn no longer lists it, and not before', async () => {
        const b = await book();
        await b.store.refresh();
        await b.store.cut('r1');
        await b.store.refresh();
        expect(JSON.parse(await readFile(b.file, 'utf8'))).toEqual({ cut: ['r1'] });
        b.answers['GET '] = { status: 200, body: { relationships: [] } };
        await b.store.refresh();
        expect(JSON.parse(await readFile(b.file, 'utf8'))).toEqual({ cut: [] });
    });

    it('takes no part in anything after a cut: no Knock is sent, and nobody may write', async () => {
        const b = await book({ answers: { 'GET ': { status: 200, body: { relationships: [row({ knocks: [knock({ state: 'connected' })] })] } } } });
        await b.store.refresh();
        expect(b.store.mayWrite('r1', DESK, KEEPER)).toBe(true);
        await b.store.cut('r1');
        expect(b.store.mayWrite('r1', DESK, KEEPER)).toBe(false);
        expect(await b.store.knock('r1', DESK, KEEPER, null)).toMatchObject({ ok: false });
        expect(b.asked.some((a) => a.startsWith('POST'))).toBe(false);
    });
});

describe("this workstation's own channel", () => {
    class Socket implements SocketLike {
        sent: string[] = [];
        closed = false;
        #on: Record<string, Array<(e: { data?: unknown }) => void>> = {};
        send(data: string) { this.sent.push(data); }
        close() { this.closed = true; }
        addEventListener(type: string, fn: (e: { data?: unknown }) => void) { (this.#on[type] ??= []).push(fn); }
        says(event: string, data: unknown = {}, channel?: string) { for (const fn of this.#on['message'] ?? []) fn({ data: JSON.stringify({ event, data: JSON.stringify(data), ...(channel === undefined ? {} : { channel }) }) }); }
        drops() { for (const fn of this.#on['close'] ?? []) fn({}); }
    }
    const CHANNEL = 'private-workstation.ws-1';

    function channel(over: Partial<WorkstationChannelPorts> = {}) {
        const sockets: Socket[] = [];
        const asked: Array<{ path: string; body?: unknown }> = [];
        const timers: Array<{ fn: () => void; ms: number; off: boolean }> = [];
        const ch = new WorkstationChannel({
            workstation: () => 'ws-1',
            request: async (method, path, body) => {
                asked.push({ path: `${method} ${path}`, ...(body === undefined ? {} : { body }) });
                return path === '/broadcasting-config' ? { status: 200, body: { broadcaster: 'reverb', key: 'k', host: 'ws.example' } } : { status: 200, body: { auth: 'signed' } };
            },
            socket: () => { const s = new Socket(); sockets.push(s); return s; },
            schedule: (fn, ms) => { const t = { fn, ms, off: false }; timers.push(t); return () => { t.off = true; }; },
            ...over,
        });
        const live = async () => { ch.start(); await settle(); const s = sockets.at(-1)!; s.says('pusher:connection_established', { socket_id: '1.2' }); await settle(); s.says('pusher_internal:subscription_succeeded', {}, CHANNEL); return s; };
        return { ch, sockets, asked, timers, live };
    }

    it('asks where to connect and has its channel signed, as this workstation, and hears each event by its name', async () => {
        const c = channel();
        const heard: unknown[] = [];
        const other: unknown[] = [];
        c.ch.on('relationship.changed', (d) => heard.push(d));
        c.ch.on('mail.waiting', (d) => other.push(d));
        const s = await c.live();
        expect(c.asked).toEqual([{ path: 'GET /broadcasting-config' }, { path: 'POST /broadcasting-auth', body: { socket_id: '1.2', channel_name: CHANNEL } }]);
        s.says('relationship.changed', { relationship_id: 'r1', what: 'knock' }, CHANNEL);
        s.says('relationship.changed', { relationship_id: 'r9' }, 'private-workstation.ws-2');
        expect(heard).toEqual([{ relationship_id: 'r1', what: 'knock' }]);
        expect(other).toEqual([]);
    });

    it('tells its listeners each time it is live, so what was missed is read again', async () => {
        const c = channel();
        let lives = 0;
        c.ch.onLive(() => { lives += 1; });
        const s = await c.live();
        expect(lives).toBe(1);
        s.drops();
        const retry = c.timers.filter((t) => !t.off && t.ms === CHANNEL_RETRY_MS).at(-1)!;
        retry.fn();
        await settle();
        c.sockets.at(-1)!.says('pusher:connection_established', { socket_id: '3.4' });
        await settle();
        c.sockets.at(-1)!.says('pusher_internal:subscription_succeeded', {}, CHANNEL);
        expect(lives).toBe(2);
    });

    it('waits longer each time it fails, and one listener that throws stops nobody else', async () => {
        const c = channel({ request: async () => ({ status: 503, body: null }) });
        c.ch.start();
        for (const ms of [CHANNEL_RETRY_MS, CHANNEL_RETRY_MS * 2, CHANNEL_RETRY_MS * 4]) {
            await settle();
            const t = c.timers.at(-1)!;
            expect(t.ms).toBe(ms);
            t.fn();
        }
        const d = channel();
        const heard: string[] = [];
        d.ch.on('x', () => { throw new Error('no'); });
        d.ch.on('x', () => heard.push('x'));
        (await d.live()).says('x', {}, CHANNEL);
        expect(heard).toEqual(['x']);
    });

    it('dials nothing while this computer is no workstation, and nothing after it was stopped', async () => {
        const none = channel({ workstation: () => null });
        none.ch.start();
        await settle();
        expect(none.sockets).toHaveLength(0);
        const c = channel();
        const heard: unknown[] = [];
        c.ch.on('x', (d) => heard.push(d));
        const s = await c.live();
        c.ch.stop();
        expect(s.closed).toBe(true);
        s.says('x', {}, CHANNEL);
        expect(heard).toEqual([]);
        expect(c.timers.filter((t) => !t.off && t.ms === CHANNEL_RETRY_MS)).toHaveLength(0);
    });
});
