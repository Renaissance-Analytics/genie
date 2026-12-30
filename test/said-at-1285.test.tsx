// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Flash } from '../src/renderer/components/Flash.js';
import { HostButton, NO_ANSWER_MS } from '../src/renderer/components/HostButton.js';
import { HostChoice } from '../src/renderer/components/HostChoice.js';
import { HostRow } from '../src/renderer/components/HostRow.js';
import { RowMenu } from '../src/renderer/components/RowMenu.js';

/**
 * WHAT IS SAID AT A CONTROL LEAVES THE CONTROL AS IT IS (Tynn #1285). Why not, "No answer yet" and "Saved" stand at it in a popover that
 * no press opens: no button without a name goes around it, and nothing tells a screen reader that it opens a dialog.
 */
let root: Root; let box: HTMLElement; let n = 0;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; vi.useFakeTimers(); box = document.createElement('div'); document.body.append(box); root = createRoot(box); n += 1; });
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); vi.useRealTimers(); });
const draw = (node: ReactNode) => act(async () => { root.render(node); });
const press = (el: Element | null | undefined) => { if (!el) throw new Error('nothing to press'); return act(async () => { (el as HTMLElement).click(); }); };
/** Each button's name, and what it says it opens. */
const buttons = () => [...box.querySelectorAll('button')].map((b) => [b.textContent?.trim() || b.getAttribute('aria-label'), b.getAttribute('aria-haspopup'), b.getAttribute('aria-expanded')]);
const no = async () => ({ ok: false, reason: 'It is in use.' });
const roles = () => [...document.querySelectorAll('[data-react-fancy-popover]')].map((p) => p.getAttribute('role'));

describe('one control, and no button around it', () => {
    it('a button', async () => {
        await draw(<HostButton action="agent.stop" of={`b${n}`} run={no}>Stop</HostButton>);
        expect(buttons()).toEqual([['Stop', null, null]]);
        await press(box.querySelector('button'));
        expect([roles(), buttons()]).toEqual([['alert'], [['Stop', null, null]]]);
    });
    it('a row’s menu opens a menu, and nothing else', async () => {
        await draw(<RowMenu label="More for Lab" items={[{ id: 'a', label: 'A', icon: 'x', acts: [] }]} asks={{ a: { action: 'accounts.remove', of: `m${n}` } }} onRun={no} />);
        expect(buttons()).toEqual([['More for Lab', 'menu', 'false']]);
        await press(box.querySelector('button'));
        await press(document.querySelector('[data-row-item="a"]')?.closest('[role="menuitem"]'));
        expect([roles(), buttons().length]).toEqual([['alert'], 1]);
    });
    it('a list', async () => {
        await draw(<HostChoice action="agent.setting" of={`c${n}`} value="a" run={no}>{({ change }) => <select value="a" onChange={(e) => change(e.target.value)}><option value="a">a</option><option value="b">b</option></select>}</HostChoice>);
        expect([buttons(), box.querySelector('select')!.closest('button')]).toEqual([[], null]);
        await act(async () => { const list = box.querySelector('select')!; list.value = 'b'; list.dispatchEvent(new Event('change', { bubbles: true })); });
        expect([roles(), buttons()]).toEqual([['alert'], []]);
    });
    it('a row of the sidebar', async () => {
        await draw(<HostRow action="workspace.wake" of={`s${n}`} run={no}>{({ press: ask }) => <button type="button" onClick={ask}>Lab</button>}</HostRow>);
        expect(buttons()).toEqual([['Lab', null, null]]);
        await press(box.querySelector('button'));
        expect([roles(), buttons()]).toEqual([['alert'], [['Lab', null, null]]]);
    });
    it('a confirmation, with something in it and alone', async () => {
        await draw(<><Flash note="Saved" /><Flash note="Opened"><button type="button">Open</button></Flash></>);
        expect([roles(), buttons()]).toEqual([['status', 'status'], [['Open', null, null]]]);
    });
});

it('that no answer came is told, not alarmed about', async () => {
    await draw(<HostButton action="agent.stop" of={`w${n}`} icon="x" aria-label="Stop" run={() => new Promise(() => {})} />);
    await press(box.querySelector('button'));
    await act(async () => { await vi.advanceTimersByTimeAsync(NO_ANSWER_MS + 100); });
    expect([roles(), document.querySelector('[data-action-waits]')?.textContent]).toEqual([['status'], 'No answer yet']);
});

it('its place is the control itself: a ref given to the button still holds it', async () => {
    const own = { current: null as HTMLButtonElement | null };
    await draw(<HostButton ref={own} action="agent.stop" of={`r${n}`} run={no}>Stop</HostButton>);
    expect(own.current).toBe(box.querySelector('button'));
    await draw(null);
    expect(own.current).toBeNull();
});
