// @vitest-environment happy-dom
import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { accountsView } from '../src/core/accounts-view.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { RefusedSignIns } from '../src/core/refused-sign-ins.js';
import type { DriverEvents } from '../src/core/session.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { AccountsChip } from '../src/renderer/components/AccountsChip.js';
import { AccountsSettings } from '../src/renderer/components/AccountsSettings.js';

/**
 * Tynn #1462: a sign-in to somebody's cloud ends by itself, after as long as that company allows. Nobody reads the usage of such an account,
 * so a turn is the first to hear of it, and its card has to say so then. Every name is made up.
 */
const A = `account_${'a'.repeat(32)}`, B = `account_${'b'.repeat(32)}`;
const cloud: AccountRecord = { id: A, provider: 'claude', legacy: false, labelEdited: true, label: 'Work account', home: '/h', configDir: '/g/a', method: 'cloud',
    cloud: { kind: 'bedrock', profile: 'example-work', region: 'us-west-2' }, identity: { name: null, email: null, plan: null }, createdAt: '2026-12-28T00:00:00.000Z' };
const own: AccountRecord = { id: B, provider: 'claude', legacy: false, labelEdited: true, label: 'Other account', home: '/h', configDir: '/g/b', method: 'subscription',
    identity: { name: null, email: 'someone@example.invalid', plan: 'Max' }, createdAt: '2026-12-28T00:00:00.000Z' };

const book = (kept: unknown = []) => {
    const saved: string[][] = [], changed = vi.fn();
    return { saved, changed, refused: new RefusedSignIns({ load: () => kept, save: (ids) => { saved.push([...ids]); }, changed }) };
};
const view = (refused: RefusedSignIns) => accountsView([cloud, own], [], { claude: A }, refused.over({}, [A, B]));

describe('what a turn says of its account’s sign-in (Tynn #1462)', () => {
    it('one that ended signed out marks a cloud account at once, and that is kept over a restart of Genie', () => {
        const { refused, saved, changed } = book();
        refused.turned(cloud, false);
        expect([refused.has(A), saved, changed.mock.calls.length]).toEqual([true, [[A]], 1]);
        expect(view(refused)[0]!.accounts.find((a) => a.id === A)!.live).toMatchObject({ signedIn: false });
        expect(book(saved.at(-1)).refused.has(A)).toBe(true);
    });
    it('several agents that end so tell the windows once; one that replies takes it back', () => {
        const { refused, changed } = book();
        for (let i = 0; i < 3; i += 1) refused.turned(cloud, false);
        expect(changed).toHaveBeenCalledTimes(1);
        refused.turned(cloud, true);
        expect([refused.has(A), changed.mock.calls.length]).toEqual([false, 2]);
        refused.turned(cloud, true);
        expect(changed).toHaveBeenCalledTimes(2);
    });
    it('any other account is asked about itself, as before: a turn says nothing of it here', () => {
        const { refused, changed } = book();
        refused.turned(own, false);
        expect([refused.has(B), changed.mock.calls.length]).toEqual([false, 0]);
    });
});

describe('the session host says how a turn left the sign-in (Tynn #1462)', () => {
    let dir: string, host: SessionHost;
    const events: { e: DriverEvents | null } = { e: null }, said: [string, boolean][] = [];
    const noTree: ProcessTree = { snapshot: () => [], killTree: (p) => ({ killed: p.length, refused: false }) };
    const driverFor: DriverFor = () => (options) => { events.e = options.events; return { start: () => {}, prompt: () => {}, kill: () => {}, get cliSessionId() { return null; } }; };
    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'genie-cloud-signed-out-'));
        said.length = 0;
        host = new SessionHost({ userData: dir, driverFor, processTree: noTree, activeAccount: () => cloud, onTurnSignIn: (account, signedIn) => { said.push([account.id, signedIn]); } });
    });
    afterEach(async () => { host.stopAll(); await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
    const ends = (failure: { kind: string; reason: string } | null) => {
        const agent = agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name: 'atlas' });
        host.start(agent, dir);
        host.prompt(agent.id, 'go', 'you');
        events.e!.onTurnEnd?.((failure === null ? { stopReason: 'end_turn', isError: false, raw: 'success' } : { stopReason: null, isError: true, raw: 'error_during_execution', failure }) as never);
        return agent.id;
    };
    it('AWS gave no credentials (Claude Code’s own reason): signed out, on that account, and the agent waits to be brought back', async () => {
        const id = ends({ kind: 'auth', reason: 'cloud_credential_error' });
        await vi.waitFor(() => expect(said).toEqual([[A, false]]));
        expect(host.signedOutAgents('claude', A)).toEqual([id]);
    });
    it('a reply: signed in', async () => {
        ends(null);
        await vi.waitFor(() => expect(said).toEqual([[A, true]]));
    });
    it('a turn that failed for something else says nothing of it', async () => {
        const id = ends({ kind: 'other', reason: 'made_up' });
        await vi.waitFor(() => expect(host.lastTurnEnd(id as never)).toBe('failed'));
        expect(said).toEqual([]);
    });
});

describe('on the card (Tynn #1462)', () => {
    let box: HTMLDivElement;
    beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.body.appendChild(document.createElement('div')); });
    afterEach(() => { box.remove(); });
    it('Settings says "Sign in again" for it, and one press signs that account in', () => {
        const { refused } = book(), onAct = vi.fn(async () => ({ ok: true as const })), root = createRoot(box);
        const draw = () => act(() => root.render(<AccountsSettings snapshot={{ providers: view(refused), offers: [], clouds: true }} offerWindows="both" onSetOfferWindows={() => {}} onAct={onAct} />));
        const row = () => box.querySelector(`[data-settings-account="${A}"]`)!;
        draw();
        expect(row().querySelector('[data-account-signed-out]')).toBeNull();
        refused.turned(cloud, false);
        draw();
        expect(row().querySelector('[data-account-signed-out]')!.textContent).toBe('Sign in again before agents can use it.');
        const press = row().querySelector<HTMLButtonElement>('[data-action="account-sign-in"]')!;
        expect(press.textContent).toContain('Sign in again');
        act(() => { press.click(); });
        expect(onAct).toHaveBeenCalledWith({ kind: 'sign-in', id: A });
        act(() => root.unmount());
    });
    it('the account menu says the same', async () => {
        const { refused } = book(), root = createRoot(box);
        refused.turned(cloud, false);
        act(() => root.render(<AccountsChip view={view(refused)[0]!} offer={null} now={0} onAccountsAct={async () => ({ ok: true })} />));
        await act(async () => { box.querySelector('[data-account-chip="claude"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
        expect(document.querySelector(`[data-account="${A}"] [data-action="account-sign-in"]`)?.textContent).toContain('Sign in again');
        act(() => root.unmount());
    });
    it('one that was never signed in, so that no turn ran on it, still says "Sign in"', async () => {
        const { refused } = book(), root = createRoot(box);
        act(() => root.render(<AccountsChip view={view(refused)[0]!} offer={null} now={0} onAccountsAct={async () => ({ ok: true })} />));
        await act(async () => { box.querySelector('[data-account-chip="claude"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
        expect(document.querySelector(`[data-account="${A}"] [data-action="account-sign-in"]`)!.textContent!.trim()).toBe('Sign in');
        act(() => root.unmount());
    });
    it('genie-host joins them: a turn, a test that worked and AWS’s own word all count', () => {
        const source = readFileSync(join(__dirname, '..', 'src', 'main', 'genie-host.ts'), 'utf8');
        expect(source).toContain('onTurnSignIn: (account, signedIn, startedAt) => { refusedSignIns.turned(account, signedIn); accountKeys.turned(account, signedIn, startedAt); }');
        expect(source.match(/refusedSignIns\.turned\(account, true\)/g)).toHaveLength(2);
    });
});
