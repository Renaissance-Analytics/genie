import type { DeckItem } from './deck.js';

/** What still waited for its turn when Genie stopped, so it was never begun (Tynn #1535; main/not-started.ts). */
export const NOT_STARTED_DECK_ID = 'genie:not-started';

/** The one item that names them, in the order they were asked. */
export function notStartedItem(what: readonly string[], at: number): DeckItem {
    const one = what.length === 1;
    return {
        id: NOT_STARTED_DECK_ID, source: 'genie', notice: 'action', agentId: null, agentName: null, workspaceId: null,
        title: one ? `Not started: ${what[0]!}` : `${what.length} things you asked for were not started`,
        blocking: false, priority: 'normal', at,
        answer: { kind: 'inline', options: [{ id: 'dismiss', label: 'Dismiss', tone: 'neutral' }] },
        forwardedFrom: null,
        detail: [
            `Genie stopped, for an update or because it was closed, while ${one ? 'this' : 'they'} still waited for ${one ? 'its' : 'their'} turn. Nothing was changed. Ask again for what you still want.`,
            ...(one ? [] : ['', ...what.map((words) => `- ${words}`)]),
        ].join('\n'),
    };
}
