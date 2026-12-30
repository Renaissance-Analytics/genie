/**
 * KEYS IN WHAT IS ABOUT TO BE DEPLOYED (Tynn #876). Pure. It says where something looks like a key and what kind, never the key.
 *
 * Only shapes that are a key by themselves: a line like "password = x" stands in every test and example, and a warning that is
 * mostly wrong is one nobody reads. Public ones (Stripe's `pk_`) are none.
 */
const SHAPES: readonly (readonly [what: string, shape: RegExp])[] = [
    ['a private key', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/g],
    ['a DigitalOcean token', /\bdo[opr]_v1_[A-Za-z0-9]{16,}/g],
    ['a Vercel token', /\bvc[pkir]_[A-Za-z0-9]{16,}/g],
    ['a Render key', /\brnd_[A-Za-z0-9]{20,}/g],
    ['an AWS key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
    ['an Azure secret', /(?<![A-Za-z0-9_~.-])[A-Za-z0-9_~.-]{3}[0-9]Q~[A-Za-z0-9_~.-]{31,34}(?![A-Za-z0-9_~.-])/g],
    ['a GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g],
    ['a GitLab token', /\bglpat-[A-Za-z0-9_-]{16,}/g],
    ['a Slack token', /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/g],
    ['a Stripe key', /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}/g],
    ['an AI provider’s key', /\bsk-(?:ant|proj|svcacct|or)-[A-Za-z0-9_-]{16,}/g],
    ['a Google API key', /\bAIza[A-Za-z0-9_-]{30,}/g],
    ['an npm token', /\bnpm_[A-Za-z0-9]{30,}/g],
];

export interface KeyInText { readonly what: string; readonly at: number; readonly text: string }
export function keysInText(text: string): KeyInText[] {
    return SHAPES.flatMap(([what, shape]) => [...text.matchAll(shape)].map((m) => ({ what, at: m.index, text: m[0] })));
}

/** `mark`: a digest of what was found, so that the same one is known again. `own`: it is the sign-in of the account it is deployed with. */
export interface KeyAt { readonly file: string; readonly line: number; readonly what: string; readonly mark: string; readonly own: boolean }
/** Part of a plan, when there is something to say: keys were found, or Genie could not look. */
export type KeysRead = { readonly looked: true; readonly found: readonly KeyAt[] } | { readonly looked: false; readonly reason: string };

/** The line stands for all of it: a key pasted into many files is one press to look at, not a wall. */
export const KEYS_SHOWN = 5;
export function keyLines(keys: KeysRead | undefined): string[] {
    if (keys === undefined) return [];
    if (!keys.looked) return [`Genie could not look for keys in this commit: ${keys.reason}`];
    const found = keys.found.filter((k) => !k.own), rest = found.length - KEYS_SHOWN;
    return [...found.slice(0, KEYS_SHOWN).map((k) => `${k.file}, line ${k.line}: looks like ${k.what}`), ...(rest > 0 ? [`and ${rest} more`] : [])];
}
