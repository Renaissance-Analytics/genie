// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AtWork } from '../src/core/at-work.js';
import { pressOfFeature } from '../src/core/feature-press.js';
import { ActButton } from '../src/renderer/components/ActButton.js';
import { HeldLine, HostButton, hostSays, useLetGo, type HostAsk } from '../src/renderer/components/HostButton.js';
import { HostChoice } from '../src/renderer/components/HostChoice.js';
import { HostMenu } from '../src/renderer/components/HostMenu.js';
import type { FeatureAction } from '../src/renderer/features.js';

/**
 * WHAT IS HELD UP IS SAID INSIDE ITS ROW (Tynn #1285): a box over the page lay on the next row and on the icon bar, over what can be
 * pressed. In the line the row has for it, in place of what stands there; without one the row grows, in the window that pressed alone.
 */
let root: Root; let box: HTMLElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { for (const end of open.splice(0)) end(); }); await act(async () => { root.unmount(); hostSays({ featuresAtWork: [] }); }); box.remove(); });

const ASK: FeatureAction = { kind: 'toolchain.setDefault', lang: 'node', version: '24.1.0' };
const at = { action: 'agent.stop', of: 'x' } as const satisfies HostAsk;
/** Goes on until its test is over: what is under way is the window's, and the next test's window has pressed nothing. */
const open: Array<() => void> = [], never = () => new Promise<void>((done) => { open.push(done); }), noAnswer = () => new Promise<{ ok: true }>((done) => { open.push(() => { done({ ok: true }); }); });
/** The window can take back what waits. */
const Window = ({ children }: { children: ReactNode }) => { useLetGo(() => {}); return children; };
const each: Record<string, [ReactNode, AtWork]> = {
    'a feature button': [<ActButton ask={ASK} onAction={noAnswer}>Make default</ActButton>, pressOfFeature(ASK)],
    'a button': [<HostButton {...at} run={never}>Stop</HostButton>, at as AtWork],
    'a choice': [<HostChoice {...at} value="a" run={never}>{({ change }) => <button type="button" onClick={() => { change('b'); }}>b</button>}</HostChoice>, at as AtWork],
    'a menu': [<HostMenu asks={[at]}>{({ start }) => <button type="button" onClick={() => { void start(at, never); }}>menu</button>}</HostMenu>, at as AtWork],
};
const show = (inRow: ReactNode) => act(async () => { root.render(<Window><ul><li data-own="" className="flex flex-wrap">{inRow}<b>24.1.0</b></li><li><button type="button">Next</button></li></ul></Window>); });
const waits = (work: AtWork | null) => act(async () => { hostSays({ featuresAtWork: work === null ? [] : [{ ...work, waits: 'the Node install', back: true }] }); });
const said = () => [...document.querySelectorAll<HTMLElement>('[data-work-held]')];
const row = () => box.querySelector<HTMLElement>('[data-own]')!;

describe.each(Object.keys(each))('%s', (name) => {
    const [control, work] = each[name]!;
    it('pressed here, in a row with no line for it: said on a line of its own, after everything else in the row', async () => {
        await show(control); await act(async () => { row().querySelector('button')!.click(); }); await waits(work);
        expect(said().map((one) => one.textContent)).toEqual(['Waits for the Node installCancel']);
        expect(said()[0]!.parentElement).toBe(row());
        expect(said()[0]!.className.split(' ')).toEqual(expect.arrayContaining(['order-last', 'basis-full', 'min-w-0']));
        await waits(null); expect(said()).toEqual([]);
    });
    it('pressed by nobody here: nothing is added to the row', async () => {
        await show(control); const before = row().childElementCount; await waits(work);
        expect([said().length, row().childElementCount]).toEqual([0, before]);
    });
    it.each([true, false])('in a row with a line for it, pressed here %s: said there, in place of what stood there, and once', async (pressed) => {
        await show(<>{control}<HeldLine asks={[work]}>none here</HeldLine></>); const before = row().childElementCount;
        if (pressed) await act(async () => { row().querySelector('button')!.click(); });
        await waits(work);
        expect(said().map((one) => [one.textContent, one.parentElement!.hasAttribute('data-held-line')])).toEqual([['Waits for the Node installCancel', true]]);
        expect([row().childElementCount, row().querySelector('.invisible')?.textContent]).toEqual([before, 'none here']);
        await waits(null); expect([said().length, row().querySelector('[data-held-line]')!.textContent]).toEqual([0, 'none here']);
    });
});
it('a button whose row does not say it has it in its title', async () => {
    await show(each['a button']![0]); await waits(at as AtWork);
    expect(row().querySelector('button')!.title).toBe('Waits for the Node install');
});
