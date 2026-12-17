// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseBoard } from '../src/core/tynn-board.js';
import type { WorkspaceState } from '../src/core/workspace-view.js';
import { NO_TERMINALS } from '../src/renderer/bridge.js';
import { TynnBoardPanel } from '../src/renderer/components/TynnBoardPanel.js';
import { Workspace, type WorkspaceOpsProps } from '../src/renderer/components/Workspace.js';

/**
 * MENUS ARE MENUS, BUTTONS ARE BUTTONS (Tynn #1115; the owner, 2026-11-01: "all buttons are real buttons ... fancy Button";
 * "should not be buttons, it's a menu ... everywhere"). The last hand-built menus in the renderer become react-fancy's:
 *   - the Tynn board's Start choice (Claim + Start / Start) and its Assign picker: a Dropdown under a Fancy Button;
 *   - the workspace strip's "+ plugin": a Dropdown (it was a native <details> with a floating list);
 *   - the workspace strip's layout control (single / columns / rows / grid): a MultiSwitch, the mode in use checked.
 * Each keeps what it did: the same action, the same test hook on each choice, the claimants read when Assign opens.
 */

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const menu = () => document.querySelector<HTMLElement>('[data-react-fancy-dropdown]');
const items = () => [...(menu()?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); };

const story = (id: string) => ({
    id, story_number: 7, title: `Story ${id}`, status: 'backlog', order: 0, task_count: 0, tasks_done: 0,
    claimed_by: null, claimed_by_me: false, can_start: true, can_move_to_qa: false, version_active: true,
});
const board = parseBoard({
    project_id: 'p1', level: 'stories', version_id: 'v1', story_id: null, active_story: null, versions: [], tasks: null,
    active_version: { id: 'v1', number: '0.4', title: 'Line', status: 'active' }, stories: [story('s1')],
    claims: { mode: 'optional', policy: 'any', can_assign: true },
})!;

describe('the Tynn board: Start and Assign are react-fancy Dropdowns', () => {
    const mount = (props: { onAction: (a: unknown) => void; claimants?: unknown; onLoadClaimants?: () => void }) =>
        act(() => root.render(<TynnBoardPanel state={{ state: 'ready', view: board }} onScope={() => {}} onRetry={() => {}} {...(props as object)} onAction={props.onAction as never} />));

    it('Start opens a menu of Claim + Start and Start; each does its own action and closes the menu', async () => {
        const onAction = vi.fn();
        mount({ onAction });
        const trigger = host.querySelector('[data-tynn-start-choice="s1"]');
        expect(trigger?.hasAttribute('data-react-fancy-button')).toBe(true);
        expect(menu()).toBeNull();
        await click(trigger);
        expect(items().map((i) => i.textContent?.trim())).toEqual(['Claim + Start', 'Start']);
        expect(menu()!.querySelector('[data-tynn-claim-start="s1"]')).not.toBeNull();
        expect(menu()!.querySelector('[data-tynn-plain-start="s1"]')).not.toBeNull();
        await click(items()[0]);
        expect(onAction).toHaveBeenCalledWith({ action: 'story.claim-start', ids: { storyId: 's1' } });
        expect(menu()).toBeNull();
        await click(trigger);
        await click(items()[1]);
        expect(onAction).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'story.start' }));
    });

    it('Assign reads the claimants when it opens, and a picked claimant is assigned', async () => {
        const onAction = vi.fn();
        const onLoadClaimants = vi.fn();
        mount({ onAction, claimants: null, onLoadClaimants });
        const trigger = host.querySelector('[data-tynn-assign="s1"]');
        expect(trigger?.hasAttribute('data-react-fancy-button')).toBe(true);
        await click(trigger);
        expect(onLoadClaimants).toHaveBeenCalledTimes(1);
        expect(menu()?.textContent).toContain('Loading');
        await click(trigger); // closed
        mount({ onAction, claimants: [{ type: 'user', id: 'u1', name: 'Ada Lovelace' }], onLoadClaimants });
        await click(trigger);
        expect(onLoadClaimants).toHaveBeenCalledTimes(1); // already read: not asked again
        const ada = menu()!.querySelector('[data-tynn-assign-to="user:u1"]')?.closest('[role="menuitem"]');
        await click(ada);
        expect(onAction).toHaveBeenCalledWith({ action: 'story.assign', ids: { storyId: 's1' }, body: { type: 'user', id: 'u1' } });
    });
});

const tab = (id: string) => ({ id, workspaceId: 'tynn', shell: 'sh', pid: 1, exited: null });
const state: WorkspaceState = { terminals: [tab('t1'), tab('t2')], active: 't2', output: {}, hidden: [] };
const panels = [
    { pluginId: 'acme.lint', pluginName: 'Acme Lint', id: 'report', title: 'Lint report', fancyComponent: { export: 'ContentRenderer' as const }, props: { value: '# Lint report' } },
    { pluginId: 'acme.lint', pluginName: 'Acme Lint', id: 'config', title: 'Lint config', fancyComponent: { export: 'JsonEditor' as const }, props: { value: { strict: true } } },
];

describe('the workspace strip: "+ plugin" is a Dropdown, the layout control a MultiSwitch', () => {
    it('"+ plugin" is a Fancy Button that opens a menu of the enabled panels; picking one opens its pane', async () => {
        act(() => root.render(<Workspace view="terminals" workspace={{ id: 'tynn', name: 'tynn', path: '/w/tynn' }} terminals={NO_TERMINALS} pluginPanels={panels} initialState={state} />));
        expect(host.querySelector('details')).toBeNull();
        const trigger = host.querySelector('[data-action="add-plugin-pane"]');
        expect(trigger?.hasAttribute('data-react-fancy-button')).toBe(true);
        await click(trigger);
        expect(items().map((i) => i.querySelector('[data-plugin-panel]')?.getAttribute('data-plugin-panel'))).toEqual(['acme.lint/report', 'acme.lint/config']);
        expect(items()[0]!.textContent).toContain('Lint report');
        expect(items()[0]!.textContent).toContain('Acme Lint');
        await click(items()[1]);
        expect(host.querySelector('[data-plugin-tab]')?.textContent).toContain('Lint config');
    });

    it('the layout control is a radio group with the mode in use checked; a pick writes the setting', async () => {
        const onSet = vi.fn();
        const ops: WorkspaceOpsProps = {
            asleep: false, agentCount: 0, removePreview: false, lastOutcome: null,
            onHibernate: () => {}, onWake: () => {}, onPreviewRemove: () => {}, onConfirmRemove: () => {}, onCancelRemove: () => {},
            settings: { values: { panel_layout: 'rows' }, overridden: [], onSet, onReset: () => {} },
        };
        act(() => root.render(<Workspace view="terminals" workspace={{ id: 'tynn', path: '/w/tynn' }} terminals={NO_TERMINALS} initialState={state} ops={ops} />));
        const group = host.querySelector('[data-layout-control] [data-react-fancy-multi-switch]');
        expect(group?.getAttribute('role')).toBe('radiogroup');
        const radios = [...group!.querySelectorAll('[role="radio"]')];
        expect(radios.map((r) => [r.textContent, r.getAttribute('aria-checked')])).toEqual([['single', 'false'], ['columns', 'false'], ['rows', 'true'], ['grid', 'false']]);
        await click(radios[3]);
        expect(onSet).toHaveBeenCalledWith('panel_layout', 'grid');
    });
});
