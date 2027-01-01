import { useCallback, useState } from 'react';
import type { ReleaseOption, TynnBoardHost } from '../core/tynn-board.js';

/** The project's releases for a picker of the Tynn tab, one way for its board and its Home (Tynn #1815). */
export interface ReleaseList {
    readonly releases: readonly ReleaseOption[] | 'loading' | null;
    /** Why the last reading failed, or null. */
    readonly unread: string | null;
    /** Reads it (again) and answers it; null when it could not be read. */
    readonly load: () => Promise<readonly ReleaseOption[] | null>;
}

export function useReleaseList(host: TynnBoardHost, workspaceId: string): ReleaseList {
    const [releases, setReleases] = useState<ReleaseList['releases']>(null);
    const [unread, setUnread] = useState<string | null>(null);
    const load = useCallback(async () => {
        // Read again, the list that is there stays until the new one is.
        setReleases((was) => (Array.isArray(was) ? was : 'loading'));
        const r = await host.act(workspaceId, { action: 'releases.list', ids: {} });
        // A list that could not be read is said; what was there stays, and the spinner ends.
        setUnread(r.ok ? null : r.reason);
        setReleases((was) => (r.ok ? (r.releases ?? []) : Array.isArray(was) ? was : []));
        return r.ok ? (r.releases ?? null) : null;
    }, [host, workspaceId]);
    return { releases, unread, load };
}
