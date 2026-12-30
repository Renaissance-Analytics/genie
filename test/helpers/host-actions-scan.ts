import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';
import { parseAst } from 'vite';

/**
 * EVERY BUTTON THAT ASKS THE HOST FOR SOMETHING, FOUND (Tynn #1285), in the renderer's syntax tree. A call on the bridge is
 * where asking begins; a function that makes one carries it, and so does a component's prop that is given such a function, as
 * far down as it is handed. A Button whose press calls one of those asks the host.
 *
 * - `shown`: a HostButton or a HostChoice (its name is on src/core/host-actions.ts), or an ActButton (core/feature-press.ts names it).
 * - `loading`: a Button that draws its own work with Fancy's `loading`.
 * - `not-yet`: neither. test/host-actions-1285.test.ts holds their number, per file, to one that may only go down.
 *
 * Three kinds: a `button` (a menu's and a sidebar's item too), a `form` that is sent, also with Enter, and a `choice`: a switch, a
 * checkbox or a list that asks the host when it is changed.
 */
export interface Asking { file: string; line: number; label: string; kind: 'button' | 'form' | 'choice'; how: 'shown' | 'loading' | 'not-yet'; asks: string }

type N = { type: string; start: number; end: number; [k: string]: unknown };
const isN = (v: unknown): v is N => !!v && typeof v === 'object' && typeof (v as N).type === 'string';
const kids = (n: N): N[] => Object.entries(n).flatMap(([k, v]) => (k === 'type' || k === 'start' || k === 'end' ? [] : (Array.isArray(v) ? v : [v]).filter(isN)));
const some = (n: N, test: (x: N) => boolean): boolean => test(n) || kids(n).some((k) => some(k, test));

/** The bridge, by the names it goes by, and the window's one way to ask (use-features.ts, Tynn #1459); a call on anything of it asks the host. */
const BRIDGE = new Set(['bridge', 'resolvedBridge', 'ownBridge', 'localBridge', 'shownHost', 'updates']);
/** Reads and moves inside this window, and `see` and `openAgent`, which tell the host what is looked at: pressing them starts nothing there. */
const HARMLESS = /^(?:onNavigate|navigate|see|openAgent|set[A-Z]\w*|onOpenChange|onClose|onToggle|subscribe\w*|on[A-Z]\w*Bounds|onCancelDelete|onCancelUnmount|onOpenSettings)$/;

const SETS = /^set[A-Z]/;

/** What a switch, a checkbox or a list calls when it is changed. */
const CHANGED = /^on(?!Open)(?:[A-Z][A-Za-z]*)?Change$|^onSelect$/;

/** `a?.b!.c` as its names from the root: ['a', 'b', 'c']. */
function path(n: unknown): string[] {
    if (!isN(n)) return [];
    if (n.type === 'Identifier') return [String(n.name)];
    if (n.type === 'MemberExpression') return [...path(n.object), !n.computed && isN(n.property) ? String((n.property as N).name) : '[]'];
    if (n.type === 'ChainExpression' || n.type === 'TSNonNullExpression' || n.type === 'ParenthesizedExpression' || n.type === 'TSAsExpression') return path(n.expression);
    if (n.type === 'LogicalExpression') return path(n.left);
    return [];
}
const isFn = (n: unknown): n is N => isN(n) && (n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression' || n.type === 'FunctionDeclaration');

interface Component { name: string; file: string; fn: N; props: Map<string, string>; rest: string | null; all: string | null }

/** The buttons that show their own work, and what each hands on. */
const SHOWN: Readonly<Record<string, string>> = { HostButton: 'run', ActButton: 'onAction' };

export function scanAsking(files: ReadonlyMap<string, string>): Asking[] {
    const trees = new Map([...files].map(([file, text]) => [file, parseAst(text, { lang: 'tsx' }, file) as unknown as N]));
    const components = new Map<string, Component>();
    /** `file#Name` → where that name leads: another file's export, or what a wrapper (`stableView(Body)`, `memo(Body)`) draws. */
    const leads = new Map<string, string>();
    for (const [file, tree] of trees) {
        const note = (name: string, fn: N) => {
            if (!/^[A-Z]/.test(name)) return;
            const c: Component = { name, file, fn, props: new Map(), rest: null, all: null };
            let p = (fn.params as N[])[0];
            if (p?.type === 'AssignmentPattern') p = p.left as N;
            if (p?.type === 'Identifier') c.all = String(p.name);
            if (p?.type === 'ObjectPattern') for (const q of p.properties as N[]) {
                if (q.type === 'RestElement') { c.rest = String((q.argument as N).name); continue; }
                const value = (q.value as N).type === 'AssignmentPattern' ? (q.value as N).left as N : q.value as N;
                if (value.type === 'Identifier') c.props.set(String((q.key as N).name), String(value.name));
            }
            components.set(`${file}#${name}`, c);
        };
        const walk = (n: N) => {
            if (n.type === 'ImportDeclaration' && String((n.source as N).value).startsWith('.')) {
                const from = posix.join(posix.dirname(file), String((n.source as N).value)).replace(/[.]js$/, '.tsx');
                for (const q of n.specifiers as N[]) if (q.type === 'ImportSpecifier') leads.set(`${file}#${String((q.local as N).name)}`, `${from}#${String((q.imported as N).name)}`);
            }
            if (n.type === 'FunctionDeclaration' && isN(n.id)) note(String(n.id.name), n);
            if (n.type === 'VariableDeclarator' && isN(n.id) && isN(n.init)) {
                const init = n.init as N, called = init.type === 'CallExpression', fn = called ? (init.arguments as N[]).find(isFn) : isFn(init) ? init : undefined;
                if (fn && n.id.type === 'Identifier') note(String(n.id.name), fn);
                const inner = init.type === 'CallExpression' ? (init.arguments as N[])[0] : undefined;
                if (!fn && n.id.type === 'Identifier' && inner?.type === 'Identifier') leads.set(`${file}#${String(n.id.name)}`, `${file}#${String(inner.name)}`);
            }
            for (const k of kids(n)) walk(k);
        };
        walk(tree);
    }
    const resolve = (file: string, tag: string): string => { let at = `${file}#${tag}`; for (let i = 0; i < 6 && !components.has(at) && leads.has(at); i++) at = leads.get(at)!; return at; };
    /** Component → the props of it that ask the host, and what they came from. */
    const asks = new Map<string, Map<string, string>>([...components.keys()].map((k) => [k, new Map()]));
    let moved = true;
    const found = new Map<string, Asking>();
    const add = (c: Component, open: N, attrs: ReadonlyMap<string, N | null>, kind: Asking['kind'], asked: string, how: Asking['how']) => {
        const text = files.get(c.file)!, said = attrs.get('data-action') ?? attrs.get('action') ?? attrs.get('aria-label') ?? attrs.get('data-form') ?? attrs.get('label'), marked = said ? undefined : [...attrs.keys()].find((k) => k.startsWith('data-'));
        found.set(`${c.file}:${open.start}`, { file: c.file, line: text.slice(0, open.start).split('\n').length, asks: asked, label: said ? text.slice(said.start, said.end).slice(0, 60) : marked ?? '', kind, how });
    };
    const pass = (last: boolean) => {
        for (const c of components.values()) {
            const mine = asks.get(`${c.file}#${c.name}`)!;
            const names = new Map<string, string>();
            for (const [prop, local] of c.props) if (mine.has(prop)) names.set(local, mine.get(prop)!);
            const askedBy = (n: N): string | null => {
                const p = path(n);
                if (p.length === 0) return null;
                const end = p[p.length - 1]!;
                // `bridge.agents.setMode` asks the host, and so does a function of this component's own that is called `setMode`.
                if (BRIDGE.has(p[0]!) && p.length > 1) return HARMLESS.test(end) && !SETS.test(end) ? null : p.join('.');
                if (p.length === 1 && SETS.test(end) && names.has(end)) return names.get(end)!;
                if (HARMLESS.test(end)) return null;
                if (names.has(p[0]!)) return names.get(p[0]!)!;
                if ((p[0] === c.all || p[0] === c.rest) && p.length > 1 && mine.has(p[1]!)) return mine.get(p[1]!)!;
                return null;
            };
            /** What a function (or an object holding functions, or a name of one) asks, or null. */
            const carried = (n: unknown): string | null => {
                if (!isN(n)) return null;
                if (n.type === 'JSXExpressionContainer' || n.type === 'ParenthesizedExpression' || n.type === 'TSAsExpression' || n.type === 'ChainExpression' || n.type === 'TSNonNullExpression') return carried(n.expression);
                if (n.type === 'ConditionalExpression') return carried(n.consequent) ?? carried(n.alternate);
                if (n.type === 'LogicalExpression') return carried(n.left) ?? carried(n.right);
                if (n.type === 'Identifier' || n.type === 'MemberExpression') return askedBy(n);
                if (n.type === 'ObjectExpression') { for (const q of n.properties as N[]) { const r = carried(q.type === 'Property' ? q.value : q.argument); if (r) return r; } return null; }
                if (n.type === 'CallExpression') { for (const a of n.arguments as N[]) if (a.type === 'ObjectExpression' || isFn(a)) { const r = carried(a); if (r) return r; } return null; }
                if (isFn(n)) {
                    let hit: string | null = null;
                    some(n.body as N, (x) => { if (hit === null && x.type === 'CallExpression') hit = askedBy(x.callee as N); return hit !== null; });
                    return hit;
                }
                return null;
            };
            // `const { onOpen, connect } = props`, whatever stands before the props.
            some(c.fn.body as N, (x) => {
                if (x.type !== 'VariableDeclarator' || !isN(x.id) || x.id.type !== 'ObjectPattern' || !isN(x.init) || c.all === null || !some(x.init, (q) => q.type === 'Identifier' && q.name === c.all)) return false;
                for (const q of x.id.properties as N[]) if (q.type === 'Property' && isN(q.value)) {
                    const prop = String((q.key as N).name), value = q.value.type === 'AssignmentPattern' ? q.value.left as N : q.value;
                    if (mine.has(prop) && value.type === 'Identifier') names.set(String(value.name), mine.get(prop)!);
                }
                return false;
            });
            // The component's own functions, to the end: one may call another declared after it.
            const own: Array<[string, N]> = [];
            some(c.fn.body as N, (x) => {
                if (x.type === 'VariableDeclarator' && isN(x.id) && x.id.type === 'Identifier' && isN(x.init)) own.push([String(x.id.name), x.init]);
                if (x.type === 'FunctionDeclaration' && isN(x.id)) own.push([String(x.id.name), x]);
                return false;
            });
            for (let more = true; more;) { more = false; for (const [name, init] of own) if (!names.has(name) && (!HARMLESS.test(name) || (SETS.test(name) && isFn(init)))) { const r = carried(init); if (r) { names.set(name, r); more = true; } } }
            some(c.fn.body as N, (x) => {
                if (x.type !== 'JSXElement') return false;
                const open = x.openingElement as N, tag = isN(open.name) && (open.name as N).type === 'JSXIdentifier' ? String((open.name as N).name) : '';
                const at = resolve(c.file, tag), target = asks.get(at);
                const attrs = new Map<string, N | null>();
                for (const a of open.attributes as N[]) {
                    if (a.type === 'JSXAttribute') attrs.set(String((a.name as N).name), a.value as N | null);
                    else if (target) {
                        // `{...props}` hands on what this one was given; `{...(x ? { onY } : {})}` what is written in it.
                        // A name that stands for one of its props' objects hands on that object's handlers, whichever they are.
                        const whole = (q: N): boolean => (q.type === 'Identifier' ? q.name === c.all || q.name === c.rest : q.type !== 'MemberExpression' && q.type !== 'ObjectExpression' && kids(q).some(whole));
                        const given = whole(a.argument as N) ? mine : null, of = askedBy(a.argument as N);
                        if (given) for (const [k, v] of given) if (!target.has(k)) { target.set(k, v); moved = true; }
                        if (of !== null) for (const k of components.get(at)!.props.keys()) if (/^on[A-Z]/.test(k) && !HARMLESS.test(k) && !target.has(k)) { target.set(k, of); moved = true; }
                        some(a.argument as N, (q) => { if (q.type === 'Property' && isN(q.key)) attrs.set(String((q.key as N).name), q.value as N); return false; });
                    }
                }
                if (target) for (const [k, v] of attrs) if (!target.has(k) && !HARMLESS.test(k)) { const r = carried(v); if (r) { target.set(k, r); moved = true; } }
                // A menu's or a sidebar's item is pressed as a button is.
                const item = isN(open.name) && (open.name as N).type === 'JSXMemberExpression' && String(((open.name as N).property as N).name) === 'Item';
                if (last && (item || tag === 'Button' || tag === 'button' || SHOWN[tag] !== undefined)) {
                    const what = carried(attrs.get(SHOWN[tag] ?? 'onClick'));
                    if (what !== null || SHOWN[tag] !== undefined) {
                        add(c, open, attrs, 'button', what ?? '', SHOWN[tag] !== undefined ? 'shown' : attrs.has('loading') ? 'loading' : 'not-yet');
                    }
                }
                // Sent by its button or with Enter; its button draws the work.
                if (last && tag === 'form') {
                    const what = carried(attrs.get('onSubmit'));
                    if (what !== null) add(c, open, attrs, 'form', what, some(x, (q) => q.type === 'JSXAttribute' && isN(q.name) && q.name.name === 'loading') ? 'loading' : 'not-yet');
                }
                // One of this renderer's own components hands it on: what it draws is what is counted.
                if (last && tag === 'HostChoice') add(c, open, attrs, 'choice', carried(attrs.get('run')) ?? '', 'shown');
                if (last && tag !== 'form' && tag !== 'HostChoice' && !target) for (const [k, v] of attrs) if (CHANGED.test(k)) {
                    const what = carried(v);
                    if (what !== null) { add(c, open, attrs, 'choice', what, attrs.has('aria-busy') ? 'loading' : 'not-yet'); break; }
                }
                return false;
            });
        }
    };
    while (moved) { moved = false; pass(false); }
    pass(true);
    return [...found.values()].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

/** The renderer's `.tsx` files: relative path with `/`, and text. */
export function rendererSources(root: string): Map<string, string> {
    const out = new Map<string, string>();
    const walk = (dir: string) => { for (const e of readdirSync(dir)) { const p = join(dir, e); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith('.tsx')) out.set(relative(root, p).split(sep).join('/'), readFileSync(p, 'utf8').replaceAll('\r\n', '\n')); } };
    walk(root);
    return out;
}
