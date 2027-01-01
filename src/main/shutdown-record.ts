import type { AgentId } from '../core/identity.js';
import { midTurnAgents } from '../core/upgrade-drain.js';

/** What the shutdown record reads and writes: the roster, the host's session per agent, and the registry's two lists. */
export interface ShutdownRecordPorts {
    agents(): readonly { id: string }[];
    /** The agent's session in the host, or `null` when it has none: never started, or stopped. */
    probe(id: AgentId): { running: boolean; turnState: string; inTurn?: boolean | undefined } | null;
    /** The restore still in flight: the saved agents not yet started (Tynn #754). */
    pending?(): Promise<{ readonly running: readonly string[]; readonly interrupted: readonly string[] }>;
    markRunningAtQuit(ids: readonly AgentId[]): Promise<void>;
    markInterruptedAtQuit(ids: readonly AgentId[]): Promise<void>;
    /** Nobody waits for this record any more (`recordBeforeStop`). */
    givenUp?(): boolean;
}

/** The two lists, as one record reads and writes them (store.ts `atQuitStep`). */
export type AtQuitLists = Required<Pick<ShutdownRecordPorts, 'pending' | 'markRunningAtQuit' | 'markInterruptedAtQuit'>>;

/**
 * EVERY SHUTDOWN — a quit or an upgrade — records who comes back and, separately, who was MID-TURN, before any session
 * ends. Ending the sessions is what cancels those turns; the next launch resumes the mid-turn agents and tells them to
 * continue (the owner, 2026-10-13: "ONLY active agents in the middle of turning, not any idle ones … on shutdown of
 * genie, not just an upgrade"), and starts every other one it recorded, unprompted.
 *
 * WHO COMES BACK (genie#1244): every agent that has a session in the host, which means Genie started it and nobody
 * stopped it. Its run may be idle, still starting, working, or FAILED. A person's Stop removes the session, so what the
 * person stopped stays stopped. This used to read `probe.running`, whether the provider PROCESS was alive at that
 * moment. On the owner's beta.45 → beta.47 upgrade that dropped 8 of 11 agents: beta.45's own boot had started them, the
 * start failed (Tynn preparation refused), nobody stopped them, and their processes were not alive at quit. So they
 * were not "running", fell off the list, and the next boot did not start them. Genie 1 kept the same intent
 * (`was_running`, set on start, cleared by the person's stop: main/terminal/ipc.ts:843 and :2019 at v0.7.0-beta.342;
 * main/agents/revival.ts:9-13), and a restore it could not start kept that intent for the next launch (ipc.ts:1193-1197).
 */
export async function recordShutdown(ports: ShutdownRecordPorts): Promise<unknown> {
    // A RESTORE STILL IN FLIGHT (Tynn #754): the saved agents not yet started come back too, and the mid-turn ones among
    // them are still resumed. Read BEFORE the sessions: an agent whose start lands in between leaves the saved list only
    // after it has a session, so it is in one or the other. The owner's beta.63 -> beta.64 upgrade drained again inside
    // the restore and recorded only the 6 agents already started; 25 were lost.
    const pending = ports.pending ? await ports.pending() : { running: [], interrupted: [] };
    // The host has stopped without this record: its sessions are gone by now, and what stands on disk stays.
    if (ports.givenUp?.()) return undefined;
    // Then the sessions at once, synchronously, so they are taken before anything that follows can stop a session.
    const sessions = ports.agents().map((a) => ({ id: a.id as AgentId, probe: ports.probe(a.id as AgentId) }));
    const waiting = new Set<string>([...pending.running, ...pending.interrupted]);
    const comeBack = sessions.filter((a) => a.probe !== null || waiting.has(a.id)).map((a) => a.id);
    // MID-TURN = a turn in flight (`inTurn`), never `working`: a session only started reads `working` too (genie#1248).
    const live = new Set(midTurnAgents(sessions.map((a) => ({ id: a.id, inTurn: a.probe?.inTurn ?? null }))));
    const resumeOwed = new Set<string>(pending.interrupted);
    const midTurn = sessions.filter((a) => live.has(a.id) || resumeOwed.has(a.id)).map((a) => a.id);
    // Both are over before this is, also when one fails: what follows ends Genie.
    const written = await Promise.allSettled([ports.markRunningAtQuit(comeBack), ports.markInterruptedAtQuit(midTurn)]);
    for (const one of written) if (one.status === 'rejected') throw one.reason;
    return written;
}

/**
 * THE HOST'S OWN STOP, whoever asked for it (Tynn #1602): the tray, `genie shut-down`, the launcher, the system. The record is on
 * disk before anything is stopped. A Quit or an update may have made it already, and stopped the agents since: the record starts from
 * what stands on disk, so that one is kept. A record that fails, or a disk that does not answer, never keeps Genie from
 * stopping; one that was given up writes nothing when the disk answers after all.
 */
export async function recordBeforeStop(record: (givenUp: () => boolean) => Promise<unknown>, onError: (error: unknown) => void, waitMs = 5_000): Promise<void> {
    let late: ReturnType<typeof setTimeout> | undefined, over = false;
    const waited = new Promise<never>((_, reject) => { late = setTimeout(() => { over = true; reject(new Error(`not written within ${waitMs} ms`)); }, waitMs); });
    try { await Promise.race([record(() => over), waited]); } catch (error) { onError(error); } finally { clearTimeout(late); }
}

/** Takes back what a record changed on disk. */
export type UndoRecord = () => Promise<void>;

/**
 * THE RECORD OF AN UPDATE THAT MAY STILL BE REFUSED (Tynn #1146): written while everything runs, so one that cannot be written ends the
 * update there. A disk that does not answer is waited for only so long; what it writes after all is taken back.
 */
export async function recordOrRefuse(record: (givenUp: () => boolean) => Promise<UndoRecord>, waitMs = 10_000): Promise<UndoRecord> {
    let late: ReturnType<typeof setTimeout> | undefined, over = false;
    const waited = new Promise<never>((_, reject) => { late = setTimeout(() => { over = true; reject(new Error(`the disk did not answer within ${Math.ceil(waitMs / 1000)} s`)); }, waitMs); });
    const going = record(() => over);
    void going.then((undo) => (over ? undo() : undefined)).catch(() => undefined);
    try { return await Promise.race([going, waited]); } finally { clearTimeout(late); }
}

/**
 * Restart-to-install's end of every session (updater.ts `DrainAgentsPort.stopAll`): the record is WRITTEN, on disk,
 * before the first session is stopped (genie#1244). It used to be fired and not awaited: the sessions stopped at once,
 * and the installer could take the process down before the write landed, leaving the list the last boot had emptied. A
 * record that cannot be written is reported and never holds the upgrade: the sessions end either way.
 */
export function recordThenStopAll(input: {
    markRecorded: () => void;
    record: () => Promise<unknown>;
    stopAll: (onLeft?: (left: number) => void) => Promise<void>;
    onRecordError?: (error: unknown) => void;
}): (onLeft?: (left: number) => void) => Promise<void> {
    return async (onLeft) => {
        // A later quit must not record again over this one (core/quit.ts `markRecorded`).
        input.markRecorded();
        try {
            await input.record();
        } catch (error) {
            input.onRecordError?.(error);
        }
        await input.stopAll(onLeft);
    };
}
