import { afterEach, describe, expect, it, vi } from 'vitest';
import { resourceDoor } from './support/local-resource-door.js';

/**
 * WHAT THE WINDOW HEARS WHEN THE CONNECTION GOES (Tynn #1718): after the message and before the answer it is lost, before the message it is
 * refused. In Node's own environment: on Windows the host's staging area starts a worker, which takes no address made by a stand-in page.
 */
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });
const ID = '5f0c1a52-made-up-1718';

describe('what the window hears', () => {
    const door = async (promptWith: (...a: unknown[]) => unknown) => resourceDoor(cleanups, {}, { host: { subscribe: () => () => {}, start: () => ({ ok: true }), stop: () => true, cancel: () => ({ ok: true }), resumeLimit: () => {}, prompt: () => true, answerApproval: () => ({ ok: false }), resolvePrompt: () => ({ ok: true }), promptWith } });
    it('the connection went after the message and before the answer: it is lost, not refused', async () => {
        const f = await door(() => new Promise(() => {})), c = await f.client();
        const answer = c.bridge.prompt('agent_a', 'hello', undefined, ID);
        await vi.waitFor(() => expect(f.calls.some((x) => x.method === 'prompt')).toBe(true));
        c.close();
        expect(await answer).toMatchObject({ ok: false, lost: true });
    });
    it('the same for a message with a file: lost, not refused', async () => {
        const f = await door(() => new Promise(() => {})), c = await f.client();
        const answer = c.bridge.prompt('agent_a', 'hello', [{ name: 'plan.txt', type: 'text/plain', bytes: new TextEncoder().encode('made up') }], ID);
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
});
