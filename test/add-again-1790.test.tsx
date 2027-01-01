// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccessAnswer, AccessReading, WhoHasAccessApi } from '../src/core/who-has-access.js';
import type { CallContext } from '../src/core/remote-protocol.js';
import { AddAgain, WAITS_MS, type AddAgainResult } from '../src/main/add-again.js';
import { RelayHostService } from '../src/main/relay-host-service.js';
import { whoHasAccess } from '../src/main/who-has-access.js';
import { addWorkstationAgain } from '../src/main/workstation-identity.js';
import { WhoHasAccess } from '../src/renderer/components/WhoHasAccess.js';

/** ADDED TO TYNN AGAIN WITH ONE PRESS (Tynn #1790): the press opens the sign-in where one is needed, and the sign-in finishes it. */
const HOST = 'https://tynn.example', URL_OF = `${HOST}/sign-in`;
const NEEDS: AddAgainResult = { ok: false, reason: 'Sign in to Tynn to add this machine again', signIn: true };
const from = (origin: CallContext['origin']): CallContext => ({ connectionId: 'c1', origin, profile: 'desktop', isOwner: true, workspaceId: null, readonly: false, label: 'Studio PC' });
const HERE = from('local-window'), TAKEN = { ok: true } as const, TOO_OLD = { ok: false, reason: 'Tynn did not accept that code' } as const;

function rig(...said: AddAgainResult[]) {
    const calls: string[] = [], log: string[] = [], waits: { ms: number; fn: () => void; off: boolean }[] = [];
    const ports = {
        add: vi.fn(async () => { calls.push('add'); return said.length > 1 ? said.shift()! : said[0]!; }),
        link: vi.fn(async () => ({ url: URL_OF })),
        open: vi.fn(async (_url: string, _context?: CallContext): Promise<void> => { calls.push('browser'); }),
        log: (line: string) => { log.push(line); },
        schedule: (ms: number, fn: () => void) => { const w = { ms, fn, off: false }; waits.push(w); return () => { w.off = true; }; },
        changed: vi.fn(() => {}),
    };
    return { again: new AddAgain(ports), ports, calls, log, waits };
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
        await r.again.signedIn(TAKEN, HERE);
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
        await r.again.signedIn(TAKEN, HERE);
        expect(r.calls).toEqual(['add', 'browser']);
    });
    it('a sign-in that never comes runs out the same way', async () => {
        const r = rig(NEEDS);
        await r.again.press();
        expect(r.waits[0]!.ms).toBe(WAITS_MS);
        r.waits[0]!.fn();
        expect(r.again.view()).toEqual({});
        await r.again.signedIn(TAKEN, HERE);
        expect(r.calls).toEqual(['add', 'browser']);
    });
    it('a sign-in nobody pressed for adds nothing', async () => {
        const r = rig({ ok: true });
        await r.again.signedIn(TAKEN, HERE);
        expect(r.calls).toEqual([]);
    });
    it('signed in and still refused: said, and no second sign-in by itself; the next press begins anew', async () => {
        const r = rig(NEEDS, NEEDS, { ok: true });
        await r.again.press(); await r.again.signedIn(TAKEN, HERE);
        expect([r.again.view(), r.calls]).toEqual([{ why: expect.stringMatching(/asks for another sign-in first/) }, ['add', 'browser', 'add']]);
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
        r.ports.link.mockRejectedValueOnce(new Error('No keyring is answering'));
        expect(await r.again.press()).toEqual({ ok: false, reason: 'No keyring is answering' });
        expect(r.again.view()).toEqual({});
    });
    it('a code that was not taken is said while it waits, and a new press begins without it', async () => {
        const r = rig(NEEDS);
        await r.again.press(); await r.again.signedIn(TOO_OLD, HERE);
        expect(r.again.view()).toEqual({ adding: { step: 'browser', url: URL_OF }, said: TOO_OLD.reason });
        r.again.cancel();
        expect(r.again.view()).toEqual({});
        await r.again.press();
        expect(r.again.view()).toEqual({ adding: { step: 'browser', url: URL_OF } });
    });
    it('after one that was not taken the next one adds it', async () => {
        const r = rig(NEEDS, { ok: true });
        await r.again.press(); await r.again.signedIn(TOO_OLD, HERE); await r.again.signedIn(TAKEN, HERE);
        expect([r.calls, r.again.view()]).toEqual([['add', 'browser', 'add'], {}]);
    });
    it.each(['remote-window', 'device', 'relay'] as const)('the press is finished by the sign-in it opened: one from a %s is a sign-in and nothing else', async (origin) => {
        const r = rig(NEEDS, { ok: true });
        await r.again.press();
        await r.again.signedIn(TAKEN, from(origin)); await r.again.signedIn(TOO_OLD, from(origin));
        expect([r.calls, r.again.view()]).toEqual([['add', 'browser'], { adding: { step: 'browser', url: URL_OF } }]);
        await r.again.signedIn(TAKEN, HERE);
        expect(r.calls).toEqual(['add', 'browser', 'add']);
    });
    it('a sign-in that is back before the browser has answered counts', async () => {
        const r = rig(NEEDS, { ok: true });
        let opened!: () => void;
        r.ports.open.mockImplementationOnce(() => new Promise<void>((ok) => { opened = ok; }));
        expect(await r.again.press()).toEqual({ ok: true });
        await r.again.signedIn(TAKEN, HERE);
        opened();
        await Promise.resolve();
        expect([r.calls, r.again.view()]).toEqual([['add', 'add'], {}]);
    });
    it('a browser that does not open: its link is there, and it waits', async () => {
        const r = rig(NEEDS);
        r.ports.open.mockRejectedValueOnce(new Error('no browser'));
        expect(await r.again.press()).toEqual({ ok: true });
        expect(r.again.view()).toEqual({ adding: { step: 'browser', url: URL_OF } });
    });
    it('opened again: what was said goes, and the time begins anew; not waited for, nothing opens', async () => {
        const r = rig(NEEDS);
        await r.again.openAgain(HERE);
        expect(r.calls).toEqual([]);
        await r.again.press(HERE); await r.again.signedIn(TOO_OLD, HERE); await r.again.openAgain(HERE);
        expect([r.calls, r.again.view()]).toEqual([['add', 'browser', 'browser'], { adding: { step: 'browser', url: URL_OF } }]);
        expect(r.waits.map((w) => w.off)).toEqual([true, false]);
        expect(r.ports.open.mock.calls).toEqual([[URL_OF, HERE], [URL_OF, HERE]]);
    });
    it('the log has the press, the wait, the end and what came of it, and no link', async () => {
        const r = rig(NEEDS, NEEDS, { ok: true });
        await r.again.press(); r.again.cancel();
        await r.again.press(); r.waits[1]!.fn();
        await r.again.press();
        const second = rig(NEEDS, { ok: true });
        await second.again.press(); await second.again.signedIn(TOO_OLD, HERE); await second.again.signedIn(TAKEN, HERE);
        const all = [...r.log, ...second.log].join('; ');
        for (const word of [/waits for the sign-in/, /cancelled/, /no sign-in came in time/, /pressed: added/, /was not taken: Tynn did not accept/, /added, with the sign-in that came back/]) expect(all).toMatch(word);
        expect(all).not.toContain(URL_OF);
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
            // "Sign in to register it" would not be true of one that was removed.
            expect((r.status().workstation as { reason: string }).reason).toMatch(removed ? /was removed from Tynn[.] It can be added again on the computer itself/ : /^sign in to Tynn to register/);
            expect(await r.addAgain()).toMatchObject({ ok: false, signIn: true });
        }
    });
    it('the window is told what it is at, and never the link', async () => {
        for (const [view, adding, said] of [[{ adding: { step: 'browser', url: URL_OF } }, 'browser'], [{ adding: { step: 'browser', url: URL_OF }, said: 'not taken' }, 'browser', 'not taken'], [{ adding: { step: 'now' } }, 'now'], [{ why: 'x' }, 'failed'], [{}, undefined]] as const) {
            const r = relay(true, true, view);
            await r.register();
            expect(r.status().workstation as { adding?: string; addingSaid?: string }).toMatchObject({ registered: false, ...(adding ? { adding } : {}), ...(said ? { addingSaid: said } : {}) });
            expect((r.status().workstation as { addingSaid?: string }).addingSaid).toBe(said);
            expect(JSON.stringify(r.status())).not.toContain(URL_OF);
        }
    });
    it('the page reads it: removed comes before signed out', async () => {
        const read = (signedIn: boolean, removed: boolean) => whoHasAccess({
            ready: async () => {}, register: async () => {}, endSessions: async () => {}, removed: async () => {}, locked: async () => {}, notLetIn: () => {}, addAgain: async () => ({ ok: true }), openSignIn: async () => ({ ok: true }), cancelAddAgain: () => {},
            addingAgain: () => ({ adding: { step: 'now' } }), account: () => ({ host: () => HOST, signedIn: () => signedIn, tooOld: () => null, request: async () => { throw new Error('not asked'); } }),
            workstation: () => (removed ? { registered: false, removed: true, reason: 'x' } : { registered: false, reason: 'x' }),
        }).read();
        expect(await read(false, true)).toEqual({ state: 'removed', tynnUrl: `${HOST}/workstations`, adding: { step: 'now' } });
        expect(await read(true, true)).toMatchObject({ state: 'removed' });
        expect(await read(false, false)).toEqual({ state: 'signed-out' });
    });
    it('genie-host: what came back from the browser is passed on with who sent it, taken or not', () => {
        const host = readFileSync('src/main/genie-host.ts', 'utf8');
        expect(host).toMatch(/effectsFor: context => [^]*?signIn: async code => \{ const answer = await \(await tynnOpening\)\.signIn\(code\); void addAgain\.signedIn\(answer, context\); return answer; \}/);
        expect(host.match(/addAgain\.signedIn\(/g)).toHaveLength(1);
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
    const api = { read: vi.fn(async () => now), addAgain: vi.fn(async (): Promise<AccessAnswer> => { now = WAITS; return { ok: true }; }), openSignIn: vi.fn(async (): Promise<AccessAnswer> => ({ ok: true })), cancelAddAgain: vi.fn(async (): Promise<AccessAnswer> => { now = REMOVED; return { ok: true }; }) };
    const draw = (onTynn: string, who: string | null = 'me@example.com') => act(async () => { root.render(<WhoHasAccess api={api as unknown as WhoHasAccessApi} workspaces={[]} signedInAs={who} onSignIn={() => {}} onTynn={onTynn} byHand={{ onAction: () => {} }} />); });
    beforeEach(() => { now = REMOVED; for (const f of Object.values(api)) f.mockClear(); });

    it('says what happened and what the button does, with no number and no address', async () => {
        await draw('removed');
        const said = q('[data-access-adding]')!.textContent!;
        expect(said).toMatch(/was removed from Tynn.*You sign in to Tynn in your browser if that is needed, and this computer is added/);
        expect(said).not.toMatch(/[0-9]|https?:|tynn[.]/);
        expect(q(CANCEL)).toBeNull();
    });
    it('pressed: it waits, says so, and can be cancelled; then it is as it was', async () => {
        await draw('removed');
        await act(async () => { q(ADD)!.click(); });
        await draw('browser');
        expect([q(ADD)!.getAttribute('aria-busy'), q(ADD)!.textContent]).toEqual(['true', expect.stringContaining('Waiting for your sign-in')]);
        expect(document.querySelector('[data-access-adding] [role="status"]')!.textContent).toMatch(/Finish in the browser[.] This computer is added when you have signed in/);
        expect(words()).not.toMatch(/on Tynn again/);
        q(CANCEL)!.focus();
        await act(async () => { q(CANCEL)!.click(); });
        await draw('removed');
        expect([q(CANCEL), q(ADD)!.getAttribute('aria-busy') ?? 'false', q('[data-access-by-hand]')]).toEqual([null, 'false', null]);
        expect(document.activeElement).toBe(q(ADD));
    });
    it('the host says that it is there again: the page is, with no press, and says so', async () => {
        now = WAITS; await draw('browser');
        q(CANCEL)!.focus();
        now = READ; await draw('on', 'ada@example.com');
        expect(words()).toMatch(/Nobody but you[.].*This computer is on Tynn again, as ada@example[.]com/);
        expect(document.activeElement).toBe(q('[data-who-has-access]'));
        expect(api.addAgain).not.toHaveBeenCalled();
    });
    it('a code that was not taken is said there, and while one is tried the notice stays', async () => {
        now = WAITS; await draw('browser');
        expect(q('[data-access-sign-in-said]')).toBeNull();
        now = { ...WAITS, adding: { step: 'browser', url: URL_OF }, said: 'Tynn did not accept that code' }; await draw('browser Tynn did not accept that code');
        expect([q('[data-access-sign-in-said]')!.textContent, q('[data-access-sign-in-said]')!.getAttribute('role')]).toEqual(['Tynn did not accept that code.', 'alert']);
        await act(async () => { q('[data-action="access-open-sign-in"]')!.click(); });
        expect(api.openSignIn).toHaveBeenCalledTimes(1);
        let answer!: (r: AccessReading) => void;
        api.read.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
        // Only who is signed in changes: another change would read a second time, and that answer is there at once.
        const reads = api.read.mock.calls.length;
        await draw('browser Tynn did not accept that code', null);
        expect(api.read).toHaveBeenCalledTimes(reads + 1);
        expect(q(ADD)).not.toBeNull();
        await act(async () => { answer(WAITS); });
    });
    it('the line that is read out is in the page before it has words', async () => {
        await draw('removed');
        const line = document.querySelector('[data-access-adding] [role="status"]')!;
        expect([line.textContent, line.className]).toEqual(['', 'sr-only']);
    });
    it('signed in and not added: why', async () => {
        now = { ...REMOVED, why: 'Tynn refused to add this machine again (503)' }; await draw('failed');
        expect(q('[data-access-not-added]')!.textContent).toMatch(/You are signed in, but this computer was not added[.] Tynn refused/);
    });
});
