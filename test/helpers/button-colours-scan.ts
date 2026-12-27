import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseAst } from 'vite';

/**
 * BUTTONS THAT PAINT THEMSELVES (Tynn #1357), read in the renderer's syntax tree. Fancy's plain Button carries its own
 * `dark:bg-zinc-800`, and a `bg-…` class does not replace a `dark:bg-…` one: a Button made blue by a class is blue in the light
 * theme and grey in the dark one. Its colour is Fancy's to give (`color="blue"`), or the Button is a ghost, which has no dark
 * background of its own.
 */
export interface Painted {
    file: string;
    line: number;
    /** `background`: a colour of its own over Fancy's. `text`: Fancy's colour, with another text colour than Fancy's on it. */
    what: 'background' | 'text';
    classes: string[];
}

type N = { type: string; start: number; end: number; [k: string]: unknown };
const isN = (v: unknown): v is N => !!v && typeof v === 'object' && typeof (v as N).type === 'string';
const kids = (n: N): N[] => Object.entries(n).flatMap(([k, v]) => (k === 'type' ? [] : (Array.isArray(v) ? v : [v]).filter(isN)));
const BUTTONS = new Set(['Button', 'HostButton', 'WordButton']);
/** The greys a surface is made of: a Button in one of these is meant to be plain, and is in both themes. */
const PLAIN = /^bg-(?:transparent|\[var\(--(?:bg-\d|surface(?:-raised)?)\)\](?:\/\d+)?)$/;
const TEXT_COLOUR = /^(?:dark:)?text-(?:white|black|\[var\(--|[a-z]+-\d{2,3}\b)/;

export function paintedButtons(files: ReadonlyMap<string, string>): Painted[] {
    const trees = [...files].map(([file, text]) => ({ file, text, tree: parseAst(text, { lang: file.endsWith('.tsx') ? 'tsx' : 'ts' }, file) as unknown as N, consts: new Map<string, N>() }));
    const shared = new Map<string, N>();
    for (const t of trees) {
        const collect = (n: N, exported: boolean): void => {
            if (n.type === 'VariableDeclarator' && isN(n.id) && n.id.type === 'Identifier' && isN(n.init)) {
                t.consts.set(String(n.id.name), n.init);
                if (exported) shared.set(String(n.id.name), n.init);
            }
            for (const k of kids(n)) collect(k, n.type === 'ExportNamedDeclaration' || (exported && n.type === 'VariableDeclaration'));
        };
        collect(t.tree, false);
    }
    const found: Painted[] = [];
    for (const { file, text, tree, consts } of trees) {
        const strings = (n: N, seen: Set<N>): string[] => {
            if (seen.has(n)) return [];
            seen.add(n);
            if (n.type === 'Literal') return typeof n.value === 'string' ? [n.value] : [];
            if (n.type === 'TemplateElement') return [String((n.value as { cooked?: string }).cooked ?? '')];
            if (n.type === 'Identifier') {
                const v = consts.get(String(n.name)) ?? shared.get(String(n.name));
                return v ? strings(v, seen) : [];
            }
            if (n.type === 'MemberExpression') return strings(n.object as N, seen);
            // The question a choice hangs on is no class.
            if (n.type === 'ConditionalExpression') return [n.consequent, n.alternate].filter(isN).flatMap((k) => strings(k, seen));
            if (n.type === 'LogicalExpression' && n.operator === '&&') return strings(n.right as N, seen);
            return kids(n).flatMap((k) => strings(k, seen));
        };
        const walk = (n: N): void => {
            if (n.type === 'JSXOpeningElement' && BUTTONS.has(String((n.name as N).name))) {
                const attr = (name: string) => (n.attributes as N[]).find((a) => a.type === 'JSXAttribute' && (a.name as N).name === name)?.value;
                const said = (name: string): string[] => { const v = attr(name); return isN(v) ? strings(v, new Set()) : []; };
                const variant = said('variant');
                const ghost = variant.length > 0 && variant.every((v) => v === 'ghost');
                const classes = [...new Set(said('className').join(' ').split(/\s+/).filter(Boolean))];
                const line = text.slice(0, n.start).split('\n').length;
                // A tint that says its own dark colour too is there in both themes; a solid colour is Fancy's to give.
                const dark = classes.some((c) => c.startsWith('dark:bg-'));
                const own = classes.filter((c) => c.startsWith('bg-') && !PLAIN.test(c) && !(dark && /color-mix|\/\d+$/.test(c)));
                if (!ghost && own.length > 0) found.push({ file, line, what: 'background', classes: own });
                const over = classes.filter((c) => TEXT_COLOUR.test(c));
                if (!ghost && isN(attr('color')) && over.length > 0) found.push({ file, line, what: 'text', classes: over });
            }
            kids(n).forEach(walk);
        };
        walk(tree);
    }
    return found;
}

/** Every `.tsx` and `.ts` of the renderer, by its path under it. */
export function rendererSources(root = 'src/renderer'): Map<string, string> {
    const names = (readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).sort();
    return new Map(names.map((f) => [f.replaceAll('\\', '/'), readFileSync(join(root, f), 'utf8')]));
}
