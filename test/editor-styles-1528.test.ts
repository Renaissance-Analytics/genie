import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * EVERY WINDOW THAT SHOWS TEXT IN FANCY-CODE LOADS ITS STYLES (Tynn #1528). Since 0.18.3 a text without colours is drawn by the text
 * box itself, and only the package's styles.css gives that box its monospace letters: without it the text stands in the window's
 * ordinary letters.
 */
const RENDERER = resolve('src/renderer');
const SHEET = '@particle-academy/fancy-code/styles.css';

/** What a page's code imports, its own files followed; imports of types only are not in the built page. */
function imported(entry: string): Set<string> {
    const seen = new Set<string>(), names = new Set<string>(), left = [entry];
    for (let file = left.pop(); file !== undefined; file = left.pop()) {
        if (seen.has(file)) continue;
        seen.add(file);
        for (const [, name] of [...readFileSync(file, 'utf8').matchAll(/(?:^|\n)\s*(?:import|export)(?!\s+type\b)[^;'"=]*['"]([^'"]+)['"]|\bimport\('([^']+)'\)/g)].map((m) => [m[0], m[1] ?? m[2]!] as const)) {
            if (!name.startsWith('.')) { names.add(name); continue; }
            const base = join(dirname(file), name.replace(/\.js$/, ''));
            const found = [`${base}.tsx`, `${base}.ts`].find((path) => existsSync(path));
            if (found) left.push(found);
        }
    }
    return names;
}

describe('the windows that show text in the editor', () => {
    const pages = readdirSync(RENDERER).filter((name) => /(^|-)main\.tsx$/.test(name)).map((name) => ({ name, names: imported(join(RENDERER, name)) }));
    const withEditor = pages.filter((page) => page.names.has('@particle-academy/fancy-code'));

    it('CONTROL: they are the main, the question and the doctor window, and other windows have no editor', () => {
        expect(withEditor.map((page) => page.name).sort()).toEqual(['doctor-main.tsx', 'main.tsx', 'question-main.tsx']);
        expect(pages.length).toBeGreaterThan(withEditor.length);
    });

    it('load the styles of the editor', () => {
        expect(withEditor.filter((page) => !page.names.has(SHEET)).map((page) => page.name)).toEqual([]);
    });
});

/**
 * THE REPOSITORY PANEL LOADS ITS OWN SHEET, AND ONLY THE PANEL CHANGES (Tynn #1548). Without it the lines of a changed file run on after
 * each other, with nothing that says which are new and which are gone.
 */
describe('the sheet of the Repository panel', () => {
    const GIT = '@particle-academy/fancy-git-ui';
    const main = readFileSync(join(RENDERER, 'main.tsx'), 'utf8'), own = readFileSync(join(RENDERER, 'styles.css'), 'utf8');
    const sheet = readFileSync(resolve('node_modules', GIT, 'dist/styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const selectors = [...sheet.matchAll(/([^{};]+)\{[^{}]*\}/g)].flatMap((m) => m[1]!.split(',')).map((s) => s.trim());

    it("is loaded by the window that has the panel, after Genie's own", () => {
        const pages = readdirSync(RENDERER).filter((name) => /(^|-)main\.tsx$/.test(name) && imported(join(RENDERER, name)).has(GIT));
        expect(pages).toEqual(['main.tsx']);
        expect(main.indexOf(`import '${GIT}/styles.css'`)).toBeGreaterThan(main.indexOf("import './styles.css'"));
    });

    it('CONTROL: it colours what is new and what is gone', () => {
        expect(selectors).toEqual(expect.arrayContaining(['[data-git-diff-line][data-kind=addition]', '[data-git-diff-line][data-kind=deletion]']));
    });

    it('names only parts of the panel, but for one rule about every button, which Genie takes back', () => {
        expect(selectors.filter((s) => !s.startsWith('[data-git-'))).toEqual(['button:focus-visible']);
        expect(own.replace(/\s+/g, ' ')).toContain('@layer components { :root button:focus-visible { outline: revert-layer; outline-offset: revert-layer; } }');
    });

    it('takes its ground and its words from Genie, not from the computer', () => {
        const asked = [...new Set([...sheet.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!))].sort();
        // The two of the kit's own colours have their green and red in the sheet itself; Genie sets neither.
        expect(asked).toEqual(['--color-background', '--color-foreground', '--color-ring', '--fancy-p-danger-500', '--fancy-p-success-500']);
        expect(own).not.toContain('--fancy-p-');
        const panel = /\[data-repo-panel\] \{([^}]*)\}/.exec(own)?.[1] ?? '';
        expect(panel).toContain('--color-background: var(--bg-0)');
        expect(panel).toContain('--color-foreground: var(--fg-1)');
    });
});

/**
 * EVERY FANCY PACKAGE A WINDOW DRAWS WITH HAS ITS STYLES THERE (Tynn #1548): its own sheet loaded, and its classes known to Tailwind, or
 * its dark ones are not made and a comparison has light lines in a dark window.
 */
describe('the Fancy packages the main window draws with', () => {
    const own = readFileSync(join(RENDERER, 'styles.css'), 'utf8'), names = imported(join(RENDERER, 'main.tsx'));
    const used = [...new Set([...names].flatMap((name) => /^@particle-academy\/[\w-]+/.exec(name)?.[0] ?? []))];
    const dist = (name: string): string => resolve('node_modules', name, 'dist');
    const code = (name: string): string => (readdirSync(dist(name), { recursive: true }) as string[]).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(dist(name), f), 'utf8')).join('');

    it('have the classes they use made by Tailwind', () => {
        const withClasses = used.filter((name) => /\bdark:[a-z]/.test(code(name)));
        expect(withClasses).toEqual(expect.arrayContaining(['@particle-academy/react-fancy', '@particle-academy/fancy-code', '@particle-academy/fancy-diff']));
        expect(withClasses.filter((name) => !own.includes(`@source "../../node_modules/${name}/dist/**/*.js";`))).toEqual([]);
    });

    it('have their own sheet loaded, but for react-fancy, whose classes Tailwind makes here', () => {
        const withSheet = used.filter((name) => existsSync(join(dist(name), 'styles.css')));
        expect(withSheet).toContain('@particle-academy/fancy-diff');
        expect(withSheet.filter((name) => !names.has(`${name}/styles.css`))).toEqual(['@particle-academy/react-fancy']);
    });
});
