import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { changedGroups } from '../src/core/files-panel.js';
import { FilesPanel, type FilesPanelProps } from '../src/renderer/components/FilesPanel.js';
import { control } from './helpers/control-markup.js';

/**
 * THE FILE PANEL'S HEADER PER THE BOARD (`Workspace Files.dc.html`): 38px — `Files` · `All | Changed N` segmented
 * filter · "one per workspace" · pop-out · close (⌘B); a 264px tree. The Changed filter shows the files GROUPED BY WHO
 * changed them — `atlas · 5 files` with the agent's state dot, `you · 2 files`, `? · 1 file` for changes nobody
 * reported — in the tree's place, not as a footer afterthought. `Changed N` counts files; with none it reads `Changed`.
 */
const state = {
    files: [{ path: 'src/a.ts', agents: [{ id: 'a1', name: 'atlas' }], count: 1, inFlight: true }, { path: 'src/b.ts', agents: [{ id: 'a1', name: 'atlas' }], count: 1, inFlight: false }],
    activity: [{ agent: 'atlas', verb: 'writing' as const, path: 'src/a.ts' }],
    unreported: ['notes.md'],
    changed: [{ who: 'atlas', files: ['src/a.ts', 'src/b.ts'] }, { who: 'you', files: ['config/auth.php'] }, { who: '?', files: ['notes.md'] }],
};
const base: FilesPanelProps = {
    workspace: { id: 'tynn', name: 'Tynn.ai', path: '/w/tynn' }, tree: [], state, tabs: [], open: null, pinned: false,
    onSelect: () => {}, onCloseTab: () => {}, onPin: () => {}, onClose: () => {},
};
const render = (p: Partial<FilesPanelProps> = {}) => renderToStaticMarkup(<FilesPanel {...base} {...p} />);

describe('the header', () => {
    it('is 38px with Files, the All | Changed N filter (current marked), "one per workspace", and the controls', () => {
        const html = render({ filter: 'all', onFilter: () => {} });
        expect(html).toMatch(/<header[^>]*class="[^"]*h-\[38px\]/);
        expect(html).toMatch(/<div(?=[^>]*data-files-filter="")[^>]*role="radiogroup"/);
        expect(html).toMatch(/<button[^>]*role="radio"[^>]*aria-checked="true"[^>]*>All</);
        expect(html).toMatch(/<button[^>]*role="radio"[^>]*aria-checked="false"[^>]*>Changed 4</);
        expect(html).toContain('one per workspace');
        expect(html).toContain('data-action="files-view-menu"');
    });

    it('with nothing changed the chip reads `Changed`, not `Changed 0`', () => {
        const html = render({ state: { ...state, changed: null, unreported: [], files: [] }, filter: 'all', onFilter: () => {} });
        expect(html).toMatch(/<button[^>]*role="radio"[^>]*aria-checked="false"[^>]*>Changed</);
        expect(html).not.toContain('Changed 0');
    });

    it('the tree is 264px (the board), not 220', () => {
        expect(render()).toMatch(/w-\[264px\]/);
        expect(render()).not.toMatch(/w-\[220px\]/);
    });
});

describe('the Changed filter', () => {
    it('groups files by who changed them, with a header per group naming the count, you included, ? for unattributed', () => {
        const html = render({ filter: 'changed', onFilter: () => {} });
        expect(html).toMatch(/data-changed-group="atlas"[^>]*>[^<]*(<[^>]*>[^<]*)*atlas · 2 files/);
        expect(html).toMatch(/data-changed-group="you"[^>]*>[^<]*(<[^>]*>[^<]*)*you · 1 file/);
        expect(html).toContain('data-changed-group="?"');
        expect((html.match(/data-changed-file="/g) ?? []).length).toBe(4);
        // The tree itself is not drawn in this mode; the groups stand in its place.
        expect(html).not.toContain('data-files-skeleton');
    });

    it('All mode draws the tree and no groups; the footer no longer carries a Changes ▸ fold — the chip is the door', () => {
        const html = render({ filter: 'all', onFilter: () => {} });
        expect(html).not.toContain('data-changed-group');
        expect(html).not.toContain('<details data-changes');
        // The `data-changes` marker lives on the All | Changed switch while there are changes (absent when quiet).
        expect(html).toMatch(/<div(?=[^>]*data-files-filter="")[^>]*data-changes=""/);
        expect(render({ state: { ...state, changed: null, unreported: [], files: [] }, filter: 'all', onFilter: () => {} })).not.toContain('data-changes');
    });
});

describe('one number of changed files (Tynn #1678)', () => {
    /** The groups as the host makes them from the same reports. */
    const told = (reports: readonly { path: string; by: readonly string[] }[], mine: readonly string[], unreported: readonly string[]): NonNullable<FilesPanelProps['state']> => {
        const files = reports.map(({ path, by }) => ({ path, agents: by.map((name) => ({ id: `id-${name}`, name })), count: by.length, inFlight: false }));
        return { files, activity: [], unreported, changed: changedGroups(new Map(files.map((f) => [f.path, f])), { mine, unreported }) };
    };
    const numbers = (now: FilesPanelProps['state']) => {
        const html = render({ state: now, filter: 'changed', onFilter: () => {} });
        return { top: />Changed( \d+)?</.exec(html)?.[1]?.trim() ?? null, foot: />(\d+) changed in this workspace/.exec(html)?.[1] ?? null };
    };

    it('one of yours, one that two agents changed and one nobody reported are 3, at the top and at the foot', () => {
        expect(numbers(told([{ path: 'src/a.ts', by: ['atlas', 'wren'] }], ['config/auth.php'], ['notes.md']))).toEqual({ top: '3', foot: '3' });
    });

    it('a file that you and an agent changed is one file', () => {
        expect(numbers(told([{ path: 'src/a.ts', by: ['atlas'] }], ['src/a.ts'], []))).toEqual({ top: '1', foot: '1' });
    });

    it('only yours: the foot says so too', () => {
        expect(numbers(told([], ['src/a.ts', 'src/b.ts'], []))).toEqual({ top: '2', foot: '2' });
    });

    it('the number beside each name stays: a file of two agents is in both groups', () => {
        const html = render({ state: told([{ path: 'src/a.ts', by: ['atlas', 'wren'] }], ['config/auth.php'], ['notes.md']), filter: 'changed', onFilter: () => {} });
        for (const words of ['you · 1 file', 'atlas · 1 file', 'wren · 1 file', 'not attributed · 1 file']) expect(html).toContain(words);
        expect((html.match(/data-changed-file="src\/a\.ts"/g) ?? []).length).toBe(2);
    });

    it('nothing changed: no number anywhere', () => {
        expect(numbers(told([], [], []))).toEqual({ top: null, foot: null });
    });
});
