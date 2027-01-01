/** The Tynn tab's release picker (Tynn #1815): what it offers and in which words, as tynn.ai's does (Tynn #1808). */
export interface PickableRelease { readonly id: string; readonly number: string | null; readonly title: string; readonly status: string; readonly kind?: 'roadmap' | 'hotfix' }

export const ALL_RELEASES = { value: 'all', label: 'All releases' } as const;

export const releaseLabel = (release: Pick<PickableRelease, 'number' | 'title'>): string =>
    [release.number ? `v${release.number}` : null, release.title || (release.number ? null : 'Untitled')].filter((part) => part !== null).join(' — ');

/** What tynn.ai's board offers: releases that are being worked on or come next, hotfixes first; the shipped ones after them when asked for. */
const OPEN = ['active', 'review', 'accepted'], SHIPPED = 'released';

export function releaseChoices(releases: readonly PickableRelease[], shipped: boolean): Array<{ value: string; label: string }> {
    const open = releases.filter((release) => OPEN.includes(release.status));
    return [...open.filter((release) => release.kind === 'hotfix'), ...open.filter((release) => release.kind !== 'hotfix'), ...(shipped ? releases.filter((release) => release.status === SHIPPED) : [])]
        .map((release) => ({ value: release.id, label: releaseLabel(release) }));
}

/** What an empty list says: nothing was found, or there is nothing but shipped releases. */
export function emptyReleaseWords(releases: readonly PickableRelease[], shipped: boolean): string {
    return !shipped && releaseChoices(releases, false).length === 0 && releaseChoices(releases, true).length > 0
        ? 'Every release is shipped. Include shipped to see them.' : 'No release matches.';
}
