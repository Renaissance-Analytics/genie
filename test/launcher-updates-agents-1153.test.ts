import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';

/*
 * THE HOST-UPDATE SCREENS TELL THE TRUTH AND SCROLL (Tynn #1153, issue #840). After a rollback every agent was ticked "back"
 * while none ran, and with 15 or more agents the list went back to its top at every redraw (once a second), so its end could
 * not be read. The launcher now sends each agent's state from the host (`hostUpdate.agents.states`); the page draws that and
 * nothing it was not told, and morphs the rows in place, so the list keeps its scroll.
 */
const PAGE = readFileSync('native/launcher/ui/updates.html', 'utf8').replace(/\r\n/g, '\n');

function load() {
    const window = new Window({ url: 'https://updates.invalid/' });
    const document = window.document;
    document.body.innerHTML = PAGE.slice(PAGE.indexOf('>', PAGE.indexOf('<body')) + 1, PAGE.lastIndexOf('<script>'));
    const page: Record<string, unknown> = { ipc: { postMessage: () => {} } };
    runInNewContext(PAGE.slice(PAGE.lastIndexOf('<script>') + 8, PAGE.lastIndexOf('</script>')), { window: page, document, setTimeout: () => 0, JSON, Array, Date, Object, String });
    const rows = (id: string) => [...document.querySelectorAll(`#${id} li`)] as unknown as HTMLElement[];
    return { document, render: page.render as (v: unknown) => void, rows };
}
const view = (hostUpdate: Record<string, unknown>) => ({ tracks: [], tools: { host: true, rows: [] }, hostUpdate, checking: false, checkedAt: 1, said: null, ready: 0 });
const NAMES = Array.from({ length: 30 }, (_, i) => `agent-${i + 1}`);
const back = (states: Record<string, string>[] | undefined, names = NAMES) => view({ phase: 'rolled-back', from: '2026.12.18-1', to: '2026.12.18-2', at: 5, said: 'The new host did not start.', agents: { count: names.length, names, ...(states ? { states } : {}) } });
const ticked = (li: HTMLElement) => li.querySelector('.st svg') !== null;

describe('the rollback screen shows what the host says of each agent', () => {
    it('back is ticked; starting, not started and not known are said and never ticked', () => {
        const p = load();
        p.render(back([{ name: 'a', state: 'back' }, { name: 'b', state: 'starting' }, { name: 'c', state: 'not-started' }, { name: 'd', state: 'unknown' }], ['a', 'b', 'c', 'd']));
        const rows = p.rows('back-agents');
        expect(rows.map((r) => r.querySelector('.agent-state')?.textContent)).toEqual(['back', 'starting…', 'not started', 'asking the host…']);
        expect(rows.map(ticked)).toEqual([true, false, false, false]);
    });

    it('names with no state from the host are never called back', () => {
        const p = load();
        p.render(back(undefined, ['a', 'b']));
        const rows = p.rows('back-agents');
        expect(rows).toHaveLength(2);
        expect(rows.map(ticked)).toEqual([false, false]);
        for (const r of rows) expect(r.querySelector('.agent-state')?.textContent).toBe('asking the host…');
    });

    it('a state that changes is drawn on the same row', () => {
        const p = load();
        p.render(back([{ name: 'a', state: 'starting' }], ['a']));
        const row = p.rows('back-agents')[0];
        p.render(back([{ name: 'a', state: 'back' }], ['a']));
        expect(p.rows('back-agents')[0]).toBe(row);
        expect(ticked(row!)).toBe(true);
    });
});

describe('the update screen', () => {
    const at = (phase: string) => view({ phase, from: 'x', to: 'y', at: 5, said: null, agents: { count: 2, names: ['a', 'b'] } });
    it('an agent coming back is not ticked: only a pause that happened is', () => {
        const p = load();
        p.render(at('stopping'));
        expect(p.rows('host-agents').map(ticked)).toEqual([true, true]);
        for (const phase of ['starting', 'rolling-back']) {
            p.render(at(phase));
            expect(p.rows('host-agents').map(ticked), phase).toEqual([false, false]);
        }
    });
});

describe('the lists keep their rows across the once-a-second redraw, so they keep their scroll', () => {
    it.each([['host-agents', () => view({ phase: 'draining', from: 'x', to: 'y', at: 5, said: null, agents: { count: 30, names: NAMES } })], ['back-agents', () => back(NAMES.map((name) => ({ name, state: 'starting' })))]] as const)('%s', (id, make) => {
        const p = load();
        p.render(make());
        const first = p.rows(id);
        expect(first).toHaveLength(30);
        p.render(make());
        const again = p.rows(id);
        expect(again.every((r, i) => r === first[i])).toBe(true);
    });

    it('everything but the list keeps its height in the column (the bar, the hero, the phases, the title)', () => {
        const style = PAGE.slice(PAGE.indexOf('<style>'), PAGE.indexOf('</style>'));
        expect(style).toMatch(/\n\.body>\*\{flex:none\}/);
        expect(style).toMatch(/\n\.body>\.agents\{flex:0 1 auto;min-height:0;overflow-y:auto/);
    });
});
