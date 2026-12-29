// @vitest-environment happy-dom
import { Switch } from '@particle-academy/react-fancy';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_ANSWER_MS } from '../src/renderer/components/HostButton.js';
import { HostChoice } from '../src/renderer/components/HostChoice.js';

/**
 * A SWITCH, A CHECKBOX AND A LIST THAT ASK THE HOST SAY SO FROM THE CHANGE (Tynn #1285): "Saving…" and off until the host shows what
 * was asked for, not only until it said yes; a no is said beside it, and no answer for 30 s is too. It always shows the host's value.
 */
type Answer = { ok: true } | { ok: false; reason: string };
function gate() { let settle: (v: Answer) => void = () => {}; const answer = new Promise<Answer>((ok) => { settle = ok; }); return { settle, answer }; }
let root: Root; let box: HTMLElement; let n = 0;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; vi.useFakeTimers(); box = document.createElement('div'); document.body.append(box); root = createRoot(box); n += 1; });
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); vi.useRealTimers(); });
const draw = (value: string, run: (to: string) => unknown, at = 1) => act(async () => {
    root.render(<>{Array.from({ length: at }, (_, i) => (
        <HostChoice key={i} action="agent.setting" of={`t${n}`} value={value} run={run}>
            {({ change, busy }) => <select value={value} disabled={busy} onChange={(e) => change(e.target.value)}><option value="a">a</option><option value="b">b</option><option value="c">c</option></select>}
        </HostChoice>
    ))}</>);
});
const list = (i = 0) => [...box.querySelectorAll('select')][i]!;
const pick = (to: string, i = 0) => act(async () => { list(i).value = to; list(i).dispatchEvent(new Event('change', { bubbles: true })); });
const saving = () => box.querySelector('[data-choice-saving]')?.textContent ?? null;
const late = () => box.querySelector('[data-choice-late]')?.textContent ?? null;
const refused = () => document.querySelector<HTMLElement>('[data-action-refused]');
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('from the change to what the host shows', () => {
    it('it is saving at once, shows the host’s value, and a yes alone does not end it', async () => {
        const g = gate(); const run = vi.fn(() => g.answer);
        await draw('a', run);
        expect(saving()).toBeNull();
        await pick('b');
        // Asked once, for that; beside it `run` is told whose work it is, which this one does not read.
        expect(run.mock.calls.map(([to]: unknown[]) => to)).toEqual(['b']);
        expect([saving(), list().disabled, list().value]).toEqual(['Saving…', true, 'a']);
        await act(async () => { g.settle({ ok: true }); });
        expect([saving(), list().disabled]).toEqual(['Saving…', true]);
        await draw('b', run);
        expect([saving(), list().disabled, list().value]).toEqual([null, false, 'b']);
    });

    it('the host may show it before it says yes', async () => {
        const g = gate(); const run = () => g.answer;
        await draw('a', run); await pick('b');
        await draw('b', run);
        await act(async () => { g.settle({ ok: true }); });
        expect(saving()).toBeNull();
    });

    it('changed to something else meanwhile, on another machine: it ends, and shows that', async () => {
        const run = () => Promise.resolve({ ok: true });
        await draw('a', run); await pick('b');
        expect(saving()).toBe('Saving…');
        await draw('c', run);
        expect([saving(), list().value]).toEqual([null, 'c']);
    });

    it('the same setting in two places is one change', async () => {
        const g = gate(); const run = vi.fn(() => g.answer);
        await draw('a', run, 2); await pick('b');
        expect(list(1).disabled).toBe(true);
        expect(run).toHaveBeenCalledTimes(1);
        await act(async () => { g.settle({ ok: false, reason: 'No.' }); });
    });

    it('what it is already is not asked', async () => {
        const run = vi.fn();
        await act(async () => { root.render(<HostChoice action="agent.setting" of={`t${n}`} value={true} run={run}>{({ change }) => <button type="button" onClick={() => change(true)}>x</button>}</HostChoice>); });
        await act(async () => { box.querySelector('button')!.click(); });
        expect(run).not.toHaveBeenCalled();
    });

    it('closed while it waits, and opened again: it is not held for ever', async () => {
        const run = () => Promise.resolve({ ok: true });
        await draw('a', run); await pick('b');
        await act(async () => { root.render(null); });
        await draw('a', run);
        expect([saving(), list().disabled]).toEqual([null, false]);
    });
});

describe('a no, and no answer', () => {
    it('a no is said beside it until it is put away, and it can be changed again', async () => {
        await draw('a', () => Promise.resolve({ ok: false, reason: 'The agent is gone.' }));
        await pick('b');
        expect(refused()?.textContent).toContain('The agent is gone.');
        expect([saving(), list().disabled, list().value]).toEqual([null, false, 'a']);
        await act(async () => { document.querySelector<HTMLElement>('[data-action="refusal-dismiss"]')!.click(); });
        expect(refused()).toBeNull();
    });

    it('no answer, or a yes the host never shows, is said after 30 s, and it can be asked again', async () => {
        const run = vi.fn(() => Promise.resolve({ ok: true }));
        await draw('a', run); await pick('b');
        await pass(NO_ANSWER_MS - 100);
        expect(late()).toBeNull();
        await pass(200);
        expect([saving(), late(), list().disabled]).toEqual([null, 'No answer yet', false]);
        await pick('b');
        expect(run).toHaveBeenCalledTimes(2);
        expect([saving(), late()]).toEqual(['Saving…', null]);
        await draw('b', run);
        expect([saving(), late()]).toEqual([null, null]);
    });
});

it('a list of chosen ones is the same when it holds the same', async () => {
    const run = () => Promise.resolve({ ok: true });
    const of = `t${n}`;
    const show = (value: readonly string[]) => act(async () => { root.render(<HostChoice action="agent.setting" of={of} value={value} run={run}>{({ change, busy }) => <Switch checked={value.includes('x')} disabled={busy} aria-label="x" onCheckedChange={() => change([...value, 'x'])} />}</HostChoice>); });
    await show(['a']);
    await act(async () => { box.querySelector<HTMLElement>('[role="switch"]')!.click(); });
    expect(saving()).toBe('Saving…');
    // Drawn again with a list of its own that says the same: nothing has changed yet.
    await show(['a']);
    expect(saving()).toBe('Saving…');
    await show(['a', 'x']);
    expect(saving()).toBeNull();
});
