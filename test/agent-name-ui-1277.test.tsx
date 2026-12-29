// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settingsSections } from '../src/core/agent-settings-view.js';
import { HOST_ACTIONS } from '../src/core/host-actions.js';
import { OnlyLookProvider } from '../src/renderer/only-look.js';

/** THE NAME ON AN AGENT'S SETTINGS (Tynn #1277): the field, what the name becomes, and one button that shows what it does. */
const named = async () => { const path: string = '../src/renderer/components/AgentName.js'; return (await import(path) as any).AgentName; };
type Answer = { ok: true; name: string; later?: true } | { ok: false; reason: string };
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let place: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; place = document.createElement('div'); document.body.appendChild(place); root = createRoot(place); });
afterEach(() => { act(() => root.unmount()); place.remove(); });
const flush = () => new Promise((r) => setTimeout(r, 0));
const field = () => place.querySelector<HTMLInputElement>('input')!;
const button = () => place.querySelector<HTMLButtonElement>('[data-action="agent-rename"]');
let id = 0;
async function draw(onRename: (to: string) => Promise<Answer>, over: { name?: string; renaming?: string; look?: string; id?: string; waits?: boolean } = {}) {
    const AgentName = await named(), agentId = over.id ?? `agent-${++id}`;
    act(() => root.render(<OnlyLookProvider reason={over.look ?? null}><AgentName agentId={agentId} name={over.name ?? 'atlas'} renaming={over.renaming} waits={over.waits ?? false} onRename={onRename} /></OnlyLookProvider>));
    return agentId;
}
const type = async (value: string) => { await act(async () => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; set.call(field(), value); field().dispatchEvent(new Event('input', { bubbles: true })); await flush(); }); };
const press = async () => { await act(async () => { button()!.click(); await flush(); }); };

describe('the name', () => {
    it('is a field of General, before the provider, for an agent of a workspace alone', () => {
        const facts = { name: 'kai', workspaceId: 'ws', fidelity: 'declared', provider: 'claude', ops: true, rename: true, model: true, tools: true, autonomous: true, manageTabs: true, drivePages: true, issueWatch: true, persona: true, skills: true } as never as Parameters<typeof settingsSections>[0];
        const general = (f: object) => settingsSections({ ...facts, ...f })[0]!.controls;
        expect(general({})[0]).toBe('name');
        expect(general({ rename: false })).not.toContain('name');
        expect(general({ name: 'genie', workspaceId: '__genie__' })).not.toContain('name');
        expect(HOST_ACTIONS).toHaveProperty(['agent.rename']);
    });
    it('shows the name it has, and there is nothing to press until it is another one', async () => {
        await draw(async () => ({ ok: true, name: 'nova' }));
        expect([field().value, button()]).toEqual(['atlas', null]);
        await type('Atlas ');
        expect(button()).toBeNull();
    });
    it('says what the name becomes and that the files move too; one press asks once', async () => {
        const asked: string[] = []; await draw(async (to) => { asked.push(to); return { ok: true, name: 'nova-two' }; });
        await type('Nova Two');
        expect(place.textContent).toContain('nova-two');
        expect(place.textContent).toMatch(/files move too/);
        await press();
        expect(asked).toEqual(['nova-two']);
    });
    it('refused: the reason stands at the button, and what was typed stays', async () => {
        await draw(async () => ({ ok: false, reason: 'Tynn already has an agent called nova in this project.' })); await type('nova'); await press();
        expect(document.querySelector('[data-action-refused="agent.rename"]')?.textContent).toContain('already has an agent called nova');
        expect(field().value).toBe('nova');
    });
    it('another name from another computer leaves what is being typed (Tynn #1287), and a field nobody typed in follows it', async () => {
        const agentId = await draw(async () => ({ ok: true, name: 'nova' }));
        await draw(async () => ({ ok: true, name: 'nova' }), { name: 'vega', id: agentId });
        expect(field().value).toBe('vega');
        await type('Nova Tw');
        await draw(async () => ({ ok: true, name: 'nova' }), { name: 'orion', id: agentId });
        expect([field().value, button() !== null]).toEqual(['Nova Tw', true]);
    });
    it('renamed: the field says the name it got, also when the press had no answer', async () => {
        const agentId = await draw(async () => ({ ok: true, name: 'nova' })); await type('Nova'); await press();
        await draw(async () => ({ ok: true, name: 'nova' }), { name: 'nova', id: agentId });
        expect([field().value, button()]).toEqual(['nova', null]);
        await type('Vega');
        await draw(async () => ({ ok: true, name: 'vega' }), { name: 'vega', id: agentId });
        expect([field().value, button()]).toEqual(['vega', null]);
    });
    it('renamed with Tynn away: it says that Tynn hears of it later', async () => {
        const agentId = await draw(async () => ({ ok: true, name: 'nova', later: true })); await type('nova'); await press();
        await draw(async () => ({ ok: true, name: 'nova' }), { name: 'nova', id: agentId, waits: true });
        expect(place.querySelector('[role="status"]')?.textContent).toMatch(/Tynn/);
        expect(button()).toBeNull();
    });
    it('...and no longer once Tynn has it, or keeps it for another agent', async () => {
        const agentId = await draw(async () => ({ ok: true, name: 'nova', later: true })); await type('nova'); await press();
        for (const waits of [true, false]) {
            await draw(async () => ({ ok: true, name: 'nova' }), { name: 'nova', id: agentId, waits });
            expect(place.querySelector('[role="status"]') !== null).toBe(waits);
        }
    });
    it('not finished: it says so, and its button goes on with that name', async () => {
        const asked: string[] = []; await draw(async (to) => { asked.push(to); return { ok: true, name: 'nova' }; }, { renaming: 'nova' });
        expect(place.textContent).toMatch(/nova is not finished/);
        expect(button()!.textContent).toBe('Finish renaming');
        await press();
        expect(asked).toEqual(['nova']);
    });
});
