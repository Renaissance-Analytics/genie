// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StartFailure } from '../src/core/claude-start-failure.js';
import { HostButton, hostSays, NO_ANSWER_MS } from '../src/renderer/components/HostButton.js';
import type { RowAction } from '../src/renderer/components/hosting-rows.js';
import { RowMenu } from '../src/renderer/components/RowMenu.js';
import { StartFailureCard, type StartFixAnswer } from '../src/renderer/components/StartFailureCard.js';

/**
 * WORK THAT OUTLIVES WHAT STARTED IT (Tynn #1285): a menu closes with the press, so its button shows the work and says why not; a start
 * that is repaired is shown in the chat and on the agent's page, and in every other window for as long as the host is at it.
 */
type Answer = { ok: true } | { ok: false; reason: string };
function gate<T>() { let settle: (v: T) => void = () => {}; const answer = new Promise<T>((ok) => { settle = ok; }); return { settle, answer }; }
let root: Root; let box: HTMLElement; let n = 0;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; vi.useFakeTimers(); box = document.createElement('div'); document.body.append(box); root = createRoot(box); n += 1; });
afterEach(async () => { await act(async () => { hostSays({ atWork: [] }); root.unmount(); }); box.remove(); vi.useRealTimers(); });
const draw = (node: ReactNode) => act(async () => { root.render(node); });
const click = (el: Element | null | undefined) => { if (!el) throw new Error('nothing to press'); return act(async () => { (el as HTMLElement).click(); }); };
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const says = (atWork: readonly { action: 'accounts.remove'; of: string }[]) => act(async () => { hostSays({ atWork }); });

describe('a row’s menu', () => {
    const ITEMS: readonly RowAction[] = [{ id: 'open', label: 'Open', icon: 'x', acts: [] }, { id: 'remove', label: 'Remove', icon: 'x', acts: [], danger: true, confirm: { title: 'Remove it?', body: 'It goes.', confirmLabel: 'Remove' } }];
    const menu = (onRun: (id: string) => unknown) => draw(<RowMenu items={ITEMS} asks={{ remove: { action: 'accounts.remove', of: `m${n}` } }} onRun={(a) => onRun(a.id)} />);
    const button = () => box.querySelector<HTMLButtonElement>('[data-row-menu]')!;
    const item = async (id: string) => { await click(button()); await click(document.querySelector(`[data-row-item="${id}"]`)?.closest('[role="menuitem"]')); };
    const remove = async () => { await item('remove'); await click(document.querySelector('[data-row-confirm-yes]')); };
    const state = () => [button().getAttribute('aria-busy') === 'true', button().disabled];

    it('works at its button from the yes until the answer; an entry that asks nothing of the host does not', async () => {
        const g = gate<Answer>(); const run = vi.fn((id: string) => (id === 'remove' ? g.answer : undefined));
        await menu(run); await item('open');
        expect(state()).toEqual([false, false]);
        await item('remove');
        // Asked first: nothing has started.
        expect([run.mock.calls.map((c) => c[0]), state()]).toEqual([['open'], [false, false]]);
        await click(document.querySelector('[data-row-confirm-yes]'));
        expect([run.mock.calls.map((c) => c[0]), state()]).toEqual([['open', 'remove'], [true, true]]);
        await act(async () => { g.settle({ ok: true }); });
        expect(state()).toEqual([false, false]);
    });
    it('says why not at its button, until that is put away', async () => {
        await menu(() => Promise.resolve({ ok: false, reason: 'It is in use.' })); await remove();
        const said = document.querySelector('[data-action-refused="accounts.remove"]');
        expect([said?.textContent, state()]).toEqual(['It is in use.', [false, false]]);
        await click(said!.querySelector('[data-action="refusal-dismiss"]'));
        expect(document.querySelector('[data-action-refused]')).toBeNull();
    });
    it('says that no answer came, and then it can be opened again', async () => {
        await menu(() => new Promise(() => {})); await remove(); await pass(NO_ANSWER_MS + 100);
        expect([box.querySelector('[data-menu-late]')?.textContent, state()]).toEqual(['No answer yet', [false, false]]);
    });
    it('shows what another window asked; and what the host does to another one is not shown here', async () => {
        await menu(() => undefined);
        await says([{ action: 'accounts.remove', of: 'another' }]);
        expect(state()).toEqual([false, false]);
        await says([{ action: 'accounts.remove', of: `m${n}` }]);
        expect(state()).toEqual([true, true]);
        await says([]);
        expect(state()).toEqual([false, false]);
    });
});

describe('a button, while the host is at it', () => {
    it('says its own words for it, or keeps the ones it has', async () => {
        const g = gate<Answer>();
        await draw(<><HostButton action="agent.save-chat" of={`w${n}`} busyWords="Saving…" run={() => g.answer}>Save</HostButton><HostButton action="agent.save-chat" of={`w${n}`} run={() => g.answer}>Save</HostButton></>);
        const texts = () => [...box.querySelectorAll('[data-host-action]')].map((b) => b.textContent);
        await click(box.querySelector('[data-host-action]'));
        expect(texts()).toEqual(['Saving…', 'Save']);
        await act(async () => { g.settle({ ok: true }); });
        expect(texts()).toEqual(['Save', 'Save']);
    });
    it('work the host was at for longer than the wait is not "no answer" the moment it ends', async () => {
        const at = (underWay: boolean) => draw(<HostButton action="agent.start-fix" of={`h${n}`} underWay={underWay} run={() => new Promise(() => {})}>Update</HostButton>);
        await at(false); await click(box.querySelector('[data-host-action]')); await at(true);
        await pass(NO_ANSWER_MS * 3);
        expect(box.textContent).toBe('Update');
        await at(false);
        expect([box.textContent, box.querySelector('button')!.getAttribute('aria-busy')]).toEqual(['Update', 'true']);
        await pass(NO_ANSWER_MS + 100);
        expect(box.textContent).toBe('No answer yet');
    });
});

describe('a start that is repaired', () => {
    const old = { cause: 'too-old', words: 'Claude Code is too old.', said: [], ended: null } as unknown as StartFailure;
    const buttons = () => [...box.querySelectorAll<HTMLButtonElement>('[data-action="start-fix"]')];

    it('is one piece of work in the chat and on the agent’s page: both show it, one press starts it', async () => {
        const g = gate<StartFixAnswer>(); const fix = vi.fn(() => g.answer);
        await draw(<><StartFailureCard agentId={`a${n}`} failure={old} onFix={fix} /><StartFailureCard agentId={`a${n}`} failure={old} onFix={fix} /></>);
        await click(buttons()[0]); await click(buttons()[1]);
        expect([fix.mock.calls.length, ...buttons().map((b) => b.getAttribute('aria-busy'))]).toEqual([1, 'true', 'true']);
        await act(async () => { g.settle({ ok: false, reason: 'No network.' }); });
        expect(buttons().map((b) => b.disabled)).toEqual([false, false]);
        // Why not is said where it was pressed.
        expect([...box.querySelectorAll('[data-start-refused]')].map((r) => r.textContent)).toEqual(['No network.']);
    });
    it('is shown in a window that did not ask, for as long as the host updates the program it needs, and for no other program', async () => {
        const at = (...programsAtWork: string[]) => draw(<StartFailureCard agentId={`a${n}`} failure={old} programsAtWork={programsAtWork} onFix={() => Promise.resolve({ ok: true })} />);
        await at('codex');
        expect(buttons()[0]!.disabled).toBe(false);
        await at('claude-code');
        expect([buttons()[0]!.disabled, buttons()[0]!.getAttribute('aria-busy')]).toEqual([true, 'true']);
        // Beside another one, whichever began last (Tynn #1369).
        await at('claude-code', 'php');
        expect(buttons()[0]!.disabled).toBe(true);
        await at();
        expect(buttons()[0]!.disabled).toBe(false);
    });
});
