// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { parseContacts, type Contact } from '../src/core/contacts.js';
import type { ContactsApi, ContactsView, Offer } from '../src/core/contacts-page.js';
import { Dashboard } from '../src/renderer/components/Dashboard.js';

/**
 * THE CONTACTS TAB OF THE DASHBOARD (Tynn #1555), after the pictures the owner picked: who this workstation is in contact with,
 * inviting somebody, answering an invitation, and one relationship. The names are made up.
 */
const mara: Contact = {
    id: 'rel_1', person: 'Mara Lindqvist', email: 'mara@example.com', workstationId: 'ws_2', workstation: 'Harbour PC', role: 'client', status: 'online',
    theirs: [{ id: 'agent_k', name: 'stock-keeper', workspace: 'stock' }, { id: 'agent_p', name: 'price-list', workspace: 'stock' }], ours: [{ id: 'agent_1', name: 'front-desk', workspace: null }],
    rights: { on: 'theirs', control: true, whole: true, workspaces: [] }, askedEachVisit: false, stands: true, paused: null, knocks: [],
};
const tobias: Contact = {
    ...mara, id: 'rel_2', person: 'Tobias Renner', email: 'tobias@example.com', workstation: 'Workshop laptop', role: 'service',
    theirs: [{ id: 'agent_s', name: 'site-care', workspace: null }], ours: [{ id: 'agent_1', name: 'front-desk', workspace: 'shop' }],
    rights: { on: 'yours', control: true, whole: false, workspaces: [{ id: 'shop', name: 'Shop front' }] },
};
const view = (over: Partial<ContactsView> = {}): ContactsView => ({
    machine: 'Studio PC', contacts: [mara, tobias], unsaved: [], invitations: [], trouble: null,
    agents: [{ id: 'agent_1', name: 'front-desk', workspaceIds: ['shop'] }, { id: 'agent_2', name: 'docs-writer', workspaceIds: ['docs'] }], ...over,
});
/** They ask to come here. */
const comesHere: Offer = { person: 'Tobias Renner', workstation: 'Workshop laptop', youBecome: 'client', theyBecome: 'service', on: 'yours', control: true, whole: true, workspaces: [], askEachVisit: false, agents: [], expiresAt: '2027-01-05T10:00:00Z' };
/** I may go there. */
const goThere: Offer = { ...comesHere, youBecome: 'service', theyBecome: 'client', on: 'theirs' };
const TOKEN = 'a1B2'.repeat(16), LINK = `https://tynn.example/contacts/invitation#${TOKEN}`;

let box: HTMLDivElement, root: Root;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.appendChild(box); root = createRoot(box); });
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });
const words = (at: Element | null = document.body): string => (at?.textContent ?? '').replace(/\s+/g, ' ');
const q = <T extends HTMLElement = HTMLButtonElement>(s: string): T | null => document.body.querySelector<T>(s);
const press = (s: string) => act(async () => { const at = q(s); if (!at) throw new Error(`there is no ${s}`); at.click(); });
const type = (s: string, value: string) => act(async () => {
    const at = q<HTMLInputElement>(s)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(at, value);
    at.dispatchEvent(new Event('input', { bubbles: true }));
});
/** The box or the dot with these words beside it. */
const choice = (label: string): HTMLInputElement => {
    const at = [...document.body.querySelectorAll('label')].find((l) => words(l).trim() === label);
    const input = at ? document.getElementById(at.htmlFor) : null;
    if (!input) throw new Error(`there is no choice called ${label}`);
    return input as HTMLInputElement;
};
const choose = (label: string) => act(async () => { choice(label).click(); });

type Api = { [K in keyof ContactsApi]: Mock<ContactsApi[K]> };
async function page(at: ContactsView | (() => ContactsView) = view(), over: Partial<ContactsApi> = {}, props: { agentOpen?: string | null; contacts?: boolean; empty?: boolean } = {}) {
    let changed = (): void => {};
    const api: Api = {
        read: vi.fn(async () => (typeof at === 'function' ? at() : at)), invite: vi.fn(async () => ({ ok: true as const, url: LINK })), withdraw: vi.fn(async () => ({ ok: true as const })),
        open: vi.fn(async () => ({ ok: true as const, offer: comesHere })), accept: vi.fn(async () => ({ ok: true as const })), decline: vi.fn(async () => ({ ok: true as const })),
        change: vi.fn(async () => ({ ok: true as const })), show: vi.fn(async () => ({ ok: true as const })), cut: vi.fn(async () => ({ ok: true as const, told: true })),
    };
    for (const [name, does] of Object.entries(over)) (api as unknown as Record<string, unknown>)[name] = vi.fn(does as () => unknown);
    const signIn = vi.fn(), addWorkspace = vi.fn();
    const bridge = { ...api, subscribe: (on: () => void) => { changed = on; return () => { changed = () => {}; }; } };
    const draw = (empty: boolean) => act(async () => {
        root.render(<Dashboard rows={[]} onAddWorkspace={addWorkspace} firstRun={<p data-first-steps="">First steps</p>} workspaces={empty ? [] : [{ id: 'shop', path: 'C:/shop', name: 'Shop front' }, { id: 'docs', path: 'C:/docs', name: 'Atlas docs' }]} onOpenAgent={() => {}} onAddAgent={undefined}
            contacts={props.contacts === false ? undefined : { api: bridge, agentOpen: props.agentOpen ?? null, onSignIn: signIn }} />);
    });
    await draw(props.empty === true);
    return { api, signIn, addWorkspace, draw, tell: () => act(async () => { changed(); }) };
}
const open = () => press('[data-dashboard-tab="contacts"]');

/** What a contact may do is agreed now and used later: said where it is agreed, and nothing is promised that this Genie cannot do. */
const LATER = 'Visits, and mail between your agents, begin to work with a later Genie.';
describe('what works with a later Genie', () => {
    const promises = (at: string) => { expect(at.split(LATER)).toHaveLength(2); expect(at).not.toMatch(/knock/i); };
    it.each(['Team Member', 'Service Member', 'Client'])('inviting a %s', async (role) => {
        await page(); await open(); await press('[data-action="contacts-invite"]');
        await choose(role);
        promises(words(q('[data-invite]')));
    });
    it.each<[string, Offer]>([['they come here', comesHere], ['I go there', goThere]])('an invitation, where %s', async (_, offer) => {
        await page(view(), { open: async () => ({ ok: true, offer }) }); await open(); await press('[data-action="contacts-answer"]');
        await type('[data-invitation-typed] input', LINK); await press('[data-action="contacts-open-invitation"]');
        promises(words(q('[data-invitation-offer]')));
    });
    it.each([['they come here', 'rel_2'], ['I go there', 'rel_1']])('a relationship, where %s', async (_, id) => {
        await page(); await open(); await press(`[data-contact="${id}"] [data-action="contacts-open"]`);
        promises(words(q(`[data-relationship="${id}"]`)));
    });
});

describe('the tab', () => {
    it('is on the Dashboard with how many there are, and not in a window without contacts of its own', async () => {
        await page();
        expect(words(q('[data-dashboard-tab="contacts"]'))).toBe('Contacts2');
        expect(q('[data-action="contacts-invite"]')).toBeNull();
        await page(view(), {}, { contacts: false });
        expect(q('[data-dashboard-tab="contacts"]')).toBeNull();
    });
    it('shows each with email, workstation, agents and role, and asks Tynn anew when it is opened', async () => {
        const { api } = await page();
        expect(api.read.mock.calls).toEqual([[false]]);
        await open();
        expect(api.read.mock.calls).toEqual([[false], [true]]);
        const rows = [...document.body.querySelectorAll('[data-contact]')];
        expect(rows.map((r) => r.getAttribute('data-contact'))).toEqual(['rel_1', 'rel_2']);
        for (const said of ['Mara Lindqvist', 'mara@example.com', 'Harbour PC', 'Client', 'stock-keeper', 'price-list']) expect(words(rows[0]!)).toContain(said);
        expect(words(rows[1]!)).toContain('Service Member');
    });
    it('offers no Knock, no Pause and no email invitation yet, and keeps no empty place for them', async () => {
        await page(); await open();
        expect(words()).not.toMatch(/Knock|Pause|by email/);
        const agents = [...document.body.querySelectorAll('[data-contact-agent]')];
        expect(agents).toHaveLength(3);
        for (const at of agents) { expect(at.querySelector('[data-place]')).toBeNull(); expect(at.className).not.toContain('grid'); }
    });
    it('an agent’s name uses the width there is, and goes on in the next line where that is not enough', async () => {
        await page(view({ contacts: [{ ...mara, theirs: [{ id: 'agent_k', name: 'answers-the-questions-of-new-customers', workspace: 'Workshop website and shop' }] }] })); await open();
        for (const what of ['[data-agent-called]', '[data-agent-at]']) {
            const at = q(`[data-contact-agent] ${what}`)!;
            expect(at.className).toContain('[overflow-wrap:anywhere]');
            expect(at.className).not.toContain('truncate');
        }
    });
    it('a contact whose cut was not saved says so in the list and on its page, and offers nothing there but to cut it again', async () => {
        const NOTE = 'Cut here, but not saved yet. Cut it again.';
        await page(view({ unsaved: ['rel_2'] })); await open();
        expect(words(q('[data-contact="rel_2"]'))).toContain(NOTE);
        expect(words(q('[data-contact="rel_1"]')), 'CONTROL').not.toContain(NOTE);
        await press('[data-contact="rel_2"] [data-action="contacts-open"]');
        expect(words(q('[data-relationship="rel_2"]'))).toContain(NOTE);
        expect(q('[data-ask-every-time] button')!.disabled).toBe(true);
        await press('[data-action="contacts-cut"]');
        expect(words(q('[data-relationship="rel_2"]'))).toContain(NOTE);
        expect(q('[data-action="contacts-cut-keep"]'), 'it is cut here already: nothing is left to keep').toBeNull();
        expect(q('[data-action="contacts-cut-confirm"]')).not.toBeNull();
        await press('[data-action="contacts-back"]'); await press('[data-contact="rel_1"] [data-action="contacts-open"]');
        expect(words(q('[data-relationship="rel_1"]')), 'CONTROL').not.toContain(NOTE);
        expect(choice('front-desk').disabled, 'CONTROL').toBe(false);
        await page(view({ unsaved: ['rel_1'] })); await open(); await press('[data-contact="rel_1"] [data-action="contacts-open"]');
        expect(choice('front-desk').disabled).toBe(true);
    });
    it('in the button that opens a contact stands only what a button may hold', async () => {
        await page(); await open();
        const head = q('[data-contact="rel_1"] [data-contact-head]')!;
        expect(words(head)).toContain('Mara Lindqvist');
        expect([...head.querySelectorAll('div, p, h1, h2, ul, li, section')].map((e) => e.outerHTML.slice(0, 80))).toEqual([]);
    });
    it('a connection that ended and a Knock nobody answered are said in words, with whom it was; the others say nothing', async () => {
        const knock = (over: Partial<Contact['knocks'][number]>): Contact['knocks'][number] => ({ id: 'k1', state: 'unreachable', sent: true, ours: mara.ours[0]!, theirs: mara.theirs[0]!, note: null, message: null, paused: null, at: '2026-12-30T10:00:00Z', ...over });
        const says = async (...knocks: Contact['knocks']) => { await page(view({ contacts: [{ ...mara, knocks }] })); await open(); return [...document.body.querySelectorAll('[data-contact-agent]')].map((e) => words(e.querySelector('[data-contact-over]'))); };
        expect(await says(knock({}))).toEqual(['Connection ended, not reachable for 12 hours. It was with front-desk.', '']);
        expect(await says(knock({ state: 'missed' }))).toEqual(['Not answered. front-desk knocked, and nobody answered in time.', '']);
        expect(await says(knock({ state: 'missed', sent: false }))).toEqual(['Not answered. It knocked on front-desk, and nobody here answered in time.', '']);
        expect(await says(knock({}), knock({ id: 'k2', state: 'connected' }))).toEqual(['', '']);
        // Words only: nothing to press, and no other person's words.
        expect(document.body.querySelectorAll('[data-contact-agent] button')).toHaveLength(0);
    });
    it('"12 hours" stands only where Tynn says that one: a connection a person ended is not in its answer any more, a cut one takes its contact along, and a state not known here says nothing', async () => {
        const agent = (id: string, name: string) => ({ id, name, workspace: null });
        const says = async (...knocks: unknown[]) => {
            const contacts = parseContacts({ relationships: [{ id: 'rel_1', contact: { role: 'client', name: 'Mara Lindqvist', email: 'mara@example.com', workstation_id: 'ws_2', workstation: 'Harbour PC', agents: [agent('agent_k', 'stock-keeper')], status: 'online' }, agents: [agent('agent_1', 'front-desk')], rights: {}, stands: true, paused: null, knocks }] });
            await page(view({ contacts })); await open();
            return words(q('[data-contact-agent="agent_k"]'));
        };
        const knock = (state: string) => ({ id: 'k1', state, sent: true, agent: agent('agent_1', 'front-desk'), their_agent: agent('agent_k', 'stock-keeper'), note: null, message: null, paused: null, at: '2026-12-30T10:00:00Z' });
        expect(await says(knock('unreachable'))).toBe('stock-keeperConnection ended, not reachable for 12 hours. It was with front-desk.');
        expect(await says()).toBe('stock-keeper');
        expect(await says(knock('ended'))).toBe('stock-keeper');
        await page(view({ contacts: parseContacts({ relationships: [] }) })); await open();
        expect(words()).not.toContain('Connection ended');
        expect(q('[data-contact]')).toBeNull();
    });
    it('the whole head of a contact opens it, not only the arrow; its agents do not', async () => {
        await page(); await open();
        await act(async () => { q('[data-contact="rel_2"] [title="tobias@example.com"]')!.click(); });
        expect(q('[data-relationship="rel_2"]')).not.toBeNull();
        await press('[data-action="contacts-back"]');
        await act(async () => { q('[data-contact="rel_2"] [data-role]')!.click(); });
        expect(q('[data-relationship="rel_2"]')).not.toBeNull();
        await press('[data-action="contacts-back"]');
        await act(async () => { q('[data-contact="rel_2"] [data-contact-agent]')!.click(); });
        expect(q('[data-relationship]')).toBeNull();
    });
    it('what may be cut short in the list says itself whole under the mouse', async () => {
        await page(); await open();
        const cut = [...document.body.querySelectorAll('[data-contact] .truncate')];
        expect(cut.length).toBe(6);
        for (const e of cut) expect(e.getAttribute('title')).toBe(e.textContent);
    });
    it('the list scrolls by itself under the header and the tabs, and is where it was when the person comes back from a contact', async () => {
        await page(); await open();
        const list = () => q<HTMLDivElement>('[data-contacts]')!;
        expect(list().className.split(' ')).toEqual(expect.arrayContaining(['min-h-0', 'flex-1', 'overflow-y-auto']));
        expect(q('[data-surface="dashboard"]')!.className.split(' ')).toContain('h-full');
        await act(async () => { list().scrollTop = 420; list().dispatchEvent(new Event('scroll')); });
        await press('[data-contact="rel_2"] [data-action="contacts-open"]');
        expect(q('[data-contacts]')).toBeNull();
        await press('[data-action="contacts-back"]');
        expect(list().scrollTop).toBe(420);
    });
    it('a change told by the machine is read, without asking Tynn again', async () => {
        let now = view(); const { api, tell } = await page(() => now);
        await open(); now = view({ contacts: [tobias] });
        await tell();
        expect(api.read).toHaveBeenLastCalledWith(false);
        expect(q('[data-contact="rel_1"]')).toBeNull();
    });
    it('nobody yet says how it starts; not known is not nobody', async () => {
        await page(view({ contacts: [] })); await open();
        expect(words()).toContain('No contacts yet');
        await page(view({ contacts: null, trouble: { kind: 'offline', why: 'the network is not there' } }));
        await press('[data-action="contacts-try-again"]');
        expect(words()).not.toContain('No contacts yet');
        expect(words()).toContain('Tynn could not be reached');
    });
    it('signed out it says so and offers the sign-in; the contacts stay, and nothing that needs Tynn can be pressed', async () => {
        const { signIn } = await page(view({ trouble: { kind: 'signed-out' } })); await open();
        await press('[data-action="contacts-sign-in"]');
        expect(signIn).toHaveBeenCalledTimes(1);
        expect(q('[data-contact="rel_1"]')).not.toBeNull();
        expect([q('[data-action="contacts-invite"]')!.disabled, q('[data-action="contacts-answer"]')!.disabled]).toEqual([true, true]);
    });
    it.each([
        [{ kind: 'not-yet' as const }, 'cannot do contacts yet'], [{ kind: 'removed' as const }, 'This computer is not on Tynn'], [{ kind: 'not-registered' as const, why: 'its key could not be read' }, 'its key could not be read'],
    ])('%o is said', async (trouble, said) => { await page(view({ trouble })); await open(); expect(words()).toContain(said); });
    it('an invitation that waits is listed, and taken back', async () => {
        const { api } = await page(view({ invitations: [{ id: 'rel_9', role: 'team', whole: false, workspaces: [{ id: 'shop', name: 'Shop front' }], expiresAt: '2027-01-05T10:00:00Z' }] })); await open();
        expect(words(q('[data-invitation="rel_9"]'))).toMatch(/Team Member.*Shop front.*, until .*5/);
        await press('[data-action="contacts-withdraw"]');
        expect(api.withdraw).toHaveBeenCalledWith('rel_9');
        expect(words()).toContain('The invitation is taken back');
    });
});

describe('inviting somebody', () => {
    const start = async (props: { agentOpen?: string | null } = {}, over: Partial<ContactsApi> = {}) => { const p = await page(view(), over, props); await open(); await press('[data-action="contacts-invite"]'); return p; };
    it('a Service Member, for the workspaces that are ticked; the link is shown once, with who sends it', async () => {
        const { api } = await start({ agentOpen: 'agent_1' });
        expect([choice('Service Member').checked, choice('Only these workspaces').checked, choice('Shop front').checked, choice('Atlas docs').checked]).toEqual([true, true, true, false]);
        expect(words()).toContain('You send it yourself');
        await press('[data-action="contacts-make-link"]');
        expect(api.invite).toHaveBeenCalledWith({ role: 'service', whole: false, workspaces: ['shop'], askEachVisit: false, agents: [] });
        expect(words(q('[data-invitation-link]'))).toContain(LINK);
        expect(q('[data-action="contacts-copy-link"]')).not.toBeNull();
    });
    it('with nothing ticked there is no link to make, and it says what is missing', async () => {
        await start();
        expect(q('[data-action="contacts-make-link"]')!.disabled).toBe(true);
        expect(words()).toContain('Tick at least one workspace');
        await choose('The whole of Studio PC');
        expect(q('[data-action="contacts-make-link"]')!.disabled).toBe(false);
    });
    it('"Ask me every time" is off at first, and goes with it', async () => {
        const { api } = await start({ agentOpen: 'agent_1' });
        await choose('Team Member');
        await press('[data-ask-every-time] button');
        await press('[data-action="contacts-make-link"]');
        expect(api.invite).toHaveBeenCalledWith({ role: 'team', whole: false, workspaces: ['shop'], askEachVisit: true, agents: [] });
    });
    it('a Client: the agents they can write to, the one that is open already picked; nothing about what they may use here', async () => {
        const { api } = await start({ agentOpen: 'agent_1' });
        await choose('Client');
        expect(words()).toContain('Agents they can write to');
        expect(words()).not.toContain('What they may use');
        expect([choice('front-desk').checked, choice('docs-writer').checked]).toEqual([true, false]);
        await choose('docs-writer');
        await press('[data-action="contacts-make-link"]');
        expect(api.invite).toHaveBeenCalledWith({ role: 'client', whole: true, workspaces: [], askEachVisit: false, agents: ['agent_1', 'agent_2'] });
    });
    it('the picked agent can be taken off: they see none, it says so and still goes through', async () => {
        const { api } = await start({ agentOpen: 'agent_1' });
        await choose('Client'); await choose('front-desk');
        expect(words()).toContain('They see none of your agents');
        await press('[data-action="contacts-make-link"]');
        expect(api.invite).toHaveBeenCalledWith({ role: 'client', whole: true, workspaces: [], askEachVisit: false, agents: [] });
    });
    const escape = () => act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    /** The dark around a dialog. */
    const outside = () => act(async () => { q('[data-react-fancy-modal]')!.parentElement!.querySelector<HTMLElement>(':scope > [aria-hidden="true"]')!.click(); });
    const KEEP = 'It is shown this once. Copy it first, or press Done if you do not need it.';
    it.each<[string, () => Promise<void>]>([['Escape', escape], ['a click outside', outside], ['the cross', () => press('[data-react-fancy-modal-close]')]])('the link that is shown once is not lost to %s: it stays, and it is said why', async (_name, does) => {
        await start({ agentOpen: 'agent_1' });
        await press('[data-action="contacts-make-link"]');
        expect(words(q('[data-invitation-link]'))).not.toContain(KEEP);
        await does();
        expect(words(q('[data-invitation-link]'))).toContain(LINK);
        expect(words(q('[data-invitation-link]'))).toContain(KEEP);
        await press('[data-action="contacts-invite-close"]');
        expect(q('[data-invitation-link]')).toBeNull();
    });
    it.each<[string, () => Promise<void>]>([['Escape', escape], ['a click outside', outside]])('CONTROL: %s closes it before there is a link, and once it was copied', async (_name, does) => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } });
        await start({ agentOpen: 'agent_1' });
        await does();
        expect(q('[data-invite]')).toBeNull();
        await press('[data-action="contacts-invite"]'); await press('[data-action="contacts-make-link"]'); await press('[data-action="contacts-copy-link"]');
        await does();
        expect(q('[data-invitation-link]')).toBeNull();
    });
    it('closed while the link was being made: it says that the invitation stands without it', async () => {
        let answer!: (said: { ok: true; url: string }) => void;
        await start({ agentOpen: 'agent_1' }, { invite: () => new Promise((r) => { answer = r; }) });
        await press('[data-action="contacts-make-link"]'); await press('[data-action="contacts-invite-close"]');
        await act(async () => { answer({ ok: true, url: LINK }); });
        expect(words()).toContain('The invitation was made, but you closed it before its link was there. Take it back in the list, then make another.');
        expect(words()).not.toContain(LINK);
    });
    it('the link is for who was chosen when it was made', async () => {
        let answer!: (said: { ok: true; url: string }) => void;
        await start({ agentOpen: 'agent_1' }, { invite: () => new Promise((r) => { answer = r; }) });
        await press('[data-action="contacts-make-link"]'); await choose('Client');
        await act(async () => { answer({ ok: true, url: LINK }); });
        expect(words(q('[data-invitation-link]'))).toContain('who is to be your Service Member');
    });
    it('a refusal is said, and what was chosen stays', async () => {
        await start({ agentOpen: 'agent_1' }, { invite: async () => ({ ok: false, reason: 'This workstation has 20 open invitations. Withdraw one first.' }) });
        await press('[data-action="contacts-make-link"]');
        expect(words()).toContain('This workstation has 20 open invitations');
        expect(choice('Shop front').checked).toBe(true);
        // Another time it is opened, nothing was asked yet.
        await press('[data-action="contacts-invite-close"]'); await press('[data-action="contacts-invite"]');
        expect(q('[data-action="contacts-make-link"]')).not.toBeNull();
        expect(words()).not.toContain('This workstation has 20 open invitations');
    });
    it('opened again while the link is still being made: it is still at it, and why not is said there', async () => {
        let answer!: (said: { ok: false; reason: string }) => void;
        await start({ agentOpen: 'agent_1' }, { invite: () => new Promise((r) => { answer = r; }) });
        await press('[data-action="contacts-make-link"]'); await press('[data-action="contacts-invite-close"]'); await press('[data-action="contacts-invite"]');
        expect(q('[data-action="contacts-make-link"]')!.disabled).toBe(true);
        await act(async () => { answer({ ok: false, reason: 'This workstation has 20 open invitations. Withdraw one first.' }); });
        expect(words()).toContain('This workstation has 20 open invitations');
    });
});

describe('"I have an invitation"', () => {
    const start = async (offer: Offer = comesHere, over: Partial<ContactsApi> = {}, agentOpen: string | null = 'agent_1') => {
        const p = await page(view(), { open: async () => ({ ok: true, offer }), ...over }, { agentOpen });
        await open(); await press('[data-action="contacts-answer"]'); await type('[data-invitation-typed] input', LINK); await press('[data-action="contacts-open-invitation"]');
        return p;
    };
    it('takes the link; one that does not work is one plain line on the same panel, and the text stays', async () => {
        const reason = 'This invitation does not work. Ask the person who sent it for a new one.';
        const { api } = await start(comesHere, { open: async () => ({ ok: false, reason }) });
        expect(api.open).toHaveBeenCalledWith(LINK);
        expect(words(q('[data-invitation-typed]'))).toContain(reason);
        expect(q<HTMLInputElement>('[data-invitation-typed] input')!.value).toBe(LINK);
    });
    it('what is accepted or declined is the invitation that was opened, also when the field changed while it was being read', async () => {
        const other = `https://tynn.example/contacts/invitation#${'c3D4'.repeat(16)}`;
        for (const [does, press1] of [['accept', '[data-action="contacts-accept"]'], ['decline', '[data-action="contacts-decline"]']] as const) {
            let answer!: (said: { ok: true; offer: Offer }) => void;
            const { api } = await page(view(), { open: () => new Promise((r) => { answer = r; }) }, { agentOpen: 'agent_1' });
            await open();
            await press('[data-action="contacts-answer"]');
            await type('[data-invitation-typed] input', LINK);
            await press('[data-action="contacts-open-invitation"]');
            await type('[data-invitation-typed] input', other);
            await act(async () => { answer({ ok: true, offer: comesHere }); });
            expect(words(q('[data-invitation-offer]'))).toContain('Tobias Renner invites you');
            await press(press1);
            expect(api.open.mock.calls).toEqual([[LINK]]);
            if (does === 'accept') expect(api.accept).toHaveBeenCalledWith(expect.objectContaining({ link: LINK }));
            else expect(api.decline).toHaveBeenCalledWith(LINK);
        }
    });
    it('has a title, which names it to who cannot see it, and can be left for later', async () => {
        const { api } = await start();
        const dialog = q('[data-invitation-offer]')!.closest('[role="dialog"]')!;
        expect(words(document.getElementById(dialog.getAttribute('aria-labelledby') ?? ''))).toBe('You are invited');
        expect(words(q('[data-action="contacts-not-now"]'))).toBe('Not now');
        await press('[data-action="contacts-not-now"]');
        expect(q('[data-invitation-offer]')).toBeNull();
        expect([api.accept.mock.calls.length, api.decline.mock.calls.length]).toEqual([0, 0]);
    });
    it.each<[string, Partial<Offer>, string]>([
        ['their address', { email: 'tobias@example.com' }, 'tobias@example.com'],
        ['that it is not confirmed', { email: null }, 'Their email address is not confirmed. Ask them whether they sent you this before you accept.'],
        ['that this Tynn does not say it, which is not the same', {}, 'Tynn does not say their email address yet. Ask them whether they sent you this before you accept.'],
    ])('who invites: %s, above every right and before Accept', async (_name, more, line) => {
        await start({ ...comesHere, ...more });
        const said = words(q('[data-invitation-offer]'));
        expect(words(q('[data-invitation-from]'))).toBe(line);
        expect(said.indexOf(line)).toBeLessThan(said.indexOf('If you accept'));
        if (more.email !== null) expect(said).not.toContain('not confirmed');
    });
    describe('an answer that comes late', () => {
        /** The first invitation is being accepted or declined, and its panel was left; another one is opened. */
        const late = async (does: 'accept' | 'decline', next: 'answer' | 'invite') => {
            const answers: Array<(said: { ok: true } | { ok: false; reason: string }) => void> = [];
            const p = await page(view(), { open: async (link) => ({ ok: true, offer: link === LINK ? comesHere : goThere }), [does]: () => new Promise((r) => { answers.push(r); }) }, { agentOpen: 'agent_1' });
            await open(); await press('[data-action="contacts-answer"]'); await type('[data-invitation-typed] input', LINK); await press('[data-action="contacts-open-invitation"]');
            await press(`[data-action="contacts-${does}"]`);
            await press('[data-react-fancy-modal-close]');
            expect(q('[data-invitation-offer]')).toBeNull();
            if (next === 'invite') { await press('[data-action="contacts-invite"]'); await press('[data-action="contacts-make-link"]'); }
            else { await press('[data-action="contacts-answer"]'); await type('[data-invitation-typed] input', `https://tynn.example/contacts/invitation#${'c3D4'.repeat(16)}`); await press('[data-action="contacts-open-invitation"]'); }
            return { ...p, answer: (said: { ok: true } | { ok: false; reason: string }) => act(async () => { answers[0]!(said); }) };
        };
        it.each(['accept', 'decline'] as const)('%s: the link that is shown once stays on the screen', async (does) => {
            const { answer } = await late(does, 'invite');
            expect(words(q('[data-invitation-link]'))).toContain(LINK);
            await answer({ ok: true });
            expect(words(q('[data-invitation-link]'))).toContain(LINK);
            expect(words()).toContain(does === 'accept' ? 'Tobias Renner is your contact now' : 'Declined');
        });
        it.each(['accept', 'decline'] as const)('%s: the next invitation stays open, is not busy with it, and its refusal is not said there', async (does) => {
            const { answer } = await late(does, 'answer');
            const button = () => q(`[data-action="contacts-${does}"]`)!;
            expect([button().disabled, button().getAttribute('aria-busy')]).toEqual([false, null]);
            const reason = 'These two workstations already have a relationship.';
            await answer({ ok: false, reason });
            expect(q('[data-invitation-offer]')).not.toBeNull();
            expect(q(`[data-action-refused="contacts.${does}"]`)).toBeNull();
            // Said all the same, with whose it was.
            expect(words()).toContain(`The invitation of Tobias Renner: ${reason}`);
        });
        it('being looked at: the next one is not busy with it, and a refusal is said of the link it is about', async () => {
            const answers: Array<(said: { ok: false; reason: string }) => void> = [], reason = 'This invitation does not work.';
            await page(view(), { open: () => new Promise((r) => { answers.push(r); }) });
            await open(); await press('[data-action="contacts-answer"]'); await type('[data-invitation-typed] input', LINK); await press('[data-action="contacts-open-invitation"]');
            expect(q('[data-action="contacts-open-invitation"]')!.disabled).toBe(true);
            await type('[data-invitation-typed] input', 'c3D4'.repeat(16));
            expect(q('[data-action="contacts-open-invitation"]')!.disabled).toBe(false);
            await act(async () => { answers[0]!({ ok: false, reason }); });
            expect(words(q('[data-invitation-typed]'))).not.toContain(reason);
            await press('[data-action="contacts-open-invitation"]');
            await act(async () => { answers[1]!({ ok: false, reason }); });
            expect(words(q('[data-invitation-typed]')), 'CONTROL').toContain(reason);
        });
    });
    it('no part of the secret of an invitation is in the page once it is opened', async () => {
        await start(comesHere, { accept: async () => ({ ok: false, reason: 'No.' }) });
        await press('[data-action="contacts-accept"]');
        expect(document.documentElement.outerHTML).not.toContain(TOKEN);
    });
    it('says first who invites and as what, then every right, then what is given, all before Accept', async () => {
        await start();
        const said = words(q('[data-invitation-offer]'));
        const at = ['Tobias Renner invites you to be their Client', 'Tobias becomes your Service Member. From Workshop laptop.', 'If you accept, Tobias can, on Studio PC:', 'open and change what you tick below', 'start and stop agents and terminals there', 'without asking you each time', 'see your agents there', 'Not allowed: see who else has access, lock or remove Studio PC, or add account keys', 'Visits, and mail between your agents, begin to work with a later Genie.', 'Tobias asks for the whole workstation. You can give less.', 'The whole of Studio PC', 'Ask me every time'].map((w) => said.indexOf(w));
        expect(at).not.toContain(-1);
        expect(at).toEqual([...at].sort((a, b) => a - b));
    });
    it('gives what is ticked and no more', async () => {
        const { api } = await start();
        await press('[data-action="contacts-accept"]');
        expect(api.accept).toHaveBeenCalledWith({ link: LINK, on: 'yours', whole: false, workspaces: ['shop'], askEachVisit: false, agents: [] });
        expect(words()).toContain('Tobias Renner is your contact now');
        expect(q('[data-invitation-offer]')).toBeNull();
    });
    it('the line about being asked follows the switch', async () => {
        const { api } = await start();
        await press('[data-ask-every-time] button');
        expect(words(q('[data-invitation-offer]'))).not.toContain('without asking you each time');
        await press('[data-action="contacts-accept"]');
        expect(api.accept).toHaveBeenCalledWith(expect.objectContaining({ askEachVisit: true }));
    });
    it('who only looks is not said to change anything', async () => {
        await start({ ...comesHere, control: false });
        const said = words(q('[data-invitation-offer]'));
        expect(said).toContain('look at what you tick below');
        expect(said).toContain('Not allowed: change anything there, see who else has access');
        expect(said).not.toMatch(/open and change|start and stop/);
    });
    it.each<[string, Offer]>([
        ['my Service Member', comesHere], ['my Team Member', { ...comesHere, control: false }], ['me, where I go', goThere], ['me, where I only look', { ...goThere, control: false }],
    ])('what is not allowed is said once, the same to eye and ear: %s', async (_, offer) => {
        await start(offer);
        const rows = [...document.querySelectorAll('[data-invitation-offer] li')], crossed = rows.filter((r) => words(r).startsWith('Not allowed: '));
        expect(crossed).toHaveLength(1);
        // The cross stands for the word, and the word is there for who does not see the cross; after it no second "not".
        expect(crossed[0]!.querySelector('.sr-only')?.textContent).toBe('Not allowed: ');
        expect(words(crossed[0]!).replace('Not allowed: ', '')).toMatch(/^(see who else has access|change anything there)/);
        expect(rows.map((r) => words(r).replace('Not allowed: ', '')).filter((w) => /\bnot\b/i.test(w))).toEqual([]);
    });
    it('where I go there: what I can do, as offered, and which of my agents they can write to', async () => {
        const { api } = await start({ ...goThere, whole: false, workspaces: [{ id: 'w9', name: 'Workshop site' }] });
        const said = words(q('[data-invitation-offer]'));
        expect(said).toContain('Tobias Renner invites you to be their Service Member');
        expect(said).toContain('If you accept, you can, on Workshop laptop:');
        expect(said).toContain('open and change Workshop site');
        expect(said).toContain('Agents they can write to');
        expect(q('[data-ask-every-time]')).toBeNull();
        await press('[data-action="contacts-accept"]');
        expect(api.accept).toHaveBeenCalledWith({ link: LINK, on: 'theirs', whole: false, workspaces: ['w9'], askEachVisit: false, agents: ['agent_1'] });
    });
    it('one that asks each time says so to who will be asked for', async () => {
        await start({ ...goThere, askEachVisit: true });
        expect(words(q('[data-invitation-offer]'))).toContain('come in when Tobias allows it, each time');
    });
    it('is declined, and says so; a refusal keeps it open', async () => {
        const { api } = await start();
        await press('[data-action="contacts-decline"]');
        expect(api.decline).toHaveBeenCalledWith(LINK);
        expect(words()).toContain('Declined');
        expect(q('[data-invitation-offer]')).toBeNull();
        await start(comesHere, { accept: async () => ({ ok: false, reason: 'These two workstations already have a relationship.' }) });
        await press('[data-action="contacts-accept"]');
        expect(words()).toContain('already have a relationship');
        expect(q('[data-invitation-offer]')).not.toBeNull();
    });
});

describe('no agent to choose, with a workspace here', () => {
    const lines = async (agents: ContactsView['agents'], offer: Offer) => {
        await page(view({ agents }), { open: async () => ({ ok: true, offer }) });
        await open(); await press('[data-action="contacts-answer"]'); await type('[data-invitation-typed] input', LINK); await press('[data-action="contacts-open-invitation"]');
        expect(q('[data-action="contacts-add-workspace"]')).toBeNull();
        return words(q('[data-agents-none]'));
    };
    it.each([['I go there', goThere], ['they come here', comesHere]])('they cannot be read: it says so, and not that there are none (%s)', async (_name, offer) => {
        expect(await lines(null, offer)).toBe('Genie cannot read your agents right now. Try again in a moment.');
    });
    it.each([['I go there', goThere], ['they come here', comesHere]])('there is none that takes mail: it does not say that there is no agent (%s)', async (_name, offer) => {
        expect(await lines([], offer)).toBe('No agent here can be written to, so they see none of your agents.');
    });
    it('on the page of one contact the same', async () => {
        await page(view({ agents: null }));
        await open(); await press('[data-contact="rel_1"] [data-action="contacts-open"]');
        expect(words(q('[data-agents-they-write-to]'))).toContain('Genie cannot read your agents right now');
    });
});

describe('somebody new, with no workspace yet', () => {
    const NEW = view({ contacts: [], agents: [] });
    const offered = async (offer: Offer) => {
        const p = await page(NEW, { open: async () => ({ ok: true, offer }) }, { empty: true });
        await open(); await press('[data-action="contacts-answer"]'); await type('[data-invitation-typed] input', LINK); await press('[data-action="contacts-open-invitation"]');
        return p;
    };
    it('has the tab beside the first steps, which stay where they are', async () => {
        await page(NEW, {}, { empty: true });
        expect(document.body.querySelectorAll('[data-first-steps]')).toHaveLength(1);
        expect(q('[data-dashboard="first-run"]')).toBeNull();
        expect(q('[data-dashboard-filter]')).toBeNull();
        await open();
        expect(q('[data-first-steps]')).toBeNull();
        expect(q('[data-action="contacts-answer"]')!.disabled).toBe(false);
    });
    it('without contacts of its own it is the first run alone', async () => {
        await page(NEW, {}, { empty: true, contacts: false });
        expect(q('[data-dashboard="first-run"]')).not.toBeNull();
        expect(q('[data-dashboard-tab]')).toBeNull();
    });
    it('accepts without an agent: one line says that they see none, with a button that adds a workspace', async () => {
        const { api, addWorkspace } = await offered(goThere);
        expect(words(q('[data-agents-none]'))).toBe('You have no agents yet, so they see none of your agents. You can add them later.');
        await press('[data-action="contacts-add-workspace"]');
        expect(addWorkspace).toHaveBeenCalledTimes(1);
        expect(q('[data-invitation-offer]')).not.toBeNull();
        await press('[data-action="contacts-accept"]');
        expect(api.accept).toHaveBeenCalledWith({ link: LINK, on: 'theirs', whole: true, workspaces: [], askEachVisit: false, agents: [] });
    });
    it('who comes here gets the whole workstation only when the person picks that themselves', async () => {
        const { api } = await offered(comesHere);
        expect(choice('The whole of Studio PC').checked).toBe(false);
        expect(q('[data-action="contacts-accept"]')!.disabled).toBe(true);
        expect(words(q('[data-may-use]'))).toContain('There is no workspace here yet');
        expect(q('[data-agents-none]')).not.toBeNull();
        await choose('The whole of Studio PC');
        await press('[data-action="contacts-accept"]');
        expect(api.accept).toHaveBeenCalledWith({ link: LINK, on: 'yours', whole: true, workspaces: [], askEachVisit: false, agents: [] });
    });
    it('a workspace added meanwhile is there to choose, with the invitation still open', async () => {
        let now = NEW; const p = await page(() => now, { open: async () => ({ ok: true, offer: comesHere }) }, { empty: true });
        await open(); await press('[data-action="contacts-answer"]'); await type('[data-invitation-typed] input', LINK); await press('[data-action="contacts-open-invitation"]');
        now = view({ contacts: [] });
        await p.draw(false);
        expect(p.api.read).toHaveBeenLastCalledWith(false);
        expect(choice('Shop front').checked).toBe(false);
        expect(q('[data-agents-none]')).toBeNull();
    });
});

describe('one relationship', () => {
    const into = async (id: string, over: Partial<ContactsApi> = {}, at: ContactsView | (() => ContactsView) = view()) => { const p = await page(at, over); await open(); await press(`[data-contact="${id}"] [data-action="contacts-open"]`); return p; };
    it('says what each is and what it allows; Back leads to the list', async () => {
        await into('rel_1');
        expect(words(q('[data-relationship="rel_1"]'))).toMatch(/You are the Service Member.*You can open and change the whole of Harbour PC, without being asked each time\./);
        expect(q('[data-ask-every-time]')).toBeNull();
        await press('[data-action="contacts-back"]');
        expect(q('[data-contact="rel_1"]')).not.toBeNull();
    });
    it('where they come here: what they may use, the agents they see, and "Ask me every time"', async () => {
        let now = view(); const { api, tell } = await into('rel_2', {}, () => now);
        const said = words(q('[data-relationship="rel_2"]'));
        expect(said).toMatch(/You are the Client.*Tobias can open and change Shop front on Studio PC, without asking you each time\./);
        expect(said).toContain('front-desk');
        expect(said).not.toContain('docs-writer');
        await press('[data-ask-every-time] button');
        expect(api.change).toHaveBeenCalledWith('rel_2', { askEachVisit: true });
        now = view({ contacts: [mara, { ...tobias, askedEachVisit: true }] });
        await tell();
        expect(words(q('[data-relationship="rel_2"]'))).toContain('and asks you each time');
    });
    it('where I go there: the agents they can write to are ticked here', async () => {
        const { api } = await into('rel_1');
        expect([choice('front-desk').checked, choice('docs-writer').checked]).toEqual([true, false]);
        await choose('docs-writer');
        expect(api.show).toHaveBeenLastCalledWith('rel_1', ['agent_1', 'agent_2'], []);
    });
    it('what is taken off is said as taken off, and one that is not listed now is neither', async () => {
        const { api } = await into('rel_1', {}, () => view({ contacts: [{ ...mara, ours: [...mara.ours, { id: 'agent_9', name: 'till', workspace: null }] }, tobias] }));
        await choose('front-desk');
        expect(api.show).toHaveBeenLastCalledWith('rel_1', [], ['agent_1']);
    });
    it('"none of your agents" is not said while they see one that is not listed now', async () => {
        await into('rel_1', {}, () => view({ contacts: [{ ...mara, ours: [{ id: 'agent_9', name: 'till', workspace: null }] }, tobias] }));
        expect(q('[data-agents-none]')).toBeNull();
        expect(choice('front-desk').checked).toBe(false);
    });
    it('and is said once they see none', async () => {
        await into('rel_1', {}, () => view({ contacts: [{ ...mara, ours: [] }, tobias] }));
        expect(words(q('[data-agents-none]'))).toBe('They see none of your agents.');
    });
    it('Cut asks once, says that it cannot be undone, and only then cuts', async () => {
        const { api } = await into('rel_1');
        await press('[data-action="contacts-cut"]');
        expect(api.cut).not.toHaveBeenCalled();
        expect(words(q('[data-relationship="rel_1"]'))).toContain('This cannot be undone');
        await press('[data-action="contacts-cut-keep"]');
        expect(q('[data-action="contacts-cut-confirm"]')).toBeNull();
        await press('[data-action="contacts-cut"]'); await press('[data-action="contacts-cut-confirm"]');
        expect(api.cut).toHaveBeenCalledWith('rel_1');
        expect(words()).toContain('The relationship with Mara Lindqvist is over');
        expect(q('[data-relationship]')).toBeNull();
    });
    it('a cut that nobody took keeps the page open, with why, and can be done again', async () => {
        const reason = 'This is cut only until Genie is started again.';
        const { api } = await into('rel_1', { cut: async () => { throw new Error(reason); } });
        await press('[data-action="contacts-cut"]'); await press('[data-action="contacts-cut-confirm"]');
        expect(q('[data-relationship="rel_1"]')).not.toBeNull();
        expect(words()).toContain(reason);
        await press('[data-action="contacts-cut-confirm"]');
        expect(api.cut).toHaveBeenCalledTimes(2);
    });
    it('many agents of mine stand in a box that scrolls by itself, so Cut is not far below them; nothing empty stands above it', async () => {
        const ours = Array.from({ length: 26 }, (_, i) => ({ id: `agent_m${i}`, name: `keeper-${i + 1}`, workspace: null }));
        await into('rel_2', {}, () => view({ contacts: [mara, { ...tobias, ours }] }));
        const list = q('[data-own-agents]')!, classes = list.className.split(' ');
        expect(list.querySelectorAll('[data-own-agent]')).toHaveLength(26);
        expect(classes).toEqual(expect.arrayContaining(['max-h-52', 'overflow-y-auto']));
        expect(list.tabIndex, 'it scrolls with the keys too').toBe(0);
        expect(q('[data-place="pause"]')).toBeNull();
        await into('rel_2');
        expect(q('[data-own-agents]')!.className).not.toContain('overflow-y-auto');
    });
    it('a cut Tynn has not heard yet holds here, and it says that', async () => {
        await into('rel_1', { cut: async () => ({ ok: true, told: false }) });
        await press('[data-action="contacts-cut"]'); await press('[data-action="contacts-cut-confirm"]');
        expect(words()).toContain('The relationship with Mara Lindqvist is over here. Genie tells Tynn again until it has heard it');
        expect(words()).not.toContain('reached');
    });
    it('a cut that is answered late leaves the contact that was opened since', async () => {
        let answer!: (said: { ok: true; told: boolean }) => void;
        await into('rel_1', { cut: () => new Promise((r) => { answer = r; }) });
        await press('[data-action="contacts-cut"]'); await press('[data-action="contacts-cut-confirm"]');
        await press('[data-action="contacts-back"]'); await press('[data-contact="rel_2"] [data-action="contacts-open"]');
        await act(async () => { answer({ ok: true, told: true }); });
        expect(q('[data-relationship="rel_2"]')).not.toBeNull();
        expect(words()).toContain('The relationship with Mara Lindqvist is over');
    });
    it('one that ended meanwhile leads back to the list', async () => {
        let now = view(); const { tell } = await into('rel_1', {}, () => now);
        now = view({ contacts: [tobias] });
        await tell();
        expect(q('[data-relationship]')).toBeNull();
        expect(q('[data-contact="rel_2"]')).not.toBeNull();
    });
});

it('in a narrow window the two buttons of each of its dialogs share its whole width, as in the pictures the owner picked', async () => {
    await page();
    await open();
    const shares = (button: string) => expect(q(button)!.parentElement!.className, button).toContain('[&>*]:flex-1 sm:[&>*]:flex-none');
    await press('[data-action="contacts-invite"]');
    shares('[data-action="contacts-make-link"]');
    await press('[data-action="contacts-invite-close"]');
    await press('[data-action="contacts-answer"]');
    shares('[data-action="contacts-open-invitation"]');
    await type('[data-invitation-typed] input', LINK);
    await press('[data-action="contacts-open-invitation"]');
    shares('[data-action="contacts-accept"]');
});

describe('many agents, and two of one name', () => {
    const agents = [
        { id: 'agent_1', name: 'front-desk', workspaceIds: ['shop'] }, { id: 'agent_2', name: 'front-desk', workspaceIds: ['docs'] },
        ...Array.from({ length: 23 }, (_, i) => ({ id: `agent_m${i}`, name: `keeper-of-the-long-list-number-${i + 1}`, workspaceIds: ['shop'] })),
    ];
    const named = () => [...document.body.querySelectorAll('[data-agents-they-write-to] label')].map((l) => words(l).trim());
    it('each has a name of its own, by its workspace where two share one; the open one stands first and is picked, and how many are is said', async () => {
        const { api } = await page(view({ agents: [...agents].reverse() }), {}, { agentOpen: 'agent_2' });
        await open();
        await press('[data-action="contacts-invite"]');
        await choose('Client');
        expect(named()).toHaveLength(25);
        expect(new Set(named()).size).toBe(25);
        expect(named()[0]).toBe('front-desk, Atlas docs');
        expect(named()).toContain('front-desk, Shop front');
        expect(words(q('[data-agents-they-write-to]'))).toContain('1 of 25 picked');
        // Ticking one moves none of them, not the last one either.
        const order = named();
        await choose(order.at(-1)!);
        expect(named()).toEqual(order);
        await choose(order.at(-1)!);
        await choose('front-desk, Shop front');
        expect(named()).toEqual(order);
        expect(words(q('[data-agents-they-write-to]'))).toContain('2 of 25 picked');
        await press('[data-action="contacts-make-link"]');
        // What goes out names agents by their id, and no workspace of mine.
        const sent = api.invite.mock.calls[0]![0];
        expect([...sent.agents].sort()).toEqual(['agent_1', 'agent_2']);
        expect(sent.workspaces).toEqual([]);
    });
    it('on the page of one who comes here, two of one name are told apart too', async () => {
        await page(view({ agents, contacts: [{ ...tobias, ours: [{ id: 'agent_1', name: 'front-desk', workspace: null }, { id: 'agent_2', name: 'front-desk', workspace: null }] }] }));
        await open();
        await press('[data-contact="rel_2"] [data-action="contacts-open"]');
        expect([...document.body.querySelectorAll('[data-own-agent]')].map((e) => words(e).trim())).toEqual(['front-desk, Shop front', 'front-desk, Atlas docs']);
    });
});
