import { Button, Icon, Tabs, Tooltip } from '@particle-academy/react-fancy';
import type { ReactNode } from 'react';
import { workspacePress } from '../../core/feature-press.js';
import { stateWords } from '../../core/hidden-tabs.js';
import { tabStrip, type TabsState } from '../../core/workspace-tabs.js';
import { HiddenTabs, STATE_DOT, type StripTab } from './HiddenTabs.js';
import { HostButton } from './HostButton.js';
import { TynnLogo } from './TynnLogo.js';
import { wsStyle } from '../workspace-colors.js';
import { BAR_ACTION, TopBar } from './TopBar.js';

/**
 * A WORKSPACE'S TAB STRIP (Tynn #282, #805): Dashboard · every agent of the workspace · the tabs you designed · + · Settings — +
 * always just before Settings, Settings always last. The SAME strip on the workspace's own views and over an agent's
 * page: an agent opens INSIDE its workspace (the owner's choice, 2026-10-17 — as in Genie 1), so the workspace, its
 * tabs, Settings and the sibling agents are always one click away. Named tabs, never a shortcut-only door (§4.0): a built-in
 * tab is an icon named by aria-label and a Tooltip (Tynn #945), the others say their names.
 */
export interface WorkspaceTabsProps {
    readonly designed: TabsState;
    /** Every agent of the workspace, running or not (core/workspace-tabs.ts `agentTabsOf`). */
    readonly agents: ReadonlyArray<{ id: string; name: string; state: string }>;
    /** What is on screen: an agent's page, or one of the workspace's views (`home`, `tab:<id>`, `settings`, …). */
    readonly current: { kind: 'agent'; id: string } | { kind: 'view'; view: string };
    /** The + needs somewhere to keep a tab; a + that could not keep anything is not offered. */
    readonly canDesign: boolean;
    readonly hasSettings: boolean;
    /** The workspace is linked to a Tynn project: its GitHub (IssueWatch) view has something to show (Tynn #806). */
    readonly github?: boolean;
    /** The workspace is linked to a Tynn project: its Tynn tab (genie#1295). */
    readonly tynn?: boolean;
    /** This window's host can measure the workspace's disk: its Storage tab (Tynn #697). */
    readonly storage?: boolean;
    /** Items on the ArtBoard waiting for a verdict (Tynn #739): the tab shows the count and is flagged. 0 or absent = no badge. */
    readonly artboardWaiting?: number | undefined;
    readonly onView: (view: string) => void;
    /** Whose tabs these are. */
    readonly workspaceId?: string | undefined;
    readonly onAdd: () => unknown;
    readonly onOpenAgent: (agentId: string) => void;
    /**
     * The workspace's colour (genie#1300): the strip's left edge, and the underline of the tab on screen — the workspace
     * view or the agent — so the agent you are on is shown in its workspace's colour. Absent/`null` = drawn as before.
     */
    readonly color?: string | null | undefined;
    /** Share this workspace through Tynn (Tynn #587): in the strip, so it is there whatever is selected. Absent for a guest. */
    readonly onShare?: (() => void) | undefined;
    /**
     * What is selected puts its status, its own views and its actions at the bar's right end (TopBar.tsx): the workspace's
     * actions, or the agent's Stop and its menu. Absent = nothing there but Share.
     */
    readonly trailing?: ReactNode;
    /** The selected tab's path (the workspace's folder, the agent's cwd): its tooltip, never a column of the bar. */
    readonly path?: string | null | undefined;
}

/**
 * THE BUILT-IN TABS ARE ICONS (Tynn #945; the owner, 2026-11-20: "our hardcoded tabs should use icons with tooltips instead
 * of labels"). Each is its icon, named for a screen reader (aria-label) and on hover or focus by a react-fancy Tooltip; the
 * selected one's tooltip also carries the path (the owner on beta.64: no path column eating space). A tab you designed and
 * an agent's tab keep their names. `icon: null` = drawn by its logo (Tynn: logos over words). Registered in icons.ts.
 */
export const BUILT_IN_TAB: Readonly<Record<'home' | 'files' | 'artboard' | 'tynn' | 'github' | 'storage' | 'deployment' | 'compliance' | 'settings', { readonly label: string; readonly icon: string | null }>> = {
    home: { label: 'Dashboard', icon: 'layout-dashboard' },
    files: { label: 'Files', icon: 'folder-tree' },
    artboard: { label: 'ArtBoard', icon: 'palette' },
    tynn: { label: 'Tynn', icon: null },
    github: { label: 'GitHub', icon: 'github' },
    storage: { label: 'Storage', icon: 'hard-drive' },
    deployment: { label: 'Deployment', icon: 'rocket' },
    compliance: { label: 'Compliance', icon: 'scale' },
    settings: { label: 'Settings', icon: 'settings' },
};

export function WorkspaceTabs({ workspaceId = '', designed, agents, current, canDesign, hasSettings, github = false, tynn = false, storage = false, artboardWaiting = 0, onView, onAdd, onOpenAgent, color = null, onShare, trailing, path = null }: WorkspaceTabsProps) {
    // Literal classes, dark: included: react-fancy's underline tab carries its own dark: colours, and only a class with the
    // same variant replaces one.
    const underline = color ? 'border-[var(--ws)] dark:border-[var(--ws)]' : 'border-[var(--fg-1)] dark:border-[var(--fg-1)]';
    // The tab on screen: the agent's page, or the workspace view. react-fancy Tabs marks it (role="tab", aria-selected) and
    // moves between tabs with the arrow keys; the route stays the source of truth, so a pick navigates and nothing else.
    const selected = current.kind === 'agent' ? `agent:${current.id}` : current.view;
    const tab = (on: boolean) => `whitespace-nowrap border-b-2 px-2.5 py-0 text-[12px] font-normal data-[not-drawn]:invisible data-[not-drawn]:absolute ${on ? 'min-w-0' : 'shrink-0'} ${on ? `${underline} text-[var(--fg-1)] dark:text-[var(--fg-1)]` : 'border-transparent text-[var(--fg-3)] hover:border-transparent hover:text-[var(--fg-1)] dark:text-[var(--fg-3)] dark:hover:text-[var(--fg-1)]'}`;
    const strip = tabStrip(designed, agents, { github, tynn, storage }).filter((t) => (t.kind === 'add' ? canDesign : t.kind === 'settings' ? hasSettings : true));
    /** The same tabs by name, for the menu of those out of view. */
    const named = strip.map((t): StripTab => {
        if (t.kind === 'add') return { value: 'add', name: 'New tab', icon: 'plus' };
        if (t.kind === 'agent') return { value: `agent:${t.id}`, name: t.name, state: agents.find((a) => a.id === t.id)?.state ?? 'idle' };
        if (t.kind === 'designed') return { value: `tab:${t.id}`, name: t.name };
        const value = t.kind === 'dashboard' ? 'home' : t.kind;
        return { value, name: value === 'artboard' && artboardWaiting > 0 ? `ArtBoard · ${artboardWaiting} waiting` : BUILT_IN_TAB[value].label, icon: BUILT_IN_TAB[value].icon };
    });
    const tail = (
        <>
            {trailing}
            {onShare ? (
                <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-action="share-workspace" aria-label="Share this workspace" title="Share: a link someone opens to reach this workspace over Tynn, control or read-only, for as long as you choose" onClick={onShare} className={BAR_ACTION}>
                    <Icon name="share-2" size="xs" />
                </Button>
            ) : null}
        </>
    );
    return (
        <TopBar color={color} style={wsStyle(color)} attrs={{ 'data-workspace-tabs': '', ...(color ? { 'data-workspace-color': color } : {}) }} trailing={trailing || onShare ? tail : null}>
            {/* TABS, NOT BUTTONS (the owner, 2026-11-01: "those should not be buttons, it's a menu"). The + stays a Button: it
                is an action, sitting where the owner put it (just before Settings); the arrow keys skip it. */}
            <Tabs activeTab={selected} onTabChange={(v) => { if (v.startsWith('agent:')) onOpenAgent(v.slice('agent:'.length)); else onView(v); }} className="flex min-w-0 items-stretch">
            <Tabs.List className="relative min-w-0 items-stretch overflow-clip border-b-0">
            {strip.map((t) => {
                if (t.kind === 'add') {
                    return (
                        <HostButton {...workspacePress('workspace.setting', workspaceId, 'workspace_tabs')} during="add" variant="ghost" size="xs" labelClassName="contents" key="add" type="button" data-workspace-tab="add" aria-label="New tab" title="New tab — design it with panels" run={onAdd} className="flex shrink-0 items-center border-b-2 border-transparent px-2 data-[not-drawn]:invisible data-[not-drawn]:absolute text-[var(--fg-3)] hover:text-[var(--fg-1)]">
                            <Icon name="plus" size="xs" />
                        </HostButton>
                    );
                }
                if (t.kind === 'agent') {
                    const on = current.kind === 'agent' && current.id === t.id;
                    const state = agents.find((a) => a.id === t.id)?.state ?? 'idle';
                    return (
                        <Tabs.Tab key={`agent:${t.id}`} value={`agent:${t.id}`} data-workspace-tab={`agent:${t.id}`} title={`${t.name} · ${stateWords(state)}${on && path ? ` · ${path}` : ''}`} className={`flex items-center gap-1.5 ${tab(on)}`}>
                            <span data-agent-state={state} className={`size-1.5 shrink-0 rounded-full ${STATE_DOT[state] ?? 'bg-[var(--fg-4)]'}`} />
                            <span data-strip-name="" className="max-w-40 truncate">{t.name}</span>
                        </Tabs.Tab>
                    );
                }
                const view = t.kind === 'dashboard' ? 'home' : t.kind === 'designed' ? `tab:${t.id}` : t.kind;
                const on = current.kind === 'view' && current.view === view;
                const badge = t.kind === 'artboard' && artboardWaiting > 0 ? <span data-artboard-badge={String(artboardWaiting)} title={`${artboardWaiting} waiting for your verdict`} className="ml-1.5 inline-flex min-w-4 items-center justify-center rounded-full bg-[var(--warning)] px-1 text-[10px] font-semibold leading-4 text-[var(--bg-0)]">{artboardWaiting}</span> : null;
                if (t.kind === 'designed') {
                    return (
                        <Tabs.Tab key={view} value={view} data-workspace-tab={view} title={on && path ? `${t.name} · ${path}` : t.name} className={`flex items-center ${tab(on)}`}>
                            <span data-strip-name="" className="max-w-40 truncate">{t.name}</span>
                        </Tabs.Tab>
                    );
                }
                const built = BUILT_IN_TAB[view as keyof typeof BUILT_IN_TAB];
                // The ArtBoard's count is said in its name too: the badge is a number with no word beside it.
                const name = t.kind === 'artboard' && artboardWaiting > 0 ? `${built.label} · ${artboardWaiting} waiting` : built.label;
                const tip = on && path ? `${name} · ${path}` : name;
                return (
                    // The tooltip repeats the tab's accessible name, so it describes the tab only when it adds the path.
                    <Tooltip key={view} content={tip} placement="bottom" describe={tip !== name}>
                        <Tabs.Tab value={view} data-workspace-tab={view} aria-label={name} {...(t.kind === 'artboard' && artboardWaiting > 0 ? { 'data-artboard-waiting': 'true' } : {})} className={`flex items-center ${tab(on)}`}>
                            {built.icon ? <Icon name={built.icon} size="xs" /> : <TynnLogo title={null} />}
                            {badge}
                        </Tabs.Tab>
                    </Tooltip>
                );
            })}
            </Tabs.List>
            </Tabs>
            <HiddenTabs tabs={named} selected={selected} />
        </TopBar>
    );
}
