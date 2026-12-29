/** WHERE THE VALUES OF A JSON TEXT STAND IN IT (Tynn #1432), pure. The text must be valid JSON (`JSON.parse` took it); nothing here checks it again. */
export interface JsonPlace {
    /** Where it begins: a value in an object with its key. */
    readonly from: number;
    /** The first character after it. */
    readonly to: number;
    /** What is in an object, by its keys (of two that are the same the last, as `JSON.parse` has it), or in a list, by its numbers. */
    readonly within: ReadonlyMap<string, JsonPlace>;
}

const SPACE = /\s*/y, TEXT = /"(?:[^"\\]|\\.)*"/y, PLAIN = /[^\s,\]}]+/y;

export function jsonPlaces(text: string): JsonPlace {
    let at = 0;
    const take = (pattern: RegExp): string => { pattern.lastIndex = at; const found = pattern.exec(text)?.[0] ?? ''; at += found.length; return found; };
    const value = (from?: number): JsonPlace => {
        take(SPACE);
        const start = from ?? at, open = text[at], within = new Map<string, JsonPlace>();
        if (open !== '{' && open !== '[') { take(open === '"' ? TEXT : PLAIN); return { from: start, to: at, within }; }
        const close = open === '{' ? '}' : ']';
        at += 1; take(SPACE);
        for (let n = 0; at < text.length && text[at] !== close; n++) {
            const key = at;
            if (open === '{') { const name = JSON.parse(take(TEXT)) as string; take(SPACE); at += 1; within.set(name, value(key)); }
            else within.set(String(n), value());
            take(SPACE);
            if (text[at] === ',') { at += 1; take(SPACE); }
        }
        at += 1;
        return { from: start, to: at, within };
    };
    return value();
}
