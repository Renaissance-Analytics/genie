// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setThemePreference } from '@particle-academy/react-fancy';
import { FLOW_SCHEMA_URL } from '../src/core/flow-form.js';
import { saveDialogView } from '../src/core/save-dialog-view.js';
import type { FlowRecord } from '../src/main/flow-store.js';
import { FlowEditorWindow } from '../src/renderer/components/FlowEditorWindow.js';
import { MoveFreshConfirm } from '../src/renderer/components/MoveFreshConfirm.js';
import { SaveToRepoView } from '../src/renderer/components/SaveToRepoDialog.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';

/**
 * SMALL FAULTS SEEN IN PICTURES OF A FULL WORKSPACE (Tynn #1833): a question the text under it ran through, a Save cut off in a narrow
 * window, What's New reached only from the bar's own words, and the flow editor's side panels in the computer's look instead of Genie's.
 * The launcher's long reason is in launcher-updates-overflow-1131.test.ts.
 */
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; setThemePreference('system'); });

describe('"Restart on ... now" asks first', () => {
    it('on a ground nothing shows through', () => {
        act(() => root.render(<MoveFreshConfirm of="a1" to="Aux" onConfirm={() => {}} onCancel={() => {}} />));
        const ground = [...host.querySelector('[data-move-fresh-confirm]')!.classList].filter((c) => c.startsWith('bg-'));
        // Its tint is mixed into the page's own ground, not laid over what is there.
        expect(ground).toEqual(['bg-[color-mix(in_srgb,var(--warning)_10%,var(--bg-1))]']);
    });
});

describe('the Save dialog in a narrow window', () => {
    it('is as wide as its room, and has no least width of its own', () => {
        const view = saveDialogView({ preview: null, choices: {}, busy: false, error: null, saved: null });
        act(() => root.render(<SaveToRepoView workspaceName="Riverside Print Works" view={view} onChoose={() => {}} onSave={() => {}} onClose={() => {}} />));
        const classes = [...host.querySelector('[data-save-dialog]')!.classList];
        expect(classes.filter((c) => c.startsWith('min-w-'))).toEqual(['min-w-0']);
        expect(classes).toContain('w-full');
    });
});

describe('What\'s New, at any width of the window', () => {
    it('the search window has it, and opens it as the title bar does', () => {
        const app = readFileSync('src/renderer/App.tsx', 'utf8');
        const actions = /const paletteActions[^\n]*\[\n([^]*?)\n {4}\];/.exec(app.replace(/\r\n/g, '\n'))?.[1] ?? '';
        expect(actions).toContain("...(look === null ? [{ id: 'whats-new', label: 'What’s new in Genie', run: showWhatsNew }] : []),");
        expect(app).toContain("useHostRequests(resolvedBridge, features.settings.values, showWhatsNew);");
        expect(app).toMatch(/const showWhatsNew = [^\n]*kind: 'whatsNew[.]show'/);
    });
});

describe('the flow editor in Genie\'s look, whatever the computer\'s is', () => {
    const flow = { id: 'flow_a', workspaceId: 'tynn', name: 'nightly report', armed: false, document: { $schema: FLOW_SCHEMA_URL, version: 1, graph: { nodes: [{ id: 't', kind: 'manual_trigger', position: { x: 0, y: 0 }, config: {} }], edges: [] } },
        createdBy: { kind: 'user' }, createdAt: '2026-10-26T00:00:00.000Z', updatedAt: '2026-10-26T00:00:00.000Z', refusals: [], runs: [] } as unknown as FlowRecord;
    const Editor = () => <div data-stub-editor="" />;
    const around = () => host.querySelector('[data-stub-editor]')!.closest('.ff-canvas--light') !== null;
    const draw = () => act(() => root.render(<FlowEditorWindow flowId="flow_a" workspaceId={null} data={{ ...EMPTY_FEATURES, flows: { flows: [flow], adding: null } }} workspaces={[{ id: 'tynn', path: '/w/tynn' }]} act={async () => EMPTY_FEATURES} Editor={Editor} />));
    it('light: the whole editor is told so, its side panels too; dark: it is not; and it follows a change', () => {
        setThemePreference('light');
        draw();
        expect(around()).toBe(true);
        act(() => setThemePreference('dark'));
        expect(around()).toBe(false);
        act(() => setThemePreference('light'));
        expect(around()).toBe(true);
    });
});
