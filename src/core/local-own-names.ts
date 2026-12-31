/**
 * GENIE'S OWN NAMES IN OLLAMA (Tynn #1610). An own name holds the context an agent needs, and it holds the model's weights too:
 * measured 2026-12-30, when a person removes the original model, their disk space does not come back while Genie's name is there.
 * So Genie's name goes as well, but only on proof. Pure: the looking and the removing are done by the caller.
 */
export interface OwnName {
    /** The name Genie made and wrote down. No other name is ever removed. */
    readonly name: string;
    /** The person's model it was made from. */
    readonly original: string;
    /** When a look first found the original missing. `null`: it was there at the last look that could tell. */
    readonly missingSince: number | null;
}
/** What Ollama's list said. `null`: it was not read (no answer, an error, or no list). */
export type Look = readonly string[] | null;
/** So far apart are the two looks: a model that is fetched anew can be away for a moment. */
export const APART_MS = 120_000;

export function afterLook(own: readonly OwnName[], look: Look, busy: ReadonlySet<string>, now: number): { readonly own: readonly OwnName[]; readonly remove: readonly string[] } {
    if (look === null) return { own, remove: [] };
    const there = new Set(look), remove: string[] = [];
    const next = own.map((o): OwnName => {
        if (there.has(o.original)) return o.missingSince === null ? o : { ...o, missingSince: null };
        // Genie's own name stands in the same list. A list without it (empty while Ollama starts) proves nothing about the original.
        if (!there.has(o.name)) return o;
        // A clock that was set back must not count as time that went by.
        if (o.missingSince === null || now < o.missingSince) return { ...o, missingSince: now };
        if (now - o.missingSince >= APART_MS && !busy.has(o.name)) remove.push(o.name);
        return o;
    });
    return { own: next, remove };
}
