// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { THEME_STORAGE_KEY, setThemePreference } from '@particle-academy/react-fancy';
import type { DeckItem } from '../src/core/deck.js';
import { FilesPanel } from '../src/renderer/components/FilesPanel.js';
import { Inspector } from '../src/renderer/components/Inspector.js';
import { QuestionApp } from '../src/renderer/components/QuestionApp.js';
import { RepoChangesView } from '../src/renderer/components/RepoChangesPanel.js';
import { followLook } from '../src/renderer/window-look.js';

/** ONE LOOK IN ONE WINDOW (Tynn #1548): a file or code shown in a window is light or dark as the window is, not as the computer is. */
const item = {
    id: 'q_1', source: 'agent-question', agentId: 'a1', agentName: 'atlas', workspaceId: 'orbit', title: 'Look', blocking: true, priority: 'normal', at: 1,
    answer: { kind: 'form', fields: 1, questions: [{ header: 'Look', question: 'Is `src/a.ts:2` right?', options: [{ label: 'Yes' }, { label: 'No' }] }] }, forwardedFrom: null,
} as unknown as DeckItem;

describe('the file in the question window', () => {
    let host: HTMLElement, root: Root, computerDark = false;
    const real = window.matchMedia;
    const show = (line: number | null) => act(() => root.render(
        <QuestionApp view={{ item, waiting: 0 }} sending={false} refusal={null} onAnswer={() => {}} onLater={() => {}} onDismiss={() => {}} now={10_000} onOpenFile={() => {}} onCloseFile={() => {}}
            drawer={{ path: 'src/a.ts', text: 'const a = 1;\nconst b = 2;', line }} />));
    const ground = () => host.querySelector<HTMLElement>('[data-question-drawer] [data-fancy-code-panel]')!.style.backgroundColor;

    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        window.matchMedia = ((query: string) => ({ matches: query.includes('dark') && computerDark, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as unknown as typeof window.matchMedia;
        host = document.body.appendChild(document.createElement('div'));
        root = createRoot(host);
    });
    afterEach(() => { act(() => root.unmount()); host.remove(); window.localStorage.clear(); window.matchMedia = real; });

    it.each([['at a line', 2], ['with no line', null]])('%s: the window\'s look, whatever the computer\'s is, and it changes with it', (_what, line) => {
        const seen: Record<string, string> = {};
        for (const [look, dark] of [['dark', false], ['light', true]] as const) {
            computerDark = dark;
            act(() => setThemePreference(look));
            show(line);
            seen[look] = ground();
        }
        expect(seen['dark']).toBeTruthy();
        expect(seen['dark']).not.toBe(seen['light']);
        // The computer's own look the same way round gives the same two grounds: neither of the above was the computer's.
        for (const look of ['dark', 'light'] as const) { computerDark = look === 'dark'; act(() => setThemePreference(look)); expect(ground()).toBe(seen[look]); }
    });

    it('the look is changed in another window: this one follows, its page and its file', () => {
        const stop = followLook();
        act(() => setThemePreference('light'));
        show(2);
        const light = ground();
        window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
        const told = (key: string) => act(() => { window.dispatchEvent(Object.assign(new Event('storage'), { key })); });
        told('something-else');
        expect(ground()).toBe(light);
        told(THEME_STORAGE_KEY);
        expect(ground()).not.toBe(light);
        expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
        stop();
    });
});

describe('a comparison, and the other views of code', () => {
    let host: HTMLElement, root: Root, computerDark = false;
    const real = window.matchMedia;
    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        window.matchMedia = ((query: string) => ({ matches: query.includes('dark') && computerDark, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as unknown as typeof window.matchMedia;
        host = document.body.appendChild(document.createElement('div'));
        root = createRoot(host);
    });
    afterEach(() => { act(() => root.unmount()); host.remove(); window.localStorage.clear(); window.matchMedia = real; });

    const text = 'const a = 1;\n', other = 'const a = 2;\n', unified = '--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-const a = 1;\n+const a = 2;\n';
    const files = (over: object) => <FilesPanel workspace={{ id: 'tynn', path: '/w/tynn' }} tree={[]} state={null} tabs={['a.ts']} pinned={false} onSelect={() => {}} onCloseTab={() => {}} onClose={() => {}} open={{ ok: true, path: 'a.ts', text: other, sha: 'a' }} {...over} />;
    const VIEWS = {
        'Files, Show diff': files({ blindDiff: { path: 'a.ts', before: text } }),
        'the inspector, an edit': <Inspector content={{ kind: 'diff', path: 'a.ts', before: text, after: other }} onClose={() => {}} />,
        'the inspector, an edit as the provider sent it': <Inspector content={{ kind: 'unified', path: 'a.ts', unified }} onClose={() => {}} />,
    } as const;

    it.each(Object.entries(VIEWS))('%s: a comparison is light or dark as the window is, whatever the computer is', (_where, view) => {
        for (const [look, dark] of [['light', true], ['dark', false], ['light', false], ['dark', true]] as const) {
            computerDark = dark;
            act(() => setThemePreference(look));
            act(() => root.render(<div key={`${look}${dark}`}>{view}</div>));
            const diff = host.querySelector('[data-fancy-diff]');
            expect(diff).not.toBeNull();
            expect({ look, dark, drawn: diff!.classList.contains('dark') ? 'dark' : 'light' }).toEqual({ look, dark, drawn: look });
        }
    });

    it('one that is open changes with the window', () => {
        act(() => setThemePreference('dark'));
        act(() => root.render(VIEWS['the inspector, an edit']));
        const dark = () => host.querySelector('[data-fancy-diff]')!.classList.contains('dark');
        expect(dark()).toBe(true);
        act(() => setThemePreference('light'));
        expect(dark()).toBe(false);
    });

    it('what takes its look from the page itself is drawn the same on a light and on a dark computer', () => {
        const views = [
            <Inspector content={{ kind: 'content', path: 'a.ts', text, note: 'n' }} onClose={() => {}} />,
            <Inspector content={{ kind: 'text', text }} onClose={() => {}} />,
            <Inspector content={{ kind: 'json', value: { a: 1 } }} onClose={() => {}} />,
            <RepoChangesView repos={[{ rel: '.', name: 'a' }]} repoRel="." status={null} selected={['a.ts']} diff={unified} busy={false} error={null} notice={null} draft={{ message: '' }} on={{}} />,
        ];
        act(() => setThemePreference('light'));
        for (const [i, view] of views.entries()) {
            const drawn = [false, true].map((dark) => { computerDark = dark; act(() => root.render(<div key={`${i}${dark}`}>{view}</div>)); return host.innerHTML.replace(/(id|for|aria-[a-z]+)="[^"]*"/g, ''); });
            expect(drawn[0]!.length).toBeGreaterThan(100);
            expect(drawn[1]).toBe(drawn[0]);
        }
        // Their dark colours are Tailwind's `dark:`, which here is the page's class and not the computer's look.
        expect(readFileSync(join(__dirname, '..', 'src', 'renderer', 'styles.css'), 'utf8')).toContain('@custom-variant dark (&:where(.dark, .dark *));');
    });

    it("the Repository panel's button says what it does: one below the other, then side by side again", () => {
        act(() => root.render(<RepoChangesView repos={[{ rel: '.', name: 'a' }]} repoRel="." status={null} selected={['a.ts']} diff={unified} busy={false} error={null} notice={null} draft={{ message: '' }} on={{}} />));
        const button = () => host.querySelector<HTMLButtonElement>('[data-action="repo-diff-mode"]')!, drawn = () => [host.querySelector('[data-git-diff-lines]')!.getAttribute('data-git-diff-lines'), button().textContent];
        expect(drawn()).toEqual(['split', 'Show one below the other']);
        act(() => button().click());
        expect(drawn()).toEqual(['unified', 'Show side by side']);
        act(() => button().click());
        expect(drawn()).toEqual(['split', 'Show one below the other']);
        // The viewer's own, which names the way it is, is not shown beside it.
        expect(readFileSync(join(__dirname, '..', 'src', 'renderer', 'styles.css'), 'utf8').replace(/\s+/g, ' ')).toContain('[data-repo-panel] [data-git-diff] > header { display: none; }');
        expect(host.querySelector('[data-git-diff] > header [data-git-diff-mode-toggle]')).not.toBeNull();
    });
});

/**
 * EVERY PLACE THAT DRAWS A FILE OR CODE WITH A `theme` OF ITS OWN, and where its look comes from. A new one is added here, with a look that
 * is the window's: the package's own word for "no theme given" is the computer's look. `OF THE PAGE`: it takes no `theme` and has the
 * page's own look, by its class or its colours.
 */
const PLACES: Record<string, readonly string[]> = {
    'components/FilesPanel.tsx': ["FileViewer theme={theme ?? 'auto'}", "CodeEditor theme={theme ?? 'auto'}"],
    'components/QuestionApp.tsx': ['FileViewer theme={look}', 'CodeEditor theme={look}'],
    'components/Comparison.tsx': ['FancyDiff theme={useWindowLook()}'],
    'components/Inspector.tsx': ['CodeView OF THE PAGE', 'JsonEditor OF THE PAGE', 'CodeView OF THE PAGE'],
    'components/PluginPane.tsx': ['JsonEditor OF THE PAGE'],
    'components/RepoChangesPanel.tsx': ['DiffViewer OF THE PAGE'],
};

const OF_THE_PAGE = new Set(['CodeView', 'DiffViewer', 'JsonEditor', 'CodeBlock']);

describe('every place that shows a file or code', () => {
    const src = join(__dirname, '..', 'src', 'renderer');
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).map((f) => f.replaceAll('\\', '/')).filter((f) => f.endsWith('.tsx'));
    /** The code without its comments: a comment may name the elements. */
    const code = (file: string) => readFileSync(join(src, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

    it('is in the list, with the look it is given', () => {
        const found: Record<string, string[]> = {};
        for (const file of files) {
            for (const m of code(file).matchAll(/<(FileViewer|CodeEditor|MarkdownEditor|FancyDiff|CodeView|DiffViewer|JsonEditor|CodeBlock)\s([\s\S]*?)(?:\/>|>\n)/g)) (found[file] ??= []).push(`${m[1]} ${/\btheme=(?:\{[^}]*\}|"[^"]*")/.exec(m[2]!)?.[0] ?? (OF_THE_PAGE.has(m[1]!) ? 'OF THE PAGE' : 'NO THEME')}`);
        }
        expect(found).toEqual(PLACES);
    });

    it('Files is given the window\'s look wherever it is shown', () => {
        const shown = files.flatMap((file) => [...code(file).matchAll(/<FilesPanel\s/g)].map(() => file));
        expect(shown).toEqual(['components/FilesPanelContainer.tsx']);
        expect(code('components/FilesPanelContainer.tsx')).toMatch(/\{ resolved: theme \} = useTheme\(\)[\s\S]*<FilesPanel [\s\S]*\btheme=\{theme\}/);
    });
});
