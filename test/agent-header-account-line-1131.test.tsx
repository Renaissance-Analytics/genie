import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LiveSession } from '../src/core/roster.js';
import { AgentTabsProvider } from '../src/renderer/agent-tabs-context.js';
import { AgentView, type AgentOpsProps } from '../src/renderer/components/AgentView.js';

/**
 * WHAT AN ACCOUNT ASKS OF THE PERSON STAYS ON SCREEN (Tynn #1131; the owner on beta.68, agent "booster"). "Stays on <old>: its
 * conversation can't be opened on <new>" sat in the bar with its two buttons, none of which could give way, and all of it ran past the
 * window's edge. It stands in the row over the work now (Tynn #1664): the words give way, whole in their tooltip, and the buttons are
 * drawn whole. The real window is photographed at 480 px (scripts/calm-bar-cdp.mjs, scripts/usage-on-switch-cdp.mjs U9).
 */
const agent = { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared' as const, cwd: '/w/orbit', instructions: null };
const ops = { mode: 'manual', accessScope: 'self', budgetUsd: null, deletePreview: null, diagnosis: null, lastOutcome: null } as unknown as AgentOpsProps;
const WHY = 'Genie could not look for its chat on this computer';
const staying = {
    running: true, turnState: 'idle', startedAt: 1, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, plan: null,
    account: { id: 'account_1', label: 'Account 1', stays: { id: 'account_2', label: 'Account 2', why: WHY } },
    limit: { state: 'paused', resetsAt: 9_000_000, reason: 'limit' },
} as unknown as LiveSession;
const html = renderToStaticMarkup(
    <AgentTabsProvider agents={[{ id: 'a1', name: 'atlas', state: 'idle' }]}><AgentView agent={agent} session={staying} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={3} cost={null} onNavigate={() => {}} onSelect={() => {}} onStart={() => {}} onStop={() => {}} onTakeOver={() => {}} now={() => 2_000} workspace={{ id: 'ws', name: 'orbit', path: '/w/orbit' }} log={[]} ops={ops}
        onMoveNow={() => {}} onResumeLimit={() => {}}
        strip={{ designed: { tabs: [] }, canDesign: true, hasSettings: true, onView: () => {}, onAdd: () => {}, onOpenAgent: () => {} }} /></AgentTabsProvider>,
);
const plain = html.replace(/&#x27;/g, "'");
/** The class list of the opening tag that carries `attr`. */
const classOf = (attr: RegExp): string[] => {
    const open = html.match(new RegExp(`<(?:span|button|div|nav)\\b[^>]*${attr.source}[^>]*>`))?.[0] ?? '';
    return (/\sclass="([^"]*)"/.exec(open)?.[1] ?? '').split(' ').filter(Boolean);
};
const row = html.slice(html.indexOf('data-agent-row'), html.indexOf('data-view-body'));

describe('what an account asks, in the row over the work (#1131, #1664)', () => {
    it('the hold is said, with Resume now and Restart on <new> now beside it, and none of it in the bar', () => {
        expect(row).toContain('data-row-says="warn"');
        expect(row).toMatch(/data-action="move-now"[^>]*data-fresh="true"/);
        expect(row).toContain('data-action="resume-limit"');
        expect(html.slice(0, html.indexOf('data-agent-row'))).not.toMatch(/data-action="(move-now|resume-limit)"/);
    });

    it('the account it stays on is said to a screen reader in the bar', () => {
        expect(plain).toContain(`Stays on Account 1: ${WHY}`);
        expect(classOf(/data-agent-runs-on="account_1"/)).toContain('sr-only');
    });

    it('the words give way, and keep every one of them in their tooltip', () => {
        const words = classOf(/data-pill="[^"]*"/);
        expect(words).toEqual(expect.arrayContaining(['truncate', 'min-w-[3.25rem]']));
        expect(words).not.toContain('shrink-0');
        expect(row).toMatch(/data-pill="[^"]*"[^>]*title="[^"]+"/);
    });

    it('its buttons keep their words on one line', () => {
        for (const action of [/data-action="move-now"/, /data-action="resume-limit"/]) expect(classOf(action)).toContain('whitespace-nowrap');
    });

    it('Resume now says whose hold it opens: the account the agent is on', () => {
        expect(html).toMatch(/data-action="resume-limit"[^>]*title="Resume now: every agent on Account 1 waiting for its rate limit goes on"|title="Resume now: every agent on Account 1 waiting for its rate limit goes on"[^>]*data-action="resume-limit"/);
    });
});
