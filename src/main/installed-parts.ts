import { parseTrackBuild } from '../core/protocol-version.js';
import type { NotedPart, PartBuilds } from '../core/whats-new.js';
import type { LauncherCall } from './launcher-updates.js';

/**
 * WHICH BUILD OF EACH PART IS HERE (Tynn #1075), for What's New. The host is the one running; the client and the Browser are what the
 * launcher says is installed. A launcher that does not answer leaves what was read before.
 */
export class InstalledParts {
    #builds: PartBuilds;
    #read = false;

    constructor(private readonly host: string, private readonly call: LauncherCall, private readonly changed: () => void) {
        this.#builds = { host };
    }

    /** `read`: the launcher was asked at least once, and what it said is in. */
    now(): { readonly builds: PartBuilds; readonly read: boolean } { return { builds: this.#builds, read: this.#read }; }

    /** Never throws: What's New then shows the parts that are known. */
    async read(): Promise<void> {
        const said = await this.#ask().catch(() => null);
        this.#read = true;
        if (said !== null) this.#builds = { ...said, host: this.host };
        this.changed();
    }

    async #ask(): Promise<PartBuilds | null> {
        // Its tracks only: its list also carries this host's tools, which it would ask this host for.
        const answer = await this.call('launcher.updates', [{ tools: false }]);
        const tracks = answer.ok ? (answer.value as { tracks?: unknown } | null)?.tracks : null;
        if (!Array.isArray(tracks)) return null;
        const builds: Partial<Record<NotedPart, string>> = {};
        for (const row of tracks as readonly { track?: unknown; current?: unknown }[]) {
            if ((row.track === 'client' || row.track === 'browser') && typeof row.current === 'string' && parseTrackBuild(row.current) !== null) builds[row.track] = row.current;
        }
        return builds;
    }
}
