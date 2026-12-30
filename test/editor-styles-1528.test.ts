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
        for (const [, name] of [...readFileSync(file, 'utf8').matchAll(/(?:^|\n)\s*(?:import|export)(?!\s+type\b)[^;'"]*['"]([^'"]+)['"]|\bimport\('([^']+)'\)/g)].map((m) => [m[0], m[1] ?? m[2]!] as const)) {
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
