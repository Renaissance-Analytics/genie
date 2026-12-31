/**
 * RESTORE AFTER AN UPGRADE (§7.6) — pure. Starts are spaced `RESTORE_GAP_MS` apart, in order.
 * No handoff file is needed; Tynn #616's safe-point wait lives in agent-shutdown-drain.ts.
 */

export const RESTORE_GAP_MS = 3_000;

/** Told to an agent that was stopped for an update or a quit that was called off, in the middle of a turn (Tynn #1535). */
export const RESUME_AFTER_CALLED_OFF = 'Genie stopped you for a restart that was called off, and started you again on the same conversation. Go on with what you were doing.';

/**
 * WHAT A RESUMED AGENT IS TOLD (the owner, 2026-10-13): its turn was cancelled by a Genie shutdown — a quit or an
 * upgrade — and it is to carry on. Sent ONLY to an agent that was mid-turn when Genie went down.
 */
export const RESUME_AFTER_RESTART =
    'Genie shut down while you were in the middle of a turn (Genie quit or was upgraded), so that turn was cancelled. ' +
    'Genie has started again and resumed this conversation. Continue the work you were doing, from where you left off. ' +
    'Check the state of anything you were changing before you carry on — the cancelled step may not have finished.';

/** The same after a sudden end of a cloud workstation (Tynn #1618): it goes on by itself, so it is told what may have cut it off. */
export const RESUME_AFTER_SUDDEN_END =
    'This workstation stopped suddenly while you were in the middle of a turn, so that turn was cut off. It may have run out of memory. ' +
    'Genie has started again and resumed this conversation. Continue the work you were doing, from where you left off. ' +
    'Be careful with the step you were in: check what of it was done, and if it needs much memory, do it in smaller parts.';

/**
 * The agents in the MIDDLE OF A TURN: a turn in flight by Genie's own record (`AgentSession.inTurn` — a prompt went in, or
 * the agent began a turn itself, and its end has not come). Not `turnState: 'working'`: a session that was only STARTED
 * read `working` until a turn of its own ended (until 2026-11-01), so every agent the boot relaunch started and nobody spoke to was recorded
 * as interrupted at the next quit and told to continue a turn it never had (genie#1248: 6 agents at 02:48 and 7 at 19:27
 * on 2026-10-26). Restart asks the same question the same way (genie#1238). Unknown (`null`/absent) is not mid-turn.
 */
export function midTurnAgents(agents: readonly { id: string; inTurn: boolean | null | undefined }[]): string[] {
    return agents.filter((a) => a.inTurn === true).map((a) => a.id);
}

/**
 * THE RELAUNCH — ALWAYS (the owner, 2026-10-20: "get rid of the fucking option. this should happen all of the time, not a
 * god damn setting"). The agents a shutdown interrupted mid-turn are started first and told to continue (`resume`):
 * cancelling their turn was Genie's doing, not the person's. Every other agent that was running is started after them,
 * NOT prompted: nothing was cut off. An agent the person stopped was not running at quit, so it is not on either list.
 * One start per agent, three seconds apart.
 */
export function relaunchPlan(input: { runningAtQuit: readonly string[]; interruptedAtQuit: readonly string[] }, gapMs: number = RESTORE_GAP_MS): Array<{ agentId: string; at: number; resume: boolean }> {
    const resumed = [...new Set(input.interruptedAtQuit)];
    const rest = [...new Set(input.runningAtQuit)].filter((id) => !resumed.includes(id));
    return [...resumed.map((agentId) => ({ agentId, resume: true })), ...rest.map((agentId) => ({ agentId, resume: false }))]
        .map((s, i) => ({ agentId: s.agentId, at: i * gapMs, resume: s.resume }));
}

/** Starts spaced at least three seconds apart, in the order given, the first at once. */
export function restoreSchedule(agentIds: readonly string[], gapMs: number = RESTORE_GAP_MS): Array<{ agentId: string; at: number }> {
    return agentIds.map((agentId, i) => ({ agentId, at: i * gapMs }));
}
