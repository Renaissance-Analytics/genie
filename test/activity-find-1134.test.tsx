// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activityView, type ActivityFilter } from '../src/core/activity.js';
import type { DeckItem } from '../src/core/deck.js';
import { addCue, NO_CUES, seeCues, type NewCue, type SoundCues } from '../src/core/sound-cues.js';
import { ActivityTab } from '../src/renderer/components/ActivityTab.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { SoundCuesContext } from '../src/renderer/sound-cues-context.js';

/**
 * FINDING SOMETHING ON THE ACTIVITY TAB (Tynn #1134). Mockup A, the one the owner picked, has three controls in its bar that
 * were never built: "Needs you first", "Unseen only" and "Search activity". A day has dozens of events; a question asked two
 * days ago stood under all of them. And a table's row holds cells: a reader could not say which column it was in.
 */
registerAppIcons();

const NOW = new Date(2026, 11, 19, 9, 42).getTime();
const at = (minutesAgo: number) => NOW - minutesAgo * 60_000;
const NAMES = { agents: { a1: 'atlas', a2: 'orbit', a3: 'ledger' }, workspaces: { orbitapi: 'orbit-api', orbitweb: 'orbit-web', ledger: 'ledger-core' } };
const ask = (id: string, title: string): DeckItem => ({ id, source: 'agent-question', agentId: 'a3', agentName: 'ledger', workspaceId: 'ledger', title, blocking: true, priority: 'normal', at: at(3_000), answer: { kind: 'inline', options: [{ id: 'yes', label: 'Yes', tone: 'neutral' }] }, forwardedFrom: null } as DeckItem);
const OLD = ask('q_old', 'Which rounding should invoices follow?');
const EVENTS: NewCue[] = [
    { id: 'r1', kind: 'replied', workspaceId: 'orbitweb', agentId: 'a2', who: 'orbit', detail: 'Replied', context: 'The settings page saves on blur.', at: at(3) },
    { id: 'f1', kind: 'flowdone', workspaceId: 'ledger', agentId: null, who: null, detail: 'Ran', what: 'Nightly suite', context: 'Ran', at: at(6) },
    { id: 's1', kind: 'ghsecurity', workspaceId: null, agentId: null, who: null, detail: 'Security alert', about: [{ ref: 'acme/ledger#7', title: 'Prototype pollution in deep-merge', repo: 'acme/ledger', severity: 'high', url: 'https://github.com/acme/ledger/security/dependabot/7', deckId: 'gone' }], at: at(9) },
    { id: 'r2', kind: 'replied', workspaceId: 'orbitapi', agentId: 'a1', who: 'atlas', detail: 'Replied', context: 'Rebased on main.', at: at(17 * 60) },
    { id: 'q1', kind: 'question', workspaceId: 'ledger', agentId: 'a3', who: 'ledger', detail: OLD.title, deckId: OLD.id, at: at(40 * 60) },
    { id: 'p2', kind: 'plans', workspaceId: 'orbitapi', agentId: 'a1', who: 'atlas', detail: 'Plans', step: '2/6', context: 'Map every path in the sender', at: at(41 * 60) },
];
const cuesOf = (list: readonly NewCue[], seen: readonly string[] = ['r2', 'p2']): SoundCues => seeCues([...list].sort((a, b) => a.at - b.at).reduce<SoundCues>((s, c) => addCue(s, c), NO_CUES), seen);
const WAITS = new Map([[OLD.id, OLD]]);
const ALL: ActivityFilter = { kind: 'all', workspace: 'all' };
const view = (filter: Partial<ActivityFilter> = {}, waiting = WAITS, cues = cuesOf(EVENTS)) => activityView(cues, { ...ALL, ...filter }, { now: NOW, names: NAMES, waiting });
const order = (v: ReturnType<typeof activityView>) => v.items.map((i) => (i.type === 'day' ? `day:${i.label}` : i.newest.id));

describe('Needs you first', () => {
    it('CONTROL: without it the newest is first, and a question from two days ago is at the end', () => {
        expect(order(view())).toEqual(['r1', 'f1', 's1', 'day:Yesterday', 'r2', 'day:Thu 17 Dec', 'q1', 'p2']);
    });

    it('what needs the person stands above, under a line of its own; the rest under its days, today\'s named too', () => {
        expect(order(view({ needsFirst: true }))).toEqual(['day:Needs you', 'q1', 'day:Today', 'r1', 'f1', 's1', 'day:Yesterday', 'r2', 'day:Thu 17 Dec', 'p2']);
    });

    it('nothing needs the person: the list is as without it', () => {
        expect(order(view({ needsFirst: true }, new Map()))).toEqual(order(view({}, new Map())));
    });

    it('it moves rows and hides none: every count stays', () => {
        const [plain, first] = [view(), view({ needsFirst: true })];
        expect([first.total, first.fresh, first.needs, first.counts]).toEqual([plain.total, plain.fresh, plain.needs, plain.counts]);
        expect(first.needs).toBe(1);
    });

    it('two events of one row, one of which needs the person: that one goes up, the other keeps its day', () => {
        const two = cuesOf([{ ...EVENTS[4]!, id: 'x1', kind: 'approval', at: at(5) }, { ...EVENTS[4]!, id: 'x2', kind: 'approval', at: at(4) }], ['x2']);
        expect(order(view({ needsFirst: true }, WAITS, two))).toEqual(['day:Needs you', 'x1', 'day:Today', 'x2']);
    });
});

describe('Unseen only', () => {
    it('leaves out what was seen, and each chip and workspace says how many it would show', () => {
        const v = view({ unseenOnly: true });
        expect(order(v)).toEqual(['r1', 'f1', 's1', 'day:Thu 17 Dec', 'q1']);
        expect(v.counts).toEqual({ all: 4, replies: 1, plans: 0, flows: 1, questions: 1, alerts: 1 });
        expect(v.workspaces).toEqual([{ id: 'orbitweb', name: 'orbit-web', count: 1 }, { id: 'ledger', name: 'ledger-core', count: 2 }, { id: 'orbitapi', name: 'orbit-api', count: 0 }, { id: 'machine', name: 'This workstation', count: 1 }]);
    });
});

describe('Search activity', () => {
    const found = (text: string) => order(view({ text })).filter((x) => !x.startsWith('day:'));

    it('finds a row by any words it shows: its agent, its workspace, what happened and its context', () => {
        expect(found('atlas')).toEqual(['r2', 'p2']);
        expect(found('ledger-core')).toEqual(['f1', 'q1']);
        expect(found('nightly')).toEqual(['f1']);
        expect(found('saves on blur')).toEqual(['r1']);
        expect(found('2/6')).toEqual(['p2']);
        expect(found('this workstation')).toEqual(['s1']);
    });

    it('and by what an alert is about, which its row opens', () => {
        expect(found('deep-merge')).toEqual(['s1']);
        expect(found('acme/ledger')).toEqual(['s1']);
    });

    it('whatever the letters\' size, each word anywhere in the row, spaces around them of no account', () => {
        expect(found('  REPLIED   Atlas ')).toEqual(['r2']);
        expect(found('   ')).toHaveLength(EVENTS.length);
        expect(found('nothing like it')).toEqual([]);
    });

    it('with a kind and Unseen only: all of them hold', () => {
        expect(order(view({ text: 'atlas', kind: 'replies' }))).toEqual(['day:Yesterday', 'r2']);
        expect(order(view({ text: 'atlas', unseenOnly: true }))).toEqual([]);
    });
});

describe('the bar, used', () => {
    const g = globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let host: HTMLDivElement;
    let root: Root;
    beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); });
    function draw(items: readonly DeckItem[] = [OLD], cues = cuesOf(EVENTS), width?: number) {
        const onClear = vi.fn(async () => ({ ok: true as const }));
        act(() => root.render(
            <SoundCuesContext.Provider value={{ cues, osAgentId: null, names: NAMES, onClear }}>
                <ActivityTab now={NOW} {...(width === undefined ? {} : { width })} waiting={{ items, onOpenItem: () => {}, onAnswer: () => {} }} />
            </SoundCuesContext.Provider>,
        ));
        return onClear;
    }
    const one = (s: string) => host.querySelector<HTMLElement>(s)!;
    const shown = () => [...host.querySelectorAll('[data-activity-row], [data-activity-day]')].map((e) => e.getAttribute('data-activity-row') ?? `day:${e.textContent!.trim()}`);
    const click = (s: string) => { expect(one(s), s).not.toBeNull(); act(() => { one(s).dispatchEvent(new MouseEvent('click', { bubbles: true })); }); };
    const type = (text: string) => {
        const field = one('[data-activity-search] input') as HTMLInputElement;
        expect(field).not.toBeNull();
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
            field.dispatchEvent(new Event('input', { bubbles: true }));
        });
    };

    it('the controls stand in the mockup\'s order, named as in it', () => {
        draw();
        const bar = [...host.querySelectorAll('[data-activity-filters] [role="group"], [data-activity-filters] [data-activity-workspace], [data-activity-needs-first], [data-activity-unseen-only], [data-activity-search], [data-activity-clear-all]')];
        expect(bar.map((e) => (e.getAttribute('aria-label') ?? [...e.attributes].map((a) => a.name).find((n) => n.startsWith('data-activity'))))).toEqual(['Kind', 'data-activity-workspace', 'data-activity-needs-first', 'data-activity-unseen-only', 'data-activity-search', 'data-activity-clear-all']);
        expect(one('[data-activity-needs-first]').textContent!.trim()).toBe('Needs you first');
        expect(one('[data-activity-unseen-only]').textContent!.trim()).toBe('Unseen only');
        const field = one('[data-activity-search] input');
        expect([field.getAttribute('placeholder'), field.getAttribute('aria-label')]).toEqual(['Search activity', 'Search activity']);
    });

    it('nothing moves while somebody types: each number has its room, and Clear all stays where it is', () => {
        draw();
        const rooms = () => [...host.querySelectorAll('[data-activity-filters] [data-activity-number]')].map((e) => [e.textContent, e.className.includes('min-w-[3ch]')]);
        expect(rooms()).toHaveLength(7); expect(rooms().every(([, room]) => room === true)).toBe(true);
        const clear = () => one('[data-activity-clear-all]') as HTMLButtonElement;
        expect(clear().disabled).toBe(false);
        type('no such thing');
        expect(rooms().map(([said]) => said)).toEqual(['0', '0', '0', '0', '0', '0', '0']);
        expect([clear().disabled, clear().title]).toEqual([true, 'Nothing here to clear']);
    });

    it('what the table has room for is not decided by what the search leaves: its columns stand still too', () => {
        draw(undefined, undefined, 740);
        const folded = () => [one('[role="table"]').getAttribute('data-activity-folded'), (one('[role="table"]') as HTMLElement).style.gridTemplateColumns];
        const before = folded(); expect(before[0]).toBe('workspace');
        type('atlas'); expect(folded()).toEqual(before); type('no such thing'); expect(folded()).toEqual(before);
    });

    it('Unseen only looks like something to press, as Needs you first does', () => {
        draw();
        const look = (s: string) => one(s).className.split(/ +/).filter((c) => /^(bg-|border|shadow|ring|hover:bg-)/.test(c)).sort();
        expect(one('[data-activity-unseen-only] svg')).not.toBeNull();
        expect(look('[data-activity-unseen-only]')).toEqual(look('[data-activity-needs-first]'));
        click('[data-activity-unseen-only]'); expect(one('[data-activity-unseen-only]').className).toContain('ring-1');
    });

    it('Needs you first: one press puts it on and says so, the next takes it off', () => {
        draw();
        expect(one('[data-activity-needs-first]').getAttribute('aria-pressed')).toBe('false');
        click('[data-activity-needs-first]');
        expect(one('[data-activity-needs-first]').getAttribute('aria-pressed')).toBe('true');
        expect(shown().slice(0, 3)).toEqual(['day:Needs you', 'q1', 'day:Today']);
        expect(one('[data-activity-footer]').textContent).toContain('what needs you first');
        click('[data-activity-needs-first]');
        expect(shown()[0]).toBe('r1');
        expect(one('[data-activity-footer]').textContent).toContain('newest first');
    });

    it('nothing needs the person: the press would do nothing, so it cannot be pressed, and says why', () => {
        draw([]);
        const press = one('[data-activity-needs-first]') as HTMLButtonElement;
        expect(press.disabled).toBe(true);
        expect(press.title).toBe('Nothing here needs you');
    });

    it('Unseen only shows what is new; Clear all then clears only that', () => {
        const onClear = draw();
        click('[data-activity-unseen-only]');
        expect(one('[data-activity-unseen-only]').getAttribute('aria-pressed')).toBe('true');
        expect(shown()).toEqual(['r1', 'f1', 's1', 'day:Thu 17 Dec', 'q1']);
        expect(one('[data-activity-clear-all]').title).toContain('Take the rows shown off this list.');
        click('[data-activity-clear-all]');
        expect(onClear).toHaveBeenLastCalledWith(['r1', 'f1', 's1', 'q1']);
    });

    it('Search shows what holds the words while they are typed; Clear all clears only that', () => {
        const onClear = draw();
        type('atlas');
        expect(shown()).toEqual(['day:Yesterday', 'r2', 'day:Thu 17 Dec', 'p2']);
        expect(one('[data-activity-clear-all]').title).toContain('Take the rows shown off this list.');
        click('[data-activity-clear-all]');
        expect(onClear).toHaveBeenLastCalledWith(['r2', 'p2']);
        type('');
        expect(shown()).toContain('r1');
    });

    it('nothing left: a sentence that says which control hides the rest', () => {
        draw();
        type('no such thing');
        expect(one('[data-activity-empty]').textContent).toBe('Nothing here matches “no such thing”.');
        type('atlas');
        click('[data-activity-unseen-only]');
        expect(one('[data-activity-empty]').textContent).toBe('Nothing new here matches “atlas”.');
        type('');
        draw([], cuesOf(EVENTS, EVENTS.map((e) => e.id)));
        expect(one('[data-activity-empty]').textContent).toBe('Nothing new here.');
    });

    it('A ROW HOLDS CELLS, one under each column\'s head, and a day line is one cell over all of them', () => {
        draw();
        const heads = [...host.querySelectorAll('[role="columnheader"]')].map((e) => e.getAttribute('data-activity-col'));
        expect(heads).toHaveLength(7);
        const rows = [...host.querySelectorAll('[data-activity-row]')];
        expect(rows).toHaveLength(EVENTS.length);
        for (const row of rows) {
            expect([...row.children].map((c) => c.getAttribute('role'))).toEqual(heads.map(() => 'cell'));
            expect([...row.children].map((c) => c.getAttribute('data-activity-col'))).toEqual(heads);
        }
        const days = [...host.querySelectorAll('[data-activity-day]')];
        expect(days.length).toBeGreaterThan(0);
        for (const day of days) expect([...day.children].map((c) => [c.getAttribute('role'), c.getAttribute('aria-colspan')])).toEqual([['cell', '7']]);
        // The column of the dot has no words on screen; a reader is told what it is.
        expect(host.querySelector('[role="columnheader"][data-activity-col="dot"]')!.getAttribute('aria-label')).toBe('New');
    });
});
