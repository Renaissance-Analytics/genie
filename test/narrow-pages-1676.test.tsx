import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DisplayPost } from '../src/core/artboard.js';
import { workspacePress } from '../src/core/feature-press.js';
import type { TabsState } from '../src/core/workspace-tabs.js';
import { AgentView, type AgentOpsProps } from '../src/renderer/components/AgentView.js';
import { ArtBoardView } from '../src/renderer/components/ArtBoardPanel.js';
import { DesignedTab } from '../src/renderer/components/DesignedTab.js';
import { FilesPanel } from '../src/renderer/components/FilesPanel.js';
import { FlowsSurface, HostingSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES, type FeatureData } from '../src/renderer/features.js';

/**
 * PAGES WITH LITTLE ROOM (Tynn #1676). A button stays whole and on one line, a name that is cut says itself whole on hover. That
 * nothing runs out of a page of 480 px is measured in the real app (scripts/lived-in-pages-cdp.mjs). Names are fixtures.
 */
const LONG = 'Everything about the storefront on one page';
/** The opening tag that has it. */
const tagOf = (html: string, part: string): string => { const at = html.indexOf(part); expect(at, part).toBeGreaterThan(-1); return html.slice(html.lastIndexOf('<', at), html.indexOf('>', at) + 1); };
const classes = (tag: string): string[] => (/class="([^"]*)"/.exec(tag)?.[1] ?? '').split(' ');
const workspaces = [{ id: 'w1', path: '/work/storefront', name: LONG }, { id: 'w2', path: '/work/notes', name: 'Notes' }];

describe('where there is little room', () => {
    it.each([['Add a flow', <FlowsSurface key="f" data={EMPTY_FEATURES} onAction={() => {}} onNavigate={() => {}} workspaces={workspaces} />], ['Add a site', <HostingSurface key="h" data={EMPTY_FEATURES} onAction={() => {}} onNavigate={() => {}} workspaces={workspaces} />]])('%s stays whole on one line, and the workspace’s name beside it gives way', (words, page) => {
        const html = renderToStaticMarkup(page), before = html.slice(0, html.indexOf(`>${words}<`)), button = before.slice(before.lastIndexOf('<button'));
        expect(classes(button)).toEqual(expect.arrayContaining(['shrink-0', 'whitespace-nowrap']));
        expect(classes(tagOf(html, 'aria-label="Workspace"'))).toContain('min-w-0');
    });

    it('a tab of one’s own: its name is whole on hover, and its panels stand below each other', () => {
        const tabs = { tabs: [{ id: 't', name: LONG, layout: 'single', cells: [null] }] } as unknown as TabsState;
        const html = renderToStaticMarkup(<DesignedTab tab={tabs.tabs[0]!} tabs={tabs} press={workspacePress('workspace.setting', 'w1', 'workspace_tabs')} renderPanel={() => null} onSave={async () => true} />);
        expect(tagOf(html, 'data-action="rename-tab"')).toContain(`title="${LONG}. `);
        // Two panels with no room beside each other stand one below the other, and the tab scrolls.
        expect(tagOf(html, 'data-designed-tab="t"')).toContain('@container');
        expect(classes(tagOf(html, 'data-layout="single"'))).toEqual(expect.arrayContaining(['@max-[560px]:[grid-template-columns:minmax(0,1fr)]', '@max-[560px]:overflow-y-auto']));
    });

    it('a service that runs: its row goes on below, and a long engine or workspace name is cut inside it, whole on hover', () => {
        const variant = 'orders-and-returns-search-with-every-language', engine = `custom (${variant}) 2026-11`;
        const services = { instances: [{ instance: { id: 's1', engine: 'custom', variant, version: '2026-11', scope: { kind: 'workspace', workspaceId: 'w1' }, publishedPort: 54301, credentials: {}, active: true }, status: 'running' }], adding: null };
        const html = renderToStaticMarkup(<HostingSurface data={{ ...EMPTY_FEATURES, hosting: { sites: [], processes: [], adding: null, frontDoor: { running: false, reason: 'off' } }, services } as unknown as FeatureData} onAction={() => {}} onNavigate={() => {}} workspaces={workspaces} tab="services" />);
        expect(html, 'the service has its row').toContain('data-service="s1"');
        for (const name of [engine, LONG]) expect(classes(tagOf(html.slice(html.indexOf('data-service="s1"')), `title="${name}"`))).toEqual(expect.arrayContaining(['min-w-0', 'truncate']));
        expect(classes(/<div class="[^"]*"/.exec(html.slice(html.indexOf('data-service="s1"')))![0])).toContain('flex-wrap');
    });

    it('an item on the ArtBoard: its name is whole on hover, and what it waits for is on one line', () => {
        const post = { id: 'p1', title: LONG, kind: 'html', createdAt: '2026-11-17T10:01:00.000Z', html: '<p>x</p>', askVerdict: true } as DisplayPost;
        const html = renderToStaticMarkup(<ArtBoardView posts={[post]} error={null} onReview={() => {}} />);
        expect(html).toContain(`title="${LONG}"`);
        const before = html.slice(0, html.indexOf('awaiting review'));
        expect(before.slice(before.lastIndexOf('<', before.length - 2))).toMatch(/whitespace-nowrap/);
    });

    it('the head of the Files panel: its words are there whole or not at all, and whose files they are is whole on hover', () => {
        const html = renderToStaticMarkup(<FilesPanel workspace={{ id: 'w1', name: LONG, path: '/work/storefront' }} tree={[]} state={{ files: [], activity: [], unreported: [], changed: [] }} tabs={[]} open={null} pinned={false} onSelect={() => {}} onCloseTab={() => {}} onPin={() => {}} onClose={() => {}} />);
        const before = html.slice(0, html.indexOf('one per workspace'));
        expect(classes(before.slice(before.lastIndexOf('<')))).toEqual(expect.arrayContaining(['hidden', 'shrink-0', 'whitespace-nowrap']));
        expect(tagOf(html, 'data-files-of=""')).toContain(`title="${LONG} · /work/storefront"`);
    });

    it.each(['general', 'permissions'] as const)('what a setting of an agent does is there whole, never cut: %s', (section) => {
        const ops = { deletePreview: null, diagnosis: null, lastOutcome: null, budgetUsd: null, mode: 'manual', accessScope: 'self', permissions: 'all', autoApprove: false, manageTabs: false, drivePages: false, ...Object.fromEntries(['onRestart', 'onSwitchDriver', 'onDiagnose', 'onPreviewDelete', 'onConfirmDelete', 'onCancelDelete', 'onSetBudget', 'onSetMode', 'onSetAccessScope', 'onSetPermissions', 'onSetAutoApprove', 'onSetManageTabs', 'onSetDrivePages'].map((n) => [n, () => {}])) } as unknown as AgentOpsProps;
        const html = renderToStaticMarkup(<AgentView agent={{ id: 'agent_a', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/work/storefront' }} session={null} rows={[]} tab="settings" settingsSection={section} lanes={null} at={null} onSelect={() => {}} selectedId={null} turns={0} cost={null} onNavigate={() => {}} ops={ops} />);
        const said = [...html.matchAll(/<span data-explains=""[^>]*class="([^"]*)"/g)].map((m) => m[1]!);
        // Tools, Autonomous, the tabs and the pages; and in General the provider and the mode.
        expect(said.length).toBeGreaterThanOrEqual(section === 'permissions' ? 4 : 2);
        for (const c of said) { expect(c).not.toMatch(/truncate|line-clamp|nowrap|overflow-hidden/); expect(c).toContain('min-w-[min(15rem,100%)]'); }
    });
});
