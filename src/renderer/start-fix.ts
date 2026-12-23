import type { StartFix } from '../core/claude-start-failure.js';
import type { StartFixAnswer } from './components/StartFailureCard.js';
import type { FeatureAction, FeatureData } from './features.js';

type Answer = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** What this window already does, for the button to use. */
export interface StartFixActions {
    /** The one Restart (genie#1238): the same conversation. */
    readonly restart: (agentId: string) => Promise<Answer>;
    /** Restart fresh: a new conversation. */
    readonly fresh: (agentId: string) => Promise<Answer>;
    /** The provider's own login; Genie brings the agent back once the person is signed in. */
    readonly signIn: (agentId: string) => Promise<Answer>;
    readonly act: (action: FeatureAction) => Promise<FeatureData>;
}

/** The button of "Claude Code did not start" (Tynn #1218). A refusal comes back as words for the card. */
export async function fixStart(agentId: string, fix: StartFix, actions: StartFixActions): Promise<StartFixAnswer> {
    return { ok: false, reason: `not built: ${fix} ${agentId} ${Object.keys(actions).length}` };
}
