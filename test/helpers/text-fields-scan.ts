import { parseAst } from 'vite';

/**
 * EVERY FIELD A PERSON CAN TYPE IN, FOUND (Tynn #1287), in the renderer's syntax tree. A field goes by what it is called: its name,
 * else what a screen reader says, its label, its own `data-` mark, or its placeholder, as the source writes it.
 */
export interface TextField { file: string; line: number; id: string; type: string }

type N = { type: string; start: number; end: number; [k: string]: unknown };
const isN = (v: unknown): v is N => !!v && typeof v === 'object' && typeof (v as N).type === 'string';
const kids = (n: N): N[] => Object.entries(n).flatMap(([k, v]) => (k === 'type' || k === 'start' || k === 'end' ? [] : (Array.isArray(v) ? v : [v]).filter(isN)));

const FIELDS = new Set(['input', 'textarea', 'Input', 'Textarea', 'PromptInput', 'Command.Input', 'Editor', 'CodeEditor', 'CommitComposer', 'NumberInput', 'TagInput', 'Autocomplete', 'Combobox']);
/** Picked, not typed. */
const PICKED = /^(?:checkbox|radio|hidden|file|range|color|submit|button)$/;
/** Only read, always. One that is read-only while its words are sent is typed in as well. */
const READ_ONLY = new Set(['', 'true']);

export function textFields(files: ReadonlyMap<string, string>): TextField[] {
    const out: TextField[] = [];
    for (const [file, text] of files) {
        const src = (n: N) => text.slice(n.start, n.end);
        const words = (v: N | null): string => (v === null ? '' : v.type === 'Literal' ? String(v.value) : v.type === 'JSXExpressionContainer' ? words(v.expression as N) : src(v));
        const visit = (n: N): void => {
            if (n.type === 'JSXOpeningElement') {
                const tag = src(n.name as N);
                const attrs = new Map((n.attributes as N[]).filter((a) => a.type === 'JSXAttribute').map((a) => [src(a.name as N), isN(a.value) ? words(a.value) : '']));
                const type = attrs.get('type') ?? '';
                if (FIELDS.has(tag) && !PICKED.test(type) && !READ_ONLY.has(attrs.get('readOnly') ?? 'no')) {
                    const mark = [...attrs].find(([k]) => k.startsWith('data-'));
                    const id = attrs.get('name') || attrs.get('aria-label') || attrs.get('label') || (mark ? (mark[1] ? `${mark[0]}=${mark[1]}` : mark[0]) : '') || attrs.get('placeholder') || tag;
                    out.push({ file, line: text.slice(0, n.start).split('\n').length, id, type });
                }
            }
            for (const c of kids(n)) visit(c);
        };
        visit(parseAst(text, { lang: 'tsx' }, file) as unknown as N);
    }
    return out;
}

/** Components drawn with a key that a newer value changes: everything typed in them would be gone with it. */
export function drawnAnewByValue(files: ReadonlyMap<string, string>): string[] {
    const out: string[] = [];
    for (const [file, text] of files) {
        const visit = (n: N): void => {
            if (n.type === 'JSXOpeningElement') {
                const key = (n.attributes as N[]).find((a) => a.type === 'JSXAttribute' && text.slice((a.name as N).start, (a.name as N).end) === 'key');
                const tag = text.slice((n.name as N).start, (n.name as N).end);
                if (key && isN(key.value) && /(?:Form|Editor|Field|Input|form)$/.test(tag)) {
                    const value = text.slice(key.value.start, key.value.end);
                    if (/\.(?:version|url|value|updatedAt|revision)\b|\burl\b/.test(value)) out.push(`${file}: <${tag} key=${value}>`);
                }
            }
            for (const c of kids(n)) visit(c);
        };
        visit(parseAst(text, { lang: 'tsx' }, file) as unknown as N);
    }
    return out;
}
