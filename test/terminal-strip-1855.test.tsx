import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { emptyWorkspace, terminalHidden, terminalOpened, type WorkspaceState } from '../src/core/workspace-view.js';
import { NO_TERMINALS } from '../src/renderer/bridge.js';
import { Workspace } from '../src/renderer/components/Workspace.js';

/**
 * THE STRIP OF TABS OVER A WORKSPACE'S PANES (Tynn #1855) never makes its page scroll sideways: what has no room goes on in a further row, and a long
 * name is cut and says itself whole on hover. The widths themselves are measured in the real app (scripts/repo-files-foot-cdp.mjs).
 */
const LONG = 'powershell-with-the-settings-of-the-spring-catalogue-and-its-suppliers';
const terminal = (id: string, shell = `/usr/local/bin/${LONG}`) => ({ id, workspaceId: 'shop', shell, pid: 7, exited: null });
const opened = (...ids: string[]): WorkspaceState => ids.reduce((s, id) => terminalOpened(s, terminal(id), ''), emptyWorkspace());
const draw = (state: WorkspaceState) => renderToStaticMarkup(<Workspace view="terminals" workspace={{ id: 'shop', path: '/work/shop' }} terminals={NO_TERMINALS} initialState={state} />);
/** The opening tag that has `part`, and what follows it. */
const from = (html: string, part: string): string => { const at = html.indexOf(part); expect(at, part).toBeGreaterThan(-1); return html.slice(html.lastIndexOf('<', at)); };
const tag = (html: string): string => html.slice(0, html.indexOf('>') + 1);
const classes = (html: string): string[] => (/class="([^"]*)"/.exec(tag(html))?.[1] ?? '').split(' ');

describe('the strip of tabs', () => {
    it('goes on in a further row, and no tab is lower for it', () => {
        const html = draw(opened('t1', 't2')), strip = from(html, 'data-terminal-tabs=""');
        expect(classes(strip)).toEqual(expect.arrayContaining(['flex-wrap', 'min-h-8'])); expect(classes(strip)).not.toContain('h-8');
        for (const part of ['data-terminal-tab="t1"', 'data-terminal-add=""']) expect(classes(from(html, part)), part).toContain('min-h-8');
    });

    const NAMED: ReadonlyArray<readonly [string, WorkspaceState, string, string]> = [
        ['a terminal', opened('t1'), 'data-terminal-tab="t1"', `/usr/local/bin/${LONG}`],
        ['an open file', { ...emptyWorkspace(), codes: [{ id: 'c1', path: `src/suppliers/${LONG}.ts` }], active: 'c1' } as WorkspaceState, 'data-code-tab="c1"', `src/suppliers/${LONG}.ts`],
        ['a panel', { ...emptyWorkspace(), plugins: [{ id: 'p1', pluginId: 'x', panelId: LONG }], active: 'p1' } as WorkspaceState, 'data-plugin-tab="p1"', LONG],
    ];
    it.each(NAMED)('the name of %s is cut before its tab is wider than the strip, and is whole on hover', (_what, state, tab, whole) => {
        const at = from(draw(state), tab), button = from(at, '<button'), name = from(button, `title="${whole}"`);
        expect(classes(at)).toEqual(expect.arrayContaining(['min-w-0', 'max-w-full']));
        expect(classes(button)).toContain('min-w-0');
        expect(classes(name)).toEqual(expect.arrayContaining(['min-w-0', 'truncate']));
    });

    it('what stands beside a long name stays whole', () => {
        const at = from(draw(opened('t1')), 'data-terminal-tab="t1"');
        for (const part of ['data-terminal-suspend="t1"', 'data-terminal-hide="t1"', 'data-terminal-close="t1"']) expect(classes(from(at, part)), part).toContain('shrink-0');
    });

    it('the hidden ones go on in a further row too, each cut and whole on hover', () => {
        const html = draw(['t1', 't2', 't3'].reduce((s, id) => terminalHidden(s, id), opened('t1', 't2', 't3', 't4'))), list = from(html, 'data-terminal-hidden-list');
        expect(classes(list)).toEqual(expect.arrayContaining(['flex-wrap', 'min-w-0', 'max-w-full']));
        const show = from(list, 'data-terminal-show="t1"');
        expect(tag(show)).toContain(`title="Show ${LONG}: /usr/local/bin/${LONG}"`); expect(classes(show)).toContain('max-w-full');
        expect(show.slice(0, show.indexOf('</button>'))).toMatch(/class="[^"]*\btruncate\b/);
    });
});
