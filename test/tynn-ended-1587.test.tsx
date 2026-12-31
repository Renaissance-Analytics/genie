// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TYNN_ENDED } from '../src/core/tynn-ended.js';
import { tynnIntegration } from '../src/main/feature-machine.js';
import { TynnAccount, type TynnAccountPort } from '../src/main/tynn-account.js';
import { TynnAccountService } from '../src/main/tynn-account-service.js';
import { Shell } from '../src/renderer/Shell.js';
import { EMPTY_SNAPSHOT } from '../src/renderer/bridge.js';
import { EMPTY_FEATURES, type FeatureData } from '../src/renderer/features.js';
import { fakeTynnStorage, PAIRING_SCOPES, PAIRING_TOKEN, plainCredentialStore } from './helpers/tynn-storage.js';
import { isTynnMetaCall, matchingTynnMeta } from './helpers/tynn-meta.js';

/**
 * TYNN ENDED THIS SIGN-IN (Tynn #1587): the device was removed there, or its key taken back. Tynn answers with no reason, so none
 * is claimed. It is said on every page until the person signs in again or closes it; a sign-out they pressed themselves is not.
 */
const OTHER = `gpk_${'1'.repeat(26)}.${'c'.repeat(64)}`;

/** Tynn as the account meets it. `me`: what /me answers a key; codes give the key that is next. */
function tynn() {
    const state = { me: 200, token: PAIRING_TOKEN, reachable: true };
    const say = (status: number, body: unknown) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
    const jar = new Map<string, string>();
    const timers: Array<{ ms: number; fn: () => void }> = [];
    const ports = {
        ...fakeTynnStorage(), credentials: plainCredentialStore, host: () => 'https://tynn.example',
        schedule: (ms: number, fn: () => void) => { const t = { ms, fn }; timers.push(t); return () => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); }; },
        cookies: { set: async (_h: string, n: string, v: string) => { jar.set(n, v); }, get: async (_h: string, n: string) => jar.get(n) ?? null, clear: async () => { jar.clear(); } },
        fetch: async (url: string, init: Parameters<import('../src/main/tynn-account.js').SessionFetch>[1]) => {
            if (!state.reachable) throw new Error('offline');
            if (isTynnMetaCall(url.slice('https://tynn.example'.length), init)) return matchingTynnMeta();
            const me = { id: '7', name: 'Ada', email: 'ada@example.com' };
            if (init.credentials === 'include') return say(200, { ...me, pairing_token: state.token, pairing_scopes: PAIRING_SCOPES });
            return state.me === 200 ? say(200, init.method === 'DELETE' ? { revoked: true } : me) : say(state.me, { message: 'Not found.' });
        },
    };
    /** The wait of that length is over. */
    const after = async (ms: number) => {
        const i = timers.findIndex((t) => t.ms === ms);
        if (i < 0) throw new Error(`nothing waits ${ms} ms`);
        timers.splice(i, 1)[0]!.fn();
        for (let n = 0; n < 5; n++) await new Promise((r) => setTimeout(r, 0));
    };
    return { ports, state, timers, after };
}
const code = (c: string): string => c.repeat(64);

describe('the account', () => {
    it.each([404, 401])('Tynn’s no (%s) to a sign-in it had given is kept, over a restart too, until the next sign-in', async (no) => {
        const t = tynn();
        const account = await TynnAccount.open(t.ports);
        expect(account.ended()).toBeNull();
        await account.signIn(code('a'));
        expect(account.ended()).toBeNull();
        let told = 0;
        account.onChange(() => { told += 1; });
        t.state.me = no;
        await account.recheck();
        expect(account.status().signedIn).toBe(false);
        // 401 takes the key away; a 404 may be a short fault, and is looked at once more before it is said.
        if (no === 404) { expect(account.ended()).toBeNull(); await t.after(5_000); }
        const ended = account.ended();
        expect(ended).toMatch(/^[0-9a-f]{12}$/);
        expect(told).toBeGreaterThan(0);
        const next = await TynnAccount.open(t.ports);
        if (no === 404) await t.after(5_000);
        expect(next.ended()).toBe(ended);

        t.state.me = 200;
        t.state.token = OTHER;
        expect((await next.signIn(code('b'))).ok).toBe(true);
        expect(next.ended()).toBeNull();
        expect((await TynnAccount.open(t.ports)).ended()).toBeNull();
        t.state.me = no;
        await next.recheck();
        if (no === 404) await t.after(5_000);
        // Another sign-in that ended is news again, though the last one was closed.
        expect(next.ended()).toMatch(/^[0-9a-f]{12}$/);
        expect(next.ended()).not.toBe(ended);
    });

    it('one short fault at Tynn: signed out at once, nothing is said, and five seconds later it is as before by itself', async () => {
        const t = tynn();
        const account = await TynnAccount.open(t.ports);
        await account.signIn(code('a'));
        const told: Array<[boolean, string | null]> = [];
        account.onChange(() => { told.push([account.status().signedIn, account.ended()]); });
        t.state.me = 404;
        await account.recheck();
        expect(account.status().signedIn).toBe(false);
        t.state.me = 200;
        await t.after(5_000);
        expect(told).toEqual([[false, null], [true, null]]);
        expect(t.timers, 'nothing more is asked').toEqual([]);
        // A later one is a first one again.
        t.state.me = 404;
        await account.recheck();
        expect(account.ended()).toBeNull();
        await t.after(5_000);
        expect(account.ended()).not.toBeNull();
    });

    it('other calls meanwhile are no second look, and do not put it off', async () => {
        const t = tynn();
        const account = await TynnAccount.open(t.ports);
        await account.signIn(code('a'));
        t.state.me = 404;
        for (let i = 0; i < 3; i++) { await account.recheck(); await account.request('/api/v1/me', { method: 'GET' }); }
        expect(account.ended()).toBeNull();
        expect(t.timers.filter((x) => x.ms === 5_000)).toHaveLength(1);
        await t.after(5_000);
        expect(account.ended()).not.toBeNull();
    });

    it('a second look that Tynn does not answer says nothing; the next no does', async () => {
        const t = tynn();
        const account = await TynnAccount.open(t.ports);
        await account.signIn(code('a'));
        t.state.me = 404;
        await account.recheck();
        t.state.reachable = false;
        await t.after(5_000);
        expect(account.ended()).toBeNull();
        t.state.reachable = true;
        await t.after(30_000);
        expect(account.ended()).not.toBeNull();
    });

    it('a no that was said heals by itself: Tynn answers again, and nothing is said any more', async () => {
        const t = tynn();
        const account = await TynnAccount.open(t.ports);
        await account.signIn(code('a'));
        t.state.me = 404;
        await account.recheck();
        await t.after(5_000);
        expect(account.ended()).not.toBeNull();
        t.state.me = 200;
        await t.after(30_000);
        expect(account.status().signedIn).toBe(true);
        expect(account.ended()).toBeNull();
    });

    it('a sign-out the person pressed ended nothing, also one pressed after Tynn did; nor does a Tynn that is out of reach', async () => {
        const t = tynn();
        const account = await TynnAccount.open(t.ports);
        await account.signIn(code('a'));
        t.state.reachable = false;
        await account.recheck();
        expect(account.ended()).toBeNull();
        expect((await TynnAccount.open(t.ports)).ended()).toBeNull();
        t.state.reachable = true;
        await account.signOut();
        expect(account.ended()).toBeNull();
        await account.signIn(code('b'));
        t.state.me = 404;
        await account.recheck();
        await t.after(5_000);
        expect(account.ended()).not.toBeNull();
        await account.signOut();
        expect(account.ended()).toBeNull();
    });

    it('a sign-out pressed while the second look is still to come: there is none any more', async () => {
        const t = tynn();
        const account = await TynnAccount.open(t.ports);
        await account.signIn(code('a'));
        t.state.me = 404;
        await account.recheck();
        await account.signOut();
        expect([account.ended(), t.timers]).toEqual([null, []]);
        expect((await TynnAccount.open(t.ports)).ended()).toBeNull();
    });
});

describe('what the window is told', () => {
    it('by the host’s account, as it happens', async () => {
        const t = tynn();
        const account = await TynnAccount.open(t.ports);
        await account.signIn(code('a'));
        const service = new TynnAccountService(account), heard: Array<string | null> = [];
        service.onEvent((dump) => heard.push(dump.ended));
        t.state.me = 404;
        await account.recheck();
        await t.after(5_000);
        expect(heard).toEqual([null, account.ended()]);
        expect(service.dump()).toMatchObject({ status: { signedIn: false }, ended: account.ended() });
        expect(account.ended()).not.toBeNull();
        expect(readFileSync('src/main/genie-host.ts', 'utf8')).toContain('ended: () => featureTynn.dump().ended');
    });
    const port = (ended: string | null, status: ReturnType<TynnAccountPort['status']> = { signedIn: false }): TynnAccountPort => ({
        status: () => status, ended: () => ended, host: () => 'https://tynn.example', startSignIn: async () => ({ url: '' }), signIn: async () => ({ ok: false, reason: '' }), signOut: async () => ({ ok: true, revoked: true }), onChange: () => () => {},
    });
    it('that Tynn ended it, only while signed out and not too old for Tynn', () => {
        expect(tynnIntegration({} as never, port('abc')).tynn.ended).toBe('abc');
        expect('ended' in tynnIntegration({} as never, port(null)).tynn).toBe(false);
        expect('ended' in tynnIntegration({} as never, port('abc', { signedIn: true, host: '', user: { name: '', email: '' } })).tynn).toBe(false);
        expect('ended' in tynnIntegration({} as never, port('abc', { signedIn: false, tooOld: { minGenie: null, reason: '' } as never })).tynn).toBe(false);
    });
});

describe('the window', () => {
    const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let host: HTMLDivElement, root: Root, went: string[], asked: unknown[];
    const start = (): void => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); };
    beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; window.localStorage.clear(); went = []; asked = []; start(); });
    afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; window.localStorage.clear(); });
    const features = (ended: string | null, signedIn = false): FeatureData => ({ ...EMPTY_FEATURES, integrations: { tynnSignedIn: signedIn, gated: [], tynn: { host: 'https://tynn.ai', user: null, signInUrl: null, message: null, ...(ended === null ? {} : { ended }) }, github: { status: 'signed-in' } } as never });
    const show = (f: FeatureData, more: Record<string, unknown> = {}, workspaces: unknown[] = [{ id: 'w', path: '/w', agentsKnown: true }]): void => act(() => root.render(
        <Shell route="genie://dashboard" snapshot={{ ...EMPTY_SNAPSHOT, workspaces: workspaces as never }} features={f} servable={['dashboard', 'agent', 'workspace']} agentDetail={null} agentResolved={false} selectedRowId={null} chatThread={null} pinned={null}
            onNavigate={(to) => { went.push(to); }} onFeature={(a) => { asked.push(a); }} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}} onOpenPalette={() => {}} onSelectRow={() => {}} onSend={() => {}} onCloseChat={() => {}} answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={() => {}} {...more} />,
    ));
    const bar = (): HTMLElement | null => host.querySelector('[data-tynn-ended]');
    const press = (action: string): void => act(() => { bar()!.querySelector<HTMLElement>(`[data-action="${action}"]`)!.click(); });

    it('says it, with Sign in that leads to the sign-in', () => {
        show(features('one'));
        expect(bar()!.textContent).toContain('Tynn ended this sign-in. Sign in again to use Tynn here.');
        expect(TYNN_ENDED).toBe('Tynn ended this sign-in. Sign in again to use Tynn here.');
        press('tynn-ended-sign-in');
        expect(went).toEqual(['genie://settings/tynn']);
        expect(asked).toEqual([{ kind: 'integrations.tynnSignIn' }]);
        // It stays until they are signed in.
        expect(bar()).not.toBeNull();
        show(features(null, true));
        expect(bar()).toBeNull();
    });

    it('one press goes to Tynn’s settings and starts the sign-in, there too, and shows the work at both buttons; pressed again meanwhile it asks nothing twice (Tynn #1654)', async () => {
        const waiting: Array<(outcome: unknown) => void> = [];
        const there = { route: 'genie://settings/tynn', servable: ['settings'], onFeature: (a: unknown) => { asked.push(a); return new Promise((done) => { waiting.push(done); }); } };
        show(features('one'), there);
        const button = (from: ParentNode, action: string): HTMLElement => from.querySelector<HTMLElement>(`[data-action="${action}"]`)!;
        const busy = (b: HTMLElement): boolean => b.getAttribute('aria-busy') === 'true';
        expect([busy(button(bar()!, 'tynn-ended-sign-in')), busy(button(host, 'tynn-sign-in'))]).toEqual([false, false]);
        press('tynn-ended-sign-in');
        await act(async () => { await new Promise((r) => setTimeout(r, 600)); });
        expect(asked).toEqual([{ kind: 'integrations.tynnSignIn' }]);
        expect([busy(button(bar()!, 'tynn-ended-sign-in')), busy(button(host, 'tynn-sign-in'))]).toEqual([true, true]);
        press('tynn-ended-sign-in');
        expect(asked).toHaveLength(1);
        await act(async () => { waiting[0]!({ ok: false, reason: 'no browser could be opened' }); await Promise.resolve(); });
        expect(document.body.textContent).toContain('no browser could be opened');
    });

    it('once the sign-in is started, Tynn’s settings and the bar say so in the same words, and both open the page again (Tynn #1654)', () => {
        const WAITING = 'Waiting for you to sign in in the browser';
        const there = { route: 'genie://settings/tynn', servable: ['settings'] };
        const started = features('one'), page = (): HTMLElement => host.querySelector<HTMLElement>('[data-tynn-sign-in]')!;
        const words = (): unknown[] => [bar()?.textContent?.includes(WAITING), page().querySelector('[role="status"]')?.textContent ?? null, bar()?.querySelector('[data-action="tynn-ended-sign-in"]')?.textContent, page().querySelector('[data-action="tynn-sign-in"]')?.textContent];
        show(started, there);
        expect(words()).toEqual([false, null, 'Sign in', 'Open Tynn in your browser']);
        const tynn = { ...started.integrations!.tynn, signInUrl: 'https://tynn.example/genie/connect' };
        show({ ...started, integrations: { ...started.integrations!, tynn } }, there);
        expect(words()).toEqual([true, WAITING, 'Open Tynn again', 'Open Tynn again']);
        // One thing at a time: that it ended was said before the press.
        expect(bar()!.textContent).not.toContain(TYNN_ENDED);
        show(features(null, true), there);
        expect([bar(), host.textContent?.includes(WAITING)]).toEqual([null, false]);
    });

    it('Tynn’s settings say what is missing until then, not that Tynn is optional; a sign-out of their own, and a first visit, keep today’s words (Tynn #1574)', () => {
        const there = { route: 'genie://settings/tynn', servable: ['settings'] };
        const page = (): string => host.querySelector('[data-settings-tynn]')!.textContent!;
        show(features('one'), there);
        const open = page();
        expect(open).toContain('Until you sign in again, your Tynn projects and issues are not shown here, and your other computers cannot be reached. Everything else works as before.');
        expect(open).not.toMatch(/optional|fully usable/i);
        // The bar closed, it is as true as before.
        press('tynn-ended-close');
        expect(page()).toBe(open);
        show(features(null), there);
        expect(page()).toMatch(/optional/i);
        expect(page()).not.toContain('Until you sign in again');
    });

    it('closed, it stays closed after a restart of the window; the next one that ends is said', () => {
        show(features('one'));
        press('tynn-ended-close');
        expect(bar()).toBeNull();
        act(() => root.unmount()); host.remove(); start();
        show(features('one'));
        expect(bar()).toBeNull();
        show(features('two'));
        expect(bar()).not.toBeNull();
    });

    it('closed, signed in and ended once more, it is said again', () => {
        show(features('one'));
        press('tynn-ended-close');
        show(features(null, true));
        show(features('one'));
        expect(bar()).not.toBeNull();
    });

    it('with no workspace yet, the first page does not call it optional beside it; a sign-out of their own keeps today’s line', () => {
        show(features('one'), {}, []);
        expect(host.textContent).toContain(TYNN_ENDED);
        expect(host.textContent).not.toContain('Not signed in to Tynn (optional)');
        press('tynn-ended-close');
        expect(host.textContent).toContain('Not signed in to Tynn (optional)');
        show(features(null), {}, []);
        expect(bar()).toBeNull();
        expect(host.textContent).toContain('Not signed in to Tynn (optional)');
    });

    it('a window that drives another machine does not say it: there it is that machine’s sign-in', () => {
        show(features('one'), { remote: { host: 'studio', driving: false } });
        expect(bar()).toBeNull();
    });
});
