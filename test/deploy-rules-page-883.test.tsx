// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Acted, DeployAct, DeployPage, PagePlace, PageRules, RulesOf } from '../src/core/deploy-page.js';
import { fromWords, looserWords, ownWith, ownWithout, ruleAt, ruleLayers, typedAmount } from '../src/core/deploy-rules-view.js';
import { DEEDS, LOOSER_WORDS, readOwnRules, sameRules, USUAL, type OwnRules } from '../src/core/deploy-rules.js';
import { DeployRules } from '../src/renderer/components/DeployRules.js';
import { OnlyLookProvider } from '../src/renderer/only-look.js';

/**
 * THE RULES PAGE (Tynn #883; pictures g1 to g3, picked by the owner, 2026-12-30). A rule that lets agents do more holds only after "Allow
 * it"; a switch shows what the host has and nothing else.
 */
const ENGINES = 'https://git.example/team/engines.git', SHOP = 'https://git.example/team/shop.git';
const WORKSPACE: RulesOf = { of: 'workspace' }, REPO: RulesOf = { of: 'repo', repo: ENGINES }, PLACE: RulesOf = { of: 'place', placeId: 'p-1' };
const placeOf = (over: Partial<PagePlace> = {}): PagePlace => ({ id: 'p-1', accountId: 'a-1', provider: 'render', name: 'pricing', environment: 'Production', repo: { name: 'engines', url: ENGINES, branch: 'main', folder: null }, made: true, managed: null, unmanaged: false, kind: null, working: false, ...over });
const rulesOf = (over: Partial<PageRules> = {}): PageRules => ({ workspace: {}, repos: {}, places: {}, ...over });
const pageOf = (over: Partial<DeployPage> = {}): DeployPage => ({
    places: [placeOf(), placeOf({ id: 'p-2', name: 'mail', repo: null })], accounts: [], plans: [], ended: [], providers: [], workspaces: [], connecting: null, problem: null,
    repos: [{ name: 'engines', url: ENGINES, branch: 'main' }, { name: 'shop', url: SHOP, branch: 'main' }, { name: 'notes', url: null, branch: null }], rules: rulesOf(), rulesWhy: null, rulesFound: null, reposProblem: null, ...over,
});

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; });
const flush = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };
const click = (el: Element | null | undefined) => act(async () => { if (!el) throw new Error('nothing to click'); (el as HTMLElement).click(); await flush(); });
const type = (el: Element | null, text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, text);
    el!.dispatchEvent(new Event('input', { bubbles: true })); await flush();
});
/** The first list: for what the rules are. */
const chooseFor = (value: string) => act(async () => {
    const select = host.querySelectorAll('select')[0]!;
    select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); await flush();
});

const CHANGED = 'These rules were changed somewhere else just now.';
/** A host that keeps what it is told, as the real one does: only when `was` is what it has, and the page comes back before the answer. `answer`: only when the test says so. */
function world(first: DeployPage, start: RulesOf, { slow = false, looking = false, no = null as string | null, kept = rulesOf() } = {}) {
    let page = first, answer: () => void = () => undefined;
    const draw = () => root.render(<OnlyLookProvider reason={looking ? 'This window only looks.' : null}><DeployRules page={page} start={start} act={onAct} /></OnlyLookProvider>);
    const keep = (what: DeployAct): Acted => {
        if (no !== null) return { ok: false, reason: no };
        if (what.do === 'rules-again') page = { ...page, rules: kept, rulesWhy: null, rulesFound: null };
        if (what.do === 'rules' && page.rules) {
            expect(readOwnRules(what.own)).not.toBeNull();
            const { for: of, was, own } = what, { rules } = page;
            if (!sameRules(was, (of.of === 'workspace' ? rules.workspace : of.of === 'repo' ? rules.repos[of.repo] : rules.places[of.placeId]) ?? {})) { draw(); return { ok: false, reason: CHANGED }; }
            page = { ...page, rules: of.of === 'workspace' ? { ...rules, workspace: own } : of.of === 'repo' ? { ...rules, repos: { ...rules.repos, [of.repo]: own } } : { ...rules, places: { ...rules.places, [of.placeId]: own } } };
        }
        draw();
        return { ok: true };
    };
    const onAct = vi.fn((what: DeployAct): Promise<Acted> => (slow ? new Promise((ok) => { answer = () => ok(keep(what)); }) : Promise.resolve(keep(what))));
    act(draw);
    return { onAct, /** `was` is the host's to judge, above. */
        sent: () => onAct.mock.calls.map(([what]) => { if (what.do !== 'rules') return what; const { was: _was, ...rest } = what; return rest; }), elsewhere: (rules: PageRules) => { page = { ...page, rules }; }, answer: () => act(async () => { answer(); await flush(); }), show: (next: DeployPage) => act(() => { page = next; draw(); }) };
}
const row = (rule: string) => host.querySelector(`[data-rule="${rule}"]`)!;
const option = (rule: string, label: string) => [...row(rule).querySelectorAll('[role="radio"]')].find((one) => one.textContent === label);
const shown = (rule: string) => [...row(rule).querySelectorAll('[role="radio"]')].filter((one) => one.getAttribute('aria-checked') === 'true').map((one) => one.textContent).join();
const from = (rule: string) => row(rule).querySelector('[data-rule-from]')?.textContent ?? null;
const button = (action: string, within: Element = host) => within.querySelector(`[data-action="${action}"]`);

describe('what holds, and where it is from', () => {
    const page = pageOf({ rules: rulesOf({ workspace: { deeds: { destroy: 'never' }, over: { amount: { amount: '5', currency: 'EUR' }, then: 'ask' } }, repos: { [ENGINES]: { deeds: { first: 'never', make: 'alone' } } }, places: { 'p-1': { deeds: { make: 'ask' } } } }) });
    it('the closest one set, with what the wider one says', () => {
        const at = ruleLayers(page, PLACE)!;
        const say = (rule: 'make' | 'first' | 'destroy' | 'again' | 'over') => { const holds = ruleAt(at, rule); return [holds.now, holds.here, fromWords(at, holds)]; };
        expect(say('make')).toEqual(['ask', true, 'Set here, engines says Alone']);
        expect(say('first')).toEqual(['never', false, 'From engines']);
        expect(say('destroy')).toEqual(['never', false, 'From the workspace']);
        expect(say('again')).toEqual(['ask', false, 'From the workspace']);
        expect(say('over')).toEqual([{ amount: { amount: '5', currency: 'EUR' }, then: 'ask' }, false, 'From the workspace']);
        expect(fromWords(ruleLayers(page, WORKSPACE)!, ruleAt(ruleLayers(page, WORKSPACE)!, 'destroy'))).toBeNull();
    });
    it('with nothing set, everything asks', () => {
        const at = ruleLayers(pageOf(), WORKSPACE)!;
        for (const deed of DEEDS) expect([deed, ruleAt(at, deed).now]).toEqual([deed, 'ask']);
        expect([ruleAt(at, 'notKnown').now, ruleAt(at, 'over').now]).toEqual(['ask', USUAL.over]);
    });
    it('a place without a repository has only the workspace over it', () => { expect(ruleLayers(page, { of: 'place', placeId: 'p-2' })!.map(({ of }) => of)).toEqual(['workspace', 'place']); });
    it('its own rules keep what was not pressed', () => {
        const own: OwnRules = { deeds: { first: 'never', make: 'alone' }, notKnown: 'never' };
        expect(ownWith(own, 'make', 'ask')).toEqual({ deeds: { first: 'never', make: 'ask' }, notKnown: 'never' });
        expect(ownWithout(own, 'make')).toEqual({ deeds: { first: 'never' }, notKnown: 'never' });
        expect(ownWithout(ownWithout({ deeds: { make: 'ask' }, notKnown: 'ask' }, 'make'), 'notKnown')).toEqual({});
    });
});

describe('what lets agents do more', () => {
    const over = (amount: string, then: 'alone' | 'ask' | 'never' = 'ask', currency = 'USD') => ({ amount: { amount, currency }, then });
    it('a looser rule has words, a stricter one none', () => {
        expect(looserWords('make', 'ask', 'alone')).toBe(LOOSER_WORDS.make);
        expect(looserWords('destroy', 'never', 'ask')).toContain('Agents can then ask you');
        for (const [was, to] of [['alone', 'ask'], ['ask', 'never'], ['alone', 'never'], ['ask', 'ask']] as const) expect(looserWords('make', was, to)).toBeNull();
    });
    it('a higher amount, and another currency, do too', () => {
        expect(looserWords('over', over('5'), over('25'))).toContain('$25.00');
        expect(looserWords('over', over('5'), over('25'))).toContain('Several plans together');
        expect(looserWords('over', over('5'), over('5', 'ask', 'EUR'))).toContain('€5.00');
        expect(looserWords('over', over('25'), over('5'))).toBeNull();
        expect(looserWords('over', over('5'), over('5.00'))).toBeNull();
        expect(looserWords('over', over('5'), over('1', 'alone'))).toBe(LOOSER_WORDS.over);
        expect(looserWords('over', over('5', 'alone'), over('9', 'ask'))).toBeNull();
        expect(looserWords('over', over('5', 'never'), over('9', 'ask'))).toMatch(/[$]9[.]00.*Agents can then ask you/);
    });
    it('only an amount is an amount', () => {
        expect(typedAmount(' 25.50 ', 'eur')).toEqual({ amount: '25.50', currency: 'EUR' });
        for (const [amount, currency] of [['', 'USD'], ['-5', 'USD'], ['1e9', 'USD'], ['5,50', 'USD'], ['.5', 'USD'], ['5', 'US'], ['5', '$']] as const) expect(typedAmount(amount, currency)).toBeNull();
    });
});

describe('the page', () => {
    it('begins at Ask me for everything, Destroy too, and what Genie cleans up has no Never', () => {
        world(pageOf(), WORKSPACE);
        const rules = [...host.querySelectorAll('[data-rule]')].map((one) => one.getAttribute('data-rule')!);
        expect(rules).toEqual(['again', 'back', 'first', 'make', 'change', 'set', 'destroy', 'over', 'notKnown', 'tidy']);
        expect(rules.map(shown)).toEqual(rules.map(() => 'Ask me'));
        expect([option('destroy', 'Alone'), !!option('destroy', 'Never')]).toEqual([undefined, true]);
        expect([option('tidy', 'Never'), !!option('over', 'Never'), !!option('notKnown', 'Never')]).toEqual([undefined, true, true]);
    });

    it('a looser rule is not sent before it is allowed, and the switch still shows what holds', async () => {
        const w = world(pageOf({ rules: rulesOf({ workspace: { deeds: { make: 'never' } } }) }), WORKSPACE);
        await click(option('make', 'Alone'));
        expect([w.sent(), shown('make'), from('make')]).toEqual([[], 'Never', 'Still Never, until you allow it']);
        expect(row('make').textContent).toContain(LOOSER_WORDS.make);
        expect(button('rule-leave')!.textContent).toBe('Leave it at Never');
        await click(button('rule-leave'));
        expect([w.sent(), button('rule-allow'), shown('make')]).toEqual([[], null, 'Never']);
        await click(option('make', 'Alone')); await click(button('rule-allow'));
        expect(w.sent()).toEqual([{ do: 'rules', for: WORKSPACE, own: { deeds: { make: 'alone' } } }]);
        expect([shown('make'), button('rule-allow')]).toEqual(['Alone', null]);
    });

    it('a stricter rule holds at once', async () => {
        const w = world(pageOf(), REPO);
        await click(option('first', 'Never'));
        expect([w.sent(), button('rule-allow'), shown('first'), from('first')]).toEqual([[{ do: 'rules', for: REPO, own: { deeds: { first: 'never' } } }], null, 'Never', 'Set here, the workspace says Ask me']);
    });

    it('while it saves, its row says so, nothing moves, and no second press is taken', async () => {
        const w = world(pageOf(), WORKSPACE, { slow: true });
        await click(option('make', 'Never'));
        expect([shown('make'), row('make').hasAttribute('data-saving'), row('back').hasAttribute('data-saving'), row('make').querySelector('[role="radiogroup"]')!.getAttribute('aria-busy')]).toEqual(['Ask me', true, false, 'true']);
        await click(option('back', 'Never'));
        expect(w.sent()).toHaveLength(1);
        await w.answer();
        expect([shown('make'), row('make').hasAttribute('data-saving')]).toEqual(['Never', false]);
    });

    it('two presses before it is drawn again are one', async () => {
        const w = world(pageOf(), WORKSPACE, { slow: true });
        await act(async () => { (option('make', 'Never') as HTMLElement).click(); (option('back', 'Never') as HTMLElement).click(); await flush(); });
        expect(w.sent()).toEqual([{ do: 'rules', for: WORKSPACE, own: { deeds: { make: 'never' } } }]);
        await w.answer();
    });

    it('a refused save says why, and the switch shows what holds', async () => {
        world(pageOf(), WORKSPACE, { no: 'The disk is full.' });
        await click(option('make', 'Never'));
        expect([shown('make'), row('make').querySelector('[data-rule-refused]')?.textContent]).toEqual(['Ask me', 'Not saved. The disk is full.']);
    });

    it('changed somewhere else meanwhile: nothing is set, it says so, and shows what holds now', async () => {
        const w = world(pageOf(), WORKSPACE);
        w.elsewhere(rulesOf({ workspace: { deeds: { destroy: 'never' } } }));
        await click(option('make', 'Never'));
        expect([shown('make'), shown('destroy'), row('make').querySelector('[data-rule-refused]')?.textContent]).toEqual(['Ask me', 'Never', `Not saved. ${CHANGED}`]);
        await click(option('make', 'Never'));
        expect([shown('make'), shown('destroy')]).toEqual(['Never', 'Never']);
    });

    it('what was changed elsewhere and is shown since is kept by "Allow it"', async () => {
        const w = world(pageOf(), WORKSPACE);
        await click(option('make', 'Alone'));
        w.show(pageOf({ rules: rulesOf({ workspace: { deeds: { destroy: 'never' } } }) }));
        await click(button('rule-allow'));
        expect(w.sent()).toEqual([{ do: 'rules', for: WORKSPACE, own: { deeds: { destroy: 'never', make: 'alone' } } }]);
        expect([shown('make'), shown('destroy')]).toEqual(['Alone', 'Never']);
    });

    it('a host that does not answer is a refusal, not a save', async () => {
        const w = world(pageOf(), WORKSPACE);
        w.onAct.mockRejectedValueOnce(new Error('gone'));
        await click(option('make', 'Never'));
        expect([shown('make'), row('make').querySelector('[data-rule-refused]')?.textContent]).toEqual(['Ask me', expect.stringContaining('did not answer')]);
        await click(option('make', 'Never'));
        expect(shown('make')).toBe('Never');
    });

    it('the wider rule again: at once when it is stricter, after a yes when it is looser', async () => {
        const w = world(pageOf({ rules: rulesOf({ repos: { [ENGINES]: { deeds: { make: 'alone', first: 'never' } } } }) }), REPO);
        await click(button('rule-wider', row('make')));
        expect([w.sent().at(-1), shown('make'), button('rule-wider', row('make'))]).toEqual([{ do: 'rules', for: REPO, own: { deeds: { first: 'never' } } }, 'Ask me', null]);
        await click(button('rule-wider', row('first')));
        expect([w.sent().length, shown('first')]).toEqual([1, 'Never']);
        await click(button('rule-allow'));
        expect([w.sent().at(-1), shown('first')]).toEqual([{ do: 'rules', for: REPO, own: {} }, 'Ask me']);
    });

    it('a higher amount waits for a yes, a lower one does not, and what is no amount is not taken', async () => {
        const w = world(pageOf(), WORKSPACE), amount = () => row('over').querySelector('input[aria-label="Amount"]') as HTMLInputElement;
        await type(amount(), '25,5');
        expect([(button('rule-amount') as HTMLButtonElement).disabled, !!row('over').querySelector('[data-amount-wrong]')]).toEqual([true, true]);
        await type(amount(), '25'); await click(button('rule-amount'));
        expect([w.sent(), row('over').textContent!.includes('$25.00')]).toEqual([[], true]);
        await click(button('rule-allow'));
        expect(w.sent()).toEqual([{ do: 'rules', for: WORKSPACE, own: { over: { amount: { amount: '25', currency: 'USD' }, then: 'ask' } } }]);
        await type(amount(), '10'); await click(button('rule-amount'));
        expect([w.sent().at(-1), button('rule-allow'), amount().value]).toEqual([{ do: 'rules', for: WORKSPACE, own: { over: { amount: { amount: '10', currency: 'USD' }, then: 'ask' } } }, null, '10']);
    });

    it('another place: what waited for a yes is gone', async () => {
        const w = world(pageOf({ rules: rulesOf({ places: { 'p-1': { deeds: { back: 'never' } } } }) }), WORKSPACE);
        await click(option('make', 'Alone'));
        expect(button('rule-allow')).not.toBeNull();
        await click(button('open-own-rules'));
        expect([button('rule-allow'), from('back'), w.sent()]).toEqual([null, 'Set here, the workspace says Ask me', []]);
        await chooseFor(`repo:${ENGINES}`);
        expect(from('back')).toBe('From the workspace');
    });

    it('the place goes away while a looser rule waits for a yes: the workspace, shown then, is not asked the same', async () => {
        const w = world(pageOf(), PLACE);
        await click(option('make', 'Alone'));
        expect(button('rule-allow')).not.toBeNull();
        w.show(pageOf({ places: [placeOf({ id: 'p-2', name: 'mail', repo: null })] }));
        expect([host.querySelectorAll('select')[0]!.selectedOptions[0]!.textContent, button('rule-allow'), shown('make'), w.sent()]).toEqual(['The whole workspace', null, 'Ask me', []]);
    });

    it('a repository without an address has no rules of its own to set', () => {
        world(pageOf(), WORKSPACE);
        expect([...host.querySelectorAll('select')[0]!.querySelectorAll('option')].map((one) => one.textContent)).toEqual(['The whole workspace', 'engines', 'shop', 'mail, Production']);
    });

    it('says when a price nobody knows still holds back what agents may do alone', () => {
        world(pageOf({ rules: rulesOf({ workspace: { deeds: { again: 'alone' } } }) }), WORKSPACE);
        expect(host.querySelector('[data-rules-stricter]')!.textContent).toBe('The stricter rule holds. So “Deploy again” still waits for you while its price is not known.');
    });

    it('rules that cannot be read: it says so, and offers no change', () => {
        world(pageOf({ rules: null, rulesWhy: 'file' }), WORKSPACE);
        expect([host.querySelector('[data-rules-unread]')!.textContent, host.querySelectorAll('[role="radio"], select, input').length]).toEqual([expect.stringContaining('agents ask you for everything'), 0]);
    });

    it('a window that only looks reads them, and has nothing to press', () => {
        world(pageOf({ places: [placeOf({ managed: { since: Date.UTC(2026, 11, 5, 12), by: 'you' } })], rules: rulesOf({ places: { 'p-1': { deeds: { destroy: 'never' } } } }) }), PLACE, { looking: true });
        expect([row('destroy').textContent!.includes('Never'), host.querySelectorAll('[role="radio"], input, [data-action="rule-wider"], [data-action="stop-managing"]').length]).toEqual([true, 0]);
    });
});

describe('rules that Genie cannot tell the person set', () => {
    const FOUND = rulesOf({ workspace: { deeds: { make: 'alone', back: 'never' } }, places: { 'p-1': { over: { amount: { amount: '500', currency: 'USD' }, then: 'ask' } } } }), KEPT = rulesOf({ workspace: { deeds: { back: 'never' } } });
    const doubted = pageOf({ rules: null, rulesWhy: 'elsewhere', rulesFound: FOUND });
    const again = () => [...host.querySelectorAll('[data-rule-again]')];

    it('says that none of them counts, with one button, and offers no change', () => {
        world(doubted, WORKSPACE);
        expect([host.querySelector('[data-rules-doubted]')!.textContent, host.querySelector('[data-rules-unread]'), host.querySelectorAll('button').length, host.querySelectorAll('[role="radio"], select, input').length]).toEqual([expect.stringContaining('agents ask you for everything'), null, 1, 0]);
    });
    it('gone through: each that lets agents do more is asked for again, with what can happen; until then it holds nothing', async () => {
        const w = world(doubted, WORKSPACE, { kept: KEPT });
        await click(button('rules-again'));
        expect(w.sent()).toEqual([{ do: 'rules-again' }]);
        expect(again().map((one) => one.textContent)).toEqual([expect.stringContaining(LOOSER_WORDS.make), expect.stringContaining('$500.00')]);
        expect([again()[0]!.textContent!.includes('The whole workspace'), again()[1]!.textContent!.includes('engines: pricing, Production'), shown('make'), shown('back')]).toEqual([true, true, 'Ask me', 'Never']);
        await click(button('again-allow', again()[0]));
        expect([w.sent().at(-1), shown('make'), again().length]).toEqual([{ do: 'rules', for: WORKSPACE, own: { deeds: { back: 'never', make: 'alone' } } }, 'Alone', 1]);
        await click(button('again-leave', again()[0]));
        expect([w.sent().length, again().length, host.querySelector('[data-rules-again]')]).toEqual([2, 0, null]);
    });
    it('Genie ended while it saved one: it says that, and not that somebody else set them', () => {
        world(pageOf({ rules: null, rulesWhy: 'stopped', rulesFound: FOUND }), WORKSPACE);
        expect(host.querySelector('[data-rules-doubted]')!.textContent).toMatch(/^Genie ended while it was saving.*agents ask you for everything/);
    });
    it('the keychain does not answer: it says so, and offers nothing', () => {
        world(pageOf({ rules: null, rulesWhy: 'keychain' }), WORKSPACE);
        expect([host.querySelector('[data-rules-unread]')!.textContent, host.querySelectorAll('button, [role="radio"], select, input').length]).toEqual([expect.stringMatching(/keychain does not answer.*agents ask you for everything/), 0]);
    });
    it('one that was refused stays, and says why', async () => {
        const w = world(doubted, WORKSPACE, { kept: KEPT });
        await click(button('rules-again'));
        w.elsewhere({ ...KEPT, workspace: { deeds: { back: 'never', first: 'never' } } });
        await click(button('again-allow', again()[0]));
        expect([again().length, again()[0]!.querySelector('[role="alert"]')!.textContent]).toEqual([2, `Not saved. ${CHANGED}`]);
    });
    it('that could not be gone through says why, and nothing is offered', async () => {
        world(doubted, WORKSPACE, { no: 'The keychain is locked.' });
        await click(button('rules-again'));
        expect([host.querySelector('p[role="alert"]')!.textContent, again().length]).toEqual(['Not saved. The keychain is locked.', 0]);
    });
    it('a window that only looks has nothing to press', () => { world(doubted, WORKSPACE, { looking: true }); expect(host.querySelectorAll('button').length).toBe(0); });
});

describe('a service that was there before Genie', () => {
    it('managed: since when, by whom, and the way to stop', async () => {
        const w = world(pageOf({ places: [placeOf({ managed: { since: Date.UTC(2026, 11, 5, 12), by: 'you' } })] }), PLACE);
        expect(host.querySelector('[data-managed="yes"]')!.textContent).toContain(`Managed since ${new Date(2026, 11, 5).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}, by you`);
        await click(button('stop-managing'));
        expect(w.sent()).toEqual([{ do: 'stop-managing', placeId: 'p-1' }]);
    });
    it('a refused stop says why at the button', async () => {
        world(pageOf({ places: [placeOf({ managed: { since: 1, by: 'you' } })] }), PLACE, { no: 'It is being deployed.' });
        await click(button('stop-managing'));
        expect(host.querySelector('[data-managed] [data-rule-refused]')!.textContent).toBe('Not saved. It is being deployed.');
    });
    it('not managed: each change asks, whatever the rules say', () => {
        world(pageOf({ places: [placeOf({ unmanaged: true })] }), PLACE);
        expect([host.querySelector('[data-managed="no"]')!.textContent, button('stop-managing')]).toEqual([expect.stringContaining('Each change asks you'), null]);
    });
    it('one that Genie made says nothing of it', () => { world(pageOf(), PLACE); expect(host.querySelector('[data-managed]')).toBeNull(); });
});
