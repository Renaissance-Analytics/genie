import type { StartFix } from '../core/claude-start-failure.js';
import type { StartFixAnswer } from './components/StartFailureCard.js';
import { toolchainRefusalOf, type FeatureAction, type FeatureData } from './features.js';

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
    const told = (r: Answer): StartFixAnswer => (r.ok ? { ok: true } : { ok: false, reason: r.reason });
    if (fix === 'sign-in') return told(await actions.signIn(agentId));
    if (fix === 'new-conversation') return told(await actions.fresh(agentId));
    if (fix === 'update') {
        const update: FeatureAction = { kind: 'toolchain.update', tool: 'claude-code' };
        const refused = toolchainRefusalOf(update, await actions.act(update));
        if (refused) return { ok: false, reason: refused.reason };
        // The update restarts the agents it stopped; this one was not running, so it is started here.
    }
    return told(await actions.restart(agentId));
}
