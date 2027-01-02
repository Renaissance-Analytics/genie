// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LiveSession } from '../src/core/roster.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import { AgentView, type AgentOpsProps } from '../src/renderer/components/AgentView.js';
import { pageWithMenu } from './helpers/agent-page.js';
import { control } from './helpers/control-markup.js';

/**
 * THE AGENT VIEW'S HEADER AND RIGHT COLUMN PER THE BOARD. Header (Tynn #1664): `Stop this turn` while a turn runs that can be stopped, and
 * one menu that says what it runs on and holds the actions with their chords (Take over ⌘⇧T, Chat ⌘J) and one Restart while it has a
 * session (genie#1238); the turn in the board's words stands in the row under it. Right column: ONE 380px
 * panel holding the Inspector (when a row is selected) above Plan / Context / Cost — not a 420px Inspector beside a
 * 260px rail.
 */
const agent = { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared' as const, cwd: '/w/tynn' };
const workspace = { id: 'tynn', name: 'Tynn.ai', path: '/w/tynn' };
const running: LiveSession = { running: true, turnState: 'working', startedAt: 1_000_000 - 10_000, pendingApproval: null, failure: null, contextUsed: 38_000, contextSize: 200_000, plan: { step: 4, of: 7, doing: 'Passkey enrolment endpoint' } } as LiveSession;
const broken: LiveSession = { ...running, running: false, turnState: 'failed', failure: { reason: 'ACP stream closed · exit 137', fixes: ['Restart'] } };
const ops: AgentOpsProps = { mode: 'manual', accessScope: 'self', budgetUsd: null, deletePreview: null, diagnosis: null, lastOutcome: null, onRestart: () => {}, onSwitchDriver: () => {}, onDiagnose: () => {}, onPreviewDelete: () => {}, onConfirmDelete: () => {}, onCancelDelete: () => {}, onSetMode: () => {}, onSetAccessScope: () => {}, onSetBudget: () => {} } as unknown as AgentOpsProps;
const toolRow: TimedEvent = { id: 'e1', at: 1_000, event: { kind: 'tool', toolKind: 'execute', name: 'Bash', title: 'php artisan test', status: 'completed', rawInput: '{"command":"php artisan test"}', rawOutput: null, locations: [] } as never };
const render = (props: Partial<Parameters<typeof AgentView>[0]> = {}) =>
    renderToStaticMarkup(<AgentView agent={agent} session={running} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={14} cost={null} onNavigate={() => {}} onSelect={() => {}} onTakeOver={() => {}} now={() => 1_000_000} workspace={workspace} {...props} />);

// REWRITTEN for the one bar (the owner on beta.64, 2026-11-17): no crumbs, the agent's state at the bar's right end.
describe('the bar', () => {
    const page = (props: Partial<Parameters<typeof AgentView>[0]> = {}) => pageWithMenu(<AgentView agent={agent} session={running} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={14} cost={null} onNavigate={() => {}} onSelect={() => {}} onTakeOver={() => {}} now={() => 1_000_000} workspace={workspace} {...props} />);

    it('no crumbs; the pill in turns; the provider with its logo at the head of the menu', () => {
        const { html, head } = page();
        expect(html).not.toContain('data-crumb=');
        expect(html).toContain('data-pill="Turn 14 · running"');
        expect(head!.querySelector('[data-provider-chip="claude"] [data-provider-logo="claude"] svg')).not.toBeNull();
        expect(head!.querySelector('[data-provider-chip]')!.textContent).toBe('Claude Code');
        const observed = page({ agent: { ...agent, fidelity: 'observed', provider: 'aider' }, session: null, tab: 'activity', takeOver: { terminalId: 't', startedAt: 0, lastOutputAt: 1_000_000 - 10_000, bursts: [] } });
        expect(observed.head!.querySelector('[data-provider-chip="aider"] [data-provider-logo="aider"]')).not.toBeNull();
        expect(observed.head!.textContent).toContain(', in a terminal of its own');
        expect(observed.html).toContain('data-pill="Active · last output 10s ago"');
    });

    it('actions by state: Stop this turn while running, ONE Restart running or broken (genie#1238), chords on Take over and Chat; the menu keeps the other verbs', () => {
        const live = page({ ops, session: { ...running, cancelTurn: true }, onCancelTurn: () => {} });
        expect(live.html.split('data-action="stop-turn"').length - 1).toBe(1);
        expect(live.html).not.toContain('data-action="restart"');
        expect(live.items.slice(0, 3)).toEqual(['chat', 'restart', 'take-over']);
        expect(live.menu).toMatch(/Take over<\/span><span[^>]*>[^<]*⌘⇧T/);
        expect(live.menu).toMatch(/Chat<\/span><span[^>]*>[^<]*⌘J/);
        const dead = page({ ops, session: broken });
        expect(dead.html.split('data-action="restart"').length - 1).toBe(1);
        expect(dead.items).not.toContain('restart');
        // The agent's TUI is never called a terminal (Tynn #851): the Broken row offers it as what it is.
        expect(dead.html).toMatch(/<button(?=[^>]*data-action="open-tui-header")[^>]*title="Open the agent’s TUI: diagnostics and logins"/);
        expect(control(dead.html, 'data-action="open-tui-header"')!.text).toBe('Open TUI');
        expect(dead.html).not.toContain('Open terminal');
        expect(dead.html).not.toContain('data-action="stop-turn"');
        expect(dead.html).toContain('data-pill="Broken · ACP stream closed · exit 137"');
    });
});

describe('the right column', () => {
    it('is ONE 380px panel: the Inspector above Plan and Context when a row is selected; Plan and Context alone otherwise; absent before the first turn', () => {
        const withInspector = render({ rows: [toolRow], selectedId: 'e1' });
        expect((withInspector.match(/data-right-column/g) ?? []).length).toBe(1);
        expect(withInspector).toMatch(/data-right-column[^>]*class="[^"]*w-\[380px\]/);
        expect(withInspector).not.toMatch(/w-\[420px\]/);
        expect(withInspector).not.toMatch(/data-right-column[^>]*w-\[260px\]/);
        // The plan is its own column (2026-10-19), AFTER the rail: the Inspector in the rail, then the Active Plan column.
        expect(withInspector).toMatch(/data-right-column[^]*data-inspector=[^]*data-plan-column/);
        const plain = render();
        expect(plain).toContain('data-plan-column');
        expect(plain).not.toContain('data-inspector=');
        expect(render({ session: null, turns: 0 })).not.toContain('data-right-column');
    });
});
