/** The Tynn tab's release picker (Tynn #1815): what it offers and in which words, as the Dashboard of tynn.ai does (Tynn #1808). */
export interface PickableRelease { readonly id: string; readonly number: string | null; readonly title: string; readonly status: string; readonly kind?: 'roadmap' | 'hotfix'; /** When it went out, where Tynn says so. */ readonly releasedAt?: string | null }

export const ALL_RELEASES = { value: 'all', label: 'All releases' } as const;

/** A hotfix is called one, where Tynn says so (the Home's own answer does not). */
export const releaseLabel = (release: Pick<PickableRelease, 'number' | 'title' | 'kind'>): string =>
    [release.number || release.kind === 'hotfix' ? [release.kind === 'hotfix' ? 'Hotfix' : null, release.number ? `v${release.number}` : null].filter((part) => part !== null).join(' ') : null, release.title || (release.number ? null : 'Untitled')].filter((part) => part !== null).join(' — ');

const OPEN = ['active', 'review', 'accepted'], SHIPPED = 'released';

const SIGNS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** When a release was made: its id is a ULID, which begins with that time. 0 for an id that is none. */
function madeAt(id: string): number {
    const time = [...id.slice(0, 10).toUpperCase()].map((sign) => SIGNS.indexOf(sign));
    return time.length < 10 || time.includes(-1) ? 0 : time.reduce((sum, digit) => sum * 32 + digit, 0);
}
const wentOut = (release: PickableRelease): number => Date.parse(release.releasedAt ?? '') || madeAt(release.id);
const newestMade = (a: PickableRelease, b: PickableRelease): number => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/**
 * What is offered, in the one order tynn.ai has (Release::scopeAsOffered): what is being worked on or comes next, hotfixes first and
 * the one made last first; the shipped ones after them when asked for, the one that went out last first. Never in the order of
 * Tynn's list: its counter begins anew in every repository.
 */
export function releaseChoices(releases: readonly PickableRelease[], shipped: boolean): Array<{ value: string; label: string }> {
    const open = releases.filter((release) => OPEN.includes(release.status)).sort((a, b) => Number(b.kind === 'hotfix') - Number(a.kind === 'hotfix') || newestMade(a, b));
    const out = shipped ? releases.filter((release) => release.status === SHIPPED).sort((a, b) => wentOut(b) - wentOut(a) || newestMade(a, b)) : [];
    return [...open, ...out].map((release) => ({ value: release.id, label: releaseLabel(release) }));
}

/** What an empty list says: nothing was found, or there is nothing but shipped releases. */
export function emptyReleaseWords(releases: readonly PickableRelease[], shipped: boolean): string {
    return !shipped && releaseChoices(releases, false).length === 0 && releaseChoices(releases, true).length > 0
        ? 'Every release is shipped. Include shipped to see them.' : 'No release matches.';
}
