// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OnlyLookProvider } from '../src/renderer/only-look.js';
import { renewKeyDoor } from '../src/renderer/share-door.js';

/** THE LINE ON THE AGENT'S PAGE (Tynn #1289): what is the matter with its Tynn key here, and one button that makes a new one. */
const strip = async () => { const path: string = '../src/renderer/components/TynnKeyStrip.js'; return (await import(path) as any).TynnKeyStrip; };
type Answer = { ok: true; made: boolean } | { ok: false; reason: string };

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let place: HTMLDivElement;
let root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; place = document.createElement('div'); document.body.appendChild(place); root = createRoot(place); });
afterEach(() => { act(() => root.unmount()); place.remove(); });
const flush = () => new Promise((r) => setTimeout(r, 0));
const button = () => place.querySelector<HTMLButtonElement>('[data-action="renew-tynn-key"]');
const text = () => place.textContent ?? '';
async function draw(state: string | undefined, onRenew?: () => Promise<Answer>, look: string | null = null) {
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

it('whose button it is: this machine’s own window, its owner, and a guest with Control of the workstation; who may only look has none', async () => {
    const asked: string[] = [];
    const renew = async (id: string) => { asked.push(id); return { ok: true as const, made: true }; };
    const whole = { connected: true, isOwner: false, workspaceId: null };
    const may = [undefined, null, { ...whole, connected: false }, { ...whole, isOwner: true }, whole];
    for (const state of may) await renewKeyDoor(state, renew, 'atlas')!();
    expect(asked).toEqual(may.map(() => 'atlas'));
    for (const state of [{ ...whole, readonly: true }, { ...whole, viewOnly: true }, { ...whole, isOwner: true, viewOnly: true }, { ...whole, workspaceId: 'tynn' }]) {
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
