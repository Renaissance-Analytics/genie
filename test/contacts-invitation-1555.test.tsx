// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ContactsApi } from '../src/core/contacts-page.js';
import { Dashboard } from '../src/renderer/components/Dashboard.js';
import { TynnRelationships, type Machine } from './helpers/tynn-relationships.js';

/**
 * AN INVITATION THE WHOLE WAY (Tynn #1555): made in one person's window, kept by Tynn as their Genie sent it, opened and accepted
 * in the other's. Nothing in between is written by hand, and Tynn refuses more than was offered. The names are made up.
 */
const MARA: Machine = { person: 'Mara Lindqvist', email: 'mara@example.com', name: 'Harbour PC', workspaces: [{ id: 'shop', name: 'Shop front' }, { id: 'docs', name: 'Atlas docs' }], agents: [{ id: 'agent_1', name: 'front-desk', workspace: 'shop', ids: ['shop'] }] };
const TOBIAS: Machine = { person: 'Tobias Renner', email: 'tobias@example.com', name: 'Workshop laptop', workspaces: [{ id: 'site', name: 'Workshop site' }], agents: [{ id: 'agent_7', name: 'site-care', workspace: 'site', ids: ['site'] }] };
const NEW: Machine = { ...TOBIAS, workspaces: [], agents: [] };

let box: HTMLDivElement, root: Root;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.appendChild(box); root = createRoot(box); });
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });
const words = (s = 'body'): string => (document.querySelector(s)?.textContent ?? '').replace(/\s+/g, ' ');
const q = (s: string) => document.body.querySelector<HTMLButtonElement>(s);
const settle = () => act(async () => { for (let n = 0; n < 5; n += 1) await new Promise((done) => setTimeout(done, 0)); });
const press = async (s: string) => { await act(async () => { const at = q(s); if (!at) throw new Error(`there is no ${s}`); at.click(); }); await settle(); };
const labels = () => [...document.body.querySelectorAll('label')].map((l) => (l.textContent ?? '').trim());
const choose = (label: string) => act(async () => { const at = [...document.body.querySelectorAll('label')].find((l) => (l.textContent ?? '').trim() === label); if (!at) throw new Error(`there is no choice called ${label}`); document.getElementById(at.htmlFor)!.click(); });
const window_ = async (api: ContactsApi, machine: Machine) => {
    act(() => root.unmount());
    root = createRoot(box);
    await act(async () => { root.render(<Dashboard rows={[]} onAddWorkspace={() => {}} firstRun={null} workspaces={machine.workspaces.map((w) => ({ ...w, path: `C:/${w.id}` }))} onOpenAgent={() => {}} onAddAgent={undefined} contacts={{ api: { ...api, subscribe: () => () => {} }, agentOpen: machine.agents[0]?.id ?? null, onSignIn: () => {} }} />); });
    await settle();
    await press('[data-dashboard-tab="contacts"]');
};
async function invited(role: 'Team Member' | 'Service Member' | 'Client', to: Machine = TOBIAS) {
    const tynn = new TynnRelationships(), mara = tynn.genie('ws_mara', MARA), tobias = tynn.genie('ws_tobias', to);
    await window_(mara, MARA);
    await press('[data-action="contacts-invite"]');
    await choose(role);
    const asks = words('[data-invite]');
    await press('[data-action="contacts-make-link"]');
    const link = words('[data-invitation-link] code');
    expect(link).toContain('/contacts/invitation#');
    await press('[data-action="contacts-invite-close"]');
    const waits = words('[data-contacts-waiting]');
    await window_(tobias, to);
    await press('[data-action="contacts-answer"]');
    await act(async () => { const at = q('[data-invitation-typed] input') as unknown as HTMLInputElement; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(at, link); at.dispatchEvent(new Event('input', { bubbles: true })); });
    await press('[data-action="contacts-open-invitation"]');
    return { tynn, mara, tobias, asks, waits };
}
const sent = (tynn: TynnRelationships, call: string) => tynn.asked.filter((a) => a.call === call).map((a) => a.body);

describe('a Client is invited', () => {
    it('asked for their whole workstation, and told so on both sides', async () => {
        const { tynn, asks, waits } = await invited('Client');
        expect(asks).toContain('You ask for their whole workstation. They can give you less.');
        expect(waits).toContain('To work on their whole workstation, or on what they give of it');
        expect(sent(tynn, 'POST ')[0]).toMatchObject({ role: 'client', whole: true });
        expect(words('[data-invitation-offer]')).toContain('Mara asks for the whole workstation. You can give less.');
        expect(words('[data-invitation-offer]')).not.toContain('nothing');
    });
    it('gives one workspace', async () => {
        const { tynn, mara } = await invited('Client');
        await press('[data-action="contacts-accept"]');
        expect(sent(tynn, 'POST /accept')[0]).toMatchObject({ workspaces: ['site'] });
        expect(words()).toContain('Mara Lindqvist is your contact now');
        expect((await mara.read(true)).contacts![0]!.rights).toMatchObject({ on: 'theirs', whole: false, workspaces: [{ id: 'site', name: 'Workshop site' }] });
    });
    it.each([['with workspaces', TOBIAS], ['with none yet', NEW]])('gives the whole workstation, %s', async (_name, machine) => {
        const { mara } = await invited('Client', machine);
        await choose('The whole of Workshop laptop');
        await press('[data-action="contacts-accept"]');
        expect(words()).toContain('Mara Lindqvist is your contact now');
        expect((await mara.read(true)).contacts![0]!.rights).toMatchObject({ on: 'theirs', whole: true });
    });
});

it.each(['Team Member', 'Service Member'] as const)('a %s accepts what was offered, as it was offered', async (role) => {
    const { tynn, tobias } = await invited(role);
    expect(words('[data-invitation-offer]')).toContain(`${role === 'Team Member' ? 'look at' : 'open and change'} Shop front`);
    await press('[data-action="contacts-accept"]');
    expect(words()).toContain('Mara Lindqvist is your contact now');
    expect(sent(tynn, 'POST /accept')[0]).toMatchObject({ workspaces: ['shop'] });
    expect((await tobias.read(true)).contacts![0]!.rights).toMatchObject({ on: 'theirs', workspaces: [{ id: 'shop', name: 'Shop front' }] });
});

it('an invitation that names no part of the workstation, as an older Genie sent it: the whole is not offered, and a workspace can be given', async () => {
    const tynn = new TynnRelationships(), tobias = tynn.genie('ws_tobias', TOBIAS);
    tynn.genie('ws_mara', MARA);
    const token = tynn.older('ws_mara');
    await window_(tobias, TOBIAS);
    await press('[data-action="contacts-answer"]');
    await act(async () => { const at = q('[data-invitation-typed] input') as unknown as HTMLInputElement; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(at, token); at.dispatchEvent(new Event('input', { bubbles: true })); });
    await press('[data-action="contacts-open-invitation"]');
    expect(labels()).not.toContain('The whole of Workshop laptop');
    expect(words('[data-invitation-offer]')).toContain('Mara names nothing. You choose what to give.');
    await press('[data-action="contacts-accept"]');
    expect(words()).toContain('Mara Lindqvist is your contact now');
});
