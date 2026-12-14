/**
 * A TYNN ON THE CUTOVER SERVES /api/meta (PM GC-1, Tynn #1099). Once /api/v1/me confirms who is signed in, the account
 * asks `GET /api/meta` with no Authorization and no cookies, and a Tynn that does not answer it with the dates it serves
 * is "a Tynn that needs updating": every later call is refused before it is made. So a fake Tynn that stands in for a
 * current one answers it, ahead of any auth check, exactly as tynn.ai does.
 *
 * The predicate is strict on purpose: a meta call that carried the bearer, or cookies, is not this call, and a fake
 * that answered it anyway would hide that regression.
 */
import { TYNN_API_VERSION } from '../../src/core/tynn-api-version.js';

export const TYNN_META_PATH = '/api/meta';

/** What a Tynn serving Genie's API date answers at /api/meta. */
export const MATCHING_TYNN_META = { current: TYNN_API_VERSION, versions: [{ date: TYNN_API_VERSION, sunset: null }], min_genie: '2.0.0-beta.66' } as const;

/** The dated-API check: an anonymous GET of /api/meta, no credential and no cookies. */
export function isTynnMetaCall(path: string, init: { method: string; headers: Record<string, string>; credentials?: string }): boolean {
    return path === TYNN_META_PATH && init.method === 'GET' && init.headers.Authorization === undefined && init.credentials === 'omit';
}

/** A Response-like answer of the matching meta body, the shape the account's SessionFetch port returns. */
export function matchingTynnMeta(): { ok: true; status: 200; text(): Promise<string> } {
    return { ok: true, status: 200, text: async () => JSON.stringify(MATCHING_TYNN_META) };
}
