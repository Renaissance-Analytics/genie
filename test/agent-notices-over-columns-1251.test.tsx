// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LiveSession } from '../src/core/roster.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import { AgentView } from '../src/renderer/components/AgentView.js';

/**
 * THE AGENT VIEW'S NOTICES OVER ITS FULL WIDTH (Tynn #1251). In the picture at 1280 by 800 with the chat open, the work stream had 66 px
 * between Turns and the Active plan, so a notice in it had a letter to a line and its button cut off. "This chat is not being saved" was
 * moved above the columns first; every other notice of that column stands there too.
 */
const agent = { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared' as const, cwd: '/w/orbit', instructions: null };
const rows: TimedEvent[] = [1, 2].map((n) => ({ id: `a1:${n}`, event: { kind: 'turn' as const, n, by: 'you' as const }, at: 1_000 }));
const APPROVAL = { id: 'appr_1', question: 'php artisan migrate --force', options: [{ id: 'allow', label: 'Allow', tone: 'ok' as const }] };
type Extra = Partial<Parameters<typeof AgentView>[0]>;
const view = (session: Record<string, unknown> = {}, extra: Extra = {}): HTMLElement => {
    const box = document.createElement('div');
    const live = { running: true, turnState: 'idle', startedAt: 1, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, lastDelivery: null, collaborators: null, commsAgeSeconds: null, plan: null, ...session } as unknown as LiveSession;
    box.innerHTML = renderToStaticMarkup(<AgentView agent={agent} session={live} rows={rows} tab="stream" lanes={null} at={null} selectedId={null} turns={2} cost={null} onNavigate={() => {}} onSelect={() => {}} now={() => 2_000}
        workspace={{ id: 'orbit', name: 'orbit', path: '/w/orbit' }} indexStorage={null} {...extra} />);
    return box;
};
const columns = (box: HTMLElement) => box.querySelector('[data-plan-fold]')!.parentElement!;

describe('every notice of the work stream stands above the columns', () => {
    const cases: Array<[string, string, Record<string, unknown>, Extra]> = [
        ['a start that failed', '[data-stream-error]', { failure: { reason: 'ended', start: { cause: 'unknown', words: 'Claude Code quit as it started.', said: [], ended: 'exit code 1' } } }, {}],
        ['a turn that did not finish', '[data-stream-error]', { failure: { reason: 'process_exited' } }, {}],
        ['a start that was refused', '[data-start-refusal]', {}, { startRefusal: 'atlas has no folder to start in.' }],
        ['a start that waits', '[data-start-held]', {}, { startRefusal: 'atlas starts when Claude Code is updated.', startHeld: true }],
        ['a question it stopped at', '[data-approval]', { pendingApproval: APPROVAL }, { chatSubject: null }],
        ['a question answered in the chat', '[data-approval-marker]', { pendingApproval: APPROVAL }, { chatSubject: 'a1' }],
    ];
    it.each(cases)('%s', (_name, selector, session, extra) => {
        const box = view(session, extra);
        const found = [...box.querySelectorAll(selector)];
        expect(found).toHaveLength(1);
        const bar = found[0]!.closest('[data-view-notices]');
        expect(bar).not.toBeNull();
        expect(columns(box).contains(found[0]!)).toBe(false);
        // Directly over the columns, in the same body, and not squeezed by them.
        expect(bar!.parentElement).toBe(columns(box).parentElement);
        expect(bar!.compareDocumentPosition(columns(box)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(bar!.className).toMatch(/shrink-0/);
    });
    it('with nothing to say the bar is empty, so it takes no room; another tab has none', () => {
        const bar = view().querySelector('[data-view-notices]')!;
        expect([bar.childNodes.length, /empty:hidden/.test(bar.className)]).toEqual([0, true]);
        expect(view({}, { tab: 'changes' }).querySelector('[data-view-notices]')).toBeNull();
    });
});
