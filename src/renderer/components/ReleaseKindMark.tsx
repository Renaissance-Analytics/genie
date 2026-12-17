import { Badge, Icon } from '@particle-academy/react-fancy';
import { releaseMarkOf, type ReleaseLook } from '../../core/release-kind.js';

/**
 * A VERSION'S KIND, PAINTED WITH TYNN'S COLOUR TOKEN (Tynn #933; workspace-ux 0.13.0 `release_kind`, `colour`), as
 * tynn.ai's own kind badge is. A hotfix says so in words; a normal release is its icon in its colour (few words). Nothing
 * is drawn for a version Tynn named no kind for.
 */
export function ReleaseKindMark({ release }: { release: ReleaseLook | null }) {
    if (release === null) return null;
    const mark = releaseMarkOf(release);
    // Its name where a pointer and a screen reader find it: a roadmap release is only its icon (GC-3 review).
    const name = `${mark.kind === 'hotfix' ? 'Hotfix' : 'Roadmap'} release`;
    return (
        <span role="img" aria-label={name} title={name} data-release-kind={mark.kind} data-release-colour={mark.colour} className="inline-flex">
            <Badge size="sm" color={mark.colour} variant={mark.solid ? 'solid' : 'soft'} aria-hidden="true">
                <Icon name={mark.icon} size="xs" />{mark.solid ? ` ${mark.label}` : null}
            </Badge>
        </span>
    );
}
