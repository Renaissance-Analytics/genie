// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import type { Root } from 'react-dom/client';
import type { ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pressOf, type AccountsAction, type AccountsActResult } from '../src/core/account-settings.js';
import { accountsView, type AccountsSnapshot } from '../src/core/accounts-view.js';
import { listedMs, WorkBook, type AtWork } from '../src/core/at-work.js';
import { HOST_ACTIONS } from '../src/core/host-actions.js';
import type { AccountsSettingsProps } from '../src/renderer/components/AccountsSettings.js';
import type { AccountsChipProps } from '../src/renderer/components/AccountsChip.js';

/**
 * ACCOUNTS ANSWER AT THE BUTTON, IN EVERY WINDOW (Tynn #1285). A switch, a sign-in or a name works from the press at every button that
 * starts it; the host says what it is doing, so a second window, or another machine that looks at this one, shows the same and
 * takes no second press; and all of them are over together.
 */
const A = 'account_a', B = 'account_b';
const NOW = Date.UTC(2026, 11, 26, 12);
type Live = NonNullable<AccountsSnapshot['providers'][number]['accounts'][number]['live']>;
const live = (signedIn: boolean): Live => ({ signedIn, check: { state: signedIn ? 'ready' : 'signedOut', differences: [] } }) as unknown as Live;
const snapshot = (atWork: readonly AtWork[] | undefined, active = A): AccountsSnapshot => ({
    providers: accountsView([
        { id: A, provider: 'claude', label: 'Main', identity: { email: 'main@example.invalid', plan: 'max' } },
        { id: B, provider: 'claude', label: 'Weekly', identity: { email: 'weekly@example.invalid', plan: 'max' }, configDir: '/accounts/b' },
    ], [], { claude: active }, { [A]: live(true), [B]: live(true) }),
    offers: [], signIns: [], signInFailures: [], ...(atWork ? { atWork } : {}),
});

/** One window: the renderer's own modules, loaded anew, so what one knows of a press is not the other's. */
async function openWindow() {
    vi.resetModules();
    const react = await import('react');
    const { createRoot } = await import('react-dom/client');
    const { hostSays, NO_ANSWER_MS } = await import('../src/renderer/components/HostButton.js');
    const { AccountsSettings } = await import('../src/renderer/components/AccountsSettings.js');
    const { AccountsChip } = await import('../src/renderer/components/AccountsChip.js');
    const box = document.createElement('div'); document.body.append(box);
    const root: Root = createRoot(box);
    const turn = (run: () => void) => react.act(async () => { run(); await Promise.resolve(); });
    const settings = (props: Partial<AccountsSettingsProps> & { snapshot: AccountsSnapshot }) => turn(() => {
        root.render(react.createElement(AccountsSettings as ComponentType<AccountsSettingsProps>, { offerWindows: 'both', onSetOfferWindows: () => {}, now: NOW, ...props }));
        hostSays({ accounts: props.snapshot.providers.flatMap((p) => p.accounts), atWork: props.snapshot.atWork ?? [] });
    });
    const chip = (props: Partial<AccountsChipProps> & { snapshot: AccountsSnapshot }) => turn(() => {
        const { snapshot: s, ...rest } = props;
        root.render(react.createElement(AccountsChip as ComponentType<AccountsChipProps>, { view: s.providers[0]!, offer: null, now: NOW, ...rest }));
        hostSays({ accounts: s.providers.flatMap((p) => p.accounts), atWork: s.atWork ?? [] });
    });
    const row = (id: string) => box.querySelector<HTMLElement>(`[data-settings-account="${id}"]`)!;
    const button = (id: string, name: string) => row(id).querySelector<HTMLButtonElement>(`[data-action="${name}"]`)!;
    const click = (el: Element | null) => { if (!el) throw new Error('nothing to press'); return turn(() => { (el as HTMLElement).click(); }); };
    return { box, turn, settings, chip, row, button, click, NO_ANSWER_MS, close: () => turn(() => { root.unmount(); box.remove(); }) };
}
type Win = Awaited<ReturnType<typeof openWindow>>;
const wins: Win[] = [];
const open = async () => { const w = await openWindow(); wins.push(w); return w; };
const state = (b: HTMLButtonElement) => [b.getAttribute('aria-busy') === 'true', b.disabled];

beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
afterEach(async () => { for (const w of wins.splice(0)) await w.close(); vi.useRealTimers(); });

describe('what the host is doing with the accounts', () => {
    it('is listed from its begin to its answer, whatever the answer; and it is said both times', async () => {
        const told = vi.fn(); const book = new WorkBook(told);
        let answer: (r: string) => void = () => {};
        const work: AtWork = { action: 'accounts.switch', of: B };
        const done = book.during(work, () => new Promise<string>((ok) => { answer = ok; }));
        expect([book.list(), told.mock.calls.length]).toEqual([[work], 1]);
        answer('yes');
        expect(await done).toBe('yes');
        expect([book.list(), told.mock.calls.length]).toEqual([[], 2]);
        await expect(book.during(work, () => Promise.reject(new Error('no')))).rejects.toThrow('no');
        expect(book.list()).toEqual([]);
    });
    it('the same asked twice is listed once, until both are over', async () => {
        const book = new WorkBook(() => {}); const ends: Array<() => void> = [];
        const work: AtWork = { action: 'accounts.switch', of: B };
        const both = [0, 1].map(() => book.during(work, () => new Promise<void>((ok) => { ends.push(ok); })));
        expect(book.list()).toEqual([work]);
        ends[0]!(); await both[0];
        expect(book.list()).toEqual([work]);
        ends[1]!(); await both[1];
        expect(book.list()).toEqual([]);
    });
    it('one that never ends leaves the list at its limit, and the log names it; it goes on, and its late answer still reaches who asked', async () => {
        vi.useFakeTimers();
        const told = vi.fn(), log = vi.fn(); const book = new WorkBook(told, log);
        const work: AtWork = { action: 'accounts.switch', of: 'an id nobody logs' };
        let answer: (r: string) => void = () => {};
        const done = book.during(work, () => new Promise<string>((ok) => { answer = ok; }));
        vi.advanceTimersByTime(listedMs('accounts.switch') - 1);
        expect([book.list(), log.mock.calls.length]).toEqual([[work], 0]);
        vi.advanceTimersByTime(1);
        expect([book.list(), told.mock.calls.length, log.mock.calls.length]).toEqual([[], 2, 1]);
        expect([String(log.mock.calls[0]![0]).includes('accounts.switch'), String(log.mock.calls[0]![0]).includes(work.of)]).toEqual([true, false]);
        // Asked again meanwhile, it is listed for that one, and the first one's late end does not take it off.
        let second: () => void = () => {};
        const again = book.during(work, () => new Promise<void>((ok) => { second = ok; }));
        answer('yes');
        expect([await done, book.list()]).toEqual(['yes', [work]]);
        second(); await again;
        expect([book.list(), log.mock.calls.length, vi.getTimerCount()]).toEqual([[], 1, 0]);
    });
    it('each action has a limit of its own, and those that wait for a program being updated have the longer one', () => {
        expect((['accounts.switch', 'accounts.sign-in', 'accounts.remove'] as const).every((a) => listedMs(a) > listedMs('accounts.rename'))).toBe(true);
        expect(listedMs('accounts.rename')).toBeGreaterThan(30_000);
    });
    it('a listener that fails stops no action and leaves nothing listed', async () => {
        const log = vi.fn(); const book = new WorkBook(() => { throw new Error('no window'); }, log);
        const work: AtWork = { action: 'accounts.rename', of: B };
        await expect(book.during(work, () => Promise.resolve('done'))).resolves.toBe('done');
        expect([book.list(), log.mock.calls.length]).toEqual([[], 2]);
    });
    it('every account action is a press with a name, and the same thing asked another way is the same press', () => {
        const every: AccountsAction[] = [
            { kind: 'rename', id: A, label: 'x' }, { kind: 'forget', id: A }, { kind: 'set-active', id: A }, { kind: 'switch', id: A }, { kind: 'sign-in', id: A }, { kind: 'cancel-sign-in', id: A },
            { kind: 'submit-code', requestId: 'r', code: 'secret' }, { kind: 'sign-out', id: A }, { kind: 'use-another', method: 'console', label: 'New' }, { kind: 'read-usage', provider: 'claude', id: A, manual: true },
            { kind: 'move-now', provider: 'claude', fresh: true }, { kind: 'follow', provider: 'claude', mode: 'same' }, { kind: 'plugin-server', provider: 'codex', id: 'p@m/s', on: true }, { kind: 'dismiss-left', provider: 'claude', key: 'k' },
            { kind: 'add-cloud', label: 'New', place: { kind: 'bedrock', profile: 'example-work', region: 'us-west-2' } }, { kind: 'open-sign-in', id: A }, { kind: 'install-program', key: 'cloud:New' }, { kind: 'test-account', id: A },
        ];
        for (const action of every) expect(HOST_ACTIONS[pressOf(action).action], action.kind).toBeDefined();
        expect(pressOf({ kind: 'set-active', id: B })).toEqual(pressOf({ kind: 'switch', id: B, perUse: true }));
        expect(pressOf({ kind: 'switch', id: A })).not.toEqual(pressOf({ kind: 'switch', id: B }));
        // A code the CLI asked for is kept nowhere, the list of what is under way included.
        expect(JSON.stringify(pressOf({ kind: 'submit-code', requestId: 'r', code: 'secret' }))).not.toContain('secret');
        // Nor is the name the person typed for a new one: which one it is, and no more.
        const add = (label: string) => pressOf({ kind: 'use-another', method: 'console', label });
        expect([JSON.stringify(add('Studio')).includes('Studio'), add('Studio').of === add('Studio').of, add('Studio').of === add('Other').of]).toEqual([false, true, false]);
        // One on somebody's cloud the same (Tynn #752), its place included; and the program its sign-in did not find, by that failure's key.
        const place = { kind: 'bedrock', profile: 'example-work', region: 'us-west-2' } as const, cloud = pressOf({ kind: 'add-cloud', label: 'Studio', place }), program = (key: string) => pressOf({ kind: 'install-program', key });
        expect([cloud, /Studio|example|west/.test(JSON.stringify([cloud, program('cloud:Studio')]))]).toEqual([add('Studio'), false]);
        expect(program('cloud:Studio')).not.toEqual(program('cloud:Other'));
    });
});

describe('what the host says of its accounts', () => {
    it('has what is under way and, where an account on a cloud can be added, that it can (Tynn #752), its AWS profile set up too (Tynn #1462): on Linux and Windows, not on macOS; and that it keeps API keys, where it does (Tynn #1452)', () => {
        const source = readFileSync('src/main/genie-host.ts', 'utf8'), line = source.split('\n').find((l) => l.includes('const accountsSnapshot = '))!;
        // The end of the host's own line, as it is, on each system.
        const end = line.slice(line.lastIndexOf('...codexSignIns.failures()], ') + '...codexSignIns.failures()], '.length, line.lastIndexOf('});')).replaceAll(' as const', '');
        const says = (platform: string, keysKept: boolean): unknown => new Function('process', 'accountsAtWork', 'keysKept', `return { ${end} };`)({ platform }, { list: () => ['under way'] }, keysKept);
        const all = { atWork: ['under way'], clouds: true, awsSetUp: true };
        expect(['linux', 'win32', 'darwin'].map((p) => says(p, false))).toEqual([all, all, { atWork: ['under way'] }]);
        expect(says('linux', true)).toEqual({ ...all, keys: true });
    });
});

describe('two windows on one host', () => {
    it('Switch pressed in one shows in both, takes no press in the other, and both are over together', async () => {
        const one = await open(), two = await open();
        let active = A, answer: () => void = () => {};
        const asked: AccountsAction[] = [];
        const draw = async () => { for (const w of [one, two]) await w.settings({ snapshot: snapshot(book.list(), active), onAct }); };
        const book = new WorkBook(() => {});
        const onAct = (action: AccountsAction): Promise<AccountsActResult> => {
            if (action.kind === 'read-usage') return Promise.resolve({ ok: true });
            asked.push(action);
            return book.during(pressOf(action), () => new Promise<AccountsActResult>((ok) => { answer = () => ok({ ok: true }); }));
        };
        await draw();
        expect([state(one.button(B, 'account-switch')), state(two.button(B, 'account-switch'))]).toEqual([[false, false], [false, false]]);
        await one.click(one.button(B, 'account-switch'));
        await draw();
        expect([state(one.button(B, 'account-switch')), state(two.button(B, 'account-switch'))]).toEqual([[true, true], [true, true]]);
        await two.click(two.button(B, 'account-switch'));
        expect(asked).toEqual([{ kind: 'switch', id: B }]);
        active = B;
        await one.turn(() => { answer(); });
        await draw();
        expect([one, two].map((w) => [w.button(B, 'account-switch'), w.box.querySelectorAll('[aria-busy="true"]').length])).toEqual([[null, 0], [null, 0]]);
    });
    it('a refusal ends it in both, is said where it was pressed, and the other can press again', async () => {
        const one = await open(), two = await open();
        const no = { ok: false as const, reason: 'Claude Code did not answer.' };
        let answer: () => void = () => {};
        const book = new WorkBook(() => {});
        const onAct = (action: AccountsAction): Promise<AccountsActResult> => (action.kind === 'read-usage' ? Promise.resolve({ ok: true }) : book.during(pressOf(action), () => new Promise<AccountsActResult>((ok) => { answer = () => ok(no); })));
        const draw = async () => { for (const w of [one, two]) await w.settings({ snapshot: snapshot(book.list()), onAct }); };
        await draw(); await one.click(one.button(B, 'account-switch')); await draw();
        expect(state(two.button(B, 'account-switch'))).toEqual([true, true]);
        await one.turn(() => { answer(); }); await draw();
        expect([one, two].map((w) => [state(w.button(B, 'account-switch')), w.row(B).textContent!.includes(no.reason)])).toEqual([[[false, false], true], [[false, false], false]]);
    });
});

describe('every button of the accounts', () => {
    const never = () => new Promise<AccountsActResult>(() => {});
    const asks = (answer: (a: AccountsAction) => Promise<AccountsActResult> = never) => vi.fn((a: AccountsAction): Promise<AccountsActResult> => (a.kind === 'read-usage' ? Promise.resolve({ ok: true }) : answer(a)));

    it('Settings and the popover: the same Switch, so one press shows at both', async () => {
        const w = await open(); const onAct = asks();
        await w.settings({ snapshot: snapshot([]), onAct }); await w.click(w.button(B, 'account-switch'));
        await w.chip({ snapshot: snapshot([]), onAccountsAct: onAct });
        await w.click(w.box.querySelector('[data-account-chip="claude"]'));
        expect(state(document.querySelector<HTMLButtonElement>(`[data-account-popover="claude"] [data-account="${B}"] [data-action="account-switch"]`)!)).toEqual([true, true]);
    });
    it('a name is saving from the press, and the field stays until the host has it', async () => {
        const w = await open(); let answer: (r: AccountsActResult) => void = () => {};
        const onAct = asks(() => new Promise((ok) => { answer = ok; }));
        await w.settings({ snapshot: snapshot([]), onAct });
        await w.click(w.row(B).querySelector('[data-row-menu]')); await w.click(document.querySelector('[data-row-item="rename"]')!.closest('[role="menuitem"]'));
        await w.click(w.button(B, 'account-rename-save'));
        expect([state(w.button(B, 'account-rename-save')), w.row(B).querySelector('[data-account-rename-input]') !== null]).toEqual([[true, true], true]);
        await w.turn(() => { answer({ ok: true }); });
        expect(w.row(B).querySelector('[data-account-rename-input]')).toBeNull();
    });
    it('what the row’s menu asked works at its button once the menu is closed, and that asks once', async () => {
        const w = await open(); const onAct = asks();
        await w.settings({ snapshot: snapshot([]), onAct });
        const menu = () => w.row(B).querySelector<HTMLButtonElement>('[data-row-menu]')!;
        await w.click(menu()); await w.click(document.querySelector('[data-row-item="forget"]')!.closest('[role="menuitem"]'));
        expect(state(menu())).toEqual([true, true]);
        expect(onAct.mock.calls.map((c) => c[0]).filter((a) => a.kind !== 'read-usage')).toEqual([{ kind: 'forget', id: B }]);
        expect(menu().closest('li')!.getAttribute('data-settings-account')).toBe(B);
        expect(w.row(A).querySelector<HTMLButtonElement>('[data-row-menu]')!.getAttribute('aria-busy')).not.toBe('true');
    });
    it('signing out is said in words in place of the row’s buttons, so it cannot be asked twice', async () => {
        const w = await open(); const onAct = asks();
        await w.settings({ snapshot: snapshot([]), onAct });
        await w.click(w.row(B).querySelector('[data-row-menu]')); await w.click(document.querySelector('[data-row-item="sign-out"]')!.closest('[role="menuitem"]'));
        expect([w.row(B).querySelector('[data-account-leaving]')?.textContent, w.row(B).querySelector('[data-row-menu]')]).toEqual(['Signing out…', null]);
        expect(onAct.mock.calls.map((c) => c[0]).filter((a) => a.kind !== 'read-usage')).toEqual([{ kind: 'sign-out', id: B }]);
        expect(w.row(A).querySelector('[data-row-menu]')).not.toBeNull();
    });
    it('Add account works from the press and stays until the host has answered; a second press adds no second one', async () => {
        const w = await open(); let answer: (r: AccountsActResult) => void = () => {};
        const onAct = asks(() => new Promise((ok) => { answer = ok; }));
        await w.settings({ snapshot: snapshot([]), onAct });
        await w.click(w.box.querySelector('[data-action="account-add"]'));
        const input = w.box.querySelector<HTMLInputElement>('[data-add-account] input')!;
        await w.turn(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Third'); input.dispatchEvent(new Event('input', { bubbles: true })); });
        const send = () => w.box.querySelector<HTMLButtonElement>('[data-action="account-add-sign-in"]')!;
        await w.click(send());
        expect(state(send())).toEqual([true, true]);
        await w.turn(() => { w.box.querySelector('[data-add-account]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
        expect(onAct.mock.calls.filter((c) => c[0].kind === 'use-another')).toHaveLength(1);
        await w.turn(() => { answer({ ok: true }); });
        expect(w.box.querySelector('[data-add-account]')).toBeNull();
    });
    it('the choices above the accounts are saving until the host shows them', async () => {
        const w = await open(); const onSetOfferWindows = vi.fn(() => Promise.resolve({ ok: true }));
        const draw = (offerWindows: string) => w.settings({ snapshot: snapshot([]), offerWindows, onSetOfferWindows });
        await draw('both');
        const block = () => w.box.querySelector<HTMLElement>('[data-switch-offer-windows]')!;
        await w.click([...block().querySelectorAll('button, [role="radio"]')].find((b) => b.textContent?.trim() === 'Weekly') ?? null);
        expect([onSetOfferWindows.mock.calls.length, block().querySelector('[data-choice-saving]')?.textContent]).toEqual([1, 'Saving…']);
        await draw('weekly');
        expect(block().querySelector('[data-choice-saving]')).toBeNull();
    });
});
