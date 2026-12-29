import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Button } from '@particle-academy/react-fancy';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseAst } from 'vite';
import { describe, expect, it } from 'vitest';
import { HostButton } from '../src/renderer/components/HostButton.js';

/**
 * EVERY FORM STILL SUBMITS (react-fancy 6.0.0, 2026-11-01: `<Button>` now defaults to type="button").
 *
 * Under 5.x an untyped react-fancy Button inside a <form> was a submit button; under 6.0.0 it is not. A form submits on a
 * click and on Enter (the HTML spec's implicit submission) through its DEFAULT BUTTON — its first submit control — or,
 * with no submit control, only when it has exactly one text field. So every <form onSubmit> in the renderer must have:
 *   - a submit control: a react-fancy Button or raw <button> with type="submit", a raw <button> with no type (native
 *     default: submit), an <input type="submit">, or a component whose JSX has one of those: same-file (TynnBoardPanel's
 *     SubmitButton) or imported by name from a sibling module (TynnSlicePanel's SendButton, from TynnBoardForms); or
 *   - exactly one single-line text field and no submit control (implicit submission still applies).
 * And no react-fancy Button inside a form may be untyped: under 6.0.0 it silently stopped submitting; say which it is.
 *
 * Read from the syntax tree (Vite's parseAst), like test/real-buttons-guard.test.ts. Lexical nesting: a form's controls
 * written inside the same JSX element (or a same-file component it renders).
 */

type N = { type: string; start: number; end: number; [k: string]: unknown };
const isN = (v: unknown): v is N => !!v && typeof v === 'object' && typeof (v as N).type === 'string';
const TEXT_TYPES = new Set(['', 'text', 'search', 'email', 'url', 'tel', 'password', 'number']);

export interface FormFinding { file: string; line: number; submits: number; textFields: number; untypedFancy: number[] }

const attrs = (o: N): Map<string, string | null> => {
    const m = new Map<string, string | null>();
    for (const a of (o.attributes as N[]) ?? []) {
        if (a.type !== 'JSXAttribute') continue;
        const v = a.value as N | null;
        m.set(String((a.name as N).name), v && v.type === 'Literal' ? String(v.value) : v ? '{expr}' : null);
    }
    return m;
};

const isSubmit = (name: string, a: Map<string, string | null>) =>
    ((name === 'Button' || name === 'button' || name === 'HostButton') && a.get('type') === 'submit') || (name === 'button' && !a.has('type')) || (name === 'input' && a.get('type') === 'submit');

/** A module's function components by name, and what it imports by name from a relative module (local name -> where, what). */
function moduleOf(source: string, file: string) {
    const ast = parseAst(source, { lang: 'tsx' }, file) as unknown as N;
    const comps = new Map<string, N>();
    const imports = new Map<string, { from: string; name: string }>();
    const collect = (n: N) => {
        if (n.type === 'FunctionDeclaration' && isN(n.id)) comps.set(String(n.id.name), n);
        if (n.type === 'VariableDeclarator' && isN(n.id) && isN(n.init) && /Function/.test(n.init.type)) comps.set(String(n.id.name), n.init);
        if (n.type === 'ImportDeclaration' && isN(n.source) && String(n.source.value).startsWith('.')) {
            for (const sp of (n.specifiers as N[]) ?? []) if (sp.type === 'ImportSpecifier' && isN(sp.imported) && isN(sp.local)) imports.set(String(sp.local.name), { from: String((n.source as N).value), name: String(sp.imported.name) });
        }
        for (const [k, v] of Object.entries(n)) if (k !== 'type' && k !== 'start' && k !== 'end') for (const x of Array.isArray(v) ? v : [v]) if (isN(x)) collect(x);
    };
    collect(ast);
    return { ast, comps, imports };
}

/**
 * Reads a sibling module's source by its import path ('./TynnBoardForms.js'), or null. Without one, only same-file
 * components count (the reader's own controls pass none).
 */
export type ReadModule = (from: string) => { source: string; file: string } | null;

/** Whether component `name` of this module renders a submit control: directly, through its own components, or through one it imports. */
function submitsThrough(mod: ReturnType<typeof moduleOf>, name: string, read: ReadModule | undefined, seen: Set<string>, key: string): boolean {
    const body = mod.comps.get(name);
    if (!body) {
        const imp = mod.imports.get(name);
        const other = imp && read ? read(imp.from) : null;
        if (!imp || !other) return false;
        return submitsThrough(moduleOf(other.source, other.file), imp.name, undefined, seen, `${other.file}#${imp.name}`);
    }
    if (seen.has(key)) return false;
    seen.add(key);
    let found = false;
    const walk = (n: N) => {
        if (found) return;
        if (n.type === 'JSXElement') {
            const o = n.openingElement as N;
            const nm = String((o.name as N).name ?? '');
            if (isSubmit(nm, attrs(o)) || (/^[A-Z]/.test(nm) && nm !== 'Button' && submitsThrough(mod, nm, read, seen, `${key}>${nm}`))) { found = true; return; }
        }
        for (const [k, v] of Object.entries(n)) if (k !== 'type' && k !== 'start' && k !== 'end') for (const x of Array.isArray(v) ? v : [v]) if (isN(x)) walk(x);
    };
    walk(body);
    return found;
}

export function formsIn(source: string, file: string, read?: ReadModule): FormFinding[] {
    const mod = moduleOf(source, file);
    const { ast } = mod;
    const lineOf = (o: number) => source.slice(0, o).split('\n').length;
    const componentSubmits = (name: string): boolean => submitsThrough(mod, name, read, new Set(), `${file}#${name}`);
    const out: FormFinding[] = [];
    const walk = (n: N, form: FormFinding | null) => {
        let f = form;
        if (n.type === 'JSXElement') {
            const o = n.openingElement as N;
            const name = String((o.name as N).name ?? '');
            const a = attrs(o);
            if (name === 'form' && a.has('onSubmit')) {
                f = { file, line: lineOf(o.start), submits: 0, textFields: 0, untypedFancy: [] };
                out.push(f);
            } else if (f) {
                if (isSubmit(name, a) || (/^[A-Z]/.test(name) && name !== 'Button' && componentSubmits(name))) f.submits++;
                if (name === 'Button' && !a.has('type') && !a.has('href')) f.untypedFancy.push(lineOf(o.start));
                if ((name === 'input' && TEXT_TYPES.has(a.get('type') ?? '')) || name === 'Input') f.textFields++;
            }
        }
        for (const [k, v] of Object.entries(n)) if (k !== 'type' && k !== 'start' && k !== 'end') for (const x of Array.isArray(v) ? v : [v]) if (isN(x)) walk(x, f);
    };
    walk(ast, null);
    return out;
}

const problems = (fs: readonly FormFinding[]) =>
    fs.flatMap((f) => [
        ...(f.submits === 0 && f.textFields !== 1 ? [`${f.file}:${f.line} has no submit control and ${f.textFields} text fields: neither a click nor Enter submits it`] : []),
        ...f.untypedFancy.map((l) => `${f.file}:${l} an untyped react-fancy Button inside a form (6.0.0: type="button", it no longer submits) — give it type="submit" or type="button"`),
    ]);

describe('react-fancy Button types, the contract the forms below rely on (6.0.0)', () => {
    const tag = (html: string) => /<button\b[^>]*>/.exec(html)?.[0] ?? '';
    it('an untyped Button is type="button" (it never submits a form by accident)', () => {
        expect(tag(renderToStaticMarkup(createElement(Button, null, 'Open')))).toMatch(/\stype="button"/);
    });
    it('an explicit type="submit" stays a submit (the default does not override it)', () => {
        const html = renderToStaticMarkup(createElement(Button, { type: 'submit' }, 'Save'));
        expect(tag(html)).toMatch(/\stype="submit"/);
        expect(tag(html)).not.toMatch(/\stype="button"/);
    });
    it('a HostButton is the Button it draws: with type="submit" it submits, without a type it does not (Tynn #1452)', () => {
        const drawn = (type?: 'submit') => tag(renderToStaticMarkup(createElement(HostButton, { action: 'accounts.keep-key', run: () => undefined, children: 'Save', ...(type ? { type } : {}) })));
        expect(drawn('submit')).toMatch(/\stype="submit"/);
        expect(drawn()).toMatch(/\stype="button"/);
        const read = (type: string) => problems(formsIn(`const A = () => <form onSubmit={s}><textarea /><HostButton action="a"${type}>Save</HostButton></form>;`, 'x.tsx'));
        expect(read(' type="submit"')).toEqual([]);
        expect(read('')).toHaveLength(1);
    });
});

describe('the contract reader (positive and negative controls)', () => {
    it('flags an untyped Button inside a form, and a many-field form with no submit', () => {
        const src = `const A = () => <form onSubmit={s}><input /><input /><Button>Save</Button></form>;`;
        expect(problems(formsIn(src, 'x.tsx'))).toHaveLength(2);
    });
    it('accepts a typed submit Button, a raw untyped <button> (native submit), a submit via a same-file component, and one text field', () => {
        const src = [
            'function Go() { return <button type="submit">Go</button>; }',
            'const A = () => <>',
            '  <form onSubmit={s}><input /><input /><Button type="submit">Save</Button><Button type="button">Cancel</Button></form>',
            '  <form onSubmit={s}><input /><input /><button>Send</button></form>',
            '  <form onSubmit={s}><input /><textarea /><Go /></form>',
            '  <form onSubmit={s}><input placeholder="url" /></form>',
            '</>;',
        ].join('\n');
        const fs = formsIn(src, 'x.tsx');
        expect(fs).toHaveLength(4);
        expect(problems(fs)).toEqual([]);
    });
    it('follows a component imported from a sibling module: one that submits counts, one that does not is still flagged', () => {
        const sibling = [
            "export function Send() { return <Button type=\"submit\">Send</Button>; }",
            "export function Close() { return <Button type=\"button\">Close</Button>; }",
        ].join('\n');
        const read: ReadModule = (from) => (from === './Parts.js' ? { source: sibling, file: 'Parts.tsx' } : null);
        const src = [
            "import { Send, Close as Shut } from './Parts.js';",
            'const A = () => <>',
            '  <form onSubmit={s}><textarea /><Send /></form>',
            '  <form onSubmit={s}><textarea /><Shut /></form>',
            '</>;',
        ].join('\n');
        expect(problems(formsIn(src, 'x.tsx', read))).toEqual(['x.tsx:4 has no submit control and 0 text fields: neither a click nor Enter submits it']);
        // Without the sibling's source, an imported Send is unknown, so both forms are flagged (as before).
        expect(problems(formsIn(src, 'x.tsx'))).toHaveLength(2);
    });
});

describe('every form in the renderer submits on a click and on Enter', () => {
    const root = fileURLToPath(new URL('../src/renderer', import.meta.url));
    const files: string[] = [];
    const walkDir = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walkDir(join(d, e.name)); else if (e.name.endsWith('.tsx')) files.push(join(d, e.name)); } };
    walkDir(root);
    // A sibling module, by its import path ('./TynnBoardForms.js' is TynnBoardForms.tsx beside the file).
    const readNear = (file: string): ReadModule => (from) => {
        const path = join(dirname(file), from.replace(/\.js$/, '.tsx'));
        return existsSync(path) ? { source: readFileSync(path, 'utf8'), file: path } : null;
    };
    const forms = files.flatMap((f) => formsIn(readFileSync(f, 'utf8'), f.slice(root.length + 1).split('\\').join('/'), readNear(f)));

    it('reads the forms at all (COUNTED: the renderer has at least 20 forms with onSubmit)', () => {
        expect(forms.length).toBeGreaterThanOrEqual(20);
    });

    it('each has a submit control or is a one-field form; no react-fancy Button inside a form is untyped', () => {
        const p = problems(forms);
        expect(p, p.join('\n')).toEqual([]);
    });
});
