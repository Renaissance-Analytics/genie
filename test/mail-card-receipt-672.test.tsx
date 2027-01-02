// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chatCommsOf, chatThreadFrom, observedMail, type MailLike } from '../src/core/chat-view.js';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { mintAgentId } from '../src/core/identity.js';
import { InboxStore } from '../src/main/inbox-store.js';
import type { AgentDetail } from '../src/renderer/bridge.js';
import { ChatFlyout } from '../src/renderer/components/ChatFlyout.js';
import { rmHome } from './helpers/mail.js';

const T = 1_700_000_000_000;
const sender = mintAgentId(), recipient = mintAgentId();
const row = (id: string, name: string): AgentRow => ({ id, name, provider: 'claude', workspaceId: 'workspace', fidelity: 'declared', state: 'idle', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null });
const agents = [row(sender, 'wren'), row(recipient, 'atlas')];
let dir: string;
let inbox: InboxStore;
beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie-mail-card-672-'));
    inbox = await InboxStore.open(dir, () => new Date(T).toISOString());
});
afterEach(async () => { await rmHome(dir, { recursive: true, force: true }); });

/** The chat as drawn, its line of mail open (Tynn #1772: a mail is a line of one row, and its card an entry of the list under it). */
async function drawn(chat: ReactElement): Promise<{ html: string; told: readonly string[] }> {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div'); document.body.append(host); const root: Root = createRoot(host);
    await act(async () => { root.render(chat); });
    for (const line of host.querySelectorAll<HTMLElement>('[data-action="mail-line"]')) await act(async () => { line.click(); });
    const html = host.innerHTML;
    // What each entry says when it is pointed at or reached with the keyboard (Tynn #1802): a delivered one that it was.
    const told: string[] = [];
    for (const entry of host.querySelectorAll<HTMLElement>('[data-mail-entry] :is([data-open-mail], [data-action="mail-entry"])')) {
        await act(async () => { entry.focus(); await new Promise((done) => setTimeout(done, 300)); });
        told.push(document.querySelector('[role="tooltip"]')?.textContent ?? '');
        await act(async () => { entry.blur(); });
    }
    await act(async () => { root.unmount(); }); host.remove();
    return { html, told };
}

async function view(rows: AgentDetail['rows'] = [], subject = recipient, lines?: number) {
    const detail: AgentDetail = { agent: { id: subject, name: subject === recipient ? 'atlas' : 'wren', provider: 'claude', fidelity: 'declared', cwd: '/workspace' }, session: null, turns: 0, cost: null, refusal: null, rows, comms: chatCommsOf(inbox.involving(subject)) };
    const thread = chatThreadFrom(detail, subject, agents, () => T, lines);
    return { thread, ...await drawn(<ChatFlyout thread={thread} onSend={() => {}} onOpenMail={() => {}} />) };
}
const cards = (html: string) => [...html.matchAll(/data-mail-entry=/g)];

describe('Tynn672/6318: the recipient card is its notification, with two receipt states', () => {
    it('arrival, before any provider or ledger event, renders one waiting card with sender, timestamp, preview and inbox link', async () => {
        const mail = await inbox.send({ from: sender, to: recipient, text: 'Review the patch\nthen check the migration.' });
        const { html } = await view();
        expect(cards(html)).toHaveLength(1);
        expect(html).toContain(`data-mail-entry="${mail.id}"`);
        expect(html).toContain('wren → atlas');
        expect(html).toContain(`data-chat-time="${T}"`);
        expect(html).toContain('Review the patch then check the migration.');
        expect(html).toContain(`data-open-mail="${mail.id}"`);
        expect(html).toContain('data-mail-receipt="waiting"');
        expect(html).toContain('Waiting');
        // Both participants see the same mail record, rather than another generated message.
        expect(cards((await view([], sender)).html)).toHaveLength(1);
    });

    it.each(['provider accepted', 'agent pulled'] as const)('%s moves the same card from waiting to delivered using existing readAt', async (via) => {
        const mail = await inbox.send({ from: sender, to: recipient, text: 'The full mail is ready.' });
        expect((await view()).html).toContain('data-mail-receipt="waiting"');
        if (via === 'provider accepted') await inbox.markDelivered(recipient, [mail.id]);
        else await inbox.receive({ participant: recipient });
        const { html, thread, told } = await view();
        expect(cards(html)).toHaveLength(1);
        expect(thread.messages[0]!.id).toBe(mail.id);
        expect(told).toEqual([expect.stringContaining('Delivered.')]);
        expect(html).not.toContain('data-mail-receipt="read"');
        expect(inbox.all()[0]!.readAt).not.toBeNull();
    });

    it('waiting includes the recorded refusal as text, and delivery removes the stale reason', async () => {
        const mail = await inbox.send({ from: sender, to: recipient, text: 'Still waiting.' });
        await inbox.recordDeliveryRefusal(recipient, [mail.id], { attempts: 5, reason: 'Provider <busy> & not ready' });
        const waiting = (await view()).html;
        expect((await view()).told[0]).not.toContain('Delivered');
        expect(waiting).toContain('data-mail-receipt="refused"');
        expect(waiting).toContain('Provider &lt;busy&gt; &amp; not ready');
        expect(waiting).not.toContain('<busy>');
        await inbox.markDelivered(recipient, [mail.id]);
        expect((await view()).told).toEqual([expect.stringContaining('Delivered.')]);
        expect((await view()).html).not.toContain('not ready');
    });

    it('a provider notice adds neither a nudge row nor a second copy of the arriving card', async () => {
        const mail = await inbox.send({ from: sender, to: recipient, text: 'One mail, one card.' });
        const { html, thread } = await view([{ id: 'provider-notice', at: T + 1, event: { kind: 'message', speaker: 'peer', peerName: 'genie', text: 'AgentInbox delivery: 1 message', mail: [{ id: mail.id, from: sender, fromName: 'wren', text: mail.text, sentAt: mail.sentAt }] } }]);
        expect(cards(html)).toHaveLength(1);
        expect(thread.messages.map((m) => m.id)).toEqual([mail.id]);
        expect(html).not.toContain('data-who="delivery"');
        expect(html).not.toContain('told atlas about');
        expect(html).not.toContain('AgentInbox delivery:');
    });

    it('legacy count nudges are hidden, while an ordinary peer message remains visible', async () => {
        const { html } = await view([
            { id: 'old-nudge', at: T, event: { kind: 'message', speaker: 'peer', peerName: 'genie', text: 'You have 1 unread AgentInbox message; collect it with agentinbox receive.' } },
            { id: 'real-peer', at: T + 1, event: { kind: 'message', speaker: 'peer', peerName: 'wren', text: 'Please review the AgentInbox change.' } },
        ]);
        expect(html).not.toContain('collect it with agentinbox receive');
        expect(html).toContain('Please review the AgentInbox change.');
    });

    it('the live ledger window does not let a nudge hide an arriving card at a new turn boundary', async () => {
        const mail = await inbox.send({ from: sender, to: recipient, text: 'Arriving at a quiet turn.' });
        const { thread, html } = await view([
            { id: 'old-reply', at: T - 10, event: { kind: 'message', speaker: 'agent', peerName: null, text: 'Earlier work.' } },
            { id: 'new-turn', at: T + 1, event: { kind: 'turn', n: 2, by: null } },
            { id: 'provider-notice', at: T + 2, event: { kind: 'message', speaker: 'peer', peerName: 'genie', text: 'AgentInbox delivery: 1 message', mail: [{ id: mail.id, from: sender, fromName: 'wren', text: mail.text, sentAt: mail.sentAt }] } },
        ], recipient, 1);
        expect(thread.messages.filter(m => m.mailId === mail.id)).toHaveLength(1);
        expect(cards(html)).toHaveLength(1);
        expect(html).not.toContain('told atlas');
    });

    it('an observed recipient also sees a peer card at arrival, then delivered after its inbox receive', async () => {
        const mail = await inbox.send({ from: sender, to: recipient, text: 'Mail for the Take Over agent.' });
        const readObserved = observedMail as (recent: readonly MailLike[] | null, id: string, name: string, peers?: readonly AgentRow[]) => ReturnType<typeof observedMail>;
        const render = () => drawn(<ChatFlyout thread={{ agentId: recipient, name: 'atlas', fidelity: 'observed', ...readObserved(chatCommsOf(inbox.involving(recipient)), recipient, 'atlas', agents) }} onSend={() => {}} />);
        const waiting = await render();
        expect(waiting.html).toContain('data-mail-receipt="waiting"');
        expect(waiting.html).toContain('wren → atlas');
        expect(waiting.told).toEqual(['wren → atlas']);
        await inbox.receive({ participant: recipient });
        const { html, told } = await render();
        expect(cards(html)).toHaveLength(1);
        expect(html).toContain(`data-mail-entry="${mail.id}"`);
        expect(told, 'there is no AgentInbox to open it in here, and it is reached with the keyboard all the same').toEqual([expect.stringContaining('Delivered.')]);
        expect(html).not.toContain('data-chat-read=');
    });
});
