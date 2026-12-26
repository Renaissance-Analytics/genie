// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentSyncView, SyncAnswer } from '../src/core/agent-sync-state.js';
import { AgentRosterView } from '../src/renderer/components/ImportedAgents.js';
import { TynnSyncMark, TynnSyncStrip } from '../src/renderer/components/TynnSync.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { OnlyLookProvider } from '../src/renderer/only-look.js';

/** What was changed elsewhere, on the agent's page (Tynn #1277): one line for each person, and two buttons that say what they do. */
let place: HTMLDivElement, root: Root, n = 0;
registerAppIcons();
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; n += 1; place = document.createElement('div'); document.body.appendChild(place); root = createRoot(place); });
afterEach(() => { act(() => root.unmount()); place.remove(); });
const all = (sel: string) => [...place.querySelectorAll<HTMLElement>(sel)];
const waits = [{ by: 'Sam', at: '2026-12-24T12:00:00Z', words: 'may use every tool', token: 't1' }, { by: null, at: null, words: 'works without asking you first', token: 't2' }];
const asks: AgentSyncView = { state: 'synced', waits };
type Settle = (choice: string, key: string | null, seen: string) => Promise<SyncAnswer>;
const draw = (sync: AgentSyncView, settle?: Settle, look: string | null = null) => act(() => root.render(<OnlyLookProvider reason={look}><TynnSyncMark sync={sync} /><TynnSyncStrip agentId={`agent_${n}`} sync={sync} onSettle={settle as never} /></OnlyLookProvider>));

describe('the line', () => {
    it('one for each person: who, when, what, and the two words', () => {
        draw(asks, async () => ({ ok: true }));
        const said = all('[data-sync-waits]').map((l) => l.querySelector('p')!.textContent!);
        expect(said[0]).toMatch(/^Sam, .*24.*: it may use every tool[.]$/);
        expect(said[1]).toBe('Somebody: it works without asking you first.');
        expect(all('button').map((b) => b.textContent)).toEqual(['Allow', 'Keep mine on this computer', 'Allow', 'Keep mine on this computer']);
    });
    it('a press hands on that line, works at once, and holds only its other button', async () => {
        const asked: unknown[] = []; let answer: (a: SyncAnswer) => void = () => {};
        draw(asks, (...a) => { asked.push(a); return new Promise((ok) => { answer = ok; }); });
        await act(async () => { all('[data-action="sync-keep"]')[0]!.click(); });
        expect(asked).toEqual([['keep', null, 't1']]);
        expect(all('[data-action="sync-keep"]')[0]!.getAttribute('aria-busy')).toBe('true');
        expect(all('[data-action="sync-allow"]').map((b) => (b as HTMLButtonElement).disabled)).toEqual([true, false]);
        await act(async () => { answer({ ok: true }); });
    });
    it('a refusal is shown', async () => {
        draw(asks, async () => ({ ok: false, reason: 'It changed.' }));
        await act(async () => { all('[data-action="sync-allow"]')[0]!.click(); await new Promise((done) => setTimeout(done, 0)); });
        expect(document.querySelector('[data-action-refused]')!.textContent).toContain('It changed.');
    });
    it('who may only look reads it and has no button that works', () => {
        draw(asks, undefined);
        expect(all('[data-sync-waits]')).toHaveLength(2);
        expect(all('button')).toHaveLength(0);
    });
    it('what cannot be used here is a sentence, with nothing to click', () => {
        draw({ state: 'synced', stays: ['Tynn says Codex. It is not set up here, so atlas stays on Claude.'] }, async () => ({ ok: true }));
        expect(all('[data-sync-not-here]').map((p) => p.textContent)).toEqual(['Tynn says Codex. It is not set up here, so atlas stays on Claude.']);
        expect(all('button')).toHaveLength(0);
    });
});

describe('the mark', () => {
    it.each<[string, AgentSyncView, string, string | undefined]>([
        ['somebody’s change waits for a word', asks, 'May do more', 'asks'],
        ['something goes on at the next session', { state: 'synced', comes: true }, 'New at next start', 'comes'],
        ['two values differ: that is said first', { state: 'clash', waits, lines: [{ key: 'model', label: 'Model', here: 'a', tynn: 'b' }] }, 'Differs from Tynn', 'asks'],
        ['a change of its own waits: that is said', { state: 'waiting', comes: true }, 'Waiting for Tynn', undefined],
        ['all is well', { state: 'synced' }, '', undefined],
    ])('%s', (_what, sync, words, arrives) => {
        draw(sync);
        const mark = all('[data-tynn-sync]')[0]!;
        expect(mark.textContent).toBe(words);
        expect(mark.dataset.tynnArrives).toBe(arrives);
        expect(mark.dataset.tynnSync).toBe(sync.state);
        expect(mark.querySelector('svg')).not.toBeNull();
    });
});

it('Unmount on the list of agents is drawn as the button it is, like Restore', () => {
    const gone = { id: 'r1', name: 'scout', provider: 'claude' };
    act(() => root.render(<AgentRosterView {...({ workspaceId: 'ws', registered: [{ id: 'agent_a', name: 'atlas', provider: 'claude' }], onDisk: [], archived: [gone], onRestore: () => {}, onMount: () => {}, onUnmount: () => {} } as unknown as Parameters<typeof AgentRosterView>[0])} />));
    const look = (sel: string) => all(sel)[0]!.className.split(/\s+/).sort();
    expect(look('[data-action="unmount-agent"]')).toEqual(look('[data-action="restore-agent"]'));
});
