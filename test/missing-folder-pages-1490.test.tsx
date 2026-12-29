// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentRow, WorkspaceFault } from '../src/core/dashboard-view.js';
import { listReposOf, type RepoOpsPorts } from '../src/main/repo-ops-host.js';
import { NO_TERMINALS } from '../src/renderer/bridge.js';
import { Dashboard } from '../src/renderer/components/Dashboard.js';
import { Workspace, type WorkspaceOpsProps } from '../src/renderer/components/Workspace.js';
import { control } from './helpers/control-markup.js';
import { markupText } from './helpers/markup-text.js';

/** WHAT A PERSON MUST ACT ON IS NEVER BEHIND A FILTER, and a missing folder is not called anything else (Tynn #1490). */
const noop = () => {};
const FOLDER = { kind: 'folder', text: 'folder not found: /w/shop', repo: '' } as WorkspaceFault;
const row = (over: Partial<AgentRow> = {}): AgentRow =>
    ({ id: 'a1', name: 'atlas', provider: 'claude', workspaceId: 'shop', fidelity: 'declared', state: 'stopped', duration: null, ask: null, reason: null, fixes: [], target: null, delivery: null, collaborators: null, commsLevel: null, context: null, ...over }) as AgentRow;

describe('the Dashboard, with every agent of the workspace stopped', () => {
    const render = (rows: AgentRow[], fault: WorkspaceFault | null) => renderToStaticMarkup(<Dashboard rows={rows} workspaces={[{ id: 'shop', name: 'shop', path: '/w/shop' }]} onOpenAgent={noop} onAddAgent={noop} faults={{ shop: fault }} onLocateRepo={noop} onLocateFolder={noop} />);
    const lineOf = (html: string) => { const at = html.indexOf('data-workspace-line="shop"'); return at < 0 ? null : html.slice(html.lastIndexOf('<', at)); };

    it('THE MISSING FOLDER AND LOCATE FOLDER ARE THERE; the stopped agent stays hidden', () => {
        const html = render([row()], FOLDER), line = lineOf(html);
        expect(line).not.toBeNull();
        expect(markupText(line!)).toContain('folder not found: /w/shop');
        expect(control(line!, 'data-action="locate-folder"')).toMatchObject({ tag: 'button', text: 'Locate folder' });
        expect(html).not.toContain('data-agent="a1"');
        // It has an agent, so nothing says that it has none.
        expect(html).not.toContain('has no agents yet');
    });

    it('CONTROL: with an agent on the board its own row says it, once; with its folder there, there is no line', () => {
        const seen = render([row({ state: 'working' }), row({ id: 'a2' })], FOLDER);
        expect(seen).toContain('data-agent="a1"');
        expect(seen.match(/data-action="locate-folder"/g)).toHaveLength(1);
        expect(lineOf(seen)).toBeNull();
        expect(lineOf(render([row()], null))).toBeNull();
    });
});

describe('ADD AN AGENT IS NOT OFFERED WHILE THE FOLDER IS GONE: there is no place for its files, and the host refuses it', () => {
    const line = (fault: WorkspaceFault | null) => renderToStaticMarkup(<Dashboard rows={[]} workspaces={[{ id: 'shop', name: 'shop', path: '/w/shop' }]} onOpenAgent={noop} onAddAgent={noop} faults={{ shop: fault }} onLocateRepo={noop} onLocateFolder={noop} />);
    const page = (missing: boolean) => renderToStaticMarkup(<Workspace workspace={{ id: 'shop', name: 'shop', path: '/w/shop' }} terminals={NO_TERMINALS} view="home" onAddAgent={noop} {...(missing ? { missing: { onLocate: noop } } : {})} />);
    it('on the Dashboard', () => {
        expect(line(FOLDER)).toContain('data-action="locate-folder"');
        expect(line(FOLDER)).not.toContain('data-add-agent');
        // CONTROL: with its folder there it is.
        expect(line(null)).toContain('data-add-agent="shop"');
    });
    it('on the workspace’s own page', () => {
        expect(page(true)).not.toContain('data-add-agent');
        expect(page(false)).toContain('data-add-agent="shop"');
    });
});

it('WHILE THE LIST OF WORKSPACES IS STILL COMING the Dashboard is drawn, as loading', () => {
    let html = '', error: unknown = null;
    try { html = renderToStaticMarkup(<Dashboard rows={[row()]} workspaces={null} onOpenAgent={noop} onAddAgent={noop} faults={{ shop: FOLDER }} />); } catch (e) { error = e; }
    expect(error).toBeNull();
    expect(html).toContain('data-dashboard="loading"');
});

describe('Settings of a workspace whose folder is missing', () => {
    const ops: WorkspaceOpsProps = {
        asleep: false, agentCount: 1, lastOutcome: null, removePreview: false,
        onHibernate: noop, onWake: noop, onPreviewRemove: noop, onConfirmRemove: noop, onCancelRemove: noop,
        governs: { children: [], candidates: [], onSet: noop },
        color: { current: null, onSet: noop },
        settings: { values: {}, overridden: [], onSet: noop, onReset: noop },
    } as unknown as WorkspaceOpsProps;
    const render = (missing?: { onLocate?: () => unknown }) => renderToStaticMarkup(<Workspace workspace={{ id: 'shop', name: 'shop', path: '/w/shop' }} terminals={NO_TERMINALS} view="settings" ops={ops} {...(missing ? { missing } : {})} />);
    const body = (html: string) => html.slice(html.indexOf('data-view-body'));

    it('THAT IT IS MISSING, WHERE IT WAS, LOCATE FOLDER, AND THE WAY TO PUT IT AWAY; nothing else', () => {
        const html = body(render({ onLocate: noop }));
        expect(markupText(html.slice(html.indexOf('>') + 1))).toMatch(/^This workspace’s folder is not there[.] It was at [/]w[/]shop[.]Locate folderHibernateAsk every agent.*Hibernate$/);
        expect(control(html, 'data-action="hibernate"')).toMatchObject({ tag: 'button', text: 'Hibernate' });
        expect([...html.matchAll(/data-ws-card="([^"]+)"/g)].map((m) => m[1])).toEqual(['hibernate']);
        expect(control(html, 'data-action="locate-folder"')).toMatchObject({ tag: 'button', fancy: true, text: 'Locate folder' });
        expect(html).not.toMatch(/project[.]json|convert|envelope/);
    });

    it('REMOVE FROM GENIE is in the bar above it, and its question is asked there', () => {
        const html = renderToStaticMarkup(<Workspace workspace={{ id: 'shop', name: 'shop', path: '/w/shop' }} terminals={NO_TERMINALS} view="settings" ops={{ ...ops, removePreview: true }} missing={{ onLocate: noop }} />);
        expect(control(html, 'data-action="remove-workspace"')).toMatchObject({ tag: 'button' });
        expect(control(html, 'data-action="confirm-remove"')).toMatchObject({ tag: 'button', text: 'Remove from Genie' });
    });

    it('what the host says of its folder is not said a second time', () => {
        const html = (lastOutcome: string) => renderToStaticMarkup(<Workspace workspace={{ id: 'shop', name: 'shop', path: '/w/shop' }} terminals={NO_TERMINALS} view="settings" ops={{ ...ops, lastOutcome }} missing={{ onLocate: noop }} />);
        expect(html('folder not found: /w/shop')).not.toContain('data-ops-outcome');
        expect(html('it could not be moved')).toContain('it could not be moved');
    });

    it('LOCATE FOLDER WORKS FROM THE PRESS, and why the host refused is said at the button', async () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        const host = document.createElement('div');
        document.body.appendChild(host);
        const root = createRoot(host);
        let answer: (value: unknown) => void = noop;
        const onLocate = vi.fn(() => new Promise((r) => { answer = r; }));
        await act(async () => { root.render(<Workspace workspace={{ id: 'shop', name: 'shop', path: '/w/shop' }} terminals={NO_TERMINALS} view="settings" ops={ops} missing={{ onLocate }} />); });
        try {
            const button = () => host.querySelector<HTMLButtonElement>('[data-ws-folder-missing] [data-action="locate-folder"]')!;
            await act(async () => { button().click(); });
            await act(async () => { button().click(); });
            expect(onLocate).toHaveBeenCalledExactlyOnceWith(expect.any(Function));
            expect(button().querySelector('.animate-spin')).not.toBeNull();
            await act(async () => { answer({ ok: false, reason: 'that is not a folder' }); });
            expect(document.querySelector('[data-action-refused="workspace.locate"]')?.textContent).toContain('that is not a folder');
            expect(button().querySelector('.animate-spin')).toBeNull();
        } finally { await act(async () => { root.unmount(); }); host.remove(); }
    });

    it('one that may only look is told, and offered nothing', () => {
        const html = body(render({}));
        expect(html).toContain('folder is not there');
        expect(html).not.toContain('data-action="locate-folder"');
    });

    it('CONTROL: with its folder there the settings are all there', () => {
        const html = body(render());
        expect(html).toContain('data-workspace-settings');
        expect(html).toContain('Saved in project.json');
        expect(html).not.toContain('data-action="locate-folder"');
    });
});

describe('what the host says of its repos', () => {
    const say = async (folderThere: () => Promise<boolean>) => {
        const ports = { fs: { folderThere, exists: async () => true, readJson: async () => null, writeJson: vi.fn() }, registry: { workspace: () => ({ id: 'shop', path: '/w/shop' }) } } as unknown as RepoOpsPorts;
        return listReposOf(ports, 'shop');
    };
    beforeEach(() => { vi.clearAllMocks(); });
    it('A FOLDER THAT IS NOT THERE is said to be not there, never to need converting (CONTROL: one with no project.json is, and one that could not be looked at is not called missing)', async () => {
        expect(await say(async () => false)).toEqual({ ok: false, reason: 'folder not found: /w/shop' });
        for (const look of [async () => true, async () => { throw new Error('no answer'); }]) expect(await say(look)).toMatchObject({ ok: false, reason: expect.stringContaining('no project.json') });
    });
});
