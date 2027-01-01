/** How long a Stop may take before its row says that the agent still runs (Tynn #1771). Genie ends its programs itself after 3 s. */
export const NOT_STOPPED_MS = 6_000;
export const STILL_RUNS = 'It still runs. Press Stop to try again.';

const after = (ms: number): Promise<undefined> => new Promise((done) => { setTimeout(done, ms); });

/**
 * A STOP IS OVER WHEN THE AGENT IS (Tynn #1771), not when the computer has answered: its list says a moment later that the agent stopped,
 * and until then the row said Working again. The press ends by itself once the list says so (core/press-over.ts). What is still on the list
 * after a few seconds, answered or not, did not stop: that is said, and the same button tries again.
 */
export async function stopAndSee(ask: () => unknown): Promise<unknown> {
    const long = after(NOT_STOPPED_MS);
    const answer = await Promise.race([Promise.resolve(ask()), long]);
    if (answer !== null && typeof answer === 'object' && 'ok' in answer && answer.ok === false) return answer;
    await long;
    return { ok: false, reason: STILL_RUNS };
}
