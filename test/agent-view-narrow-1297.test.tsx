// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BAR_FOLDS_BELOW, barFolds, WORK_FILTERS_BELOW, WORK_KEEP, WORK_NARROW_BELOW } from '../src/core/agent-columns.js';
import type { LiveSession } from '../src/core/roster.js';
import type { StreamEvent } from '../src/core/stream-event.js';
import type { LedgerRow, TimedEvent } from '../src/core/stream-view.js';
import { AgentTabsProvider } from '../src/renderer/agent-tabs-context.js';
import { AgentView, type AgentOpsProps } from '../src/renderer/components/AgentView.js';
import { ChipsRow } from '../src/renderer/components/ChipsRow.js';
import { splitSeconds, StreamRow } from '../src/renderer/components/StreamRow.js';
import { WorkspaceTabs } from '../src/renderer/components/WorkspaceTabs.js';

/**
 * AT 1280 AND AT 1440 PX THE AGENT VIEW'S ROWS CAN BE READ AND ITS BAR IS NOT CROWDED (Tynn #1297, #1306). The view has 552 px
 * and 712, its work 268 and 400; at 1920 they have 1192 and 717, and nothing is drawn differently there. What is drawn in a narrow work column is a container query, so these read the classes
 * that say it; the real pixels, the 25 letters among them, are measured in the real app (scripts/agent-narrow-cdp.mjs).
 */
const NARROW = `@max-[${WORK_NARROW_BELOW}px]/work:`, FILTERS = `@max-[${WORK_FILTERS_BELOW}px]/work:`;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const q = (selector: string) => host.querySelector(selector) as HTMLElement | null;
const classes = (selector: string) => (q(selector)?.getAttribute('class') ?? '').split(/\s+/);

describe('where it starts', () => {
    it('the rows are narrow with the 400 px the work has at 1440, and as ever with the 717 of 1920', () => {
        expect(WORK_NARROW_BELOW).toBeGreaterThan(WORK_KEEP);
        expect(WORK_NARROW_BELOW).toBeLessThan(717);
        // Beside its time, icon, kind and longest end (`+128 −45 applied`) a row on one line needs this much for 25 letters.
        expect(WORK_NARROW_BELOW).toBeGreaterThan(500);
        // Measured: the seven filters with a figure of one digit each, and the find box beside them.
        expect(WORK_FILTERS_BELOW).toBeGreaterThan(754);
        // It is drawn by classes, and a class cannot read a constant: every one of them has its number.
        const said = readdirSync('src/renderer', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx'))
            .map((f) => ({ filters: f.endsWith('ChipsRow.tsx'), below: [...readFileSync(`src/renderer/${f}`, 'utf8').matchAll(/@max-\[(\d+)px\]\/work:/g)].map((m) => Number(m[1])) }));
        const of = (filters: boolean) => said.filter((s) => s.filters === filters).flatMap((s) => s.below);
        expect(of(false).length).toBeGreaterThan(10);
        expect([...new Set(of(false))]).toEqual([WORK_NARROW_BELOW]);
        expect([...new Set(of(true))]).toEqual([WORK_FILTERS_BELOW]);
    });

    it('the bar folds at 1440, 1280 and 1024, never at 1920 or before it is measured', () => {
        expect([barFolds(712), barFolds(552), barFolds(352)]).toEqual([true, true, true]);
        expect([barFolds(1192), barFolds(0), barFolds(null)]).toEqual([false, false, false]);
    });
});

describe('a stream row in a narrow column', () => {
    const at = new Date(2026, 0, 5, 14, 7, 12).getTime();
    const row = (over: Partial<LedgerRow> = {}): LedgerRow => ({
        id: 'r1', at, icon: 'wrench', tone: 'muted', main: 'Bash  npm run build', mono: true, italic: false, clamp: true, expandable: false,
        meta: 'ok · 2.3s', metaTone: 'default', kind: 'Bash', who: null, plus: null, minus: null, tinted: false, inspectable: false, note: null, lane: 'tools', ...over,
    } as LedgerRow);
    const draw = (r: LedgerRow, over: { live?: boolean; expanded?: boolean } = {}) => act(() => root.render(<StreamRow row={r} selected={false} onSelect={() => {}} {...over} />));

    it('the time is hours and minutes, the seconds are the part that goes, the whole is said on hover', () => {
        draw(row());
        const whole = q('[data-time]')!;
        expect(whole.textContent).toMatch(/14.07.12/);
        expect(whole.getAttribute('title')).toBe(whole.textContent);
        expect(q('[data-seconds]')!.textContent).toMatch(/^\D12$/);
        expect(classes('[data-seconds]')).toContain(`${NARROW}hidden`);
    });

    it('the seconds are found in every way a clock is written', () => {
        expect(splitSeconds('14:07:12')).toEqual(['14:07', ':12']);
        expect(splitSeconds('14.07.12')).toEqual(['14.07', '.12']);
        expect(splitSeconds('14 h 07 min 12 s')).toEqual(['14 h 07', ' min 12 s']);
        expect(splitSeconds('12')).toEqual(['12', '']);
    });

    it('the kind column goes: the icon and the words say it', () => {
        draw(row());
        expect(classes('[data-kind="Bash"]')).toContain(`${NARROW}hidden`);
    });

    it('what happened may take two lines; a thought still arriving stays on one', () => {
        draw(row());
        for (const c of ['line-clamp-2', 'whitespace-normal']) expect(classes('[data-main]')).toContain(`${NARROW}${c}`);
        draw(row({ kind: 'think' }), { live: true });
        expect(classes('[data-main]')).toContain('truncate');
        expect(classes('[data-main]')).not.toContain(`${NARROW}line-clamp-2`);
    });

    it('an opened thought is never cut to two lines', () => {
        draw(row({ main: 'I will', full: 'I will look at the notes, then the tests, then the rest.', expandable: true, kind: 'think' }), { expanded: true });
        expect(q('[data-thought-full]')).not.toBeNull();
        expect(classes('[data-main]')).not.toContain(`${NARROW}line-clamp-2`);
    });

    it('how it ended stands under what happened, in its column: the edit’s lines, the note and the result together', () => {
        draw(row({ plus: 3, minus: 1, note: '(arguments not reported)' }));
        const end = q('[data-row-end]')!;
        for (const part of ['[data-plus]', '[data-minus]', '[data-note]', '[data-meta]']) expect(end.querySelector(part)).not.toBeNull();
        expect(classes('[data-row-end]')).toEqual(expect.arrayContaining(['contents', `${NARROW}flex`, `${NARROW}col-start-3`]));
        expect(classes('[data-stream-row]')).toContain(`${NARROW}grid`);
    });

    it('a row with nothing to say at its end has no empty line under it', () => {
        draw(row({ meta: null }));
        expect(q('[data-row-end]')).toBeNull();
    });
});

it('the filters are all in view in a narrow column, under the find box, and go to a second line at any width before one is cut', () => {
    act(() => root.render(<ChipsRow chips={[{ id: 'all', label: 'All', n: 4, on: true }, { id: 'tools', label: 'Tools', n: 3, on: false }]} selected={null} onChange={() => {}} />));
    expect(classes('[data-chips]')).toEqual(expect.arrayContaining(['h-auto', `${FILTERS}flex-wrap`]));
    expect(classes('[data-chip-lane]')).toEqual(expect.arrayContaining(['flex-wrap', `${FILTERS}basis-full`]));
    expect(classes('[data-chip-lane]')).not.toContain('overflow-x-auto');
    // The row grows with them, and is as high as ever with one line.
    expect(classes('[data-chips]')).toContain('min-h-11');
    expect(classes('[data-chips]')).not.toContain('h-11');
    expect(classes('[data-find-box]')).toEqual(expect.arrayContaining([`${FILTERS}order-first`, `${FILTERS}w-full`]));
});

describe('the bar', () => {
    const agent = { id: 'a1', name: 'sable', provider: 'claude', fidelity: 'declared' as const, cwd: '/w/docs', instructions: null };
    const ops = { mode: 'manual', accessScope: 'self', budgetUsd: null, deletePreview: null, diagnosis: null, lastOutcome: null, onRestart: () => {} } as unknown as AgentOpsProps;
    const session = (account: object) => ({ running: true, turnState: 'working', startedAt: 1, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, lastDelivery: null, collaborators: null, commsAgeSeconds: null, plan: null, account: { id: 'account_1', label: 'Account 1', ...account } }) as unknown as LiveSession;
    const rows: TimedEvent[] = [{ id: 'a1:0', event: { kind: 'turn', n: 1, by: 'you' } as StreamEvent, at: 1_000 }];
    const moved = vi.fn(async () => ({ ok: true }));
    const draw = (width: number, over: { account?: object; ops?: boolean } = {}) => act(() => root.render(
        <AgentTabsProvider agents={[{ id: 'a1', name: 'sable', state: 'working' }]}><AgentView agent={agent} session={session(over.account ?? {})} rows={rows} tab="stream" lanes={null} at={null} selectedId={null} turns={1} cost={null} onNavigate={() => {}} onSelect={() => {}} onTakeOver={() => {}} onMoveNow={moved} now={() => 2_000}
            {...(over.ops === false ? {} : { ops })} width={width}
            strip={{ designed: { tabs: [] }, canDesign: true, hasSettings: true, onView: () => {}, onAdd: () => {}, onOpenAgent: () => {} }} /></AgentTabsProvider>,
    ));
    const openMenu = () => act(() => { q('[data-action="agent-more"]')!.click(); });
    const line = () => document.querySelector('[data-menu-account]')?.textContent ?? null;

    it.each([552, 712])('in a view of %i px (1280, 1440) the account’s words are at the top of the ⋯ menu, and in the bar for a screen reader only', (width) => {
        draw(width);
        expect(classes('[data-agent-runs-on]')).toContain('sr-only');
        expect(classes('[data-account-line]')).not.toContain('px-1.5');
        openMenu();
        expect(line()).toBe('On Account 1');
    });

    it('at 1920 they are in the bar as before, and not in the menu', () => {
        draw(1192);
        expect(classes('[data-agent-runs-on]')).not.toContain('sr-only');
        openMenu();
        expect(line()).toBeNull();
    });

    const HOLDS = { movesTo: { id: 'account_2', label: 'Account 2', holds: { helpers: 2, commands: 1, until: 1 } } };
    it('in a wide bar the words of a move that its helpers hold stand apart from the icons on both sides, with Move now beside them (Tynn #1542)', () => {
        draw(1192, { account: HOLDS });
        expect(q('[data-agent-runs-on]')!.textContent).toContain('Switching to Account 2 when its 2 helpers and its command are done');
        expect(classes('[data-account-line]')).toContain('px-1.5');
        expect(q('[data-account-line] [data-action="move-held"]')?.textContent).toBe('Move now');
        openMenu();
        expect([line(), document.querySelector('[data-menu-move-held]')]).toEqual([null, null]);
    });

    it.each([552, 712])('at %i px they are in the menu, whole, over Move now, and the bar stays as it was (Tynn #1643, #1542)', (width) => {
        draw(width);
        const before = q('[data-account-line]')!.className;
        draw(width, { account: HOLDS });
        expect([q('[data-account-line]')!.className, q('[data-account-line] button')]).toEqual([before, null]);
        openMenu();
        expect(line()).toMatch(/^Switching to Account 2 when its 2 helpers and its command are done, by .+ at the latest$/);
        act(() => { document.querySelector<HTMLElement>('[data-menu-move-held]')!.click(); });
        expect(moved).toHaveBeenCalledWith('a1');
    });

    it.each([['once it is quiet', { whenQuiet: true }, 'Switching to Account 2 when it is quiet'], ['with its next work', { withWork: true }, 'Switching to Account 2 with its next work']])('that it moves %s only tells: in the menu too, and nothing in the bar moves for it (Tynn #1643)', (_when, how, words) => {
        draw(712, { account: { movesTo: { id: 'account_2', label: 'Account 2', ...how } } });
        expect([classes('[data-agent-runs-on]').includes('sr-only'), q('[data-agent-runs-on]')!.textContent]).toEqual([true, words]);
        openMenu();
        expect(line()).toBe(words);
    });

    it('CONTROL: a move under way stays in the bar', () => {
        draw(712, { account: { movesTo: { id: 'account_2', label: 'Account 2' } } });
        expect(classes('[data-agent-runs-on]')).not.toContain('sr-only');
    });

    it('an account that asks for the person’s attention stays in the bar at every width', () => {
        draw(552, { account: { stays: { id: 'account_2', label: 'Account 2', why: 'it is signed out' } } });
        expect(classes('[data-agent-runs-on]')).not.toContain('sr-only');
        expect(q('[data-agent-runs-on]')!.textContent).toContain('Stays on Account 1');
    });

    it('with no ⋯ menu the words stay in the bar: nothing is lost', () => {
        draw(552, { ops: false });
        expect(q('[data-action="agent-more"]')).toBeNull();
        expect(classes('[data-agent-runs-on]')).not.toContain('sr-only');
    });

    it('its other controls are there at 1280 and at 1440 as they are at 1920', () => {
        const controls = () => [...host.querySelectorAll('[data-top-bar] [data-action], [data-top-bar] [data-tab]')].map((el) => el.getAttribute('data-action') ?? el.getAttribute('data-tab'));
        draw(1192);
        const wide = controls();
        expect(wide).toContain('take-over');
        for (const width of [712, 552]) { draw(width); expect(controls()).toEqual(wide); }
    });

    it('an agent that offers Start keeps no empty place for Stop beside it; one that runs, with no turn, does', () => {
        act(() => root.render(
            <AgentTabsProvider agents={[{ id: 'a1', name: 'sable', state: 'idle' }]}><AgentView agent={agent} session={null} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={0} cost={null} onNavigate={() => {}} onSelect={() => {}} onTakeOver={() => {}} now={() => 2_000} onStart={() => {}} onCancelTurn={() => {}} ops={ops} width={552}
                strip={{ designed: { tabs: [] }, canDesign: true, hasSettings: true, onView: () => {}, onAdd: () => {}, onOpenAgent: () => {} }} /></AgentTabsProvider>,
        ));
        expect(q('[data-action="start"]')).not.toBeNull();
        expect(q('[data-stop-slot]')).toBeNull();
        act(() => root.render(
            <AgentTabsProvider agents={[{ id: 'a1', name: 'sable', state: 'idle' }]}><AgentView agent={agent} session={{ ...session({}), turnState: 'idle' }} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={0} cost={null} onNavigate={() => {}} onSelect={() => {}} onTakeOver={() => {}} now={() => 2_000} onStart={() => {}} onCancelTurn={() => {}} ops={ops} width={552}
                strip={{ designed: { tabs: [] }, canDesign: true, hasSettings: true, onView: () => {}, onAdd: () => {}, onOpenAgent: () => {} }} /></AgentTabsProvider>,
        ));
        expect(q('[data-action="start"]')).toBeNull();
        expect(q('[data-stop-slot]')).not.toBeNull();
    });

    it('in a narrow bar the tabs keep room for the agent’s name, and draw no scrollbar over it', () => {
        draw(552);
        expect(classes('[data-bar-tabs]')).toEqual(expect.arrayContaining([`@max-[${BAR_FOLDS_BELOW}px]:min-w-[min(11rem,100%)]`, '[scrollbar-width:none]!', '[&_*]:[scrollbar-width:none]!']));
        expect(q('[data-tab-name]')!.textContent).toBe('sable');
        // The name and the button for the tabs out of view fit in those 11 rem together.
        expect(classes('[data-tab-name]')).toEqual(expect.arrayContaining(['@max-[640px]:max-w-24', `@max-[${BAR_FOLDS_BELOW}px]:max-w-40`, `@max-[${BAR_FOLDS_BELOW}px]:truncate`]));
    });
});

describe('the selected tab', () => {
    const real = globalThis.ResizeObserver, scroll = Element.prototype.scrollIntoView;
    let sized: Array<() => void>, shown: number;
    beforeEach(() => {
        sized = []; shown = 0;
        Element.prototype.scrollIntoView = () => { shown += 1; };
        globalThis.ResizeObserver = class { constructor(cb: () => void) { sized.push(cb); } observe() {} unobserve() {} disconnect() { sized = []; } } as unknown as typeof ResizeObserver;
    });
    afterEach(() => { globalThis.ResizeObserver = real; Element.prototype.scrollIntoView = scroll; });

    it('is brought into view again when the strip changes its width, not when it is only drawn again', () => {
        const draw = () => act(() => root.render(<WorkspaceTabs designed={{ tabs: [] }} agents={[{ id: 'a1', name: 'sable', state: 'idle' }]} current={{ kind: 'agent', id: 'a1' }} canDesign hasSettings onView={() => {}} onAdd={() => {}} onOpenAgent={() => {}} />));
        draw(); draw();
        expect(shown).toBe(1);
        act(() => sized.forEach((cb) => cb()));
        expect(shown).toBe(2);
    });
});
