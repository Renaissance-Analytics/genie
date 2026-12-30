import { FOLDER_WORDS } from '../core/cli-readings.js';
import type { AgentId, AgentRecord } from '../core/identity.js';
import { OS_WORKSPACE } from '../core/os-agent.js';
import type { StartRefused } from '../core/start-refused.js';
import type { StartHow } from './session-host.js';

/**
 * EVERY SESSION STARTS THROUGH HERE (Tynn #1277), so a setting changed on another machine is in force at the agent's next session
 * and not the one after: what Tynn has is looked at first, for a moment (`beforeStart` has its own end), and the session starts on
 * the agent's record as it is then. An agent that already runs is not looked at. Whatever becomes of the question, the session starts.
 *
 * ONE START AT A TIME FOR EACH AGENT. Whoever asks during that moment joins the start that waits: the newest wish holds, a new
 * conversation stays one, and all of them are answered together, in the order they asked, so their messages keep that order. A stop
 * ends it, unless a start is asked for again before the moment is over.
 *
 * NOR BESIDE A LOOK AT ITS ACCOUNT (Tynn #1378): the start waits until that has left. Refused, it came by itself a moment later, but
 * whoever asked was told that it did not start, an agent cut mid-turn was not told to carry on, and a new conversation was the old one.
 */
export interface AgentStartPorts {
    start(record: AgentRecord, cwd: string, how?: StartHow): { ok: true } | StartRefused;
    running(id: AgentId): boolean;
    find(id: string): AgentRecord | null;
    beforeStart(id: string): Promise<void>;
    stopping(): boolean;
    /** Genie looks at the account it starts on: settles once that has left, or was waited for long enough. `null`: nothing is in the way. */
    folder?(record: AgentRecord): Promise<void> | null;
    /** Why this agent may not start any more, though it could when it was asked for: its workspace was put to sleep. */
    refusal?(record: AgentRecord): string | null;
    /** It is not started after all, and `start` was not asked: nothing is to bring it back by itself (Tynn #1542). */
    refused?(id: AgentId): void;
    /** `starting` changed: its page is told. */
    changed?(id: AgentId): void;
}
type Answer = { ok: true } | StartRefused;
export type AgentStart = (record: AgentRecord, cwd: string, how?: StartHow) => Promise<Answer>;
/** What its page says of an agent meanwhile. */
export const ASKING_FIRST = 'Genie looks for this agent’s newest settings in Tynn, for a few seconds at most.';
export const stoppedFirst = (name: string): string => `${name} was stopped before it started.`;
export const takenOverFirst = (name: string): string => `${name} was taken over before it started.`;

type Agents = readonly { readonly id: string; readonly workspaceId: string }[];
/** Up, or about to be: each holds a place under its workspace's limit. The agent asked for does not stand in its own way. */
export const placesTaken = (agents: Agents, record: { readonly id: string; readonly workspaceId: string }, running: (id: AgentId) => boolean, starting: (id: string) => boolean): number =>
    agents.filter((a) => a.workspaceId === record.workspaceId && (running(a.id as AgentId) || (a.id !== record.id && starting(a.id)))).length;
/** Its session, for the list of who comes back after a shutdown: one about to start was asked for too, and nobody stopped it. */
export const orAboutToStart = <T>(probe: (id: AgentId) => T | null, starting: (id: string) => boolean) => (id: AgentId): T | { readonly running: false; readonly turnState: 'idle' } | null =>
    probe(id) ?? (starting(id) ? { running: false, turnState: 'idle' } : null);

interface Waiting { record: AgentRecord; cwd: string; how: StartHow | undefined; anew: boolean; words: string; readonly was: AgentRecord | null; ended: ((name: string) => string) | null; answer: Promise<Answer> }

export interface AgentStarts {
    readonly start: AgentStart;
    /** It is about to start, and waits for something first. */
    starting(id: string): boolean;
    /** What it waits for, for its page; `null`: it is not about to start. */
    words(id: string): string | null;
    /** The start that waits is ended; false = none does. `why`: what whoever asked for it is told. */
    stop(id: string, why?: (name: string) => string): boolean;
    stopAll(): void;
}

export function agentStart(ports: AgentStartPorts): AgentStarts {
    const waiting = new Map<string, Waiting>();
    const starting = (id: string): boolean => waiting.get(id)?.ended === null;
    const start: AgentStart = (record, cwd, how) => {
        // Genie's own agent has nothing in Tynn to ask for.
        if (ports.running(record.id) || (record.workspaceId === OS_WORKSPACE && !waiting.has(record.id) && (ports.folder?.(record) ?? null) === null)) return (async () => ports.start(record, cwd, how))();
        const held = waiting.get(record.id), was = held ? held.was : ports.find(record.id);
        // A start asked for with no conversation, of an agent that has one, is a new conversation.
        const anew = record.threadId === null && was !== null && was.threadId !== null;
        if (held) {
            const again = held.ended !== null;
            Object.assign(held, { record, cwd, how: held.how && how ? { ...held.how, ...how } : how ?? held.how, anew: held.anew || anew, ended: null });
            if (again) ports.changed?.(record.id);
            return held.answer;
        }
        const mine: Waiting = { record, cwd, how, anew, words: record.workspaceId === OS_WORKSPACE ? FOLDER_WORDS : ASKING_FIRST, was, ended: null, answer: Promise.resolve({ ok: true }) };
        waiting.set(record.id, mine);
        mine.answer = asked(mine).finally(() => { waiting.delete(record.id); ports.changed?.(record.id); });
        ports.changed?.(record.id);
        return mine.answer;
    };
    const asked = async (w: Waiting): Promise<Answer> => {
        const id = w.record.id;
        if (w.record.workspaceId !== OS_WORKSPACE) try { await ports.beforeStart(id); } catch { /* It starts with what is here. */ }
        // Asked again after each wait: another account may be the active one by then.
        for (let left; w.ended === null && !ports.stopping() && (left = ports.folder?.(ports.find(id) ?? w.record) ?? null) !== null;) {
            if (w.words !== FOLDER_WORDS) { w.words = FOLDER_WORDS; ports.changed?.(id); }
            await left;
        }
        const { record, cwd, how } = w, now = ports.find(id), name = now?.name ?? record.name;
        const no = (reason: string): Answer => { ports.refused?.(id); return { ok: false, reason }; };
        // Taken off this computer, stopped, or Genie began to close, while Tynn was asked.
        if (w.was !== null && now === null) return no(`${name} is no longer open on this computer.`);
        if (w.ended !== null) return no(w.ended(name));
        if (ports.stopping()) return { ok: false, reason: 'Genie is shutting down; new agent sessions wait for restart.' };
        const refused = ports.refusal?.(now ?? record) ?? null;
        if (refused !== null) return no(refused);
        if (now === null) return ports.start(record, cwd, how);
        // Another provider has a conversation of its own; else the caller's is the newest known.
        return ports.start({ ...now, threadId: w.anew ? null : now.provider === record.provider ? record.threadId : now.threadId }, cwd, how);
    };
    const stop = (id: string, why: (name: string) => string = stoppedFirst): boolean => {
        const held = waiting.get(id);
        if (!held || held.ended !== null) return false;
        held.ended = why;
        ports.changed?.(id as AgentId);
        return true;
    };
    return { start, starting, words: (id) => (starting(id) ? waiting.get(id)!.words : null), stop, stopAll: () => { for (const id of [...waiting.keys()]) stop(id); } };
}
