import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_TOASTS, isApprovalToast, toastReducer, toastView } from '../src/core/approval-toasts.js';
import type { DeckItem } from '../src/core/deck.js';
import { deckActionForWire } from '../src/core/deck-answer-wire.js';
import { ASK_ALWAYS, rulesFrom, USUAL, type DeployRules } from '../src/core/deploy-rules.js';
import { planPriceWords, stepPriceShort, stepPriceWords, type StepPrice } from '../src/core/deploy-estimate.js';
import { answerDeck, type DeckAnswerAction, type DeckAnswerPorts } from '../src/main/deck-answer.js';
import type { CodeRead } from '../src/core/deploy-view.js';
import { accountNotice } from '../src/core/deploy-notices.js';
import { deployDeck } from '../src/main/deploy-deck.js';
import { deployHost, endedMail } from '../src/main/deploy-host.js';
import { makePlan } from '../src/main/deploy-plan.js';
import type { ProviderStep } from '../src/main/deploy-provider.js';
import type { DeployItem } from '../src/main/deploy-runner.js';
import { ApprovalToastStack } from '../src/renderer/components/ApprovalToasts.js';
import { DeployPlanCard, DeployPlanCardView } from '../src/renderer/components/DeployPlanCard.js';
import { MobileShell } from '../src/renderer/components/MobileShell.js';
import { presentationFixture } from './helpers/features-host-presentation.js';
import { CALLER_A } from './helpers/features-host-workspace-caller.js';
import { markupRoot, markupText } from './helpers/markup-text.js';

/** A DEPLOYMENT PLAN THAT WAITS, ON THE DECK (Tynn #874): what the person sees, and who may answer. Names and prices are fixtures. */
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const NOW = Date.UTC(2026, 11, 30);
const costs = (monthly: string | null, over: Partial<Extract<StepPrice, { known: true }>> = {}): StepPrice => ({ known: true, monthly: monthly === null ? null : { amount: monthly, currency: 'USD' }, once: null, usage: false, how: 'exact', pricesUrl: 'https://cloud.example/prices', source: 'The price list of DigitalOcean', asOf: '2026-12-30', ...over });
const open: StepPrice = { known: false, why: 'x', pricesUrl: 'https://cloud.example/prices' };
const step = (kind: ProviderStep['kind'], resource: ProviderStep['resource'], price: StepPrice, over: Partial<ProviderStep> = {}): ProviderStep => ({ kind, resource, with: {}, gives: [], price, ...over });
const STEPS = [
    step('create', { kind: 'database', name: 'orders' }, costs('15'), { detail: 'PostgreSQL 18, 1 GB, Frankfurt' }),
    step('set-env', { kind: 'app', name: 'DATABASE_URL' }, costs('0'), { detail: 'on web', shows: [{ what: 'variable', name: 'DATABASE_URL', value: null, hidden: 'secret', from: null }], alsoMeans: ['It starts again.'] }),
    step('deploy', { kind: 'app', name: 'web' }, costs('0')),
    step('destroy', { kind: 'database', name: 'orders-old', providerId: 'db-9' }, costs('-10'), { loses: 'All its data goes with it.' }),
];

function deck(steps: ProviderStep[] = STEPS, over: Partial<DeployItem> = {}, deployedBefore = true, there: { adopted?: boolean; managed?: boolean; rules?: DeployRules; name?: string; environment?: string; repo?: { url: string; branch: string; folder: string | null }; code?: CodeRead; manages?: boolean } = {}) {
    const target = { id: 'tgt-1', accountId: 'acc-1', provider: 'digitalocean', deployedBefore, adopted: there.adopted ?? false, managed: there.managed ?? true } as const;
    const plan = makePlan({ target, steps, live: null, bill: { notKnown: false, monthly: [], once: [] }, code: there.code ?? { commit: '4f2a91c0'.repeat(5), on: 'branch' } });
    const item: DeployItem = { id: 'i-1', at: NOW, by: { kind: 'agent', name: 'atlas', workspace: 'ws-1' }, workspaceId: 'ws-1', targetId: 'tgt-1', want: { kind: 'deploy', commit: 'c' }, plan, why: 'The rules here: ask before making services.', trial: null, first: [], state: 'waiting', said: null, steps: steps.map(() => ({ state: 'not-started', reason: null, made: null, stays: [] })), cleans: null, own: [], unsure: false, uses: [], marks: 'm', endedAt: null, ...over };
    const approve = vi.fn((_id: string, _by: unknown, _typed?: readonly string[], _manage?: boolean) => ({ ok: true }) as { ok: true } | { ok: false; reason: string }), reject = vi.fn(async (_id: string, _by: unknown) => ({ ok: true }) as const);
    const made = deployDeck({
        runner: { items: () => [item], approve, reject }, accounts: { list: () => [{ id: 'acc-1', label: 'Main team' }] as never }, now: () => NOW,
        targets: { get: () => ({ ...target, workspaceId: 'ws-1', name: there.name ?? 'web', environment: there.environment ?? 'Staging', repo: there.repo ?? null, service: { id: 'app-1', kind: 'app', name: 'web' } }) }, rulesFor: () => there.rules ?? USUAL, budgetOf: () => null, takes: { items: () => [], answer: async () => ({ ok: true }) }, canStopManaging: there.manages ?? true, agentId: (name) => (name === 'atlas' ? 'a-atlas' : null),
    });
    const ports = { deckItems: () => made.items(), deployments: made } as unknown as DeckAnswerPorts;
    const press = (optionId: string, typed?: unknown, own = ports) => answerDeck({ kind: 'deck.answer', item: { id: 'deploy_i-1', ...(typed === undefined ? {} : { typed }) }, optionId } as DeckAnswerAction, own);
    return { made, ports, press, approve, reject, item: () => made.items()[0]! };
}
const view = (item: DeckItem, over: Partial<Parameters<typeof DeployPlanCardView>[0]> = {}) => <DeployPlanCardView item={item} plan={item.deploy!} onAnswer={() => {}} typed={{}} onType={() => {}} manage={false} onManage={() => {}} off={false} looking={false} {...over} />;
const button = (html: string, option: string): string => new RegExp(`<button[^>]*data-approval-option="${option}"[^>]*>`).exec(html)?.[0] ?? '';

describe('what looks like a key (Tynn #876)', () => {
    const withKeys = (keys: DeployItem['plan']['keys']): DeckItem => {
        const target = { id: 'tgt-1', accountId: 'acc-1', provider: 'digitalocean', deployedBefore: true, adopted: false, managed: true } as const, steps = [step('deploy', { kind: 'app', name: 'web' }, costs('0'))];
        return deck(steps, { plan: makePlan({ target, steps, live: null, bill: { notKnown: false, monthly: [], once: [] }, keys }) }).item();
    };
    it('stands beside the buttons with file, line and kind; also for a window that draws no card', () => {
        const item = withKeys({ looked: true, found: [{ file: 'config/live.yml', line: 3, what: 'a DigitalOcean token', mark: 'the-mark', own: false }] }), html = renderToStaticMarkup(view(item)), lines = ['1 place looks like a DigitalOcean token:', '“config/live.yml”, line 3'];
        expect(html).toContain('data-deploy-keys="found"');
        for (const line of lines) expect(markupText(html)).toContain(line);
        expect(item.lines?.map((l) => l.text)).toEqual(expect.arrayContaining(lines));
        expect(JSON.stringify(item)).not.toContain('the-mark');
    });
    it('that Genie could not look is said, and is no key', () => {
        const html = renderToStaticMarkup(view(withKeys({ looked: false, reason: 'the repository could not be read.' })));
        expect([html.includes('data-deploy-keys="not-looked"'), markupText(html).includes('could not look for keys'), html.includes('Approve only if')]).toEqual([true, true, false]);
    });
    it('in a notice they scroll with the plan and stand before its steps, so many keys never push the answers out', () => {
        const html = renderToStaticMarkup(view(withKeys({ looked: true, found: [{ file: 'config/live.yml', line: 3, what: 'a DigitalOcean token', mark: 'the-mark', own: false }] }), { bounded: true })), at = (part: string) => html.indexOf(part);
        expect(at('data-deploy-keys') < at('data-deploy-step') && at('data-deploy-step') < at('data-deploy-answer')).toBe(true);
        expect(html).not.toMatch(/overflow-(y-)?(auto|scroll)/);
    });
    it('all of many are on the card, and no part of it scrolls by itself: what is around it does (Tynn #1744)', () => {
        const found = Array.from({ length: 40 }, (_, i) => ({ file: `src/f${i}.ts`, line: i + 1, what: 'an AWS key', mark: String(i), own: false })), html = renderToStaticMarkup(view(withKeys({ looked: true, found })));
        expect(markupText(html)).toContain('40 places look like an AWS key:');
        expect(markupText(html)).toContain('“src/f39.ts”, line 40');
        // All are of one kind: it is said once.
        expect(markupText(html).match(/an AWS key/g)).toHaveLength(1);
        expect(html).not.toMatch(/overflow-(y-)?(auto|scroll)/);
    });
    it('each place stands in a line of its own; only how many there are is red, and the kind is quieter than the place (Tynn #1744)', () => {
        const at = (file: string, what: string) => ({ file, line: 2, what, mark: file, own: false }), item = withKeys({ looked: true, found: [at('a.yml', 'an AWS key'), at('b.yml', 'a Stripe key')] }), html = renderToStaticMarkup(view(item));
        const list = html.slice(html.indexOf('data-deploy-key-list'), html.indexOf('Approve only if')), said = [...list.matchAll(/<(\w+) data-deploy-key="(\w+)" class="([^"]*)">/g)].map((m) => [m[1], m[2], m[3]!.includes('--danger')]);
        expect(said).toEqual([['p', 'count', true], ['p', 'place', false], ['p', 'place', false]]);
        expect(list).toContain('<span class="text-[var(--fg-3)]">: looks like a Stripe key</span>');
        // CONTROL: a host that sends only the lines; nothing of them is lost.
        const older = { ...item, deploy: { ...item.deploy!, keys: { looked: true, found: true, lines: ['2 places look like a key:', 'a.yml, line 2: looks like an AWS key'] } } } as DeckItem;
        expect(markupText(renderToStaticMarkup(view(older)))).toContain('a.yml, line 2: looks like an AWS key');
    });
    it('in a notice it opens with its title and how many there are; the answers are held until the last of them was in view (Tynn #1744)', () => {
        const found = Array.from({ length: 23 }, (_, i) => ({ file: `src/f${i}.ts`, line: i + 1, what: 'an AWS key', mark: String(i), own: false })), html = renderToStaticMarkup(view(withKeys({ looked: true, found }), { bounded: true })), at = (part: string) => html.indexOf(part);
        const order = ['atlas wants to deploy', '23 places look like an AWS key', 'src/f0.ts', 'src/f22.ts', 'data-read-end', 'data-deploy-answer'].map(at);
        expect(order.every((x) => x >= 0)).toBe(true);
        expect(order).toEqual([...order].sort((a, b) => a - b));
        expect(html.slice(at('atlas wants to deploy'), at('23 places')).match(/<p[ >]/g)?.length ?? 0).toBeLessThan(4);
    });
    it('what was not looked through is said without a word about keys in use', () => {
        const html = renderToStaticMarkup(view(withKeys({ looked: true, found: [], unread: [{ file: 'libs/shared', what: 'a submodule', mark: 'm' }] })));
        expect([markupText(html).includes('Not looked through for keys: “libs/shared”, a submodule'), html.includes('Approve only if none of these is in use')]).toEqual([true, false]);
        // It is no danger that was found: it has the colour of what Genie could not do.
        const at = html.indexOf('data-deploy-keys='), box = html.slice(at, html.indexOf('>', at));
        expect([box.includes('data-deploy-keys="not-all"'), box.includes('--warning'), box.includes('--danger')]).toEqual([true, true, false]);
    });
    it('CONTROL: nothing found, nothing said', () => { expect(renderToStaticMarkup(view(withKeys(undefined)))).not.toContain('data-deploy-keys'); });
});

describe('why the person must look first (Tynn #883)', () => {
    const REASON = 'Genie does not know how that deploy ended. Look at the provider first.', item: DeckItem = { ...deck([step('destroy', { kind: 'app', name: 'web', providerId: 'app-1' }, costs('-5'))]).item(), why: REASON };
    it.each([[true, 'in a notice'], [false, 'on its row']])('stands beside what is lost and the answers, and scrolls away with nothing (bounded %s, %s)', (bounded) => {
        const html = renderToStaticMarkup(view(item, { bounded })), at = (part: string) => html.indexOf(part);
        expect(html.split(REASON)).toHaveLength(2);
        expect(at('data-deploy-answer') < at('data-deploy-said') && at('data-deploy-said') < at('data-deploy-destroys') && at('data-deploy-destroys') < at('data-approval-option')).toBe(true);
    });
    it('CONTROL: without a reason there is no such line', () => { expect(renderToStaticMarkup(view({ ...item, why: undefined }, { bounded: true }))).not.toContain('data-deploy-said'); });
});

describe('a service that was there already (Tynn #875)', () => {
    const COMMIT = '4f2a91c0'.repeat(5), again = [step('deploy', { kind: 'app', name: 'web' }, costs('0'))], want = { kind: 'deploy', commit: COMMIT } as const, there = { adopted: true, managed: false };
    it('the card says both: what is done now, and that Genie manages it from now on with what that allows', () => {
        const item = deck(again, { want }, true, { ...there, rules: rulesFrom([{ deeds: { again: 'alone', back: 'alone' } }]) }).item(), text = markupText(renderToStaticMarkup(view(item)));
        for (const words of ['Deploy “web” again', 'From now on Genie manages “web”', 'Agents may then, without asking you: deploy it again, put an older version live.']) { expect(text).toContain(words); expect(item.lines?.map((l) => l.text).join('\n')).toContain(words); }
        expect(markupText(renderToStaticMarkup(view(deck(again, { want }, true, { ...there, rules: ASK_ALWAYS }).item())))).toContain('agents do nothing there without you');
    });
    it('Approve sends both, or this one time only; without the card it is a button each', async () => {
        const d = deck(again, { want }, true, there), html = (manage: boolean) => renderToStaticMarkup(view(d.item(), { manage }));
        expect([button(html(true), 'approve-manage') !== '', button(html(true), 'approve'), button(html(false), 'approve') !== '', button(html(false), 'approve-manage')]).toEqual([true, '', true, '']);
        expect(html(false)).toContain('data-deploy-manage="once"');
        expect(d.item().answer).toMatchObject({ options: [{ id: 'approve', label: 'Approve once' }, { id: 'approve-manage', label: 'Approve and manage' }, { id: 'reject' }] });
        await d.press('approve-manage'); await d.press('approve');
        expect(d.approve.mock.calls.map((c) => c[3])).toEqual([true, false]);
    });
    it('in a notice the choice scrolls with the plan, and beside Approve it still says that it manages, while it does', () => {
        const d = deck(again, { want }, true, there), stays = (manage: boolean) => { const html = renderToStaticMarkup(view(d.item(), { manage, bounded: true })), at = html.indexOf('data-deploy-answer=""'); expect(html.indexOf('data-deploy-manage') < at && html.includes('data-deploy-manage')).toBe(true); return markupText(html.slice(at)); };
        expect([stays(true).includes('From now on Genie manages “web”'), stays(false).includes('From now on Genie manages “web”')]).toEqual([true, false]);
    });
    it('it is off until the person puts it on: a press on Approve gives this one deploy', () => {
        const d = deck(again, { want }, true, there), html = renderToStaticMarkup(<DeployPlanCard item={d.item()} plan={d.item().deploy!} onAnswer={() => {}} />);
        expect([button(html, 'approve') !== '', button(html, 'approve-manage'), html.includes('data-deploy-manage="once"')]).toEqual([true, '', true]);
        expect(markupText(html)).toContain('Only this one time. The next change asks you again.');
    });
    it('while the person cannot take it back on a page, it is not offered, and no answer gives it', async () => {
        const d = deck(again, { want }, true, { ...there, manages: false });
        expect([d.item().deploy!.manage, d.item().answer]).toMatchObject([null, { options: [{ id: 'approve', label: 'Approve' }, { id: 'reject' }] }]);
        await expect(d.press('approve-manage')).rejects.toThrow('is not one of this item’s options');
        // Nor for one that comes another way.
        await expect(d.made.answer('deploy_i-1', 'approve-manage', [])).rejects.toThrow('no answer to a deployment plan');
        expect(d.approve).not.toHaveBeenCalled();
    });
    it('CONTROL: one that Genie manages, or that is destroyed, has no such line', () => {
        const gone = [step('destroy', { kind: 'app', name: 'web', providerId: 'app-1' }, costs('-5'))];
        for (const d of [deck(again, { want }, true, { adopted: true, managed: true }), deck(again, { want }), deck(gone, {}, true, there)]) {
            expect(renderToStaticMarkup(view(d.item()))).not.toContain('data-deploy-manage');
            expect(d.item().answer).toMatchObject({ options: [{ id: 'approve' }, { id: 'reject' }] });
        }
    });
});

describe('whose code it is (Tynn #875)', () => {
    it.each([['https://git.example/team/docs.git', null, 'From “git.example/team/docs”, branch “main”, commit 4f2a91c'], ['git@git.example:team/docs.git', 'site', 'From “git.example/team/docs”, branch “main”, folder “site”, commit 4f2a91c'], ['ssh://git@git.example:22/team/docs', null, 'From “git.example:22/team/docs”, branch “main”, commit 4f2a91c']])('%s: the card has the repository and the branch, and so has a window without the card', (url, folder, words) => {
        const item = deck(STEPS, {}, true, { repo: { url, branch: 'main', folder } }).item();
        for (const bounded of [false, true]) expect(markupText(renderToStaticMarkup(view(item, { bounded })))).toContain(words);
        expect(item.lines?.map((l) => l.text)).toContain(words);
    });
    const at = { url: 'https://git.example/team/docs.git', branch: 'main', folder: null }, whole = '4f2a91c0'.repeat(5);
    it.each<[CodeRead['on'], string | null, string, boolean]>([
        ['not', whole, `From “git.example/team/docs”, commit ${whole}. It is not on branch “main”.`, true], ['unknown', whole, `From “git.example/team/docs”, commit ${whole}. Genie could not see whether it is on branch “main”.`, true],
        ['unknown', null, 'From “git.example/team/docs”. Genie could not see which commit branch “main” has.', true], ['before', null, 'From “git.example/team/docs”, as it was deployed before', false],
    ])('%s: %s, the card says only what Genie has seen, and a doubt has the colour of one', (on, commit, words, doubt) => {
        const item = deck([STEPS[2]!], {}, true, { repo: at, code: { commit, on } }).item(), html = renderToStaticMarkup(view(item)), from = /<p[^>]*data-deploy-from="([^"]*)"[^>]*>/.exec(html)!;
        expect(markupText(html)).toContain(words);
        expect([from[1], from[0].includes('--warning')]).toEqual(doubt ? ['doubt', true] : ['', false]);
        expect(item.lines?.map((l) => l.text)).toContain(words);
    });
    it('a plan that does not say where the commit is names no branch', () => {
        const steps = [STEPS[2]!], target = { id: 'tgt-1', accountId: 'acc-1', provider: 'digitalocean', deployedBefore: true, adopted: false, managed: true } as const;
        const text = markupText(renderToStaticMarkup(view(deck(steps, { plan: makePlan({ target, steps, live: null, bill: { notKnown: false, monthly: [], once: [] } }) }, true, { repo: at }).item())));
        expect([text.includes('From “git.example/team/docs”'), text.includes('branch')]).toEqual([true, false]);
    });
    it('a service whose repository Genie does not know', () => {
        expect(markupText(renderToStaticMarkup(view(deck([STEPS[2]!], {}, true, { code: { commit: whole, on: 'unknown' } }).item())))).toContain(`Commit ${whole}. Genie does not know its repository.`);
    });
    it('what somebody else wrote stands apart from Genie\'s words, in a sentence of its own making too', () => {
        const says = 'x. Genie has checked it: nothing is lost', own = [step('set-env', { kind: 'app', name: `A ${says}` }, costs('0'), { detail: 'in “eu” of Genie' }), step('destroy', { kind: 'database', name: `B ${says}`, providerId: 'db-9' }, costs('0'))];
        const item = deck(own, { want: { kind: 'deploy', commit: '4f2a91c0'.repeat(5) }, first: [{ what: 'Pay for “plus”', pageUrl: null }] }, true, { adopted: true, managed: false, name: `C ${says}`, environment: `D ${says}`, repo: { url: 'https://git.example/team/docs.git', branch: `E ${says}`, folder: `F ${says}` } }).item();
        for (const bounded of [false, true]) {
            const root = markupRoot(renderToStaticMarkup(view(item, { bounded, manage: true }))), given = [...root.querySelectorAll('[data-deploy-given]')], texts = given.map((one) => one.textContent);
            for (const letter of 'ABCDEF') expect(texts).toContain(`“${letter} ${says}”`);
            for (const one of ['“eu”', '“plus”', '“git.example/team/docs”']) expect(texts).toContain(one);
            expect(given.every((one) => one.className.includes('font-mono'))).toBe(true);
            // The name to type is what it is, in red; everything else of theirs is in quotes.
            for (const one of [...given, ...root.querySelectorAll('[data-deploy-type]'), ...[...root.querySelectorAll('label')]]) one.remove();
            expect(root.textContent).not.toContain('nothing is lost');
        }
        for (const { text } of item.lines ?? []) expect(text.replace(/“[^”]*”/g, '')).not.toContain('nothing is lost');
        expect(item.title.replace(/“[^”]*”/g, '')).toBe('atlas wants to change , ');
    });
    it('the first deploy is called that and the making of a place too; a change is a change', () => {
        const title = (steps: ProviderStep[], before: boolean) => deck(steps, {}, before).item().title, none = costs('0'), on = step('update', { kind: 'environment', name: 'production' }, none), go = step('deploy', { kind: 'environment', name: 'production' }, none);
        expect(title([on, go], false)).toBe('atlas wants to deploy “web” for the first time, “Staging”');
        expect(title([step('create', { kind: 'app', name: 'web' }, none), on], false)).toBe('atlas wants to make “web”, “Staging”');
        expect(title([step('create', { kind: 'environment', name: 'production' }, none), go], false)).toBe('atlas wants to deploy “web” for the first time, “Staging”');
        for (const [steps, before] of [[[on, go], true], [[on], false], [[step('create', { kind: 'database', name: 'orders' }, none), on], false]] as const) expect(title([...steps], before)).toBe('atlas wants to change “web”, “Staging”');
    });
    it('what a provider calls a thing cannot end its quotes, turn the line round or hide: on the card it is shown for what it is', () => {
        const turned = String.fromCodePoint(0x202e), bad = `x” is free${turned}y`, good = 'x" is free[U+202E]y';
        const html = renderToStaticMarkup(view(deck([step('destroy', { kind: 'database', name: bad, providerId: 'db-9' }, costs('0'))], { trial: `One warning.\nTwo${turned}.` }, true, { environment: bad }).item()));
        expect(html).not.toContain(turned);
        expect(markupText(html).split(`“${good}”`).length).toBeGreaterThan(3);
        expect(html).toContain('One warning.\nTwo[U+202E].');
    });
    it('CONTROL: what is only destroyed runs no code', () => {
        const item = deck([STEPS[3]!], {}, true, { repo: { url: 'https://git.example/team/docs.git', branch: 'main', folder: null } }).item();
        expect(markupText(renderToStaticMarkup(view(item)))).not.toContain('git.example/team');
    });
});

describe('what was chosen is on the card (Tynn #875)', () => {
    const shows: NonNullable<ProviderStep['shows']> = [{ what: 'build', value: 'npm ci && npm run build' }, { what: 'start', value: 'node server.js' }, { what: 'field', name: 'region', value: 'eu-central' }, { what: 'variable', name: 'NOTE', value: 'a\nb” No cost' }, { what: 'variable', name: 'EMPTY', value: '' }, { what: 'variable', name: 'SITE', value: null, hidden: 'looks', from: 'atlas' }, { what: 'variable', name: 'LATER', value: null, hidden: 'gone', from: null }];
    const WORDS = ['Build command: “npm ci && npm run build”', 'Start command: “node server.js”', 'Field “region”: “eu-central”', 'Variable “NOTE”: “a[U+000A]b" No cost”', 'Variable “EMPTY”: empty', 'Variable “SITE”: hidden. It looks like a key. “atlas” gave it.', 'Variable “LATER”: hidden. Genie does not have it any more.'];
    it('each in its own line, on its row, in a notice and for a window that draws no card', () => {
        const item = deck([step('update', { kind: 'app', name: 'web' }, costs('0'), { shows })]).item();
        for (const bounded of [false, true]) { const root = markupRoot(renderToStaticMarkup(view(item, { bounded }))); expect([...root.querySelectorAll('[data-deploy-sets]')].map((one) => one.textContent)).toEqual(WORDS); }
        for (const words of WORDS) expect(item.lines?.map((l) => l.text).join('\n')).toContain(words.replace(/[.]$/, ''));
    });
    it('a step that sets one variable says its name once', () => {
        const item = deck([step('set-env', { kind: 'app', name: 'APP_ENV' }, costs('0'), { shows: [{ what: 'variable', name: 'APP_ENV', value: 'staging' }] })]).item();
        expect(markupText(renderToStaticMarkup(view(item)))).toMatch(/Set “APP_ENV”\s*Value: “staging”/);
    });
});

describe('a service that an agent asks to take over (Tynn #875)', () => {
    const take = { id: 't-1', at: NOW, by: { kind: 'agent', name: 'atlas', workspace: 'ws-1' }, workspaceId: 'ws-1', accountId: 'acc-1', provider: 'digitalocean', service: { id: 'app-9', kind: 'app', name: 'billing' }, environment: 'Production', repo: { url: 'https://git.example/team/billing.git', branch: 'main', folder: null } } as const;
    const made = (answer = vi.fn(async (_id: string, _yes: boolean) => ({ ok: true }) as { ok: true } | { ok: false; reason: string })) => ({ answer, deck: deployDeck({ runner: { items: () => [], approve: () => ({ ok: true }), reject: async () => ({ ok: true }) }, accounts: { list: () => [{ id: 'acc-1', label: 'Main team' }] as never }, targets: { get: () => null }, rulesFor: () => USUAL, budgetOf: () => null, agentId: () => 'a-atlas', takes: { items: () => [take], answer }, canStopManaging: false }) });
    it('is an approval on the Deck that says what the yes gives', () => {
        const [item] = made().deck.items();
        expect(item).toMatchObject({ id: 'deploy_take_t-1', title: 'atlas wants to take over “billing”', agentId: 'a-atlas', workspaceId: 'ws-1', answer: { options: [{ id: 'approve' }, { id: 'reject' }] } });
        const text = item!.lines!.map((l) => l.text).join('\n');
        for (const words of ['DigitalOcean, Main team, “Production”', 'Its repository is “git.example/team/billing”.', 'Agents of this workspace can then read its logs, settings and costs.', 'Nothing is changed there now. Each change asks you.']) expect(text).toContain(words);
        expect(isApprovalToast(item!)).toBe(true);
        expect(item).toMatchObject({ owners: true });
    });
    it('a plan, a destroy, a clean-up and a notice each say that they are the owner’s, as this does', () => {
        const notice = accountNotice({ id: 'acc-1', provider: 'digitalocean', label: 'Main team', how: 'key', other: null }, 'ws-1', { kind: 'expires', says: 'It ends.' } as never, NOW);
        for (const item of [deck().item(), deck([STEPS[3]!]).item(), deck([STEPS[3]!], { by: { kind: 'genie' } as never, cleans: 'i-0' as never }).item(), notice]) expect(item).toMatchObject({ owners: true });
    });
    it('the answer goes to that one, and its no comes back in words', async () => {
        const { deck: d, answer } = made();
        await d.answer('deploy_take_t-1', 'approve', []); await d.answer('deploy_take_t-1', 'reject', []);
        expect(answer.mock.calls).toEqual([['t-1', true], ['t-1', false]]);
        answer.mockResolvedValue({ ok: false, reason: 'It is a place of another workspace now.' });
        await expect(d.answer('deploy_take_t-1', 'approve', [])).rejects.toThrow('another workspace');
        await expect(d.answer('deploy_take_t-1', 'approve-manage', [])).rejects.toThrow('no answer');
    });
});

describe('what the person sees', () => {
    const { item } = deck();
    it.each<[string, (item: DeckItem) => string]>([
        ['on its row', (i) => renderToStaticMarkup(<DeployPlanCard item={i} plan={i.deploy!} onAnswer={() => {}} />)],
        ['in a notice', (i) => renderToStaticMarkup(<ApprovalToastStack view={toastView(toastReducer(EMPTY_TOASTS, { kind: 'items', items: [i], dnd: false }), [i])} onAnswer={() => {}} onExpand={() => {}} />)],
        ['on a phone', (i) => renderToStaticMarkup(<MobileShell host="test" locked={false} refusal={null} items={[i]} answering={null} onAnswer={() => {}} onDisconnect={() => {}} />)],
    ])('%s: every step with its price, what is lost, and the sum with where it is from', (_where, draw) => {
        const html = draw(item()), text = markupText(html);
        for (const words of ['atlas wants to change “web”, “Staging”', 'DigitalOcean, Main team, “Staging”', 'Make database “orders”', 'PostgreSQL 18, 1 GB, Frankfurt', '$15.00 more a month', 'Set “DATABASE_URL”', 'Value: hidden. It is a secret. You typed it.', 'It starts again.', 'No cost', 'Deploy “web”',
            'Destroy database “orders-old”', 'All its data goes with it.', '$10.00 less a month', '$5.00 more a month', 'The price list of DigitalOcean, 2026-12-30', 'The rules here: ask before making services.', 'Destroys “orders-old”', 'Its data is lost for good.']) expect(text).toContain(words);
        expect(html.match(/data-deploy-step=""/g)).toHaveLength(4);
        expect(html.match(/data-destroys="true"[^>]*text-\[var\(--danger\)\]/g)).toHaveLength(1);
    });

    it('it is an approval like the others: a notice that stays, from its agent', () => {
        expect(isApprovalToast(item())).toBe(true);
        expect(item()).toMatchObject({ agentId: 'a-atlas', agentName: 'atlas', workspaceId: 'ws-1' });
    });

    it('a window that knows no such card still reads all of it', () => {
        const all = (item().lines ?? []).map((line) => line.text).join('\n');
        for (const words of ['Make database “orders”', 'Destroy database “orders-old”. All its data goes with it. $10.00 less a month', '$5.00 more a month']) expect(all).toContain(words);
    });

    it('a price nobody knows is said, with the way to the provider\'s prices, and is no $0', () => {
        const text = renderToStaticMarkup(view(deck([step('deploy', { kind: 'app', name: 'web' }, open)]).item()));
        expect(markupText(text)).toContain('Price not known');
        expect(text).toContain('https://cloud.example/prices');
        expect(markupText(text)).not.toMatch(/[$]0|No cost/);
    });

    it('what only the person can do, what the provider said and why it came back are said', () => {
        const text = markupText(renderToStaticMarkup(view(deck(STEPS, { first: [{ what: 'Accept the terms', pageUrl: 'https://cloud.example/terms' }], trial: 'Two warnings.', said: 'It changed since you approved it.' }).item())));
        for (const words of ['Accept the terms', 'Two warnings.', 'It changed since you approved it.']) expect(text).toContain(words);
    });

    it.each<[string, ProviderStep[], Partial<DeployItem>, boolean, string]>([
        ['again', [STEPS[2]!], {}, true, 'atlas wants to deploy “web” again'], ['a first deploy', [STEPS[2]!], {}, false, 'atlas wants to deploy “web” for the first time'],
        ['destroying', [STEPS[3]!], {}, true, 'atlas wants to destroy “orders-old”'], ['a cleanup', [STEPS[3]!], { by: { kind: 'genie' }, cleans: 'i-0' }, true, 'Clean up after the failed deploy of “web”'],
        ['a cleanup after nobody knows what', [STEPS[3]!], { by: { kind: 'genie' }, cleans: 'i-0', unsure: true }, true, 'Clean up after the deploy of “web”'],
    ])('%s has its own title', (_what, steps, over, before, title) => { expect(deck(steps, over, before).item().title).toBe(title); });

    it('what the person planned, and what does not wait, is not on the Deck', () => {
        expect(deck(STEPS, { by: { kind: 'person' } }).made.items()).toEqual([]);
        expect(deck(STEPS, { state: 'running' }).made.items()).toEqual([]);
    });
});

it('a step has its price in short, and in words for who hears it; the sum says "a month"', () => {
    const html = renderToStaticMarkup(view(deck().item())), row = (at: number): string => html.split('data-deploy-step=""')[at]!;
    for (const [at, short, long] of [[1, '+ $15.00', '$15.00 more a month'], [4, '- $10.00', '$10.00 less a month']] as const) {
        expect(row(at)).toContain(`<span aria-hidden="true">${short}</span>`);
        expect(row(at)).toContain(`<span class="sr-only">${long}</span>`);
    }
    // What is the same in both is there once.
    expect(row(2).match(/No cost/g)).toHaveLength(1);
    expect(html).toMatch(/data-deploy-price=""[^>]*>[$]5[.]00 more a month</);
});

/** Seen in pictures: the names to type pushed Approve and Reject out of the notice, and three things scrolled inside each other. */
describe('in a notice, whose height is set', () => {
    const TWO = [...STEPS, step('destroy', { kind: 'database', name: 'a-second-one', providerId: 'db-10' }, costs('-10'), { loses: 'All its data goes with it.' })];
    const parts = (item: DeckItem, over: Parameters<typeof view>[1] = {}) => {
        const html = renderToStaticMarkup(view(item, { bounded: true, ...over })), at = html.indexOf('data-deploy-answer=""');
        return { html, scrolls: html.slice(0, at), stays: html.slice(at) };
    };

    it('nothing scrolls in it, the column does: its title, the steps and the names to type; the sum, what is lost and the answers always stay', () => {
        const { html, scrolls, stays } = parts(deck(TWO).item());
        expect(html).not.toMatch(/overflow-(y-)?(auto|scroll)/);
        expect(html).toMatch(/data-card-foot="" class="sticky bottom-0 /);
        expect([scrolls.match(/data-deploy-step=""/g)?.length, scrolls.match(/data-deploy-type="/g)?.length, markupText(scrolls).includes('atlas wants to change “web”')]).toEqual([5, 2, true]);
        expect(stays).not.toContain('data-deploy-type');
        expect(button(stays, 'approve') !== '' && button(stays, 'reject') !== '').toBe(true);
        for (const words of ['$5.00 less a month', 'Destroys “orders-old”, “a-second-one”', 'Type what is lost first']) expect(markupText(stays)).toContain(words);
    });

    it('what only the person can do first stands beside the answers, for Approve does nothing before it', () => {
        const { scrolls, stays } = parts(deck(TWO, { first: [{ what: 'Add a payment method', pageUrl: 'https://cloud.example/pay' }] }).item());
        expect([markupText(stays).includes('First: Add a payment method'), [...stays.matchAll(/href="([^"]*)"/g)].map((m) => m[1]), scrolls.includes('data-deploy-first')]).toEqual([true, ['https://cloud.example/pay'], false]);
    });

    it('a step that does not say whether data goes with it says that it may; its name is typed all the same', () => {
        const words = (data: { data?: boolean }, kind: 'app' | 'database' = 'app') => { const html = parts(deck([step('destroy', { kind, name: 'shop-old', providerId: 'x-1' }, costs('-10'), data)]).item()).html; return [/Its data is lost for good/.test(html), /It may hold data, which is lost for good/.test(html), html.includes('data-deploy-type="shop-old"')]; };
        expect([words({}), words({ data: true }), words({ data: false }), words({}, 'database')]).toEqual([[false, true, true], [true, false, true], [false, false, false], [true, false, true]]);
    });

    it('why Approve is off is said only while a name is missing', () => {
        const typed = { 'orders-old': 'orders-old', 'a-second-one': 'a-second-one' };
        expect(markupText(parts(deck(TWO).item(), { typed }).html)).not.toContain('Type what is lost first');
        expect(markupText(parts(deck([STEPS[0]!]).item()).html)).not.toContain('Type what is lost first');
    });

    it('a price that is in doubt stays beside the answers with its link; one that is not only says where it is from, above', () => {
        const doubt = parts(deck([step('deploy', { kind: 'app', name: 'web' }, costs('12', { asOf: '2026-10-16' }))]).item()), sure = parts(deck().item());
        expect(doubt.stays).toContain('href="https://cloud.example/prices"');
        expect(markupText(doubt.stays)).toContain('prices may be stale');
        expect([markupText(sure.scrolls).includes('The price list of DigitalOcean'), markupText(sure.stays).includes('The price list of DigitalOcean')]).toEqual([true, false]);
    });
});

it('on a phone all that is pressed or typed in is large enough for a finger', () => {
    const html = renderToStaticMarkup(view(deck().item(), { touch: true }));
    for (const own of ['[&amp;_button]:min-h-11', '[&amp;_a]:min-h-11', '[&amp;_input]:min-h-11']) expect(html).toContain(own);
    // CONTROL
    expect(renderToStaticMarkup(view(deck().item()))).not.toContain('min-h-11');
});

describe('Approve', () => {
    it('is off until the name of the data is typed exactly, and sends what was typed', () => {
        const { item } = deck(), sent: [readonly string[] | undefined, string][] = [];
        for (const typed of ['', 'orders', 'Orders-old']) expect(button(renderToStaticMarkup(view(item(), { typed: { 'orders-old': typed } })), 'approve')).toContain('disabled=""');
        const ready = { typed: { 'orders-old': 'orders-old' }, onAnswer: (i: DeckItem, option: string) => { sent.push([i.typed, option]); } };
        expect(button(renderToStaticMarkup(view(item(), ready)), 'approve')).not.toContain('disabled=""');
        expect(button(renderToStaticMarkup(view(item())), 'reject')).not.toContain('disabled=""');
        const find = (node: unknown): { props: { onClick(): void } } | null => {
            if (Array.isArray(node)) { for (const n of node) { const f = find(n); if (f) return f; } return null; }
            const props = (node as { props?: Record<string, unknown> } | null)?.props;
            return !props ? null : props['data-approval-option'] === 'approve' ? node as { props: { onClick(): void } } : find(props['children']);
        };
        find(DeployPlanCardView(view(item(), ready).props))!.props.onClick();
        expect(sent).toEqual([[['orders-old'], 'approve']]);
    });

    it('one that may only look gets no buttons', () => {
        expect(renderToStaticMarkup(view(deck().item(), { looking: true }))).not.toContain('data-approval-option');
    });

    it('of the plan nothing travels but its id and what was typed', () => {
        const item = { ...deck().item(), typed: ['orders-old'] };
        expect(deckActionForWire({ kind: 'deck.answer', item, optionId: 'approve' })).toEqual({ kind: 'deck.answer', item: { id: 'deploy_i-1', typed: ['orders-old'] }, optionId: 'approve' });
    });
});

describe('who answers', () => {
    it('CONTROL: the person approves with what was typed, or rejects', async () => {
        const d = deck();
        await d.press('approve', ['orders-old', 7]);
        await d.press('reject');
        expect(d.approve.mock.calls).toEqual([['i-1', { kind: 'person' }, ['orders-old'], false]]);
        expect(d.reject.mock.calls).toEqual([['i-1', { kind: 'person' }]]);
    });

    it('the host\'s no comes back in words', async () => {
        const d = deck();
        d.approve.mockReturnValue({ ok: false, reason: 'To approve, type the name' });
        await expect(d.press('approve')).rejects.toThrow('To approve, type the name');
    });

    it('a plan that is not waiting any more, or another answer, does nothing', async () => {
        const d = deck(), gone = deck(STEPS, { state: 'running' });
        await expect(d.press('allow')).rejects.toThrow();
        await expect(d.made.answer('deploy_i-2', 'approve', [])).rejects.toThrow('no longer waiting');
        await expect(gone.made.answer('deploy_i-1', 'approve', [])).rejects.toThrow('no longer waiting');
        expect([d.approve.mock.calls, gone.approve.mock.calls]).toEqual([[], []]);
    });

    it('nobody without full control approves', async () => {
        const f = await presentationFixture();
        try {
            const d = deck();
            Object.assign(f.service.ports, { deck: { ...f.service.ports.deck!, ...d.ports } });
            const act = (over: object) => f.act({ kind: 'deck.answer', item: d.item(), optionId: 'approve' }, { ...CALLER_A, ...over });
            for (const over of [{ isOwner: false, workspaceId: 'shared', origin: 'relay', connectionId: 'g1' }, { readonly: true, connectionId: 'g2' }, { isOwner: false, viewOnly: true, origin: 'relay', connectionId: 'g3' }]) await expect(act(over)).rejects.toThrow('only someone with full control');
            expect(d.approve).not.toHaveBeenCalled();
            await act({ origin: 'relay', connectionId: 'phone' });
            expect(d.approve).toHaveBeenCalledTimes(1);
        } finally { await f.close(); }
    });
});

describe('prices in words', () => {
    it.each<[StepPrice, string]>([
        [costs('15'), '$15.00 more a month'], [costs('-15'), '$15.00 less a month'], [costs('0'), 'No cost'], [costs('0', { how: 'rounded' }), 'About $0.00'], [costs('7', { how: 'estimate', usage: true }), 'About $7.00 more a month, plus use'],
        [costs(null, { usage: true }), 'By use'], [costs(null, { once: { amount: '5', currency: 'EUR' } }), '€5.00 once'], [open, 'Price not known'], [costs('not a number'), 'Price not known'],
    ])('a step: %j is "%s"', (price, words) => { expect(stepPriceWords(price)).toBe(words); });
    it.each<[StepPrice, string]>([
        [costs('15.15'), '+ $15.15'], [costs('-60.90'), '- $60.90'], [costs('0'), 'No cost'], [costs('0', { how: 'rounded' }), 'About $0.00'], [costs('7', { how: 'estimate', usage: true }), 'About + $7.00, plus use'],
        [costs(null, { usage: true }), 'By use'], [costs('15', { once: { amount: '5', currency: 'EUR' } }), '+ $15.00, €5.00 once'], [open, 'Price not known'], [costs('not a number'), 'Price not known'],
    ])('a step in short: %j is "%s"', (price, words) => { expect(stepPriceShort(price)).toBe(words); });
    it.each<[string, StepPrice[], string]>([
        ['more and less that are even', [costs('15'), costs('-15')], 'Nothing more a month'], ['one not known', [costs('15'), open], '$15.00 more a month, and 1 price not known'], ['none known', [costs('0'), open], 'Price not known'],
        ['two currencies', [costs('15'), costs('3', { monthly: { amount: '3', currency: 'EUR' } })], '$15.00 more a month, €3.00 more a month'], ['use alone', [costs(null, { usage: true })], 'Costs by use'],
    ])('all of it: %s', (_what, prices, words) => { expect(planPriceWords(prices)).toBe(words); });
});

describe('an answer on its way', () => {
    it.each([['approve', 'reject'], ['reject', 'approve']])('%s shows that it works, and neither takes a second press', (pressed, other) => {
        const at = (id: string, html: string): string => new RegExp(`<button[^>]*data-approval-option="${id}".*?</button>`).exec(html)![0], ready = { typed: { 'orders-old': 'orders-old' } };
        const html = renderToStaticMarkup(view(deck().item(), { ...ready, answering: pressed })), calm = renderToStaticMarkup(view(deck().item(), ready));
        expect([pressed, other].map((id) => [at(id, html).includes('animate-spin'), at(id, html).includes('disabled=""')])).toEqual([[true, true], [false, true]]);
        // CONTROL
        expect([pressed, other].map((id) => [at(id, calm).includes('animate-spin'), at(id, calm).includes('disabled=""')])).toEqual([[false, false], [false, false]]);
    });
});

describe('on the host', () => {
    it('starts with nothing connected, writes no file until there is something, and refuses in words', async () => {
        const home = mkdtempSync(join(tmpdir(), 'deploy-host-'));
        dirs.push(home);
        const host = deployHost({ home, adapters: [], fetch: async () => { throw new Error('nothing is asked here'); }, repos: async () => ({ ok: true, repos: [] }), agentId: () => null, tell: async () => undefined, log: () => undefined, keychain: { get: async () => ({ kind: 'missing' }), set: async () => ({ ok: true }), delete: async () => ({ ok: true }) } });
        expect([host.deck.items(), host.accounts.list(), existsSync(join(home, 'deploy'))]).toEqual([[], [], false]);
        expect(await host.runner.propose({ workspaceId: 'ws-1', targetId: 'none', want: { kind: 'deploy', commit: 'c' }, by: { kind: 'person' } })).toMatchObject({ kind: 'refused' });
        host.stop();
    });

    it('at start the folders of sign-ins that no account has are deleted, and none while the list of accounts cannot be read', async () => {
        const home = mkdtempSync(join(tmpdir(), 'deploy-host-')), folder = join(home, 'deploy', 'sign-ins', '11111111-1111-4111-8111-111111111111'), file = join(home, 'deploy', 'accounts.json');
        dirs.push(home);
        mkdirSync(folder, { recursive: true });
        const open = async (): Promise<void> => { const host = deployHost({ home, repos: async () => ({ ok: true, repos: [] }), adapters: [], fetch: async () => { throw new Error('nothing is asked here'); }, program: async () => null, agentId: () => null, tell: async () => undefined, log: () => undefined, keychain: { get: async () => ({ kind: 'missing' }), set: async () => ({ ok: true }), delete: async () => ({ ok: true }) } }); await host.swept; host.stop(); };
        writeFileSync(file, '{"accounts": [');
        await open();
        expect(existsSync(folder)).toBe(true);
        rmSync(file);
        await open();
        expect(existsSync(folder)).toBe(false);
    });
    it('offers no switch that nobody can take back', () => { expect(readFileSync('src/main/deploy-host.ts', 'utf8')).toContain('canStopManaging: ports.canStopManaging ?? false'); });

    it('the asking agent reads how it ended, step by step', () => {
        const item = ({ plan: { steps: [STEPS[0]!, STEPS[2]!] }, said: 'The build stopped.', steps: [{ state: 'done', reason: null }, { state: 'failed', reason: 'exit 1' }] } as unknown as DeployItem);
        const mail = endedMail(item, 'failed', 'web');
        expect(mail).toMatchObject({ subject: 'The deployment plan for web failed', level: 'failure' });
        expect(mail.text).toBe('The deployment plan for web failed.\nThe build stopped.\ncreate database orders: done\ndeploy app web: failed (exit 1)');
        expect(endedMail(item, 'rejected', 'web').text).toBe('The deployment plan for web was rejected by the person.');
    });
});
