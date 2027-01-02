import { TYNN_AGENT_KEY } from './tynn-agent-key.js';

/**
 * WHAT LOOKS LIKE A SECRET (Tynn #865, spec #499 §4.3): credential shapes, and the values of a workspace's env. Pure. It
 * answers with the RULE that fired and never with the text, so its answer can be shown and logged.
 *
 * A hit refuses a write; nothing here redacts, because a redaction that misses is a leak. A long run of hex is not a rule:
 * digests, commits and signatures are what councils are full of.
 */

export type EnvValues = readonly (readonly [name: string, value: string])[];

const SHAPES: readonly (readonly [rule: string, shape: RegExp])[] = [
    ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
    ['a GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/],
    ['a GitLab token', /\bglpat-[A-Za-z0-9_-]{16,}/],
    ['an AWS key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
    ['a Slack token', /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/],
    ['a Stripe key', /\b(?:sk|pk|rk|whsec)_(?:(?:live|test)_)?[A-Za-z0-9]{20,}/],
    ['an AI provider’s key', /\bsk-[A-Za-z0-9_-]{16,}/],
    ['a Google API key', /\bAIza[A-Za-z0-9_-]{30,}/],
    ['a Google sign-in', /\bya29\.[A-Za-z0-9_-]{16,}/],
    ['a Hugging Face token', /\bhf_[A-Za-z0-9]{20,}/],
    ['a Vault token', /\bhv[sb]\.[A-Za-z0-9_-]{20,}/],
    ['an npm token', /\bnpm_[A-Za-z0-9]{30,}/],
    ['a Genie sign-in', /\bgpk_[0-9A-HJKMNP-TV-Z]{26}\.[0-9a-f]{32,}/i],
    ['an agent’s Tynn key', new RegExp(`\\b${TYNN_AGENT_KEY}`, 'i')],
    ['a signed web token', /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/],
    ['a password in a URL', /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]*:[^\s/@]{3,}@/i],
    ['a token in a URL', /:\/\/(?=[^\s:/@?#]*\d)[^\s:/@?#]{16,}@/],
    ['an Authorization header', /\b(?:Bearer|Basic)\s+[A-Za-z0-9+/_.~-]{20,}/],
];

/** `name = value` where the name says it is a secret and the value looks made up by a machine, not a type or an expression. */
const ASSIGNED = /(?:password|passwd|passphrase|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|app[_-]?key)[\w.-]*["']?\s*(?:=>|[=:])\s*["']?([^\s"',;]{12,})/gi;
const assigned = (text: string): boolean => [...text.matchAll(ASSIGNED)].some(([, value]) =>
    /\d/.test(value!) && /[A-Za-z]/.test(value!) && !/[()<>${}[\]]/.test(value!) && !/^(?:process\.|env\.|sha\d+:|https?:)/i.test(value!));

/** A name is read by its words, so an AUTHOR or a KEYBOARD is no secret; `PGPASSWORD` and `APIKEY` are one word each and still are. */
const SECRET_WORD = /^(?:KEYS?|SECRETS?|TOKENS?|PASS|PWD|CREDENTIALS?|AUTH|AUTHORIZATION|DSN|SALT|.*(?:SECRET|TOKEN|PASSWORD|PASSWD|PASSPHRASE|PWD|CREDENTIALS?)|.*(?:API|APP|ACCESS|SECRET|PRIVATE|SIGNING|ENCRYPTION|AUTH|MASTER)KEY)\d*$/;
/** Two words written as one (`DBPASS`, `SSHKEY`), and the ordinary words that end the same. */
const ENDS_IN_ONE = /(?:PASS|KEYS?)\d*$/;
const NO_SECRET = /^(?:.*(?:COMPASS|BYPASS|TRESPASS|SURPASS|OVERPASS|UNDERPASS)|(?:MON|DON|TUR|HOC|JOC|HOT|SHORTCUT|WHIS)KEYS?)\d*$/;
/** The one list of such names: what a deployment's card hides goes by it too. */
export const secretName = (name: string): boolean => name.replace(/([a-z\d])([A-Z])/g, '$1_$2').toUpperCase().split(/[^A-Z\d]+/).some((word) => SECRET_WORD.test(word) || (ENDS_IN_ONE.test(word) && !NO_SECRET.test(word)));
/** What people put where a secret goes and is none; refusing the word "password" would refuse talking about them. */
const PLACEHOLDERS = new Set(['password', 'secret', 'changeme', 'default', 'laravel', 'postgres', 'example', 'homestead', 'public', 'private', 'localhost', 'null', 'false']);
const plain = (value: string): boolean => PLACEHOLDERS.has(value.toLowerCase());

/** The parts of an env value nobody would write by accident. */
function telling([name, value]: EnvValues[number]): string[] {
    const inUrl = /:\/\/[^\s:/@]*:([^\s/@]+)@/.exec(value)?.[1];
    if (inUrl !== undefined) return inUrl.length >= 6 && !plain(inUrl) ? [inUrl] : [];
    const secret = secretName(name) ? value.length >= 6 && !plain(value) : value.length >= 16 && /\d/.test(value) && /[A-Za-z]/.test(value) && !/[\s/\\]/.test(value);
    return secret ? [value] : [];
}

function texts(value: unknown): string[] {
    if (typeof value === 'string') return [value];
    if (Array.isArray(value)) return value.flatMap(texts);
    return typeof value === 'object' && value !== null ? Object.entries(value).flatMap(([key, item]) => [key, ...texts(item)]) : [];
}

/** The rule a secret in `value` breaks, at any depth and in keys too; null when nothing in it looks like one. */
export function secretIn(value: unknown, env: EnvValues = []): string | null {
    const all = texts(value);
    for (const [rule, shape] of SHAPES) if (all.some((text) => shape.test(text))) return rule;
    if (all.some(assigned)) return 'a password or key';
    for (const entry of env) if (telling(entry).some((part) => all.some((text) => text.includes(part)))) return `the value of ${entry[0]} in your workspace’s env`;
    return null;
}
