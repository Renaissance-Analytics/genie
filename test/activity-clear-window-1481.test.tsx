// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ActivityCleared } from '../src/core/activity-log.js';
import type { SoundCue, SoundCues } from '../src/core/sound-cues.js';
import type { ActivityLogBridge } from '../src/renderer/bridge.js';
import { ActivityTab, type ActivityTabProps } from '../src/renderer/components/ActivityTab.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { SoundCuesContext } from '../src/renderer/sound-cues-context.js';
import { useActivityLog } from '../src/renderer/use-activity-log.js';

/*
 * TYNN #1481, THE WINDOW: Clear all empties the list, or with a filter on takes only the rows shown; the × takes its row away.
 * Each button works until the host has answered and the rows are gone; refused, the rows stay and it says why at the button.
 */
registerAppIcons();

const NOW = Date.now();
const row = (id: string, ago: number, over: Partial<SoundCue> = {}): SoundCue => ({ id, kind: 'replied', workspaceId: 'orbitapi', agentId: 'a1', who: 'atlas', detail: 'Replied', at: NOW - ago * 1000, seen: false, ...over });
const ROWS: SoundCues = [row('q', 1, { kind: 'question', deckId: 'q_1', detail: 'Ship it?' }), row('p', 2, { kind: 'plans' }), row('r2', 3), row('r1', 4), row('f', 5, { kind: 'flowdone', workspaceId: 'ledger', agentId: null, who: null, seen: true })];
const NAMES = { agents: { a1: 'atlas' }, workspaces: { orbitapi: 'orbit-api', ledger: 'ledger-core' } };

/** A host with a log of its own: it answers a clear when `answer` is let go, as a real one does once it is on disk. */
function fakeHost(initial: SoundCues) {
    let log = initial;
    const listeners = new Set<() => void>();
    const asked: (readonly string[])[] = [];
    const waiting: ((given: ActivityCleared) => void)[] = [];
    const bridge: ActivityLogBridge = {
        list: async () => log,
        see: async () => true,
        clear: (ids) => new Promise<ActivityCleared>((r) => {
            asked.push(ids);
            waiting.push((given) => { if (given.ok) log = log.map((c) => (ids.includes(c.id) ? { ...c, seen: true, cleared: true as const } : c)); r(given); });
        }),
        subscribe: (onChange) => { listeners.add(onChange); onChange(); return () => { listeners.delete(onChange); }; },
    };
    const step = async (run: () => void) => { await act(async () => { run(); for (let i = 0; i < 10; i++) await Promise.resolve(); }); };
    return {
        bridge, asked,
        /** Answered, with no word that the log changed: the window that asked reads the list again by itself. */
        answer: (given: ActivityCleared = { ok: true }) => step(() => { waiting.shift()!(given); }),
        happens: (cue: SoundCue) => step(() => { log = [cue, ...log]; for (const l of listeners) l(); }),
        step,
    };
}

let root: Root, host: HTMLDivElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

function Window({ log, ...tab }: { log: ActivityLogBridge } & ActivityTabProps) {
    const view = useActivityLog(log);
    return <SoundCuesContext.Provider value={{ cues: view.cues, osAgentId: null, names: NAMES, onClear: view.clear }}><ActivityTab {...tab} /></SoundCuesContext.Provider>;
}
async function draw(cues: SoundCues, tab: ActivityTabProps = {}) { const h = fakeHost(cues); await h.step(() => root.render(<Window log={h.bridge} {...tab} />)); return h; }
const shown = () => [...host.querySelectorAll('[data-activity-row]')].map((r) => r.getAttribute('data-activity-row'));
const clearAll = () => host.querySelector<HTMLButtonElement>('[data-activity-clear-all]');
const cross = (id: string) => host.querySelector<HTMLButtonElement>(`[data-activity-clear="${id}"]`);
const words = (sel: string) => (host.querySelector(sel)?.textContent ?? '').replace(/\s+/g, ' ').trim();
const refusal = () => document.querySelector('[data-action-refused="activity.clear"]')?.textContent ?? null;

describe('Clear all', () => {
    it('empties the list, and works until it is empty', async () => {
        const h = await draw(ROWS);
        expect(shown()).toEqual(['q', 'p', 'r2', 'f']);
        await h.step(() => clearAll()!.click());
        // Pressed: it works, the rows are still there, and a second press asks nothing.
        expect(clearAll()!.getAttribute('aria-busy')).toBe('true');
        expect(shown()).toHaveLength(4);
        await h.step(() => clearAll()!.click());
        expect(h.asked).toEqual([['q', 'p', 'r2', 'r1', 'f']]);
        await h.answer();
        expect(shown()).toEqual([]);
        // It keeps its place, so that nothing beside it moves (Tynn #1134).
        expect([clearAll()!.disabled, clearAll()!.title]).toEqual([true, 'Nothing here to clear']);
        expect(words('[data-activity-empty]')).toBe('Everything is cleared. What happens next shows here.');
        // What is 0 is not said.
        expect(words('[data-activity-footer]')).toBe('0 events, newest first');
    });

    it('what happens next is listed, also one of a kind that was cleared', async () => {
        const h = await draw(ROWS);
        await h.step(() => clearAll()!.click());
        await h.answer();
        await h.happens(row('q2', 0, { kind: 'question', deckId: 'q_2', detail: 'And now?' }));
        expect(shown()).toEqual(['q2']);
        expect(words('[data-activity-clear-all]')).toBe('Clear all 1');
    });

    it('with a filter on: only the rows shown, and the others are there without it', async () => {
        const h = await draw(ROWS, { initialFilter: { kind: 'replies' } });
        await h.step(() => clearAll()!.click());
        expect(h.asked).toEqual([['r2', 'r1']]);
        await h.answer();
        expect(shown()).toEqual([]);
        expect(words('[data-activity-empty]')).toBe('Nothing here with this filter.');
        await h.step(() => host.querySelector<HTMLButtonElement>('[data-activity-kind="all"]')!.click());
        expect(shown()).toEqual(['q', 'p', 'f']);
    });

    it('with one workspace shown: only its rows', async () => {
        const h = await draw(ROWS, { initialFilter: { workspace: 'ledger' } });
        await h.step(() => clearAll()!.click());
        expect(h.asked).toEqual([['f']]);
        await h.answer();
        expect(host.querySelector('[data-activity-workspace]')?.getAttribute('data-activity-workspace')).toBe('ledger');
        expect(host.querySelector('[data-activity-workspace]')?.textContent).toContain('ledger-core · 0');
    });

    it('is there when every row is seen, with how many it clears; with none it cannot be pressed', async () => {
        await draw(ROWS.map((c) => ({ ...c, seen: true })));
        expect(words('[data-activity-clear-all]')).toBe('Clear all 5');
        act(() => root.unmount()); root = createRoot(host);
        await draw([]);
        expect(clearAll()!.disabled).toBe(true);
        expect(words('[data-activity-empty]')).toBe('Nothing has happened yet.');
    });
});

describe('the × of a row', () => {
    it('takes its row away, all its events with it, and only that; a seen row has one too', async () => {
        const h = await draw(ROWS);
        await h.step(() => cross('r2')!.click());
        expect(cross('r2')!.getAttribute('aria-busy')).toBe('true');
        expect(cross('p')!.getAttribute('aria-busy')).toBeNull();
        expect(h.asked).toEqual([['r2', 'r1']]);
        await h.answer();
        expect(shown()).toEqual(['q', 'p', 'f']);
        expect(cross('f')).not.toBeNull();
        await h.step(() => cross('f')!.click());
        await h.answer();
        expect(shown()).toEqual(['q', 'p']);
    });
});

describe('what it says', () => {
    it('the hover words say what it does and that what needs the person keeps its notice; the foot only counts', async () => {
        await draw(ROWS);
        const keeps = 'What needs you keeps its notice and count until it is handled.';
        expect(words('[data-activity-footer]')).not.toContain('Clear');
        expect(clearAll()!.title).toBe(`Take every row off this list. ${keeps}`);
        expect(cross('p')!.title).toBe('Take this row off the list');
        expect(cross('q')!.title).toBe('Take this row off the list. Its notice stays until it is handled.');
        await act(async () => { host.querySelector<HTMLButtonElement>('[data-activity-kind="replies"]')!.click(); });
        expect(clearAll()!.title).toBe(`Take the rows shown off this list. ${keeps}`);
        expect(host.textContent).not.toMatch(/mark(s|ed)? .*seen/i);
    });

    it('REFUSED: the rows stay, the button says why and can be pressed again', async () => {
        const h = await draw(ROWS);
        const why = 'Nothing was cleared: Genie\'s activity file could not be written because the disk is full.';
        await h.step(() => clearAll()!.click());
        await h.answer({ ok: false, reason: why });
        expect(refusal()).toContain(why);
        expect(shown()).toEqual(['q', 'p', 'r2', 'f']);
        expect(clearAll()!.disabled).toBe(false);
        await h.step(() => clearAll()!.click());
        expect(refusal()).toBeNull();
        await h.answer();
        expect(shown()).toEqual([]);
    });
});
