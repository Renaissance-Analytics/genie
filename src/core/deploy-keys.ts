/**
 * KEYS IN WHAT IS ABOUT TO BE DEPLOYED (Tynn #876). Pure. It says where something looks like a key and what kind, never the key.
 *
 * Only shapes that are a key by themselves: a line like "password = x" stands in every test and example, and a warning that is
 * mostly wrong is one nobody reads. Public ones (Stripe's `pk_`) are none.
 */
export const KEY_SHAPES: readonly (readonly [what: string, shape: RegExp])[] = [
    // All of it, for every one of a kind begins with the same line; one without its end is all that follows, up to the next private key. One pass over the text, whatever is in it.
    ['a private key', /-----BEGIN ((?:[A-Z0-9]+ ){0,4}PRIVATE KEY(?: BLOCK)?)-----[^]*?(?:-----END \1-----|(?=-----BEGIN (?:[A-Z0-9]+ ){0,4}PRIVATE KEY(?: BLOCK)?-----)|$)/g],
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
    return KEY_SHAPES.flatMap(([what, shape]) => [...text.matchAll(shape)].map((m) => ({ what, at: m.index, text: m[0] })));
}

/** `mark`: a digest of what was found, so that the same one is known again. `own`: it is the sign-in of the account it is deployed with. */
export interface KeyAt { readonly file: string; readonly line: number; readonly what: string; readonly mark: string; readonly own: boolean }
/** What the commit names and does not hold: another repository, or a file that is kept elsewhere. `mark`: which one, as it is in this commit. */
export interface NotRead { readonly file: string; readonly what: 'a submodule' | 'a file in Git LFS'; readonly mark: string }
/** Part of a plan, when there is something to say: keys were found, not all of it could be looked through, or Genie could not look. */
export type KeysRead = { readonly looked: true; readonly found: readonly KeyAt[]; readonly unread?: readonly NotRead[]; /** More than anybody goes through, so only how many: they are asked about at each deploy. `mark`: which ones, together. */ readonly unreadMany?: { readonly count: number; readonly mark: string } } | { readonly looked: false; readonly reason: string };

/** Every one that a yes lets pass is said. More than this nobody goes through: then Genie says that, and none of them passes for good. */
export const MOST_KEYS = 500;
/** One line of it. `kind`: what it looks like, where the count above does not say it for all of them. */
export interface KeyLine { readonly as: 'count' | 'place' | 'note'; readonly text: string; readonly kind: string | null }
export function keysSaid(keys: KeysRead | undefined): KeyLine[] {
    const note = (text: string): KeyLine => ({ as: 'note', text, kind: null });
    if (keys === undefined) return [];
    if (!keys.looked) return [note(`Genie could not look for keys in this commit: ${keys.reason}`)];
    const found = keys.found.filter((k) => !k.own), count = found.length, [first] = found, same = found.every((k) => k.what === first?.what);
    return [
        ...(first ? [{ as: 'count', text: `${count} ${count === 1 ? 'place looks' : 'places look'} like ${same ? first.what : 'a key'}:`, kind: null } as const] : []),
        ...found.map((k) => ({ as: 'place', text: `${k.file}, line ${k.line}`, kind: same ? null : `looks like ${k.what}` }) as const),
        ...(keys.unread ?? []).map((n) => note(`Not looked through: ${n.file}, ${n.what}`)),
        ...(keys.unreadMany ? [note(`Not looked through: ${keys.unreadMany.count} files in Git LFS or submodules`)] : []),
    ];
}
/** The same as plain lines. */
export const keyLines = (keys: KeysRead | undefined): string[] => keysSaid(keys).map(({ text, kind }) => (kind === null ? text : `${text}: ${kind}`));
