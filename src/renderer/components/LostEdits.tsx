import { namesOf } from '../../core/unsaved-shelf.js';

/** In a question about removing something: the edits that go with it (Tynn #1360). `null`: Genie could not look. */
export function LostEdits({ paths }: { paths: readonly string[] | null | undefined }) {
    if (paths === undefined || paths?.length === 0) return null;
    return <p data-lost-edits="" className="mt-1 text-[var(--warning)]">{paths === null ? 'Genie could not see whether there are unsaved edits. They would be lost.' : `Unsaved edits are lost: ${namesOf(paths)}.`}</p>;
}
