import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LiveSession } from '../src/core/roster.js';
import { AgentTabsProvider } from '../src/renderer/agent-tabs-context.js';
import { AgentView } from '../src/renderer/components/AgentView.js';

/**
 * THE AGENT'S BAR STAYS ONE LINE (the Windows VM's own screenshot, 2026-10-14: at 1024px with the chat pinned, the header
 * broke onto two lines and the "claude · ACP" chip wrapped). REWRITTEN for the one bar (the owner on beta.64, 2026-11-17):
 * the agent's page has no header of its own; its workspace's tab strip is its bar. At the strip's right end stand two controls at
 * most (Tynn #1664), so nothing there has words to wrap; the turn stands in the row under it; the long working-directory path is a
 * tooltip, never a column.
 */
const agent = { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared' as const, cwd: 'C:/Users/example/work/a-long-workspace-folder/repos/app', instructions: null };
const idle = { running: true, turnState: 'idle', startedAt: 1, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, lastDelivery: null, collaborators: null, commsAgeSeconds: null, plan: null } as LiveSession;
const html = renderToStaticMarkup(
    <AgentTabsProvider agents={[{ id: 'a1', name: 'atlas', state: 'idle' }]}><AgentView agent={agent} session={idle} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={0} cost={null} onNavigate={() => {}} onSelect={() => {}} now={() => 2_000} onTakeOver={() => {}} workspace={{ id: 'ws', name: 'genie2-vm', path: '/w/ws' }}
        strip={{ designed: { tabs: [] }, canDesign: true, hasSettings: true, onView: () => {}, onAdd: () => {}, onOpenAgent: () => {} }} /></AgentTabsProvider>,
);
// The opening tag that carries `attr`, its attributes in any order (react-fancy's Button renders its class first).
const classOf = (attr: RegExp): string[] => {
    const open = html.match(new RegExp(`<(?:span|button|div|nav)\\b[^>]*${attr.source}[^>]*>`))?.[0] ?? '';
    return (/\sclass="([^"]*)"/.exec(open)?.[1] ?? '').split(' ');
};

describe('the agent\'s bar', () => {
    it('the turn stands in the row under the bar, on one line', () => {
        expect(html.indexOf('data-pill=')).toBeGreaterThan(html.indexOf('data-agent-row'));
        expect(classOf(/data-pill="[^"]*"/)).toContain('whitespace-nowrap');
        expect(classOf(/data-agent-row=""/)).toEqual(expect.arrayContaining(['h-7', 'shrink-0']));
    });

    // In a column too narrow for both (1024px with the chat pinned leaves the page ~296px) the right end moves to a line of its own.
    it('the tabs keep 6rem and never scroll; the right end wraps on a line of its own rather than spill', () => {
        const bar = classOf(/data-top-bar=""/);
        for (const c of ['flex-wrap', 'min-h-8', '@container']) expect(bar).toContain(c);
        const tabs = classOf(/data-bar-tabs=""/);
        for (const c of ['min-w-[min(6rem,100%)]', 'flex-1', 'overflow-clip', 'h-[31px]']) expect(tabs).toContain(c);
        const end = classOf(/data-bar-trailing=""/);
        for (const c of ['shrink', 'min-w-0', 'max-w-full', 'flex-wrap']) expect(end).toContain(c);
    });

    it('a running turn is its number and its clock; an idle one has no clock', () => {
        const working = { ...idle, turnState: 'working' } as LiveSession;
        const h = renderToStaticMarkup(<AgentView agent={agent} session={working} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={3} cost={null} onNavigate={() => {}} onSelect={() => {}} now={() => 62_000} workspace={{ id: 'ws', name: 'genie2-vm', path: '/w/ws' }} />);
        expect(h).toContain('data-pill="Turn 3 · running" title="Turn 3 · running"');
        expect(h).toMatch(/>Turn 3<\/span><span class="[^"]*font-mono[^"]*">1:01</);
        const row = html.slice(html.indexOf('data-agent-row'), html.indexOf('data-view-body'));
        expect(row).not.toMatch(/>[0-9]+:[0-9][0-9]</);
    });

    it('one menu holds what is done with the agent, named for a screen reader and on hover: nothing to wrap', () => {
        const bar = html.slice(0, html.indexOf('data-agent-row'));
        expect(bar).toMatch(/data-action="agent-more"[^>]*aria-label="atlas: chat, restart, take over and more"/);
        expect(bar).not.toContain('data-action="take-over"');
    });

    it('the working-directory path is the agent tab\'s tooltip, not a column that could push anything', () => {
        expect(html).not.toContain('data-header-path');
        expect(html).toMatch(/data-workspace-tab="agent:a1"[^>]*title="atlas · idle · Claude Code · C:\/Users\/example\/work\/a-long-workspace-folder\/repos\/app"|title="atlas · idle · Claude Code · C:\/Users\/example[^"]*"[^>]*data-workspace-tab="agent:a1"/);
    });
});
