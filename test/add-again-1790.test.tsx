// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccessAnswer, AccessReading, WhoHasAccessApi } from '../src/core/who-has-access.js';
import { AddAgain, WAITS_MS, type AddAgainResult } from '../src/main/add-again.js';
import { RelayHostService } from '../src/main/relay-host-service.js';
import { TynnAccount } from '../src/main/tynn-account.js';
import { whoHasAccess } from '../src/main/who-has-access.js';
import { addWorkstationAgain } from '../src/main/workstation-identity.js';
import { WhoHasAccess } from '../src/renderer/components/WhoHasAccess.js';
import { fakeTynnStorage, PAIRING_SCOPES, PAIRING_TOKEN, plainCredentialStore } from './helpers/tynn-storage.js';
import { isTynnMetaCall, matchingTynnMeta } from './helpers/tynn-meta.js';

/** ADDED TO TYNN AGAIN WITH ONE PRESS (Tynn #1790): the press opens the sign-in where one is needed, and the sign-in finishes it. */
const HOST = 'https://tynn.example', URL_OF = `${HOST}/sign-in`;
const NEEDS: AddAgainResult = { ok: false, reason: 'Sign in to Tynn to add this machine again', signIn: true };

function rig(...said: AddAgainResult[]) {
    const calls: string[] = [], waits: { ms: number; fn: () => void; off: boolean }[] = [];
    const ports = {
        add: vi.fn(async () => { calls.push('add'); return said.length > 1 ? said.shift()! : said[0]!; }),
        startSignIn: vi.fn(async () => { calls.push('browser'); return { url: URL_OF }; }),
        schedule: (ms: number, fn: () => void) => { const w = { ms, fn, off: false }; waits.push(w); return () => { w.off = true; }; },
        changed: vi.fn(() => {}),
    };
    return { again: new AddAgain(ports), ports, calls, waits };
}

describe('genie-host', () => {
    it('a sign-in that can add it: done with the press, and no browser', async () => {
        const r = rig({ ok: true });
        expect(await r.again.press()).toEqual({ ok: true });
        expect([r.calls, r.again.view()]).toEqual([['add'], {}]);
    });
    it('one that cannot: the sign-in opens, and when it comes back the computer is added with no other press', async () => {
        const r = rig(NEEDS, { ok: true });
        expect(await r.again.press()).toEqual({ ok: true });
        expect(r.again.view()).toEqual({ adding: { step: 'browser', url: URL_OF } });
        await r.again.signedIn();
        expect([r.calls, r.again.view(), r.waits[0]!.off]).toEqual([['add', 'browser', 'add'], {}, true]);
    });
    it('refused for another reason: no sign-in helps, so none is asked', async () => {
        const r = rig({ ok: false, reason: 'Tynn could not be reached' });
        expect(await r.again.press()).toEqual({ ok: false, reason: 'Tynn could not be reached' });
        expect([r.calls, r.again.view()]).toEqual([['add'], {}]);
    });
    it('cancelled: as it was, and a sign-in that comes later is a sign-in and nothing else', async () => {
        const r = rig(NEEDS);
        await r.again.press(); r.again.cancel();
        expect([r.again.view(), r.waits[0]!.off]).toEqual([{}, true]);
        await r.again.signedIn();
        expect(r.calls).toEqual(['add', 'browser']);
    });
    it('a sign-in that never comes runs out the same way', async () => {
        const r = rig(NEEDS);
        await r.again.press();
        expect(r.waits[0]!.ms).toBe(WAITS_MS);
        r.waits[0]!.fn();
        expect(r.again.view()).toEqual({});
        await r.again.signedIn();
        expect(r.calls).toEqual(['add', 'browser']);
    });
    it('a sign-in nobody pressed for adds nothing', async () => {
        const r = rig({ ok: true });
        await r.again.signedIn();
        expect(r.calls).toEqual([]);
    });
    it('signed in and still refused: said, and no second sign-in by itself; the next press begins anew', async () => {
        const r = rig(NEEDS, NEEDS, { ok: true });
        await r.again.press(); await r.again.signedIn();
        expect([r.again.view(), r.calls]).toEqual([{ why: NEEDS.ok ? '' : NEEDS.reason }, ['add', 'browser', 'add']]);
        await r.again.press();
        expect(r.again.view()).toEqual({});
    });
    it('pressed twice, or in two windows: one question and one browser', async () => {
        const r = rig(NEEDS);
        await Promise.all([r.again.press(), r.again.press()]); await r.again.press();
        expect(r.calls).toEqual(['add', 'browser']);
    });
    it('the sign-in cannot be started: why, and nothing waits', async () => {
        const r = rig(NEEDS);
        r.ports.startSignIn.mockRejectedValueOnce(new Error('No keyring is answering'));
        expect(await r.again.press()).toEqual({ ok: false, reason: 'No keyring is answering' });
        expect(r.again.view()).toEqual({});
    });

    it.each([[401, true], [404, true], [410, true], [419, true], [422, undefined], [503, undefined]] as const)('Tynn answers %i: a new sign-in is needed: %s', async (status, signIn) => {
        const answer = await addWorkstationAgain({ host: () => HOST, hostname: () => 'studio', store: { canWrite: async () => true, read: async () => null } as never, request: (async () => ({ ok: false, status, json: async () => ({}) })) as never });
        expect([answer.ok, (answer as { signIn?: true }).signIn]).toEqual([false, signIn]);
    });

    const relay = (signedIn: boolean, removed: boolean, view: object = {}) => new RelayHostService({
        account: () => ({ host: () => HOST, status: () => ({ signedIn }), request: (async () => ({ ok: true, status: 200, json: async () => ({}) })) as never }),
        workstation: { identity: async () => null, legacyDone: async () => null, isRemoved: async () => removed, ensure: async () => ({ ok: false, removed: true, reason: 'removed' }) },
        enabled: () => false, readOwn: async () => ({ answered: true, words: '' }), start: () => { throw new Error('no link'); }, onChange: () => {}, addingAgain: () => view,
    });
    it('signed out, a removed computer is still known to be removed; one that is not is only signed out', async () => {
        for (const removed of [true, false]) {
            const r = relay(false, removed);
            await r.register();
            expect((r.status().workstation as { removed?: true }).removed).toBe(removed ? true : undefined);
            expect(await r.addAgain()).toMatchObject({ ok: false, signIn: true });
        }
    });
    it('the window is told what it is at, and never the link', async () => {
        for (const [view, adding] of [[{ adding: { step: 'browser', url: URL_OF } }, 'browser'], [{ adding: { step: 'now' } }, 'now'], [{ why: 'x' }, 'failed'], [{}, undefined]] as const) {
            const r = relay(true, true, view);
            await r.register();
            expect((r.status().workstation as { adding?: string }).adding).toBe(adding);
            expect(JSON.stringify(r.status())).not.toContain(URL_OF);
        }
    });
    it('the page reads it: removed comes before signed out', async () => {
        const read = (signedIn: boolean, removed: boolean) => whoHasAccess({
            ready: async () => {}, register: async () => {}, endSessions: async () => {}, removed: async () => {}, locked: async () => {}, notLetIn: () => {}, addAgain: async () => ({ ok: true }), cancelAddAgain: () => {},
            addingAgain: () => ({ adding: { step: 'now' } }), account: () => ({ host: () => HOST, signedIn: () => signedIn, tooOld: () => null, request: async () => { throw new Error('not asked'); } }),
            workstation: () => (removed ? { registered: false, removed: true, reason: 'x' } : { registered: false, reason: 'x' }),
        }).read();
        expect(await read(false, true)).toEqual({ state: 'removed', tynnUrl: `${HOST}/workstations`, adding: { step: 'now' } });
        expect(await read(true, true)).toMatchObject({ state: 'removed' });
        expect(await read(false, false)).toEqual({ state: 'signed-out' });
    });
    it('only a sign-in Tynn took is one', async () => {
        const good = 'aB3'.repeat(21) + 'x', jar = new Map<string, string>(), answer = (status: number, body: unknown) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
        const account = await TynnAccount.open({ ...fakeTynnStorage(), credentials: plainCredentialStore, host: () => HOST,
            cookies: { set: async (_h, name, value) => { jar.set(name, value); }, get: async (_h, name) => jar.get(name) ?? null, clear: async () => { jar.clear(); } },
            fetch: (async (url: string, init: never) => { const path = url.slice(HOST.length); if (isTynnMetaCall(path, init)) return matchingTynnMeta(); return path === '/api/v1/me' && jar.get('genie_token') === good ? answer(200, { id: '7', name: 'Ada', email: 'ada@example.com', pairing_token: PAIRING_TOKEN, pairing_scopes: PAIRING_SCOPES }) : answer(401, {}); }) as never });
        const heard = vi.fn(); account.onSignedIn(heard);
        expect((await account.signIn('b'.repeat(64))).ok).toBe(false);
        expect(heard).not.toHaveBeenCalled();
        expect((await account.signIn(good)).ok).toBe(true);
        expect(heard).toHaveBeenCalledTimes(1);
    });
});

describe('the page', () => {
    let box: HTMLDivElement, root: Root;
    beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.appendChild(box); root = createRoot(box); });
    afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });
    const q = (s: string) => document.body.querySelector<HTMLButtonElement>(s);
    const words = () => (document.body.textContent ?? '').replace(/[ \n]+/g, ' ');
    const ADD = '[data-action="access-add-again"]', CANCEL = '[data-action="access-cancel-add-again"]';
    const REMOVED: AccessReading = { state: 'removed', tynnUrl: `${HOST}/workstations` }, WAITS: AccessReading = { ...REMOVED, adding: { step: 'browser', url: URL_OF } };
    const READ: AccessReading = { state: 'read', tynnUrl: HOST, machine: { name: 'Studio PC', cloud: false, held: null, people: [], links: [] } };
    let now: AccessReading;
    const api = { read: vi.fn(async () => now), addAgain: vi.fn(async (): Promise<AccessAnswer> => { now = WAITS; return { ok: true }; }), cancelAddAgain: vi.fn(async (): Promise<AccessAnswer> => { now = REMOVED; return { ok: true }; }) };
    const draw = (onTynn: string, message: string | null = null, who: string | null = 'me@example.com') => act(async () => { root.render(<WhoHasAccess api={api as unknown as WhoHasAccessApi} workspaces={[]} signedInAs={who} onSignIn={() => {}} onTynn={onTynn} byHand={{ onAction: () => {}, message }} />); });
    beforeEach(() => { now = REMOVED; for (const f of Object.values(api)) f.mockClear(); });

    it('says what happened and what the button does, with no number and no address', async () => {
        await draw('removed');
        const said = q('[data-access-adding]')!.textContent!;
        expect(said).toMatch(/was removed from Tynn.*signs you in to Tynn in your browser if that is needed, then adds this computer/);
        expect(said).not.toMatch(/[0-9]|https?:|tynn[.]/);
        expect(q(CANCEL)).toBeNull();
    });
    it('pressed: it waits, says so, and can be cancelled; then it is as it was', async () => {
        await draw('removed');
        await act(async () => { q(ADD)!.click(); });
        await draw('browser');
        expect([q(ADD)!.getAttribute('aria-busy'), q(ADD)!.textContent]).toEqual(['true', expect.stringContaining('Waiting for your sign-in')]);
        expect(document.querySelector('[data-access-adding] [role="status"]')!.textContent).toMatch(/Waiting for you to sign in in the browser/);
        expect(words()).not.toMatch(/on Tynn again/);
        await act(async () => { q(CANCEL)!.click(); });
        await draw('removed');
        expect([q(CANCEL), q(ADD)!.getAttribute('aria-busy') ?? 'false', q('[data-access-by-hand]')]).toEqual([null, 'false', null]);
    });
    it('the host says that it is there again: the page is, with no press, and says so', async () => {
        now = WAITS; await draw('browser');
        now = READ; await draw('on');
        expect(words()).toMatch(/Nobody but you[.].*This computer is on Tynn again/);
        expect(api.addAgain).not.toHaveBeenCalled();
    });
    it('a code that was not taken is said there, and while one is tried the notice stays', async () => {
        now = WAITS; await draw('browser', 'Tynn did not accept that code.');
        expect(q('[data-access-by-hand]')!.textContent).toMatch(/did not accept that code/);
        let answer!: (r: AccessReading) => void;
        api.read.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
        await draw('browser', null, null);
        expect(q(ADD)).not.toBeNull();
        await act(async () => { answer(WAITS); });
    });
    it('signed in and not added: why', async () => {
        now = { ...REMOVED, why: 'Tynn refused to add this machine again (503)' }; await draw('failed');
        expect(q('[data-access-not-added]')!.textContent).toMatch(/You are signed in, but this computer was not added[.] Tynn refused/);
    });
});
