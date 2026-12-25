/**
 * CODEX'S config.toml, EDITED AND NEVER REPLACED (Tynn #1190). Codex writes to an account's config.toml itself (its own trust of a
 * folder, a model chosen in Take Over), so Genie only ever adds a line to what is there. What is there is read statement by
 * statement (strings, arrays and inline tables that span lines included); a file Genie cannot read that way is left as it is.
 */
interface Statement {
    /** The full key: the table it is in, then its own. */
    readonly path: readonly string[];
    readonly kind: 'table' | 'array' | 'key';
    /** How many of `path` are the table's it stands in; where it begins and ends (its line end with it), and its value. */
    readonly inTable: number;
    readonly from: number;
    readonly to: number;
    readonly valueFrom: number;
    readonly valueTo: number;
}

class Unreadable extends Error {}

/** Every table header and key of a TOML text, in order; `null` when it is not TOML Genie can read. */
export function tomlStatements(text: string): Statement[] | null {
    let i = 0;
    const bad = (): never => { throw new Unreadable(); };
    const blanks = (): void => { while (text[i] === ' ' || text[i] === '\t') i += 1; };
    const comment = (): void => { if (text[i] === '#') while (i < text.length && text[i] !== '\n') i += 1; };
    /** Blanks, comments and line ends. */
    const gap = (): void => { for (;;) { const at = i; while (/\s/.test(text[i] ?? '')) i += 1; comment(); if (i === at) return; } };
    const lineEnd = (): void => { blanks(); comment(); if (text[i] === '\r') i += 1; if (i < text.length && text[i] !== '\n') bad(); };
    const basic = (): string => {
        const from = i; i += 1;
        while (text[i] !== '"') { if (i >= text.length || text[i] === '\n') bad(); i += text[i] === '\\' ? 2 : 1; }
        i += 1;
        // TOML's short escapes are JSON's; the ones JSON lacks (\U, \e, \x) read as a file left alone.
        try { return JSON.parse(text.slice(from, i)) as string; } catch { return bad(); }
    };
    const literal = (): string => {
        const from = i + 1; i = from;
        while (text[i] !== "'") { if (i >= text.length || text[i] === '\n') bad(); i += 1; }
        i += 1;
        return text.slice(from, i - 1);
    };
    const many = (quote: '"' | "'"): void => {
        i += 3;
        while (!text.startsWith(quote.repeat(3), i)) { if (i >= text.length) bad(); i += quote === '"' && text[i] === '\\' ? 2 : 1; }
        i += 3;
        // Up to two more quotes belong to the text, before the three that end it.
        for (let extra = 0; extra < 2 && text[i] === quote; extra += 1) i += 1;
    };
    const key = (): string[] => {
        const parts: string[] = [];
        for (;;) {
            blanks();
            if (text[i] === '"') parts.push(basic());
            else if (text[i] === "'") parts.push(literal());
            else { const from = i; while (/[A-Za-z0-9_-]/.test(text[i] ?? '')) i += 1; if (i === from) bad(); parts.push(text.slice(from, i)); }
            blanks();
            if (text[i] !== '.') return parts;
            i += 1;
        }
    };
    const value = (): void => {
        const c = text[i];
        if (text.startsWith('"""', i)) many('"');
        else if (text.startsWith("'''", i)) many("'");
        else if (c === '"') { i += 1; while (text[i] !== '"') { if (i >= text.length || text[i] === '\n') bad(); i += text[i] === '\\' ? 2 : 1; } i += 1; }
        else if (c === "'") literal();
        else if (c === '[' || c === '{') {
            const end = c === '[' ? ']' : '}'; i += 1;
            for (gap(); text[i] !== end; gap()) {
                if (i >= text.length) bad();
                if (c === '{') { key(); if (text[i] !== '=') bad(); i += 1; gap(); }
                value(); gap();
                if (text[i] === ',') i += 1; else if (text[i] !== end) bad();
            }
            i += 1;
        } else { const from = i; while (i < text.length && !/[,\]}#\r\n]/.test(text[i]!)) i += 1; if (text.slice(from, i).trim() === '') bad(); }
    };
    const out: Statement[] = [];
    let table: readonly string[] = [];
    try {
        for (gap(); i < text.length; gap()) {
            const from = i;
            let valueFrom = i, valueTo = i;
            const inTable = text[i] === '[' ? 0 : table.length;
            if (text[i] === '[') {
                const array = text[i + 1] === '['; i += array ? 2 : 1;
                table = key();
                if (!text.startsWith(array ? ']]' : ']', i)) bad();
                i += array ? 2 : 1;
                out.push({ path: table, kind: array ? 'array' : 'table', inTable, from, to: i, valueFrom, valueTo });
            } else {
                const own = key();
                if (text[i] !== '=') bad();
                i += 1; blanks();
                valueFrom = i; value(); valueTo = i;
                out.push({ path: [...table, ...own], kind: 'key', inTable, from, to: i, valueFrom, valueTo });
            }
            lineEnd();
            if (text[i] === '\n') i += 1;
            out.push({ ...out.pop()!, to: i });
        }
        return out;
    } catch (error) {
        if (error instanceof Unreadable) return null;
        throw error;
    }
}

/** An account's sign-ins, its own and its MCP servers', stay in its own folder and never in the system's one key store. */
const OWN_STORES = ['cli_auth_credentials_store', 'mcp_oauth_credentials_store'] as const;

/** The text with those two set where it does not set them itself; `null` when it cannot be read. */
export function withOwnStores(text: string): string | null {
    const statements = tomlStatements(text);
    if (statements === null) return null;
    const missing = OWN_STORES.filter((name) => !statements.some((s) => s.path[0] === name));
    // At the top: a key after the first table header would be that table's.
    return missing.map((name) => `${name} = "file"\n`).join('') + text;
}

/**
 * The text with this folder trusted, `'there'` when it says something about the folder already (an "untrusted" of the person's
 * stays), or `'unsure'` when Genie cannot tell and leaves it.
 */
export function withTrustedFolder(text: string, folder: string, windows: boolean): { readonly text: string } | 'there' | 'unsure' {
    if (/[\x00-\x1f\x7f]/.test(folder)) return 'unsure';
    const statements = tomlStatements(text);
    if (statements === null) return 'unsure';
    const said = (name: string): string => (windows ? name.replaceAll('/', '\\').toLowerCase() : name);
    const projects = statements.filter((s) => s.path[0] === 'projects');
    if (projects.some((s) => s.path.length > 1 && said(s.path[1]!) === said(folder))) return 'there';
    // `projects = { … }` is closed: TOML lets nothing be added to it from outside.
    if (projects.some((s) => s.path.length === 1 && s.kind !== 'table')) return 'unsure';
    const before = text === '' ? '' : text.endsWith('\n') ? `${text}\n` : `${text}\n\n`;
    return { text: `${before}[projects.${JSON.stringify(folder)}]\ntrust_level = "trusted"\n` };
}

/** What Genie passes on in a config.toml: a text, yes or no, or a list of texts. */
export type TomlValue = string | boolean | readonly string[];

/** A value as TOML writes it. JSON's strings are TOML's basic ones, but for DEL, which TOML wants escaped. */
const written = (value: TomlValue): string => JSON.stringify(value).replaceAll('\x7f', '\\u007f');

/** One value's text read back, or `undefined` for a form Genie does not pass on (a number, a table, a text over several lines). */
function valueOf(raw: string): TomlValue | undefined {
    const text = raw.trim();
    if (text === 'true' || text === 'false') return text === 'true';
    if (/^'[^'\n]*'$/.test(text)) return text.slice(1, -1);
    if (!/^["[]/.test(text) || text.startsWith('"""')) return undefined;
    // A list may hold comments, literal strings and a last comma: read as the statements above read it, one string at a time.
    if (text.startsWith('"')) { try { const v: unknown = JSON.parse(text); return typeof v === 'string' ? v : undefined; } catch { return undefined; } }
    const items: string[] = [];
    let rest = text.slice(1);
    for (;;) {
        rest = rest.replace(/^(?:\s|#[^\n]*(?:\n|$))+/, '');
        if (rest === ']') return items;
        const item = /^(?:"(?:[^"\\\n]|\\.)*"|'[^'\n]*')/.exec(rest)?.[0];
        const read = item === undefined || rest.startsWith('"""') || rest.startsWith("'''") ? undefined : valueOf(item);
        if (typeof read !== 'string') return undefined;
        items.push(read);
        rest = rest.slice(item!.length).replace(/^(?:\s|#[^\n]*(?:\n|$))+/, '');
        if (rest.startsWith(',')) rest = rest.slice(1); else if (rest !== ']') return undefined;
    }
}

const begins = (path: readonly string[], start: readonly string[]): boolean => start.length <= path.length && start.every((part, i) => path[i] === part);
const samePath = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && begins(a, b);

/**
 * What a config.toml says at a path: its value, `undefined` when it says nothing there, `null` when something is there that is not
 * one of the forms above (a table with its own keys, one of several, a number). `null` for the whole when it cannot be read.
 */
export function tomlReader(text: string): ((path: readonly string[]) => TomlValue | null | undefined) | null {
    const statements = tomlStatements(text);
    if (statements === null) return null;
    return (path) => {
        const at = statements.find((s) => s.kind === 'key' && samePath(s.path, path));
        if (at !== undefined) return valueOf(text.slice(at.valueFrom, at.valueTo)) ?? null;
        // `features = { hooks = true }`, `[[features]]`, or a table where a value belongs.
        return statements.some((s) => begins(s.path, path) || (begins(path, s.path) && s.kind !== 'table')) ? null : undefined;
    };
}

/** The names of the tables right under a path (`plugins` -> each plugin), in order. */
export function tomlNames(text: string, under: readonly string[]): string[] {
    return [...new Set((tomlStatements(text) ?? []).filter((s) => s.path.length > under.length && begins(s.path, under)).map((s) => s.path[under.length]!))];
}

/** The text with one value set, or taken out with `undefined`; everything else as it was. `null` when that cannot be done safely. */
export function withTomlValue(text: string, path: readonly string[], value: TomlValue | undefined): string | null {
    const statements = tomlStatements(text);
    if (statements === null || path.length === 0) return null;
    const table = path.slice(0, -1), bare = (key: string): string => (/^[A-Za-z0-9_-]+$/.test(key) ? key : written(key));
    const at = statements.findIndex((s) => s.kind === 'key' && samePath(s.path, path));
    const header = statements.findIndex((s) => s.kind === 'table' && samePath(s.path, table));
    if (at >= 0) {
        const s = statements[at]!;
        if (value !== undefined) return text.slice(0, s.valueFrom) + written(value) + text.slice(s.valueTo);
        // With its table's line when nothing else is left between that and the next one: an empty table would be Genie's leftover.
        const next = statements[at + 1];
        const alone = header >= 0 && at === header + 1 && (next === undefined || next.kind !== 'key') && text.slice(statements[header]!.to, s.from).trim() === '' && text.slice(s.to, next?.from).trim() === '';
        if (!alone) return text.slice(0, s.from) + text.slice(s.to);
        const before = text.slice(0, statements[header]!.from), after = text.slice(next?.from ?? text.length);
        return (after === '' ? before.replace(/\n\r?\n$/, '\n') : before) + after;
    }
    if (value === undefined) return text;
    // Closed to additions from outside, or something else altogether.
    if (statements.some((s) => begins(s.path, path) || (begins(path, s.path) && s.kind !== 'table'))) return null;
    const line = (key: string): string => `${key} = ${written(value)}\n`;
    const after = (s: Statement, added: string): string => { const head = text.slice(0, s.to); return `${head}${head.endsWith('\n') ? '' : '\n'}${added}${text.slice(s.to)}`; };
    if (table.length === 0) return line(bare(path[0]!)) + text;
    if (header >= 0) return after(statements[header]!, line(bare(path.at(-1)!)));
    // Written with dots somewhere (`features.x = 1`): a header for it would say the table twice.
    const dotted = statements.find((s) => s.kind === 'key' && s.inTable < table.length && begins(s.path, table));
    if (dotted !== undefined) return after(dotted, line(path.slice(dotted.inTable).map(bare).join('.')));
    const gap = text === '' ? '' : text.endsWith('\n') ? '\n' : '\n\n';
    return `${text}${gap}[${table.map(bare).join('.')}]\n${line(bare(path.at(-1)!))}`;
}
