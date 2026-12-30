// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { THEME_STORAGE_KEY, setThemePreference } from '@particle-academy/react-fancy';
import type { DeckItem } from '../src/core/deck.js';
import { QuestionApp } from '../src/renderer/components/QuestionApp.js';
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

/**
 * EVERY PLACE THAT DRAWS A FILE OR CODE WITH A `theme` OF ITS OWN, and where its look comes from. A new one is added here, with a look that
 * is the window's: the package's own word for "no theme given" is the computer's look.
 */
const PLACES: Record<string, readonly string[]> = {
    'components/FilesPanel.tsx': ["FileViewer theme={theme ?? 'auto'}", "CodeEditor theme={theme ?? 'auto'}"],
    'components/QuestionApp.tsx': ['FileViewer theme={look}', 'CodeEditor theme={look}'],
};

describe('every place that shows a file or code', () => {
    const src = join(__dirname, '..', 'src', 'renderer');
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).map((f) => f.replaceAll('\\', '/')).filter((f) => f.endsWith('.tsx'));
    /** The code without its comments: a comment may name the elements. */
    const code = (file: string) => readFileSync(join(src, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

    it('is in the list, with the look it is given', () => {
        const found: Record<string, string[]> = {};
        for (const file of files) {
            for (const m of code(file).matchAll(/<(FileViewer|CodeEditor|MarkdownEditor)\s([\s\S]*?)(?:\/>|>\n)/g)) (found[file] ??= []).push(`${m[1]} ${/\btheme=(?:\{[^}]*\}|"[^"]*")/.exec(m[2]!)?.[0] ?? 'NO THEME'}`);
        }
        expect(found).toEqual(PLACES);
    });

    it('Files is given the window\'s look wherever it is shown', () => {
        const shown = files.flatMap((file) => [...code(file).matchAll(/<FilesPanel\s/g)].map(() => file));
        expect(shown).toEqual(['components/FilesPanelContainer.tsx']);
        expect(code('components/FilesPanelContainer.tsx')).toMatch(/\{ resolved: theme \} = useTheme\(\)[\s\S]*<FilesPanel [\s\S]*\btheme=\{theme\}/);
    });
});
