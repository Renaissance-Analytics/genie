// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { INDEX_COLLAPSED_KEY } from '../src/core/index-column.js';
import type { LiveSession } from '../src/core/roster.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import { AgentView } from '../src/renderer/components/AgentView.js';

/**
 * THE AGENT VIEW'S NOTICES OVER ITS FULL WIDTH (Tynn #1251). In the picture at 1280 by 800 with the chat open, the work stream had 66 px
 * between Turns and the Active plan, and "This chat is not being saved" stood in it: a letter to a line, its button cut off. Every notice
 * of that column stands above the columns now, and the plan gives way where all three do not fit.
 */
const agent = { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared' as const, cwd: '/w/orbit', instructions: null };
const rows: TimedEvent[] = [1, 2].map((n) => ({ id: `a1:${n}`, event: { kind: 'turn' as const, n, by: 'you' as const }, at: 1_000 }));
const APPROVAL = { id: 'appr_1', question: 'php artisan migrate --force', options: [{ id: 'allow', label: 'Allow', tone: 'ok' as const }] };
type Extra = Partial<Parameters<typeof AgentView>[0]>;
const view = (session: Record<string, unknown> = {}, extra: Extra = {}): HTMLElement => {
    const box = document.createElement('div');
    const live = { running: true, turnState: 'idle', startedAt: 1, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, lastDelivery: null, collaborators: null, commsAgeSeconds: null, plan: null, ...session } as unknown as LiveSession;
    box.innerHTML = renderToStaticMarkup(<AgentView agent={agent} session={live} rows={rows} tab="stream" lanes={null} at={null} selectedId={null} turns={2} cost={null} onNavigate={() => {}} onSelect={() => {}} now={() => 2_000}
        workspace={{ id: 'orbit', name: 'orbit', path: '/w/orbit' }} indexStorage={null} onSaveChat={async () => ({ ok: true as const })} {...extra} />);
    return box;
};
const columns = (box: HTMLElement) => box.querySelector('[data-plan-fold]')!.parentElement!;

describe('every notice of the work stream stands above the columns', () => {
    const cases: Array<[string, string, Record<string, unknown>, Extra]> = [
        ['a chat that is not being saved', '[data-chat-not-saved]', { notSaved: { words: 'This chat is not being saved: the disk is full.', label: 'Try again', since: 5, lost: 0 } }, {}],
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

describe('the Active plan gives way where the three columns do not fit', () => {
    const fold = (indexStorage: Extra['indexStorage']) => view({}, { indexStorage }).querySelector('[data-plan-fold]')!.className;
    it('beside the open Turns column it needs 760 px of the view', () => {
        expect(fold(null)).toContain('@min-[760px]:flex');
        expect(fold(null)).not.toContain('@min-[520px]:flex');
    });
    it('CONTROL: beside Turns folded to its numbers, and on a tab without Turns, 520 px as before', () => {
        expect(fold({ getItem: (k: string) => (k === INDEX_COLLAPSED_KEY ? '1' : null), setItem: () => {} })).toContain('@min-[520px]:flex');
        expect(view({}, { tab: 'settings' }).querySelector('[data-plan-fold]')!.className).toContain('@min-[520px]:flex');
    });
});
