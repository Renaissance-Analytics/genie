// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ASK_FOR_COUNCIL, charterLines, rulesFor, workflowLines, type CouncilAction, type CouncilAnswer, type CouncilCard, type CouncilsView, type MemberFace } from '../src/core/council-page.js';
import type { CouncilSettings } from '../src/core/council-settings.js';
import type { CouncilsBridge } from '../src/renderer/bridge.js';
import { CouncilsSurface } from '../src/renderer/components/CouncilsPage.js';
import { MobileAgent, MobileCouncils } from '../src/renderer/components/MobileShell.js';
import { useAskOnce } from '../src/renderer/use-councils.js';

/** A COUNCIL'S SETTINGS, ASKING AN AGENT FOR ONE, AND COUNCILS THAT STOPPED (Tynn #867 part 2), drawn and pressed. */
const face = (id: string, provider = 'claude') => ({ id: `agent_${id}`, name: id, provider, here: true });
const member = (id: string, over: Partial<MemberFace> = {}): MemberFace => ({ ...face(id), weight: 1, own: false, steward: false, suspended: null, blocks: null, waiting: [], ...over });
const RULES = rulesFor({ preset: 'consent', start: 'owner_gate', project: 'ui', kind: 'convention' }, 'person-1')!;
const { escalate_to: _e, after: _a, ...rules } = RULES.workflow;
const settings = (over: Partial<CouncilSettings> = {}): CouncilSettings => ({
    cannot: null, version: 4, charter: { default_weight: 1, default_silence_policy: 'escalate', ballot_visibility: 'members' }, lines: [{ label: 'Silent', text: 'You decide' }, ...charterLines(RULES.charter)],
    workflows: [{ version: 2, rules, lines: workflowLines(RULES.workflow) }], ...over,
});
const card = (over: Partial<CouncilCard> = {}): CouncilCard => ({
    id: 'c1', slug: 'ui-kit', name: 'UI kit', domain: 'How the kit looks', subjects: ['style'], members: [member('atlas'), member('birch', { provider: 'codex', weight: 2, own: true })], proposals: [], earlier: 0, cannot: null, settings: settings(), ...over,
});
const all = (over: Partial<CouncilsView> = {}): CouncilsView => ({ stopped: null, cannot: null, councils: [card()], agents: [{ ...face('atlas'), workspace: 'ui' }, { ...face('birch', 'codex'), workspace: 'api' }], projects: ['ui'], ...over });

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
const went: string[] = [], asked: string[] = [];
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; went.length = 0; asked.length = 0; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });

function served(view: CouncilsView) {
    const now = { view, answer: { ok: true } as CouncilAnswer }, sent: CouncilAction[] = [], proposal = vi.fn(async () => null);
    const bridge: CouncilsBridge = { overview: async () => now.view, proposal, act: async (action) => { sent.push(action); return now.answer; }, subscribe: (listener) => { queueMicrotask(listener); return () => {}; } };
    return { now, sent, bridge, proposal };
}
const show = (s: ReturnType<typeof served>, council: string | null = 'ui-kit', ref: string | null = 'settings', phone = false) => act(async () => {
    const props = { bridge: s.bridge, council, proposal: ref, onNavigate: (route: string) => { went.push(route); }, onAsk: (id: string) => { asked.push(id); } };
    root.render(phone ? <MobileCouncils {...props} onLeave={() => { went.push('left'); }} /> : <CouncilsSurface {...props} />);
});
const at = <T extends HTMLElement = HTMLButtonElement>(selector: string): T => { const el = host.querySelector<T>(selector); if (!el) throw new Error(`${selector} is not on the page: ${host.textContent}`); return el; };
const has = (selector: string) => host.querySelector(selector) !== null;
const press = (selector: string) => act(async () => { at(selector).click(); });
const type = (selector: string, value: string) => act(async () => {
    const el = at<HTMLInputElement>(selector);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
});
const on = (group: string) => [...host.querySelectorAll<HTMLElement>(`[data-council-pick^="${group}/"][aria-checked="true"], [data-council-some^="${group}/"][aria-pressed="true"]`)].map((b) => (b.dataset.councilPick ?? b.dataset.councilSome)!.split('/')[1]);

describe('a council’s settings', () => {
    it('are one press from the council, and Back leads to it; no proposal is asked for', async () => {
        const s = served(all());
        await show(s, 'ui-kit', null);
        await press('[data-council-settings]');
        expect(went).toEqual(['genie://councils/ui-kit/settings']);
        await show(s);
        expect(s.proposal).not.toHaveBeenCalled();
        await press('[data-councils-back]');
        expect(went.at(-1)).toBe('genie://councils/ui-kit');
    });

    it('its own rules: nothing to save until something is changed, then with the version on screen', async () => {
        const s = served(all());
        await show(s);
        expect([on('silence'), on('votes')]).toEqual([['escalate'], ['members']]);
        expect(has('[data-council-save="charter"]')).toBe(false);
        // What Genie cannot change yet is said, and has no control.
        expect(at('[data-council-part="charter"]').textContent).toContain('Second check of you');
        await press('[data-council-pick="votes/owner_only"]');
        await type('input[name="council-weight"]', 'x');
        expect(at('[data-council-save="charter"]').disabled).toBe(true);
        await type('input[name="council-weight"]', '3');
        await press('[data-council-save="charter"]');
        expect(s.sent).toEqual([{ kind: 'set-charter', council: 'c1', version: 4, charter: { default_silence_policy: 'escalate', ballot_visibility: 'owner_only', default_weight: 3 } }]);
    });

    it('THE COUNCIL’S WEIGHT names who votes with it, and what each one’s becomes, before it is saved', async () => {
        const s = served(all({ councils: [card({ members: [member('atlas'), member('birch', { weight: 2, own: true }), member('cedar', { suspended: 'its key is gone' })] })] }));
        await show(s);
        expect(at('[data-council-part="charter"]').textContent).toContain('Weight of a member without its own');
        expect(has('[data-council-says="weights"]')).toBe(false);
        await type('input[name="council-weight"]', '3');
        const said = at('[data-council-says="weights"]').textContent!;
        expect(said).toContain('atlas 1 → 3, cedar 1 → 3');
        expect(said).not.toContain('birch');
        expect(s.sent).toEqual([]);
        // Not a number, or as it was: nothing changes, so nobody is named.
        for (const same of ['x', '1']) { await type('input[name="council-weight"]', same); expect(has('[data-council-says="weights"]'), same).toBe(false); }
    });

    it('CONTROL: with a weight of its own for each member, nobody’s changes', async () => {
        await show(served(all({ councils: [card({ members: [member('birch', { weight: 1, own: true })] })] })));
        await type('input[name="council-weight"]', '3');
        expect(at('[data-council-says="weights"]').textContent).toContain('Nobody’s weight changes');
    });

    it('weights and the steward, each in its row', async () => {
        const s = served(all());
        await show(s);
        expect(has('[data-council-weigh]')).toBe(false);
        await type('[data-council-row="agent_birch"] input', '5');
        await press('[data-council-weigh="agent_birch"]');
        await press('[data-council-steward="agent_atlas"]');
        expect(s.sent).toEqual([{ kind: 'set-weight', council: 'c1', member: 'agent_birch', was: 2, weight: 5 }, { kind: 'set-steward', council: 'c1', member: 'agent_atlas' }]);
    });

    it('A WORKFLOW opens with its rules as they are, a preset fills them, and it is saved over the version on screen', async () => {
        const s = served(all());
        await show(s);
        expect(at('[data-council-part="ui/convention"]').textContent).toContain('Approved unless blocker or major objections');
        await press('[data-council-edit="ui/convention"]');
        expect([on('method'), on('severity'), on('quorum'), on('start')]).toEqual([['consent'], ['blocker', 'major'], ['none'], ['owner_gate']]);
        await press('[data-council-from="majority"]');
        expect([on('method'), on('quorum'), on('start')]).toEqual([['majority'], ['some'], ['owner_gate']]);
        await press('[data-council-save="workflow"]');
        expect(s.sent).toMatchObject([{ kind: 'set-workflow', council: 'c1', version: 2, workflow: { project: 'ui', kind: 'convention', initiation: 'owner_gate', decision_method: 'majority', majority: { num: 1, den: 2 }, quorum: { num: 1, den: 2 } } }]);
        expect(has('[data-council-workflow]')).toBe(false);
    });

    it('A NEW KIND starts with nothing chosen and says what is missing; one it takes already is not made twice', async () => {
        const s = served(all());
        await show(s);
        await press('[data-council-edit="new"]');
        expect(host.querySelectorAll('[data-council-workflow] [aria-checked="true"], [data-council-workflow] [aria-pressed="true"]')).toHaveLength(0);
        expect(at('[data-council-missing]').textContent).toBe('Name the kind of proposal it takes');
        await press('[data-council-from="unanimous"]');
        await press('[data-council-pick="start/named"]');
        await press('[data-council-some="named/agent_birch"]');
        await type('input[name="workflow-kind"]', 'convention');
        expect(at('[data-council-missing]').textContent).toContain('already');
        await type('input[name="workflow-kind"]', 'icon');
        await press('[data-council-save="workflow"]');
        expect(s.sent).toMatchObject([{ kind: 'set-workflow', version: 0, workflow: { kind: 'icon', initiation: { members: ['agent_birch'] }, decision_method: 'unanimous' } }]);
    });

    it('refused: what was typed stays, and why is said', async () => {
        const s = served(all());
        s.now.answer = { ok: false, reason: 'The council’s rules have changed since you opened them.' };
        await show(s);
        await press('[data-council-edit="ui/convention"]');
        await type('input[name="workflow-hours"]', '12');
        await press('[data-council-save="workflow"]');
        expect(at('[data-council-says="refused"]').textContent).toContain('have changed');
        expect(at<HTMLInputElement>('input[name="workflow-hours"]').value).toBe('12');
    });

    it('A READER sees every rule and why it cannot change them, and has nothing to press but Back', async () => {
        await show(served(all({ cannot: 'you can read', councils: [card({ cannot: 'you can read', settings: settings({ cannot: 'Only the owner decides; you can read.' }) })] })));
        expect(at('[data-council-says="locked"]').textContent).toContain('you can read');
        for (const label of ['Votes', 'Weight', 'Quorum', 'Decided']) expect(host.textContent).toContain(label);
        expect([...host.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))).toEqual(['Back']);
        expect(has('input')).toBe(false);
    });

    it('is the same on a phone', async () => {
        const s = served(all());
        await show(s, 'ui-kit', 'settings', true);
        await press('[data-council-pick="silence/proceed_and_notify"]');
        await press('[data-council-save="charter"]');
        expect(s.sent).toMatchObject([{ kind: 'set-charter', version: 4 }]);
    });
});

describe('asking an agent for one', () => {
    it('WITH NONE: two ways, and the agent is chosen by its logo and name', async () => {
        await show(served(all({ councils: [] })), null, null);
        expect([...host.querySelectorAll('[data-council-none] button')].map((b) => b.textContent)).toEqual(['New council', 'Ask an agent']);
        await press('[data-council-ask]');
        await press('[data-council-ask-agent="agent_birch"]');
        expect(asked).toEqual(['agent_birch']);
    });
    it('is there with councils too, and not for a reader', async () => {
        await show(served(all()), null, null);
        await press('[data-council-ask]');
        await press('[data-council-ask-agent="agent_atlas"]');
        expect(asked).toEqual(['agent_atlas']);
        await act(async () => { root.render(null); });
        await show(served(all({ cannot: 'you can read', agents: [] })), null, null);
        expect(has('[data-council-ask]')).toBe(false);
    });
    it('ON A PHONE the ask is in the agent’s box, though it is not running, and only a press sends it', async () => {
        const onSend = vi.fn();
        const detail = { agent: { id: 'agent_atlas', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w/ui' }, session: null, rows: [], turns: 0, cost: null, refusal: null } as never;
        await act(async () => { root.render(<MobileAgent detail={detail} draft={ASK_FOR_COUNCIL.text} sending={false} onBack={() => {}} onSend={onSend} onStart={() => {}} onResumeLimit={() => {}} />); });
        expect(at<HTMLTextAreaElement>('[data-mobile-composer] textarea').value).toBe(ASK_FOR_COUNCIL.text);
        expect(onSend).not.toHaveBeenCalled();
        await press('[data-action="send-prompt"]');
        expect(onSend).toHaveBeenCalledWith(ASK_FOR_COUNCIL.text, []);
    });
});

describe('the ask on a phone', () => {
    it('IS THERE ONCE: opened, left unsent and opened again, that agent’s box is empty', async () => {
        const detail = { agent: { id: 'agent_atlas', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w/ui' }, session: { running: true }, rows: [], turns: 0, cost: null, refusal: null } as never;
        let asks!: ReturnType<typeof useAskOnce>;
        function Phone({ open }: { open: boolean }) {
            asks = useAskOnce();
            return open ? <MobileAgent detail={detail} draft={asks.draftFor('agent_atlas')} onDraftTaken={asks.taken} sending={false} onBack={() => {}} onSend={() => {}} onStart={() => {}} onResumeLimit={() => {}} /> : null;
        }
        const phone = (open: boolean) => act(async () => { root.render(<Phone open={open} />); });
        const box = () => at<HTMLTextAreaElement>('[data-mobile-composer] textarea').value;
        await phone(false);
        await act(async () => { asks.ask('agent_atlas'); });
        await phone(true);
        await phone(true);
        expect(box()).toBe(ASK_FOR_COUNCIL.text);
        await phone(false);
        await phone(true);
        expect(box()).toBe('');
        // Asked again, it is there again.
        await phone(false);
        await act(async () => { asks.ask('agent_atlas'); });
        await phone(true);
        expect(box()).toBe(ASK_FOR_COUNCIL.text);
    });
});

describe('councils that have stopped', () => {
    it('A COPY IS ONE PRESS, and says where it is; SETTING ASIDE says what it does and asks once more', async () => {
        const s = served(all({ stopped: 'an event was changed', councils: [] }));
        await show(s, null, null);
        s.now.answer = { ok: true, said: 'A copy is in /kept/1' };
        await press('[data-council-copy]');
        expect(at('[data-council-says="done"]').textContent).toBe('A copy is in /kept/1');
        await press('[data-council-aside]');
        expect(s.sent).toEqual([{ kind: 'save-copy' }]);
        expect(at('[data-council-away]').textContent).toContain('you start with none');
        await press('[data-council-aside-not]');
        expect(has('[data-council-aside-sure]')).toBe(false);
        await press('[data-council-aside]');
        s.now.view = all({ councils: [] });
        s.now.answer = { ok: true, said: 'They are in /kept/2' };
        await press('[data-council-aside-sure]');
        expect(s.sent.at(-1)).toEqual({ kind: 'set-aside' });
        expect(has('[data-council-none]')).toBe(true);
        expect(at('[data-council-says="done"]').textContent).toBe('They are in /kept/2');
    });
    it('a reader is told, and has neither', async () => {
        await show(served(all({ stopped: 'x', cannot: 'you can read', councils: [] })), null, null);
        expect(has('[data-council-away]')).toBe(false);
    });
});
