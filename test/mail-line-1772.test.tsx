// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chatCommsOf, chatThreadFrom, observedMail, type MailLike } from '../src/core/chat-view.js';
import type { AgentRow } from '../src/core/dashboard-view.js';
import type { AgentDetail } from '../src/renderer/bridge.js';
import { ChatFlyout, ChatMessages } from '../src/renderer/components/ChatFlyout.js';
import { ChatMailRow } from '../src/renderer/components/ChatMail.js';
import { MobileAgent } from '../src/renderer/components/MobileShell.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * AGENTS' MAIL IS ONE THIN LINE IN THE CHAT (Tynn #1772). However many came between two messages, they are one line of one row; a press
 * opens the list, and each entry its message in the AgentInbox. What the person wrote stays as their words, a council's mail is a
 * sentence and never JSON, and one that could not be delivered is seen without opening anything.
 */
registerAppIcons();
const at = (h: number, m: number) => new Date(2026, 9, 11, h, m).getTime(), T = at(12, 31);
const row = (id: string, name: string): AgentRow => ({ id, name, provider: 'claude', workspaceId: 'ws', fidelity: 'declared', state: 'working', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null });
const ROWS = [row('a1', 'atlas'), row('a2', 'wren'), row('a3', 'vesper')];
type Sent = Parameters<typeof chatCommsOf>[0][number];
const mail = (id: string, when: number, over: Partial<Sent> = {}): Sent => ({ id, from: 'a2', to: 'a1', text: `words of ${id}`, sentAt: new Date(when).toISOString(), readAt: 'read', ...over });
const said = (id: string, when: number, speaker: 'you' | 'agent', text = id) => ({ id, at: when, event: { kind: 'message' as const, speaker, peerName: null, text } });
const thought = (id: string, when: number) => ({ id, at: when, event: { kind: 'think' as const, text: 'a thought' } });
const detail = (rows: readonly unknown[], comms: readonly MailLike[]): AgentDetail => ({ agent: { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }, session: null, turns: 0, cost: null, refusal: null, rows, comms } as unknown as AgentDetail);
let root: Root, box: HTMLElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { root.unmount(); }); document.body.innerHTML = ''; });
const opened: string[] = [];
const draw = (rows: readonly unknown[], comms: readonly Sent[], canOpen = true) => act(async () => {
    opened.length = 0;
    const thread = chatThreadFrom(detail(rows, chatCommsOf(comms)), 'a1', ROWS, () => T);
    root.render(<ChatMessages messages={thread.messages} thread={thread} refs={undefined as never} mailOnly={false} {...(canOpen ? { onOpenMail: (id: string) => { opened.push(id); } } : {})} {...({} as object as { now: number })} />);
});
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const lines = () => all('[data-mail-line]'), words = () => lines().map((l) => l.querySelector('[data-mail-words]')?.textContent);
const press = (el: Element | null | undefined) => { if (!el) throw new Error('nothing to press'); return act(async () => { (el as HTMLElement).click(); }); };
const toggle = (i = 0) => lines()[i]?.querySelector('[data-action="mail-line"]');
const entries = () => all('[data-mail-entry]').map((e) => e.dataset['mailEntry']);
const FIVE = [0, 0, 1, 2, 2].map((m, i) => mail(`m${i + 1}`, T + m * 60_000 + i));

describe('one line', () => {
    it('however many came between two messages: how many, and from when to when', async () => {
        await draw([said('ask', T - 60_000, 'you'), said('answer', at(12, 40), 'agent')], [...FIVE, mail('later', at(12, 41))]);
        expect(words()).toEqual(['5 AgentInbox messages, 12:31 to 12:33', 'wren → atlas: words of later, 12:41']);
        expect(all('[data-chat-message]').map((m) => m.dataset['who'])).toEqual(['you', 'mail', 'agent', 'mail']);
        expect(entries()).toEqual([]);
    });
    it('all in one minute, that minute is said once; thinking and Genie’s own lines among them do not make it two', async () => {
        await draw([said('ask', T - 60_000, 'you'), thought('t1', T + 1), said('answer', at(12, 40), 'agent')], [mail('m1', T), mail('m2', T + 2)]);
        expect(words()).toEqual(['2 AgentInbox messages, 12:31']);
    });
    it('it stands under the message it came after, and new mail changes only its words', async () => {
        const rows = [said('ask', T - 60_000, 'you')];
        await draw(rows, FIVE.slice(0, 2));
        const [ask, line] = all('[data-chat-message]');
        await draw(rows, FIVE);
        expect(all('[data-chat-message]')).toEqual([ask, line]);
        expect(words()).toEqual(['5 AgentInbox messages, 12:31 to 12:33']);
    });
    it('the host sends the last fifty: a line that begins with the oldest of them says that there may be more', async () => {
        await draw([], Array.from({ length: 50 }, (_, i) => mail(`m${i}`, T + i)));
        expect(words()).toEqual(['50+ AgentInbox messages, 12:31']);
    });
});

describe('the list', () => {
    it('a press opens it and another closes it; each entry opens its own message', async () => {
        await draw([], FIVE);
        expect(toggle()?.getAttribute('aria-expanded')).toBe('false');
        await press(toggle());
        expect([toggle()?.getAttribute('aria-expanded'), entries()]).toEqual(['true', ['m1', 'm2', 'm3', 'm4', 'm5']]);
        await press(document.querySelector('[data-open-mail="m3"]'));
        expect(opened).toEqual(['m3']);
        expect(document.querySelector('[data-mail-entry="m3"]')?.textContent).toMatch(/wren → atlas.*words of m3.*12:32/);
        // That it arrived is the usual case and not said: the room is for its words.
        expect(all('[data-mail-receipt]')).toEqual([]);
        await press(toggle());
        expect(entries()).toEqual([]);
    });
    it('stays open while mail comes, also when the oldest leaves', async () => {
        const rows = [said('ask', T - 60_000, 'you')];
        await draw(rows, FIVE); await press(toggle());
        await draw(rows, [...FIVE.slice(1), mail('m6', T + 180_000)]);
        expect(entries()).toEqual(['m2', 'm3', 'm4', 'm5', 'm6']);
    });
    it('with nowhere to open mail the entries are words, no dead buttons', async () => {
        await draw([], FIVE, false); await press(toggle());
        expect([entries().length, all('[data-open-mail]').length]).toEqual([5, 0]);
    });
});

describe('a press on the line of a chat at its end', () => {
    /** A box of 400 px; a message is 100 px high, a line 20 and an entry of its list 26, and nothing is scrolled past the end. */
    const VIEW = 400, high = () => all('[data-chat-message]').reduce((sum, m) => sum + (m.dataset['mailLine'] === undefined ? 100 : 20), 26 * all('[data-mail-entry]').length);
    const box400 = (el: HTMLElement) => {
        let top = 0;
        const within = (to: number) => Math.min(Math.max(0, to), Math.max(0, high() - VIEW));
        Object.defineProperties(el, { scrollHeight: { configurable: true, get: () => Math.max(VIEW, high()) }, clientHeight: { configurable: true, value: VIEW }, scrollTop: { configurable: true, get: () => (top = within(top)), set: (to: number) => { top = within(to); } } });
        el.scrollTop = high();
        return el;
    };
    const ROWS7 = Array.from({ length: 7 }, (_, i) => said(`r${i}`, T - 60_000 + i, 'agent'));
    const drawings: [string, string, (rows: readonly unknown[]) => Promise<void>][] = [
        ['the window', '[data-chat-scroll]', (rows) => act(async () => { root.render(<ChatFlyout thread={{ ...chatThreadFrom(detail(rows, chatCommsOf(FIVE)), 'a1', ROWS, () => T), loaded: true }} onSend={() => {}} onClose={() => {}} />); })],
        ['the phone', '[data-mobile-panel="chat"]', (rows) => act(async () => { root.render(<MobileAgent {...({ detail: detail(rows, chatCommsOf(FIVE)), sending: false, onBack: () => {}, onSend: () => {}, onStart: () => {} } as unknown as Parameters<typeof MobileAgent>[0])} />); })],
    ];
    it.each(drawings)('%s: the list opens below it and what is read stays where it is, also when more is said; closed again, the chat follows as before', async (_, scroller, show) => {
        await show(ROWS7);
        const el = box400(document.querySelector<HTMLElement>(scroller)!);
        await act(async () => { el.dispatchEvent(new Event('scroll', { bubbles: true })); });
        expect(el.scrollTop, 'CONTROL: at its end').toBe(320);
        await press(toggle());
        const more = [...ROWS7, said('later', at(12, 50), 'agent')];
        await show(more);
        expect([entries().length, el.scrollTop]).toEqual([5, 320]);
        await show(ROWS7);
        await press(toggle());
        await show(more);
        expect([entries().length, el.scrollTop]).toEqual([0, 420]);
    });
});

describe('what is never hidden', () => {
    const answer = 'Answer to your question q_90ef0195-4818-43f9-9273-3442f387948c:\n- **Deploy** — Ship it tonight?\n  → Yes\n  Note: after the backup';
    it('the person’s own answer, as their words, between the two lines of the mail around it', async () => {
        await draw([], [mail('m1', T), mail('mine', T + 1, { from: 'human', text: answer }), mail('m2', T + 2)]);
        expect(all('[data-chat-message]').map((m) => [m.dataset['chatMessage'] === 'mine', m.dataset['mailLine'] !== undefined])).toEqual([[false, true], [true, false], [false, true]]);
        const mine = document.querySelector('[data-chat-message="mine"]')!;
        expect(mine.querySelector('[data-mail-preview]')?.textContent).toBe('Deploy: Yes\nafter the backup');
        expect(mine.textContent).toMatch(/^you/);
        await press(mine.querySelector('[data-open-mail="mine"]'));
        expect(opened).toEqual(['mine']);
    });
    it('mail that could not be delivered: how many, beside the count, and why in the list', async () => {
        await draw([], [mail('m1', T), mail('m2', T + 1, { readAt: null }), mail('m3', T + 2, { readAt: null, deliveryRefusal: { attempts: 5, reason: 'wren is paused', at: '' } })]);
        expect(lines()[0]?.querySelector('[data-mail-lost]')?.textContent).toBe('1 not delivered');
        await press(toggle());
        expect(document.querySelector('[data-mail-refusal="m3"]')?.textContent).toBe('wren is paused');
        expect(all('[data-mail-receipt]').map((r) => r.dataset['mailReceipt'])).toEqual(['waiting', 'refused']);
        // One word for one state, on the line and in its list.
        expect(all('[data-mail-receipt]').map((r) => r.textContent)).toEqual(['Waiting', 'Not delivered']);
        // One that arrived says so only when asked: pointed at.
        const told: (string | null)[] = [];
        for (const id of ['m1', 'm2', 'm3']) {
            const entry = document.querySelector<HTMLElement>(`[data-open-mail="${id}"]`)!;
            await act(async () => { entry.focus(); await new Promise((r) => setTimeout(r, 300)); });
            told.push(document.querySelector('[role="tooltip"]')?.textContent ?? null);
            await act(async () => { entry.blur(); });
        }
        expect(told.map((t) => [t?.startsWith('wren → atlas'), t?.includes('Delivered')])).toEqual([[true, true], [true, false], [true, false]]);
    });
    it('in a Take Over agent’s chat, which is its mail with the person: what the two say to each other', async () => {
        const m = observedMail(chatCommsOf([mail('m1', T, { from: 'human' }), mail('m2', T + 1, { from: 'a1', to: 'human', text: 'on it' }), mail('m3', T + 2), mail('m4', T + 3)]), 'a1', 'atlas', ROWS).messages;
        await act(async () => { root.render(<ChatMessages messages={m} thread={{ agentId: 'a1', name: 'atlas', fidelity: 'observed', messages: m } as never} refs={undefined as never} mailOnly {...({} as object as { now: number })} />); });
        expect(all('[data-chat-message]').map((x) => x.dataset['mailLine'] ?? x.dataset['chatMessage'])).toEqual(['m1', 'm2', '2']);
    });
});

describe('Genie’s own mail', () => {
    const app = { source: { workspaceId: 'ws', kind: 'app', id: 'council' }, label: 'Councils', subject: 'Your vote is needed on fancy-dev-kit-0047', level: 'info' };
    const body = (more: object) => JSON.stringify({ event: 'round_opened', council: { id: 'c', name: 'Kit' }, you_are: 'required', ref: 'fancy-dev-kit-0047', ...more }, null, 2);
    const council = (id: string, over: object) => mail(id, T, { from: 'app:ws:council', text: body({}), ...over } as Partial<Sent>);
    it('is its sentence', async () => {
        await draw([], [council('c1', { app })]);
        expect(words()).toEqual(['Councils → atlas: Your vote is needed on fancy-dev-kit-0047, 12:31']);
    });
    it.each([
        ['your vote', body({ tier: 'required' }), 'Your vote is needed on fancy-dev-kit-0047'],
        ['another event', body({ event: 'vote_recorded' }), 'Vote recorded: fancy-dev-kit-0047'],
        ['one without a proposal', JSON.stringify({ event: 'council_joined' }), 'Council joined'],
        ['cut short', body({ event: 'vote_recorded' }).slice(0, -2), 'Vote recorded: fancy-dev-kit-0047'],
        ['anything else', '{"a": 1}', 'Data for the agent'],
    ])('from a Genie that does not send the sentence, never JSON: %s', async (_, text, sentence) => {
        await draw([], [council('c1', { text })]); await press(toggle());
        expect(document.querySelector('[data-mail-entry="c1"] [data-mail-preview]')?.textContent).toBe(sentence);
        expect(document.body.textContent).not.toMatch(/[{}"]/);
    });
});

describe('the phone', () => {
    it('has the same line, a finger high, and its list', async () => {
        await act(async () => { root.render(<MobileAgent {...({ detail: detail([said('ask', T - 60_000, 'you')], chatCommsOf(FIVE)), sending: false, onBack: () => {}, onSend: () => {}, onStart: () => {}, agents: { rows: ROWS, onOpen: () => {} } } as unknown as Parameters<typeof MobileAgent>[0])} />); });
        expect(words()).toEqual(['5 AgentInbox messages, 12:31 to 12:33']);
        expect(toggle()?.className).toContain('min-h-11');
        await press(toggle());
        expect(entries()).toHaveLength(5);
    });
    const LONG = `The suite is through.\n\n${'Each failure has its own note, with what was seen and where. '.repeat(20)}\n\nThe last line of it.`;
    const phone = (comms: readonly Sent[]) => act(async () => { root.render(<MobileAgent {...({ detail: detail([said('ask', T - 60_000, 'you')], chatCommsOf(comms)), sending: false, onBack: () => {}, onSend: () => {}, onStart: () => {}, agents: { rows: ROWS, onOpen: () => {} } } as unknown as Parameters<typeof MobileAgent>[0])} />); });
    const entry = (id: string) => document.querySelector<HTMLElement>(`[data-mail-entry="${id}"] [data-action="mail-entry"]`), whole = () => all('[data-mail-whole]').map((e) => [e.dataset['mailWhole'], e.querySelector('[data-mail-whole-words]')?.textContent]);
    it('has no AgentInbox to open: a press on an entry shows its words whole in place, and another closes it', async () => {
        await phone([mail('m1', T, { text: LONG }), mail('m2', T + 1)]);
        await press(toggle());
        expect(whole()).toEqual([]);
        expect([entry('m1')?.getAttribute('aria-expanded'), entry('m1')?.className.includes('min-h-11')]).toEqual(['false', true]);
        await press(entry('m1'));
        expect(whole()).toEqual([['m1', LONG]]);
        expect(document.querySelector('[data-mail-whole="m1"]')?.textContent).toContain('wren → atlas');
        // The words are read in the chat itself, not in a small box that scrolls inside it.
        expect(document.querySelector('[data-mail-list]')?.className).not.toContain('max-h-64');
        await press(entry('m2'));
        expect(whole().map(([id]) => id), 'what is being read stays open').toEqual(['m1', 'm2']);
        await phone([mail('m1', T, { text: LONG }), mail('m2', T + 1), mail('m3', T + 2)]);
        expect(whole().map(([id]) => id), 'also when more mail comes').toEqual(['m1', 'm2']);
        await press(entry('m1'));
        expect([whole().map(([id]) => id), entry('m1')?.getAttribute('aria-expanded')]).toEqual([['m2'], 'false']);
    });
    it('what was written for a program is its sentence there too, never JSON', async () => {
        await phone([mail('m1', T, { text: JSON.stringify({ event: 'round_opened', tier: 'required', ref: 'orbit-api-0047' }) })]);
        await press(toggle()); await press(entry('m1'));
        expect(whole()).toEqual([['m1', 'Your vote is needed on orbit-api-0047']]);
    });
    it('a Take Over agent’s mail to the person is whole too', async () => {
        const seen = (open: boolean) => act(async () => { root.render(<ChatMailRow m={{ id: 'm1', mailId: 'm1', from: 'atlas → you', text: LONG, delivered: true, person: 'got' }} {...(open ? { onOpenMail: () => {} } : {})} />); });
        await seen(false);
        expect(document.querySelector('[data-mail-preview="m1"]')?.className).not.toContain('line-clamp');
        await seen(true);
        expect(document.querySelector('[data-mail-preview="m1"]')?.className, 'CONTROL: where it opens in the AgentInbox').toContain('line-clamp');
    });
});
