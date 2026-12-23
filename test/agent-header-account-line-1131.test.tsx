import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LiveSession } from '../src/core/roster.js';
import { AgentView, type AgentOpsProps } from '../src/renderer/components/AgentView.js';
import { WorkspaceTabs } from '../src/renderer/components/WorkspaceTabs.js';

/**
 * THE ACCOUNT LINE STAYS ON SCREEN (Tynn #1131; the owner on beta.68, agent "booster"). The header's account line, "Stays on
 * <old>: its conversation can't be opened on <new>", sat with its Restart on <new> now and Resume now in the bar's actions,
 * every one of them `shrink-0`: the words could not truncate and the group could not wrap, so the line ran past the window's
 * right edge and took the buttons with it. Now the account line is a group of its own that may shrink and wrap: its words
 * truncate (all of them in its tooltip), and its buttons never shrink, so they wrap onto the next line and stay on screen.
 * The real window is photographed at a narrow width in the usage-on-switch row (scripts/usage-on-switch-cdp.mjs, U9).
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
    <AgentView agent={agent} session={staying} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={3} cost={null} onNavigate={() => {}} onSelect={() => {}} onStart={() => {}} onStop={() => {}} onTakeOver={() => {}} now={() => 2_000} workspace={{ id: 'ws', name: 'orbit', path: '/w/orbit' }} log={[]} ops={ops}
        onMoveNow={() => {}} onResumeLimit={() => {}}
        bar={(trailing) => <WorkspaceTabs designed={{ tabs: [] }} agents={[{ id: 'a1', name: 'atlas', state: 'idle' }]} current={{ kind: 'agent', id: 'a1' }} canDesign hasSettings onView={() => {}} onAdd={() => {}} onOpenAgent={() => {}} trailing={trailing} path={agent.cwd} />} />,
);
const plain = html.replace(/&#x27;/g, "'");
/** The class list of the opening tag that carries `attr`. */
const classOf = (attr: RegExp): string[] => {
    const open = html.match(new RegExp(`<(?:span|button|div|nav)\\b[^>]*${attr.source}[^>]*>`))?.[0] ?? '';
    return (/\sclass="([^"]*)"/.exec(open)?.[1] ?? '').split(' ').filter(Boolean);
};
/** The markup inside the element that opens with `attr` (its first closing tag of the same name at its depth). */
const inside = (attr: string): string => {
    const at = html.indexOf(attr);
    if (at < 0) return '';
    const start = html.lastIndexOf('<', at);
    const tag = /^<(\w+)/.exec(html.slice(start))![1]!;
    let depth = 0;
    const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'g');
    re.lastIndex = start;
    for (let m = re.exec(html); m; m = re.exec(html)) {
        depth += m[1] ? -1 : 1;
        if (depth === 0) return html.slice(start, m.index + m[0].length);
    }
    return '';
};

describe('the agent header\'s account line (#1131)', () => {
    it('CONTROL: the header says it stays, with Restart on <new> now and Resume now', () => {
        expect(plain).toContain(`Stays on Account 1: ${WHY}`);
        expect(html).toMatch(/data-action="move-now"[^>]*data-fresh="true"/);
        expect(html).toContain('data-action="resume-limit"');
    });

    it('is a group of its own that may shrink and wrap, holding its words and its buttons', () => {
        const line = classOf(/data-account-line=""/);
        for (const c of ['flex', 'min-w-0', 'max-w-full', 'shrink', 'flex-wrap']) expect(line).toContain(c);
        expect(line).not.toContain('shrink-0');
        const group = inside('data-account-line=""');
        expect(group).toContain('data-agent-runs-on="account_1"');
        expect(group).toContain('data-action="move-now"');
        expect(group).toContain('data-action="resume-limit"');
    });

    it('its words truncate (never a fixed width), and keep every word in their tooltip', () => {
        const words = classOf(/data-agent-runs-on="account_1"/);
        for (const c of ['min-w-0', 'truncate']) expect(words).toContain(c);
        expect(words).not.toContain('shrink-0');
        expect(plain).toMatch(/data-agent-runs-on="account_1"[^>]*title="It did not move to Account 2: Genie could not look for its chat on this computer\. Restart on Account 2 now starts a new chat there\./);
    });

    it('its buttons never shrink or wrap their words: they move to the next line whole', () => {
        for (const action of [/data-action="move-now"/, /data-action="resume-limit"/]) {
            const b = classOf(action);
            expect(b).toContain('shrink-0');
            expect(b).toContain('whitespace-nowrap');
        }
    });

    it('the bar\'s actions may shrink and wrap too, so the line never pushes them past the edge', () => {
        const actions = classOf(/data-bar-actions=""/);
        for (const c of ['min-w-0', 'max-w-full', 'flex-wrap']) expect(actions).toContain(c);
        expect(actions).not.toContain('shrink-0');
    });

    it('Resume now says whose hold it opens: the account the agent is on', () => {
        expect(html).toMatch(/data-action="resume-limit"[^>]*title="Resume now: every agent on Account 1 waiting for its rate limit goes on"|title="Resume now: every agent on Account 1 waiting for its rate limit goes on"[^>]*data-action="resume-limit"/);
    });
});
