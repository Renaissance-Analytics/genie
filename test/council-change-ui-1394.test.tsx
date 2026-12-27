// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { councilChangeItem, type ChangeItemInput, type CouncilChange, type CouncilNow } from '../src/core/council-change.js';
import type { CouncilsView } from '../src/core/council-page.js';
import type { DeckItem } from '../src/core/deck.js';
import type { CouncilsBridge } from '../src/renderer/bridge.js';
import { ApprovalCard } from '../src/renderer/components/ApprovalCard.js';
import { CouncilsSurface } from '../src/renderer/components/CouncilsPage.js';

/** THE CARD OF A CHANGE OF A COUNCIL'S MEMBERS, DRAWN AND PRESSED (Tynn #1394): nothing is approved before each change was on screen. */
const WHO = ['atlas', 'birch', 'cedar', 'delta', 'elm', 'fir', 'gum', 'hazel', 'iris', 'jade', 'koa', 'lark'];
const NOW: CouncilNow = {
    id: 'c1', slug: 'ui-kit', name: 'UI kit', subjects: ['style'], steward: null, defaultWeight: 1, named: {}, members: WHO.slice(0, 2).map((n) => ({ id: `agent_${n}`, weight: null, subjects: { ui: ['style'] } })),
    workflows: [{ project: 'ui', kind: 'convention', decision_method: 'consent', blocking_threshold: 1, quorum: 'none', initiation: 'all_members' }],
};
const change = (adds: number): CouncilChange => ({ council: 'c1', name: 'UI kit', why: 'They write it too.', remove: [], change: [], add: WHO.slice(2, 2 + adds).map((n) => ({ id: `agent_${n}`, name: n, weight: null, subjects: { ui: ['style'] } })) });
const item = (adds: number, over: Partial<ChangeItemInput> = {}): DeckItem => councilChangeItem({
    id: 'r1', change: change(adds), asker: { id: 'agent_atlas', name: 'atlas' }, face: (id) => ({ name: id.slice('agent_'.length), workspace: 'ui' }), now: NOW, open: [], stuck: [], flagged: false, held: null, making: false, cannot: null, at: 1, ...over,
});

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const draw = (node: ReactNode) => act(async () => { root.render(node); });
const at = (selector: string): HTMLButtonElement => { const el = host.querySelector<HTMLButtonElement>(selector); if (!el) throw new Error(`${selector} is not on the page: ${host.textContent}`); return el; };
const press = (selector: string) => act(async () => { at(selector).click(); });
const APPROVE = '[data-approval-option="approve"]', ALL = '[data-approval-show-all]';
const shownChanges = () => [...host.querySelectorAll('[data-approval-lines] p')].filter((p) => p.textContent!.startsWith('Add:')).length;
const card = (i: DeckItem, sent: string[][] = []) => <ApprovalCard compact approval={{ question: i.title, options: i.answer.kind === 'inline' ? i.answer.options : [], why: i.why ?? null }} lines={i.lines} answering={null} onAnswer={(id, note) => { sent.push([id, note]); }} />;

describe('the card', () => {
    it.each([1, 5])('with %i changes all of them are there at once, and it can be approved', async (n) => {
        const sent: string[][] = [];
        await draw(card(item(n), sent));
        expect(shownChanges()).toBe(n);
        expect(host.querySelector('[data-approval-unseen]')).toBeNull();
        await press(APPROVE);
        expect(sent).toEqual([['approve', '']]);
    });

    it('WITH MORE, the card says how many are not shown, and Approve waits until they were; Don’t change does not', async () => {
        const sent: string[][] = [];
        await draw(card(item(10), sent));
        expect(shownChanges()).toBe(5);
        expect(at('[data-approval-unseen]').textContent).toBe('5 changes are not shown yet');
        expect(at(ALL).textContent).toBe('Show all 10 changes');
        expect(at(APPROVE).disabled).toBe(true);
        expect(at('[data-approval-option="decline"]').disabled).toBe(false);
        await press(APPROVE);
        expect(sent).toEqual([]);
        await press(ALL);
        expect(shownChanges()).toBe(10);
        expect(at(APPROVE).disabled).toBe(false);
        // Folded again they have been seen, and it still says that they are not all here.
        await press(ALL);
        expect(host.textContent).toContain('5 changes are not shown');
        expect(at(APPROVE).disabled).toBe(false);
        await press(APPROVE);
        expect(sent).toEqual([['approve', '']]);
    });

    it('THE CARD CHANGED after it was read: what is folded in the new one has not been seen', async () => {
        await draw(card(item(10)));
        await press(ALL); await press(ALL);
        expect(at(APPROVE).disabled).toBe(false);
        await draw(card(item(9)));
        expect(at(APPROVE).disabled).toBe(true);
    });

    it('what the asker wants for itself is never folded away', async () => {
        const own: CouncilChange = { ...change(10), change: [{ id: 'agent_atlas', name: 'atlas', was: { weight: null, subjects: { ui: ['style'] } }, weight: 3 }] };
        await draw(card(item(0, { change: own })));
        expect(host.textContent).toContain('atlas’s own vote weight: 1 → 3');
        expect(at('[data-approval-unseen]').textContent).toContain('6 changes');
    });

    it('and it is never cut, however long it is', async () => {
        const names = Array.from({ length: 40 }, (_, n) => `subject-${n + 10}`);
        const own: CouncilChange = { ...change(0), change: [{ id: 'agent_atlas', name: 'atlas', was: { weight: null, subjects: { ui: ['style'] } }, subjects: { ui: names } }] };
        await draw(card(item(0, { change: own })));
        const said = [...host.querySelectorAll('[data-approval-lines] p')].find((p) => p.textContent!.startsWith('For itself:'))!;
        for (const name of names) expect(said.textContent).toContain(name);
    });
});

it('WHAT IS OPEN is on the card without a press, and what the person decides is not cut', async () => {
    const why = 'They write these files every day, and they never hear of a vote before it is over, so what they know is not in it. '.repeat(4);
    await draw(card(item(4, { change: { ...change(4), why }, open: [{ ref: 'UI-1', gone: [], then: null }] })));
    expect(at(ALL).textContent).toContain('Show all');
    expect(host.textContent).toContain('UI-1 keeps the voters and weights it was opened with.');
    expect(host.textContent).toContain('What you decide: All of it, or none of it. atlas is told.');
});

describe('on the council’s page', () => {
    const VIEW: CouncilsView = {
        stopped: null, cannot: null, agents: [], projects: ['ui'],
        councils: [{ id: 'c1', slug: 'ui-kit', name: 'UI kit', domain: 'How the kit looks', subjects: ['style'], members: [], proposals: [], earlier: 0, cannot: null, settings: { cannot: null, version: 1, charter: { default_weight: 1, default_silence_policy: 'escalate', ballot_visibility: 'members' }, lines: [], workflows: [] } }],
    };
    const bridge = { overview: async () => VIEW, proposal: async () => null, act: async () => ({ ok: true }), subscribe: (l: () => void) => { queueMicrotask(l); return () => {}; } } as unknown as CouncilsBridge;

    it('the same card, with its note: what is pressed there goes out as from the Deck', async () => {
        const answered = vi.fn(), waiting = [item(1)];
        await draw(<CouncilsSurface bridge={bridge} council="ui-kit" proposal={null} onNavigate={() => {}} waiting={waiting} onAnswerWaiting={answered} />);
        expect(host.querySelectorAll('[data-council-change]')).toHaveLength(1);
        expect(shownChanges()).toBe(1);
        await press('[data-approval-note-open]');
        await press('[data-approval-option="decline"]');
        expect(answered).toHaveBeenCalledWith(waiting[0], 'decline', '');
    });

    it('CONTROL: without an answer to give, for one that may only look, it is not there', async () => {
        await draw(<CouncilsSurface bridge={bridge} council="ui-kit" proposal={null} onNavigate={() => {}} waiting={[item(1)]} />);
        expect(host.querySelector('[data-council-change]')).toBeNull();
    });
});
