// @vitest-environment happy-dom
import { Button, Tooltip } from '@particle-academy/react-fancy';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkspaceTabs } from '../src/renderer/components/WorkspaceTabs.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/*
 * A TOOLTIP NEVER STAYS UP AFTER A QUICK PRESS (Tynn #1309, react-fancy 6.33.3). Arriving on a button and then pressing it, within
 * the moment before its tooltip shows, started two timers in the kit and leaving cleared one: the tooltip opened after the mouse
 * and the focus were gone, and nothing took it away. The clock is a fake one; the real mouse is scripts/tab-tooltips-cdp.mjs.
 */
registerAppIcons();
let host: HTMLDivElement, root: Root;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; vi.useFakeTimers(); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); host.remove(); document.body.innerHTML = ''; });
const q = (s: string) => document.querySelector(s) as HTMLElement;
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
/** From a field of the page, never from `body`: React listens there too once a portal was drawn, and would count one arrival twice. */
const arrive = (to: HTMLElement, from: HTMLElement = q('[data-page]')) => act(() => { from.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: to })); to.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: from })); });
const press = (to: HTMLElement) => act(() => { to.focus(); to.click(); });
const bubbles = () => [...document.querySelectorAll('[data-react-fancy-tooltip]')].map((b) => b.textContent);
const TABS = { tabs: [] };
function Bar({ view }: { view: string }) {
    return <><WorkspaceTabs designed={TABS} agents={[]} current={{ kind: 'view', view }} canDesign={false} hasSettings path="/w/shop" onView={(v) => { root.render(<Bar view={v} />); }} onAdd={() => {}} onOpenAgent={() => {}} /><textarea data-page="" /></>;
}
/** The mouse goes from tab to tab to the page and presses at each; `rest` ms on each before it presses, `after` ms before it goes on. */
function walk(rest: number, after: number) {
    act(() => { root.render(<Bar view="home" />); });
    const files = q('[data-workspace-tab="files"]'), compliance = q('[data-workspace-tab="compliance"]'), page = q('[data-page]');
    arrive(files); wait(rest); press(files); wait(after);
    arrive(compliance, files); wait(rest); press(compliance); wait(after);
    arrive(page, compliance); press(page);
    wait(10_000);
    return bubbles();
}
it('CONTROL resting on a tab shows its tooltip, and going away takes it away', () => {
    act(() => { root.render(<Bar view="home" />); });
    arrive(q('[data-workspace-tab="files"]')); wait(1_000);
    expect(bubbles()).toEqual(['Files']);
    arrive(q('[data-page]'), q('[data-workspace-tab="files"]')); wait(1_000);
    expect(bubbles()).toEqual([]);
});
it('CONTROL slow: 500 ms on each tab, none stays', () => { expect(walk(500, 500)).toEqual([]); });
it('CONTROL quick without a press: none stays', () => {
    act(() => { root.render(<Bar view="home" />); });
    arrive(q('[data-workspace-tab="files"]')); wait(50); arrive(q('[data-page]'), q('[data-workspace-tab="files"]')); wait(10_000);
    expect(bubbles()).toEqual([]);
});
it('QUICK 20 ms before and 60 ms after each press: none stays 10 s later', () => { expect(walk(20, 60)).toEqual([]); });
it('A PERSON 80 ms before and 100 ms after each press: none stays 10 s later', () => { expect(walk(80, 100)).toEqual([]); });
it('CONTROL Fancy alone, arrive and leave within 200 ms, no press: none stays', () => {
    act(() => { root.render(<><Tooltip content="Tip"><Button type="button">One</Button></Tooltip><textarea data-page="" /></>); });
    const one = q('button'); arrive(one); wait(80); arrive(q('[data-page]'), one); wait(10_000);
    expect(bubbles()).toEqual([]);
});
it('FANCY ALONE one button, arrive, press, leave within 200 ms: none stays 10 s later', () => {
    act(() => { root.render(<><Tooltip content="Tip"><Button type="button">One</Button></Tooltip><textarea data-page="" /></>); });
    const one = q('button'); arrive(one); wait(20); press(one); wait(60); arrive(q('[data-page]'), one); press(q('[data-page]')); wait(10_000);
    expect(bubbles()).toEqual([]);
});
