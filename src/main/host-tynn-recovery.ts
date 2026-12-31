import type { AgentId, AgentRecord } from '../core/identity.js';
import type { HelperView } from '../core/helpers.js';
import { HOLD_LATE_HELPER_MS, HOLD_MS } from '../core/move-hold.js';
import type { StopVerdict } from '../core/session.js';
import type { AgainTry } from './session-host.js';

/**
 * TYNN COMES BACK, AND NOBODY HAS TO OPEN A WINDOW (P3.4 cut c; the owner: "this should not happen at all. fix it, don't bandaid it"). The host
 * owns the account and prepares its agents, so it also brings their Tynn tools back. When the account signs in, Tynn answers again, or an older
 * Genie's keys have moved, it restarts each agent that went without, on its conversation, at its next idle: never through a running turn or
 * a helper at work, and never while nobody is signed in. A stopped agent is left stopped, since its next start prepares it anyway.
 *
 * THE ASKING. An account change is one way to hear it. An agent waiting on Tynn is the other reason to look: the account's own retries end, and
 * Tynn's agent endpoints can be down while /me is fine. So while someone waits, this asks again: after 30 s, after 2 min, then every 5 min, and at once when a window links
 * or the machine wakes. With nobody waiting, nothing is scheduled. A restart comes only once the host holds the key (`names`, agent-tynn-prep.ts): until then the running
 * agent is not touched, so asking often costs a question and no one's session. An agent should not sit without its tools for long after Tynn is back.
 *
 * THE THREAD is the one on the agent's record, which this host writes as it hears it, window or not (session-record.ts).
 */
export const RECOVERY_STEPS_MS: readonly number[] = [30_000, 120_000, 300_000];
const backNotice = (same: boolean): string => `Tynn is available again. Genie restarted this session${same ? ' on the same conversation' : ''} to bring its Tynn tools up to date.`;

export interface HostTynnRecoveryPorts {
    /** Who should restart to get their tools back. */
    names(asked: { readonly secretsMoved?: boolean }): Promise<string[]>;
    /** Is an agent running without what Tynn answering would give it? */
    waiting(): boolean;
    /** Who is signed in to Tynn now, or null. With nobody a new run gets nothing the old one has not, and would only stop its work. */
    account(): string | null;
    /** Ask Tynn who we are, so a Tynn that is back is heard. */
    recheck(): Promise<unknown>;
    readonly host: {
        probe(id: AgentId): { readonly running?: boolean | undefined; readonly inTurn?: boolean | undefined; readonly helpers?: readonly Pick<HelperView, 'state' | 'since' | 'last'>[] | undefined } | null;
        subscribe(listener: (id: AgentId) => void): () => void;
        notice(id: AgentId, text: string): boolean;
        stop(id: AgentId, how: { readonly again: true }): boolean;
        ended(id: AgentId): Promise<StopVerdict | null>;
        start(record: AgentRecord, cwd: string, how?: { readonly why?: 'tynn-recovery' }): { ok: true } | { ok: false; reason: string } | Promise<{ ok: true } | { ok: false; reason: string }>;
        deliverOwed(id: AgentId): Promise<number>;
        /** Taken right after `stop`, and asked before the start; told when that try is over, with a start or without (Tynn #1542). */
        againTry(id: AgentId): AgainTry;
    };
    record(id: string): AgentRecord | null;
    cwdFor(record: AgentRecord): string;
    readonly schedule?: (ms: number, fn: () => void) => () => void;
    readonly log?: (line: string) => void;
    /** Starts while someone waits, and stops when nobody does: says when the machine has been asleep. */
    readonly watchWake?: (onWake: () => void) => () => void;
}

const unrefSchedule = (ms: number, fn: () => void): (() => void) => { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t); };

/**
 * THE MACHINE SLEPT. The host has no Electron and so no powerMonitor. A timer runs on a clock that stops during sleep and the wall clock does not, so a timer that comes back
 * far later than it asked by the wall clock means the machine was away. A wrong clock change costs one extra question to Tynn.
 */
export function wallClockJumps(onWake: () => void, options: { readonly everyMs?: number; readonly toleranceMs?: number; readonly now?: () => number; readonly schedule?: (ms: number, fn: () => void) => () => void } = {}): () => void {
    const every = options.everyMs ?? 30_000;
    const tolerance = options.toleranceMs ?? 60_000;
    const now = options.now ?? Date.now;
    const schedule = options.schedule ?? unrefSchedule;
    let cancel: (() => void) | null = null;
    let stopped = false;
    const arm = (): void => {
        const askedAt = now();
        cancel = schedule(every, () => {
            if (now() - askedAt > every + tolerance) onWake();
            if (!stopped) arm();
        });
    };
    arm();
    return () => { stopped = true; cancel?.(); };
}

export function hostTynnRecovery(ports: HostTynnRecoveryPorts) {
    const log = ports.log ?? (() => {});
    const schedule = ports.schedule ?? unrefSchedule;
    /** Named, and waiting for their turn to end; and for whose key, since that says nothing of another person's. */
    const owed = new Map<string, string | null>();
    /**
     * Since when its present run waits, and for whose key: helpers that take turns hold the restart HOLD_LATE_HELPER_MS from then at the most.
     * A sign-out of the same person does not begin it anew. It is not kept over a restart of the host: every agent has a new run then, which
     * asked for its key as it started.
     */
    const since = new Map<string, { readonly who: string | null; readonly at: number }>();
    const restarting = new Set<string>();
    const toldWaiting = new Set<string>();
    /** A helper that shows no step for HOLD_MS hangs: the agent is looked at again then, as nothing else may say so. */
    const looks = new Map<string, () => void>();
    const helperHoldsMs = (helpers: readonly Pick<HelperView, 'state' | 'since' | 'last'>[] = []): number =>
        Math.max(0, ...helpers.flatMap((h) => (h.state === 'working' ? [(h.last?.at ?? h.since) + HOLD_MS - Date.now()] : [])));

    const restart = async (id: string): Promise<void> => {
        const record = ports.record(id);
        if (!record) { log(`tynn recovery: no record for ${id}`); return; }
        log(`tynn recovery: restarting ${record.name} on ${record.threadId ?? 'a new conversation'}`);
        const agent = id as AgentId;
        ports.host.stop(agent, { again: true });
        const again = ports.host.againTry(agent);
        try {
            const verdict = await ports.host.ended(agent);
            if (verdict && !verdict.verified && verdict.survivors.length > 0) {
                log(`tynn recovery: ${record.name}'s previous run did not end, so it was not started again: ${verdict.reason}`);
                return;
            }
            // WHAT THE PERSON DID WHILE IT ENDED STANDS (Tynn #1685). A Stop, Start fresh, Switch provider and Remove stop it too, and change the
            // record only after this same end: whoever does that has it from here, and its next start brings its Tynn tools.
            if (!again.wanted({ yields: true })) { log(`tynn recovery: ${record.name} was stopped or restarted by someone else meanwhile, and is left to them`); return; }
            const now = ports.record(id);
            if (!now) { log(`tynn recovery: ${record.name} is gone, so it was not started again`); return; }
            const started = await ports.host.start(now, ports.cwdFor(now), { why: 'tynn-recovery' });
            if (!started.ok) { log(`tynn recovery: ${record.name} could not start again: ${started.reason}`); return; }
            // In the new run's chat, where it is seen, and only once it is true.
            ports.host.notice(agent, backNotice(now.threadId !== null && now.threadId === record.threadId));
            await ports.host.deliverOwed(agent);
        } finally { again.over(); }
    };

    /** At its idle, once. */
    const settle = (id: string): void => {
        if (!since.has(id) || restarting.has(id)) return;
        const live = ports.host.probe(id as AgentId);
        if (!live || live.running === false) { owed.delete(id); since.delete(id); return; }
        if (!owed.has(id)) return;
        const who = ports.account();
        // Signed out, or somebody else: who should restart is asked again when a person signs in (`names`), and for that person.
        if (who === null || owed.get(id) !== who) { owed.delete(id); return; }
        // Said once per wait: an agent parked on a question the person has not answered waits as long as that takes.
        if (live.inTurn === true && !toldWaiting.has(id)) { toldWaiting.add(id); log(`tynn recovery: ${id} holds its key and waits for its turn to end before restarting`); }
        if (live.inTurn === true) return;
        const holds = Math.min(helperHoldsMs(live.helpers), since.get(id)!.at + HOLD_LATE_HELPER_MS - Date.now());
        if (holds > 0) { if (!looks.has(id)) looks.set(id, schedule(holds, () => { looks.delete(id); settle(id); })); return; }
        looks.get(id)?.();
        looks.delete(id);
        toldWaiting.delete(id);
        owed.delete(id);
        since.delete(id);
        restarting.add(id);
        void restart(id)
            .catch((error: unknown) => log(`tynn recovery: ${id}: ${error instanceof Error ? error.message : String(error)}`))
            .finally(() => { restarting.delete(id); });
    };
    ports.host.subscribe((id) => settle(id));

    let work: Promise<void> = Promise.resolve();
    const recover = (asked: { readonly secretsMoved?: boolean } = {}): Promise<void> => {
        const run = async (): Promise<void> => {
            const before = ports.account(), names = await ports.names(asked);
            for (const id of names) {
                if (restarting.has(id)) continue;
                const who = before ?? ports.account();
                owed.set(id, who);
                if (since.get(id)?.who !== who || !since.has(id)) since.set(id, { who, at: Date.now() });
            }
            for (const id of [...owed.keys()]) settle(id);
        };
        const next = work.then(run, run).catch((error: unknown) => log(`tynn recovery: ${error instanceof Error ? error.message : String(error)}`));
        work = next;
        return next;
    };

    let step = 0;
    let looping = false;
    let checking = false;
    let cancelTimer: (() => void) | null = null;
    let stopWake: (() => void) | null = null;
    const check = (): void => {
        checking = true;
        void (async () => {
            await ports.recheck().catch(() => {});
            await recover();
        })().finally(() => { checking = false; tick(); });
    };
    const tick = (): void => {
        if (!ports.waiting()) { looping = false; step = 0; stopWake?.(); stopWake = null; return; }
        cancelTimer = schedule(RECOVERY_STEPS_MS[Math.min(step, RECOVERY_STEPS_MS.length - 1)]!, () => {
            cancelTimer = null;
            step += 1;
            check();
        });
    };
    const begin = (): void => {
        looping = true;
        stopWake ??= ports.watchWake?.(() => nudge()) ?? null;
    };
    /** An agent was prepared: if it is waiting on Tynn, start asking. One loop however many agents. */
    const kick = (): void => {
        if (looping || !ports.waiting()) return;
        begin();
        tick();
    };
    /** Something changed (a window linked, the machine woke): ask now instead of at the next step. */
    const nudge = (): void => {
        if (checking || !ports.waiting()) return;
        cancelTimer?.();
        cancelTimer = null;
        if (!looping) begin();
        check();
    };

    return { recover, kick, nudge };
}
