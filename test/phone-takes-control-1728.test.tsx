// @vitest-environment happy-dom
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act, useSyncExternalStore, type ComponentType, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Baton, PairingPins } from '../src/core/remote.js';
import * as control from '../src/core/remote.js';
import { inMemoryPair } from '../src/core/remote-protocol.js';
import type { ChatSendOutcome } from '../src/core/chat-send.js';
import { SendGrace, type HeldSend } from '../src/core/send-grace.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost, type HostApi } from '../src/main/remote-host.js';
import * as held from '../src/renderer/components/ChatHeldSend.js';
import { MobileAgent, MobileShell } from '../src/renderer/components/MobileShell.js';
import { AgentWindows, connectRemote } from '../src/renderer/remote-bridge.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';

/**
 * A PHONE THAT CAME WHILE ANOTHER COMPUTER WAS DRIVING (Tynn #1728). It was refused control then, and nothing gave it when that computer
 * left: every message was refused with "take the baton to make changes", and there was no button. A connection with Control has full control.
 */
type Options = NonNullable<Parameters<typeof connectRemote>[3]>;
type Accept = (c: ReturnType<typeof inMemoryPair>['server'] & { preAuth?: unknown }) => void;
let dir: string, devices: DeviceStore, accept: Accept;
const calls: Array<{ method: string; args: unknown[] }> = [];
const api: HostApi = {
    invoke: async (method, args) => { calls.push({ method, args }); return { ok: true }; },
    onEvent: () => () => {},
    workspaceOfAgent: () => 'w1',
};
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 2)); };
const prompts = () => calls.filter((c) => c.method === 'prompt').map((c) => c.args[1]);

beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    calls.length = 0;
    dir = await mkdtemp(join(tmpdir(), 'genie2-phone-control-'));
    devices = await DeviceStore.open(dir, { now: () => 1, random: () => 'tok' });
    new RemoteHost({ api, hostName: 'alphar', baton: new Baton(), pins: new PairingPins({ now: () => 1, random: () => 0.5 }), devices, confirm: allowEveryPairing, transport: { onConnection: (cb) => { accept = cb as unknown as Accept; return () => {}; } } });
});
afterEach(async () => { document.body.replaceChildren(); await devices.flushed(); await rm(dir, { recursive: true, force: true }); });

const phoneOptions = (): Options => ({ profile: 'mobile', windows: new AgentWindows() });
/** One connected as the app connects it: the phone asks for control once it is in, a desktop window at its welcome. */
async function connected(label: string, options: Options, grant: object = {}) {
    const pair = inMemoryPair(), asked: string[] = [], send = pair.client.send.bind(pair.client);
    accept({ ...pair.server, preAuth: { kind: 'relay', label, isOwner: true, workspaceId: null, readonly: false, ...grant } });
    const remote = connectRemote({ ...pair.client, send: (text: string) => { const m = JSON.parse(text) as { method?: string }; if (m.method) asked.push(m.method); send(text); } }, { kind: 'relay' }, label, options);
    expect(await remote.ready).toEqual({ ok: true });
    if (options.profile === 'mobile') await remote.takeBaton();
    await settle();
    return { remote, asked, lost: () => pair.server.close() };
}

describe('a phone that came while another computer was driving (Tynn #1728)', () => {
    it.each(['leaves', 'loses its link'])('that computer %s: a message from the phone reaches the agent, once, with no step and no reload', async (how) => {
        const laptop = await connected('laptop', { drive: true }), phone = await connected('phone', phoneOptions());
        expect([laptop.remote.state().driving, phone.remote.state().driving], 'CONTROL: the laptop drives').toEqual([true, false]);
        if (how === 'leaves') laptop.remote.close(); else laptop.lost();
        await settle();
        expect(await phone.remote.bridge.prompt('agent_a', 'hello')).toEqual({ ok: true });
        await settle();
        expect(prompts()).toEqual(['hello']);
        expect(phone.remote.state()).toMatchObject({ driving: true, lastRefusal: null, needsBaton: false });
    });

    it('the same for a window of another computer, also after it was refused once', async () => {
        const laptop = await connected('laptop', { drive: true }), desk = await connected('desk', { drive: true });
        expect(await desk.remote.bridge.prompt('agent_a', 'too early')).toMatchObject({ ok: false });
        laptop.remote.close();
        await settle();
        expect(await desk.remote.bridge.prompt('agent_a', 'now')).toEqual({ ok: true });
        await settle();
        expect(prompts()).toEqual(['now']);
        expect(desk.remote.state()).toMatchObject({ driving: true, lastRefusal: null, needsBaton: false });
    });

    it('two pressed one after the other arrive once each, in that order', async () => {
        const laptop = await connected('laptop', { drive: true }), phone = await connected('phone', phoneOptions());
        laptop.remote.close();
        await settle();
        expect(await Promise.all(['one', 'two'].map((t) => phone.remote.bridge.prompt('agent_a', t)))).toEqual([{ ok: true }, { ok: true }]);
        expect(prompts()).toEqual(['one', 'two']);
    });

    it('it takes nothing by itself: not when the other one leaves, which may be back in a second, and not for the size of a terminal', async () => {
        const laptop = await connected('laptop', { drive: true }), phone = await connected('phone', phoneOptions());
        laptop.remote.close();
        await settle();
        phone.remote.bridge.terminals.resize('term_1', 80, 24);
        await settle();
        expect(phone.remote.state().driving).toBe(false);
        expect((await connected('laptop', { drive: true })).remote.state().driving).toBe(true);
    });

    it('while the other one drives it is not taken from it: refused in plain words, and Take control cures it', async () => {
        await connected('laptop', { drive: true });
        const phone = await connected('phone', phoneOptions());
        expect(await phone.remote.bridge.prompt('agent_a', 'hello')).toEqual({ ok: false, reason: 'laptop is driving. Take control to make changes.' });
        expect(phone.remote.state()).toMatchObject({ lastRefusal: 'laptop is driving. Take control to make changes.', needsBaton: true });
        expect(await phone.remote.takeBaton({ force: true })).toEqual({ ok: true });
        expect(await phone.remote.bridge.prompt('agent_a', 'hello')).toEqual({ ok: true });
        expect(prompts()).toEqual(['hello']);
    });

    it('control that cannot be taken: who has full control drives, and the window says that in place of a button that does nothing', async () => {
        await connected('phone', phoneOptions());
        const guest = await connected('guest', { drive: true }, { isOwner: false, workspaceId: 'w1' });
        expect(await guest.remote.bridge.prompt('agent_a', 'hello')).toEqual({ ok: false, reason: 'phone is driving. Take control to make changes.' });
        const why = 'phone is driving alphar, and only someone with full control of it can take control from them';
        expect(await guest.remote.takeBaton({ force: true })).toEqual({ ok: false, reason: why });
        expect(guest.remote.state()).toMatchObject({ lastRefusal: why, needsBaton: false });
        expect(prompts()).toEqual([]);
    });
    it('CONTROL: a window that asks for control by itself and does not get it says nothing', async () => {
        await connected('phone', phoneOptions());
        const guest = await connected('guest', { drive: true }, { isOwner: false, workspaceId: 'w1' });
        expect([guest.asked.includes('baton.take'), guest.remote.state().lastRefusal]).toEqual([true, null]);
    });

    it('CONTROL: one that may only look asks for no control, and changes nothing', async () => {
        const pat = await connected('pat', { drive: true }, { isOwner: false, readonly: true }), before = pat.asked.filter((m) => m === 'baton.take').length;
        expect(await pat.remote.bridge.prompt('agent_a', 'hello')).toMatchObject({ ok: false });
        expect(pat.asked.filter((m) => m === 'baton.take')).toHaveLength(before);
        expect(prompts()).toEqual([]);
    });

    it('what two Genies say to each other is not shown, and every other reason is as it was', () => {
        expect(control.controlWords('nobody is driving alphar; take the baton to make changes')).toBe('Nobody is driving alphar. Take control to make changes.');
        expect(control.controlWords('the connection closed')).toBe('the connection closed');
    });
});

describe('what the person sees of it', () => {
    const refused = (reason: string): HeldSend => ({ id: 'send_1', chat: 'agent_a', text: 'hello', until: 0, sending: false, stage: 'refused', reason });
    const draw = (node: ReactNode) => { const at = document.body.appendChild(document.createElement('div')); act(() => { createRoot(at).render(node); }); return at; };

    it('the button under the message takes control, and then sends it', async () => {
        const order: string[] = [];
        const line = (reason: string) => (
            <held.TakeControlContext.Provider value={async () => { order.push('control'); }}>
                <held.ChatSendLine send={refused(reason)} onUndo={() => {}} onRemove={() => {}} onNotSent={() => {}} onSendNow={() => { order.push('send'); }} />
            </held.TakeControlContext.Provider>
        );
        const button = draw(line('laptop is driving. Take control to make changes.')).querySelector<HTMLButtonElement>('[data-action="send-again"]')!;
        expect(button.textContent).toBe('Take control and send');
        await act(async () => { button.click(); });
        expect(order).toEqual(['control', 'send']);
        const other = draw(line('the connection closed')).querySelector<HTMLButtonElement>('[data-action="send-again"]')!;
        expect(other.textContent).toBe('Send again');
        await act(async () => { other.click(); });
        expect(order).toEqual(['control', 'send', 'send']);
    });

    it('control that cannot be taken: the message says why, it is not sent, and the button is Send again', async () => {
        const why = 'phone is driving alphar, and only someone with full control of it can take control from them', grace = new SendGrace(() => {}), went: string[] = [];
        let full = false, driving = false;
        const deliver = async (): Promise<ChatSendOutcome> => { went.push('sent'); return driving ? { kind: 'sent' } : { kind: 'failed', reason: 'phone is driving. Take control to make changes.' }; };
        await act(async () => { grace.send('agent_a', 'hello', { deliver }); grace.flush(); });
        const Line = () => { useSyncExternalStore((fn) => grace.subscribe(fn), () => grace.held('agent_a')[0]); return (
            <held.TakeControlContext.Provider value={async () => { driving = full; return full ? { ok: true } : { ok: false, reason: why }; }}>
                <held.ChatSendLine send={grace.held('agent_a')[0]!} refused={grace.held('agent_a')[0]!.reason} onUndo={() => {}} onRemove={() => {}} onSendNow={(id) => { grace.sendNow(id, deliver); }} onNotSent={(id, reason) => { grace.notSent(id, reason); }} />
            </held.TakeControlContext.Provider>
        ); };
        const at = draw(<Line />), button = () => at.querySelector<HTMLButtonElement>('[data-action="send-again"]')!;
        expect([went.length, button().textContent], 'CONTROL').toEqual([1, 'Take control and send']);
        await act(async () => { button().click(); });
        expect([went.length, at.textContent, button().textContent]).toEqual([1, `${why}Send againEdit`, 'Send again']);
        // Full control was given to this person since: Send again sends and takes nothing from anyone unasked; refused, it offers to take control, and that goes.
        full = true;
        await act(async () => { button().click(); });
        expect([went.length, driving, button().textContent]).toEqual([2, false, 'Take control and send']);
        await act(async () => { button().click(); });
        expect([went.length, driving, grace.held('agent_a').some((h) => h.stage === 'refused')]).toEqual([3, true, false]);
    });

    it('on an agent’s page the refusal is said where its message does not say it: a refused one of another agent is not on this page', async () => {
        const reason = 'laptop is driving. Take control to make changes.', grace = new SendGrace(() => {});
        const Agent = MobileAgent as unknown as ComponentType<Record<string, unknown>>;
        const session = { running: true, turnState: 'idle', pendingApproval: null, failure: null, plan: null, startedAt: null };
        const pageOf = (id: string) => draw(<Agent detail={{ agent: { id, name: id, provider: 'claude', fidelity: 'declared', cwd: '/w' }, session, rows: [], turns: 0, cost: null, refusal: null }} sends={grace} sending={false} control={{ refusal: reason, driver: 'laptop', onTakeControl: () => {}, onDismiss: () => {} }} onBack={() => {}} onSend={() => {}} onStart={() => {}} />);
        await act(async () => { grace.send('agent_a', 'hello', { deliver: async () => ({ kind: 'failed', reason }) }); grace.flush(); });
        expect(grace.held('agent_a').map((h) => h.stage), 'CONTROL').toEqual(['refused']);
        const bar = (at: HTMLElement) => at.querySelector('[data-remote-refusal]')?.textContent ?? null;
        expect(bar(pageOf('agent_b'))).toContain(reason);
        const own = pageOf('agent_a');
        expect([bar(own), own.textContent!.split(reason).length], 'once, on the message').toEqual([null, 2]);
        // Another panel of the same page does not show the message.
        act(() => { own.querySelector<HTMLElement>('[data-mobile-panel-tab="agents"]')!.click(); });
        expect(bar(own)).toContain(reason);
    });

    it('the phone’s first page says who drives, once, with the button', () => {
        const take = vi.fn(), refusal = 'laptop is driving. Take control to make changes.';
        const at = draw(<MobileShell host="alphar" locked={false} refusal={refusal} control={{ refusal, driver: 'laptop', onTakeControl: take, onDismiss: () => {} }} items={[]} answering={null} onAnswer={() => {}} onDisconnect={() => {}} workspaces={[]} />);
        expect(at.textContent!.split(refusal)).toHaveLength(2);
        act(() => { at.querySelector<HTMLButtonElement>('[data-action="take-control"]')!.click(); });
        expect(take).toHaveBeenCalledOnce();
    });
});
