// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { workspacePress } from '../src/core/feature-press.js';
import { NO_TERMINALS } from '../src/renderer/bridge.js';
import { hostSays, NO_ANSWER_MS } from '../src/renderer/components/HostButton.js';
import { Workspace } from '../src/renderer/components/Workspace.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * A TAB YOU DESIGNED IS SAVED BY THE HOST (Tynn #1285): each change says so until the host has it, one at a time, and what follows
 * from it (leaving a removed tab, that a panel did not fit) comes only when it is saved.
 */
registerAppIcons();
const KEY = 'workspace_tabs', PANEL = { kind: 'widget', ref: null };
const TWO = { id: 'tab-1', name: 'Ops', layout: 'columns-2', cells: [PANEL, PANEL] }, ONE = { id: 'tab-2', name: 'Notes', layout: 'single', cells: [null] };
let n = 0, id = '';
let root: Root, box: HTMLElement;
let saved: string[], went: string[], answers: ((r: unknown) => void)[], host: (value: string) => void, look: (view: string) => void;
function Page({ first }: { first: string }) {
    const [value, setValue] = useState(first), [view, setView] = useState('tab:tab-1');
    host = setValue; look = setView;
    const settings = { values: { [KEY]: value }, onSet: (_key: string, to: string) => { saved.push(to); return new Promise((done) => { answers.push(done); }); } };
    return <Workspace workspace={{ id, name: 'Orbit', path: '/w/orbit' }} terminals={NO_TERMINALS} view={view as never} rows={[]} ops={{ asleep: false, agentCount: 0, settings } as never} onViewChange={(to: string) => { went.push(to); setView(to); }} />;
}
beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    saved = []; went = []; answers = []; id = `orbit-${n += 1}`;
    box = document.createElement('div'); document.body.append(box); root = createRoot(box);
    await act(async () => { root.render(<Page first={JSON.stringify({ tabs: [TWO, ONE] })} />); });
});
afterEach(async () => { await act(async () => { hostSays({ featuresAtWork: [] }); root.unmount(); }); vi.useRealTimers(); box.remove(); document.body.innerHTML = ''; });
const find = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
const text = (selector: string) => find(selector)?.textContent ?? null;
const click = (selector: string) => act(async () => { find(selector)!.click(); });
const answer = (r: unknown, at = 0) => act(async () => { answers[at]!(r); });
/** The host shows what it was asked to keep. */
const shows = (at = 0) => act(async () => { host(saved[at]!); });
const SAVING = '[data-designer-bar] [data-choice-saving]', LATE = '[data-designer-bar] [data-choice-late]', WHY = '[data-action-refused] span', NOTICE = '[data-designer-notice]';
const off = () => [...document.querySelectorAll<HTMLButtonElement>('[data-layout-option], [data-action="remove-tab"], [data-action="rename-tab"], [data-action="clear-cell"], [data-add-panel]')].map((b) => b.disabled);

describe('a designed tab', () => {
    it('another grid: it says Saving until the host shows it, and takes no other change meanwhile', async () => {
        expect(off().length).toBeGreaterThan(5); expect(new Set(off())).toEqual(new Set([false]));
        await click('[data-layout-option="grid-2x2"]');
        expect([find(SAVING) !== null, new Set(off())]).toEqual([true, new Set([true])]);
        await click('[data-action="remove-tab"]'); await answer({ ok: true });
        expect([saved.length, went, find(SAVING) !== null]).toEqual([1, [], true]);
        await shows();
        expect([find(SAVING), new Set(off()), document.querySelectorAll('[data-cell]').length]).toEqual([null, new Set([false]), 4]);
    });
    it('that a panel did not fit is said when it is saved, not before, and not after a no', async () => {
        await click('[data-layout-option="single"]'); expect(find(NOTICE)).toBeNull();
        await answer({ ok: false, reason: 'The disk is full.' });
        expect([find(NOTICE), text(WHY), document.querySelectorAll('[data-cell]').length]).toEqual([null, 'The disk is full.', 2]);
        await click('[data-layout-option="single"]'); await answer({ ok: true }, 1); await shows(1);
        expect(text(NOTICE)).toBe('1 panel did not fit the new grid and was removed');
        await act(async () => { look('tab:tab-2'); });
        expect(find(NOTICE)).toBeNull();
    });
    it('Remove tab leaves it when it is gone; refused, it stays and says why', async () => {
        await click('[data-action="remove-tab"]'); expect([went, find(SAVING) !== null]).toEqual([[], true]);
        await answer({ ok: false, reason: 'The disk is full.' });
        expect([went, find('[data-designed-tab="tab-1"]') !== null, text(WHY)]).toEqual([[], true, 'The disk is full.']);
        await click('[data-action="remove-tab"]');
        // The host shows it before its answer comes: no word about a tab that is not there.
        const seen: Element[] = [], watch = new MutationObserver((all) => { for (const { addedNodes } of all) for (const node of addedNodes) if (node instanceof Element) seen.push(node, ...node.querySelectorAll('*')); });
        watch.observe(box, { childList: true, subtree: true });
        await shows(1); await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); watch.disconnect();
        expect([seen.length > 0, seen.some((e) => e.hasAttribute('data-designed-tab-missing'))]).toEqual([true, false]);
        await answer({ ok: true }, 1);
        expect(went).toEqual(['home']);
    });
    it('a removed tab is left at the host’s yes, before it goes from the list: its address is no page any more then', async () => {
        await click('[data-action="remove-tab"]'); await answer({ ok: true });
        expect([went, find('[data-workspace-tab="home"]')?.getAttribute('aria-selected')]).toEqual([['home'], 'true']);
        await shows(); expect(went).toEqual(['home']);
    });
    it('gone to another tab meanwhile: removing the first one does not take the person away from it', async () => {
        await click('[data-action="remove-tab"]'); await act(async () => { look('tab:tab-2'); }); await answer({ ok: true }); await shows();
        expect([went, find('[data-designed-tab="tab-2"]') !== null]).toEqual([[], true]);
    });
    it('a panel placed and cleared the same way', async () => {
        await click('[data-cell="1"] [data-action="clear-cell"]'); expect(find(SAVING)).not.toBeNull(); await answer({ ok: true }); await shows();
        await click('[data-cell="1"] [data-add-panel="files"]'); expect(find(SAVING)).not.toBeNull(); await answer({ ok: true }, 1); await shows(1);
        expect([find('[data-cell="1"] [data-panel="files"]') !== null, find(SAVING)]).toEqual([true, null]);
    });
    it('a name that was not saved is still there to try again; saved, it is the tab’s', async () => {
        const rename = async (name: string) => {
            await act(async () => { const el = document.querySelector<HTMLInputElement>('[data-tab-name]')!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, name); el.dispatchEvent(new Event('input', { bubbles: true })); });
            await act(async () => { document.querySelector('[data-tab-name]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
        };
        await click('[data-action="rename-tab"]'); await rename('Metrics');
        expect([saved.length, find(SAVING) !== null]).toEqual([1, true]);
        await answer({ ok: false, reason: 'The disk is full.' });
        expect([document.querySelector<HTMLInputElement>('[data-tab-name]')?.value, text(WHY)]).toEqual(['Metrics', 'The disk is full.']);
        await rename('Metrics'); await answer({ ok: true }, 1); await shows(1);
        expect(text('[data-action="rename-tab"]')).toBe('Metrics');
    });
    it('no answer for 30 seconds is said, and it can be changed again', async () => {
        vi.useFakeTimers(); await click('[data-layout-option="grid-2x2"]'); await act(async () => { vi.advanceTimersByTime(NO_ANSWER_MS); });
        expect([text(LATE), new Set(off())]).toEqual(['No answer yet', new Set([false])]);
    });
    it('changed in another window: it is saving here too', async () => {
        await act(async () => { hostSays({ featuresAtWork: [workspacePress('workspace.setting', id, KEY)] }); });
        expect([find(SAVING) !== null, new Set(off())]).toEqual([true, new Set([true])]);
    });
});
