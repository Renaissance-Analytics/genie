// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { charterLines, rulesFor, type CouncilAction, type CouncilAnswer, type CouncilCard, type CouncilsView, type ProposalView } from '../src/core/council-page.js';
import type { CouncilSettings } from '../src/core/council-settings.js';
import type { ElevationBridge, ElevationPromptEvent } from '../src/core/elevation.js';
import type { CouncilsBridge } from '../src/renderer/bridge.js';
import { CouncilsSurface } from '../src/renderer/components/CouncilsPage.js';
import { ElevationPrompt } from '../src/renderer/components/ElevationPrompt.js';

/** THE SECOND CHECK, AS A PERSON SEES IT (Tynn #1193): switched on in a council's settings, and asked for in Genie's own prompt. */
const RULES = rulesFor({ preset: 'consent', start: 'owner_gate', project: 'ui', kind: 'convention' }, 'person-1')!;
const NEVER = RULES.charter.owner_step_up;
const settings = (over: Partial<CouncilSettings> = {}): CouncilSettings => ({
    cannot: null, version: 4, check: null, charter: { default_weight: 1, default_silence_policy: 'escalate', ballot_visibility: 'members', owner_step_up: NEVER }, lines: [{ label: 'Silent', text: 'You decide' }, ...charterLines(RULES.charter)], workflows: [], ...over,
});
const view = (s: CouncilSettings): CouncilsView => ({ stopped: null, cannot: null, agents: [], projects: ['ui'], councils: [{ id: 'c1', slug: 'ui-kit', name: 'UI kit', domain: 'x', subjects: ['style'], members: [], proposals: [], earlier: 0, cannot: null, settings: s } satisfies CouncilCard] });
const by = { id: 'agent_a', name: 'atlas', provider: 'claude', here: true };
const waits: ProposalView = {
    council: { id: 'c1', slug: 'ui-kit', name: 'UI kit' }, ref: 'ui-kit-0001', state: 'awaiting_owner', project: 'ui', kind: 'convention', subjects: ['style'], by, words: { held: null, flagged: [], said: { title: 'Use tabs', summary: 's', approach: 'a', pros: [], cons: [], links: [], more: null } },
    round: null, votes: [], hidden: false, bar: { approve: 0, object: 0, abstain: 0, waiting: 0 }, rule: 'r', because: null, outcome: null, can: ['start', 'approve', 'reject'], cannot: null,
};

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const at = (selector: string): HTMLButtonElement => { const el = host.querySelector<HTMLButtonElement>(selector); if (!el) throw new Error(`${selector} is not there: ${host.textContent}`); return el; };
const has = (selector: string) => host.querySelector(selector) !== null;
const press = (selector: string) => act(async () => { at(selector).click(); });
const on = () => [...host.querySelectorAll<HTMLElement>('[data-council-some^="check/"][aria-pressed="true"]')].map((b) => b.dataset.councilSome!.split('/')[1]);
async function show(s: CouncilSettings, proposal: ProposalView | null = null) {
    const sent: CouncilAction[] = [];
    const bridge: CouncilsBridge = { overview: async () => view(s), proposal: async () => proposal, act: async (action) => { sent.push(action); return { ok: true }; }, subscribe: (listener) => { queueMicrotask(listener); return () => {}; } };
    await act(async () => { root.render(<CouncilsSurface bridge={bridge} council="ui-kit" proposal={proposal ? proposal.ref : 'settings'} onNavigate={() => {}} onAsk={() => {}} />); });
    return sent;
}

describe('the switches in a council’s settings', () => {
    it('one for each of the four; before one is switched on it says what follows when this machine cannot check any more', async () => {
        const sent = await show(settings());
        expect([...host.querySelectorAll<HTMLElement>('[data-council-some^="check/"]')].map((b) => b.dataset.councilSome)).toEqual(['check/override', 'check/revoke', 'check/rules_change', 'check/member_change']);
        expect(on()).toEqual([]);
        expect(has('[data-council-says="check-on"]')).toBe(false);
        await press('[data-council-some="check/override"]'); await press('[data-council-some="check/member_change"]');
        expect(on()).toEqual(['override', 'member_change']);
        expect(at('[data-council-says="check-on"]').textContent).toMatch(/only on this machine.*a new council/);
        await press('[data-council-save="charter"]');
        expect(sent).toEqual([{ kind: 'set-charter', council: 'c1', version: 4, charter: { default_weight: 1, default_silence_policy: 'escalate', ballot_visibility: 'members', owner_step_up: { ...NEVER, override: 'required', member_change: 'required' } } }]);
    });

    it('the ? says in one sentence what the check is and is not, and closes again', async () => {
        await show(settings());
        const help = () => document.querySelector('[data-council-help="check"]');
        expect(help()).toBeNull();
        await press('[data-council-ask-help="check"]');
        // Over the page and not in it: opening it moves none of the switches (Tynn #1658).
        expect(has('[data-council-help="check"]')).toBe(false);
        expect(help()?.textContent).toBe('It asks this computer whether the person at it confirms; it does not protect against a program that already changes Genie’s own files under your account.');
        await press('[data-council-ask-help="check"]');
        expect(help()).toBeNull();
    });

    it('switching off is not warned about; what was not touched is not sent', async () => {
        const s = settings({ charter: { default_weight: 1, default_silence_policy: 'escalate', ballot_visibility: 'members', owner_step_up: { ...NEVER, revoke: 'required' } } });
        const sent = await show(s);
        await press('[data-council-pick="votes/owner_only"]');
        await press('[data-council-save="charter"]');
        expect((sent[0] as { charter: object }).charter).not.toHaveProperty('owner_step_up');
        await press('[data-council-some="check/revoke"]');
        expect(has('[data-council-says="check-on"]')).toBe(false);
        await press('[data-council-save="charter"]');
        expect((sent[1] as { charter: { owner_step_up: object } }).charter.owner_step_up).toEqual(NEVER);
    });

    it('WHERE IT CANNOT BE SWITCHED there is no switch, and one line says why; a Genie that has none shows neither', async () => {
        await show(settings({ check: 'Windows Hello is not set up on this computer. Set up a PIN in Windows Settings first.' }));
        expect(has('[data-council-some^="check/"]')).toBe(false);
        expect(at('[data-council-says="check"]').textContent).toContain('Windows Hello is not set up on this computer. Set up a PIN in Windows Settings first.');
        expect(at('[data-council-part="charter"]').textContent).toContain('Second check of you');
        const { check: _c, ...older } = settings();
        await show(older);
        expect([has('[data-council-some^="check/"]'), has('[data-council-says="check"]')]).toEqual([false, false]);
    });

    it('approving without a vote is called that', async () => {
        const sent = await show(settings(), waits);
        expect(at('[data-council-decision="approve"]').textContent).toContain('Approve without a vote');
        await press('[data-council-decision="approve"]');
        expect(sent).toMatchObject([{ kind: 'approve', ref: 'ui-kit-0001', shown: { round: null, digest: null }, acknowledged: [] }]);
        // CONTROL: over a vote it is only Approve.
        await act(async () => { root.unmount(); }); root = createRoot(host);
        await show(settings(), { ...waits, state: 'escalated', round: { round: 1, digest: 'sha256:x', of: 1, deadline: '2026-12-04T10:00:00Z' }, can: ['approve', 'reject'] });
        expect(at('[data-council-decision="approve"]').textContent).toBe('Approve');
    });
});

describe('while a page is open', () => {
    /** A page whose council can change under it, and whose host answers as it is told to. */
    async function open(proposal: ProposalView | null, answer: CouncilAnswer = { ok: true }) {
        let now = settings(), tell = () => {};
        const bridge: CouncilsBridge = { overview: async () => view(now), proposal: async () => proposal, act: async () => { await new Promise((r) => setTimeout(r, 5)); return answer; }, subscribe: (listener) => { tell = listener; queueMicrotask(listener); return () => {}; } };
        await act(async () => { root.render(<CouncilsSurface bridge={bridge} council="ui-kit" proposal={proposal ? proposal.ref : 'settings'} onNavigate={() => {}} onAsk={() => {}} />); });
        return { becomes: (s: CouncilSettings) => act(async () => { now = s; tell(); }) };
    }

    it('A SWITCH THAT WAS PICKED STAYS when the council’s rules change meanwhile; one that was not follows', async () => {
        const page = await open(null);
        await press('[data-council-some="check/override"]');
        await page.becomes(settings({ version: 5, charter: { default_weight: 1, default_silence_policy: 'proceed_and_notify', ballot_visibility: 'members', owner_step_up: NEVER } }));
        expect(at('[data-council-pick="silence/proceed_and_notify"]').getAttribute('aria-checked')).toBe('true');
        expect(on()).toEqual(['override']);
        await press('[data-council-some="check/override"]');
        await page.becomes(settings({ version: 6, charter: { default_weight: 1, default_silence_policy: 'escalate', ballot_visibility: 'members', owner_step_up: { ...NEVER, revoke: 'required' } } }));
        expect(on()).toEqual(['revoke']);
    });

    it('WHAT WAS REFUSED IS BROUGHT INTO VIEW: it is said at the top, and the button is at the end of a long page', async () => {
        const seen: string[] = [], was = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = function (this: Element) { seen.push(this.textContent ?? ''); };
        try {
            await open(waits, { ok: false, reason: 'Too many wrong passwords. You can try again in 15 minutes.' });
            expect(seen).toEqual([]);
            for (const times of [1, 2]) {
                await act(async () => { at('[data-council-decision="approve"]').click(); await new Promise((r) => setTimeout(r, 40)); });
                expect(at('[data-council-says="refused"]').textContent).toContain('Too many wrong passwords');
                expect(seen.filter((text) => text.includes('Too many wrong passwords'))).toHaveLength(times);
            }
        } finally { Element.prototype.scrollIntoView = was; }
    });
});

describe('the prompt', () => {
    const TYPED = ['made', 'up'].join('-');
    const ask = (id: string, over: object = {}): ElevationPromptEvent => ({ kind: 'ask', id, purpose: 'identity', title: 'Approve ui-kit-0001 in UI kit', shows: [{ label: 'atlas wrote, approach', text: 'Replace spaces with tabs.\nAll of them.' }, { label: 'Your reason', text: 'We need it.' }], items: [], commands: [], attempt: 1, retry: null, expiresAt: 0, ...over });
    const shown = (windowNumber?: () => Promise<string | null>) => {
        let listener: (e: ElevationPromptEvent) => void = () => {};
        const answers: [string, string | null][] = [];
        const bridge: ElevationBridge = { onPrompt: (l) => { listener = l; return () => {}; }, answer: async (id, pw) => { answers.push([id, pw]); return true; } };
        act(() => root.render(<ElevationPrompt elevation={bridge} windowNumber={windowNumber} />));
        return { answers, emit: (e: ElevationPromptEvent) => act(() => listener(e)), together: (...events: ElevationPromptEvent[]) => act(() => { for (const e of events) listener(e); }) };
    };

    it('names what is decided, asks for this computer’s password, and speaks of no administrator, command or sudo', async () => {
        const p = shown();
        p.emit(ask('p1'));
        const box = at('[data-elevation-prompt="p1"]');
        expect(box.textContent).toContain('Approve ui-kit-0001 in UI kit');
        expect(box.textContent).toContain('that it is you');
        // What is confirmed, before the field.
        expect([...box.querySelectorAll('[data-elevation-shows] dt')].map((el) => el.textContent)).toEqual(['atlas wrote, approach', 'Your reason']);
        expect([...box.querySelectorAll('[data-elevation-shows] dd')].map((el) => el.textContent)).toEqual(['Replace spaces with tabs.\nAll of them.', 'We need it.']);
        expect(at('[data-elevation-shows]').compareDocumentPosition(at('[data-elevation-password]')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(box.textContent).not.toMatch(/administrator|sudo|It runs/);
        expect(has('[data-elevation-commands]')).toBe(false);
        host.querySelector<HTMLInputElement>('[data-elevation-password]')!.value = TYPED;
        await press('[data-action="elevation-allow"]');
        expect(p.answers).toEqual([['p1', TYPED]]);
        expect(document.body.innerHTML).not.toContain(TYPED);
        p.emit({ kind: 'close', id: 'p1' });
        p.emit(ask('p2', { attempt: 2, retry: 'That password was not accepted. 4 tries left' }));
        expect(at('[data-elevation-retry]').textContent).toBe('That password was not accepted. 4 tries left.');
    });

    it('AFTER A WRONG PASSWORD THE KEYBOARD IS IN THE FIELD AGAIN: the next try is typed, not clicked for first', async () => {
        const p = shown(), focused: [string | undefined, boolean][] = [], was = HTMLInputElement.prototype.focus;
        // A real page gives the keyboard to no field that is off, and says nothing of it.
        HTMLInputElement.prototype.focus = function (this: HTMLInputElement) { focused.push([this.closest<HTMLElement>('[data-elevation-prompt]')?.dataset.elevationPrompt, this.disabled]); };
        try {
            p.emit(ask('p1'));
            host.querySelector<HTMLInputElement>('[data-elevation-password]')!.value = TYPED;
            await press('[data-action="elevation-allow"]');
            // While it is looked at nothing more can be typed or pressed.
            expect(at('[data-elevation-password]').disabled).toBe(true);
            // The one over and the next one come in the same moment.
            p.together({ kind: 'close', id: 'p1' }, ask('p2', { attempt: 2, retry: 'That password was not accepted. 4 tries left' }));
            expect(focused).toEqual([['p1', false], ['p2', false]]);
            expect(at('[data-elevation-password]').disabled).toBe(false);
        } finally { HTMLInputElement.prototype.focus = was; }
    });

    it('where Windows asks: the same to read, nothing to type, and a button that goes on, saying which window this is', async () => {
        const p = shown(async () => '66324');
        p.emit(ask('p1', { confirm: true }));
        expect(at('[data-elevation-shows]').textContent).toContain('Replace spaces with tabs.');
        expect(has('[data-elevation-password]')).toBe(false);
        expect(at('[data-elevation-prompt]').textContent).toContain('Windows Hello');
        await press('[data-action="elevation-allow"]');
        expect(p.answers).toEqual([['p1', '66324']]);
        p.emit({ kind: 'close', id: 'p1' });
        p.emit(ask('p2', { confirm: true }));
        await press('[data-action="elevation-cancel"]');
        expect(p.answers.at(-1)).toEqual(['p2', null]);
    });

    it.each([['none', undefined], ['not known', async (): Promise<string | null> => null], ['a failure', async (): Promise<string | null> => { throw new Error('x'); }]] as const)('A WINDOW THAT CANNOT SAY WHICH IT IS (%s) says so to the host, which refuses it: it never waits', async (_name, number) => {
        const p = shown(number);
        p.emit(ask('p1', { confirm: true }));
        await press('[data-action="elevation-allow"]');
        expect(p.answers).toEqual([['p1', '']]);
    });

    it('two at once: the first stays until it is over, then the other comes', () => {
        const p = shown();
        p.emit({ kind: 'ask', id: 'step', title: 'Install git', items: ['git'], commands: ['x'], attempt: 1, retry: null, expiresAt: 0 });
        p.emit(ask('p1'));
        expect(at('[data-elevation-prompt]').dataset.elevationPrompt).toBe('step');
        expect(at('[data-elevation-prompt]').textContent).toContain('administrator password');
        p.emit({ kind: 'close', id: 'step' });
        expect(at('[data-elevation-prompt]').dataset.elevationPrompt).toBe('p1');
        p.emit({ kind: 'close', id: 'p1' });
        expect(has('[data-elevation-prompt]')).toBe(false);
    });
});
