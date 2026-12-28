import { parseAst } from 'vite';

/**
 * WHAT A TRIGGER HOLDS (Tynn #1285), read in the renderer's syntax tree. Fancy's `Popover.Trigger` and `Dropdown.Trigger` give their
 * job to the one control they hold. Holding none, or more than one, they put a real button of their own around it: a button without
 * a name, often around another button. What only says something at a place, and is opened by no press, is a `SaidAt`.
 */
export interface Held { file: string; line: number; why: string }

type N = { type: string; start: number; end: number; [k: string]: unknown };
const isN = (v: unknown): v is N => !!v && typeof v === 'object' && typeof (v as N).type === 'string';
const kids = (n: N): N[] => Object.entries(n).flatMap(([k, v]) => (k === 'type' ? [] : (Array.isArray(v) ? v : [v]).filter(isN)));
/** Our controls: each is one button, and takes what the trigger gives it. */
const CONTROLS = new Set(['Button', 'HostButton', 'ActButton', 'button', 'a', 'select', 'input', 'summary']);
const named = (n: N): string => (n.type === 'JSXIdentifier' ? String(n.name) : n.type === 'JSXMemberExpression' ? `${named(n.object as N)}.${named(n.property as N)}` : '');
const held = (n: N): N[] => (n.children as N[]).filter((c) => !(c.type === 'JSXText' && String(c.value).trim() === '') && !(c.type === 'JSXExpressionContainer' && (c.expression as N).type === 'JSXEmptyExpression'));

export function badTriggers(files: ReadonlyMap<string, string>): Held[] {
    const found: Held[] = [];
    for (const [file, text] of files) {
        const tree = parseAst(text, { lang: file.endsWith('.tsx') ? 'tsx' : 'ts' }, file) as unknown as N, consts = new Map<string, N[]>();
        const collect = (n: N): void => {
            if (n.type === 'VariableDeclarator' && isN(n.id) && n.id.type === 'Identifier' && isN(n.init)) consts.set(String(n.id.name), [...(consts.get(String(n.id.name)) ?? []), n.init]);
            kids(n).forEach(collect);
        };
        collect(tree);
        /** Null when it is one control. */
        const wrong = (n: N): string | null => {
            if (n.type === 'JSXExpressionContainer' || n.type === 'ParenthesizedExpression') return wrong(n.expression as N);
            if (n.type === 'ConditionalExpression') return wrong(n.consequent as N) ?? wrong(n.alternate as N);
            if (n.type === 'Identifier') {
                const inits = consts.get(String(n.name));
                return inits ? inits.map(wrong).find((w) => w !== null) ?? null : `{${String(n.name)}} may be anything`;
            }
            if (n.type !== 'JSXElement') return `${n.type} may be none, or several`;
            const open = n.openingElement as N, name = named(open.name as N);
            if (name === 'Tooltip') return only(n);
            const focusable = (open.attributes as N[]).some((a) => a.type === 'JSXAttribute' && named(a.name as N) === 'tabIndex');
            return CONTROLS.has(name) || (/^[a-z]/.test(name) && focusable) ? null : `<${name}> is no control`;
        };
        const only = (n: N): string | null => { const in_ = held(n); return in_.length === 1 ? wrong(in_[0]!) : `holds ${in_.length}`; };
        const walk = (n: N): void => {
            if (n.type === 'JSXElement' && /^(?:Popover|Dropdown)\.Trigger$/.test(named((n.openingElement as N).name as N))) {
                const why = only(n);
                if (why !== null) found.push({ file, line: text.slice(0, n.start).split('\n').length, why });
            }
            kids(n).forEach(walk);
        };
        walk(tree);
    }
    return found;
}
