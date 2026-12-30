import type { SessionStore } from '@particle-academy/prism-harness';
import type { AgentId } from './identity.js';
import { threadStoreLog } from './thread-store.js';

/**
 * A CHAT'S FILE HAS ITS RUNS ONE AFTER THE OTHER (Tynn #1575). A run that is started right after another was stopped has its first rows to
 * write while the one before still has its last ones, and the file's lock lets either go first. So a run writes nothing before the run
 * before it has written everything, however that one ended.
 *
 * A WRITE THAT NEVER ENDS holds the next run's rows for {@link RUN_BEFORE_MS}, not for good. A message sent to the agent now does not wait for it.
 * What waited for the new run does (`SessionHost.deliverOwed`), as it is read from the file: 30 s at most. Then the words to carry on go to the
 * agent without it, and the chat says that a message which waited may not have been sent; the next Restart sends it. After {@link RUN_BEFORE_MS}
 * the rows go to the file, and that is written in the log. If the old write still has the file's lock they are kept, and the chat says that it is
 * not being saved (core/unsaved-chat.ts), as with any file that cannot be written.
 */
export const RUN_BEFORE_MS = 60_000;

/** One run of an agent. `lastRow`: resolves when its last row is written, or kept to be written later; never rejects. */
export interface ChatRun { lastRow(): Promise<void> }
/** Held weakly: a run that is over is kept by nobody for this, and one that still has something to write is kept by that. */
const newest = new WeakMap<SessionStore, Map<AgentId, WeakRef<ChatRun>>>();

/**
 * Node's own timers, taken as this file is loaded: a test that stops the time (vitest's fake timers put others in `globalThis`) stops no chat
 * file with it. None of them keeps a process alive: a Genie that stops waits for its rows (`SessionHost.drained`), not for this.
 */
const { setTimeout, clearTimeout } = globalThis;
/** Resolves with `true` once that is over, or with `false` after `ms`. */
export function atMost(ms: number, what: Promise<unknown>): Promise<boolean> {
    return new Promise((done) => {
        const timer = setTimeout(() => { done(false); }, ms), over = (): void => { clearTimeout(timer); done(true); };
        timer.unref();
        what.then(over, over);
    });
}

/** This run is the agent's newest in that store from now on. What its first write waits for; `null`: no run was before it. */
export function afterRunBefore(store: SessionStore, agentId: AgentId, run: ChatRun, waitMs = RUN_BEFORE_MS): Promise<void> | null {
    let runs = newest.get(store);
    if (!runs) newest.set(store, runs = new Map());
    const before = runs.get(agentId)?.deref();
    runs.set(agentId, new WeakRef(run));
    if (before === undefined) return null;
    return atMost(waitMs, before.lastRow()).then((written) => {
        if (!written) threadStoreLog(`chat rows of the run before not written in ${waitMs} ms agent=${agentId}, so the new run writes`);
    });
}
