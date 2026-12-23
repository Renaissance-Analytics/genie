// @vitest-environment happy-dom
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ThreadMail } from '../src/core/inbox-threads.js';
import type { GenieMailList, GenieMailMessage, GenieMailSection } from '../src/core/genie-mail-inbox.js';
import { mailItemOf, mailMessageOf } from '../src/main/feature-mail.js';
import { EMPTY_SNAPSHOT, NO_FILES, type GenieSnapshot } from '../src/renderer/bridge.js';
import { GenieMailInbox, GenieMailInboxView, type GenieMailInboxViewProps } from '../src/renderer/components/PersonInbox.js';
import { EMPTY_FEATURES, type FeatureData } from '../src/renderer/features.js';
import { Shell } from '../src/renderer/Shell.js';
import { fullMessage, INBOXES, NAMES, settle, SUMMARIES } from './inbox-genie-mail-1135.fixtures.js';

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
 *
 * The drawer and the shell (happy-dom); the host, the tool refusal and the guides: inbox-genie-mail-1135-host.test.ts.
 */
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
        const html = view({ openId: 'm4', message: { ...OPENED, text: '', htmlOnly: true, webInbox: true } });
        expect(html).toContain('data-mail-html-only=""');
        expect(html).toContain('This message has only HTML. Genie shows mail as text, so it is not drawn here; Genie Mail’s web inbox (mail.gen) shows it.</p>');
    });

    it('where mail.gen is another Mailpit’s (Genie 1’s), it says the mail has no text version, and names no way that does not work (Tynn #1242)', () => {
        const html = view({ openId: 'm4', message: { ...OPENED, text: '', htmlOnly: true } });
        expect(html).toContain('>This mail has no text version.</p>');
        expect(html).not.toMatch(/web inbox|[(]mail[.]gen[)]/);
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
    const withMail = (mail: GenieMailSection | null): FeatureData => ({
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
