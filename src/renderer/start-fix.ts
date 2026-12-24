import type { StartFix } from '../core/claude-start-failure.js';
import type { StartFixAnswer } from './components/StartFailureCard.js';
import { toolchainRefusalOf, type FeatureAction, type FeatureData } from './features.js';

type Answer = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** The part of a phone's connection the buttons use. */
export interface PhoneBridge {
    readonly agents: { readonly restart: (agentId: string, kind: 'graceful' | 'fresh') => Promise<Answer> };
    readonly features: { readonly act: (action: FeatureAction) => Promise<FeatureData> };
}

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

/** Where a phone's person signs Claude Code in again: on the machine Genie runs on, whose browser opens the sign-in page. */
export const signInThere = (host: string): string => `Sign in again in Genie on ${host}.`;

/** What a PHONE does for the same buttons (Tynn #1220). `bridge` is its connection to the host, `host` that machine's name. */
export function phoneStartFixes(bridge: PhoneBridge, host: string): StartFixActions {
    return {
        restart: (agentId) => bridge.agents.restart(agentId, 'graceful'),
        fresh: (agentId) => bridge.agents.restart(agentId, 'fresh'),
        // The sign-in page opens in the browser of the machine Genie runs on, which hands the answer to Claude Code there: asked
        // for from a phone, it would start a sign-in nobody can finish.
        signIn: () => Promise.resolve({ ok: false, reason: signInThere(host) }),
        act: (action) => bridge.features.act(action),
    };
}

/** The button of "Claude Code did not start" (Tynn #1218). A refusal comes back as words for the card. */
export async function fixStart(agentId: string, fix: StartFix, actions: StartFixActions): Promise<StartFixAnswer> {
    const told = (r: Answer): StartFixAnswer => (r.ok ? { ok: true } : { ok: false, reason: r.reason });
    if (fix === 'sign-in') return told(await actions.signIn(agentId));
    if (fix === 'new-conversation') return told(await actions.fresh(agentId));
    // An install is what the Toolchain page's Install does; the press is the go-ahead.
    const tools: FeatureAction | null = fix === 'update' ? { kind: 'toolchain.update', tool: 'claude-code' }
        : fix === 'install-claude-code' ? { kind: 'toolchain.install', tool: 'claude-code', consent: true }
        : fix === 'install-codex' ? { kind: 'toolchain.install', tool: 'codex', consent: true } : null;
    if (tools !== null) {
        const refused = toolchainRefusalOf(tools, await actions.act(tools));
        if (refused) return { ok: false, reason: refused.reason };
        // The update restarts the agents it stopped; this one was not running, so it is started here.
    }
    return told(await actions.restart(agentId));
}
