// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newAgentStart, type ProviderNow } from '../src/core/agent-create.js';
import { workspaceSettingsOps } from '../src/main/workspace-reads-api.js';
import { NewAgentModal } from '../src/renderer/components/NewAgentModal.js';

/*
 * WHAT A NEW AGENT STARTS ON (Tynn #1635): the provider set for its workspace, else the general default, when an agent can start on it here. If not, as
 * before, and one line says why.
 */
const all = (now: ProviderNow) => () => now;

describe('the provider that is set', () => {
    it('one that can start here is what the window starts on, and nothing is said', () => {
        expect(newAgentStart('codex', all('here'))).toEqual({ startsOn: 'codex' });
        expect(newAgentStart('claude', all('here'))).toEqual({ startsOn: 'claude' });
    });
    it('one that cannot start: as before, and why, in one line', () => {
        const said = (now: ProviderNow) => newAgentStart('codex', (p) => (p === 'codex' ? now : 'here'));
        expect(said('missing')).toEqual({ startsOn: 'claude', note: 'Codex is set for new agents, but it is not installed on this machine. This one starts on Claude Code unless you choose.' });
        expect(said('signed-out')).toEqual({ startsOn: 'claude', note: 'Codex is set for new agents, but it is not signed in on this machine. This one starts on Claude Code unless you choose.' });
        expect(said('not-looked')).toEqual({ startsOn: 'claude', note: 'Codex is set for new agents, but Genie has not finished checking it. This one starts on Claude Code unless you choose.' });
    });
    it('nothing set, or something Genie does not run: as before, and nothing is said', () => {
        for (const set of [undefined, null, '', 'nonsense', 7]) expect(newAgentStart(set, all('here')), String(set)).toEqual({ startsOn: 'claude' });
        expect(newAgentStart('claude', all('missing'))).toEqual({ startsOn: 'claude' });
    });
});

describe('the host says it with a workspace’s settings', () => {
    const store = (own: Record<string, string>) => ({ snapshotFor: (id: string) => ({ default_agent: 'claude', ...(id === 'shop' ? own : {}) }), workspaceValues: () => ({}), setFor: async () => {}, resetFor: async () => {} });
    it('the workspace’s own first, then the general default', async () => {
        const ops = workspaceSettingsOps(() => store({ default_agent: 'codex' }) as never, all('here'));
        expect(await ops.settings('shop')).toMatchObject({ newAgent: { startsOn: 'codex' } });
        expect(await ops.settings('blog')).toMatchObject({ newAgent: { startsOn: 'claude' } });
    });
    it('read anew each time: signed out since then is said', async () => {
        let now: ProviderNow = 'here';
        const ops = workspaceSettingsOps(() => store({ default_agent: 'codex' }) as never, () => now);
        expect(await ops.settings('shop')).toMatchObject({ newAgent: { startsOn: 'codex' } });
        now = 'signed-out';
        expect(await ops.settings('shop')).toMatchObject({ newAgent: { startsOn: 'claude', note: expect.stringContaining('not signed in') } });
    });
    it('a host that cannot tell claims nothing', async () => {
        expect(await workspaceSettingsOps(() => store({ default_agent: 'codex' }) as never).settings('shop')).not.toHaveProperty('newAgent');
    });
    it('genie-host asks its own check of the provider, and one not measured yet is not called there', () => {
        const host = readFileSync('src/main/genie-host.ts', 'utf8');
        expect(host).toMatch(/providerNow: \(provider\) => \(providerHealth\.latest\(provider\) === null \? 'not-looked' : !providerHealth\.installed\(provider\) \? 'missing' : !providerHealth\.signedIn\(provider\) \? 'signed-out' : 'here'\)/);
        expect(readFileSync('src/main/host-alone-api.ts', 'utf8')).toMatch(/workspaceSettingsOps\(\(\) => ports\.settings, ports\.providerNow\)/);
    });
});

describe('the New agent window', () => {
    let root: Root, box: HTMLDivElement;
    beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
    afterEach(async () => { await act(async () => root.unmount()); box.remove(); });
    const onCreate = vi.fn(async (_: { name: string; purpose: string; provider: string }) => ({ ok: true as const }));
    const show = (start?: { startsOn: string; note?: string } | null) => act(async () => root.render(<NewAgentModal workspaceName="shop" start={start} onCreate={onCreate} onClose={() => {}} />));
    const at = <T extends Element>(s: string) => document.body.querySelector<T>(s);
    const provider = () => at<HTMLSelectElement>('[data-new-agent-field="provider"]')!;
    const pick = (value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(provider(), value); provider().dispatchEvent(new Event('change', { bubbles: true })); });
    const type = (field: string, text: string) => act(async () => { const f = at<HTMLInputElement>(`[data-new-agent-field="${field}"]`)!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(f, text); f.dispatchEvent(new Event('input', { bubbles: true })); });

    it('starts on what the host said, also when that comes a moment later, and makes the agent on it', async () => {
        await show(null);
        expect(provider().value).toBe('claude');
        await show({ startsOn: 'codex' });
        expect(provider().value).toBe('codex');
        expect(at('[data-new-agent-note]')).toBeNull();
        await type('name', 'wren'); await type('purpose', 'Docs');
        await act(async () => at<HTMLButtonElement>('[data-action="create-agent"]')!.click());
        expect(onCreate).toHaveBeenLastCalledWith({ name: 'wren', purpose: 'Docs', provider: 'codex' });
    });
    it('says why it does not start on it; once the person chose, their choice stays and the line goes', async () => {
        await show({ startsOn: 'claude', note: 'Codex is set, but it is not signed in.' });
        expect(provider().value).toBe('claude');
        expect(at('[data-new-agent-note]')?.textContent).toBe('Codex is set, but it is not signed in.');
        await pick('codex');
        expect(at('[data-new-agent-note]')).toBeNull();
        await show({ startsOn: 'claude', note: 'said again' });
        expect(provider().value).toBe('codex');
    });
    it('a provider picked before the host has answered is kept, whatever the answer says, and the agent is made on it', async () => {
        await show(null);
        await pick('codex');
        await show({ startsOn: 'claude', note: 'Codex is set, but it is not signed in.' });
        expect(provider().value).toBe('codex');
        expect(at('[data-new-agent-note]')).toBeNull();
        // Going back to the one that stood there is a choice too.
        await act(async () => root.unmount());
        root = createRoot(box);
        await show(null);
        await pick('codex');
        await pick('claude');
        await show({ startsOn: 'codex' });
        expect(provider().value).toBe('claude');
        await type('name', 'wren'); await type('purpose', 'Docs');
        await act(async () => at<HTMLButtonElement>('[data-action="create-agent"]')!.click());
        expect(onCreate).toHaveBeenLastCalledWith({ name: 'wren', purpose: 'Docs', provider: 'claude' });
    });
    it('nothing moves when the line comes: it stands in the room of the hint that was there, two lines from the start', async () => {
        const parts = () => [...at('[data-new-agent]')!.querySelectorAll('*')].map((e) => e.tagName);
        await show(null);
        const before = parts(), room = at('[data-new-agent-hint]')!;
        expect(room.getAttribute('class')).toContain('min-h-[2lh]');
        await show({ startsOn: 'claude', note: 'Codex is set, but it is not signed in.' });
        expect(at('[data-new-agent-hint]')).toBe(room);
        expect(room.getAttribute('class')).toContain('min-h-[2lh]');
        expect(room.textContent).toBe('Codex is set, but it is not signed in.');
        expect(parts()).toEqual(before);
        await pick('codex');
        expect(at('[data-new-agent-hint]')).toBe(room);
        expect(room.textContent).toContain('You can switch it later.');
    });
    it('an older host says nothing of it: as before', async () => {
        await show(undefined);
        expect(provider().value).toBe('claude');
        expect(at('[data-new-agent-note]')).toBeNull();
    });
    it('the window asks for the workspace the agent is for', () => {
        expect(readFileSync('src/renderer/App.tsx', 'utf8')).toMatch(/workspaces\.settings\(newAgentFor\)/);
    });
});
