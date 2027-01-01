/**
 * THE TYNN CONTRACT GENIE SPEAKS (PM GC-1, Tynn #1099; spec story #909 part 5 §3.1).
 *
 * Tynn's REST API is dated. Every Genie-family request names the date it speaks in `Tynn-Version`. Tynn answers:
 *   - no header at all: 426 `{code: "update_genie", message, min_genie}`. That is an older Genie, and it is cut off;
 *   - a date it does not serve: 400 `{code: "version", supported: [...]}`;
 *   - a path the cutover removed: 410 `{refused, code: "removed", message, use: {method, path}, guide}`.
 * `GET /api/meta` (no sign-in) lists the dates it serves, each with its sunset, and `min_genie`.
 *
 * Genie speaks exactly ONE date. There is no older dialect kept beside it (the owner: the PM refactor replaces the old,
 * no backward-compat layer). A Tynn that does not serve this date gets "needs a matching Tynn", never a broken tab.
 * A removed call is named with its replacement and is never re-sent there: an old verb is not the new one
 * (`stories/{id}/restart` became `slices/{id}/abandon`), so re-sending would decide for the person.
 *
 * The date is Tynn's `config/tynn_api.php` `current`. The fixture contracts/tynn-rest/2026-12-01/shapes.json is the shape of
 * the dated API as it began; what it lists is the same on this date (test/tynn-api-version-gc1.test.ts).
 */
export const TYNN_API_VERSION = '2026-12-31';
export const TYNN_VERSION_HEADER = 'Tynn-Version';
/** The one path outside /api/v1/ that Genie asks Tynn: unauthenticated, and exempt from the date itself. */
export const TYNN_META_PATH = '/api/meta';

const MATCHING = 'This Genie needs a matching Tynn.';

/** The caller's headers with `Tynn-Version` set to the date Genie speaks (any other spelling of it replaced). */
export function withTynnVersion<H extends Record<string, string>>(headers?: H): H & { 'Tynn-Version': string } {
    const out: Record<string, string> = {};
    for (const [name, value] of Object.entries(headers ?? {})) if (name.toLowerCase() !== TYNN_VERSION_HEADER.toLowerCase()) out[name] = value;
    out[TYNN_VERSION_HEADER] = TYNN_API_VERSION;
    return out as H & { 'Tynn-Version': string };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Genie's versions compared: `2.0.0-beta.66` < `2.0.0-beta.67` < `2.0.0`. Numeric parts numerically, a release above its
 * prereleases, prerelease parts numerically when both are numbers. null when either is not a version.
 */
export function compareGenieVersions(a: string, b: string): number | null {
    const parse = (v: string) => {
        const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(v.trim());
        return m ? { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] } : null;
    };
    const p = parse(a);
    const q = parse(b);
    if (!p || !q) return null;
    for (let i = 0; i < 3; i++) if (p.core[i] !== q.core[i]) return p.core[i]! - q.core[i]!;
    if (p.pre.length === 0 || q.pre.length === 0) return (p.pre.length === 0 ? 1 : 0) - (q.pre.length === 0 ? 1 : 0);
    for (let i = 0; i < Math.max(p.pre.length, q.pre.length); i++) {
        const x = p.pre[i];
        const y = q.pre[i];
        if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
        if (x === y) continue;
        const nx = /^\d+$/.test(x) ? Number(x) : null;
        const ny = /^\d+$/.test(y) ? Number(y) : null;
        if (nx !== null && ny !== null) return nx - ny;
        if (nx !== null || ny !== null) return nx !== null ? -1 : 1;
        return x < y ? -1 : 1;
    }
    return 0;
}

/** Neither: Tynn's version could not be read, and the status that came instead (Tynn #1313). */
export type TynnUnchecked = `unchecked-${number}`;
export const isUnchecked = (code: unknown): code is TynnUnchecked => typeof code === 'string' && /^unchecked-[1-5]\d\d$/.test(code);
export const uncheckedWords = (code: TynnUnchecked): string => `Genie could not check Tynn’s version (status ${code.slice('unchecked-'.length)})`;

/** Who must update when this Genie and this Tynn do not match: Genie (Tynn is newer) or Tynn (it is older). Or it is not known. */
export type TynnMismatchKind = 'update-genie' | 'update-tynn' | TynnUnchecked;
export interface TynnMismatch { readonly kind: TynnMismatchKind; readonly reason: string }

/**
 * The account refuses a Tynn call because this Genie and this Tynn do not match (no call is made). Typed, so every
 * client reads it as its own state, never by its words.
 */
export class TynnVersionMismatch extends Error {
    constructor(readonly kind: TynnMismatchKind, reason: string) {
        super(reason);
        this.name = 'TynnVersionMismatch';
    }
}

/**
 * Tynn's `/api/meta` judged: null when Tynn serves the date Genie speaks (and, when Genie knows its own version, Genie
 * is at least Tynn's `min_genie`); otherwise who must update and the sentence the person reads. A fault (5xx,
 * unreachable) is no verdict: null, and Tynn is asked again later. A 404 is a Tynn from before the dated API, which is
 * older than this Genie, only when `tynnItself` (it has just confirmed who is signed in) and in the form Tynn answers one.
 * Any other answer may be a proxy's or a sign-in page's: it is said that the version could not be checked, never whose turn
 * it is to update (Tynn #1313). `min_genie` is quoted only when this Genie is below it: a Genie that meets it reading "needs
 * Genie X or newer" is told something false (the coordinator's review of 6-mismatch.png, 2026-12-13).
 */
export function tynnMetaVerdict(status: number, body: unknown, now: number, genieVersion?: string | null, tynnItself = false): TynnMismatch | null {
    if (status >= 500) return null;
    if (status === 404 && tynnItself && isRecord(body) && str(body.message) !== null) return { kind: 'update-tynn', reason: `${MATCHING} This Tynn is older than this Genie: it does not serve Tynn's dated API (${TYNN_API_VERSION}).` };
    const versions = status >= 200 && status < 300 && isRecord(body) && Array.isArray(body.versions) ? body.versions : [];
    const served = versions
        .filter(isRecord)
        .map((v) => ({ date: str(v.date), sunset: str(v.sunset) }))
        .filter((v): v is { date: string; sunset: string | null } => v.date !== null && DATE.test(v.date));
    if (!isRecord(body) || served.length === 0) {
        const kind: TynnUnchecked = `unchecked-${status}`;
        return { kind, reason: `${uncheckedWords(kind)}. The answer did not name the API dates Tynn serves, so it may have come from a proxy or a sign-in page on the way to Tynn.` };
    }
    const live = served.filter((v) => v.sunset === null || !DATE.test(v.sunset) || Date.parse(`${v.sunset}T00:00:00Z`) > now).map((v) => v.date);
    const minGenie = str(body.min_genie);
    const current = str(body.current);
    const order = genieVersion && minGenie ? compareGenieVersions(genieVersion, minGenie) : null;
    const below = order !== null && order < 0 ? ` This Tynn needs Genie ${minGenie} or newer, and this is Genie ${genieVersion}.` : '';
    if (!live.includes(TYNN_API_VERSION)) {
        const newest = [...live, ...(current && DATE.test(current) ? [current] : [])].sort().at(-1) ?? null;
        const speaks = live.length > 0 ? live.join(', ') : 'no date this Genie knows';
        if (newest !== null && newest < TYNN_API_VERSION) {
            return { kind: 'update-tynn', reason: `${MATCHING} This Tynn is older than this Genie: Genie speaks Tynn's API of ${TYNN_API_VERSION}, and this Tynn serves ${speaks}.` };
        }
        return { kind: 'update-genie', reason: `${MATCHING} This Tynn is newer than this Genie: it serves Tynn's API of ${speaks}, and this Genie speaks ${TYNN_API_VERSION}.${below} Update Genie to use this Tynn.` };
    }
    if (below) return { kind: 'update-genie', reason: `${MATCHING}${below} Update Genie.` };
    return null;
}

/** The verdict's sentence alone (null = they match). */
export function judgeTynnMeta(status: number, body: unknown, now: number, genieVersion?: string | null): string | null {
    return tynnMetaVerdict(status, body, now, genieVersion)?.reason ?? null;
}

/** Which refusal of the dated contract this is. */
export type TynnApiRefusalKind = TynnMismatchKind | 'removed';
export interface TynnApiRefusal { readonly kind: TynnApiRefusalKind; readonly reason: string }

/**
 * A refusal of the dated contract, in Tynn's words with what to do; null for any other answer (the caller reads it as
 * it always has). Only the bodies Tynn's fixture names are read (`update_genie`, `version`, `removed`).
 */
export function tynnApiRefusal(status: number, body: unknown): TynnApiRefusal | null {
    if (!isRecord(body)) return null;
    if (status === 426 && body.code === 'update_genie') {
        const said = str(body.message) ?? 'This Genie is older than Tynn.';
        const min = str(body.min_genie);
        return { kind: 'update-genie', reason: `${said}${min ? ` Tynn needs Genie ${min} or newer.` : ''}` };
    }
    if (status === 400 && body.code === 'version') {
        const supported = Array.isArray(body.supported) ? body.supported.filter((d): d is string => typeof d === 'string') : [];
        const newest = [...supported].filter((d) => DATE.test(d)).sort().at(-1) ?? null;
        return { kind: newest !== null && newest < TYNN_API_VERSION ? 'update-tynn' : 'update-genie', reason: `${MATCHING} Genie speaks Tynn's API of ${TYNN_API_VERSION}, and this Tynn serves ${supported.length ? supported.join(', ') : 'another date'}.` };
    }
    if (status === 410 && body.code === 'removed') {
        const use = isRecord(body.use) ? body.use : null;
        const instead = use && str(use.method) && str(use.path) ? `${str(use.method)} ${str(use.path)}` : null;
        const said = str(body.message) ?? 'Tynn no longer serves this call.';
        return { kind: 'removed', reason: `${said}${instead ? ` Tynn serves ${instead} instead.` : ''} Update Genie to use it.` };
    }
    return null;
}
