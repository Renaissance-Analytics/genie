/**
 * CODEX'S config.toml, EDITED AND NEVER REPLACED (Tynn #1190). Codex writes to an account's config.toml itself (its own trust of a
 * folder, a model chosen in Take Over), so Genie only ever adds a line to what is there. What is there is read statement by
 * statement (strings, arrays and inline tables that span lines included); a file Genie cannot read that way is left as it is.
 */
interface Statement {
    /** The full key: the table it is in, then its own. */
    readonly path: readonly string[];
    readonly kind: 'table' | 'array' | 'key';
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
            if (text[i] === '[') {
                const array = text[i + 1] === '['; i += array ? 2 : 1;
                table = key();
                if (!text.startsWith(array ? ']]' : ']', i)) bad();
                i += array ? 2 : 1;
                out.push({ path: table, kind: array ? 'array' : 'table' });
            } else {
                const own = key();
                if (text[i] !== '=') bad();
                i += 1; blanks(); value();
                out.push({ path: [...table, ...own], kind: 'key' });
            }
            lineEnd();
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

export type TomlValue = string | boolean | readonly string[];
export const tomlReader = (_text: string): ((path: readonly string[]) => TomlValue | null | undefined) | null => () => undefined;
export const tomlNames = (_text: string, _under: readonly string[]): string[] => [];
export const withTomlValue = (text: string, _path: readonly string[], _value: TomlValue | undefined): string | null => text;
