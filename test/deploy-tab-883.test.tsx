// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Acted, DeployAct, DeployBridge, DeployPage, FoundService, PageAccount, PageBeside, PageField, PagePlace, PlaceNow } from '../src/core/deploy-page.js';
import type { Stack } from '../src/core/deploy-stack.js';
import type { DeployPlanView } from '../src/core/deploy-view.js';
import { DeployTab, type DeployTabProps } from '../src/renderer/components/DeployPage.js';
import { whenDeleted } from '../src/renderer/kept-forms.js';
import { OnlyLookProvider } from '../src/renderer/only-look.js';
import { here, zoneBack } from './helpers/time-zone.js';

/** THE DEPLOYMENT TAB (Tynn #883; pictures f1, f1b, f2, f2b, c0 to c4), over a bridge that is no host. */
const NOW = Date.now(), SHOP = 'https://git.example/team/shop.git', ENGINES = 'https://git.example/team/engines.git', KEY = 'a-pasted-key-31c9';
const account = (over: Partial<PageAccount> = {}): PageAccount => ({ id: 'a-1', provider: 'render', label: 'Main team', how: 'key', status: 'ok', other: null, may: [{ capability: 'deploy', access: 'allowed', needs: [] }, { capability: 'costs', access: 'denied', needs: [] }], warnings: [], expiresAt: null, workspaces: ['ws-1'], costs: true, ...over });
const place = (over: Partial<PagePlace> = {}): PagePlace => ({ id: 'p-1', accountId: 'a-1', provider: 'render', name: 'shop', environment: 'Production', repo: { name: 'shop', url: SHOP, branch: 'main', folder: null }, made: true, managed: null, unmanaged: false, kind: null, working: false, ...over });
const now = (over: Partial<PlaceNow> = {}): PlaceNow => ({ health: { state: 'green', why: 'It answers.', at: NOW }, deploys: [{ id: 'd-2', commit: '4f2a91c0', state: 'live', at: NOW - 60_000, why: null, goBack: false }, { id: 'd-1', commit: '91b47b04', state: 'replaced', at: NOW - 90_000, why: null, goBack: true }], url: null, pageUrl: null, logs: { build: true, run: true }, own: [{ id: 'app-1', kind: 'app', name: 'shop' }], ...over });
const pageOf = (over: Partial<DeployPage> = {}): DeployPage => ({
    places: [place()], accounts: [account()], repos: [{ name: 'shop', url: SHOP, branch: 'main' }, { name: 'engines', url: ENGINES, branch: 'trunk' }], plans: [], ended: [],
    providers: [{ provider: 'render', variables: 'It does not hide variables.', ways: [{ how: 'key', allows: 'What you tick.', pageUrl: 'https://render.example/keys', scopes: ['Deploy'] }] }, { provider: 'digitalocean', variables: null, ways: [{ how: 'browser', allows: 'What it needs.' }] }],
    workspaces: [{ id: 'ws-1', name: 'import' }, { id: 'ws-2', name: 'handbook' }], connecting: null, rules: { workspace: {}, repos: {}, places: {} }, rulesWhy: null, rulesFound: null, problem: null, reposProblem: null, ...over,
});

const planOf = (): DeployPage['plans'][number] => ({ id: 'pl-1', placeId: 'p-1', at: NOW, title: 'Deploy shop', said: null, mine: false, agent: null, view: { provider: 'render', account: 'Main team', service: 'shop', environment: 'Production', steps: [], price: 'No cost', sources: [], pricesUrls: [], first: [], trial: null, why: 'Your rules ask.', keys: null, manage: null, type: [] } });

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; Element.prototype.scrollIntoView = () => undefined; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
/** What was typed is kept by the window; the next test starts with a form nobody typed in. */
afterEach(() => { act(() => root.unmount()); whenDeleted({ workspace: 'ws-1' })(); document.body.innerHTML = ''; });
const flush = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };
const click = (el: Element | null | undefined) => act(async () => { if (!el) throw new Error('nothing to click'); (el as HTMLElement).click(); await flush(); });
const q = (selector: string) => document.body.querySelector(selector);
const words = () => document.body.textContent ?? '';
const button = (text: string) => [...document.body.querySelectorAll('button, a, [role="menuitem"]')].find((b) => b.textContent?.trim() === text);
const field = (label: string) => { const l = [...host.querySelectorAll('label')].find((one) => one.textContent?.trim().startsWith(label)); return (l?.getAttribute('for') ? document.getElementById(l.getAttribute('for')!) : l?.querySelector('input, select') ?? null) as HTMLInputElement | null; };
const type = (el: Element | null, text: string) => act(async () => {
    if (!el) throw new Error('no such field');
    const select = el instanceof HTMLSelectElement;
    Object.getOwnPropertyDescriptor(select ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event(select ? 'change' : 'input', { bubbles: true })); await flush();
});

interface Setup { notRead?: readonly string[]; /** What the repository is. Absent: it cannot be read. */ stack?: Stack; fields?: Readonly<Partial<Record<string, readonly PageField[]>>>; choices?: Readonly<Record<string, readonly string[]>>; page?: DeployPage; now?: PlaceNow | string; here?: boolean; guest?: boolean; owner?: boolean; looking?: string; services?: readonly FoundService[]; there?: readonly PageBeside[]; answers?: (what: DeployAct) => Acted | Promise<Acted>; record?: DeployBridge['record']; asOf?: string; props?: Partial<DeployTabProps> }
async function open(setup: Setup = {}) {
    let page = setup.page ?? pageOf(), listener: (id: string) => void = () => undefined;
    const acts: DeployAct[] = [], asks: unknown[] = [];
    const bridge: DeployBridge = {
        page: async () => ({ ok: true, page, here: setup.here ?? true, guest: setup.guest ?? false, owner: setup.owner ?? setup.guest !== true }),
        place: async () => { const is = setup.now ?? now(); return typeof is === 'string' ? { ok: false, reason: is } : { ok: true, now: is }; },
        costs: async () => ({ ok: true, costs: { spent: [{ amount: '6.10', currency: 'USD' }], end: null, asOf: setup.asOf ?? null, readAt: NOW, ...(setup.notRead ? { notRead: setup.notRead } : {}), places: { 'p-1': { spent: [{ amount: '4', currency: 'USD' }], days: [1, 3] } } } }),
        logs: async () => ({ ok: true, page: { lines: [{ at: null, text: 'Error: it cannot start' }], next: null } }), record: setup.record ?? (async () => ({ ok: true, csv: 'a,b' })),
        ask: async (_ws, question) => {
            asks.push(question);
            if (question.ask === 'stack') return setup.stack ? { ok: true, stack: setup.stack } : { ok: false, reason: 'It did not answer.' };
            if (question.ask === 'fields' && setup.fields?.[question.kind]) return { ok: true, fields: setup.fields[question.kind]! };
            if (question.ask === 'choices' && setup.choices?.[question.field]) return { ok: true, choices: setup.choices[question.field]!.map((value) => ({ value, label: value })), source: 'x' };
            return question.ask === 'services' ? { ok: true, services: setup.services ?? [] } : question.ask === 'beside' ? { ok: true, makes: ['database', 'domain'], there: setup.there ?? [] } : question.ask === 'fields' ? { ok: true, fields: [{ field: 'region', label: 'Region', kind: 'choice', needed: true }, { field: 'copies', label: 'Copies', kind: 'number', needed: false }] } : { ok: true, choices: [{ value: 'fra', label: 'Frankfurt' }], source: 'x' };
        },
        act: async (_ws, what) => { acts.push(what); return setup.answers?.(what) ?? { ok: true }; },
        onChange: (l) => { listener = l; return () => undefined; },
    };
    await act(async () => { root.render(<OnlyLookProvider reason={setup.looking ?? null}><DeployTab bridge={bridge} workspaceId="ws-1" {...setup.props} /></OnlyLookProvider>); await flush(); });
    return { acts, asks, show: (next: DeployPage) => act(async () => { page = next; listener('ws-1'); await flush(); }) };
}

/** A day is said as it is meant, west of UTC too, where the start of a day in UTC is the evening before (Tynn #1640). */
describe('a day', () => {
    beforeEach(() => { here('America/New_York', 7); });
    afterEach(zoneBack);
    const said = (year: number, month: number, day: number, full: boolean): string => new Date(year, month, day).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(full || year !== new Date(NOW).getFullYear() ? { year: 'numeric' as const } : {}) });

    it.each([['a day', '2025-03-04', 4], ['a time, the evening before here', '2025-03-04T02:00:00Z', 3]] as const)('costs that are old say of when they are: %s', async (_what, asOf, day) => {
        await open({ asOf });
        expect(q('[data-deploy-account="a-1"]')!.textContent).toContain(`as of ${said(2025, 2, day, false)}`);
    });

    it('a key ends on the day that was typed', async () => {
        const w = await open({ page: pageOf({ places: [], accounts: [] }), answers: (what) => (what.do === 'connect' ? { ok: true, accountId: 'a-9' } : { ok: true }) });
        await click(q('[data-provider="render"]'));
        await type(q('input[type="password"]'), KEY);
        await type(q('input[name="key-ends"]'), '2027-03-04');
        await click(q('[data-action="connect-key"]'));
        // It works until that day is over here: a day alone is midnight in UTC, the evening before.
        expect(w.acts).toMatchObject([{ do: 'connect', expiresAt: '2027-03-05T04:59:00.000Z' }]);
        await w.show(pageOf({ accounts: [account({ id: 'a-9', label: 'New team', expiresAt: '2027-03-04' })] }));
        expect(q('[data-deploy-connected="a-9"]')!.textContent).toContain(`it ends on ${said(2027, 2, 4, true)}`);
    });
});

describe('a Genie that deploys to one provider', () => {
    const only = (over: Partial<DeployPage> = {}) => pageOf({ providers: pageOf().providers.slice(0, 1).map((p) => ({ ...p, provider: 'laravel-cloud' as const })), ...over });
    const SAYS = 'This version of Genie deploys to Laravel Cloud only. A project that runs elsewhere stays as it is.';
    const offered = () => [...document.body.querySelectorAll('[data-provider]')].map((e) => e.getAttribute('data-provider'));
    const names = () => ['DigitalOcean', 'Vercel', 'Azure', 'AWS', 'Render', 'Linode', 'soon', 'Pick one'].filter((w) => words().includes(w));

    it('says so where nothing is connected yet, and offers and names no other', async () => {
        await open({ page: only({ places: [], accounts: [] }) });
        expect([q('[data-deploy-only]')?.textContent, offered(), names()]).toEqual([SAYS, ['laravel-cloud'], []]);
        expect(q('[data-deploy-empty] h2')!.textContent).toBe('Deploy to Laravel Cloud');
    });
    it('says so where an account is connected', async () => {
        await open({ page: only({ places: [], accounts: [account({ provider: 'laravel-cloud' })] }) });
        await click(q('[data-action="connect"]'));
        expect([q('[data-deploy-only]')?.textContent, offered(), names()]).toEqual([SAYS, ['laravel-cloud'], []]);
    });
    it('CONTROL: with more than one there is a choice, and no such sentence', async () => {
        await open({ page: pageOf({ places: [], accounts: [] }) });
        expect(offered().length).toBeGreaterThan(1);
        expect([q('[data-deploy-only]'), q('[data-deploy-empty] h2')!.textContent]).toEqual([null, 'Where does this workspace run?']);
    });
});

describe('the list', () => {
    it('says where each repository runs, how it is and what it costs, and an unknown cost is not known', async () => {
        await open({ page: pageOf({ places: [place(), place({ id: 'p-2', name: 'mail', repo: null })] }) });
        const row = (id: string) => q(`[data-deploy-place="${id}"]`)!;
        for (const text of ['shop', 'Production', 'Healthy', '4f2a91c', '1 min ago', '$4.00']) expect(row('p-1').textContent).toContain(text);
        expect(row('p-2').textContent).toContain('Not known');
        expect(row('p-2').textContent).not.toContain('$0');
        expect(q('[data-deploy-sum]')!.textContent).toBe('$6.10 this month');
    });

    it('a provider that does not answer leaves its place grey, and never green', async () => {
        await open({ now: 'It did not answer.' });
        expect(q('[data-deploy-place="p-1"]')!.getAttribute('data-light')).toBe('grey');
        await click(q('[data-action="open-place"]'));
        expect(words()).toContain('Genie does not know how it is.');
    });

    it('a site and a worker on two commits: it says so, and one press brings both to one', async () => {
        const commit = '4f2a91c0'.padEnd(40, '0'), { acts } = await open({ now: now({ apart: { commit, says: 'The site runs 4f2a91c, its worker 91b47b0.' } }) });
        expect(q('[data-deploy-place="p-1"]')!.textContent).toContain('Two versions');
        await click(q('[data-action="open-place"]'));
        expect(q('[data-deploy-apart]')!.textContent).toContain('The site runs 4f2a91c, its worker 91b47b0.');
        await click(button('Deploy again'));
        expect(acts).toEqual([{ do: 'deploy', placeId: 'p-1', commit }]);
    });

    it('costs of which a part could not be read are at least so much, and it says which part', async () => {
        await open({ notRead: ['The costs of the team Night shift could not be read: this sign-in may not see them.'] });
        const text = q('[data-deploy-account="a-1"]')!.textContent;
        expect(text).toContain('At least $6.10'); expect(text).toContain('The costs of the team Night shift could not be read: this sign-in may not see them.');
        expect(q('[data-deploy-sum]')!.textContent).toBe('At least $6.10 this month');
    });

    it('a budget is typed for an account, stands with what it costs, and is taken away again', async () => {
        const w = await open(), menu = async () => { await click(q('[data-action="account-menu"]')); };
        await menu(); await click(button('Set a budget'));
        expect(q('[data-deploy-budget]')!.textContent).toContain('Genie tells you at 80% and at 100%. It stops nothing, and Render itself is not told.');
        expect([(q('[data-action="save-budget"]') as HTMLButtonElement).disabled, field('Money')!.value]).toEqual([true, 'USD']);
        await type(field('A month'), '50,'); expect(field('A month')!.value).toBe('50');
        await click(q('[data-action="save-budget"]'));
        expect(w.acts).toEqual([{ do: 'budget', accountId: 'a-1', budget: { amount: '50', currency: 'USD' } }]);
        await w.show(pageOf({ accounts: [account({ budget: { amount: '5', currency: 'USD' } })] }));
        expect([q('[data-deploy-used]')!.textContent, q('[data-deploy-used]')!.getAttribute('data-used')]).toEqual(['of $5.00', '100']);
        await menu(); await click(button('Change its budget')); await click(button('Take it away'));
        expect(w.acts.at(-1)).toEqual({ do: 'budget', accountId: 'a-1', budget: null });
    });

    it('an account whose costs Genie does not see is offered no budget', async () => {
        await open({ page: pageOf({ accounts: [account({ costs: false })] }) });
        await click(q('[data-action="account-menu"]'));
        expect([button('Set a budget'), button('Disconnect') !== undefined]).toEqual([undefined, true]);
    });

    it('an account whose sign-in ended stands above, and its press leads to a new key', async () => {
        await open({ page: pageOf({ accounts: [account({ status: 'sign-in-again' })] }) });
        expect(q('[data-deploy-needs-you="a-1"]')!.textContent).toContain('the key does not work any more');
        await click(button('Give a new key'));
        expect(q('[data-deploy-connect="render"] input[type="password"]')).not.toBeNull();
    });

    it('a sign-in that is for another account now says so, and not that it ended', async () => {
        await open({ page: pageOf({ accounts: [account({ status: 'sign-in-again', how: 'browser', other: 'Another team' })] }) });
        for (const at of ['[data-deploy-needs-you="a-1"]', '[data-deploy-account="a-1"]']) {
            expect(q(at)!.textContent).toContain('is for Another team now');
            expect(q(at)!.textContent).not.toContain('has ended');
        }
    });

    it('a failed deploy: what is wrong, its log, and what was asked of the agent goes to its chat', async () => {
        const run = vi.fn();
        await open({ now: now({ deploys: [{ id: 'd-3', commit: 'bad00000', state: 'failed', at: NOW, why: 'The build failed.', goBack: false }, ...now().deploys!] }), props: { ask: { name: 'atlas', run } } });
        await click(q('[data-action="open-place"]'));
        expect(q('[data-deploy-detail="p-1"]')!.textContent).toContain('The build failed. 4f2a91c is still live.');
        expect(q('[data-deploy-log]')!.textContent).toContain('it cannot start');
        await click(button('Let atlas mend it'));
        expect(run.mock.calls[0]![0]).toContain('it cannot start');
    });

    it.each([['failed', 'bad0000'], ['building', 'bad0000'], ['replaced', '4f2a91c']] as const)('the newest one, %s: the last deploy is %s, whatever is live', async (state, commit) => {
        await open({ now: now({ deploys: [{ id: 'd-3', commit: 'bad00000', state, at: NOW, why: null, goBack: false }, ...now().deploys!] }) });
        expect(q('[data-deploy-last]')!.textContent).toContain(commit);
    });

    it('the rules have one heading for the page, one of their own, and one way out', async () => {
        await open();
        await click(button('Rules'));
        expect([...host.querySelectorAll('h1, h2')].map((h) => h.textContent)).toEqual(['Deployment', 'What may be done without you']);
        expect(host.querySelectorAll('[aria-label="Close"]').length).toBe(1);
        await click(q('[aria-label="Close"]'));
        expect(q('[data-deploy-places]')).not.toBeNull();
    });

    it('going back is asked for once, however often it is pressed, and what the host says no to is said', async () => {
        const w = await open({ answers: () => ({ ok: false, reason: 'It is not there any more.' }) });
        await click(q('[data-action="open-place"]'));
        const back = button('Go back')!;
        await act(async () => { (back as HTMLElement).click(); (back as HTMLElement).click(); await flush(); });
        expect(w.acts).toEqual([{ do: 'go-back', placeId: 'p-1', deployId: 'd-1' }]);
        expect(q('[data-deploy-refused]')!.textContent).toBe('It is not there any more.');
    });

    it.each([['approve', 'reject'], ['reject', 'approve']])('a plan that waits: %s shows that it works until the host has answered', async (pressed, other) => {
        let answer: (done: Acted) => void = () => undefined;
        const view: DeployPlanView = { provider: 'render', account: 'Main team', service: 'shop', environment: 'Production', steps: [], price: 'No cost', sources: [], pricesUrls: [], first: [], trial: null, why: 'Your rules ask.', keys: null, manage: null, type: [] };
        await open({ page: pageOf({ plans: [{ id: 'pl-1', placeId: 'p-1', at: NOW, title: 'Deploy shop', said: null, mine: true, agent: null, view }] }), answers: () => new Promise<Acted>((done) => { answer = done; }) });
        const at = (id: string) => { const b = q(`[data-deploy-waiting="pl-1"] [data-approval-option="${id}"]`) as HTMLButtonElement; return [b.querySelector('.animate-spin') !== null, b.disabled]; };
        expect([at(pressed), at(other)]).toEqual([[false, false], [false, false]]);
        await click(q(`[data-approval-option="${pressed}"]`));
        expect([at(pressed), at(other)]).toEqual([[true, true], [false, true]]);
        await act(async () => { answer({ ok: false, reason: 'It cannot be reached.' }); await flush(); });
        expect([at(pressed), at(other)]).toEqual([[false, false], [false, false]]);
        expect(q('[data-approval-refusal]')!.textContent).toBe('It cannot be reached.');
    });

    it('beside Reject stands the agent that asked for the plan; what the person planned is asked of the agent of this workspace', async () => {
        const step = { icon: 'plus', does: 'Make database', name: 'orders', detail: 'PostgreSQL 18', price: '$15.00 more a month', short: '+ $15.00', destroys: false, also: [] };
        const view: DeployPlanView = { provider: 'render', account: 'Main team', service: 'shop', environment: 'Production', steps: [step], price: '$15.00 more a month', sources: [], pricesUrls: [], first: [], trial: null, why: 'Your rules ask.', keys: null, manage: null, type: [] };
        const plan = (id: string, agent: string | null) => ({ id, placeId: 'p-1', at: NOW, title: `Change shop ${id}`, said: null, mine: agent === null, agent, view }), asked: string[][] = [];
        const run = (name: string) => (text: string, label: string) => { asked.push([name, text, label]); };
        const w = await open({ page: pageOf({ plans: [plan('one', 'atlas'), plan('two', null), plan('three', 'gone')] }), props: { ask: { name: 'Mira', run: run('Mira'), to: (name) => (name === 'atlas' ? { name, run: run(name) } : undefined) } } });
        const ask = (id: string) => q(`[data-deploy-waiting="${id}"] [data-action="ask-about-plan"]`);
        // One that is not here any more: the workspace's.
        expect(['one', 'two', 'three'].map((id) => ask(id)?.textContent?.trim())).toEqual(['Ask atlas', 'Ask Mira', 'Ask Mira']);
        expect(q('[data-deploy-waiting="one"] [data-approval-option="reject"]')!.nextElementSibling).toBe(ask('one'));
        await click(ask('one'));
        for (const text of ['Change shop one', 'Make database “orders”. PostgreSQL 18. $15.00 more a month', 'Its target is p-1.']) expect(asked[0]![1]).toContain(text);
        expect([asked.map(([name, , label]) => [name, label]), w.acts]).toEqual([[['atlas', 'About this plan']], []]);
    });

    it('where no agent can be asked, or one may only look, there is no such button', async () => {
        const view: DeployPlanView = { provider: 'render', account: 'Main team', service: 'shop', environment: null, steps: [], price: 'No cost', sources: [], pricesUrls: [], first: [], trial: null, why: 'Your rules ask.', keys: null, manage: null, type: [] };
        const page = pageOf({ plans: [{ id: 'pl-1', placeId: 'p-1', at: NOW, title: 'Change shop', said: null, mine: true, agent: null, view }] });
        await open({ page });
        expect([q('[data-approval-option="reject"]') !== null, q('[data-action="ask-about-plan"]')]).toEqual([true, null]);
        await open({ page, looking: 'This window only looks.', props: { ask: { name: 'Mira', run: () => undefined } } });
        expect([q('[data-deploy-waiting="pl-1"]') !== null, q('[data-action="ask-about-plan"]')]).toEqual([true, null]);
    });

    it('the record is asked for once, shows that it works, and is handed over; what the host says no to is said', async () => {
        const answers: ((got: Awaited<ReturnType<DeployBridge['record']>>) => void)[] = [], saved: string[][] = [];
        await open({ record: () => new Promise((done) => { answers.push(done); }), props: { onSave: (...file) => { saved.push(file); } } });
        const works = () => q('[data-action="record"] .animate-spin') !== null, end = (got: Parameters<(typeof answers)[number]>[0]) => act(async () => { answers.at(-1)!(got); await flush(); });
        await click(q('[data-action="record"]')); await click(q('[data-action="record"]'));
        expect([answers.length, works()]).toEqual([1, true]);
        await end({ ok: false, reason: 'The record cannot be read.' });
        expect([works(), q('[data-deploy-record-refused]')?.textContent, saved]).toEqual([false, 'The record cannot be read.', []]);
        await click(q('[data-action="record"]')); await end({ ok: true, csv: 'a,b' });
        expect([works(), q('[data-deploy-record-refused]'), saved]).toEqual([false, null, [['deployments.csv', 'a,b']]]);
    });

    it('it can be opened for one place', async () => {
        await open({ page: pageOf({ places: [place(), place({ id: 'p-2', name: 'mail' })] }), props: { open: { placeId: 'p-2', seq: 1 } } });
        expect([...document.querySelectorAll('[data-deploy-detail]')].map((d) => d.getAttribute('data-deploy-detail'))).toEqual(['p-2']);
    });

    const OWNERS = 'Only the owner of this computer changes things here.';
    it.each([['the owner who only looks', { looking: 'This window only looks.' }, 'This window only looks.'], ['a guest', { guest: true }, OWNERS], ['somebody else with control', { owner: false }, OWNERS], ['somebody else who only looks', { owner: false, looking: 'This window only looks.' }, OWNERS]] as const)('%s has no press that changes anything, and one line says why', async (_who, setup, why) => {
        const waits = pageOf({ plans: [planOf()] });
        await open({ ...setup, page: 'guest' in setup ? pageOf() : waits });
        for (const action of ['add', 'connect', 'rules', 'account-menu']) expect(q(`[data-action="${action}"]`), action).toBeNull();
        for (const press of ['Approve', 'Approve once', 'Approve and manage', 'Reject']) expect(button(press), press).toBeUndefined();
        await click(q('[data-action="open-place"]'));
        expect(button('Go back')).toBeUndefined();
        expect([...document.querySelectorAll('[data-deploy-read-only]')].map((line) => line.textContent)).toEqual([why]);
    });
    it('the owner has the presses, and no such line', async () => {
        await open({ page: pageOf({ plans: [planOf()] }) });
        expect([q('[data-action="add"]'), q('[data-action="rules"]'), button('Reject')].every(Boolean)).toBe(true);
        expect(q('[data-deploy-read-only]')).toBeNull();
    });
    it('where nothing is deployed, somebody else is offered no provider and reads whose it is', async () => {
        await open({ owner: false, page: pageOf({ places: [], accounts: [] }) });
        expect(q('[data-provider]')).toBeNull();
        expect(words()).toContain('Nothing is deployed from this workspace.');
        expect(q('[data-deploy-read-only]')!.textContent).toBe(OWNERS);
    });
});

describe('connecting', () => {
    const connected = () => pageOf({ accounts: [account({ id: 'a-9', label: 'New team' })] });
    it('with nothing connected it asks only where it runs', async () => {
        await open({ page: pageOf({ places: [], accounts: [] }) });
        expect([...document.querySelectorAll('[data-provider]')].map((b) => b.getAttribute('data-provider'))).toEqual(['render', 'digitalocean']);
    });

    it('a key is sent once and is in the window no more; then what it allows, and where', async () => {
        const w = await open({ page: pageOf({ places: [], accounts: [] }), answers: (what) => (what.do === 'connect' ? { ok: true, accountId: 'a-9' } : { ok: true }) });
        await click(q('[data-provider="render"]'));
        await type(q('input[type="password"]'), KEY);
        await click(q('[data-action="connect-key"]'));
        expect(w.acts).toEqual([{ do: 'connect', provider: 'render', how: 'key', key: KEY, workspaces: ['ws-1'] }]);
        expect((q('input[type="password"]') as HTMLInputElement | null)?.value ?? '').toBe('');
        await w.show(connected());
        expect(q('[data-deploy-allows]')!.textContent).toBe('DeployYesSee costsNo access');
        const [mine, other] = [...document.querySelectorAll('[data-deploy-workspaces] input')] as HTMLInputElement[];
        expect([mine!.checked, mine!.disabled, other!.checked]).toEqual([true, true, false]);
        await click(other);
        await click(q('[data-action="done"]'));
        expect(w.acts.at(-1)).toEqual({ do: 'share', accountId: 'a-9', workspaces: ['ws-1', 'ws-2'] });
        expect(document.documentElement.outerHTML).not.toContain(KEY);
    });

    it('DigitalOcean from a window that is not at the computer: said, and no button', async () => {
        await open({ page: pageOf({ places: [], accounts: [] }), here: false });
        await click(q('[data-provider="digitalocean"]'));
        expect(q('[data-deploy-elsewhere]')!.textContent).toBe('Connect DigitalOcean in Genie on a computer.');
        expect(q('[data-action="sign-in"]')).toBeNull();
    });

    it('in the browser: it waits, can be stopped, and an older answer is not taken for this one', async () => {
        const empty = pageOf({ places: [], accounts: [] }), w = await open({ page: { ...empty, connecting: { state: 'failed', provider: 'digitalocean', reason: 'An older no.' } } });
        await click(q('[data-provider="digitalocean"]'));
        expect(words()).not.toContain('An older no.');
        await click(q('[data-action="sign-in"]'));
        await w.show({ ...empty, connecting: { state: 'waiting', provider: 'digitalocean' } });
        expect(words()).toContain('Say yes in your browser.');
        await click(q('[data-action="stop"]'));
        expect(w.acts).toEqual([{ do: 'connect', provider: 'digitalocean', how: 'browser', workspaces: ['ws-1'] }, { do: 'stop-connecting' }]);
    });
});

describe('deploying a repository', () => {
    const SERVICES: readonly FoundService[] = [{ id: 's-1', name: 'engines-live', environment: 'Production', live: true, repo: { url: ENGINES, branch: 'trunk', folder: null } }, { id: 's-2', name: 'storefront', environment: 'Production', live: true, repo: { url: SHOP, branch: 'main', folder: 'web' } }];
    const add = async (setup: Setup = {}) => { const w = await open({ services: SERVICES, ...setup }); await click(q('[data-action="add"]')); await act(flush); return w; };
    const seePlan = () => q('[data-action="see-plan"]') as HTMLButtonElement;

    it('it says what is still needed, and asks the host for a plan with what was picked', async () => {
        const w = await add();
        await type(field('Repository'), 'engines');
        expect([field('Branch')!.value, field('Name')!.value]).toEqual(['trunk', 'engines']);
        expect([seePlan().disabled, words().includes('Still needed: Region')]).toEqual([true, true]);
        await type(field('Region'), 'fra');
        await click(q('[data-action="add-setting"]'));
        await type(q('[aria-label="Name of a setting"]'), 'TOKEN'); await type(q('[aria-label="Value of a setting"]'), 'v-1');
        expect(words()).toContain('It does not hide variables.');
        await click(seePlan());
        expect(w.acts).toEqual([{ do: 'add', place: { accountId: 'a-1', repo: ENGINES, branch: 'trunk', folder: null, serviceId: null, name: 'engines', environment: 'production', kind: 'web', fields: { region: 'fra' }, build: null, start: null, beside: [], variables: { TOKEN: 'v-1' } } }]);
        expect(q('[data-deploy-add]')).toBeNull();
    });

    it('the lines for its settings say what they are for, and are not there before one is asked for', async () => {
        await open();
        await click(button('Deploy'));
        expect(q('[data-deploy-settings]')!.textContent).not.toContain('Settings and passwords');
        await click(button('Add a setting'));
        expect(q('[data-deploy-settings]')!.textContent).toContain('Settings and passwords');
    });

    it('where settings are not sent there is no field for one, and it says so at once', async () => {
        await add({ page: pageOf({ providers: pageOf().providers.map((p) => ({ ...p, variables: 'They are not sent from here.', noVariables: true as const })) }) });
        expect(q('[data-deploy-settings]')!.textContent).toContain('They are not sent from here.');
        expect(q('[data-action="add-setting"]')).toBeNull();
    });

    it('a page of the provider in that sentence is a link of its own', async () => {
        await add({ page: pageOf({ providers: pageOf().providers.map((p) => ({ ...p, variables: 'Set them there: https://render.example/docs/secrets', noVariables: true as const })) }) });
        const link = q('[data-deploy-settings] a')!;
        expect([link.textContent, link.getAttribute('href'), link.getAttribute('target'), q('[data-deploy-settings]')!.textContent]).toEqual(['render.example/docs/secrets', 'https://render.example/docs/secrets', '_blank', 'Set them there: render.example/docs/secrets']);
    });

    it('a field that may stay empty says what that means: for a new one the default, for one that is there that it stays as it is', async () => {
        const site = [{ field: 'application', label: 'Application', kind: 'choice', needed: false, empty: 'A new one' }, { field: 'size', label: 'Size', kind: 'choice', needed: false }, { field: 'deploy_command', label: 'Deploy command', kind: 'text', needed: false }] as readonly PageField[], fields = { web: site };
        const says = () => [field('Application'), field('Size')].map((el) => (el as unknown as HTMLSelectElement).options[0]!.textContent);
        await add({ fields });
        await type(field('Repository'), 'engines');
        await click(q('[data-action="more"]'));
        expect([says(), field('Deploy command')!.placeholder]).toEqual([['A new one', 'Default'], 'Default']);
        act(() => root.unmount()); root = createRoot(host);
        await open({ fields });
        await click(q('[data-action="place-menu"]')); await click(button('Change its settings')); await act(flush);
        expect([(field('Size') as unknown as HTMLSelectElement).options[0]!.textContent, field('Deploy command')!.placeholder]).toEqual(['As it is', 'As it is']);
    });

    it('one that runs this folder now is offered as that, and is only deployed', async () => {
        const w = await add();
        await type(field('Repository'), 'engines');
        await click(q('[data-service="s-1"]'));
        expect(field('Region')).toBeNull();
        await click(seePlan());
        expect(w.acts[0]).toMatchObject({ do: 'add', place: { serviceId: 's-1', fields: {}, variables: {} } });
    });

    it('changing one that is there: only what is given is sent, and nothing without a change', async () => {
        const w = await open();
        await click(q('[data-action="place-menu"]')); await click(button('Change its settings')); await act(flush);
        expect([q('[data-deploy-add] h2')!.textContent, field('Repository'), seePlan().disabled]).toEqual(['Change shop, Production', null, true]);
        await type(field('Region'), 'fra');
        await click(seePlan());
        expect(w.acts).toEqual([{ do: 'change', placeId: 'p-1', change: { kind: 'web', fields: { region: 'fra' }, build: null, start: null, beside: [], variables: {} } }]);
    });

    it('repositories that cannot be read are said, and the form is not without a word', async () => {
        const why = 'Genie could not read which repositories this workspace has.';
        await add({ page: pageOf({ repos: [], reposProblem: why }) });
        expect([q('[data-deploy-add] [role="alert"]')?.textContent, field('Repository'), seePlan().disabled]).toEqual([why, null, true]);
    });

    const LEDGER: PageBeside = { id: 'db-9', kind: 'database', name: 'ledger', says: 'Postgres 17', asks: [{ field: 'variable', label: 'Its variable', kind: 'text', needed: true }] };
    it('a database that is there is picked in the form, and says what it still needs', async () => {
        const w = await add({ there: [LEDGER] });
        await type(field('Region'), 'fra'); await click(q('[data-beside="db-9"]'));
        expect([seePlan().disabled, words().includes('Still needed: Its variable (ledger)')]).toEqual([true, true]);
        await type(field('Its variable'), 'DATABASE_URL'); await click(seePlan());
        expect(w.acts).toMatchObject([{ do: 'add', place: { beside: [{ id: 'db-9', fields: { variable: 'DATABASE_URL' } }] } }]);
    });

    it('a new database is asked of the agent: the request is written, nothing is sent to a provider, and no setting is in it', async () => {
        const asked: string[][] = [], w = await add({ props: { ask: { name: 'Mira', run: (text, label) => { asked.push([text, label]); } } } });
        await type(field('Region'), 'fra');
        await click(q('[data-action="add-setting"]')); await type(q('[aria-label="Name of a setting"]'), 'TOKEN'); await type(q('[aria-label="Value of a setting"]'), 'v-secret');
        await click(button('Ask Mira for a new database'));
        expect([asked.length, asked[0]![1], w.acts]).toEqual([1, 'Prepare a deployment', []]);
        for (const part of ['Prepare a new database for shop, production, at Render (Main team).', 'the account a-1', SHOP, 'branch main', 'Region fra', 'its price']) expect(asked[0]![0]).toContain(part);
        expect(asked[0]![0]).not.toMatch(/TOKEN|v-secret/);
        expect(q('[data-ask-for="cache"]')).toBeNull();
    });

    it('with no agent to ask it says who prepares what the form cannot, and shows no button that does nothing', async () => {
        await add();
        expect([q('[data-ask-for]'), words().includes('For a domain of its own, ask an agent of this workspace.'), q('[data-fresh="database"]') !== null, q('[data-fresh="cache"]')]).toEqual([null, true, true, null]);
    });

    describe('starts from the repository', () => {
        const LARAVEL: Stack = { name: 'Laravel', kind: 'web', runs: 'php', docker: false, vercel: { docker: false, worker: false }, versions: { php: '^8.3' }, worker: 'php artisan queue:work', database: true, variables: { database: 'DB_URL', cache: 'REDIS_URL' } };
        const NONE: Stack = { name: null, kind: null, runs: null, docker: false, vercel: { docker: false, worker: false }, versions: {}, worker: null, database: false, variables: { database: null, cache: null } };
        const ask = (name: string, label: string, needed = true, kind: PageField['kind'] = 'choice'): PageField => ({ field: name, label, kind, needed });
        const CLOUD = {
            fields: { web: [ask('region', 'Region'), ask('php_version', 'PHP version', false)], worker: [ask('region', 'Region'), ask('size', 'Size'), ask('php_version', 'PHP version', false)], database: [ask('database_version', 'Version'), ask('variable', 'Variable that gets its address', false, 'text')], static: [ask('region', 'Region')] },
            choices: { php_version: ['8.2', '8.3', '8.4'], size: ['small', 'large'], database_version: ['17', '18'] },
        };
        const withWorkers = (over: object = { workers: { can: true } }): DeployPage => { const page = pageOf(); return { ...page, providers: page.providers.map((p) => ({ ...p, ...over })) }; };
        const pressed = (selector: string) => q(selector)?.getAttribute('aria-pressed') ?? null;

        it('Laravel: a site with its PHP version, its queue worker and a database are filled in, and planned in one go', async () => {
            const w = await add({ ...CLOUD, stack: LARAVEL, page: withWorkers() });
            expect([q('[data-deploy-stack]')!.textContent, pressed('[data-kind="web"]'), pressed('[data-worker]'), pressed('[data-fresh="database"]')]).toEqual(['LaravelPHP ^8.3', 'true', 'true', 'true']);
            expect(words()).toContain('Still needed: Region, Size (worker), Version (new database)');
            await type(field('Region'), 'fra'); await type(field('Size'), 'small'); await type(field('Version'), '18');
            await click(seePlan());
            expect(w.acts).toEqual([{ do: 'add', place: {
                accountId: 'a-1', repo: SHOP, branch: 'main', folder: null, serviceId: null, name: 'shop', environment: 'production', kind: 'web', fields: { region: 'fra', php_version: '8.3' }, build: null, start: null, beside: [], variables: {},
                workers: [{ name: 'shop-queue', start: 'php artisan queue:work', fields: { region: 'fra', size: 'small', php_version: '8.3' } }], fresh: [{ kind: 'database', name: 'shop-db', fields: { database_version: '18', variable: 'DB_URL' } }],
            } }]);
        });

        it('each of it can be left out or be another, and says what happens without the variable', async () => {
            const w = await add({ ...CLOUD, stack: LARAVEL, page: withWorkers() });
            await type(field('Region'), 'fra'); await click(q('[data-worker]')); await type(field('Version'), '17'); await type(field('Variable that gets its address'), '');
            expect(q('[data-fresh-part="database"]')!.textContent).toContain('Without a variable, the code is not told where the new database is.');
            await click(q('[data-action="more"]')); await type(field('PHP version'), '');
            await click(seePlan());
            expect(w.acts).toMatchObject([{ place: { fields: { region: 'fra' }, fresh: [{ fields: { database_version: '17' } }] } }]);
            expect((w.acts[0] as Extract<DeployAct, { do: 'add' }>).place).not.toHaveProperty('workers');
            expect((w.acts[0] as Extract<DeployAct, { do: 'add' }>).place.fresh![0]!.fields).not.toHaveProperty('variable');
        });

        it('files only: that is picked, with no worker and no new database', async () => {
            await add({ ...CLOUD, stack: { ...NONE, kind: 'static' }, page: withWorkers() });
            expect([pressed('[data-kind="static"]'), q('[data-worker]'), q('[data-fresh]')]).toEqual(['true', null, null]);
        });

        it('a provider that runs no worker says so where the repository has one, and nowhere else', async () => {
            const page = withWorkers({ workers: { can: false, why: 'It runs no worker.' } });
            await add({ ...CLOUD, stack: LARAVEL, page });
            expect([q('[data-worker]'), words().includes('It runs no worker.')]).toEqual([null, true]);
        });

        it('a worker that stands in the repository for Vercel is there already: nothing is said of it', async () => {
            const { providers, accounts, ...page } = withWorkers({ provider: 'vercel', workers: { can: false, why: 'It runs no worker.' } });
            await add({ ...CLOUD, stack: { ...LARAVEL, vercel: { docker: true, worker: true } }, page: { ...page, providers, accounts: accounts.map((a) => ({ ...a, provider: 'vercel' as const })) } });
            expect(words()).not.toContain('It runs no worker.');
        });

        it('CONTROL: a repository without a worker is told nothing of it', async () => {
            await add({ ...CLOUD, stack: NONE, page: withWorkers({ workers: { can: false, why: 'It runs no worker.' } }) });
            expect(words()).not.toContain('It runs no worker.');
        });

        it('a provider that does not run it says so in red, and there is no plan to see', async () => {
            const w = await add({ ...CLOUD, stack: { ...LARAVEL, database: false, worker: null }, page: withWorkers({ cannotRun: { php: 'It does not run PHP. Pick another provider.' } }) });
            await type(field('Region'), 'fra');
            expect([q('[data-deploy-cannot]')!.textContent, seePlan().disabled]).toEqual(['It does not run PHP. Pick another provider.', true]);
            await click(q('[data-kind="static"]')); await type(field('Region'), 'fra');
            expect([q('[data-deploy-cannot]'), seePlan().disabled]).toEqual([null, false]);
            expect(w.acts).toEqual([]);
        });

        it('one that runs there only by its own container is offered, with what the provider says of that; another is told nothing', async () => {
            const page = withWorkers({ cannotRun: { php: 'It does not run PHP.' }, container: 'It calls this a beta.' });
            await add({ ...CLOUD, stack: { ...LARAVEL, docker: true }, page });
            expect([q('[data-deploy-cannot]'), q('[data-deploy-container]')?.textContent]).toEqual([null, 'It calls this a beta.']);
        });

        it('CONTROL: what the provider runs by itself is told nothing of containers', async () => {
            await add({ ...CLOUD, stack: { ...NONE, runs: 'node', docker: true }, page: withWorkers({ cannotRun: { php: 'It does not run PHP.' }, container: 'It calls this a beta.' }) });
            expect(q('[data-deploy-container]')).toBeNull();
        });

        it('a repository that could not be read says why, and the form is there all the same', async () => {
            await add({ ...CLOUD, page: withWorkers() });
            expect(q('[data-deploy-stack]')!.textContent).toBe('Genie could not look into it. It did not answer.');
            await type(field('Region'), 'fra');
            expect(seePlan().disabled).toBe(false);
        });

        it('while a folder is typed nothing is fetched; it is looked at when the field is left', async () => {
            const w = await add({ ...CLOUD, stack: NONE }), looks = () => w.asks.filter((a) => (a as { ask: string }).ask === 'stack').map((a) => (a as { folder: string | null }).folder);
            const input = field('Folder')!;
            await act(async () => { input.focus(); await flush(); });
            await type(input, 'ap'); await type(input, 'apps/web');
            expect(looks()).toEqual([null]);
            await act(async () => { input.blur(); await flush(); });
            expect(looks()).toEqual([null, 'apps/web']);
        });
    });

    it('a service that runs something else is only listed, when the person wants no more', async () => {
        const w = await add();
        await type(field('Repository'), 'engines'); await click(q('[data-action="other-service"]')); await type(field('Another service'), 's-2');
        await click(q('[data-action="take"]'));
        expect(w.acts).toEqual([{ do: 'take', accountId: 'a-1', serviceId: 's-2' }]);
    });

    it('another version is asked of the agent, and a database of its own is destroyed by itself', async () => {
        const asked: string[] = [], own = [{ id: 'app-1', kind: 'app', name: 'shop' }, { id: 'db-1', kind: 'database', name: 'orders' }];
        const w = await open({ now: now({ own }), props: { ask: { name: 'Mira', run: (text) => { asked.push(text); } } } });
        await click(q('[data-action="place-menu"]')); await click(button('Ask Mira for another version'));
        expect(asked[0]).toContain('Its target is p-1.');
        await click(q('[data-action="place-menu"]')); await click(button('Destroy the database “orders” with its data'));
        expect(w.acts).toEqual([{ do: 'destroy', placeId: 'p-1', ids: ['db-1'] }]);
    });

    it('each way to destroy says what it takes, and there is none where the key may not: it says so', async () => {
        const own = [{ id: 'e-1', kind: 'environment', name: 'production' }, { id: 'app-1', kind: 'app', name: 'shop' }, { id: 's-1', kind: 'service', name: 'web' }, { id: 'c-1', kind: 'cache', name: 'fast' }, { id: 'n-1', kind: 'domain', name: 'shop.example' }];
        const offered = () => [...document.body.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent?.trim() ?? '').filter((t) => t.startsWith('Destroy'));
        await open({ now: now({ own }) });
        await click(q('[data-action="place-menu"]'));
        expect(offered()).toEqual(['Destroy the environment “production” and what runs in it', 'Destroy the application “shop” and all its environments', 'Destroy only the service “web”', 'Destroy the cache “fast” with what it holds', 'Destroy the domain “shop.example”']);
        expect(q('[data-deploy-no-destroy]')).toBeNull();
        act(() => root.unmount()); root = createRoot(host);
        await open({ now: now({ own }), page: pageOf({ accounts: [account({ may: [{ capability: 'destroy', access: 'denied', needs: [] }] })] }) });
        await click(q('[data-action="place-menu"]'));
        expect([offered(), q('[data-deploy-no-destroy]')?.textContent]).toEqual([[], 'This key may not destroy anything.']);
    });

    it('one that is made and runs nothing yet has Deploy where it is seen, and says that nothing is deployed', async () => {
        const w = await open({ now: now({ deploys: [], health: { state: 'grey', why: 'Nothing has been deployed here yet.', at: NOW } }), answers: () => ({ ok: true }) });
        const first = q('[data-deploy-first]')!;
        expect(first.textContent).toContain('Nothing is deployed here yet.');
        expect(q('[data-deploy-place="p-1"]')!.textContent).toContain('Not deployed');
        await click(q('[data-action="place-menu"]'));
        expect(button('Deploy the newest version')).toBeUndefined();
        await click(first.querySelector('button'));
        expect(w.acts).toEqual([{ do: 'deploy', placeId: 'p-1', commit: null }]);
    });

    it.each([['one that runs', {}], ['one whose deploys are not known', { deploys: null, health: { state: 'grey', why: 'x', at: NOW } }]] as const)('CONTROL: %s has no such button', async (_what, over) => {
        await open({ now: now(over as Partial<PlaceNow>) });
        expect(q('[data-deploy-first]')).toBeNull();
    });

    it('somebody who may only look is not offered the first deploy', async () => {
        await open({ owner: false, now: now({ deploys: [], health: { state: 'grey', why: 'x', at: NOW } }) });
        expect(q('[data-deploy-first]')).toBeNull();
    });

    it('beside the light stands how it is; what it costs says that it is the cost', async () => {
        await open({ page: pageOf({ places: [place(), place({ id: 'p-2', name: 'mail' })] }) });
        const light = (id: string) => q(`[data-deploy-place="${id}"] [data-deploy-health]`)!.textContent, cost = (id: string) => q(`[data-deploy-place="${id}"] [data-deploy-cost]`)!.textContent;
        expect([light('p-1'), light('p-2')]).toEqual(['Healthy', 'Healthy']);
        expect([cost('p-1'), cost('p-2')]).toEqual(['Cost this month: $4.00', 'Cost not known']);
    });

    it('one that is not made yet is set up in the form, with all it needs; no press there leads nowhere', async () => {
        const w = await open({ page: pageOf({ places: [place({ made: false })], ended: [{ placeId: 'p-1', at: NOW, state: 'failed', said: 'The name is taken.' }] }) });
        await click(q('[data-action="place-menu"]'));
        expect([button('Deploy the newest version'), button('Set it up') !== undefined]).toEqual([undefined, true]);
        await click(q('[data-action="open-place"]')); await click(q('[data-action="set-up"]')); await act(flush);
        expect([q('[data-deploy-add] h2')!.textContent, words().includes('Still needed: Region')]).toEqual(['Set up shop, Production', true]);
        await type(field('Region'), 'fra'); await click(seePlan());
        expect(w.acts).toMatchObject([{ do: 'change', placeId: 'p-1', change: { fields: { region: 'fra' } } }]);
    });

    it('another service: what is replaced is said in red before the plan', async () => {
        await add();
        await type(field('Repository'), 'engines');
        await click(q('[data-action="other-service"]'));
        expect(seePlan().disabled).toBe(true);
        await type(field('Another service'), 's-2');
        expect(q('[data-deploy-replaces="s-2"]')!.textContent).toContain('This replaces storefront in Production. It is live there now. After the deploy, engines runs in its place.');
    });

    it('what was typed is there again; a password is not, and what the host refused stays with its reason', async () => {
        const w = await add({ answers: () => ({ ok: false, reason: 'The name is taken.' }) });
        await type(field('Name'), 'my-own-name'); await type(field('Region'), 'fra');
        await click(q('[data-action="add-setting"]')); await type(q('[aria-label="Name of a setting"]'), 'TOKEN'); await type(q('[aria-label="Value of a setting"]'), 'v-secret');
        await click(seePlan());
        expect([w.acts.length, words().includes('The name is taken.'), field('Name')!.value]).toEqual([1, true, 'my-own-name']);
        await click(q('[data-action="close"]')); await click(q('[data-action="add"]')); await act(flush);
        expect([field('Name')!.value, q('[aria-label="Value of a setting"]')]).toEqual(['my-own-name', null]);
    });
});
