// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import type { DeckItem } from '../src/core/deck.js';
import { workspaceHome, type WindowScope } from '../src/core/workspace-window.js';
import { Shell } from '../src/renderer/Shell.js';
import { EMPTY_SNAPSHOT, NO_FILES, type GenieSnapshot } from '../src/renderer/bridge.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { answersOf, keptAnswer, letAnswerGo } from '../src/renderer/kept-answers.js';
import { pressOn, typeKeys } from './helpers/typing.js';

/**
 * A WINDOW OF ONE WORKSPACE ANSWERS ITS OWN AGENTS' QUESTIONS (Tynn #1264; the owner, 2026-12-23). The host takes the answer
 * from a link to one workspace with Control, but that window has no Dashboard: its workspace's page named the question beside
 * an Open button that did nothing. The page draws the question itself now, the same row as the Dashboard's.
 */
registerAppIcons();
const WS = 'tynn';
const agent = (id: string, workspaceId = WS): AgentRow => ({ id, name: id, provider: 'claude', workspaceId, fidelity: 'declared', state: 'idle', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null, context: null }) as unknown as AgentRow;
const question = (id: string, agentId: string | null, over: Partial<DeckItem> = {}): DeckItem => ({
    id, source: 'agent-question', agentId, agentName: agentId, workspaceId: WS, workspaceName: 'Tynn', title: `Title of ${id}`, blocking: true, priority: 'normal', at: 10,
    answer: { kind: 'form', fields: 1, questions: [{ header: 'Engine', question: 'Which engine?', options: [{ label: 'Postgres' }, { label: 'SQLite' }] }] }, forwardedFrom: null, ...over,
}) as DeckItem;
const ours = question('q_ours', 'a_atlas'), theirs = question('q_theirs', 'a_bolt', { workspaceId: 'fancy' }), mislabelled = question('q_mislabelled', 'a_bolt');
const noAgent = question('q_flow', null);

const CONTROL: WindowScope = { kind: 'workspace', workspaceId: WS, readonly: false };
const READONLY: WindowScope = { ...CONTROL, readonly: true };
const WORKSTATION: WindowScope = { kind: 'workstation' };

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root;
let host: HTMLDivElement;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; for (const id of ['q_ours', 'q_theirs']) letAnswerGo(id); answersOf(''); });

const onAnswerDeckForm = vi.fn(), onOpenAgent = vi.fn(), onNavigate = vi.fn();
const onFeature = vi.fn(async () => ({ ok: true as const }));
beforeEach(() => { for (const f of [onAnswerDeckForm, onOpenAgent, onNavigate, onFeature]) f.mockClear(); });

function draw(scope: WindowScope, deckItems: DeckItem[], over: { viewOnly?: boolean; locked?: boolean; refusal?: { itemId: string; reason: string } } = {}) {
    const snapshot: GenieSnapshot = {
        ...EMPTY_SNAPSHOT, agents: [agent('a_atlas'), agent('a_bolt', 'fancy')], deckItems, workstation: { name: 'alphar', healthy: true },
        workspaces: [{ id: WS, name: 'Tynn', path: '/w/tynn', agentsKnown: true }, { id: 'fancy', name: 'Fancy', path: '/w/fancy', agentsKnown: true }] as GenieSnapshot['workspaces'],
    };
    act(() => root.render(
        <Shell route={workspaceHome(WS)} windowScope={scope} snapshot={snapshot} features={EMPTY_FEATURES} servable={['dashboard', 'agent', 'workspace']} agentDetail={null} agentResolved={false}
            selectedRowId={null} chatThread={null} pinned={null} files={NO_FILES}
            remote={{ host: 'alphar', driver: null, driving: over.locked !== true, locked: over.locked === true, onTakeControl: () => {}, onDisconnect: () => {}, ...(over.viewOnly ? { viewOnly: true } : {}) }}
            onNavigate={onNavigate} onOpenAgent={onOpenAgent} onAddAgent={() => {}} onAddWorkspace={() => {}} onOpenPalette={() => {}} onSelectRow={() => {}} onSend={() => {}} onCloseChat={() => {}}
            answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={() => {}} onAnswerDeckForm={onAnswerDeckForm} deckFormRefusal={over.refusal ?? null} onFeature={onFeature} />));
}
const at = (selector: string) => host.querySelector<HTMLElement>(selector);
const all = (attribute: string) => [...host.querySelectorAll(`[${attribute}]`)].map((e) => e.getAttribute(attribute));
const button = (within: string, words: string) => [...host.querySelectorAll<HTMLButtonElement>(`${within} button`)].find((b) => b.textContent?.trim() === words) ?? null;

describe('a window of one workspace, with Control', () => {
    it('draws its agent’s question on the workspace’s page, once, and no other workspace’s', () => {
        draw(CONTROL, [ours, theirs, mislabelled]);
        expect(all('data-deck-item')).toEqual(['q_ours']);
        expect(at('[data-lane-waiting="q_ours"]'), 'not named a second time beside it').toBeNull();
        expect(at('[data-question-option="Postgres"]')).not.toBeNull();
    });

    it('answers it: the option and the note go to the host', () => {
        draw(CONTROL, [ours]);
        pressOn(at('[data-question-option="SQLite"]'));
        const note = at('[data-question-note="0"]') as HTMLTextAreaElement;
        act(() => note.focus());
        typeKeys(note, 'small');
        act(() => { note.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
        expect(onAnswerDeckForm).toHaveBeenCalledTimes(1);
        expect(onAnswerDeckForm.mock.calls[0]!.slice(0, 3)).toEqual([expect.objectContaining({ id: 'q_ours' }), [['SQLite']], ['small']]);
    });

    it('dismisses it', () => {
        draw(CONTROL, [ours]);
        pressOn(button('[data-deck-item="q_ours"]', 'Dismiss'));
        expect(onFeature).toHaveBeenCalledWith(expect.objectContaining({ kind: 'deck.dismiss', item: expect.objectContaining({ id: 'q_ours' }) }));
    });

    it('what is written stays when the question changes, and when it is no longer asked (#1250)', () => {
        draw(CONTROL, [ours]);
        const note = at('[data-question-note="0"]') as HTMLTextAreaElement;
        act(() => note.focus());
        typeKeys(note, 'keep me');
        draw(CONTROL, [{ ...ours, revision: 2 } as DeckItem]);
        expect((at('[data-question-note="0"]') as HTMLTextAreaElement).value).toBe('keep me');
        draw(CONTROL, []);
        expect(at('[data-deck-item="q_ours"]')).not.toBeNull();
        expect(JSON.stringify(keptAnswer('q_ours'))).toContain('keep me');
    });

    it('a refusal of the host is said on it', () => {
        draw(CONTROL, [ours], { refusal: { itemId: 'q_ours', reason: 'The host said no.' } });
        expect(at('[data-deck-item="q_ours"]')?.textContent).toContain('The host said no.');
    });
});

describe('no button that does nothing', () => {
    it.each([['read-only', READONLY, {}], ['on View', CONTROL, { viewOnly: true }], ['locked machine', CONTROL, { locked: true }]] as const)('%s: the question is named, cannot be answered, and Open goes to its agent', (_who, scope, over) => {
        draw(scope, [ours], over);
        expect(all('data-deck-item')).toEqual([]);
        expect(at('[data-lane-waiting="q_ours"]')?.textContent).toContain('Title of q_ours');
        pressOn(button('[data-lane-waiting="q_ours"]', 'Open'));
        expect(onOpenAgent).toHaveBeenCalledWith('a_atlas');
    });

    it('the window says that changes are blocked', () => {
        draw(CONTROL, [ours], { locked: true });
        expect(at('[data-remote-badge]')?.textContent).toContain('changes blocked');
    });

    it('a half-written answer is kept while the machine is locked, and back when it is not (#1250)', () => {
        draw(CONTROL, [ours]);
        pressOn(at('[data-question-option="SQLite"]'));
        const note = at('[data-question-note="0"]') as HTMLTextAreaElement;
        act(() => note.focus());
        typeKeys(note, 'half a thou');
        draw(CONTROL, [ours], { locked: true });
        expect(all('data-deck-item')).toEqual([]);
        draw(CONTROL, [ours]);
        const back = at('[data-question-note="0"]') as HTMLTextAreaElement;
        expect(back.value).toBe('half a thou');
        act(() => { back.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
        expect(onAnswerDeckForm.mock.calls.map((c) => c.slice(0, 3))).toEqual([[expect.objectContaining({ id: 'q_ours' }), [['SQLite']], ['half a thou']]]);
    });

    it('one with no agent is named, with no button: this window has nowhere to open it', () => {
        draw(CONTROL, [noAgent]);
        expect(at('[data-dash-waiting="q_flow"]')).not.toBeNull();
        expect(button('[data-dash-waiting="q_flow"]', 'Open')).toBeNull();
    });
});

it('CONTROL: a workstation window’s page names it, and Open goes to the Dashboard, for one with no agent too', () => {
    draw(WORKSTATION, [ours, noAgent]);
    expect(at('[data-workspace-dashboard] [data-deck-item]')).toBeNull();
    pressOn(button('[data-lane-waiting="q_ours"]', 'Open'));
    pressOn(button('[data-dash-waiting="q_flow"]', 'Open'));
    expect(onNavigate.mock.calls.map(([r]) => r)).toEqual(['genie://dashboard?item=q_ours', 'genie://dashboard?item=q_flow']);
    expect(onOpenAgent).not.toHaveBeenCalled();
});
