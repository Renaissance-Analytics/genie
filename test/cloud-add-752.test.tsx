// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountsActionOf, askedOf, confirmedAction, type AccountsAction, type AccountsActResult } from '../src/core/account-settings.js';
import type { AccountRecord } from '../src/core/accounts.js';
import type { ClaudeSignInFailure } from '../src/core/claude-accounts.js';
import type { CloudPlace } from '../src/core/cloud-accounts.js';
import { ClaudeSignIns, type ClaudeSignInPorts } from '../src/main/claude-sign-ins.js';
import { AccountFailure } from '../src/renderer/components/AccountFailure.js';
import { AddAccountForm } from '../src/renderer/components/AddAccountForm.js';

/** Tynn #752: adding an account on somebody's cloud: names only, never a key; and its program installed from there when it is not. */
const AWS: CloudPlace = { kind: 'bedrock', profile: 'example-work', region: 'us-west-2' };
const add = (over: object = {}) => ({ kind: 'add-cloud', label: 'Work account', place: AWS, ...over }) as AccountsAction;

describe('the action a window sends', () => {
    it('carries the names and nothing else; a key, an unknown field or a missing name is no action', () => {
        expect(accountsActionOf({ ...add(), label: ' Work account ', key: 'made-up' })).toEqual(add());
        expect(accountsActionOf(add({ activate: false }))).toEqual(add({ activate: false }));
        for (const bad of [{ label: ' ' }, { place: { ...AWS, secretKey: 'made-up' } }, { place: { kind: 'bedrock', region: 'us-west-2' } }, { place: { ...AWS, profile: '--debug' } }]) expect(accountsActionOf(add(bad))).toBeNull();
        expect(accountsActionOf({ kind: 'install-program', key: 'cloud:Work account', extra: 1 })).toEqual({ kind: 'install-program', key: 'cloud:Work account' });
        expect(confirmedAction(add())).toEqual(add({ perUse: true }));
        // The same mark as another new account of that name, and never the name: what is at work is listed to every window (Tynn #1285).
        expect(askedOf(add())).toBe(askedOf({ kind: 'use-another', method: 'console', label: 'Work account' }));
        expect(askedOf(add())).not.toContain('Work');
    });
});

function world(over: Partial<ClaudeSignInPorts> = {}) {
    const book = new Map<string, AccountRecord>(), active: string[] = [];
    let n = 0, missing = true;
    const logins = vi.fn(async (): Promise<{ signedIn: boolean }> => { if (missing) throw Object.assign(new Error('The AWS CLI is not on this machine.'), { code: 'missing' }); return { signedIn: true }; });
    const install = vi.fn(async (_tool: string): Promise<AccountsActResult> => { missing = false; return { ok: true }; });
    const s = new ClaudeSignIns({
        get: (id) => book.get(id) ?? null, activeId: () => active.at(-1) ?? 'none', addClaude: async () => { throw new Error('not this one'); },
        addCloud: async ({ label, place }) => {
            const id = `account_${String(++n).padStart(32, '0')}`;
            const a: AccountRecord = { id, provider: 'claude', label, labelEdited: true, home: '/h', legacy: false, identity: { name: null, email: null, plan: null }, createdAt: '2026-12-28T00:00:00.000Z', configDir: `/g/${id}`, method: 'cloud', cloud: place };
            book.set(id, a);
            return a;
        },
        setActive: async (id) => { active.push(id); }, activated: () => {}, recordIdentity: async () => {}, forget: async (id) => { book.delete(id); }, removeDir: () => ({ ok: true }),
        open: async () => {}, changed: () => {}, tell: () => {}, platform: 'linux', login: async () => { throw new Error('never Claude Code'); },
        cloudLogin: logins, cloudState: async () => (missing ? { state: 'missing', reason: 'x' } : { state: 'signed-out', reason: 'x' }), installProgram: install,
        logout: async () => {}, describe: async () => ({ signedIn: false }), inUse: () => 0, payment: async () => ({ payment: 'perUse', billedTo: null }), agents: () => 2, signedInNow: async () => false,
        prepare: () => {}, ended: () => {}, signedInActive: () => {}, signedIn: () => {}, ...over,
    });
    return { s, book, active, logins, install, over: () => vi.waitFor(() => expect(s.view()).toEqual([])) };
}

describe('in the host (Tynn #752)', () => {
    it('the person says yes to who is billed before anything is added', async () => {
        const w = world();
        const r = await w.s.addCloud('Work account', AWS);
        expect(r).toMatchObject({ ok: false, confirm: { label: 'Work account', known: true, agents: 2, afterSignIn: true } });
        expect([w.book.size, w.logins.mock.calls.length]).toEqual([0, 0]);
    });
    it('one that is signed in at its provider already is not signed in again', async () => {
        const w = world({ cloudState: async () => ({ state: 'ready' }) });
        expect(await w.s.addCloud('Work account', AWS, undefined, { perUse: true })).toEqual({ ok: true });
        await w.over();
        expect(w.logins).not.toHaveBeenCalled();
        expect(w.active).toEqual([...w.book.keys()]);
        expect([...w.book.values()][0]!.cloud).toEqual(AWS);
    });
    it('its program is not there: no account is left, and what failed offers the install', async () => {
        const w = world();
        await w.s.addCloud('Work account', AWS, undefined, { perUse: true });
        await w.over();
        expect(w.book.size).toBe(0);
        expect(w.s.failures()).toMatchObject([{ install: { tool: 'aws-cli' }, retry: add({ perUse: true }) }]);
    });
    it('one Genie cannot install here offers its vendor’s page, with the reason (Tynn #1460)', async () => {
        const asked = vi.fn(async () => 'It needs a newer system.');
        const w = world({ programNotHere: asked });
        await w.s.addCloud('Work account', { kind: 'foundry', resource: 'example-resource' }, undefined, { perUse: true });
        await vi.waitFor(() => expect(w.s.failures()).toHaveLength(1));
        expect(asked.mock.calls).toEqual([['azure-cli']]);
        expect(w.s.failures()[0]!.install).toMatchObject({ page: expect.stringContaining('learn.microsoft.com'), why: 'It needs a newer system.' });
        expect(await w.s.install(w.s.failures()[0]!.key)).toMatchObject({ ok: false });
        expect(w.install).not.toHaveBeenCalled();
    });
    it('installed from there, the sign-in goes on by itself', async () => {
        const w = world();
        await w.s.addCloud('Work account', AWS, undefined, { perUse: true });
        await w.over();
        let done: () => void = () => {};
        const waits = new Promise<void>((ok) => { done = ok; }), real = w.install.getMockImplementation()!;
        w.install.mockImplementation(async (tool) => { await waits; return real(tool); });
        const key = w.s.failures()[0]!.key;
        expect(await w.s.install(key)).toEqual({ ok: true });
        expect(w.s.failures()[0]!.installing).toBe(true);
        // Pressed again it is the same one.
        expect(await w.s.install(key)).toEqual({ ok: true });
        done();
        await vi.waitFor(() => expect(w.active).toHaveLength(1));
        expect(w.install.mock.calls).toEqual([['aws-cli']]);
        expect(w.s.failures()).toEqual([]);
    });
    it('an install that fails says why, and can be pressed again', async () => {
        const w = world({ installProgram: async () => ({ ok: false, reason: 'No room on the disk.' }) });
        await w.s.addCloud('Work account', AWS, undefined, { perUse: true });
        await w.over();
        await w.s.install(w.s.failures()[0]!.key);
        await vi.waitFor(() => expect(w.s.failures()[0]).toMatchObject({ reason: 'No room on the disk.', install: { tool: 'aws-cli' } }));
        expect(w.s.failures()[0]!.installing).toBeUndefined();
    });
    it('installed, but what follows it breaks: the card is back with Retry, and nothing is left unhandled', async () => {
        const unhandled = vi.fn();
        process.on('unhandledRejection', unhandled);
        try {
            const account = { id: 'account_1', provider: 'claude', label: 'Work account', home: '/h', legacy: false, identity: { name: null, email: null, plan: null }, createdAt: '2026-12-28T00:00:00.000Z', configDir: '/g/account_1', method: 'cloud', cloud: AWS } as AccountRecord;
            let there = false;
            const w = world({ get: () => account, installProgram: async () => { there = true; return { ok: true }; },
                cloudState: async () => { if (there) throw new Error('The account book could not be read.'); return { state: 'missing', reason: 'x' }; } });
            await w.s.switchTo(account.id, undefined, { perUse: true });
            await w.over();
            await w.s.install(w.s.failures()[0]!.key);
            await vi.waitFor(() => expect(w.s.failures()).toMatchObject([{ reason: 'The account book could not be read.', retry: { kind: 'switch', id: account.id, perUse: true } }]));
            // The program is there now: Retry is what is left to press.
            expect(w.s.failures()[0]).not.toHaveProperty('install');
            expect(w.s.failures()[0]).not.toHaveProperty('installing');
            await new Promise((go) => { setTimeout(go, 0); });
            expect(unhandled).not.toHaveBeenCalled();
        } finally { process.off('unhandledRejection', unhandled); }
    });
    it('two that wait for the same program share one install, and both go on', async () => {
        const w = world();
        for (const label of ['Work account', 'Second account']) await w.s.addCloud(label, AWS, undefined, { perUse: true, activate: false });
        await w.over();
        let done: () => void = () => {};
        const waits = new Promise<void>((ok) => { done = ok; }), real = w.install.getMockImplementation()!;
        w.install.mockImplementation(async (tool) => { await waits; return real(tool); });
        for (const { key } of w.s.failures()) expect(await w.s.install(key)).toEqual({ ok: true });
        done();
        await vi.waitFor(() => expect(w.book.size).toBe(2));
        await w.over();
        expect(w.install).toHaveBeenCalledTimes(1);
        expect(w.s.failures()).toEqual([]);
    });
    it('one that was not pressed is not signed in by the other’s install: it has its Retry, and says the program is there', async () => {
        const w = world();
        for (const label of ['Work account', 'Second account']) await w.s.addCloud(label, AWS, undefined, { perUse: true, activate: false });
        await w.over();
        await w.s.install('cloud:Work account');
        await vi.waitFor(() => expect(w.book.size).toBe(1));
        await w.over();
        expect(w.s.failures()).toMatchObject([{ key: 'cloud:Second account', reason: 'The AWS CLI is on this machine now. Press Retry to sign Second account in.', retry: { kind: 'add-cloud', label: 'Second account' } }]);
        expect(w.s.failures()[0]).not.toHaveProperty('install');
    });
    it('put away while it installs, nothing is signed in after', async () => {
        const w = world();
        await w.s.addCloud('Work account', AWS, undefined, { perUse: true });
        await w.over();
        const failed = w.s.failures()[0]!, pressed = w.s.install(failed.key);
        w.s.cancel(failed.accountId);
        await pressed;
        await vi.waitFor(() => expect(w.install).toHaveBeenCalledTimes(1));
        await new Promise((go) => { setTimeout(go, 0); });
        expect(w.logins).toHaveBeenCalledTimes(1);
        expect(w.book.size).toBe(0);
    });
    it('Switch to one whose program has gone offers the install too', async () => {
        const w = world({ cloudState: async () => ({ state: 'ready' }) });
        await w.s.addCloud('Work account', AWS, undefined, { activate: false });
        await w.over();
        const account = [...w.book.values()][0]!, { id } = account;
        const v = world({ get: (x) => (x === id ? account : null) });
        expect(await v.s.switchTo(id, undefined, { perUse: true })).toEqual({ ok: true });
        await v.over();
        expect(v.s.failures()).toMatchObject([{ accountId: id, install: { tool: 'aws-cli' }, retry: { kind: 'switch', id, perUse: true } }]);
        expect(v.active).toEqual([]);
    });
});

let root: Root, box: HTMLDivElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.body.appendChild(document.createElement('div')); root = createRoot(box); });
afterEach(() => { act(() => root.unmount()); box.remove(); });
const type = (el: HTMLInputElement, value: string) => act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
const button = (name: string) => box.querySelector<HTMLButtonElement>(`[data-action="${name}"]`);

describe('the form (Tynn #752)', () => {
    const cloud = () => [...box.querySelectorAll<HTMLElement>('[data-add-account-method] button')].find((b) => b.textContent === 'Cloud');
    const field = (name: string) => box.querySelector<HTMLInputElement>(`input[data-cloud-field="${name}"]`)!;
    const draw = (provider: string, clouds: boolean) => { const onAdd = vi.fn(); act(() => root.render(<AddAccountForm provider={provider} clouds={clouds} onAdd={onAdd} onCancel={() => {}} />)); return onAdd; };

    it('asks for the names of the place, never a key, and sends them with the name', () => {
        const onAdd = draw('claude', true);
        act(() => { cloud()!.click(); });
        expect([...box.querySelectorAll('input[data-cloud-field]')].map((i) => i.getAttribute('data-cloud-field'))).toEqual(['profile', 'region', 'opus', 'sonnet', 'haiku']);
        expect(box.textContent).not.toMatch(/\bkey|token|secret|password/i);
        expect(box.textContent).toContain('Paid per use');
        type(box.querySelector<HTMLInputElement>('input[data-add-account-name]')!, 'Work account');
        type(field('profile'), 'example-work');
        expect(button('account-add-sign-in')!.disabled).toBe(true);
        type(field('region'), 'us-west-2');
        type(field('opus'), 'example.opus-1');
        act(() => { button('account-add-sign-in')!.click(); });
        expect(onAdd).toHaveBeenCalledWith({ kind: 'add-cloud', label: 'Work account', place: { ...AWS, models: { opus: 'example.opus-1' } }, activate: false });
    });
    it('in a narrow window who pays is chosen from a list, for the names do not fit beside each other', () => {
        draw('claude', true);
        const list = box.querySelector<HTMLSelectElement>('select[data-add-account-paid-by]')!;
        expect([...list.options].map((o) => o.textContent)).toEqual(['Subscription', 'Console', 'Cloud']);
        act(() => { list.value = 'cloud'; list.dispatchEvent(new Event('change', { bubbles: true })); });
        expect(field('profile')).not.toBeNull();
        // One of the two is on the screen, never both.
        expect(list.closest('[class~="sm:hidden"]')).not.toBeNull();
        expect(cloud()!.closest('[class~="max-sm:hidden"]')).not.toBeNull();
    });
    it('a name that cannot be one is said at its field, and nothing can be sent', () => {
        draw('claude', true);
        act(() => { cloud()!.click(); });
        type(box.querySelector<HTMLInputElement>('input[data-add-account-name]')!, 'Work account');
        type(field('profile'), 'example-work');
        type(field('region'), 'US West');
        expect(box.textContent).toContain('This cannot be a region');
        expect(button('account-add-sign-in')!.disabled).toBe(true);
    });
    it('a host that does not know them is not asked for one, nor is Codex', () => {
        draw('claude', false);
        expect(cloud()).toBeUndefined();
        draw('codex', true);
        expect(cloud()).toBeUndefined();
    });
});

describe('what failed offers the install (Tynn #752)', () => {
    const draw = (over: Partial<ClaudeSignInFailure>) => {
        const onInstall = vi.fn(async () => ({ ok: true }));
        act(() => root.render(<AccountFailure reason="The AWS CLI is not on this machine." install={over.install} installing={over.installing} getIt={{ action: { kind: 'install-program', key: 'cloud:Work account' }, run: onInstall }} retry={{ action: add(), run: () => {} }} onDismiss={() => {}} mark={{}} />));
        return onInstall;
    };
    const aws = { name: 'AWS CLI', by: 'Amazon', tool: 'aws-cli' } as const;
    it('one press, and before it: for whom, from whom, and that no administrator is needed', async () => {
        const onInstall = draw({ install: aws });
        expect(box.textContent).toMatch(/only for you/i);
        expect(box.textContent).toContain('Amazon');
        expect(box.textContent).toMatch(/no administrator/i);
        await act(async () => { button('account-install-program')!.click(); });
        expect(onInstall).toHaveBeenCalledTimes(1);
    });
    it('while it runs it says so, and cannot be pressed again', () => {
        draw({ install: aws, installing: true });
        expect(button('account-install-program')!.disabled).toBe(true);
        expect(box.textContent).toContain('Installing');
        expect(button('account-retry')).toBeNull();
    });
    it('Azure where Genie cannot install it: why, its vendor’s page, and Retry once it is there', () => {
        draw({ install: { name: 'Azure CLI', by: 'Microsoft', page: 'https://learn.microsoft.com/cli/azure/install-azure-cli', why: 'It needs a newer system.' } });
        expect(box.textContent).toContain('It needs a newer system.');
        expect(box.textContent).not.toMatch(/no administrator/i);
        expect(button('account-install-program')).toBeNull();
        expect(box.querySelector('a[data-action="account-get-program"]')!.getAttribute('href')).toContain('learn.microsoft.com');
        expect(button('account-retry')).not.toBeNull();
    });
});
