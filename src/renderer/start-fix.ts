import { startFixOf, type StartFailure, type StartFix } from '../core/claude-start-failure.js';
import { repairAsk, repairedWords, type ClaudeConfigRepair } from '../core/claude-config-repair.js';
import { switchedOffWords, switchOffAsk, type CodexSwitchOff } from '../core/codex-not-used.js';
import { needsFullControl } from '../core/full-control.js';
import type { StartFixAnswer } from './components/StartFailureCard.js';
import { toolchainRefusalOf, type FeatureAction, type FeatureData } from './features.js';

type Answer = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** The part of a phone's connection the buttons use. */
export interface PhoneBridge {
    readonly agents: { readonly restart: (agentId: string, kind: 'graceful' | 'fresh') => Promise<Answer>; readonly repairClaudeConfig: (agentId: string, agreed: string | null) => Promise<ClaudeConfigRepair>; readonly switchOffCodexEntry: (agentId: string, agreed: string | null) => Promise<CodexSwitchOff> };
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
    /** Claude Code's damaged .claude.json: `null` asks for the plan, its `agreed` does it (Tynn #1226). */
    readonly repair: (agentId: string, agreed: string | null) => Promise<ClaudeConfigRepair>;
    /** The damaged entry of a workspace's .codex/config.toml (Tynn #1246), asked and done the same way. */
    readonly switchOff: (agentId: string, agreed: string | null) => Promise<CodexSwitchOff>;
    readonly act: (action: FeatureAction) => Promise<FeatureData>;
}

/** Where a phone's person signs Claude Code in again: on the machine Genie runs on, whose browser opens the sign-in page. */
export const signInThere = (host: string): string => `Sign in again in Genie on ${host}.`;

/** What this window may do on the host: everything, what is of the one workspace it was given, or only look. */
export type WindowMay = 'all' | 'workspace' | 'look';

/** What is of the machine itself and not of one workspace: its programs, its sign-ins, Claude Code's settings file (Tynn #1226). */
const ofTheHost = (fix: StartFix): boolean => fix !== 'retry' && fix !== 'new-conversation';

/** Who can press it, said INSTEAD of a button the host would refuse; `undefined` = there is nothing to say. */
export const insteadOfButton = (failure: StartFailure, host: string, may: WindowMay): string | undefined =>
    may !== 'all' && ofTheHost(startFixOf(failure).fix) ? `${needsFullControl(host)}.` : undefined;

/** A phone's: with full control too, a sign-in is finished on the machine itself (Tynn #1220). */
export const insteadOnPhone = (failure: StartFailure, host: string, may: WindowMay): string | undefined =>
    insteadOfButton(failure, host, may) ?? (may === 'all' && startFixOf(failure).fix === 'sign-in' ? signInThere(host) : undefined);

/** What a PHONE does for the same buttons (Tynn #1220). `bridge` is its connection to the host, `host` that machine's name. */
export function phoneStartFixes(bridge: PhoneBridge, host: string): StartFixActions {
    return {
        restart: (agentId) => bridge.agents.restart(agentId, 'graceful'),
        fresh: (agentId) => bridge.agents.restart(agentId, 'fresh'),
        // The sign-in page opens in the browser of the machine Genie runs on, which hands the answer to Claude Code there: asked
        // for from a phone, it would start a sign-in nobody can finish.
        signIn: () => Promise.resolve({ ok: false, reason: signInThere(host) }),
        repair: (agentId, agreed) => bridge.agents.repairClaudeConfig(agentId, agreed),
        switchOff: (agentId, agreed) => bridge.agents.switchOffCodexEntry(agentId, agreed),
        act: (action) => bridge.features.act(action),
    };
}

/** The button of "Claude Code did not start" (Tynn #1218). A refusal comes back as words for the card. */
export async function fixStart(agentId: string, fix: StartFix, actions: StartFixActions): Promise<StartFixAnswer> {
    const told = (r: Answer): StartFixAnswer => (r.ok ? { ok: true } : { ok: false, reason: r.reason });
    if (fix === 'sign-in') return told(await actions.signIn(agentId));
    if (fix === 'new-conversation') return told(await actions.fresh(agentId));
    if (fix === 'repair') {
        // The file is the person's: what would be done is said first, and only the yes to that does it.
        const step = async (agreed: string | null): Promise<StartFixAnswer> => {
            const answer = await actions.repair(agentId, agreed);
            if (!answer.ok) return { ok: false, reason: answer.reason };
            if (!answer.done) return { ok: false, ask: { ...repairAsk(answer.plan), go: () => step(answer.plan.agreed) } };
            const put = repairedWords(answer.put);
            const started = await actions.restart(agentId);
            // The file is right either way: a start that is refused after it says both.
            return started.ok ? { ok: true, done: `${put} The agent is starting.` } : { ok: false, reason: `${put} ${started.reason}` };
        };
        return step(null);
    }
    if (fix === 'switch-off') {
        const step = async (agreed: string | null): Promise<StartFixAnswer> => {
            const answer = await actions.switchOff(agentId, agreed);
            if (!answer.ok) return { ok: false, reason: answer.reason };
            if (!answer.done) return { ok: false, ask: { ...switchOffAsk(answer.plan), busy: 'Switching off…', go: () => step(answer.plan.agreed) } };
            const off = switchedOffWords(answer.off);
            const started = await actions.restart(agentId);
            return started.ok ? { ok: true, done: `${off} The agent is starting.` } : { ok: false, reason: `${off} ${started.reason}` };
        };
        return step(null);
    }
    // An install or a repair is what the Toolchain page's own button does; the press is the go-ahead.
    const tools: FeatureAction | null = fix === 'update' ? { kind: 'toolchain.update', tool: 'claude-code' }
        : fix === 'install-claude-code' ? { kind: 'toolchain.install', tool: 'claude-code', consent: true }
        : fix === 'install-codex' ? { kind: 'toolchain.install', tool: 'codex', consent: true }
        : fix === 'repair-claude-code' ? { kind: 'toolchain.repairCli', tool: 'claude-code' }
        : fix === 'repair-codex' ? { kind: 'toolchain.repairCli', tool: 'codex' } : null;
    if (tools !== null) {
        const data = await actions.act(tools);
        // A repair is refused on the same row of the Toolchain as an update of that CLI.
        const refused = toolchainRefusalOf(tools.kind === 'toolchain.repairCli' ? { kind: 'toolchain.update', tool: tools.tool } : tools, data);
        if (refused) return { ok: false, reason: refused.reason };
        // The update restarts the agents it stopped; this one was not running, so it is started here.
    }
    return told(await actions.restart(agentId));
}
