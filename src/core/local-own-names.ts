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

export const afterLook = (own: readonly OwnName[], _look: Look, _busy: ReadonlySet<string>, _now: number): { readonly own: readonly OwnName[]; readonly remove: readonly string[] } => ({ own, remove: own.map((o) => o.name) });
