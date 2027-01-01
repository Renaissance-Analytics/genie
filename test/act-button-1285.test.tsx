// @vitest-environment happy-dom
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AtWork } from '../src/core/at-work.js';
import { pressOfFeature } from '../src/core/feature-press.js';
import { forgetHost, type ActOutcome, type FeatureAction, type FeatureData } from '../src/renderer/features.js';

/** A BUTTON FOR ONE FEATURE ACTION (Tynn #1285): at work from the press in this window, and in every other as the host says it. */
const START: FeatureAction = { kind: 'services.start', serviceId: 'svc_1' }, STOP: FeatureAction = { kind: 'services.stop', serviceId: 'svc_1' };
const UPDATE: FeatureAction = { kind: 'services.update', serviceId: 'svc_1' };
async function openWindow() {
    vi.resetModules();
    const react = await import('react');
    const { createRoot } = await import('react-dom/client');
    const { hostSays, NO_ANSWER_MS } = await import('../src/renderer/components/HostButton.js');
    const { ActButton } = await import('../src/renderer/components/ActButton.js');
    const box = document.createElement('div'); document.body.append(box);
    const root: Root = createRoot(box);
    const turn = (run: () => void) => react.act(async () => { run(); await Promise.resolve(); });
    const draw = (onAction: (action: FeatureAction) => Promise<ActOutcome>, asks: readonly FeatureAction[] = [START, STOP]) => turn(() => {
        root.render(react.createElement('div', null, ...asks.map((ask) => react.createElement(ActButton, { key: ask.kind, ask, onAction, 'data-kind': ask.kind } as never, ask.kind))));
    });
    const button = (ask: FeatureAction) => box.querySelector<HTMLButtonElement>(`[data-kind="${ask.kind}"]`)!;
    return { box, turn, draw, button, NO_ANSWER_MS, says: (work: readonly AtWork[] | undefined) => turn(() => { hostSays({ featuresAtWork: work }); }),
        press: (ask: FeatureAction) => turn(() => { button(ask).click(); }), close: () => turn(() => { root.unmount(); box.remove(); }) };
}
type Win = Awaited<ReturnType<typeof openWindow>>;
const wins: Win[] = [];
const open = async () => { const w = await openWindow(); wins.push(w); return w; };
const state = (w: Win, ask: FeatureAction) => [w.button(ask).getAttribute('aria-busy') === 'true', w.button(ask).disabled];
const FREE = [false, false], BUSY = [true, true];
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
afterEach(async () => { for (const w of wins.splice(0)) await w.close(); vi.useRealTimers(); });

it('pressed in one window it works in both, takes no press in the other, leaves Stop alone, and is over in both', async () => {
    const one = await open(), two = await open(); let answer: (r: ActOutcome) => void = () => {};
    const asked = vi.fn((_action: FeatureAction) => new Promise<ActOutcome>((ok) => { answer = ok; }));
    for (const w of [one, two]) await w.draw(asked);
    await one.press(START);
    expect([state(one, START), state(two, START)]).toEqual([BUSY, FREE]);
    for (const w of [one, two]) await w.says([pressOfFeature(START)]);
    expect([state(one, START), state(two, START), state(one, STOP), state(two, STOP)]).toEqual([BUSY, BUSY, FREE, FREE]);
    await two.press(START);
    expect(asked.mock.calls).toEqual([[START]]);
    for (const w of [one, two]) await w.says([]);
    await one.turn(() => { answer({ ok: true }); });
    expect([state(one, START), state(two, START)]).toEqual([FREE, FREE]);
});
it('a host that sends no list: the window that pressed shows it, the other does not, and both go on working', async () => {
    const one = await open(), two = await open(); let answer: (r: ActOutcome) => void = () => {};
    const asked = vi.fn((_action: FeatureAction) => new Promise<ActOutcome>((ok) => { answer = ok; }));
    for (const w of [one, two]) { await w.draw(asked); await w.says(undefined); }
    await one.press(START);
    expect([state(one, START), state(two, START)]).toEqual([BUSY, FREE]);
    await one.turn(() => { answer({ ok: false, reason: 'Docker is not running.' }); });
    expect([state(one, START), document.body.textContent!.includes('Docker is not running.')]).toEqual([FREE, true]);
    await two.press(START);
    expect(asked.mock.calls).toEqual([[START], [START]]);
});
describe('the host is done with it, and its answer', () => {
    it('comes a moment later: why not is still said', async () => {
        const w = await open(); let answer: (r: ActOutcome) => void = () => {};
        await w.draw(() => new Promise((ok) => { answer = ok; }), [UPDATE]);
        await w.press(UPDATE); await w.says([pressOfFeature(UPDATE)]); await w.says([]);
        await w.turn(() => { answer({ ok: false, reason: 'The image was not found.' }); });
        expect([state(w, UPDATE), document.body.textContent!.includes('The image was not found.')]).toEqual([FREE, true]);
    });
    it('never comes: what may not run twice can be pressed again, though only once the host is done', async () => {
        vi.useFakeTimers();
        const w = await open(); const asked = vi.fn(() => new Promise<ActOutcome>(() => {}));
        await w.draw(asked, [UPDATE]); await w.press(UPDATE); await w.says([pressOfFeature(UPDATE)]);
        await w.turn(() => { vi.advanceTimersByTime(w.NO_ANSWER_MS * 3); });
        expect(state(w, UPDATE)).toEqual(BUSY);
        await w.says([]);
        await w.turn(() => { vi.advanceTimersByTime(w.NO_ANSWER_MS + 1); });
        expect(state(w, UPDATE)).toEqual(FREE);
        await w.press(UPDATE);
        expect(asked).toHaveBeenCalledTimes(2);
    });
});
it('what one machine was doing is not shown for another', () => {
    const data = { seq: 4, atWork: [pressOfFeature(START)], settings: { values: { a: true } } } as unknown as FeatureData;
    expect(forgetHost(data)).toEqual({ settings: { values: null, waiting: true } });
});
