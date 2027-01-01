// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppMcpServers } from '../src/renderer/components/AppMcpServers.js';

/** THE ADDRESS A PERSON TYPES STAYS THEIRS (Tynn #1033, #1287): it goes once it is added, and only that one. */
type Done = { ok: true } | { ok: false; reason: string };
const ONE = 'http://127.0.0.1:7000/mcp', OTHER = 'http://127.0.0.1:7100/mcp';
let root: Root, page: HTMLElement, answer: (done: Done) => void, asked: unknown[];
const field = () => page.querySelector<HTMLInputElement>('[data-field="app-mcp-url"]')!;
const type = (text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), text);
    field().dispatchEvent(new Event('input', { bubbles: true }));
});
const add = () => act(async () => { page.querySelector<HTMLButtonElement>('[data-action="app-mcp-add-address"]')!.click(); });
const said = (done: Done) => act(async () => { answer(done); await new Promise((r) => { setTimeout(r, 0); }); });

beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    page = document.body.appendChild(document.createElement('div')); asked = [];
    root = createRoot(page);
    const nothing = { trusted: true, servers: [], found: [], silent: [] };
    await act(async () => { root.render(<AppMcpServers agentId="a1" agentName="scout" servers={[]} choices={{}} look={async () => nothing} onChange={(change) => { asked.push(change); return new Promise((r) => { answer = r; }); }} onSwitch={async () => ({ ok: true })} />); });
});
afterEach(async () => { await act(async () => { root.unmount(); }); page.remove(); });

describe('the field for an address', () => {
    it('what was added is taken out of it', async () => {
        await type(ONE); await add();
        expect(asked).toEqual([{ add: { url: ONE } }]);
        await said({ ok: true });
        expect(field().value).toBe('');
    });
    it('after a no it still says what was typed', async () => {
        await type(ONE); await add(); await said({ ok: false, reason: 'It has it already.' });
        expect(field().value).toBe(ONE);
    });
    it('what was typed while the first was being added stays', async () => {
        await type(ONE); await add(); await type(OTHER); await said({ ok: true });
        expect(field().value).toBe(OTHER);
    });
});
