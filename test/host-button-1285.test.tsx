// @vitest-environment happy-dom
import { Icon } from '@particle-academy/react-fancy';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TurnStop } from '../src/renderer/components/TurnStop.js';
import { HostButton, NO_ANSWER_MS, type HostButtonProps } from '../src/renderer/components/HostButton.js';

/**
 * A BUTTON THAT ASKS THE HOST SAYS SO FROM THE PRESS (Tynn #1285): working at once and pressed only once, then its result or
 * the reason, where the button is. No answer for 30 s is said too; only what is safe to repeat can be pressed again.
 */
function gate<T>() { let settle: (v: T) => void = () => {}; let fail: (e: Error) => void = () => {}; const answer = new Promise<T>((ok, no) => { settle = ok; fail = no; }); return { settle, fail, answer }; }
let root: Root; let box: HTMLElement; let n = 0;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; vi.useFakeTimers(); box = document.createElement('div'); document.body.append(box); root = createRoot(box); n += 1; });
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); vi.useRealTimers(); });
// Work is kept by what it is and whose, so each test has its own.
const draw = (props: Partial<HostButtonProps> & Pick<HostButtonProps, 'action' | 'run'>, twice = false) => act(async () => {
    const one = <HostButton of={`t${n}`} {...props}>Do it</HostButton>;
    root.render(<>{one}{twice ? <HostButton of={`t${n}`} {...props}>Do it</HostButton> : null}</>);
});
const button = (i = 0) => [...box.querySelectorAll<HTMLButtonElement>('[data-host-action]')][i]!;
const press = (i = 0) => act(async () => { button(i).click(); });
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const refused = () => document.querySelector<HTMLElement>('[data-action-refused]');
const works = (b: HTMLButtonElement) => b.getAttribute('aria-busy') === 'true' && b.disabled && b.querySelector('.animate-spin') !== null;

describe('from the press to the answer', () => {
    it('it works at once, takes one press, and is itself again when the answer comes', async () => {
        const g = gate<void>(); const run = vi.fn(() => g.answer);
        await draw({ action: 'agent.stop', run });
        expect(works(button())).toBe(false);
        // Twice before React has drawn anything: asked once.
        await act(async () => { button().click(); button().click(); });
        expect(run).toHaveBeenCalledTimes(1);
        expect(works(button())).toBe(true);
        await act(async () => { g.settle(); });
        expect(works(button())).toBe(false);
        expect(refused()).toBeNull();
        await press();
        expect(run).toHaveBeenCalledTimes(2);
    });

    it('the same action on the same one is one piece of work, wherever its button is', async () => {
        const g = gate<void>(); const run = vi.fn(() => g.answer);
        await draw({ action: 'agent.stop', run }, true);
        await press(0);
        expect(works(button(1))).toBe(true);
        // Closed and opened again meanwhile: still at work.
        await act(async () => { root.render(null); });
        await draw({ action: 'agent.stop', run });
        expect(works(button())).toBe(true);
        // Another agent's is its own.
        await draw({ action: 'agent.stop', of: `other${n}`, run });
        expect(works(button())).toBe(false);
        await act(async () => { g.settle(); });
    });
});

describe('a no', () => {
    it.each<[string, () => unknown]>([
        ['an answer that refuses', () => Promise.resolve({ ok: false, reason: 'The agent is not running.' })],
        ['a call that fails', () => Promise.reject(new Error("Error invoking remote method 'x': Error: The agent is not running."))],
        ['a call that throws', () => { throw new Error('The agent is not running.'); }],
    ])('%s is said at the button, until it is put away', async (_name, run) => {
        await draw({ action: 'agent.stop', run });
        await press();
        expect(refused()?.textContent).toContain('The agent is not running.');
        expect(refused()?.textContent).not.toContain('invoking');
        await pass(120_000);
        expect(refused()).not.toBeNull();
        // A press elsewhere on the page is not putting it away.
        await act(async () => { document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); document.body.click(); });
        expect(refused()).not.toBeNull();
        await act(async () => { document.querySelector<HTMLElement>('[data-action="refusal-dismiss"]')!.click(); });
        expect(refused()).toBeNull();
    });

    it('it goes at the next press', async () => {
        const g = gate<void>(); let first = true;
        await draw({ action: 'agent.stop', run: () => { if (first) { first = false; return Promise.resolve({ ok: false, reason: 'Not now.' }); } return g.answer; } });
        await press();
        expect(refused()).not.toBeNull();
        await press();
        expect(refused()).toBeNull();
        await act(async () => { g.settle(); });
    });

    it('a connection that closed before the answer says to look first, not that nothing happened', async () => {
        await draw({ action: 'agent.stop', run: () => Promise.resolve({ ok: false, reason: 'the connection closed' }) });
        await press();
        expect(refused()?.textContent).toContain('The connection closed before an answer came.');
        expect(button().disabled).toBe(false);
    });
});

describe('no answer', () => {
    it('after 30 s it says so and stays where it is; a stop is not sent twice, and a late answer still counts', async () => {
        const g = gate<{ ok: boolean; reason: string }>(); const run = vi.fn(() => g.answer);
        await draw({ action: 'agent.stop', run });
        await press();
        await pass(NO_ANSWER_MS - 100);
        expect(button().textContent).not.toContain('No answer yet');
        await pass(200);
        expect(button().textContent).toContain('No answer yet');
        expect(button().disabled).toBe(true);
        await press();
        expect(run).toHaveBeenCalledTimes(1);
        await act(async () => { g.settle({ ok: false, reason: 'It could not be stopped.' }); });
        expect(refused()?.textContent).toContain('It could not be stopped.');
        expect(button().textContent).toContain('Do it');
    });

    it('a check can be pressed again, and only the newest answer is the button’s', async () => {
        const gates = [gate<unknown>(), gate<unknown>()]; let at = 0; const run = vi.fn(() => gates[at++]!.answer);
        await draw({ action: 'tynn.recheck', run });
        await press();
        await pass(NO_ANSWER_MS + 100);
        expect(button().textContent).toContain('No answer yet');
        expect(button().disabled).toBe(false);
        await press();
        expect(run).toHaveBeenCalledTimes(2);
        expect(works(button())).toBe(true);
        await act(async () => { gates[0]!.fail(new Error('the first one')); });
        expect(works(button())).toBe(true);
        expect(refused()).toBeNull();
        await act(async () => { gates[1]!.settle(undefined); });
        expect(works(button())).toBe(false);
    });
});

describe('a button with an icon and no words', () => {
    const icon = (props: Partial<HostButtonProps> & Pick<HostButtonProps, 'run'>) => act(async () => {
        root.render(<HostButton action="agent.stop" of={`t${n}`} aria-label="Stop agent" {...props}>{'icon' in props ? undefined : <><Icon name="square" size="xs" />{null}</>}</HostButton>);
    });
    const waits = () => document.querySelector<HTMLElement>('[data-action-waits]');

    it.each<[string, Partial<HostButtonProps>]>([['drawn by its child', {}], ['given by name', { icon: 'square' }]])('%s: at work the spinner takes the icon’s place, never beside it', async (_name, props) => {
        const g = gate<void>();
        await icon({ ...props, run: () => g.answer });
        expect(button().querySelectorAll('svg')).toHaveLength(1);
        await press();
        expect(works(button())).toBe(true);
        expect(button().querySelectorAll('svg')).toHaveLength(0);
        // Its box is small: the spinner keeps its size there.
        expect(button().className).toContain('[&>.animate-spin]:shrink-0');
        await act(async () => { g.settle(); });
        expect(button().querySelectorAll('svg')).toHaveLength(1);
        // Nothing of the spinner stays on a button at rest.
        expect(button().outerHTML).not.toContain('animate-spin');
    });

    it('no answer is said beside it, not squeezed into it, and can be put away', async () => {
        const g = gate<{ ok: boolean; reason: string }>();
        await icon({ run: () => g.answer });
        await press();
        expect(waits()).toBeNull();
        await pass(NO_ANSWER_MS + 100);
        expect(button().textContent).toBe('');
        expect(button().querySelectorAll('svg')).toHaveLength(1);
        expect(button().getAttribute('aria-label')).toBe('Stop agent. No answer yet');
        expect(button().disabled).toBe(true);
        expect(waits()?.textContent).toContain('No answer yet');
        await act(async () => { waits()!.querySelector('button')!.click(); });
        expect(waits()).toBeNull();
        expect(button().disabled).toBe(true);
        // Put away or not, the answer is still said.
        await act(async () => { g.settle({ ok: false, reason: 'It could not be stopped.' }); });
        expect(refused()?.textContent).toContain('It could not be stopped.');
        expect(button().getAttribute('aria-label')).toBe('Stop agent');
    });

    it('one with words says it itself, and nothing hangs under it', async () => {
        const g = gate<void>();
        await draw({ action: 'agent.stop', run: () => g.answer });
        await press();
        await pass(NO_ANSWER_MS + 100);
        expect(button().textContent).toContain('No answer yet');
        expect(waits()).toBeNull();
        await act(async () => { g.settle(); });
    });
});

describe('work the host only accepts', () => {
    it('it goes on for as long as the host says it is under way', async () => {
        const run = vi.fn(async () => ({ ok: true }));
        await draw({ action: 'update.download', run });
        await press();
        await draw({ action: 'update.download', run, underWay: true });
        expect(works(button())).toBe(true);
        await pass(NO_ANSWER_MS * 2);
        // The host is speaking, so this is not "no answer".
        expect(button().textContent).not.toContain('No answer yet');
        await press();
        expect(run).toHaveBeenCalledTimes(1);
        await draw({ action: 'update.download', run, underWay: false });
        expect(works(button())).toBe(false);
    });
});

describe('Stop this turn', () => {
    const stop = (onStop: () => unknown, stopping?: boolean) => act(async () => { root.render(<TurnStop of={`t${n}`} onStop={onStop} stopping={stopping} />); });

    it.each([
        ['no-turn', 'That turn has already ended.'],
        ['not-running', 'The agent is not running any more.'],
        ['unsupported', 'This agent cannot stop one turn. Stop agent ends the whole session.'],
        ['refused', 'The agent did not take the stop. The turn may still be running.'],
    ])('a no of %s is said in words', async (reason, words) => {
        await stop(() => Promise.resolve({ ok: false, reason }));
        await press();
        expect(refused()?.textContent).toBe(words);
    });

    it('another reason is said as it came', async () => {
        await stop(() => Promise.resolve({ ok: false, reason: 'this window may only look' }));
        await press();
        expect(refused()?.textContent).toBe('this window may only look');
    });

    it('it goes on after the answer, until the turn has ended', async () => {
        const run = vi.fn(() => Promise.resolve({ ok: true }));
        await stop(run);
        await press();
        expect(works(button())).toBe(false);
        await stop(run, true);
        expect(works(button())).toBe(true);
        await press();
        expect(run).toHaveBeenCalledTimes(1);
    });

    it('both places that draw it are told', async () => {
        const { readFileSync } = await import('node:fs');
        const read = (file: string) => readFileSync(`src/renderer/${file}`, 'utf8');
        expect(read('Shell.tsx')).toContain('turnStopping={chatSession?.stopAsked}');
        expect(read('components/ChatFlyout.tsx')).toContain('stopping={turnStopping}');
        expect(read('components/AgentView.tsx')).toContain('stopping={session?.stopAsked}');
    });
});
