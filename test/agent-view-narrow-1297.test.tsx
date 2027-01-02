// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WORK_FILTERS_BELOW, WORK_KEEP, WORK_NARROW_BELOW } from '../src/core/agent-columns.js';
import type { LiveSession } from '../src/core/roster.js';
import type { StreamEvent } from '../src/core/stream-event.js';
import type { LedgerRow, TimedEvent } from '../src/core/stream-view.js';
import { AgentTabsProvider } from '../src/renderer/agent-tabs-context.js';
import { AgentView, type AgentOpsProps } from '../src/renderer/components/AgentView.js';
import { ChipsRow } from '../src/renderer/components/ChipsRow.js';
import { splitSeconds, StreamRow } from '../src/renderer/components/StreamRow.js';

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

    it.each([552, 712, 1192])('in a view of %i px the account’s words are at the head of the ⋯ menu, and in the bar for a screen reader only', (width) => {
        draw(width);
        expect(classes('[data-agent-runs-on]')).toContain('sr-only');
        openMenu();
        expect(line()).toBe('On Account 1');
    });

    const HOLDS = { movesTo: { id: 'account_2', label: 'Account 2', holds: { helpers: 2, commands: 1, until: 1 } } };
    it.each([552, 712, 1192])('in a view of %i px a move that its helpers hold is in the menu, whole, over Move now, and the bar and the row stay as they were (Tynn #1643, #1542)', (width) => {
        const seen = () => ['[data-top-bar]', '[data-agent-row]'].map((s) => [...host.querySelectorAll(`${s} button, ${s} [data-row-says], ${s} [data-agent-pulse]`)].map((el) => `${el.tagName} ${el.className} ${el.getAttribute('data-action') ?? el.getAttribute('data-tab') ?? ''}`));
        draw(width);
        const before = seen();
        draw(width, { account: HOLDS });
        expect(seen()).toEqual(before);
        openMenu();
        expect(line()).toMatch(/^Switching to Account 2 when its 2 helpers and its command are done, by .+ at the latest$/);
        const items = [...document.querySelectorAll('[role="menu"] [data-menu-item]')].map((el) => el.getAttribute('data-menu-item'));
        expect(items[0]).toBe('move-held');
        act(() => { document.querySelector('[data-menu-item="move-held"]')!.closest<HTMLElement>('[role="menuitem"], button')!.click(); });
        expect(moved).toHaveBeenCalledWith('a1');
    });

    it('Move now is not in the menu of one that moves by itself', () => {
        draw(712, { account: { movesTo: { id: 'account_2', label: 'Account 2', whenQuiet: true } } });
        openMenu();
        expect(document.querySelector('[data-menu-item="restart"]')).not.toBeNull();
        expect(document.querySelector('[data-menu-item="move-held"]')).toBeNull();
    });

    it.each([['once it is quiet', { whenQuiet: true }, 'Switching to Account 2 when it is quiet'], ['with its next work', { withWork: true }, 'Switching to Account 2 with its next work']])('that it moves %s only tells: in the menu, and nothing in the bar moves for it (Tynn #1643)', (_when, how, words) => {
        draw(712, { account: { movesTo: { id: 'account_2', label: 'Account 2', ...how } } });
        expect([classes('[data-agent-runs-on]').includes('sr-only'), q('[data-agent-runs-on]')!.textContent]).toEqual([true, words]);
        openMenu();
        expect(line()).toBe(words);
    });

    it('a move under way is said in the row, in the pulse’s place', () => {
        draw(712, { account: { movesTo: { id: 'account_2', label: 'Account 2' } } });
        expect(q('[data-agent-row] [data-row-says="warn"]')!.textContent).toContain('Switching to Account 2');
        expect(q('[data-agent-pulse]')).toBeNull();
    });

    it('an account that asks for the person’s attention is said in the row at every width', () => {
        for (const width of [552, 1192]) {
            draw(width, { account: { stays: { id: 'account_2', label: 'Account 2', why: 'it is signed out' } } });
            expect(q('[data-agent-row] [data-row-says="warn"]')!.textContent).toContain('Stays on Account 1: it is signed out');
        }
    });

    it('its other controls are there at 1280 and at 1440 as they are at 1920', () => {
        const controls = () => [...host.querySelectorAll('[data-top-bar] [data-action], [data-top-bar] [data-tab]')].map((el) => el.getAttribute('data-action') ?? el.getAttribute('data-tab'));
        draw(1192);
        const wide = controls();
        expect(wide).toEqual(['agent-more']);
        for (const width of [712, 552]) { draw(width); expect(controls()).toEqual(wide); }
    });

    it('the turn’s Stop has a place of one width whether or not a turn runs, empty where the chat beside the page has it', () => {
        const page = (turnState: 'idle' | 'working', chatShown: boolean) => act(() => root.render(
            <AgentTabsProvider agents={[{ id: 'a1', name: 'sable', state: 'idle' }]}><AgentView agent={agent} session={{ ...session({}), turnState, cancelTurn: true } as LiveSession} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={0} cost={null} onNavigate={() => {}} onSelect={() => {}} now={() => 2_000} onCancelTurn={() => {}} ops={ops} width={552} chatInView chatShown={chatShown}
                strip={{ designed: { tabs: [] }, canDesign: true, hasSettings: true, onView: () => {}, onAdd: () => {}, onOpenAgent: () => {} }} /></AgentTabsProvider>,
        ));
        page('idle', false);
        expect(classes('[data-turn-place]')).toEqual(expect.arrayContaining(['size-6', 'shrink-0']));
        page('working', false);
        expect(classes('[data-top-bar] [data-action="stop-turn"]')).toEqual(expect.arrayContaining(['size-6', 'shrink-0']));
        for (const state of ['idle', 'working'] as const) { page(state, true); expect([q('[data-top-bar] [data-action="stop-turn"]'), q('[data-top-bar] [data-turn-place]') !== null]).toEqual([null, true]); }
    });

    it('a tab’s name is cut only past 160 px, never by a narrow bar', () => {
        draw(552);
        expect(q('[data-strip-name]')!.textContent).toBe('sable');
        expect(classes('[data-strip-name]')).toEqual(['max-w-40', 'truncate']);
    });
});
