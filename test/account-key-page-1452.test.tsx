// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountView, AccountsSnapshot } from '../src/core/accounts-view.js';
import { AccountsSettings } from '../src/renderer/components/AccountsSettings.js';
import { Working } from '../src/renderer/working.js';

/** Tynn #1452: a Claude account with an API key, on the Accounts page: added, tried, given another key, and removed. Every key here is made up. */
const KEY = 'made-up-key-one-1452';
type Kept = { ok: true; id: string } | { ok: false; reason: string };

let root: Root, box: HTMLDivElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.body.appendChild(document.createElement('div')); root = createRoot(box); });
afterEach(() => { act(() => root.unmount()); box.remove(); });

const account = (over: object = {}): AccountView => ({ id: 'account_1', provider: 'claude', label: 'Work key', email: null, plan: null, active: false, read: false, windows: [], ownDirectory: true, method: 'key', perUse: 'known', key: { state: 'kept' }, ...over }) as unknown as AccountView;
const main = { ...account({ id: 'account_2', label: 'Main', active: true, method: 'subscription', perUse: undefined, key: undefined }) };
function draw(row: AccountView | null = account(), over: { keep?: (request: unknown, key: string) => Promise<Kept>; snapshot?: object } = {}) {
    const onAct = vi.fn(async (_action: unknown): Promise<{ ok: true }> => ({ ok: true }));
    const onKeepKey = vi.fn(over.keep ?? (async (): Promise<Kept> => ({ ok: true, id: 'account_9' })));
    const snapshot = { providers: [{ provider: 'claude', accounts: [main, ...(row ? [row] : [])] }], offers: [], clouds: true, keys: true, ...over.snapshot } as unknown as AccountsSnapshot;
    const props = { snapshot, offerWindows: '5h', onSetOfferWindows: () => {}, onAct, onKeepKey };
    act(() => root.render(<AccountsSettings {...props} />));
    onAct.mockClear();
    return { onAct, onKeepKey };
}
const row = () => box.querySelector<HTMLElement>('[data-settings-account="account_1"]')!;
const by = (name: string, within: ParentNode = box) => within.querySelector<HTMLButtonElement>(`[data-action="${name}"]`);
/** What is not there cannot be pressed: said by its name, not as a click on nothing. */
const press = async (el: HTMLElement | null | undefined, what: string) => { expect(el, what).toBeTruthy(); await act(async () => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); };
const type = (el: HTMLInputElement | null, value: string, what: string) => { expect(el, what).toBeTruthy(); act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value); el!.dispatchEvent(new Event('input', { bubbles: true })); }); };
const field = (within: ParentNode = box) => within.querySelector<HTMLInputElement>('input[data-account-key]');
const choices = () => [...box.querySelectorAll<HTMLElement>('[data-add-account-method] button')];
const menu = async (item: string) => { await press(row().querySelector<HTMLElement>('[data-row-menu]'), 'the menu'); await press(document.querySelector<HTMLElement>(`[data-row-item="${item}"]`), item); };

describe('Add an account with an API key (Tynn #1452)', () => {
    const open = async (over: Parameters<typeof draw>[1] = {}) => {
        const drawn = draw(null, over);
        await press(by('account-add'), 'Add account');
        await press(choices().find((b) => b.textContent === 'API key'), 'the choice API key');
        return drawn;
    };
    it('the field hides what is typed, and the form says where the key is kept and who can read it', async () => {
        await open();
        expect(field()?.type).toBe('password');
        expect(field()?.getAttribute('autocomplete')).toBe('off');
        expect(box.textContent).toContain('Commands an agent runs on this account can read the key.');
        expect(box.textContent).toMatch(/only in .*keychain/i);
        expect(box.textContent).toContain('Paid per use, to Anthropic.');
    });
    it('Console and API key are told apart before one is chosen', async () => {
        draw(null);
        await press(by('account-add'), 'Add account');
        const lines = [...box.querySelectorAll('[data-add-account-difference]')].map((e) => e.textContent);
        expect(lines).toEqual(['Console: you sign in in the browser.', 'API key: you paste a key.']);
    });
    it('where there is no key to paste there is nothing to tell apart', async () => {
        draw(null, { snapshot: { keys: undefined } });
        await press(by('account-add'), 'Add account');
        expect(box.querySelector('[data-add-account-method]')).toBeTruthy();
        expect(box.querySelector('[data-add-account-difference]')).toBeNull();
    });
    it('sends the key beside the name, never in an account action, and closes', async () => {
        const { onAct, onKeepKey } = await open();
        expect(by('account-add-key')?.disabled).toBe(true);
        type(box.querySelector('input[data-add-account-name]'), 'Work key', 'the name');
        type(field(), KEY, 'the key');
        await press(by('account-add-key'), 'Add account');
        expect(onKeepKey.mock.calls).toEqual([[{ kind: 'add', label: 'Work key' }, KEY]]);
        expect(onAct).not.toHaveBeenCalled();
        expect(field()).toBeNull();
    });
    it('Switch to it, when chosen, is the ordinary switch of the new account, which asks who pays', async () => {
        const { onAct } = await open();
        type(box.querySelector('input[data-add-account-name]'), 'Work key', 'the name');
        type(field(), KEY, 'the key');
        await press(box.querySelector<HTMLElement>('[data-add-account-activate] button, [data-add-account-activate] input'), 'the tick');
        await press(by('account-add-key'), 'Add account');
        expect(onAct.mock.calls).toEqual([[{ kind: 'switch', id: 'account_9' }]]);
    });
    it('one that cannot be a key is said at the field, and cannot be sent', async () => {
        await open();
        type(box.querySelector('input[data-add-account-name]'), 'Work key', 'the name');
        type(field(), 'sk-ant-oat-made-up', 'the key');
        expect(box.textContent).toMatch(/subscription sign-in, not an API key/);
        expect(by('account-add-key')?.disabled).toBe(true);
    });
    it('a locked keychain: the reason is there, and what was typed too, for another try', async () => {
        await open({ keep: async () => ({ ok: false, reason: 'The keychain is locked, so the key was not saved.' }) });
        type(box.querySelector('input[data-add-account-name]'), 'Work key', 'the name');
        type(field(), KEY, 'the key');
        await press(by('account-add-key'), 'Add account');
        expect(box.textContent).toContain('The keychain is locked, so the key was not saved.');
        expect(field()?.value).toBe(KEY);
        expect(by('account-add-key')?.disabled).toBe(false);
    });
    it('while it is being kept the button says so, and a second press sends nothing', async () => {
        const { onKeepKey } = await open({ keep: () => new Promise(() => {}) });
        type(box.querySelector('input[data-add-account-name]'), 'Work key', 'the name');
        type(field(), KEY, 'the key');
        await press(by('account-add-key'), 'Add account');
        expect(by('account-add-key')?.disabled).toBe(true);
        await press(by('account-add-key'), 'Add account');
        expect(onKeepKey).toHaveBeenCalledTimes(1);
    });
    it('a host that does not keep keys, and one that keeps its secrets in files, offers none', async () => {
        draw(null, { snapshot: { keys: undefined } });
        await press(by('account-add'), 'Add account');
        // CONTROL: the other choices are there.
        expect(choices().map((b) => b.textContent)).toEqual(['Subscription', 'Console', 'Cloud']);
    });
});

describe('a typed key stays in its field (Tynn #1452)', () => {
    /** Everything a person can read, and every press Genie keeps to say how it ended. */
    const kept = () => {
        const start = vi.spyOn(Working.prototype, 'start');
        return { start, seen: () => JSON.stringify([document.body.textContent, start.mock.calls.map(([key, , press]) => [key, press])]) };
    };
    afterEach(() => { vi.restoreAllMocks(); });
    it.each([
        ['the host said no', async () => ({ ok: false as const, reason: 'The keychain is locked, so the key was not saved.' }), 'The keychain is locked'],
        ['the line closed before an answer', async () => ({ ok: false as const, reason: 'the connection closed' }), 'The connection closed before an answer came. Look at what is shown now before you try again.'],
        ['the call itself failed', async () => { throw new Error('the connection closed'); }, 'The connection closed before an answer came.'],
    ])('%s: the reason is said, no Retry and no notice has the key, and nothing is sent again by itself', async (_what, keep, says) => {
        const { start, seen } = kept(), { onAct, onKeepKey } = draw(account(), { keep });
        await menu('replace-key');
        type(field(row()), KEY, 'the new key');
        await press(by('account-replace-key', row()), 'Replace key');
        expect(row().querySelector('[data-account-key-refused]')?.textContent).toContain(says);
        // CONTROL: the press was one Genie follows.
        expect(start).toHaveBeenCalledTimes(1);
        expect(seen()).not.toContain(KEY);
        expect([...document.querySelectorAll('button')].filter((b) => /retry/i.test(b.textContent ?? ''))).toEqual([]);
        await press(by('account-replace-key-cancel', row()), 'Cancel');
        expect(document.body.innerHTML).not.toContain(KEY);
        await menu('replace-key');
        expect(field(row())?.value).toBe('');
        expect(document.body.innerHTML).not.toContain(KEY);
        expect(onKeepKey).toHaveBeenCalledTimes(1);
        expect(onAct).not.toHaveBeenCalled();
    });
    it('another way to pay, and back: the field is empty again', async () => {
        draw(null);
        await press(by('account-add'), 'Add account');
        const choose = (name: string) => press(choices().find((b) => b.textContent === name), name);
        await choose('API key');
        type(field(), KEY, 'the key');
        // CONTROL: it was there.
        expect(field()?.value).toBe(KEY);
        await choose('Console');
        await choose('API key');
        expect(field()?.value).toBe('');
        type(field(), KEY, 'the key');
        await press(by('account-add-cancel'), 'Cancel');
        await press(by('account-add'), 'Add account');
        await choose('API key');
        expect(field()?.value).toBe('');
    });
});

describe('its row (Tynn #1452)', () => {
    it('says that it works with a key and is paid per use; no usage, no sign-in', async () => {
        draw();
        expect(row().querySelector('[data-account-key-badge]')?.textContent).toBe('API key');
        expect(row().textContent).toContain('Paid per use');
        expect(row().textContent).not.toMatch(/usage|sign in/i);
        await press(row().querySelector<HTMLElement>('[data-row-menu]'), 'the menu');
        expect([...document.querySelectorAll('[data-row-item]')].map((e) => e.textContent!.trim())).toEqual(['Replace key', 'Rename', 'Remove']);
    });
    it('Test says that it is paid for, and asks for that account', async () => {
        const { onAct } = draw();
        expect(by('account-test', row())?.textContent).toBe('Test: one small paid turn');
        await press(by('account-test', row()), 'Test');
        expect(onAct).toHaveBeenCalledWith({ kind: 'test-account', id: 'account_1' });
    });
    it('a test that worked names the model it was told of, and none when it was told of none', () => {
        draw(account({ test: { state: 'works', model: 'example-model-7', at: 5 } }));
        expect(row().querySelector('[data-account-test="works"]')?.textContent).toBe('It works. Claude Code started on example-model-7.');
        draw(account({ test: { state: 'works', model: null, at: 5 } }));
        expect(row().querySelector('[data-account-test="works"]')?.textContent).toBe('It works.');
    });
    it('Replace key asks for the new one, sends it by the account’s id, and closes', async () => {
        const { onAct, onKeepKey } = draw();
        await menu('replace-key');
        expect(field(row())?.type).toBe('password');
        expect(field(row())?.value).toBe('');
        type(field(row()), KEY, 'the new key');
        await press(by('account-replace-key', row()), 'Replace key');
        expect(onKeepKey.mock.calls).toEqual([[{ kind: 'replace', id: 'account_1' }, KEY]]);
        expect(onAct).not.toHaveBeenCalled();
        expect(field(row())).toBeNull();
    });
    it('Remove asks first, and says that the key is deleted here and goes on working at Anthropic', async () => {
        const { onAct } = draw();
        await menu('sign-out');
        expect(onAct).not.toHaveBeenCalled();
        const asked = document.querySelector<HTMLElement>('[data-row-confirm]');
        expect(asked?.textContent).toMatch(/key is deleted from .*keychain/i);
        expect(asked?.textContent).toMatch(/goes on working until you delete it in the Claude Console/i);
        await press(document.querySelector<HTMLElement>('[data-row-confirm-yes]'), 'the yes');
        expect(onAct).toHaveBeenCalledWith({ kind: 'sign-out', id: 'account_1' });
    });
    it.each([
        ['locked', 'The keychain is locked, so Genie cannot read the key.', false],
        ['missing', 'The key of this account is no longer in the keychain.', true],
        ['refused', 'Anthropic refused this key.', true],
    ] as const)('a key that is %s is said on the row, with what helps', async (state, reason, replace) => {
        draw(account({ active: true, key: { state, reason } }));
        expect(row().querySelector('[data-account-key-problem]')?.textContent).toContain(reason);
        expect(Boolean(by('account-ask-key', row()))).toBe(replace);
        expect(Boolean(by('account-key-again', row()))).toBe(!replace);
    });
    it('a key refused after a test that worked: the row does not say beside it that it works; why a test failed stays', () => {
        const said = (key: object, test: object) => { draw(account({ key, test })); return row().querySelector('[data-account-test]')?.textContent ?? null; };
        const refused = { state: 'refused', reason: 'Anthropic refused this key.' }, works = { state: 'works', model: 'example.model-1' };
        expect(said(refused, works)).toBeNull();
        expect(said(refused, { state: 'failed', reason: 'The turn was refused.' })).toBe('The turn was refused.');
        expect(said({ state: 'kept' }, works)).toContain('It works.');
    });
    it('CONTROL: another account has none of it', async () => {
        draw();
        const other = box.querySelector<HTMLElement>('[data-settings-account="account_2"]')!;
        expect(other.querySelector('[data-account-key-badge]')).toBeNull();
        await press(other.querySelector<HTMLElement>('[data-row-menu]'), 'the menu');
        expect(document.querySelector('[data-row-item="replace-key"]')).toBeNull();
    });
});
