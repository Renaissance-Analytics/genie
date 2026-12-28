import { describe, expect, it } from 'vitest';
import { guestAgents, guestMailRefusal, guestSender, readGuestSender, type GuestLink } from '../src/core/guest-mail.js';
import { OS_AGENT_NAME, OS_WORKSPACE } from '../src/core/os-agent.js';
import type { AgentRecord } from '../src/core/identity.js';

/*
 * AGENT MAIL OVER A CONTROL SHARE LINK, THE RULES (Tynn #1268). What a visitor's agents may do is decided by the machine
 * that receives, from the link and the agent's own "who may message", never from what the visitor says.
 */

const control: GuestLink = { isOwner: false, local: false, readonly: false, viewOnly: false, locked: false, workspaceId: null, guest: 'guest-0a1b', mailOff: false };
const agent = (name: string, accessScope: string, over: Partial<AgentRecord> = {}): AgentRecord => ({ id: `id-${name}`, name, workspaceId: 'w1', provider: 'codex', accessScope, ...over }) as AgentRecord;
const slugs = new Map([['w1', 'alpha'], ['w2', 'beta']]);

describe('which link carries agent mail', () => {
    it('one with control, whose person is known, that nobody here closed', () => {
        expect(guestMailRefusal(control, 'studio')).toBeNull();
        expect(guestMailRefusal({ ...control, workspaceId: 'w1' }, 'studio')).toBeNull();
    });

    it.each([
        ['a read-only link', { readonly: true }, /read-only/],
        ['a person set to view only here', { viewOnly: true }, /view only/],
        ['a workstation where changes are blocked', { locked: true }, /changes are blocked/],
        ['agent mail turned off for this person', { mailOff: true }, /turned off/],
        ['a link that does not prove who it is', { guest: null }, /does not say who/],
        ['this machine’s own window', { local: true }, /another person/],
        ['the owner, whose workstations have mail of their own', { isOwner: true }, /another person/],
    ] as const)('%s carries none, in words', (_what, over, words) => {
        expect(guestMailRefusal({ ...control, ...over }, 'studio')).toMatch(words);
    });
});

describe('which agents a visitor’s agents may write to', () => {
    const records = [agent('open', 'all'), agent('own', 'self'), agent('shut', 'none'), agent('picked', 'none', { accessAgents: ['id-open'] }), agent('old', 'specific'), agent('far', 'all', { workspaceId: 'w2' }), agent('farown', 'self', { workspaceId: 'w2' })];
    const say = (workspaceId: string | null, asleep: string[] = []) => guestAgents(records, slugs, new Set(asleep), workspaceId).map((a) => `${a.name}@${a.workspace}: ${a.closed ?? 'open'}`);

    it('a link to one workspace: the guest counts as in that workspace, and hears of no other', () => {
        expect(say('w1')).toEqual(['open@alpha: open', 'own@alpha: open', 'shut@alpha: takes no mail', 'picked@alpha: takes mail from chosen agents only', 'old@alpha: takes mail from chosen agents only']);
    });

    it('the whole workstation: only the agents open to all; the closed ones are listed with the reason', () => {
        expect(say(null)).toEqual([
            'open@alpha: open', 'own@alpha: takes mail from its own workspace only', 'shut@alpha: takes no mail', 'picked@alpha: takes mail from chosen agents only', 'old@alpha: takes mail from chosen agents only',
            'far@beta: open', 'farown@beta: takes mail from its own workspace only',
        ]);
    });

    it('a hibernated workspace’s agents are in no list', () => {
        expect(say(null, ['w1'])).toEqual(['far@beta: open', 'farown@beta: takes mail from its own workspace only']);
    });

    it('Genie’s own agent, which has full permissions, takes no mail from another person’s agents on any link', () => {
        const os = agent(OS_AGENT_NAME, 'all', { workspaceId: OS_WORKSPACE });
        expect(guestAgents([os], slugs, new Set(), 'w1')).toEqual([]);
        expect(guestAgents([os], slugs, new Set(), null)).toMatchObject([{ name: 'genie', workspace: 'system', closed: 'takes no mail from other people' }]);
    });

    it('a scope this Genie does not know is closed', () => {
        expect(guestAgents([agent('odd', 'everybody')], slugs, new Set(), null)[0]!.closed).toBe('takes no mail');
    });
});

describe('who the mail is from', () => {
    it('the person the link proved, and the agent’s name beside it; read back whole', () => {
        const from = guestSender('guest-0a1b', 'helper', 'site');
        expect(from).toBe('peer:guest-0a1b:helper@site');
        expect(readGuestSender(from!)).toEqual({ guest: 'guest-0a1b', name: 'helper', workspace: 'site' });
    });

    it('a name that is not a plain name is nobody', () => {
        for (const name of ['', 'a b', 'x@y', 'a:b', 'peer:ws:z', '../x', 'a'.repeat(101)]) expect(guestSender('guest-0a1b', name, 'site')).toBeNull();
    });

    it('a workstation of the owner is not a guest, and a guest’s id cannot be one', () => {
        expect(readGuestSender('peer:ws_studio:helper@site')).toBeNull();
        expect(guestSender('ws_studio', 'helper', 'site')).toBeNull();
    });
});
