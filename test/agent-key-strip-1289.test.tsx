// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OnlyLookProvider } from '../src/renderer/only-look.js';
import { renewKeyDoor } from '../src/renderer/share-door.js';

/** THE LINE ON THE AGENT'S PAGE (Tynn #1289): what is the matter with its Tynn key here, and one button that makes a new one. */
const strip = async () => { const path: string = '../src/renderer/components/TynnKeyStrip.js'; return (await import(path) as any).TynnKeyStrip; };
type Answer = { ok: true; made: boolean } | { ok: false; reason: string; state?: string };

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let place: HTMLDivElement;
let root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; place = document.createElement('div'); document.body.appendChild(place); root = createRoot(place); });
afterEach(() => { act(() => root.unmount()); place.remove(); });
const flush = () => new Promise((r) => setTimeout(r, 0));
const button = () => place.querySelector<HTMLButtonElement>('[data-action="renew-tynn-key"]');
const text = () => place.textContent ?? '';
async function draw(state: string | undefined, onRenew?: (revokeUnused: boolean) => Promise<Answer>, look: string | null = null) {
    const TynnKeyStrip = await strip();
    act(() => root.render(<OnlyLookProvider reason={look}><TynnKeyStrip state={state} onRenew={onRenew} /></OnlyLookProvider>));
}
const press = async () => { await act(async () => { button()!.click(); await flush(); }); };

describe('the line', () => {
    it('a key that no longer works: plain words and exactly one button, a Fancy one', async () => {
        await draw('revoked', async () => ({ ok: true, made: true }));
        expect(text()).toContain('This agent’s Tynn key on this computer no longer works');
        expect(place.querySelectorAll('button')).toHaveLength(1);
        expect(button()!.hasAttribute('data-react-fancy-button')).toBe(true);
        expect(button()!.textContent).toBe('Make a new key');
        expect(text()).not.toMatch(/revoked|inactive|provision/i);
    });

    it('an unconfirmed request: says there was no answer, with the button', async () => {
        await draw('unconfirmed', async () => ({ ok: true, made: true }));
        expect(text()).toContain('got no answer');
        expect(button()).not.toBeNull();
    });

    it.each([
        ['unused-key', 'Revoke the unused key and make a new one', /unused key .*another computer/],
        ['unused-keys', 'Revoke the unused keys and make a new one', /unused keys .*another computer/],
    ])('%s: says what is not known, and its one button says all it does', async (state, label, said) => {
        const asked: boolean[] = [];
        await draw(state, async (revokeUnused) => { asked.push(revokeUnused); return { ok: true, made: true }; });
        expect(text()).toMatch(said);
        expect(place.querySelectorAll('button')).toHaveLength(1);
        expect(button()!.textContent).toBe(label);
        await press();
        expect(asked).toEqual([true]);
        expect(text()).toContain('New key made.');
    });

    it.each(['revoked', 'unconfirmed'])('%s: its button never asks for a revoke', async (state) => {
        const asked: boolean[] = [];
        await draw(state, async (revokeUnused) => { asked.push(revokeUnused); return { ok: true, made: true }; });
        await press();
        expect(asked).toEqual([false]);
    });

    it('a press that turned up an unused key: the button is then the one that says it revokes, with why nothing was done', async () => {
        await draw('unconfirmed', async () => ({ ok: false, reason: 'Nothing was revoked and no key was made.', state: 'unused-key' }));
        await press();
        await draw('unused-key', async () => ({ ok: true, made: true }));
        expect(button()!.textContent).toBe('Revoke the unused key and make a new one');
        expect(place.querySelector('[role="alert"]')!.textContent).toBe('Nothing was revoked and no key was made.');
        // A later start finds something else the matter: the answer to the old press is not about that.
        await draw('unused-keys', async () => ({ ok: true, made: true }));
        expect(place.querySelector('[role="alert"]')).toBeNull();
        await draw('unused-key', async () => ({ ok: true, made: true }));
        expect(place.querySelector('[role="alert"]'), 'nor when it is back').toBeNull();
    });

    it('a window whose person may not make one reads whose it is, where there is one to make (Tynn #1832)', async () => {
        const TynnKeyStrip = await strip(), ONLY = 'Only the owner of this computer can change this.';
        const said = (state: string, ownersOnly: boolean) => { act(() => root.render(<TynnKeyStrip state={state} ownersOnly={ownersOnly} />)); return [text().includes(ONLY), place.querySelectorAll('button').length]; };
        for (const state of ['revoked', 'unused-key']) expect(said(state, true), state).toEqual([true, 0]);
        expect(said('suspended', true), 'nobody makes one for it').toEqual([false, 0]);
        expect(said('revoked', false), 'CONTROL').toEqual([false, 0]);
    });

    it.each(['suspended', 'archived'])('%s: says which, and offers no key', async (state) => {
        await draw(state, async () => ({ ok: true, made: true }));
        expect(text()).toContain(`This agent is ${state} in Tynn`);
        expect(place.querySelectorAll('button')).toHaveLength(0);
    });

    it('nothing the matter, or an older host that says nothing: nothing is drawn', async () => {
        await draw(undefined, async () => ({ ok: true, made: true }));
        expect(place.innerHTML).toBe('');
    });

    it('a window that may only look reads it and has no button', async () => {
        await draw('revoked', async () => ({ ok: true, made: true }), 'You may only look here.');
        expect(text()).toContain('no longer works');
        expect(place.querySelectorAll('button')).toHaveLength(0);
    });
});

it('whose button it is: this machine’s own window, and its owner from another of their computers; nobody it is shared with, and nobody who may only look', async () => {
    const asked: string[] = [];
    const revokes: boolean[] = [];
    const renew = async (id: string, revokeUnused: boolean) => { asked.push(id); revokes.push(revokeUnused); return { ok: true as const, made: true }; };
    const whole = { connected: true, isOwner: false, workspaceId: null };
    const owner = { ...whole, isOwner: true };
    const may = [undefined, null, { ...whole, connected: false }, owner];
    for (const state of may) await renewKeyDoor(state, renew, 'atlas')!(state === owner);
    expect(asked).toEqual(may.map(() => 'atlas'));
    expect(revokes, 'what the button does goes with it').toEqual(may.map((state) => state === owner));
    for (const state of [whole, { ...whole, readonly: true }, { ...whole, viewOnly: true }, { ...whole, isOwner: true, viewOnly: true }, { ...whole, workspaceId: 'tynn' }]) {
        expect(renewKeyDoor(state, renew, 'atlas'), JSON.stringify(state)).toBeUndefined();
    }
    expect(renewKeyDoor(undefined, undefined, 'atlas'), 'an older host makes none').toBeUndefined();
});

describe('the button', () => {
    it('shows it is working, takes no second press, then says when the tools come', async () => {
        let presses = 0;
        let answer: (a: Answer) => void = () => {};
        const onRenew = () => { presses++; return new Promise<Answer>((r) => { answer = r; }); };
        await draw('revoked', onRenew);
        await press();
        expect(button()!.disabled).toBe(true);
        expect(button()!.textContent).toContain('Making a new key');
        await press();
        expect(presses).toBe(1);
        await act(async () => { answer({ ok: true, made: true }); await flush(); });
        expect(button()).toBeNull();
        expect(text()).toContain('New key made. This agent has its Tynn tools from its next session.');
        // The host's next word is that nothing is the matter: what was done stays to be read.
        await draw(undefined, onRenew);
        expect(text()).toContain('New key made.');
        // ...and a key revoked again later is said again.
        await draw('revoked', onRenew);
        expect(text()).toContain('no longer works');
        expect(button()).not.toBeNull();
    });

    it('nothing had to be made: it does not claim a new key', async () => {
        await draw('revoked', async () => ({ ok: true, made: false }));
        await press();
        expect(text()).not.toContain('New key made');
        expect(text()).toContain('key works');
    });

    it.each([
        ['a refusal', async (): Promise<Answer> => ({ ok: false, reason: 'Tynn could not be reached.' })],
        ['a lost connection', async (): Promise<Answer> => { throw new Error('Tynn could not be reached.'); }],
    ])('%s is said beside it, and it can be pressed again', async (_what, onRenew) => {
        await draw('revoked', onRenew);
        await press();
        expect(place.querySelector('[role="alert"]')!.textContent).toBe('Tynn could not be reached.');
        expect(button()!.disabled).toBe(false);
    });
});
