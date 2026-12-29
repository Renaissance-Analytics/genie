// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { AtWork } from '../src/core/at-work.js';
import { pressOfFeature } from '../src/core/feature-press.js';
import { ActButton } from '../src/renderer/components/ActButton.js';
import { HostButton, hostSays, type HostAsk } from '../src/renderer/components/HostButton.js';
import { HostChoice } from '../src/renderer/components/HostChoice.js';
import { HostMenu } from '../src/renderer/components/HostMenu.js';
import type { FeatureAction } from '../src/renderer/features.js';

/** WHAT IS HELD UP IS SAID INSIDE ITS ROW (Tynn #1285): a box over the page lay on the next row and on the icon bar, over what can be pressed. */
let root: Root; let box: HTMLElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { root.unmount(); hostSays({ featuresAtWork: [] }); }); box.remove(); });

const ASK: FeatureAction = { kind: 'toolchain.setDefault', lang: 'node', version: '24.1.0' };
const at: HostAsk = { action: 'agent.stop', of: 'x' };
const never = () => new Promise<never>(() => {});
const each: Record<string, [ReactNode, Partial<AtWork>]> = {
    'a feature button': [<ActButton ask={ASK} onAction={never}>Make default</ActButton>, pressOfFeature(ASK)],
    'a button': [<HostButton {...at} run={never}>Stop</HostButton>, at as Partial<AtWork>],
    'a choice': [<HostChoice {...at} value="a" run={never}>{() => <i>a</i>}</HostChoice>, at as Partial<AtWork>],
    'a menu': [<HostMenu asks={[at]}>{() => <i>menu</i>}</HostMenu>, at as Partial<AtWork>],
};
it.each(Object.keys(each))('%s says it in its own row, after everything else there', async (name) => {
    const [control, work] = each[name]!;
    await act(async () => { root.render(<ul><li data-own="" className="flex flex-wrap">{control}<b>24.1.0</b></li><li><button type="button">Next</button></li></ul>); });
    await act(async () => { hostSays({ featuresAtWork: [{ ...work, waits: 'the Node install', back: true } as AtWork] }); });
    const said = [...document.querySelectorAll<HTMLElement>('[data-work-held]')];
    expect(said.map((one) => one.textContent)).toEqual(['Waits for the Node installCancel']);
    expect(said[0]!.parentElement).toBe(box.querySelector('[data-own]'));
    expect(said[0]!.className.split(' ')).toEqual(expect.arrayContaining(['order-last', 'basis-full', 'min-w-0']));
    await act(async () => { hostSays({ featuresAtWork: [] }); });
    expect(document.querySelector('[data-work-held]')).toBeNull();
});
