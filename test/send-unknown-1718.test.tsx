// @vitest-environment happy-dom
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act, forwardRef, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deliverChat } from '../src/core/chat-send.js';
import { chatThreadFrom } from '../src/core/chat-view.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { SessionHost } from '../src/main/session-host.js';
import { resourceDoor } from './support/local-resource-door.js';

/**
 * WHETHER IT ARRIVED IS NOT KNOWN (Tynn #1718): the connection went between the message and its answer. The chat says that, and not that it
 * was not sent; and the same message sent again under the same id is given to the agent once.
 */
const seen = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock('@particle-academy/react-fancy', async (original) => ({
    ...(await original<typeof import('@particle-academy/react-fancy')>()),
    PromptInput: forwardRef((props: Record<string, unknown>, _ref) => { seen.push(props); return null; }),
}));
const { ChatFlyout: Flyout } = await import('../src/renderer/components/ChatFlyout.js');
const ChatFlyout = Flyout as unknown as ComponentType<Record<string, unknown>>;
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });
const ID = '5f0c1a52-made-up-1718';

describe('what the window hears', () => {
    const door = async (promptWith: (...a: unknown[]) => unknown) => resourceDoor(cleanups as Array<() => Promise<void>>, {}, { host: { subscribe: () => () => {}, start: () => ({ ok: true }), stop: () => true, cancel: () => ({ ok: true }), resumeLimit: () => {}, prompt: () => true, answerApproval: () => ({ ok: false }), resolvePrompt: () => ({ ok: true }), promptWith } });
    it('the connection went after the message and before the answer: it is lost, not refused', async () => {
        const f = await door(() => new Promise(() => {})), c = await f.client();
        const answer = c.bridge.prompt('agent_a', 'hello', undefined, ID);
        await vi.waitFor(() => expect(f.calls.some((x) => x.method === 'prompt')).toBe(true));
        c.close();
        expect(await answer).toMatchObject({ ok: false, lost: true });
    });
    it('CONTROL: sent when the connection is gone already, it never left: refused, nothing lost', async () => {
        const f = await door(() => ({ ok: true })), c = await f.client();
        c.close();
        await new Promise((r) => setTimeout(r, 20));
        const answer = await c.bridge.prompt('agent_a', 'hello', undefined, ID);
        expect(answer.ok).toBe(false);
        expect(answer).not.toHaveProperty('lost');
    });
    it('the outcome says that it is not known; a refusal is a refusal', async () => {
        const ports = { mail: async () => undefined, keepUndelivered: () => {} };
        expect(await deliverChat({ kind: 'prompt' }, 'x', [], { ...ports, prompt: async () => ({ ok: false, reason: 'the connection closed', lost: true as const }) })).toEqual({ kind: 'failed', reason: 'the connection closed', unknown: true });
        expect(await deliverChat({ kind: 'prompt' }, 'x', [], { ...ports, prompt: () => Promise.reject(new Error('host gone')) })).toEqual({ kind: 'failed', reason: 'host gone', unknown: true });
        expect(await deliverChat({ kind: 'prompt' }, 'x', [], { ...ports, prompt: async () => ({ ok: false, reason: 'no room' }) })).toEqual({ kind: 'failed', reason: 'no room' });
        expect(await deliverChat({ kind: 'inbox', to: 'w:claude:wren' }, 'x', [], { ...ports, prompt: null, mail: () => Promise.reject(Object.assign(new Error('the connection closed'), { lost: true })) })).toEqual({ kind: 'failed', reason: 'the connection closed', unknown: true });
    });
});

it('the chat says that Genie cannot tell, and never that it was not sent', async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const box = document.createElement('div'); document.body.appendChild(box);
    const root = createRoot(box); cleanups.push(() => { act(() => root.unmount()); box.remove(); });
    act(() => root.render(<ChatFlyout thread={{ agentId: 'agent_a', name: 'atlas', fidelity: 'declared', unread: null, messages: [], loaded: true }} onSend={async () => ({ kind: 'failed', reason: 'the connection closed', unknown: true })} onClose={() => {}} />));
    await act(async () => { (seen.at(-1)!['onSubmit'] as (t: string, f: unknown[]) => unknown)('please look', []); await new Promise((r) => setTimeout(r, 20)); });
    const text = box.querySelector('[data-who="you"]')!.textContent!;
    expect(text).toContain('Genie cannot tell whether it arrived: the connection closed');
    expect(text).not.toContain('Not sent');
    expect(box.querySelector('[data-action="send-again"]')).not.toBeNull();
});

describe('sent again under the same id', () => {
    async function open() {
        const dir = await mkdtemp(join(tmpdir(), 'genie-send-again-')), given: string[] = [];
        let refuses = false;
        const host = new SessionHost({
            userData: dir, processTree: { snapshot: () => [], killTree: () => ({ killed: 0, refused: false }) },
            driverFor: () => () => ({ start() {}, kill() {}, cancel() {}, cliSessionId: null, prompt(text: unknown) { if (refuses) throw new Error('not now'); given.push(JSON.stringify(text)); } }),
        });
        const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', name: 'worker', provider: 'claude' });
        expect(host.start(record, dir)).toEqual({ ok: true });
        cleanups.push(async () => { host.stopAll(); await host.settled(); await rm(dir, { recursive: true, force: true }); });
        const yours = () => chatThreadFrom({ agent: { ...record, fidelity: 'declared' }, session: host.probe(record.id), rows: host.ledgerFor(record.id) } as never, record.id, [], Date.now).messages.filter((m) => m.who === 'you').length;
        return { host, record, given, yours, refuse: (on: boolean) => { refuses = on; } };
    }
    it('one the host has is not given to the agent a second time, and is said to be there', async () => {
        const s = await open();
        expect(await s.host.promptWith(s.record.id, 'hello', [], 'you', ID)).toEqual({ ok: true });
        expect(await s.host.promptWith(s.record.id, 'hello', [], 'you', ID)).toEqual({ ok: true });
        expect(s.given.filter((t) => t.includes('hello'))).toHaveLength(1);
        expect(s.yours()).toBe(1);
    });
    it('CONTROL: the same words under another id are another message', async () => {
        const s = await open();
        await s.host.promptWith(s.record.id, 'hello', [], 'you', ID);
        await s.host.promptWith(s.record.id, 'hello', [], 'you', `${ID}-2`);
        expect(s.yours()).toBe(2);
    });
    it('one that was refused goes when it is sent again', async () => {
        const s = await open();
        s.host.stop(s.record.id);
        expect((await s.host.promptWith(s.record.id, 'hello', [], 'you', ID)).ok).toBe(false);
        expect(s.host.start(s.record, '.')).toBeDefined();
        await vi.waitFor(async () => expect(await s.host.promptWith(s.record.id, 'hello', [], 'you', ID)).toEqual({ ok: true }));
        expect(s.yours()).toBe(1);
    });
});
