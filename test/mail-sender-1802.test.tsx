// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chatCommsOf, chatThreadFrom } from '../src/core/chat-view.js';
import type { AgentRow } from '../src/core/dashboard-view.js';
import type { AgentDetail } from '../src/renderer/bridge.js';
import { ChatMessages } from '../src/renderer/components/ChatFlyout.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * WHOSE AGENT WROTE (Tynn #1802). In the chat's list of AgentInbox messages an agent of another person is `name@workspace@person`; where
 * room is short the workspace gives way first and the person last, and pointing at the row or reaching it with the keyboard says both
 * ends whole. What gives way is measured in the real app (scripts/chat-mail-cdp.mjs); here is what it is made of.
 */
registerAppIcons();
const T = new Date(2026, 9, 11, 12, 31).getTime(), HELPER = 'peer:ws_visiting:helper@sample-project';
const row = (id: string, name: string) => ({ id, name, provider: 'claude', workspaceId: 'ws' } as unknown as AgentRow);
type Sent = Parameters<typeof chatCommsOf>[0][number];
const mail = (id: string, over: Partial<Sent> = {}): Sent => ({ id, from: 'a2', to: 'a1', text: `words of ${id}`, sentAt: new Date(T).toISOString(), readAt: 'read', ...over });
const theirs = (id: string, over: Partial<Sent> = {}) => mail(id, { from: HELPER, origin: { stationName: 'Visiting Person' }, ...over });
const ours = (id: string) => mail(id, { from: 'a1', to: HELPER, outbound: { stationName: 'Visiting Person' } });
let root: Root, box: HTMLElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { root.unmount(); }); document.body.innerHTML = ''; });
const draw = async (comms: readonly Sent[], canOpen = true) => {
    const detail = { agent: { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }, session: null, turns: 0, cost: null, refusal: null, rows: [], comms: chatCommsOf(comms) } as unknown as AgentDetail;
    const thread = chatThreadFrom(detail, 'a1', [row('a1', 'atlas'), row('a2', 'wren')], () => T);
    await act(async () => { root.render(<ChatMessages messages={thread.messages} thread={thread} refs={undefined as never} mailOnly={false} {...(canOpen ? { onOpenMail: () => {} } : {})} />); });
    await act(async () => { document.querySelector<HTMLElement>('[data-action="mail-line"]')?.click(); });
};
const entry = (id: string) => document.querySelector<HTMLElement>(`[data-mail-entry="${id}"]`)!;
const part = (at: Element, name: string) => at.querySelector<HTMLElement>(`[data-mail-${name}]`);
const gives = (at: Element, name: string) => Number(part(at, name)?.style.flexShrink);
const tip = () => document.querySelector('[role="tooltip"]')?.textContent ?? null;
const wait = () => act(async () => { await new Promise((r) => setTimeout(r, 300)); });

describe('an agent of another person', () => {
    it.each([['what it wrote', theirs('m1'), 'helper@sample-project@Visiting Person → atlas'], ['what it was sent', ours('m1'), 'atlas → helper@sample-project@Visiting Person']])('%s: its name, its workspace and the person are parts of their own, and nothing is said differently', async (_, m, whole) => {
        await draw([m, mail('m2')]);
        expect(['agent', 'workspace', 'person'].map((p) => part(entry('m1'), p)?.textContent)).toEqual(['helper', '@sample-project', '@Visiting Person']);
        expect(part(entry('m1'), 'ends')?.textContent).toBe(whole);
    });
    it('the workspace gives way first, then the names of the agents, and the person last', async () => {
        await draw([theirs('m1'), mail('m2')]);
        const at = entry('m1');
        // So far apart that what comes later loses less than a part of a pixel, which would already cut a letter.
        expect(gives(at, 'workspace') / gives(at, 'agent')).toBeGreaterThanOrEqual(1e5);
        expect(gives(at, 'here')).toBe(gives(at, 'agent'));
        expect(gives(at, 'agent') / gives(at, 'person')).toBeGreaterThanOrEqual(1e5);
    });
    it('the same where one mail is the whole line', async () => {
        await draw([theirs('m1')]);
        const line = document.querySelector('[data-mail-words]')!;
        expect([part(line, 'person')?.textContent, line.textContent]).toEqual(['@Visiting Person', 'helper@sample-project@Visiting Person → atlas: words of m1, 12:31']);
    });
    it('a contact’s agent is called what it was called then; a name without a workspace has none', async () => {
        await draw([theirs('m1', { origin: { stationName: 'Visiting Person', agentName: 'scout' } }), theirs('m2', { origin: { stationName: 'Visiting Person', agentName: 'scout@maps' } })]);
        expect(['m1', 'm2'].map((id) => ['agent', 'workspace', 'person'].map((p) => part(entry(id), p)?.textContent ?? null))).toEqual([['scout', null, '@Visiting Person'], ['scout', '@maps', '@Visiting Person']]);
    });
});

describe('who wrote to whom, whole', () => {
    it('on reaching the entry with the keyboard, and on pointing at it', async () => {
        await draw([theirs('m1'), mail('m2')]);
        const open = entry('m1').querySelector<HTMLElement>('[data-open-mail]')!;
        await act(async () => { open.focus(); }); await wait();
        expect(tip()).toContain('helper@sample-project@Visiting Person → atlas');
        await act(async () => { open.blur(); });
        expect(tip()).toBeNull();
        await act(async () => { open.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); }); await wait();
        expect(tip()).toContain('helper@sample-project@Visiting Person → atlas');
        // One box at a time: the system's own would lie over it.
        expect([open.getAttribute('title'), entry('m1').getAttribute('title')]).toEqual([null, null]);
    });
    it('also where the entry opens nothing (the phone)', async () => {
        await draw([theirs('m1'), mail('m2')], false);
        await act(async () => { part(entry('m1'), 'ends')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); }); await wait();
        expect(tip()).toContain('helper@sample-project@Visiting Person → atlas');
    });
});

it('mail on this computer is as short as it was: two names, nothing else', async () => {
    await draw([mail('m1'), mail('m2')]);
    expect(entry('m1').querySelector('[data-mail-ends]')).toBeNull();
    expect(entry('m1').textContent).toMatch(/^wren → atlaswords of m1/);
});
