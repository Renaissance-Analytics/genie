import { describe, expect, it, vi } from 'vitest';
import type { OwnAgent } from '../src/core/contacts.js';
import { invitationTokenOf } from '../src/core/contacts-page.js';
import { CONTACTS_METHODS, capabilityOf, RESTRICTED_CALL_CONTEXT, type CallContext } from '../src/core/remote-protocol.js';
import { TynnUnreached } from '../src/main/tynn-unreached.js';
import { TynnVersionMismatch } from '../src/core/tynn-api-version.js';
import { TynnTooOldError } from '../src/core/tynn-too-old.js';
import type { ContactBook, ContactResult } from '../src/main/contact-book.js';
import { contactsOwnAnswers, contactsPage, NOT_YET } from '../src/main/contacts-page.js';
import { parseContacts } from '../src/core/contacts.js';

/**
 * WHAT THE CONTACTS PAGE ASKS OF TYNN (Tynn #1555): inviting, answering an invitation, and what a contact may do, for the machine
 * this Genie runs on and no other. Tynn's answers have the shape of its ThisWorkstationRelationshipsController; the names are made up.
 */
const HOST = 'https://tynn.example', AT = '/api/v1/this-workstation/relationships', TOKEN = 'a1B2'.repeat(16);
const DESK: OwnAgent = { id: 'agent_1', name: 'front-desk', workspace: 'shop', ids: ['shop'] };
const WRITER: OwnAgent = { id: 'agent_2', name: 'docs-writer', workspace: 'docs', ids: ['docs', 'prj_docs'] };
const relationship = (over: object = {}) => ({
    id: 'rel_1', contact: { role: 'service', name: 'Tobias Renner', email: 'tobias@example.com', workstation_id: 'ws_2', workstation: 'Workshop', agents: [], status: 'online' }, agents: [],
    rights: { on: 'yours', capability: 'control', whole: true, workspaces: [], asked_each_visit: false }, asked_each_visit: false, stands: true, paused: null, knocks: [], ...over,
});
const invitation = (over: object = {}) => ({ id: 'rel_9', role: 'team', agents: [], rights: { on: 'yours', capability: 'readonly', whole: false, workspaces: [{ id: 'shop', name: 'Shop front' }], asked_each_visit: false }, expires_at: '2027-01-05T10:00:00Z', created_at: '2026-12-29T10:00:00Z', ...over });

type Said = { status: number; body?: unknown } | 'no-answer' | Error;
function page(answers: Record<string, Said | Promise<Said>> = {}, over: { signedIn?: boolean; registered?: boolean; own?: readonly OwnAgent[] | null; unreached?: { readonly proxy: string | null }; known?: boolean; unsaved?: readonly string[] } = {}) {
    const logged: string[] = [], asked: Array<[string, unknown]> = [], refreshed = vi.fn(async () => {}), changed = vi.fn();
    const list = parseContacts({ relationships: [relationship()] })!;
    const book = { known: () => over.known ?? true, listed: () => (over.known === false ? [] : list), unsaved: () => over.unsaved ?? [], refresh: refreshed, cut: vi.fn(async () => ({ ok: true as const, told: false })) };
    const show = vi.fn(async (): Promise<ContactResult> => ({ ok: true }));
    const api = contactsPage({
        ready: async () => {},
        account: () => ({ host: () => HOST, signedIn: () => over.signedIn ?? true, tooOld: () => null, request: async (path, init) => {
            asked.push([`${init.method} ${path}`, init.body]);
            const said = (await answers[`${init.method} ${path}`]) ?? { status: 404 };
            if (said === 'no-answer') throw new Error('the network is not there.'); // A sentence of its own, as the real ones are.
            if (said instanceof Error) throw said;
            return { ok: said.status < 300, status: said.status, json: async () => { if (said.body === undefined) throw new Error('not JSON'); return said.body; } };
        } }),
        workstation: () => ((over.registered ?? true) ? { registered: true, workstationId: 'ws_1' } : { registered: false, reason: 'its key could not be read', ...(over.unreached ? { unreached: over.unreached } : {}) }),
        machine: () => 'Studio PC',
        contacts: () => ({ book: book as unknown as ContactBook, show }),
        agents: () => (over.own === undefined ? [DESK, WRITER] : over.own),
        onChange: changed,
        log: (line) => logged.push(line),
    });
    return { api, logged, asked, refreshed, changed, book, show };
}
const INDEX = `GET ${AT}`;
const list = (...invitations: object[]): Said => ({ status: 200, body: { relationships: [relationship()], invitations } });

it('says which contacts are cut here and not saved', async () => {
    expect((await page({ [INDEX]: list() }, { unsaved: ['rel_1'] }).api.read(true)).unsaved).toEqual(['rel_1']);
    expect((await page({ [INDEX]: list() }).api.read(true)).unsaved).toEqual([]);
});

describe('an answer that was lost', () => {
    /** Tynn took the call, and its answer never came. */
    const lost = (what: string) => page({ [INDEX]: list(), [what]: 'no-answer' });
    const input = { link: TOKEN, on: 'yours' as const, whole: true, workspaces: [], askEachVisit: false, agents: [] };
    it.each<[string, string, (api: ReturnType<typeof page>['api']) => Promise<unknown>]>([
        ['accepting', `POST ${AT}/accept`, (api) => api.accept(input)], ['declining', `POST ${AT}/decline`, (api) => api.decline(TOKEN)],
        ['taking back', `DELETE ${AT}/rel_9`, (api) => api.withdraw('rel_9')], ['a setting', `PATCH ${AT}/rel_1`, (api) => api.change('rel_1', { askEachVisit: true })],
    ])('%s: nobody says that nothing was changed; it may have been done, and the list is read again', async (_, what, does) => {
        const { api, asked, refreshed, changed } = lost(what);
        await api.read(true);
        const [before, read] = [asked.filter(([a]) => a === INDEX).length, refreshed.mock.calls.length];
        const said = await does(api) as { ok: boolean; reason: string };
        expect(said).toEqual({ ok: false, reason: 'No answer came from Tynn. It may have been done all the same: look at your contacts, they are read again.' });
        expect([refreshed.mock.calls.length, changed.mock.calls.length > 0]).toEqual([read + 1, true]);
        await api.read(false);
        await vi.waitFor(() => expect(asked.filter(([a]) => a === INDEX).length).toBe(before + 1));
    });
    it('inviting: an invitation may stand without its link, and is taken back in the list', async () => {
        const { api, asked, changed } = lost(`POST ${AT}`);
        await api.read(true);
        expect(await api.invite({ role: 'team', whole: true, workspaces: [], askEachVisit: false, agents: [] })).toEqual({ ok: false, reason: 'No answer came from Tynn, so there is no link to show. The invitation may stand all the same: if it is in the list, take it back there, then make another.' });
        expect(changed).toHaveBeenCalled();
        await api.read(false);
        await vi.waitFor(() => expect(asked.filter(([a]) => a === INDEX)).toHaveLength(2));
    });
    it.each([
        ['this Genie is too old', new TynnTooOldError({ minGenie: null, reason: 'Update Genie.' })],
        ['Tynn speaks another version', new TynnVersionMismatch('update-genie', 'Update Genie.')],
    ])('CONTROL: a call Tynn refused because %s changed nothing, and that is said', async (_, error) => {
        const said = await page({ [INDEX]: list(), [`POST ${AT}/accept`]: error }).api.accept(input);
        expect(said).toEqual({ ok: false, reason: 'Tynn could not be reached (Update Genie). Nothing was changed.' });
    });
    it('CONTROL: looking at an invitation changes nothing, and is not said to', async () => {
        const said = await lost(`POST ${AT}/open`).api.open(TOKEN);
        expect(said).toEqual({ ok: false, reason: 'Tynn could not be reached. Nothing was changed.' });
    });
    // What broke is for whoever looks into it. A person reads what they can do, and an address and a code are not that.
    const DROPPED = 'tynn.example could not be reached through the proxy 127.0.0.1:58971 (ECONNRESET).';
    const TECHNICAL = /\d+\.\d+\.\d+\.\d+|:\d{2,}|E[A-Z]{4,}|HTTP|proxy/;
    it.each<[string, string, (api: ReturnType<typeof page>['api']) => Promise<unknown>]>([
        ['accepting', `POST ${AT}/accept`, (api) => api.accept(input)], ['looking at an invitation', `POST ${AT}/open`, (api) => api.open(TOKEN)],
        ['inviting', `POST ${AT}`, (api) => api.invite({ role: 'team', whole: true, workspaces: [], askEachVisit: false, agents: [] })],
        ['reading the list', INDEX, async (api) => ({ ok: false, reason: JSON.stringify((await api.read(true)).trouble) })],
    ])('%s: no address and no code is said; the log has them', async (_, what, does) => {
        const { api, logged } = page({ [INDEX]: list(), [what]: new TynnUnreached(DROPPED, null) });
        const said = await does(api) as { ok: boolean; reason: string };
        expect(said.ok).toBe(false);
        expect(said.reason).not.toMatch(TECHNICAL);
        expect(logged.filter((line) => line.includes('127.0.0.1:58971 (ECONNRESET)'))).toHaveLength(1);
        expect(logged.join()).not.toContain(TOKEN);
    });
    const WRONG = 'This computer’s settings name the proxy old.example:3128, and Genie cannot get through it. Check the proxy settings.';
    it('a proxy that is set up wrong is something the person can put right: it is named', async () => {
        const wrong = new TynnUnreached('tynn.example could not be reached: the proxy old.example:3128 asks for a sign-in (407).', 'old.example:3128');
        const { api, logged } = page({ [INDEX]: wrong, [`POST ${AT}/accept`]: wrong, [`POST ${AT}/open`]: wrong });
        expect((await api.read(true)).trouble).toEqual({ kind: 'offline', why: WRONG });
        expect(await api.accept(input)).toEqual({ ok: false, reason: `No answer came from Tynn. It may have been done all the same: look at your contacts, they are read again. ${WRONG}` });
        expect(await api.open(TOKEN)).toEqual({ ok: false, reason: `Tynn could not be reached. Nothing was changed. ${WRONG}` });
        expect(logged[0]).toContain('407');
    });
    it('an error of Tynn’s own without words is said in words; its number is in the log', async () => {
        const { api, logged } = page({ [INDEX]: list(), [`POST ${AT}/accept`]: { status: 502 } });
        expect(await api.accept(input)).toEqual({ ok: false, reason: 'Tynn could not answer this just now. Look at your contacts, then try again in a moment.' });
        expect(logged.join()).toContain('502');
    });
    it('a computer that is not on Tynn yet because Tynn was not reached: the same', async () => {
        const at = async (unreached?: { readonly proxy: string | null }) => (await page({}, { registered: false, ...(unreached ? { unreached } : {}) }).api.read(true)).trouble;
        expect(await at({ proxy: null })).toEqual({ kind: 'not-registered', why: 'Tynn could not be reached. Genie tries again by itself' });
        expect(await at({ proxy: 'old.example:3128' })).toEqual({ kind: 'not-registered', why: WRONG });
        expect(await at(), 'CONTROL: any other reason stays as it is').toEqual({ kind: 'not-registered', why: 'its key could not be read' });
    });
});

describe('what is read', () => {
    it('the contacts, the invitations that wait, and the agents here', async () => {
        const { api, refreshed } = page({ [INDEX]: list(invitation()) });
        const view = await api.read(true);
        expect(view).toMatchObject({ machine: 'Studio PC', trouble: null });
        expect(view.contacts!.map((c) => [c.person, c.email, c.workstation, c.role])).toEqual([['Tobias Renner', 'tobias@example.com', 'Workshop', 'service']]);
        expect(view.invitations).toEqual([{ id: 'rel_9', role: 'team', whole: false, workspaces: [{ id: 'shop', name: 'Shop front' }], expiresAt: '2027-01-05T10:00:00Z' }]);
        expect(view.agents).toEqual([{ id: 'agent_1', name: 'front-desk', workspaceIds: ['shop'] }, { id: 'agent_2', name: 'docs-writer', workspaceIds: ['docs', 'prj_docs'] }]);
        expect(refreshed).toHaveBeenCalledTimes(1);
    });
    it('that the agents here cannot be read is said, never that there are none', async () => {
        expect((await page({ [INDEX]: list() }, { own: null }).api.read(true)).agents).toBeNull();
        expect((await page({ [INDEX]: list() }, { own: [] }).api.read(true)).agents).toEqual([]);
    });
    it('told of a change it asks for no new list, so a read never causes the next one; the invitations are read again', async () => {
        const { api, asked, refreshed } = page({ [INDEX]: list(invitation()) });
        await api.read(true);
        await api.read(false);
        expect(asked).toHaveLength(1);
        api.changed();
        await api.read(false);
        await vi.waitFor(() => expect([asked.length, refreshed.mock.calls.length]).toEqual([2, 1]));
    });
    it('read twice at once after one was taken back: neither shows it any more, whichever answers first', async () => {
        const answers: Record<string, Said | Promise<Said>> = { [INDEX]: list(invitation()), [`DELETE ${AT}/rel_9`]: { status: 200, body: { ok: true } } };
        const { api, asked } = page(answers);
        expect((await api.read(true)).invitations).toHaveLength(1);
        let tynn!: (said: Said) => void;
        answers[INDEX] = new Promise<Said>((answer) => { tynn = answer; });
        expect(await api.withdraw('rel_9')).toEqual({ ok: true });
        // The window hears of the change and reads; the button that was pressed reads too.
        const both = [api.read(false), api.read(false)].map(async (read) => (await read).invitations);
        expect(await Promise.all(both)).toEqual([[], []]);
        tynn(list());
        await new Promise((done) => setTimeout(done, 0));
        expect((await api.read(false)).invitations).toEqual([]);
        expect(asked.filter(([call]) => call === INDEX)).toHaveLength(2);
    });
    it('an answer from before a change never replaces the one from after it', async () => {
        const answers: Record<string, Said | Promise<Said>> = {};
        const { api } = page(answers);
        let before!: (said: Said) => void;
        answers[INDEX] = new Promise<Said>((answer) => { before = answer; });
        const first = api.read(true);
        await new Promise((done) => setTimeout(done, 0));
        answers[INDEX] = list();
        api.changed();
        const second = api.read(false);
        await new Promise((done) => setTimeout(done, 0));
        before(list(invitation()));
        await first;
        expect((await second).invitations).toEqual([]);
        expect((await api.read(false)).invitations).toEqual([]);
    });
    it('what is known here never waits for Tynn: it is shown at once, and the window is told once when Tynn has answered', async () => {
        const answers: Record<string, Said | Promise<Said>> = { [INDEX]: list() };
        const { api, asked, changed } = page(answers);
        await api.read(true);
        let tynn!: (said: Said) => void;
        answers[INDEX] = new Promise<Said>((answer) => { tynn = answer; });
        api.changed();
        const told = changed.mock.calls.length;
        expect(await api.read(false)).toMatchObject({ contacts: [{ id: 'rel_1' }], invitations: [] });
        expect(await api.read(false)).toMatchObject({ contacts: [{ id: 'rel_1' }], invitations: [] });
        expect(changed).toHaveBeenCalledTimes(told);
        tynn(list(invitation()));
        await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(told + 1));
        expect((await api.read(false)).invitations).toHaveLength(1);
        await new Promise((done) => setTimeout(done, 0));
        expect([changed.mock.calls.length, asked.length]).toEqual([told + 1, 2]);
    });
    it('Tynn not reached is asked once, not again and again, also when something changed meanwhile', async () => {
        const answers: Record<string, Said | Promise<Said>> = {};
        const { api, asked } = page(answers);
        answers[INDEX] = new Promise<Said>((answer) => { setTimeout(() => { api.changed(); answer('no-answer'); }, 5); });
        expect((await api.read(true)).trouble).toMatchObject({ kind: 'offline' });
        expect(asked).toHaveLength(1);
    });
    it('of the account only who is signed in, and where, changes the page: that a call failed or came through does not', async () => {
        const over = { signedIn: true };
        const { api, changed } = page({ [INDEX]: list() }, over);
        await api.read(true);
        const told = changed.mock.calls.length;
        api.accountChanged(); api.accountChanged();
        expect(changed).toHaveBeenCalledTimes(told);
        over.signedIn = false;
        api.accountChanged(); api.accountChanged();
        expect(changed).toHaveBeenCalledTimes(told + 1);
    });
    it('a list that was on its way when one was taken back does not bring it back, not even for a moment', async () => {
        const answers: Record<string, Said | Promise<Said>> = { [INDEX]: list(invitation()), [`DELETE ${AT}/rel_9`]: { status: 200, body: { ok: true } } };
        const { api } = page(answers);
        await api.read(true);
        let before!: (said: Said) => void, after!: (said: Said) => void;
        answers[INDEX] = new Promise<Said>((answer) => { before = answer; });
        api.changed();
        await api.read(false);
        await new Promise((done) => setTimeout(done, 0));
        answers[INDEX] = new Promise<Said>((answer) => { after = answer; });
        await api.withdraw('rel_9');
        before(list(invitation()));
        await new Promise((done) => setTimeout(done, 0));
        expect((await api.read(false)).invitations).toEqual([]);
        after(list());
        await new Promise((done) => setTimeout(done, 0));
        expect((await api.read(false)).invitations).toEqual([]);
    });
    it('signed out: the contacts stay, they need nobody signed in, and it says what does', async () => {
        const { api, asked } = page({}, { signedIn: false });
        const view = await api.read(true);
        expect(view.trouble).toEqual({ kind: 'signed-out' });
        expect(view.contacts).toHaveLength(1);
        expect(asked).toEqual([]);
    });
    it.each<[string, Said, object]>([
        ['not reached', 'no-answer', { kind: 'offline', why: 'Check your connection, then try again' }],
        ['an answer that is none', { status: 200, body: 'a page' }, { kind: 'offline', why: 'Tynn’s answer could not be read' }],
        ['a Tynn without contacts', { status: 404, body: { message: 'Not Found' } }, { kind: 'not-yet' }],
        ['a session that is over', { status: 401 }, { kind: 'signed-out' }],
    ])('%s: said, and what is known stays', async (_name, said, trouble) => {
        const view = await page({ [INDEX]: said }).api.read(true);
        expect(view.trouble).toEqual(trouble);
        expect(view.contacts).toHaveLength(1);
    });
    it('not known is not nobody', async () => {
        expect((await page({ [INDEX]: 'no-answer' }, { known: false }).api.read(true)).contacts).toBeNull();
        expect((await page({}, { registered: false, known: false }).api.read(true))).toMatchObject({ contacts: null, trouble: { kind: 'not-registered', why: 'its key could not be read' } });
    });
    it('a refusal of one read is gone with the next good one', async () => {
        const answers: Record<string, Said> = { [INDEX]: 'no-answer' }, { api } = page(answers);
        await api.read(true);
        answers[INDEX] = list();
        expect((await api.read(true)).trouble).toBeNull();
    });
});

describe('inviting', () => {
    const made: Record<string, Said> = { [`POST ${AT}`]: { status: 201, body: { invitation: invitation(), token: TOKEN } }, [INDEX]: list(invitation()) };
    it('who comes here: what they may use, and the agents of just that', async () => {
        const { api, asked } = page(made);
        const answer = await api.invite({ role: 'team', whole: false, workspaces: ['shop'], askEachVisit: true, agents: ['agent_2'] });
        expect(asked[0]).toEqual([`POST ${AT}`, { role: 'team', workspaces: ['shop'], ask_each_visit: true, agents: [{ id: 'agent_1', name: 'front-desk', workspace: 'shop' }] }]);
        expect(answer).toMatchObject({ ok: true, url: `${HOST}/contacts/invitation#${TOKEN}` });
    });
    it('the whole workstation is said, never left to be understood', async () => {
        const { api, asked } = page(made);
        await api.invite({ role: 'service', whole: true, workspaces: [], askEachVisit: false, agents: [] });
        expect(asked[0]![1]).toMatchObject({ role: 'service', whole: true, ask_each_visit: false, agents: [{ id: 'agent_1' }, { id: 'agent_2' }] });
        expect(asked[0]![1]).not.toHaveProperty('workspaces');
    });
    it('a Client: it asks for their whole workstation and says so, names only the agents that were picked, and none of the workspaces they are in', async () => {
        const { api, asked } = page(made);
        await api.invite({ role: 'client', whole: true, workspaces: [], askEachVisit: false, agents: ['agent_2'] });
        expect(asked[0]![1]).toEqual({ role: 'client', whole: true, agents: [{ id: 'agent_2', name: 'docs-writer', workspace: null }] });
    });
    it('a Client who is asked for nothing could give nothing: that is not sent', async () => {
        const { api, asked } = page(made);
        expect(await api.invite({ role: 'client', whole: false, workspaces: [], askEachVisit: false, agents: [] })).toMatchObject({ ok: false });
        expect(asked).toEqual([]);
    });
    it('a Client with no agent picked goes through, and says so', async () => {
        const { api, asked } = page(made);
        expect(await api.invite({ role: 'client', whole: true, workspaces: [], askEachVisit: false, agents: [] })).toMatchObject({ ok: true });
        expect(asked[0]![1]).toEqual({ role: 'client', whole: true, agents: [] });
    });
    it('nothing chosen is not asked of Tynn', async () => {
        const { api, asked } = page(made);
        expect(await api.invite({ role: 'service', whole: false, workspaces: [], askEachVisit: false, agents: [] })).toEqual({ ok: false, reason: 'Choose what they may use.' });
        expect(asked).toEqual([]);
    });
    it('Tynn’s refusal is said in its words, and no link without one', async () => {
        const refused = page({ [`POST ${AT}`]: { status: 429, body: { error: 'too_many_invitations', message: 'This workstation has 20 open invitations. Withdraw one first.' } } });
        expect(await refused.api.invite({ role: 'client', whole: true, workspaces: [], askEachVisit: false, agents: [] })).toEqual({ ok: false, reason: 'This workstation has 20 open invitations. Withdraw one first.' });
        const half = page({ [`POST ${AT}`]: { status: 201, body: { invitation: invitation() } } });
        expect(await half.api.invite({ role: 'client', whole: true, workspaces: [], askEachVisit: false, agents: [] })).toMatchObject({ ok: false });
    });
    it('is taken back', async () => {
        const { api, asked, changed } = page({ [`DELETE ${AT}/rel_9`]: { status: 200, body: { cut: true } } });
        expect(await api.withdraw('rel_9')).toEqual({ ok: true });
        expect(asked[0]![0]).toBe(`DELETE ${AT}/rel_9`);
        expect(changed).toHaveBeenCalled();
    });
});

describe('an invitation somebody sent', () => {
    const offer = { from: { name: 'Mara Lindqvist', workstation: 'Harbour PC' }, you_become: 'client', they_become: 'service', rights: { on: 'yours', capability: 'control', whole: true, workspaces: [], asked_each_visit: false }, agents: [{ id: 'agent_x', name: 'stock-keeper', workspace: null }], expires_at: '2027-01-05T10:00:00Z' };
    it.each([
        ['the link', `${HOST}/contacts/invitation#${TOKEN}`], ['the link in a sentence', `  Here it is: ${HOST}/contacts/invitation#${TOKEN} \n`], ['its secret alone', TOKEN],
    ])('is found in %s', (_name, typed) => { expect(invitationTokenOf(typed)).toBe(TOKEN); });
    it.each(['', 'https://tynn.example/contacts/invitation', `${TOKEN}x`, TOKEN.slice(1), 'a share link https://tynn.example/invites/accept/abc'])('is not found in %j', (typed) => { expect(invitationTokenOf(typed)).toBeNull(); });
    it('is read whole before it is answered, and the secret goes in the body, never in an address', async () => {
        const { api, asked } = page({ [`POST ${AT}/open`]: { status: 200, body: { invitation: offer } } });
        expect(await api.open(`${HOST}/contacts/invitation#${TOKEN}`)).toEqual({ ok: true, offer: { person: 'Mara Lindqvist', workstation: 'Harbour PC', youBecome: 'client', theyBecome: 'service', on: 'yours', control: true, whole: true, workspaces: [], askEachVisit: false, agents: [{ id: 'agent_x', name: 'stock-keeper', workspace: null }], expiresAt: '2027-01-05T10:00:00Z' } });
        expect(asked).toEqual([[`POST ${AT}/open`, { token: TOKEN }]]);
    });
    it.each([
        ['the address of the account', { email: 'mara@example.com' }, 'mara@example.com'], ['that nobody has confirmed it', { email: null }, null], ['nothing of it, as an older Tynn', {}, undefined],
    ])('who invites: Tynn says %s, and these three are told apart', async (_name, more, email) => {
        const said = await page({ [`POST ${AT}/open`]: { status: 200, body: { invitation: { ...offer, from: { ...offer.from, ...more } } } } }).api.open(TOKEN);
        expect(said).toMatchObject({ ok: true });
        expect((said as { offer: { email?: string | null } }).offer.email).toBe(email);
        expect('email' in (said as { offer: object }).offer).toBe('email' in more);
    });
    it('an address that is none is not passed over: the offer is not shown', async () => {
        for (const email of ['', 7, {}]) expect(await page({ [`POST ${AT}/open`]: { status: 200, body: { invitation: { ...offer, from: { ...offer.from, email } } } } }).api.open(TOKEN)).toMatchObject({ ok: false });
    });
    it('a right this Genie does not know is not passed over: the offer is not shown', async () => {
        for (const rights of [{ ...offer.rights, capability: 'everything' }, { ...offer.rights, on: 'elsewhere' }, null]) {
            expect(await page({ [`POST ${AT}/open`]: { status: 200, body: { invitation: { ...offer, rights } } } }).api.open(TOKEN)).toMatchObject({ ok: false });
        }
        expect(await page({ [`POST ${AT}/open`]: { status: 200, body: { invitation: { ...offer, they_become: 'king' } } } }).api.open(TOKEN)).toMatchObject({ ok: false });
    });
    it('whether the visited one is asked each time is read; not said is yes', async () => {
        for (const [asked_each_visit, askEachVisit] of [[true, true], [false, false], [undefined, true]]) {
            expect(await page({ [`POST ${AT}/open`]: { status: 200, body: { invitation: { ...offer, rights: { ...offer.rights, asked_each_visit } } } } }).api.open(TOKEN)).toMatchObject({ ok: true, offer: { askEachVisit } });
        }
    });
    it('what is no link is not asked of Tynn', async () => {
        const { api, asked } = page();
        expect(await api.open('hello')).toEqual({ ok: false, reason: 'That is not an invitation link. Paste the whole link you were sent.' });
        expect(asked).toEqual([]);
    });
    it('one that does not work says so in Tynn’s words; a Tynn without contacts says that', async () => {
        const words = 'This invitation does not work. Ask the person who sent it for a new one.';
        expect(await page({ [`POST ${AT}/open`]: { status: 404, body: { error: 'invitation_not_found', message: words } } }).api.open(TOKEN)).toEqual({ ok: false, reason: words });
        expect(await page().api.open(TOKEN)).toEqual({ ok: false, reason: NOT_YET });
    });
    const accepted: Record<string, Said> = { [`POST ${AT}/accept`]: { status: 201, body: { relationship: relationship() } }, [`POST ${AT}/decline`]: { status: 200, body: { declined: true } } };
    it('is accepted with what the person gives of their own workstation, and the agents of that', async () => {
        const { api, asked, refreshed } = page(accepted);
        expect(await api.accept({ link: TOKEN, on: 'yours', whole: false, workspaces: ['shop'], askEachVisit: false, agents: [] })).toEqual({ ok: true });
        expect(asked[0]).toEqual([`POST ${AT}/accept`, { token: TOKEN, workspaces: ['shop'], ask_each_visit: false, agents: [{ id: 'agent_1', name: 'front-desk', workspace: 'shop' }] }]);
        expect(refreshed).toHaveBeenCalled();
    });
    it('where they visit the other, they say what they take, and never whether the other is asked', async () => {
        const { api, asked } = page(accepted);
        await api.accept({ link: TOKEN, on: 'theirs', whole: true, workspaces: [], askEachVisit: true, agents: ['agent_1'] });
        expect(asked[0]![1]).toEqual({ token: TOKEN, whole: true, agents: [{ id: 'agent_1', name: 'front-desk', workspace: null }] });
    });
    it('nothing chosen is not accepted', async () => {
        const { api, asked } = page(accepted);
        expect(await api.accept({ link: TOKEN, on: 'yours', whole: false, workspaces: [], askEachVisit: false, agents: [] })).toEqual({ ok: false, reason: 'Choose what they may use.' });
        expect(asked).toEqual([]);
    });
    const yes = { link: TOKEN, on: 'yours' as const, whole: true, workspaces: [], askEachVisit: false, agents: [] };
    it('accepted again while the first answer is on its way: Tynn is asked once, and both presses hear that it worked', async () => {
        let tynn!: (said: Said) => void;
        const { api, asked } = page({ [`POST ${AT}/accept`]: new Promise<Said>((answer) => { tynn = answer; }) });
        const first = api.accept(yes), second = api.accept({ ...yes, link: `${HOST}/contacts/invitation#${TOKEN}` });
        const other = await api.accept({ ...yes, whole: false, workspaces: ['shop'] }), no = await api.decline(TOKEN);
        for (const said of [other, no]) expect(said).toEqual({ ok: false, reason: 'Your first answer to this invitation is still on its way. Wait for it, then look at your contacts.' });
        tynn({ status: 201, body: {} });
        expect(await Promise.all([first, second])).toEqual([{ ok: true }, { ok: true }]);
        expect(asked.filter(([call]) => call.startsWith('POST'))).toHaveLength(1);
    });
    it('after an answer that was lost, a refusal says that the first one may have arrived', async () => {
        const words = 'This invitation does not work. Ask the person who sent it for a new one.', gone: Said = { status: 404, body: { error: 'invitation_not_found', message: words } };
        const answers: Record<string, Said> = { [`POST ${AT}/accept`]: 'no-answer' }, { api } = page(answers);
        await api.accept(yes);
        answers[`POST ${AT}/accept`] = gone;
        expect(await api.accept(yes)).toEqual({ ok: false, reason: `${words} Your first answer may have arrived all the same: look at your contacts.` });
        expect(await page({ [`POST ${AT}/accept`]: gone }).api.accept(yes), 'CONTROL').toEqual({ ok: false, reason: words });
    });
    it('that Tynn took it is said soon, also while the list of contacts is slow', async () => {
        vi.useFakeTimers();
        try {
            const { api, refreshed } = page(accepted);
            refreshed.mockImplementation(() => new Promise(() => {}));
            const said = api.accept(yes);
            await vi.advanceTimersByTimeAsync(5_000);
            expect(await Promise.race([said, Promise.resolve('no answer yet')])).toEqual({ ok: true });
        } finally { vi.useRealTimers(); }
    });
    it('is declined', async () => {
        const { api, asked } = page(accepted);
        expect(await api.decline(TOKEN)).toEqual({ ok: true });
        expect(asked[0]).toEqual([`POST ${AT}/decline`, { token: TOKEN }]);
    });
});

describe('one relationship', () => {
    it('is asked each time or not, by what was pressed and nothing else', async () => {
        const { api, asked, refreshed } = page({ [`PATCH ${AT}/rel_1`]: { status: 200, body: { relationship: relationship() } } });
        expect(await api.change('rel_1', { askEachVisit: true })).toEqual({ ok: true });
        expect(await api.change('rel_1', { askEachVisit: false })).toEqual({ ok: true });
        expect(asked.map(([, body]) => body)).toEqual([{ ask_each_visit: true }, { ask_each_visit: false }]);
        expect(refreshed).toHaveBeenCalledTimes(2);
    });
    it('is cut here at once, and says when Tynn has not heard it yet', async () => {
        const { api, book, asked } = page({}, { signedIn: false });
        expect(await api.cut('rel_1')).toEqual({ ok: true, told: false });
        expect(book.cut).toHaveBeenCalledWith('rel_1');
        expect(asked).toEqual([]);
    });
    it('shows the agents that were picked', async () => {
        const { api, show } = page();
        await api.show('rel_1', ['agent_2'], ['agent_1']);
        expect(show).toHaveBeenCalledWith('rel_1', ['agent_2'], ['agent_1']);
    });
    it('while the agents here cannot be read, nobody is invited or accepted with none by mistake', async () => {
        const { api, asked } = page({}, { own: null });
        expect(await api.invite({ role: 'client', whole: true, workspaces: [], askEachVisit: false, agents: ['agent_1'] })).toMatchObject({ ok: false });
        expect(await api.accept({ link: TOKEN, on: 'yours', whole: true, workspaces: [], askEachVisit: false, agents: [] })).toMatchObject({ ok: false });
        expect(asked).toEqual([]);
    });
});

describe('who is answered', () => {
    const here: CallContext = { connectionId: 'c1', origin: 'local-window', profile: 'desktop', isOwner: true, workspaceId: null, readonly: false, label: 'here' };
    const args: Readonly<Record<string, unknown[]>> = { 'contacts.read': [true], 'contacts.invite': [{ role: 'client' }], 'contacts.open': [TOKEN], 'contacts.accept': [{ link: TOKEN, on: 'yours', whole: true }], 'contacts.decline': [TOKEN], 'contacts.withdraw': ['rel_9'], 'contacts.change': ['rel_1', { askEachVisit: true }], 'contacts.show': ['rel_1', [], []], 'contacts.cut': ['rel_1'] };
    it('this machine’s own window, and nobody else', async () => {
        const { api, asked, book } = page(), answers = contactsOwnAnswers(() => api);
        expect(Object.keys(args).sort()).toEqual([...CONTACTS_METHODS].sort());
        for (const method of CONTACTS_METHODS) {
            expect(capabilityOf(method), method).toBe('local');
            for (const context of [undefined, RESTRICTED_CALL_CONTEXT, ...(['remote-window', 'device', 'relay'] as const).map((origin): CallContext => ({ ...here, origin }))]) await expect(answers[method]!(args[method]!, context), `${method} ${context?.origin}`).rejects.toThrow(/own window/);
        }
        expect([asked.length, book.cut.mock.calls.length]).toEqual([0, 0]);
        for (const method of CONTACTS_METHODS) await expect(answers[method]!(args[method]!, here), method).resolves.toBeDefined();
    });
    it('what it cannot read is refused, never filled in', async () => {
        const { api, asked, book, show } = page(), answers = contactsOwnAnswers(() => api);
        for (const [method, bad] of [['contacts.invite', [{ role: 'king' }]], ['contacts.invite', [null]], ['contacts.accept', [{ link: TOKEN }]], ['contacts.change', ['rel_1', {}]], ['contacts.change', ['rel_1', { askEachVisit: 'yes' }]], ['contacts.change', ['rel_1', { control: true }]], ['contacts.change', ['rel_1', { control: false }]], ['contacts.change', ['rel_1', { askEachVisit: true, control: true }]], ['contacts.show', ['rel_1', [1], []]], ['contacts.show', ['rel_1', [], [1]]], ['contacts.show', ['rel_1', []]], ['contacts.cut', [null]], ['contacts.withdraw', ['']]] as const) {
            expect(await answers[method]!([...bad], here), `${method} ${JSON.stringify(bad)}`).toMatchObject({ ok: false });
        }
        expect([asked.length, book.cut.mock.calls.length, show.mock.calls.length]).toEqual([0, 0, 0]);
    });
    it('before it is ready it says so', async () => { await expect(contactsOwnAnswers(() => null)['contacts.read']!([], here)).rejects.toThrow(/starting/); });
});
