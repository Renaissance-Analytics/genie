// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { asksSignIn, connectEnded, DEVICE_REMOVED, NOT_ALLOWED, type RelayConnect } from '../src/core/relay-connect.js';
import { e2eWords } from '../src/main/relay-e2e.js';
import { RelayConnecting } from '../src/renderer/components/RelayConnecting.js';
import { EMPTY_FEATURES, type FeatureAction, type FeatureData } from '../src/renderer/features.js';
import { useOwnTynnSignIn, type OwnGenie } from '../src/renderer/own-tynn-sign-in.js';

/**
 * THE PAGE THAT SAYS "SIGN IN AGAIN" SIGNS IN (Tynn #1654): this device was removed in Tynn, so the window of another machine
 * ended. Its main button starts the sign-in of the Genie HERE, in the browser here; the window connects by itself after it.
 */
const PAGE = 'https://tynn.example/genie/connect';
type Tynn = NonNullable<FeatureData['integrations']>['tynn'];
const ADA = { name: 'Ada', email: 'ada@example.com' };

function ownGenie() {
    const state = { tynn: { host: 'https://tynn.example', user: ADA, signInUrl: null, message: null } as Tynn, list: { ok: false, reason: 'sign in to Tynn to see your workstations' } as { ok: boolean; reason?: string }, noticed: true, url: PAGE as string | null };
    const asked: FeatureAction[] = [], order: string[] = [];
    const listeners = new Set<(d: FeatureData) => void>();
    const data = (): FeatureData => ({ ...EMPTY_FEATURES, integrations: { tynnSignedIn: state.tynn.user !== null, gated: [], tynn: state.tynn } as never });
    const tell = (): void => { for (const l of [...listeners]) l(data()); };
    const own = {
        features: {
            snapshot: async () => data(),
            subscribe: (l: (d: FeatureData) => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
            act: async (a: FeatureAction) => {
                asked.push(a); order.push(a.kind);
                if (a.kind === 'integrations.tynnSignIn') state.tynn = { ...state.tynn, signInUrl: state.tynn.user === null ? state.url : null };
                if (a.kind === 'integrations.tynnCode') state.tynn = { ...state.tynn, message: 'Tynn did not take that code.' };
                tell();
                return data();
            },
        },
        // As the account does it: Tynn's no to this call is what signs this Genie out.
        tynnNetwork: { workstations: async () => { order.push('asked Tynn'); if (state.noticed && !state.list.ok) state.tynn = { ...state.tynn, user: null }; return state.list; } },
    } as unknown as OwnGenie;
    return { own, state, asked, order, tell, listeners };
}

const removed: RelayConnect = connectEnded(DEVICE_REMOVED);
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root, opened: string[], retried: number;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; opened = []; retried = 0; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); });
function PageOf({ own, state }: { own: OwnGenie | undefined; state: RelayConnect }) {
    const signIn = useOwnTynnSignIn(own, asksSignIn(state), { open: (url) => { opened.push(url); }, connect: () => { retried += 1; } });
    return <RelayConnecting name="studio" state={state} onRetry={() => { retried += 1; }} signIn={signIn} />;
}
const show = async (own: OwnGenie | undefined, state: RelayConnect = removed) => { act(() => root.render(<PageOf own={own} state={state} />)); await settle(); };
const button = (action: string) => host.querySelector<HTMLElement>(`[data-action="${action}"]`);
const press = async (action: string) => { act(() => { button(action)!.click(); }); await settle(); };

describe('the removed-device page', () => {
    it('has Sign in as its first button, and Retry beside it', async () => {
        await show(ownGenie().own);
        expect([...host.querySelectorAll('[data-problem="connect"] button')].map((b) => b.textContent)).toEqual(['Sign in', 'Retry']);
        await press('retry-connect');
        expect(retried).toBe(1);
        expect(opened).toEqual([]);
    });

    it('one press lets this Genie find out first, then opens the sign-in in the browser here, once', async () => {
        const t = ownGenie();
        await show(t.own);
        await press('relay-sign-in');
        expect(t.order).toEqual(['asked Tynn', 'integrations.tynnSignIn']);
        expect(opened).toEqual([PAGE]);
        expect(retried).toBe(0);
        expect(host.querySelector('[data-relay-signing-in] [role="status"]')?.textContent).toBe('Waiting for you to sign in in the browser. This window connects by itself after that.');
        expect(button('relay-sign-in')!.textContent).toBe('Open Tynn again');
        // Where no browser opens: the link, and the code by hand.
        expect(host.querySelector('[data-tynn-sign-in-url]')?.getAttribute('data-tynn-sign-in-url')).toBe(PAGE);
        expect(host.querySelector('[data-form="tynn-code"] input[name="code"]')).not.toBeNull();
        t.tell(); await settle();
        expect(opened).toHaveLength(1);
    });

    it('a code pasted there goes to this Genie, and Tynn’s no to it is said there', async () => {
        const t = ownGenie();
        await show(t.own);
        await press('relay-sign-in');
        const form = host.querySelector<HTMLFormElement>('[data-form="tynn-code"]')!;
        act(() => { form.querySelector<HTMLInputElement>('input[name="code"]')!.value = 'abc'; form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
        await settle();
        expect(t.asked.at(-1)).toEqual({ kind: 'integrations.tynnCode', code: 'abc' });
        expect(host.textContent).toContain('Tynn did not take that code.');
    });

    it('already signed in again elsewhere: it connects, and opens no second sign-in', async () => {
        const t = ownGenie();
        t.state.list = { ok: true };
        await show(t.own);
        await press('relay-sign-in');
        expect([retried, opened, t.asked]).toEqual([1, [], []]);
    });

    it('Tynn out of reach: said at the button, nothing opens', async () => {
        const t = ownGenie();
        t.state.noticed = false; t.state.list = { ok: false, reason: 'Tynn could not be reached' };
        await show(t.own);
        await press('relay-sign-in');
        expect(opened).toEqual([]);
        expect(document.body.textContent).toContain('Tynn could not be reached');
    });

    it('no keyring to keep a sign-in in: said, with where to set it up', async () => {
        const t = ownGenie();
        t.state.url = null;
        await show(t.own);
        await press('relay-sign-in');
        expect(opened).toEqual([]);
        expect(document.body.textContent).toContain('Settings, Tynn');
    });

    it('Retry while signed out says to sign in, so it can be done there too; every other end keeps Retry alone, and asks nothing of this Genie', async () => {
        const t = ownGenie();
        await show(t.own, { kind: 'failed', step: 'tynn', reason: 'Tynn did not give this machine a way in: sign in to Tynn, and check the workstation is shared with you', signIn: true });
        expect(button('relay-sign-in')).not.toBeNull();
        for (const reason of [NOT_ALLOWED, 'Tynn could not be reached (offline)', 'The connection dropped.']) {
            await show(t.own, { kind: 'failed', step: 'tynn', reason });
            expect([reason, button('relay-sign-in'), button('retry-connect') !== null, t.listeners.size]).toEqual([reason, null, true, 0]);
        }
        await show(undefined);
        expect([button('relay-sign-in'), button('retry-connect') !== null]).toEqual([null, true]);
    });

    it('a page that asks for a sign-in on the OTHER machine offers none here: Retry is its main button', () => {
        // Given a sign-in to offer, so that the page itself decides.
        const signIn = { onAction: async () => ({ ok: true as const }), url: null, message: null };
        const page = (state: RelayConnect) => { act(() => root.render(<RelayConnecting name="studio" state={state} onRetry={() => {}} signIn={signIn} />)); return button('retry-connect')!.className; };
        const main = page({ kind: 'failed', step: 'tynn', reason: 'Tynn could not be reached (offline)' });
        const beside = page({ kind: 'failed', step: 'host', reason: DEVICE_REMOVED, signIn: true });
        expect([button('relay-sign-in') !== null, beside === main]).toEqual([true, false]); // CONTROL: offered where it is this computer, with Retry beside it
        expect(page({ kind: 'failed', step: 'relay', reason: e2eWords.noKey('studio') })).toBe(main);
        expect(host.textContent).toContain('Open Genie on studio and sign in to Tynn there');
        expect(button('relay-sign-in')).toBeNull();
    });

    it('the window uses it with its OWN Genie, never the machine it shows', () => {
        const app = readFileSync('src/renderer/App.tsx', 'utf8');
        expect(app).toMatch(/useOwnTynnSignIn[(]ownWindowBridge[(][)],/);
        expect(app).toMatch(/<RelayConnecting [^\n]*signIn=[{]/);
    });
});
