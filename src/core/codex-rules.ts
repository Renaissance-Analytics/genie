import { mayHoldKey } from './key-in-text.js';

/**
 * CODEX'S RULES, PASSED ON ONE BY ONE (Tynn #1187). A `.rules` file is a small program (Starlark). Genie reads one only when it is plain
 * calls with plain values, which is what Codex writes itself; anything else could stop a command in a way Genie cannot see, so such a
 * file stays with the main account and counts as one that may stop ANYTHING. A rule is written out again from what was read, so nothing
 * beside it (a comment, an example) goes along.
 *
 * A RULE THAT STOPS SOMETHING AND STAYS BEHIND TAKES WITH IT WHAT WOULD RUN THAT UNASKED, as for Claude Code (Tynn #1186): here the
 * allow rules that may match the same command.
 */
type Value = string | readonly Value[];
interface Call { readonly name: string; readonly args: ReadonlyMap<string, Value> }

/** The calls Genie knows, with what of each is passed on. */
const KNOWN: Readonly<Record<string, readonly string[]>> = {
    prefix_rule: ['pattern', 'decision', 'justification'],
    network_rule: ['host', 'protocol', 'decision', 'justification'],
    host_executable: ['name', 'paths'],
};
/** Examples Codex checks the rule against when it reads the file: they change nothing it does. */
const EXAMPLES: readonly string[] = ['match', 'not_match'];

/** Every call in the file, or `null` when there is anything in it Genie does not read. */
function callsOf(text: string): Call[] | null {
    let i = 0;
    const gap = (): void => { for (;;) { const at = i; while (/\s/.test(text[i] ?? '')) i += 1; if (text[i] === '#') while (i < text.length && text[i] !== '\n') i += 1; if (i === at) return; } };
    const word = (): string | null => { const m = /^[A-Za-z_]\w*/.exec(text.slice(i, i + 80))?.[0]; if (m === undefined) return null; i += m.length; return m; };
    const take = (c: string): boolean => { gap(); if (text[i] !== c) return false; i += 1; gap(); return true; };
    const string = (): string | null => {
        const quote = text[i]!, long = text.startsWith(quote.repeat(3), i), end = long ? quote.repeat(3) : quote;
        let out = '';
        for (i += end.length; !text.startsWith(end, i); i += 1) {
            if (i >= text.length || (!long && text[i] === '\n')) return null;
            if (text[i] !== '\\') { out += text[i]; continue; }
            const said = ({ n: '\n', t: '\t', r: '\r', '\\': '\\', '"': '"', "'": "'" } as Record<string, string>)[text[i += 1] ?? ''];
            if (said === undefined) return null;
            out += said;
        }
        i += end.length;
        return out;
    };
    const value = (): Value | null => {
        if (text[i] === '"' || text[i] === "'") return string();
        if (text[i] !== '[') return null;
        const items: Value[] = [];
        for (i += 1, gap(); text[i] !== ']';) {
            const item = value();
            if (item === null) return null;
            items.push(item);
            if (!take(',') && text[i] !== ']') return null;
        }
        i += 1;
        return items;
    };
    const calls: Call[] = [];
    for (gap(); i < text.length; gap()) {
        const name = word(), args = new Map<string, Value>();
        if (name === null || !Object.hasOwn(KNOWN, name) || !take('(')) return null;
        while (text[i] !== ')') {
            const key = word();
            if (key === null || !(KNOWN[name]!.includes(key) || EXAMPLES.includes(key)) || args.has(key) || !take('=')) return null;
            const v = value();
            if (v === null) return null;
            args.set(key, v);
            if (!take(',') && text[i] !== ')') return null;
        }
        i += 1;
        // Another statement on the same line needs a `;`, and `f() + 1` is no plain call.
        while (/[ \t\r]/.test(text[i] ?? '')) i += 1;
        if (i < text.length && !'\n#;'.includes(text[i]!)) return null;
        if (text[i] === ';') i += 1;
        calls.push({ name, args });
    }
    return calls;
}

/** What each word of the command may be, one list per place. */
const placesOf = (call: Call): ReadonlyArray<readonly Value[]> | null => {
    const pattern = call.args.get('pattern');
    return Array.isArray(pattern) && pattern.length > 0 ? pattern.map((p: Value) => (typeof p === 'string' ? [p] : p as readonly Value[])) : null;
};
/** Whether one command can begin with both. */
export function rulesMeet(a: ReadonlyArray<readonly unknown[]>, b: ReadonlyArray<readonly unknown[]>): boolean {
    for (let i = 0; i < Math.min(a.length, b.length); i += 1) if (!a[i]!.some((w) => b[i]!.includes(w))) return false;
    return true;
}

export interface CodexRules {
    /** One text for all of them, `''` for none. */
    readonly text: string;
    readonly count: number;
    /** What stays behind: allow rules, rules that refuse and rules that ask (a key, or too long to check), files Genie cannot read, */
    readonly keyedRules: number;
    readonly keyedDeny: number;
    readonly keyedAsk: number;
    readonly unread: number;
    /** and the allow rules that would run what those stop. */
    readonly heldAllow: number;
}

/** What of the main account's rules follows. `null` for a file whose text could not be read at all. */
export function codexRulesOf(files: ReadonlyArray<string | null>): CodexRules {
    const calls: Call[] = [];
    let unread = 0;
    for (const file of files) { const read = file === null ? null : callsOf(file); if (read === null) unread += 1; else calls.push(...read); }
    const says = (call: Call): string => (typeof call.args.get('decision') === 'string' ? call.args.get('decision') as string : 'allow');
    // Word by word and as the command line they make: `curl -u me:pw` is a key only when it is read whole.
    const texts = (v: Value): string[] => (typeof v === 'string' ? [v] : [...v.flatMap(texts), v.flatMap(texts).join(' ')]);
    const keyed = (call: Call): boolean => [...call.args].some(([name, v]) => name !== 'justification' && !EXAMPLES.includes(name) && texts(v).some(mayHoldKey));
    const stay = calls.filter(keyed), clean = calls.filter((c) => !keyed(c));
    const allows = (c: Call): boolean => c.name !== 'host_executable' && says(c) === 'allow';
    const stops = stay.filter((c) => !allows(c)), wide = unread > 0 || stops.some((c) => c.name !== 'prefix_rule' || placesOf(c) === null);
    const held = clean.filter((c) => allows(c) && (wide || stops.some((s) => { const a = placesOf(c); return a === null || rulesMeet(a, placesOf(s)!); })));
    const follow = clean.filter((c) => !held.includes(c));
    const line = (c: Call): string => `${c.name}(${KNOWN[c.name]!.filter((k) => c.args.has(k) && !(k === 'justification' && texts(c.args.get(k)!).some(mayHoldKey))).map((k) => `${k}=${JSON.stringify(c.args.get(k))}`).join(', ')})\n`;
    const ask = stops.filter((c) => says(c) === 'prompt').length;
    return { text: follow.map(line).join(''), count: calls.length + unread, keyedRules: stay.length - stops.length, keyedDeny: stops.length - ask, keyedAsk: ask, unread, heldAllow: held.length };
}
