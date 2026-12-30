// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settingsSections, type SettingsFacts } from '../src/core/agent-settings-view.js';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { EMPTY_SNAPSHOT, NO_FILES, type GenieSnapshot } from '../src/renderer/bridge.js';
import { AgentView, type AgentOpsProps } from '../src/renderer/components/AgentView.js';
import { Shell } from '../src/renderer/Shell.js';

/**
 * A TERMINAL FOR AN AGENT'S WORKSPACE, AND THE AGENT'S OWN TUI (Tynn #851). The owner: "this terminal button in the agents sidebar should open a
 * terminal to the workspace, not start the TUI version of the agent. that access should be in the settings because it's a
 * diagnostics ui only really and used for logins."
 *
 * - That button went with the sidebar's agents (Tynn #1594). The Dashboard row's menu opens the same: a SHELL in the agent's
 *   WORKSPACE, in a window of its own (Tynn #378, `scratchTerminal`). It never calls Take Over.
 * - The agent's TUI (Take Over) is in the agent's Settings → General, said to be for diagnostics and logins.
 *
 * Interaction is a claim about a live DOM, so the clicks run in happy-dom through the real Shell.
 */

const row = (over: Partial<AgentRow>): AgentRow => ({
    id: 'x', name: 'x', provider: 'claude', workspaceId: 'tynn', fidelity: 'declared', state: 'idle', duration: null, ask: null,
    reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null,
    commsAgeSeconds: null, contextUsed: null, contextSize: null, ...over,
});
const AGENTS: AgentRow[] = [
    row({ id: 'a_tynn', name: 'tynn-one', workspaceId: 'tynn' }),
    row({ id: 'a_fancy', name: 'fancy-one', workspaceId: 'fancy', state: 'working' }),
];

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    window.localStorage.clear();
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
    document.body.innerHTML = '';
    window.localStorage.clear();
});
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };
const click = (el: Element | null | undefined) => { act(() => { (el as HTMLElement).click(); }); };


describe('the Dashboard row’s Open window → Terminal, through the Shell (Tynn #851, the owner’s screenshot)', () => {
    // It opened a whole second Genie window — rail, chat, and a workspace panel saying "No terminals open in Tynn" — not a
    // terminal. It is a shell in the row's workspace, in a window of its own.
    const snapshot: GenieSnapshot = {
        ...EMPTY_SNAPSHOT,
        agents: AGENTS,
        workspaces: [{ id: 'tynn', path: '/w/tynn', agentsKnown: true }, { id: 'fancy', path: '/w/fancy', agentsKnown: true }],
        deckItems: [],
        signals: { flowsRunning: 0, uncollectedMail: 0, githubBlocked: false, osAgentWorking: false },
        workstation: { name: 'alphar', healthy: true },
    };
    let shells: string[];
    let popOuts: string[];
    let takeOvers: string[];
    let files: string[];
    const mount = (over: Record<string, unknown> = {}) => {
        shells = []; popOuts = []; takeOvers = []; files = [];
        act(() => root.render(
            <Shell
                route="genie://dashboard" snapshot={snapshot} servable={['dashboard', 'agent', 'workspace']} agentDetail={null} agentResolved={false}
                selectedRowId={null} chatThread={null} pinned={null} files={NO_FILES} onNavigate={() => {}} onOpenAgent={() => {}} onAddAgent={() => {}}
                onAddWorkspace={() => {}} onOpenPalette={() => {}} onSelectRow={() => {}} onSend={() => {}} onToggleFilesPin={() => {}} onCloseChat={() => {}}
                answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={() => {}}
                onTakeOver={(id: string) => { takeOvers.push(id); }}
                onOpenScratchTerminal={async (workspaceId: string) => { shells.push(workspaceId); return { ok: true as const }; }}
                {...({ onPopOutTerminals: (id: string) => { popOuts.push(id); } } as Record<string, unknown>)}
                onPopOutFiles={(id: string) => { files.push(id); }}
                {...over}
            />,
        ));
    };
    const trigger = (agent: string) => host.querySelector<HTMLButtonElement>(`[data-agent="${agent}"] [data-windows-menu]`);
    const item = (label: string) => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.trim() === label);

    it('Terminal opens a SHELL in the row’s workspace — never a Genie window on its Terminals view, never the TUI', async () => {
        mount();
        click(trigger('a_fancy'));
        click(item('Terminal'));
        await flush();
        expect(shells).toEqual(['fancy']);
        expect(popOuts, 'a second Genie window').toEqual([]);
        expect(takeOvers).toEqual([]);
    });

    it('each row opens its own workspace, and a shell that does not open is said on the row, never a dead press', async () => {
        const asked: string[] = [];
        mount({ onOpenScratchTerminal: async (id: string) => { asked.push(id); return { ok: false as const, reason: 'Terminals are not ready yet.' }; } });
        click(trigger('a_tynn'));
        click(item('Terminal'));
        await flush();
        expect(asked).toEqual(['tynn']);
        // Said at the button that was pressed, and at no other (Tynn #1285).
        const said = [...document.querySelectorAll('[data-action-refused="terminal.open"]')];
        expect(said.map((s) => s.textContent)).toEqual([expect.stringContaining('Terminals are not ready yet.')]);
        expect(trigger('a_fancy')?.getAttribute('title')).toBe('Open in a new window');
    });

    it('CONTROL: Files still opens the row’s Files window', async () => {
        mount();
        click(trigger('a_tynn'));
        click(item('Files'));
        await flush();
        expect(files).toEqual(['tynn']);
        expect(shells).toEqual([]);
    });

    it('a window that cannot open a workspace shell has no live Terminal entry — it does not fall back to a Genie window', async () => {
        mount({ onOpenScratchTerminal: undefined });
        click(trigger('a_fancy'));
        const terminal = item('Terminal');
        if (terminal) click(terminal);
        await flush();
        expect(popOuts).toEqual([]);
        expect(shells).toEqual([]);
    });
});

describe('the agent’s TUI lives in Settings → General', () => {
    const FACTS: SettingsFacts = {
        fidelity: 'declared', provider: 'claude', ops: true, model: true, tools: true, autonomous: true, manageTabs: true,
        drivePages: true, issueWatch: true, persona: true, skills: true,
    };
    const general = (f: SettingsFacts) => settingsSections(f).find((s) => s.id === 'general')?.controls ?? [];

    it('General carries a TUI row, after Run and before Remove, when the window can open one', () => {
        expect(general({ ...FACTS, tui: true } as SettingsFacts)).toEqual(['provider', 'model', 'mode', 'run', 'tui', 'remove']);
    });

    it('CONTROL: a window that cannot open a TUI has no TUI row', () => {
        expect(general({ ...FACTS, tui: false } as SettingsFacts)).not.toContain('tui');
    });

    const agent = { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared' as const, cwd: '/w/tynn' };
    const ops = { mode: 'manual', accessScope: 'self', budgetUsd: null, deletePreview: null, diagnosis: null, lastOutcome: null, onRestart: () => {}, onSwitchDriver: () => {}, onDiagnose: () => {}, onPreviewDelete: () => {}, onConfirmDelete: () => {}, onCancelDelete: () => {}, onSetMode: () => {}, onSetAccessScope: () => {}, onSetBudget: () => {} } as unknown as AgentOpsProps;
    const view = (onTakeOver: ((id: string) => void) | undefined) => (
        <AgentView agent={agent} session={null} rows={[]} tab="settings" lanes={null} at={null} selectedId={null} turns={0} cost={null}
            onNavigate={() => {}} onSelect={() => {}} now={() => 2_000} workspace={{ id: 'tynn', name: 'Tynn.ai', path: '/w/tynn' }} ops={ops}
            {...(onTakeOver ? { onTakeOver } : {})} />
    );

    it('says what it is for, in few words: “Open TUI”, for diagnostics and logins', () => {
        const html = renderToStaticMarkup(view(() => {}));
        const rowAt = html.indexOf('data-settings-row="tui"');
        expect(rowAt, 'the TUI row').toBeGreaterThan(-1);
        const rowHtml = html.slice(rowAt, html.indexOf('</div>', html.indexOf('data-action="open-tui"')));
        expect(rowHtml).toMatch(/<button[^>]*data-action="open-tui"/);
        expect(rowHtml).toContain('Open TUI');
        expect(rowHtml).toMatch(/[Dd]iagnostics and logins/);
    });

    it('pressing it does exactly what the old sidebar button did: Take Over on this agent', () => {
        const opened: string[] = [];
        act(() => root.render(view((id) => opened.push(id))));
        click(host.querySelector('[data-action="open-tui"]'));
        expect(opened).toEqual(['a1']);
    });

    it('CONTROL: a window with no Take Over draws no TUI row', () => {
        expect(renderToStaticMarkup(view(undefined))).not.toContain('data-settings-row="tui"');
    });
});
