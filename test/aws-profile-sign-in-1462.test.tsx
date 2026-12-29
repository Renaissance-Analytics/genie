// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import type { ClaudeSignInFailure } from '../src/core/claude-accounts.js';
import type { AwsSetUp, CloudPlace } from '../src/core/cloud-accounts.js';
import { ClaudeSignIns, type ClaudeSignInPorts } from '../src/main/claude-sign-ins.js';
import { AccountFailure } from '../src/renderer/components/AccountFailure.js';
import { AddAccountForm } from '../src/renderer/components/AddAccountForm.js';

/** Tynn #1462: a Bedrock account on a machine that has no AWS profile, from the form and from the failure. Every name is made up. */
const AWS: CloudPlace = { kind: 'bedrock', profile: 'example-work', region: 'us-west-2' };
const NAMES: AwsSetUp = { startUrl: 'https://example.awsapps.com/start', startRegion: 'us-east-1', accountId: '123456789012', role: 'ExampleRole' };
const YES = { perUse: true } as const;
const failing = (code: string, message = 'made-up words') => Object.assign(new Error(message), { code });

function world(over: Partial<ClaudeSignInPorts> = {}) {
    const book = new Map<string, AccountRecord>(), active: string[] = [], events: string[] = [], told: string[] = [], shown: unknown[] = [];
    let n = 0, there = false;
    const setUp = vi.fn(async (_place: unknown, _names: AwsSetUp, _signal: AbortSignal): Promise<'written' | 'there'> => { events.push('set up'); there = true; return 'written'; });
    const add = (label: string, place: CloudPlace): AccountRecord => {
        const id = `account_${String(++n).padStart(32, '0')}`;
        const a: AccountRecord = { id, provider: 'claude', label, labelEdited: true, home: '/h', legacy: false, identity: { name: null, email: null, plan: null }, createdAt: '2026-12-28T00:00:00.000Z', configDir: `/g/${id}`, method: 'cloud', cloud: place };
        book.set(id, a);
        return a;
    };
    const s = new ClaudeSignIns({
        get: (id) => book.get(id) ?? null, activeId: () => active.at(-1) ?? 'none', addClaude: async () => { throw new Error('not this one'); }, addCloud: async ({ label, place }) => add(label, place),
        setActive: async (id) => { active.push(id); }, activated: () => {}, recordIdentity: async () => {}, forget: async (id) => { book.delete(id); }, removeDir: () => ({ ok: true }),
        open: async () => {}, changed: () => {}, tell: (words, _retry, _about, card) => { told.push(words); shown.push(card ?? false); }, platform: 'linux', login: async () => { throw new Error('never Claude Code'); },
        cloudLogin: async () => { events.push('sign in'); if (!there) throw failing('no-profile', 'This machine has no AWS profile named example-work yet.'); return { signedIn: true }; },
        cloudState: async () => ({ state: 'signed-out', reason: 'x' }), cloudSetUp: setUp, cloudWorks: ({ profile }) => { events.push(`${profile} works`); },
        logout: async () => {}, describe: async () => ({ signedIn: false }), inUse: () => 0, payment: async () => ({ payment: 'perUse', billedTo: null }), agents: () => 0, signedInNow: async () => false,
        prepare: () => {}, ended: () => {}, signedInActive: () => {}, signedIn: () => {}, ...over,
    });
    return { s, book, active, events, told, shown, setUp, add, over: () => vi.waitFor(() => expect(s.view()).toEqual([])) };
}

describe('what its notice leads to (Tynn #1452)', () => {
    const add = async (over: Partial<ClaudeSignInPorts>, how: { setUp?: AwsSetUp } = {}) => { const w = world(over); await w.s.addCloud('Work account', AWS, undefined, { ...YES, ...how }); await w.over(); return w; };
    it('the card, where a second try can only fail again: no such profile, one that says something else, or the program missing', async () => {
        const none = await add({}), other = await add({ cloudSetUp: async () => { throw failing('profile-taken', 'There is one.'); } }, { setUp: NAMES });
        const missing = await add({ cloudLogin: async () => { throw failing('missing', 'The AWS CLI is not on this machine.'); } });
        expect([none.told.length, other.told.length, missing.told.length]).toEqual([1, 1, 1]);
        expect([none.shown, other.shown, missing.shown]).toEqual([[true], [true], [true]]);
    });
    it('CONTROL: Retry, where the same thing again can work', async () => {
        const said = async () => { throw new Error('The AWS CLI did not sign Work account in.'); };
        expect((await add({ cloudLogin: said })).shown).toEqual([false]);
        expect((await add({ cloudLogin: said }, { setUp: NAMES })).shown).toEqual([false]);
    });
});

describe('in the host (Tynn #1462)', () => {
    it('from the form: the person’s yes, then the profile, then the sign-in, and it is kept once that worked', async () => {
        const w = world();
        expect(await w.s.addCloud('Work account', AWS, undefined, { setUp: NAMES })).toMatchObject({ ok: false, confirm: {} });
        expect(w.setUp).not.toHaveBeenCalled();
        expect(await w.s.addCloud('Work account', AWS, undefined, { ...YES, setUp: NAMES })).toEqual({ ok: true });
        await w.over();
        expect(w.setUp).toHaveBeenCalledWith(AWS, NAMES, expect.any(AbortSignal));
        expect(w.events).toEqual(['set up', 'sign in', 'example-work works']);
        expect([w.book.size, w.active.length]).toEqual([1, 1]);
    });
    it('the profile is missing: no account is left, and the card asks for the four names; with them the sign-in goes on', async () => {
        const w = world();
        await w.s.addCloud('Work account', AWS, undefined, YES);
        await w.over();
        const failed = w.s.failures()[0]!;
        expect(failed).toMatchObject({ key: 'cloud:Work account', setUp: { profile: 'example-work', state: 'names' } });
        expect([failed.setUp!.typed, failed.install, w.book.size]).toEqual([undefined, undefined, 0]);
        expect(await w.s.setUpProfile(failed.key, NAMES)).toEqual({ ok: true });
        await w.over();
        expect(w.events).toEqual(['sign in', 'set up', 'sign in', 'example-work works']);
        expect([w.s.failures(), w.active.length]).toEqual([[], 1]);
    });
    it('an account that is there already, on a machine without its profile: from Switch, and it is active after', async () => {
        const w = world(), account = w.add('Work account', AWS);
        await w.s.switchTo(account.id, undefined, YES);
        await w.over();
        await w.s.setUpProfile(w.s.failures()[0]!.key, NAMES);
        await w.over();
        expect(w.events).toEqual(['sign in', 'set up', 'sign in', 'example-work works']);
        expect(w.active).toEqual([account.id]);
    });
    it('a profile of that name that says something else: said, and what is left to press uses it as it is', async () => {
        const w = world({ cloudSetUp: async () => { throw failing('profile-taken', 'This machine already has an AWS profile named example-work.'); } });
        await w.s.addCloud('Work account', AWS, undefined, { ...YES, setUp: NAMES });
        await w.over();
        const failed = w.s.failures()[0]!;
        expect(failed).toMatchObject({ reason: 'This machine already has an AWS profile named example-work.', setUp: { state: 'other' } });
        expect(failed.retry).toEqual({ kind: 'add-cloud', label: 'Work account', place: AWS, perUse: true });
        expect(w.events).toEqual([]);
        expect(await w.s.setUpProfile(failed.key, NAMES)).toMatchObject({ ok: false });
    });
    it('one that is there with the same names is said to be used', async () => {
        const w = world({ cloudSetUp: async () => 'there' });
        await w.s.addCloud('Work account', AWS, undefined, { ...YES, setUp: NAMES });
        await w.over();
        expect(w.told[0]).toMatch(/already has the AWS profile example-work.*uses it/);
    });
    it('a sign-in that fails with the names that were typed gives them back to be put right', async () => {
        const w = world({ cloudLogin: async () => { throw new Error('The AWS CLI did not sign Work account in.'); } });
        await w.s.addCloud('Work account', AWS, undefined, { ...YES, setUp: NAMES });
        await w.over();
        expect(w.s.failures()[0]).toMatchObject({ setUp: { state: 'names', typed: NAMES }, retry: { kind: 'add-cloud', setUp: NAMES } });
        expect(w.events).toEqual(['set up']);
    });
    it('without the program: its install is offered first, and the four names are not asked for again after it', async () => {
        let installed = false;
        const w: ReturnType<typeof world> = world({ installProgram: async () => { installed = true; return { ok: true }; }, cloudSetUp: async (...a) => { if (!installed) throw failing('missing', 'The AWS CLI is not on this machine.'); return w.setUp(...a); } });
        await w.s.addCloud('Work account', AWS, undefined, { ...YES, setUp: NAMES });
        await w.over();
        const failed = w.s.failures()[0]!;
        expect(failed).toMatchObject({ install: { tool: 'aws-cli' } });
        expect(failed.setUp).toBeUndefined();
        await w.s.install(failed.key);
        await vi.waitFor(() => expect(w.active).toHaveLength(1));
        expect(w.setUp).toHaveBeenCalledWith(AWS, NAMES, expect.any(AbortSignal));
    });
    it('Cancel while it is set up: nothing is signed in, and no card', async () => {
        const w = world({ cloudSetUp: (_p, _n, signal) => new Promise((_ok, no) => { signal.addEventListener('abort', () => no(failing('cancelled'))); }) });
        await w.s.addCloud('Work account', AWS, undefined, { ...YES, setUp: NAMES });
        // Meanwhile it says what it does.
        await vi.waitFor(() => expect(w.s.view()).toMatchObject([{ settingUp: 'example-work' }]));
        w.s.cancel([...w.book.keys()][0]!);
        await w.over();
        expect([w.events, w.s.failures(), w.book.size]).toEqual([[], [], 0]);
    });
    it('genie-host does it with the program its sign-ins use, and keeps what it began beside its own records', () => {
        const source = readFileSync(join(__dirname, '..', 'src', 'main', 'genie-host.ts'), 'utf8');
        expect(source).toContain("action.kind === 'set-up-profile'");
        expect(source).toMatch(/new AwsProfiles\(\{ run: startCloud,/);
        expect(source).toContain('setUp: action.setUp');
        expect(source).toContain('awsSetUp: true');
    });
});

let root: Root, box: HTMLDivElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.body.appendChild(document.createElement('div')); root = createRoot(box); });
afterEach(() => { act(() => root.unmount()); box.remove(); });
const type = (el: HTMLInputElement, value: string) => act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
const button = (name: string) => box.querySelector<HTMLButtonElement>(`[data-action="${name}"]`);
const field = (name: string) => box.querySelector<HTMLInputElement>(`input[data-cloud-field="${name}"]`)!;
const FOUR = ['startUrl', 'startRegion', 'accountId', 'role'] as const;
const fill = (over: Partial<AwsSetUp> = {}) => { for (const f of FOUR) type(field(f), over[f] ?? NAMES[f]); };

describe('the form (Tynn #1462)', () => {
    const draw = (setUp = true) => {
        const onAdd = vi.fn();
        act(() => root.render(<AddAccountForm provider="claude" clouds awsSetUp={setUp} onAdd={onAdd} onCancel={() => {}} />));
        act(() => { [...box.querySelectorAll<HTMLElement>('[data-add-account-method] button')].find((b) => b.textContent === 'Cloud')!.click(); });
        type(box.querySelector<HTMLInputElement>('input[data-add-account-name]')!, 'Work account');
        type(field('profile'), 'example-work');
        type(field('region'), 'us-west-2');
        return onAdd;
    };
    const tick = () => act(() => { box.querySelector<HTMLInputElement>('[data-aws-set-up-choice] input[type="checkbox"]')!.click(); });
    it('asks for four names only when the person says the profile is not there, each said to be no secret', () => {
        const onAdd = draw();
        expect(field('startUrl')).toBeNull();
        tick();
        const lines = [...box.querySelectorAll('[data-cloud-field-says]')].map((e) => e.textContent!);
        expect(lines).toHaveLength(4);
        for (const line of lines) expect(line).toMatch(/Not a secret\.$/);
        expect(FOUR.map((f) => field(f).placeholder)).toEqual(['https://d-0000000000.awsapps.com/start', 'us-east-1', '123456789012', 'ExampleRole']);
        expect(button('account-add-sign-in')!.disabled).toBe(true);
        fill({ accountId: '1234-5678-9012' });
        act(() => { button('account-add-sign-in')!.click(); });
        expect(onAdd).toHaveBeenCalledWith({ kind: 'add-cloud', label: 'Work account', place: AWS, setUp: NAMES, activate: false });
    });
    it('an address that is not https, and a profile name that cannot be set up, are said at their fields', () => {
        draw();
        tick();
        fill({ startUrl: 'http://example.awsapps.com/start' });
        expect(box.textContent).toContain('begins with https://');
        expect(button('account-add-sign-in')!.disabled).toBe(true);
        type(field('startUrl'), NAMES.startUrl);
        expect(button('account-add-sign-in')!.disabled).toBe(false);
        type(field('profile'), 'default');
        expect(box.textContent).toMatch(/another profile name/i);
        expect(button('account-add-sign-in')!.disabled).toBe(true);
    });
    it('a host that cannot do it is not asked to, and what was typed and unticked is not sent', () => {
        draw(false);
        expect(box.querySelector('[data-aws-set-up-choice]')).toBeNull();
        const onAdd = draw();
        tick();
        fill();
        tick();
        act(() => { button('account-add-sign-in')!.click(); });
        expect(onAdd).toHaveBeenCalledWith({ kind: 'add-cloud', label: 'Work account', place: AWS, activate: false });
    });
});

describe('at the failure (Tynn #1462)', () => {
    const draw = (setUp: NonNullable<ClaudeSignInFailure['setUp']>) => {
        const onSetUp = vi.fn(async (_names: AwsSetUp) => ({ ok: true })), onRetry = vi.fn();
        act(() => root.render(<AccountFailure reason="made-up words" setUp={setUp} setItUp={(names) => ({ action: { kind: 'set-up-profile', key: 'cloud:Work account', setUp: names }, run: () => onSetUp(names) })} retry={{ action: { kind: 'sign-in', id: 'account_1' }, run: onRetry }} onDismiss={() => {}} mark={{}} />));
        return { onSetUp, onRetry };
    };
    it('the four names, and one press that sets it up and signs in', async () => {
        const { onSetUp } = draw({ profile: 'example-work', state: 'names' });
        expect(button('account-set-up-profile')!.disabled).toBe(true);
        fill();
        await act(async () => { button('account-set-up-profile')!.click(); });
        expect(onSetUp).toHaveBeenCalledWith(NAMES);
    });
    it('what was typed before stands there to be put right', () => {
        draw({ profile: 'example-work', state: 'names', typed: NAMES });
        expect(FOUR.map((f) => field(f).value)).toEqual(FOUR.map((f) => NAMES[f]));
    });
    it('one that is there with other names: no field, and the way on says what it does', () => {
        const { onRetry } = draw({ profile: 'example-work', state: 'other' });
        expect([field('startUrl'), button('account-set-up-profile')]).toEqual([null, null]);
        expect(button('account-retry')!.textContent).toContain('Use it as it is');
        act(() => { button('account-retry')!.click(); });
        expect(onRetry).toHaveBeenCalledTimes(1);
    });
});
