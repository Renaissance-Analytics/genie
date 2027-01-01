import { quote } from './deploy-words.js';

/**
 * KEYS IN WHAT IS ABOUT TO BE DEPLOYED (Tynn #876). Pure. It says where something looks like a key and what kind, never the key.
 *
 * Only shapes that are a key by themselves: a line like "password = x" stands in every test and example, and a warning that is
 * mostly wrong is one nobody reads. Public ones (Stripe's `pk_`) are none.
 *
 * It is the one list: what an agent reads and what is written down are cleaned by it too (main/deploy-audit.ts).
 */
/** All of it, for every one of a kind begins with the same line; one without its end is all that follows, up to the next private key. One pass over the text, whatever is in it. */
export const PRIVATE_KEY = /-----BEGIN ((?:[A-Z0-9]+ ){0,4}PRIVATE KEY(?: BLOCK)?)-----[^]*?(?:-----END \1-----|(?=-----BEGIN (?:[A-Z0-9]+ ){0,4}PRIVATE KEY(?: BLOCK)?-----)|$)/g;
export const KEY_SHAPES: readonly (readonly [what: string, shape: RegExp])[] = [
    ['a private key', PRIVATE_KEY],
    ['a DigitalOcean token', /do[opr]_v1_[A-Za-z0-9]{16,}/g],
    ['a Vercel token', /(?<![A-Za-z0-9])vc[pkir]_[A-Za-z0-9]{16,}/g],
    ['a Render key', /(?<![A-Za-z0-9])rnd_[A-Za-z0-9]{20,}/g],
    ['an AWS key', /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g],
    ['an Azure secret', /(?<![A-Za-z0-9_~.-])[A-Za-z0-9_~.-]{3}[0-9]Q~[A-Za-z0-9_~.-]{31,34}(?![A-Za-z0-9_~.-])/g],
    ['a GitHub token', /(?<![A-Za-z0-9])(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g],
    ['a GitLab token', /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{16,}/g],
    ['a Slack token', /(?<![A-Za-z0-9])xox[abeoprs]-[A-Za-z0-9-]{10,}/g],
    ['a Stripe key', /(?<![A-Za-z0-9])(?:sk|rk)_live_[A-Za-z0-9]{20,}/g],
    ['an AI provider’s key', /(?<![A-Za-z0-9])sk-(?:ant|proj|svcacct|or)-[A-Za-z0-9_-]{16,}/g],
    ['a Google API key', /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g],
    ['an npm token', /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{30,}/g],
];

export interface KeyInText { readonly what: string; readonly at: number; readonly text: string }
export function keysInText(text: string): KeyInText[] {
    return KEY_SHAPES.flatMap(([what, shape]) => [...text.matchAll(shape)].map((m) => ({ what, at: m.index, text: m[0] })));
}

/** `mark`: a digest of what was found, so that the same one is known again. `own`: it is the sign-in of the account it is deployed with. */
export interface KeyAt { readonly file: string; readonly line: number; readonly what: string; readonly mark: string; readonly own: boolean }
/** What Genie does not read: another repository, a file that is kept elsewhere, or one that is compressed, in which a key has another shape. `mark`: which one, as it is in this commit. */
export interface NotRead { readonly file: string; readonly what: 'a submodule' | 'a file in Git LFS' | 'a compressed file'; readonly mark: string }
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
        ...found.map((k) => ({ as: 'place', text: `${quote(k.file)}, line ${k.line}`, kind: same ? null : `looks like ${k.what}` }) as const),
        ...(keys.unread ?? []).map((n) => note(`Not looked through for keys: ${quote(n.file)}, ${n.what}`)),
        ...(keys.unreadMany ? [note(`Not looked through for keys: ${keys.unreadMany.count} files in Git LFS, submodules or compressed files`)] : []),
    ];
}
/** The same as plain lines. */
export const keyLines = (keys: KeysRead | undefined): string[] => keysSaid(keys).map(({ text, kind }) => (kind === null ? text : `${text}: ${kind}`));
