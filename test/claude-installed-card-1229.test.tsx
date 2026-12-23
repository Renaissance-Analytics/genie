// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ToolStatus } from '../src/core/toolchain.js';
import { Shell } from '../src/renderer/Shell.js';
import { SettingsSurface, ToolchainSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_SNAPSHOT } from '../src/renderer/bridge.js';
import { EMPTY_FEATURES, type FeatureAction, type FeatureData } from '../src/renderer/features.js';
import { toolchainProblems } from '../src/renderer/toolchain-view.js';

/*
 * The pages that said "Not installed" (Tynn #1229): the Toolchain's card, panel and problems, the Providers page and the
 * first-run page. A Claude Code that is there is never called that; one that is not has the reason and one Install; and
 * opening a page reads again what the last scan could not run.
 */
const tool = (over: Partial<ToolStatus> = {}): ToolStatus => ({ tool: 'claude-code', installed: null, latest: '2.1.300', tone: 'broken', source: null, ...over });
const OWN = 'Claude Code is not installed: Claude desktop and VS Code keep their own copies, and Genie needs Claude Code itself';
const gone = tool({ problem: OWN });
const silent = tool({ tone: 'unknown', present: true, unanswered: true, problem: 'Claude Code is installed and did not answer in time' });
const broken = tool({ present: true, problem: 'Claude Code is installed but does not run' });
const fine = tool({ installed: '2.1.300', tone: 'up-to-date' });
const section = (...tools: ToolStatus[]) => ({ tools, checkedAt: 1 }) as NonNullable<FeatureData['toolchain']>;

let host: HTMLDivElement;
let root: Root;
let sent: FeatureAction[];
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.append(host); root = createRoot(host); sent = []; });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const onAction = async (a: FeatureAction) => { sent.push(a); };
const show = (toolchain: FeatureData['toolchain'], selected?: string) => act(() => root.render(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain }} onAction={onAction} onNavigate={() => {}} {...(selected ? { selected } : {})} />));
const card = () => host.querySelector<HTMLElement>('[data-tool-card="claude-code"]')!;

describe('the card', () => {
    it('not installed, with the apps that keep their own: the sentence, and one Install', () => {
        show(section(gone));
        expect(card().querySelector('[data-tool-problem="claude-code"]')!.textContent).toBe(OWN);
        expect(card().querySelector('[data-in-use="claude-code"]')!.textContent).toBe('Not installed');
        const buttons = [...card().querySelectorAll<HTMLElement>('[data-action="toolchain-repair-cli"]')];
        expect(buttons.map((b) => b.textContent!.trim())).toEqual(['Install']);
        sent = [];
        act(() => buttons[0]!.click());
        expect(sent).toEqual([{ kind: 'toolchain.repairCli', tool: 'claude-code' }]);
    });

    it('there and not running: Repair, and never "Not installed"', () => {
        show(section(broken));
        expect(card().querySelector('[data-action="toolchain-repair-cli"]')!.textContent!.trim()).toBe('Repair');
        expect(card().textContent).toContain('Version not known');
        expect(card().textContent).not.toMatch(/not installed/i);
    });

    it('no answer in time: said, with Check again, which reads it again', () => {
        show(section(silent));
        expect(card().textContent).toContain('Claude Code is installed and did not answer in time');
        expect(card().textContent).not.toMatch(/not installed/i);
        expect(card().querySelector('[data-action="toolchain-repair-cli"]')).toBeNull();
        sent = [];
        const again = card().querySelector<HTMLElement>('[data-action="toolchain-check-again"]')!;
        expect(again.textContent!.trim()).toBe('Check again');
        act(() => again.click());
        expect(sent).toEqual([{ kind: 'toolchain.check' }]);
    });

    it('the strip names each for what it is', () => {
        expect(toolchainProblems(section(gone))).toMatchObject([{ title: 'Claude Code isn\'t installed', label: 'Install', why: OWN }]);
        expect(toolchainProblems(section(broken))).toMatchObject([{ title: 'Claude Code can\'t run', label: 'Repair' }]);
        expect(toolchainProblems(section(silent))).toMatchObject([{ title: 'Claude Code did not answer', label: 'Check again', action: { kind: 'toolchain.check' } }]);
    });

    it('its panel says the same: one that is there is not "not on this machine"', () => {
        const panel = () => host.querySelector<HTMLElement>('[data-toolchain-panel="claude-code"]')!.textContent!;
        show(section(silent), 'claude-code');
        expect(panel()).toContain('did not answer in time');
        expect(panel()).not.toMatch(/not installed|not on this machine/i);
        act(() => root.render(<div />));
        show(section(gone), 'claude-code');
        expect(panel()).toContain('Claude Code is not on this machine.');
    });
});

describe('the page is opened', () => {
    const checks = () => sent.filter((a) => a.kind === 'toolchain.check').length;
    it('a CLI the last scan could not run is read again, once for as long as the page is open', () => {
        show(section(gone));
        expect(checks()).toBe(1);
        show(section(tool({ problem: 'Claude Code is not installed on this machine' })));
        expect(checks()).toBe(1);
    });
    it('so is one that did not answer', () => {
        show(section(silent));
        expect(checks()).toBe(1);
    });
    it('CONTROL: with nothing wrong it asks nothing; never scanned, it scans once', () => {
        show(section(fine));
        expect(checks()).toBe(0);
        act(() => root.render(<div />));
        show(null);
        show(null);
        expect(checks()).toBe(1);
    });

    const providersPage = (toolchain: FeatureData['toolchain']) => act(() => root.render(<SettingsSurface data={{ ...EMPTY_FEATURES, toolchain }} onAction={onAction} onNavigate={() => {}} section="providers" />));
    it('the Providers page reads it again too, once', () => {
        providersPage(section(gone));
        providersPage(section(gone));
        expect(checks()).toBe(1);
    });
    it('CONTROL: the Providers page asks nothing when all is well, or before the first scan', () => {
        providersPage(null);
        providersPage(section(fine));
        expect(checks()).toBe(0);
    });
});

describe('the pages that say what the scan found', () => {
    const page = (route: string, toolchain: FeatureData['toolchain'], workspaces: readonly { id: string; path: string; agentsKnown: boolean }[]) => renderToStaticMarkup(
        <Shell route={route} snapshot={{ ...EMPTY_SNAPSHOT, workspaces: [...workspaces], deckItems: [] }} features={{ ...EMPTY_FEATURES, toolchain }}
            servable={['dashboard', 'agent', 'settings', 'knowledge']} agentDetail={null} agentResolved selectedRowId={null} chatThread={null} pinned={null}
            onNavigate={() => {}} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}} onOpenPalette={() => {}} onSelectRow={() => {}}
            onSend={() => {}} onCloseChat={() => {}} answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={() => {}} now={1} />,
    );
    const claudeRow = (toolchain: FeatureData['toolchain']) => {
        const html = page('genie://settings/providers', toolchain, [{ id: 'w', path: '/w/w', agentsKnown: true }]);
        const at = html.indexOf('data-provider="claude"');
        expect(at).toBeGreaterThan(-1);
        return html.slice(at, html.indexOf('</li>', at));
    };
    it('Providers: one that is there is installed, whether or not it answered; one that is not has its Install', () => {
        for (const there of [silent, broken]) {
            expect(claudeRow(section(there))).toContain('installed');
            expect(claudeRow(section(there))).not.toMatch(/not installed|Install in Toolchain/);
        }
        expect(claudeRow(section(gone))).toContain('Install in Toolchain');
    });
    it('the first-run page: the same', () => {
        const first = (toolchain: FeatureData['toolchain']) => page('genie://dashboard', toolchain, []);
        // Whatever it says of a Claude Code that answers, it says of one that has not answered yet.
        expect(first(section(silent))).toBe(first(section(fine)));
        expect(first(section(gone))).not.toBe(first(section(fine)));
    });
});
