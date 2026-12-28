// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rulesFor, workflowLines, type CouncilAction, type CouncilAnswer, type CouncilCard, type CouncilsView, type MemberFace } from '../src/core/council-page.js';
import type { CouncilsBridge } from '../src/renderer/bridge.js';
import { CouncilsSurface } from '../src/renderer/components/CouncilsPage.js';
import { MobileCouncils } from '../src/renderer/components/MobileShell.js';

/**
 * A MEMBER'S VOTE WEIGHT, ON THE COUNCIL'S OWN PAGE (the owner, 2026-12-23: "I should be able to control vote weight but I have
 * no UX for that"). It was behind an unnamed gear, in a box without a name. Each member is a row that says it, also when it is
 * 1; the owner changes it there, and what came of it is on that row.
 */
const member = (id: string, over: Partial<MemberFace> = {}): MemberFace => ({ id: `agent_${id}`, name: id, provider: 'claude', here: true, weight: 1, own: false, steward: false, suspended: null, blocks: null, waiting: [], ...over });
const workflow = (preset: 'consent' | 'unanimous') => {
    const { escalate_to: _e, after: _a, ...rules } = rulesFor({ preset, start: 'owner_gate', project: 'ui', kind: 'convention' }, 'person-1')!.workflow;
    return { version: 1, rules, lines: workflowLines(rulesFor({ preset, start: 'owner_gate', project: 'ui', kind: 'convention' }, 'person-1')!.workflow) };
};
const card = (over: Partial<CouncilCard> = {}, preset: 'consent' | 'unanimous' = 'consent'): CouncilCard => ({
    id: 'c1', slug: 'ui-kit', name: 'UI kit', domain: 'How the kit looks', subjects: ['style'], members: [member('atlas'), member('birch', { weight: 10, own: true }), member('cedar', { weight: 0, own: true })], proposals: [], earlier: 0, cannot: null,
    settings: { cannot: null, version: 1, charter: { default_weight: 1, default_silence_policy: 'escalate', ballot_visibility: 'members' }, lines: [], workflows: [workflow(preset)] }, ...over,
});
const all = (council: CouncilCard): CouncilsView => ({ stopped: null, cannot: null, councils: [council], agents: [], projects: ['ui'] });

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

/** A host that takes a weight as the real one does: what it has is what the next read answers. */
function served(council = card()) {
    const now = { view: all(council), answer: { ok: true } as CouncilAnswer, wait: null as Promise<void> | null }, sent: CouncilAction[] = [];
    let changed: () => void = () => {};
    const set = (id: string, weight: number) => { now.view = all({ ...now.view.councils[0]!, members: now.view.councils[0]!.members.map((m) => (m.id === id ? { ...m, weight, own: true } : m)) }); };
    const bridge: CouncilsBridge = {
        overview: async () => now.view, proposal: async () => null,
        act: async (action) => { sent.push(action); await now.wait; if (now.answer.ok && action.kind === 'set-weight') set(action.member, action.weight); return now.answer; },
        subscribe: (listener) => { changed = listener; queueMicrotask(listener); return () => {}; },
    };
    return { now, sent, bridge, set, tell: () => act(async () => { changed(); }) };
}
const show = (s: ReturnType<typeof served>, ref: string | null = null, phone = false) => act(async () => {
    const props = { bridge: s.bridge, council: 'ui-kit', proposal: ref, onNavigate: () => {} };
    root.render(phone ? <MobileCouncils {...props} onLeave={() => {}} /> : <CouncilsSurface {...props} />);
});
const at = <T extends HTMLElement = HTMLButtonElement>(selector: string): T => { const el = host.querySelector<T>(selector); if (!el) throw new Error(`${selector} is not on the page: ${host.textContent}`); return el; };
const has = (selector: string) => host.querySelector(selector) !== null;
const row = (id: string) => `[data-council-member="agent_${id}"]`;
const box = (id: string) => at<HTMLInputElement>(`${row(id)} input`);
const press = (selector: string) => act(async () => { at(selector).click(); });
const type = (id: string, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box(id), value);
    box(id).dispatchEvent(new Event('input', { bubbles: true }));
});

describe('a member’s vote weight, on the council’s page', () => {
    it('each member is a row of a list that says "Vote weight" and its number, also when it is 1 or 0', async () => {
        await show(served());
        expect([...host.querySelectorAll('ul > [data-council-member]')].map((r) => r.getAttribute('data-council-member'))).toEqual(['agent_atlas', 'agent_birch', 'agent_cedar']);
        for (const [id, weight] of [['atlas', '1'], ['birch', '10'], ['cedar', '0']] as const) {
            expect(at(row(id)).textContent, id).toContain('Vote weight');
            expect(box(id).value, id).toBe(weight);
            expect(box(id).getAttribute('aria-label'), id).toBe(`Vote weight of ${id}`);
        }
        expect(host.textContent).not.toContain('×');
    });

    it('the owner changes it there: Save comes with a new number, works while it is sent, and the row says it is saved', async () => {
        const s = served();
        await show(s);
        expect(has('[data-council-weigh]')).toBe(false);
        await type('birch', '5');
        expect(host.querySelectorAll('[data-council-weigh]')).toHaveLength(1);
        let go: () => void = () => {};
        s.now.wait = new Promise((done) => { go = done; });
        await press('[data-council-weigh="agent_birch"]');
        expect(at('[data-council-weigh="agent_birch"]').disabled).toBe(true);
        expect(has(`${row('birch')} [data-council-weighed]`)).toBe(false);
        await act(async () => { go(); });
        expect(s.sent).toEqual([{ kind: 'set-weight', council: 'c1', member: 'agent_birch', was: 10, weight: 5 }]);
        expect(box('birch').value).toBe('5');
        expect(at(`${row('birch')} [data-council-weighed]`).textContent).toBe('Saved');
        expect(host.querySelectorAll('[data-council-weighed]')).toHaveLength(1);
        expect(has('[data-council-weigh]')).toBe(false);
        await type('birch', '6');
        expect(has('[data-council-weighed]')).toBe(false);
    });

    it('a refusal is said on that row, and nowhere twice', async () => {
        const s = served();
        s.now.answer = { ok: false, reason: 'The weights have changed since you opened this.' };
        await show(s);
        await type('birch', '5');
        await press('[data-council-weigh="agent_birch"]');
        expect(at(`${row('birch')} [data-council-weight-refused]`).textContent).toContain('have changed since');
        expect(host.textContent!.split('have changed since')).toHaveLength(2);
        expect(has('[data-council-weighed]')).toBe(false);
    });

    it('another refusal is still said at the top, on no row', async () => {
        const s = served();
        s.now.answer = { ok: false, reason: 'atlas is not a member any more.' };
        await show(s);
        await press('[data-council-steward="agent_atlas"]');
        expect(s.sent).toEqual([{ kind: 'set-steward', council: 'c1', member: 'agent_atlas' }]);
        expect(at('[data-council-says="refused"]').textContent).toContain('not a member any more');
        expect(has('[data-council-weight-refused]')).toBe(false);
    });

    it('what is not a whole number from 0 cannot be saved, and the row says what it takes', async () => {
        const s = served();
        await show(s);
        for (const wrong of ['-1', '1.5', 'x', '']) {
            await type('birch', wrong);
            expect(at('[data-council-weigh="agent_birch"]').disabled, wrong).toBe(true);
            expect(at(row('birch')).textContent, wrong).toContain('A whole number from 0');
        }
        await type('birch', '0');
        expect(at('[data-council-weigh="agent_birch"]').disabled).toBe(false);
        expect(at(row('birch')).textContent).not.toContain('A whole number from 0');
        expect(s.sent).toEqual([]);
    });

    it('changed elsewhere meanwhile: the row shows what it is now, not what was typed over the old one', async () => {
        const s = served();
        await show(s);
        await type('birch', '5');
        s.set('agent_birch', 7);
        await s.tell();
        expect(box('birch').value).toBe('7');
        expect(has('[data-council-weigh]')).toBe(false);
    });

    it('says what a weight does, what 0 means, and that an open vote keeps its weights', async () => {
        await show(served());
        const said = at('[data-council-weights-help]').textContent!;
        for (const part of ['as many times as its weight', 'With 0 it adds nothing', 'A vote that is open keeps its weights']) expect(said).toContain(part);
        expect(said).not.toContain('every member must approve');
    });

    it('where every member must approve, it says that each counts the same there', async () => {
        await show(served(card({}, 'unanimous')));
        expect(at('[data-council-weights-help]').textContent).toContain('Where every member must approve, each counts the same.');
    });

    it('SOMEBODY WHO DOES NOT OWN IT sees the numbers and no controls', async () => {
        await show(served(card({ cannot: 'Only its owner decides.', members: [member('atlas', { steward: true }), member('birch', { weight: 10, own: true })] })));
        expect([at(row('atlas')).textContent, at(row('birch')).textContent]).toEqual(['atlasStewardVote weight 1', 'birchVote weight 10']);
        expect(has('[data-council-member] input') || has('[data-council-member] button')).toBe(false);
    });

    it('Settings is a button with its word, and the members are not there a second time', async () => {
        await show(served());
        expect(at('[data-council-settings]').textContent).toBe('Settings');
        await show(served(), 'settings');
        expect(at('[data-council-part="charter"]').textContent).toContain('Its own rules');
        expect(has('[data-council-member]') || has('[data-council-part="members"]')).toBe(false);
    });

    it('is the same on a phone', async () => {
        const s = served();
        await show(s, null, true);
        await type('atlas', '3');
        await press('[data-council-weigh="agent_atlas"]');
        expect(s.sent).toEqual([{ kind: 'set-weight', council: 'c1', member: 'agent_atlas', was: 1, weight: 3 }]);
        expect(at(`${row('atlas')} [data-council-weighed]`).textContent).toBe('Saved');
    });
});
