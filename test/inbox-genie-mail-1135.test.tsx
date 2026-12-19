// @vitest-environment happy-dom
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import type { JsonObject } from '@particle-academy/prism-mcp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import { HUMAN, resolveAddress } from '../src/core/inbox.js';
import type { ThreadMail } from '../src/core/inbox-threads.js';
import type { Inbox } from '../src/core/mail.js';
import type { GenieMailList, GenieMailMessage } from '../src/core/genie-mail-inbox.js';
import type { CallContext } from '../src/core/remote-protocol.js';
import { GENIE_SKILLS } from '../src/main/agent-skills.js';
import { AttentionStore } from '../src/main/attention-store.js';
import { mailItemOf, mailMessageOf, PersonMail, type PersonMailPort } from '../src/main/feature-mail.js';
import { HostFeatures } from '../src/main/features-host.js';
import { FlowStore } from '../src/main/flow-store.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { KnowledgeStore } from '../src/main/knowledge-store.js';
import type { MailEventsSource } from '../src/main/mailpit-events.js';
import type { MailpitMessage, MailpitReader, MailpitSummary } from '../src/main/mailpit-reader.js';
import { AGENTINBOX_TOOL, genieTools, type Caller, type GenieToolsDeps, type Registration } from '../src/main/mcp-tools.js';
import { SettingsStore } from '../src/main/settings-store.js';
import { EMPTY_SNAPSHOT, NO_FILES, type GenieSnapshot } from '../src/renderer/bridge.js';
import { GenieMailInbox, GenieMailInboxView, type GenieMailInboxViewProps } from '../src/renderer/components/PersonInbox.js';
import { EMPTY_FEATURES, type FeatureData } from '../src/renderer/features.js';
import { Shell } from '../src/renderer/Shell.js';

/**
 * THE SIDEBAR INBOX IS GENIE MAIL (Tynn #1135). The owner, 2026-12-18: "The fucking Inbox is for the genie hosted
 * mailpit!!! Not a fucking user directed AgentInbox" — said several releases before, and never done.
 *
 * Held here:
 *  1. the sidebar's Inbox lists what Genie's hosted Mailpit caught (every workspace's Genie Mail), newest first, with
 *     Mailpit's unread count; a message opens in place as TEXT — its HTML never leaves the host;
 *  2. agent mail addressed to the person never appears in it;
 *  3. `agentinbox send` to the person (`human`, `you`) is refused at the host, telling the agent to answer in its own
 *     chat or ask with ForceTheQuestion; a ForceTheQuestion answer still reaches the asking agent's inbox (CONTROL);
 *  4. the guides Genie serves agents stop listing `human` as an address.
 */
const who = (address: string, name = '') => ({ Address: address, Name: name });
const inboxOf = (id: string, workspaceId: string, name: string, slug: string): Inbox => ({ id, workspaceId, name, address: `${name}@${slug}.mail.gen`, smtpUser: `${name}@${slug}.mail.gen`, createdAt: 0 });
const INBOXES: Inbox[] = [inboxOf('in-orbit-app', 'ws-orbit', 'app', 'orbit'), inboxOf('in-orbit-signup', 'ws-orbit', 'signup', 'orbit'), inboxOf('in-cedar-app', 'ws-cedar', 'app', 'cedar')];
const NAMES: Record<string, string> = { 'ws-orbit': 'orbit-api', 'ws-cedar': 'cedar-shop' };

function summary(id: string, over: Partial<MailpitSummary> = {}): MailpitSummary {
    return {
        ID: id, MessageID: `${id}@example.test`, Read: false, From: who('app@orbit.mail.gen', 'Orbit'), To: [], Cc: [], Bcc: [], ReplyTo: [],
        Subject: `subject ${id}`, Created: '2026-12-18T10:00:00Z', Size: 100, Attachments: 0, Snippet: `snippet ${id}`, Tags: [], ...over,
    };
}

// Newest first, as Mailpit lists them.
const SUMMARIES: MailpitSummary[] = [
    summary('m4', { To: [who('signup@orbit.mail.gen')], Subject: 'Confirm your address', Created: '2026-12-18T10:04:00Z' }),
    summary('m3', { From: who('app@cedar.mail.gen', 'Cedar'), To: [who('buyer@example.test')], Username: 'app@cedar.mail.gen', Subject: 'Your receipt', Read: true, Created: '2026-12-18T10:03:00Z' }),
    summary('m2', { To: [who('app@orbit.mail.gen')], Subject: 'Welcome aboard', Attachments: 1, Created: '2026-12-18T10:02:00Z' }),
    summary('m1', { From: who('noreply@example.test'), To: [who('stranger@example.test')], Subject: 'Caught anyway', Read: true, Created: '2026-12-18T10:01:00Z' }),
];

function fullMessage(id: string, over: Partial<MailpitMessage> = {}): MailpitMessage {
    const s = SUMMARIES.find((m) => m.ID === id) ?? summary(id);
    return {
        ID: s.ID, MessageID: s.MessageID, From: s.From, To: s.To, Cc: s.Cc, Bcc: s.Bcc, ReplyTo: s.ReplyTo, ReturnPath: 'bounce@orbit.mail.gen',
        Subject: s.Subject, Date: s.Created, Tags: s.Tags, Size: s.Size,
        Text: `Hello,\nyour code is 4821.\n<script>alert(1)</script>`, HTML: '<p>Hello, <b>your code</b> is 4821.</p><script>alert(1)</script>', Inline: [],
        Attachments: [{ PartID: '2', FileName: 'invoice.pdf', ContentType: 'application/pdf', ContentID: '', Size: 2048 }], ...over,
    };
}

function fakeMailpit(options: { unread?: number | undefined; messages?: MailpitSummary[] } = {}) {
    const pool = [...(options.messages ?? SUMMARIES)];
    const asked: string[] = [];
    const overrides = new Map<string, Partial<MailpitMessage>>();
    const reader: MailpitReader = {
        source: { id: 'shared', sendApiClosed: true },
        page: async ({ start, limit }) => {
            asked.push(`page:${start}:${limit}`);
            const unread = 'unread' in options ? options.unread : pool.filter((m) => !m.Read).length;
            return { messages: pool.slice(start, start + limit), total: pool.length, ...(unread === undefined ? {} : { unread }) };
        },
        // Mailpit marks a message read when it is fetched whole.
        message: async (id) => {
            asked.push(`message:${id}`);
            const at = pool.findIndex((m) => m.ID === id);
            if (at < 0) throw new Error(`Genie's Mailpit answered 404 for /api/v1/message/${id}`);
            pool[at] = { ...pool[at]!, Read: true };
            return fullMessage(id, overrides.get(id));
        },
        headers: async () => ({}),
        remove: async () => {},
    };
    const listeners = new Set<(m: MailpitSummary) => void>();
    const events: MailEventsSource = {
        subscribe: (listener) => { listeners.add(listener); return { ready: Promise.resolve(), close: () => { listeners.delete(listener); } }; },
    };
    const arrive = (m: MailpitSummary) => { pool.unshift(m); for (const l of [...listeners]) l(m); };
    const port: PersonMailPort = { reader: () => reader, inboxes: () => INBOXES, workspaceName: (id) => NAMES[id] ?? null, events: () => events };
    return { port, reader, asked, listeners, arrive, overrides, pool };
}
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };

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

    it('an opened message is its TEXT: the HTML never leaves the host, in any field', () => {
        const message = mailMessageOf(fullMessage('m2'), INBOXES, { id: 'shared', sendApiClosed: true }, (id) => NAMES[id] ?? null);
        expect(message).toMatchObject({ id: 'm2', subject: 'Welcome aboard', text: expect.stringContaining('your code is 4821'), htmlOnly: false, inboxes: ['app@orbit.mail.gen'], unread: false });
        expect(message.attachmentFiles).toEqual([{ name: 'invoice.pdf', size: 2048 }]);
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
    const roster = [{ id: agentId, name: 'atlas', provider: 'claude', workspaceId: 'ws-orbit' } as AgentRecord];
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
    afterEach(async () => { service?.close(); service = null; knowledge?.close(); await rm(dir, { recursive: true, force: true }); });

    it('`mail.list` answers the caught mail; `mail.read` answers one message as text; the snapshot carries Mailpit’s count', async () => {
        const f = fakeMailpit({ unread: 2 });
        const host = await make(f.port);
        const listed = await host.act({ kind: 'mail.list' }, context);
        expect(listed.mail?.list?.items.map((i) => i.id)).toEqual(['m4', 'm3', 'm2', 'm1']);
        expect(listed.mail?.unread).toBe(2);
        const opened = await host.act({ kind: 'mail.read', id: 'm2' }, context);
        expect(opened.mail?.message).toMatchObject({ id: 'm2', subject: 'Welcome aboard' });
        expect(JSON.stringify(opened.mail?.message)).not.toContain('<p>');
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

const T = Date.parse('2026-12-18T10:06:00Z');
const noop = () => {};
const LIST: GenieMailList = {
    total: 4,
    items: SUMMARIES.map((s) => mailItemOf(s, INBOXES, { id: 'shared', sendApiClosed: true }, (id) => NAMES[id] ?? null)),
};
const OPENED: GenieMailMessage = mailMessageOf(fullMessage('m4'), INBOXES, { id: 'shared', sendApiClosed: true }, (id) => NAMES[id] ?? null);

const view = (over: Partial<GenieMailInboxViewProps> = {}) => renderToStaticMarkup(
    <GenieMailInboxView list={LIST} openId={null} message={null} now={T} onOpen={noop} onClose={noop} {...over} />,
);

describe('1. the drawer (renderer)', () => {
    it('lists the caught mail newest first: sender, subject, when, unread marked, and its workspace', () => {
        const html = view();
        expect(html).toContain('data-person-inbox=""');
        const order = [...html.matchAll(/data-mail-item="([^"]+)"/g)].map((m) => m[1]);
        expect(order).toEqual(['m4', 'm3', 'm2', 'm1']);
        expect(html).toMatch(/data-mail-item="m4"[^>]*data-unread="true"/);
        expect(html).toMatch(/data-mail-item="m3"[^>]*data-unread="false"/);
        expect(html).toContain('Confirm your address');
        expect(html).toContain('Orbit');
        expect(html).toContain('orbit-api');
        expect(html).toContain('2m');
        expect(html).toContain('Genie Mail');
    });

    it('an open message shows its text in place, escaped — never markup, and nothing to reply into the AgentInbox', () => {
        const html = view({ openId: 'm4', message: OPENED });
        expect(html).toContain('data-mail-open="m4"');
        expect(html).toContain('your code is 4821');
        expect(html).toContain('&lt;script&gt;');
        expect(html).not.toContain('<script');
        expect(html).toContain('invoice.pdf');
        expect(html).not.toContain('data-person-reply');
    });

    it('an open message still loading says so in place; a closed one shows no body', () => {
        expect(view()).not.toContain('data-mail-open');
        expect(view({ openId: 'm2', message: null })).toContain('data-mail-loading="m2"');
    });

    it('an HTML-only message says it has only HTML, and shows none of it', () => {
        const html = view({ openId: 'm4', message: { ...OPENED, text: '', htmlOnly: true } });
        expect(html).toContain('data-mail-html-only=""');
    });

    it('nothing caught: a few words, no list; Genie Mail not running: why', () => {
        const empty = view({ list: { items: [], total: 0 } });
        expect(empty).toContain('data-mail-empty=""');
        expect(empty).not.toContain('data-mail-item');
        const down = view({ list: { items: [], total: 0, problem: 'Genie Mail is not running' } });
        expect(down).toContain('data-mail-problem=""');
        expect(down).toContain('Genie Mail is not running');
        expect(view({ list: null })).toContain('data-mail-loading=""');
    });
});

describe('1. the drawer, live', () => {
    let host: HTMLDivElement;
    let root: Root;
    beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); });
    const click = async (sel: string) => {
        const el = host.querySelector<HTMLElement>(sel);
        if (!el) throw new Error(`no ${sel}`);
        await act(async () => { el.click(); await settle(); });
    };

    it('opening it asks the host for the list; a click opens a message in place (read through the host); new mail lists again', async () => {
        const listed: number[] = [];
        const read: string[] = [];
        const list = async () => { listed.push(1); return LIST; };
        const readOne = async (id: string) => { read.push(id); return OPENED; };
        await act(async () => { root.render(<GenieMailInbox open changed={1} list={list} read={readOne} onClose={noop} />); await settle(); });
        expect(listed).toHaveLength(1);
        expect(host.querySelector('[data-mail-item="m4"]')).not.toBeNull();
        await click('[data-mail-item="m4"]');
        expect(read).toEqual(['m4']);
        expect(host.querySelector('[data-mail-open="m4"]')?.textContent).toContain('your code is 4821');
        expect(host.querySelector('script')).toBeNull();
        await click('[data-mail-item="m4"]');
        expect(host.querySelector('[data-mail-open]')).toBeNull();
        await act(async () => { root.render(<GenieMailInbox open changed={2} list={list} read={readOne} onClose={noop} />); await settle(); });
        expect(listed).toHaveLength(2);
    });

    it('CONTROL: closed, it asks nothing and draws nothing', async () => {
        const listed: number[] = [];
        await act(async () => { root.render(<GenieMailInbox open={false} changed={1} list={async () => { listed.push(1); return LIST; }} read={async () => OPENED} onClose={noop} />); await settle(); });
        expect(listed).toEqual([]);
        expect(host.innerHTML).toBe('');
    });
});

describe('1+2. in the shell', () => {
    const snapshot: GenieSnapshot = { ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws', path: '/w/orbit-api', name: 'orbit-api', agentsKnown: true }] };
    const agentToPerson: ThreadMail = { seq: 1, id: 'msg_agent', from: 'agent_atlas', to: 'human', text: 'agent words for the person', attachments: [], sentAt: '2026-12-18T10:00:00Z', readAt: null };
    const withMail = (mail: FeatureData['mail']): FeatureData => ({
        ...EMPTY_FEATURES,
        inbox: { unread: [agentToPerson] as never, peers: [], recent: [agentToPerson] as never, threads: [], uncollected: 0 },
        mail,
    });
    const shell = (route: string, features: FeatureData) => renderToStaticMarkup(
        <Shell
            route={route} snapshot={snapshot} servable={['dashboard', 'agent', 'workspace', 'settings']}
            agentDetail={null} agentResolved={false} selectedRowId={null} chatThread={null} pinned={null} files={NO_FILES}
            features={features} featureAsk={async () => features}
            onNavigate={noop} onOpenAgent={noop} onAddAgent={noop} onAddWorkspace={noop} onOpenPalette={noop} onSelectRow={noop}
            onSend={noop} onToggleFilesPin={noop} onCloseChat={noop} answeringApproval={null} onAnswerApproval={noop} onAnswerDeckItem={noop} onFeature={noop}
        />,
    );

    it('`inbox=you` opens the Genie Mail drawer — no agent mail in it, and not the AgentInbox', () => {
        const html = shell('genie://dashboard?inbox=you', withMail({ unread: 3, available: true, changed: 1 }));
        expect(html).toContain('data-person-inbox-drawer=""');
        expect(html).not.toContain('agent words for the person');
        expect(html).not.toContain('data-person-item');
        expect(html).not.toContain('data-inbox-flyout');
        expect(html).toContain('data-person-inbox-row="open"');
    });

    it('the rail row’s count is Mailpit’s unread, never the agents’ mail to the person', () => {
        expect(shell('genie://dashboard', withMail({ unread: 3, available: true, changed: 1 }))).toContain('data-person-inbox-badge="3"');
        // Agent mail to the person is unread here, and counts for nothing.
        expect(shell('genie://dashboard', withMail(null))).not.toContain('data-person-inbox-badge');
        expect(shell('genie://dashboard', withMail({ unread: null, available: false, changed: 0 }))).not.toContain('data-person-inbox-badge');
    });

    it('CONTROL: `inbox=` still opens the AgentInbox, and not the Genie Mail drawer', () => {
        const html = shell('genie://dashboard?inbox=', withMail({ unread: 0, available: true, changed: 1 }));
        expect(html).toContain('data-inbox-flyout');
        expect(html).not.toContain('data-person-inbox-drawer');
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
    afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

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
