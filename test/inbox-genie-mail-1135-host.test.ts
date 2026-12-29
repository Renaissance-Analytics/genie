import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JsonObject } from '@particle-academy/prism-mcp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import { HUMAN, resolveAddress } from '../src/core/inbox.js';
import type { CallContext } from '../src/core/remote-protocol.js';
import { GENIE_SKILLS } from '../src/main/agent-skills.js';
import { AttentionStore } from '../src/main/attention-store.js';
import { mailItemOf, mailMessageOf, PersonMail, type PersonMailPort } from '../src/main/feature-mail.js';
import { HostFeatures } from '../src/main/features-host.js';
import { FlowStore } from '../src/main/flow-store.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { KnowledgeStore } from '../src/main/knowledge-store.js';
import { AGENTINBOX_TOOL, genieTools, type Caller, type GenieToolsDeps, type Registration } from '../src/main/mcp-tools.js';
import { SettingsStore } from '../src/main/settings-store.js';
import { fullMessage, fakeMailpit, INBOXES, NAMES, settle, SUMMARIES, summary, who } from './inbox-genie-mail-1135.fixtures.js';
import { rmHome } from './helpers/mail.js';

/**
 * THE SIDEBAR INBOX IS GENIE MAIL (Tynn #1135). The owner, 2026-12-18: "The fucking Inbox is for the genie hosted
 * mailpit!!! Not a fucking user directed AgentInbox" — said several releases before, and never done.
 *
 * Held here:
 *  1. the sidebar's Inbox lists what Genie's hosted Mailpit caught (every workspace's Genie Mail), newest first, with
 *     Mailpit's unread count; a message opens in place, its HTML drawn apart from Genie (Tynn #1247, mail-html-1247*.test);
 *  2. agent mail addressed to the person never appears in it;
 *  3. `agentinbox send` to the person (`human`, `you`) is refused at the host, telling the agent to answer in its own
 *     chat or ask with ForceTheQuestion; a ForceTheQuestion answer still reaches the asking agent's inbox (CONTROL);
 *  4. the guides Genie serves agents stop listing `human` as an address.
 *
 * The host half (node environment: the stores use node:sqlite); the drawer and the shell: inbox-genie-mail-1135.test.tsx.
 */
describe('1. a message as the Inbox shows it (host)', () => {
    it('who sent it, to whom, when, its subject and snippet, unread; the Genie Mail inbox and workspace it belongs to', () => {
        const { reader } = fakeMailpit();
        const item = mailItemOf(SUMMARIES[0]!, INBOXES, reader.source, (id) => NAMES[id] ?? null);
        expect(item).toMatchObject({
            id: 'm4', from: 'app@orbit.mail.gen', fromName: 'Orbit', to: ['signup@orbit.mail.gen'], subject: 'Confirm your address', snippet: 'snippet m4',
            at: Date.parse('2026-12-18T10:04:00Z'), unread: true, attachments: 0, inboxes: ['signup@orbit.mail.gen'], workspaces: ['orbit-api'],
        });
        // SENT by an inbox's SMTP user (G4 routing): the sending inbox and its workspace.
        expect(mailItemOf(SUMMARIES[1]!, INBOXES, reader.source, (id) => NAMES[id] ?? null)).toMatchObject({ unread: false, inboxes: ['app@cedar.mail.gen'], workspaces: ['cedar-shop'] });
        // Caught by Mailpit, but no Genie Mail inbox's: still the person's to see, with no inbox named.
        expect(mailItemOf(SUMMARIES[3]!, INBOXES, reader.source, (id) => NAMES[id] ?? null)).toMatchObject({ id: 'm1', inboxes: [], workspaces: [] });
    });

    it('an opened message’s text is Mailpit’s, and no markup is in it', () => {
        const message = mailMessageOf(fullMessage('m2'), INBOXES, { id: 'shared', sendApiClosed: true }, (id) => NAMES[id] ?? null);
        expect(message).toMatchObject({ id: 'm2', subject: 'Welcome aboard', text: expect.stringContaining('your code is 4821'), htmlOnly: false, inboxes: ['app@orbit.mail.gen'], unread: false });
        expect(message.attachmentFiles).toEqual([{ name: 'invoice.pdf', size: 2048, type: 'application/pdf', part: '2' }]);
        const wire = JSON.stringify(message);
        expect(wire).not.toContain('<p>');
        expect(wire).not.toContain('<b>');
        expect(Object.keys(message)).not.toContain('html');
    });

    it('a message with only HTML says so, rather than showing its markup', () => {
        const message = mailMessageOf(fullMessage('m2', { Text: '' }), INBOXES, { id: 'shared', sendApiClosed: true }, () => null);
        expect(message.htmlOnly).toBe(true);
        expect(message.text).toBe('');
        expect(JSON.stringify(message)).not.toContain('<p>');
    });
});

describe('1. the person’s Genie Mail (host): every workspace’s, newest first, Mailpit’s unread count', () => {
    it('lists what Mailpit caught, in Mailpit’s order (newest first), and takes the unread count from Mailpit', async () => {
        const f = fakeMailpit({ unread: 7 });
        const mail = new PersonMail(f.port, () => {});
        const list = await mail.list();
        expect(list.items.map((i) => i.id)).toEqual(['m4', 'm3', 'm2', 'm1']);
        expect(list.total).toBe(4);
        expect(list.problem ?? null).toBeNull();
        expect(mail.section()).toMatchObject({ available: true, unread: 7 });
    });

    it('a Mailpit that does not report its unread count: the unread of what it listed', async () => {
        const f = fakeMailpit({ unread: undefined });
        const mail = new PersonMail(f.port, () => {});
        await mail.refresh();
        expect(mail.section().unread).toBe(2);
    });

    it('opening a message reads it whole (Mailpit marks it read), and the count is read again and pushed', async () => {
        const f = fakeMailpit();
        let changes = 0;
        const mail = new PersonMail(f.port, () => { changes += 1; });
        await mail.refresh();
        expect(mail.section().unread).toBe(2);
        const before = changes;
        const message = await mail.read('m4');
        expect(message.text).toContain('your code is 4821');
        expect(f.asked).toContain('message:m4');
        expect(mail.section().unread).toBe(1);
        expect(changes).toBeGreaterThan(before);
    });

    it('a message that is not there is refused in words, and nothing is invented', async () => {
        const mail = new PersonMail(fakeMailpit().port, () => {});
        await expect(mail.read('nope')).rejects.toThrow(/404|not/);
        await expect(mail.read('')).rejects.toThrow(/id/);
    });

    it('mail arriving (Mailpit’s websocket) reads the count again and pushes, while watched; not after', async () => {
        const f = fakeMailpit();
        let changes = 0;
        const mail = new PersonMail(f.port, () => { changes += 1; });
        const stop = mail.watch();
        await settle();
        expect(f.listeners.size).toBe(1);
        const before = { changes, changed: mail.section().changed };
        f.arrive(summary('m5', { To: [who('app@orbit.mail.gen')], Created: '2026-12-18T10:05:00Z' }));
        await settle();
        expect(mail.section().unread).toBe(3);
        expect(mail.section().changed).toBeGreaterThan(before.changed);
        expect(changes).toBeGreaterThan(before.changes);
        stop();
        expect(f.listeners.size).toBe(0);
    });

    it('no shared Mailpit: no count (never a 0), and the list says Genie Mail is not running', async () => {
        const mail = new PersonMail({ reader: () => null, inboxes: () => INBOXES, workspaceName: () => null }, () => {});
        await mail.refresh();
        expect(mail.section()).toMatchObject({ available: false, unread: null });
        const list = await mail.list();
        expect(list.items).toEqual([]);
        expect(list.problem).toMatch(/Genie Mail/);
    });

    it('CONTROL: a Genie with no Genie Mail at all (doctor mode) has no count either', async () => {
        const mail = new PersonMail(null, () => {});
        await mail.refresh();
        expect(mail.section()).toMatchObject({ available: false, unread: null });
    });
});

describe('1+2. through the host’s feature service, as the window asks it', () => {
    const context: CallContext = Object.freeze({ connectionId: 'mail-owner', origin: 'local-window', profile: 'desktop', isOwner: true, workspaceId: null, readonly: false, label: 'fixture owner' });
    const agentId = ('agent_' + 'a'.repeat(32)) as never;
    const roster = [{ id: agentId, name: 'atlas', provider: 'claude', workspaceId: 'ws-orbit' } as unknown as AgentRecord];
    let dir: string, inbox: InboxStore, knowledge: KnowledgeStore, service: HostFeatures | null = null;
    const make = async (mail: PersonMailPort | undefined) => {
        const settings = await SettingsStore.open(dir);
        knowledge = KnowledgeStore.open(dir);
        inbox = await InboxStore.open(dir);
        const flows = await FlowStore.open(dir);
        const attention = await AttentionStore.open(dir, inbox);
        service = new HostFeatures({ settings, knowledge, flows, inbox, attention, roster: () => roster,
            resolveAddress: (address) => resolveAddress(address, roster), mailRefusal: () => null, workspaceIds: () => ['ws-orbit'],
            runFlow: async () => {}, refreshPlugins: async () => {}, applyRemote: async () => {}, ...(mail ? { mail } : {}) });
        return service;
    };
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-mail-1135-')); });
    afterEach(async () => { service?.close(); service = null; knowledge?.close(); await rmHome(dir, { recursive: true, force: true }); });

    it('`mail.list` answers the caught mail; `mail.read` answers one message, its HTML in `html` alone; the snapshot carries Mailpit’s count', async () => {
        const f = fakeMailpit({ unread: 2 });
        const host = await make(f.port);
        const listed = await host.act({ kind: 'mail.list' }, context);
        expect(listed.mail?.list?.items.map((i) => i.id)).toEqual(['m4', 'm3', 'm2', 'm1']);
        expect(listed.mail?.unread).toBe(2);
        const opened = await host.act({ kind: 'mail.read', id: 'm2' }, context);
        expect(opened.mail?.message).toMatchObject({ id: 'm2', subject: 'Welcome aboard' });
        const { html, ...rest } = opened.mail!.message!;
        expect(html).toBe(fullMessage('m2').HTML);
        expect(JSON.stringify(rest)).not.toContain('<p>');
        // Answers to the action that asked, never kept for the next read.
        const later = await host.snapshot(context);
        expect(later.mail?.list ?? null).toBeNull();
        expect(later.mail?.message ?? null).toBeNull();
        expect(later.mail).toMatchObject({ available: true });
    });

    it('2. an agent’s mail to the person is never in the Inbox: only what Mailpit caught', async () => {
        const f = fakeMailpit();
        const host = await make(f.port);
        await inbox.send({ from: agentId, to: HUMAN, text: 'agent mail the person must not see in the Inbox' });
        const listed = await host.act({ kind: 'mail.list' }, context);
        const items = listed.mail?.list?.items ?? [];
        expect(items.map((i) => i.id)).toEqual(['m4', 'm3', 'm2', 'm1']);
        expect(JSON.stringify(listed.mail)).not.toContain('agent mail the person must not see');
    });

    it('CONTROL: with no Genie Mail wired, the snapshot has no mail section and `mail.list` is refused in words', async () => {
        const host = await make(undefined);
        expect((await host.snapshot(context)).mail ?? null).toBeNull();
        await expect(host.act({ kind: 'mail.list' }, context)).rejects.toThrow(/Genie Mail/);
    });
});

describe('3. an agent cannot mail the person', () => {
    let dir: string;
    let inbox: InboxStore;
    let attention: AttentionStore;
    let tools: Registration[];
    const atlas = agentRecord({ id: mintAgentId(), workspaceId: 'orbit', provider: 'claude', name: 'atlas' });
    const kai = agentRecord({ id: mintAgentId(), workspaceId: 'orbit', provider: 'claude', name: 'kai' });
    const terminals: Record<string, Caller> = {};
    const call = async (name: string, args: JsonObject) => {
        const reg = tools.find((t) => t.definition.name === name)!;
        const result = await reg.handler(args, { server: 'genie', tool: name, headers: {} });
        return { ...result, json: JSON.parse(result.text) as Record<string, unknown> };
    };
    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'genie-mail-1135-tools-'));
        inbox = await InboxStore.open(dir);
        attention = await AttentionStore.open(dir, inbox);
        terminals['t-atlas'] = { agentId: atlas.id, agentName: 'atlas', workspaceId: 'orbit', workspacePath: join(dir, 'ws') };
        terminals['t-kai'] = { agentId: kai.id, agentName: 'kai', workspaceId: 'orbit', workspacePath: join(dir, 'ws') };
        tools = genieTools({
            inbox, attention, roster: () => [atlas, kai], resolveCaller: (id) => terminals[id] ?? null,
            userActive: () => true, glow: () => true, thumbsUp: () => {},
        } as GenieToolsDeps);
    });
    afterEach(async () => { await rmHome(dir, { recursive: true, force: true }); });

    for (const to of ['human', 'you']) {
        it(`send to "${to}" is refused, saying to answer in the chat or ask with ForceTheQuestion; nothing is stored`, async () => {
            const r = await call('agentinbox', { terminalId: 't-atlas', action: 'send', to, text: 'for you' });
            expect(r.isError).toBe(true);
            expect(r.text).toMatch(/ForceTheQuestion/);
            expect(r.text).toMatch(/chat/);
            expect(r.text).toMatch(/[Nn]othing was sent/);
            expect(inbox.involving(HUMAN, 50)).toEqual([]);
        });
    }

    it('`list` names no `human` address', async () => {
        const r = await call('agentinbox', { terminalId: 't-atlas', action: 'list' });
        expect(r.isError).toBe(false);
        expect(r.json.human).toBeUndefined();
        expect(JSON.stringify(r.json)).not.toMatch(/"address":"human"/);
    });

    it('CONTROL: a ForceTheQuestion answer still reaches the asking agent’s inbox, from the person', async () => {
        const asked = await call('ForceTheQuestion', { terminalId: 't-atlas', questions: [{ header: 'Port', question: 'Which port?', options: [{ label: '4100' }, { label: '4200' }] }] });
        expect(asked.isError).toBe(false);
        await attention.answer(String(asked.json.questionId), { selections: [['4200']], note: 'the other one is taken' });
        const got = await call('agentinbox', { terminalId: 't-atlas', action: 'receive' });
        const messages = got.json.messages as Array<{ from: string; text: string }>;
        expect(messages).toHaveLength(1);
        expect(messages[0]!.from).toBe(HUMAN);
        expect(messages[0]!.text).toContain('the other one is taken');
    });

    it('CONTROL: agent-to-agent mail is still delivered', async () => {
        const r = await call('agentinbox', { terminalId: 't-atlas', action: 'send', to: 'kai', text: 'review it' });
        expect(r.isError).toBe(false);
        expect((await inbox.receive({ participant: kai.id })).messages.map((m) => m.text)).toEqual(['review it']);
    });
});

describe('4. the guides Genie serves agents', () => {
    const skill = (name: string) => GENIE_SKILLS.find((s) => s.name === name)!.body;

    it('genie-agentinbox no longer lists `human` as an address, and says how to reach the person instead', () => {
        const body = skill('genie-agentinbox');
        expect(body).not.toMatch(/`human` is the person/);
        expect(body).toMatch(/ForceTheQuestion/);
        expect(body).toMatch(/chat/);
    });

    it('no recipe sends a report to `human` with agentinbox', () => {
        for (const s of GENIE_SKILLS) expect(s.body).not.toMatch(/to `human`/);
    });

    it('the agentinbox tool’s description does not offer `human` as an address', () => {
        expect(AGENTINBOX_TOOL.description).not.toMatch(/a bare name when it is unique; human;/);
        expect(AGENTINBOX_TOOL.description).not.toMatch(/messaging with other agents and the user/);
        expect(AGENTINBOX_TOOL.description).toMatch(/ForceTheQuestion/);
    });
});
