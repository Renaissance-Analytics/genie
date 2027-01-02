import type { WorkspaceView } from './route.js';

/** What is known of the tab an address names. */
export interface ViewAsked {
    readonly view: WorkspaceView;
    /** The workspace, by its name. */
    readonly workspace: string;
    /** It is linked to a Tynn project. */
    readonly linked: boolean;
    /** What the computer has of its tabs has been read. */
    readonly read: boolean;
    /** This window has what the tab is drawn from. */
    readonly here: boolean;
    /** Why this window does not have the Tynn tab, when the computer's owner is the only one who does. */
    readonly closed: string | null;
    /** The window shows one workspace that somebody shared. */
    readonly shared: boolean;
}

/**
 * WHY THE TAB AN ADDRESS NAMES IS NOT DRAWN (Tynn #1832). A tab that is not in the strip can still be asked for, by a saved
 * address, a link or a window reopened where it was: the page was empty then. `null` = it is drawn.
 */
export function viewMissing(a: ViewAsked): string | null {
    if (a.view !== 'tynn' && a.view !== 'github' && a.view !== 'storage') return null;
    if (a.view === 'tynn' && a.closed !== null) return a.closed;
    if (a.view === 'storage' ? a.here : a.here && a.linked) return null;
    if (a.shared) return 'This tab is not part of what is shared with you.';
    if (!a.read) return 'Reading…';
    if (a.view === 'storage') return 'This Genie does not show the storage of a workspace.';
    if (!a.linked) return `${a.workspace} is not linked to a Tynn project${a.view === 'github' ? ', so there is no GitHub to show' : ''}.`;
    return a.view === 'tynn' ? 'This Genie does not have the Tynn tab.' : 'This Genie does not show what happens on GitHub.';
}
