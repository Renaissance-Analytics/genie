import { shownAgents, type Contact, type ContactAgent, type OwnAgent } from '../core/contacts.js';
import { invitationsOf, invitationTokenOf, invitationUrl, isInvitedAs, offerOf, type AcceptInput, type ContactChange, type ContactsAnswer, type ContactsApi, type ContactsTrouble, type InviteInput, type OpenInvitation, type Reach, type Refusal } from '../core/contacts-page.js';
import { CONTACTS_METHODS, type CallContext, type ContactsMethod, type RemoteMethod } from '../core/remote-protocol.js';
import { TynnVersionMismatch } from '../core/tynn-api-version.js';
import { isTynnTooOld, tynnTooOld } from '../core/tynn-too-old.js';
import type { ContactBook, ContactResult } from './contact-book.js';
import { saysRemoved } from './tynn-network.js';
import { technical, theirsToDo, TYNN_FAILED, wrongProxyWords } from './tynn-unreached.js';
import { SIGNED_OUT } from './who-has-access.js';

/**
 * THE CONTACTS PAGE, ASKED OF TYNN BY GENIE-HOST (Tynn #1555). Making, accepting and changing a relationship is a person's act,
 * so it takes their sign-in; Tynn takes the machine from this Genie's pairing, and none of these calls names one. The list itself
 * and a cut are the workstation's own (contact-book.ts): they need nobody signed in, and a cut holds here before Tynn hears it.
 */
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
type Response = { readonly ok: boolean; readonly status: number; json(): Promise<unknown> };

export interface ContactsPagePorts {
    /** Settles once this host knows its account, or that it cannot open it. */
    readonly ready: () => Promise<unknown>;
    readonly account: () => { readonly host: () => string; readonly signedIn: () => boolean; readonly tooOld: () => string | null; readonly request: (path: string, init: { method: Method; body?: unknown }) => Promise<Response> } | null;
    readonly workstation: () => { readonly registered: true; readonly workstationId: string } | { readonly registered: false; readonly reason: string; readonly removed?: true | undefined; readonly unreached?: { readonly proxy: string | null } | undefined } | null;
    readonly machine: () => string;
    readonly contacts: () => { readonly book: Pick<ContactBook, 'known' | 'listed' | 'unsaved' | 'refresh' | 'cut'>; show(id: string, agents: readonly string[], off: readonly string[]): Promise<ContactResult> } | null;
    /** Every agent of this workstation, or null while that cannot be said for sure. */
    readonly agents: () => readonly OwnAgent[] | null;
    /** Something the page shows has changed. */
    readonly onChange: () => void;
    /** What broke, with its address and its code: a person reads only what they can do about it. */
    readonly log: (line: string) => void;
}

const AT = '/api/v1/this-workstation/relationships';
export const NOT_YET = 'This Tynn cannot do contacts yet.';
const NO_LINK = 'That is not an invitation link. Paste the whole link you were sent.';
const CHOOSE = 'Choose what they may use.';
const NO_AGENTS = 'Genie cannot read your agents right now. Nothing was sent. Try again in a moment.';
const STARTING = 'Genie is still starting; try again in a moment.';
const no = (reason: string): Refusal => ({ ok: false, reason });
/** What went wrong, to stand inside a sentence: without a full stop of its own. */
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error)).replace(/[.]+$/, '');
type Body = Record<string, unknown> | null;
/** `lost`: no answer came, so Tynn may have taken it. */
type Asked = { readonly ok: true; readonly body: Body } | (Refusal & { readonly trouble: ContactsTrouble | null; readonly lost?: true });
/** So long what was done waits for the list that shows it. */
const LIST_WAIT_MS = 3_000;
const ON_ITS_WAY = 'Your first answer to this invitation is still on its way. Wait for it, then look at your contacts.';
const MAY_HAVE_ARRIVED = 'Your first answer may have arrived all the same: look at your contacts.';

export function contactsPage(ports: ContactsPagePorts): ContactsApi & { changed(): void; /** Something about the account changed: only who is signed in, and where, is a change here. */ accountChanged(): void } {
    let invitations: readonly OpenInvitation[] = [];
    let trouble: ContactsTrouble | null = null;
    /** Something changed since the invitations were read: one may have been accepted. */
    let stale = true;
    /** Tynn was asked once, whatever came of it: until then nothing is known to show. */
    let readOnce = false;

    const ask = async (method: Method, path: string, body?: unknown): Promise<Asked> => {
        const failed = (reason: string, about: ContactsTrouble | null = null): Asked => ({ ok: false, reason, trouble: about });
        await ports.ready().catch(() => {});
        const account = ports.account();
        const old = account?.tooOld() ?? null;
        if (old !== null) return failed(old, { kind: 'offline', why: old, tooOld: true });
        if (!account || !account.signedIn()) return failed(SIGNED_OUT, { kind: 'signed-out' });
        const here = ports.workstation();
        if (here?.registered !== true) {
            if (here?.removed === true) return failed('This computer is not on Tynn any more.', { kind: 'removed' });
            const why = !here ? 'Genie has not finished adding it' : !here.unreached ? here.reason : here.unreached.proxy === null ? 'Tynn could not be reached. Genie tries again by itself' : wrongProxyWords(here.unreached.proxy);
            if (here?.unreached) ports.log(`contacts: this computer is not on Tynn yet: ${here.reason}`);
            return failed(`This computer is not on Tynn yet: ${why.replace(/[.]+$/, '')}.`, { kind: 'not-registered', why });
        }
        try {
            const res = await account.request(`${AT}${path}`, { method, ...(body === undefined ? {} : { body }) });
            if (res.status === 401 || res.status === 419) return failed(SIGNED_OUT, { kind: 'signed-out' });
            const read = await res.json().catch(() => null), answer = read !== null && typeof read === 'object' ? (read as Body) : null;
            const tooOld = tynnTooOld(res.status, answer);
            if (tooOld) return failed(tooOld.reason, { kind: 'offline', why: tooOld.reason, tooOld: true });
            if (saysRemoved(res.status, answer)) return failed('This computer is not on Tynn any more.', { kind: 'removed' });
            if (res.ok) return { ok: true, body: answer };
            // A refusal has a name; a 404 without one is a Tynn that does not know the call.
            if (res.status === 404 && typeof answer?.['error'] !== 'string') return path === '' || path.startsWith('/open') || path === '/accept' || path === '/decline' ? failed(NOT_YET, { kind: 'not-yet' }) : failed('This is no longer there.');
            const said = answer?.['message'];
            if (typeof said === 'string' && said.trim() !== '') return failed(said.trim());
            ports.log(`contacts: Tynn answered ${method} with HTTP ${res.status}`);
            return failed(TYNN_FAILED);
        } catch (error) {
            // Tynn may have taken it: only its answer is known to be lost. Not where it speaks another version: that does nothing.
            const versions = isTynnTooOld(error) || error instanceof TynnVersionMismatch, todo = theirsToDo(error), end = todo === null ? '' : ` ${todo}`;
            ports.log(`contacts: no answer from Tynn to ${method}: ${technical(error)}`);
            const reason = versions ? `Tynn could not be reached (${words(error)}). Nothing was changed.`
                : method === 'GET' || path === '/open' ? `Tynn could not be reached. Nothing was changed.${end}`
                    : path === '' ? `No answer came from Tynn, so there is no link to show. The invitation may stand all the same: if it is in the list, take it back there, then make another.${end}`
                        : `No answer came from Tynn. It may have been done all the same: look at your contacts, they are read again.${end}`;
            return { ...failed(reason, { kind: 'offline', why: todo ?? 'Check your connection, then try again', ...(isTynnTooOld(error) ? { tooOld: true as const } : {}) }), ...(versions ? {} : { lost: true as const }) };
        }
    };
    const readInvitations = async (): Promise<void> => {
        stale = false;
        const asked = await ask('GET', '');
        const list = asked.ok ? invitationsOf(asked.body) : null;
        if (list !== null) { if (!stale || !readOnce) invitations = list; trouble = null; return; }
        trouble = asked.ok ? { kind: 'offline', why: 'Tynn’s answer could not be read' } : asked.trouble ?? { kind: 'offline', why: asked.reason };
        if (trouble.kind !== 'offline') invitations = [];
    };
    let reading: Promise<void> | null = null;
    let following = false;
    /** One read at a time, so an older answer never replaces a newer one, and a change meanwhile is read after it; not when Tynn was not reached. */
    const upToDate = async (): Promise<void> => {
        while (reading !== null || stale) await (reading ??= readInvitations().finally(() => { reading = null; readOnce = true; if (trouble?.kind === 'offline') stale = false; }));
    };
    /** Read behind what is shown already; whoever shows it is told once it is here. */
    const follow = (): void => {
        if (following || (reading === null && !stale)) return;
        following = true;
        void upToDate().catch(() => {}).then(() => { following = false; ports.onChange(); });
    };
    const standing = (): string => { const a = ports.account(); return a ? JSON.stringify([a.host(), a.signedIn(), a.tooOld()]) : ''; };
    let stood: string | null = null;
    /** Done or refused, how it is now is shown after it. */
    const settle = async (asked: Promise<Asked>): Promise<ContactsAnswer> => {
        const answer = await asked;
        stale = true;
        // Not for longer: that it was done is known, and who pressed waits for just that.
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([ports.contacts()?.book.refresh(), new Promise((done) => { timer = setTimeout(done, LIST_WAIT_MS); })]);
        clearTimeout(timer);
        ports.onChange();
        return answer.ok ? { ok: true } : no(answer.reason);
    };
    /** The invitations being answered now, by their secret, which stays in this process. */
    const answering = new Map<string, { readonly said: string; readonly answer: Promise<ContactsAnswer> }>();
    /** Those whose answer never came. */
    const unheard = new Set<string>();
    /** An invitation is answered once: the same press again waits for the first one's answer. */
    const answerOnce = async (path: '/accept' | '/decline', token: string, input: unknown, body: object = {}): Promise<ContactsAnswer> => {
        const said = JSON.stringify([path, input]), before = answering.get(token);
        if (before) return before.said === said ? before.answer : no(ON_ITS_WAY);
        const answer = settle(ask('POST', path, { token, ...body }).then((asked) => {
            if (!asked.ok && asked.lost) unheard.add(token);
            else if (!asked.ok && unheard.has(token)) return { ...asked, reason: `${asked.reason} ${MAY_HAVE_ARRIVED}` };
            else unheard.delete(token);
            return asked;
        })).finally(() => { answering.delete(token); });
        answering.set(token, { said, answer });
        return answer;
    };
    const reachOf = ({ whole, workspaces }: Reach): { whole: true } | { workspaces: readonly string[] } | null => (whole ? { whole: true } : workspaces.length > 0 ? { workspaces } : null);
    /** What the other person is told of the agents here, before there is a contact to tell it of. */
    const agentsFor = (on: 'yours' | 'theirs', reach: Reach, picked: readonly string[]): ContactAgent[] | null => {
        const own = ports.agents();
        if (own === null) return null;
        const rights: Contact['rights'] = { on, control: false, whole: reach.whole, workspaces: reach.workspaces.map((id) => ({ id, name: id })) };
        return shownAgents({ rights, knocks: [], ours: on === 'theirs' ? own.filter((o) => picked.includes(o.id)) : [] }, own);
    };

    return {
        changed: () => { stale = true; ports.onChange(); },
        accountChanged: () => {
            const now = standing();
            if (now === stood) return;
            stood = now; stale = true; ports.onChange();
        },
        read: async (fresh) => {
            const contacts = ports.contacts();
            if (fresh) stale = true;
            // What is known here never waits for Tynn, except for its first answer and where it was asked for anew.
            if (fresh || !readOnce) await Promise.all([upToDate(), fresh ? contacts?.book.refresh() : undefined]);
            else follow();
            stood ??= standing();
            return {
                machine: ports.machine(), trouble, invitations,
                contacts: contacts?.book.known() ? contacts.book.listed() : null,
                unsaved: contacts?.book.unsaved() ?? [],
                agents: ports.agents()?.map((a) => ({ id: a.id, name: a.name, workspaceIds: a.ids })) ?? null,
            };
        },
        invite: async (input) => {
            const visitsHere = input.role !== 'client', reach = reachOf(input);
            if (reach === null) return no(CHOOSE);
            const agents = agentsFor(visitsHere ? 'yours' : 'theirs', input, input.agents);
            if (agents === null) return no(NO_AGENTS);
            const asked = await ask('POST', '', { role: input.role, ...reach, ...(visitsHere ? { ask_each_visit: input.askEachVisit } : {}), agents });
            stale = true;
            ports.onChange();
            if (!asked.ok) return no(asked.reason);
            const token = asked.body?.['token'], host = ports.account()?.host();
            return typeof token === 'string' && token !== '' && host !== undefined ? { ok: true, url: invitationUrl(host, token) } : no('Tynn answered without the link. Take the invitation back, then make another.');
        },
        withdraw: (id) => settle(ask('DELETE', `/${encodeURIComponent(id)}`).then((asked) => {
            if (asked.ok) invitations = invitations.filter((i) => i.id !== id);
            return asked;
        })),
        open: async (link) => {
            const token = invitationTokenOf(link);
            if (token === null) return no(NO_LINK);
            const asked = await ask('POST', '/open', { token });
            if (!asked.ok) return no(asked.reason);
            const offer = offerOf(asked.body?.['invitation']);
            return offer === null ? no('This Genie cannot read everything the invitation asks for, so it does not show it. Update Genie, then try again.') : { ok: true, offer };
        },
        accept: async (input) => {
            const token = invitationTokenOf(input.link), reach = reachOf(input);
            if (token === null) return no(NO_LINK);
            if (reach === null) return no(CHOOSE);
            const agents = agentsFor(input.on, input, input.agents);
            if (agents === null) return no(NO_AGENTS);
            return answerOnce('/accept', token, { ...input, link: null }, { ...reach, ...(input.on === 'yours' ? { ask_each_visit: input.askEachVisit } : {}), agents });
        },
        decline: async (link) => {
            const token = invitationTokenOf(link);
            return token === null ? no(NO_LINK) : answerOnce('/decline', token, null);
        },
        change: (id, change) => settle(ask('PATCH', `/${encodeURIComponent(id)}`, { ask_each_visit: change.askEachVisit })),
        show: async (id, agents, off) => {
            const said = await (ports.contacts()?.show(id, agents, off) ?? no(STARTING));
            return said.ok ? { ok: true } : no(said.reason);
        },
        cut: async (id) => (await ports.contacts()?.book.cut(id)) ?? no(STARTING),
    };
}

const NOT_HERE = 'The contacts of a workstation are seen and changed in its own window, or on Tynn.';
const UNREAD = no('Genie could not read what was asked.');
export const isContactsMethod = (method: string): method is ContactsMethod => (CONTACTS_METHODS as readonly string[]).includes(method);

const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const reach = (v: Record<string, unknown>): Reach => ({ whole: v['whole'] === true, workspaces: strings(v['workspaces']) ? v['workspaces'] : [] });
const picked = (v: Record<string, unknown>): string[] => (strings(v['agents']) ? v['agents'] : []);
const rowOf = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {});
function inviteOf(v: unknown): InviteInput | null {
    const i = rowOf(v);
    return isInvitedAs(i['role']) ? { role: i['role'], ...reach(i), askEachVisit: i['askEachVisit'] === true, agents: picked(i) } : null;
}
function acceptOf(v: unknown): AcceptInput | null {
    const i = rowOf(v), on = i['on'];
    return typeof i['link'] === 'string' && (on === 'yours' || on === 'theirs') ? { link: i['link'], on, ...reach(i), askEachVisit: i['askEachVisit'] === true, agents: picked(i) } : null;
}
function changeOf(v: unknown): ContactChange | null {
    const { askEachVisit, ...more } = rowOf(v);
    // Nothing else can be changed from here, and a call that asks for more is not done in part.
    return typeof askEachVisit === 'boolean' && Object.keys(more).length === 0 ? { askEachVisit } : null;
}

/** genie-host's answers for `contacts.*`. RemoteHost refuses them to all but this machine's own window (`local`); so does this. */
export function contactsOwnAnswers(port: () => ContactsApi | null): Partial<Record<RemoteMethod, (args: unknown[], context?: CallContext) => Promise<unknown>>> {
    const here = (perform: (api: ContactsApi, args: unknown[]) => Promise<unknown>) => async (args: unknown[], context?: CallContext) => {
        if (context?.origin !== 'local-window') throw new Error(NOT_HERE);
        const api = port();
        if (!api) throw new Error(STARTING);
        return perform(api, args);
    };
    const withText = (perform: (api: ContactsApi, text: string, more: unknown) => Promise<unknown>) => here(async (api, [arg, more]) => (typeof arg === 'string' && arg !== '' ? perform(api, arg, more) : UNREAD));
    return {
        'contacts.read': here((api, [fresh]) => api.read(fresh === true)),
        'contacts.invite': here(async (api, [arg]) => { const input = inviteOf(arg); return input ? api.invite(input) : UNREAD; }),
        'contacts.withdraw': withText((api, id) => api.withdraw(id)),
        'contacts.open': here(async (api, [link]) => (typeof link === 'string' ? api.open(link) : UNREAD)),
        'contacts.accept': here(async (api, [arg]) => { const input = acceptOf(arg); return input ? api.accept(input) : UNREAD; }),
        'contacts.decline': withText((api, link) => api.decline(link)),
        'contacts.change': withText(async (api, id, arg) => { const change = changeOf(arg); return change ? api.change(id, change) : UNREAD; }),
        'contacts.show': here(async (api, [id, agents, off]) => (typeof id === 'string' && id !== '' && strings(agents) && strings(off) ? api.show(id, agents, off) : UNREAD)),
        'contacts.cut': withText((api, id) => api.cut(id)),
    };
}
