/**
 * A TOOL SERVER THAT SAYS "TOO MANY REQUESTS" (Tynn #1483): how long it said to wait, and the words for an agent that waits for its tools.
 * The provider tells Genie only that the server failed (prism-acp 0.48.0), so Genie asks the server itself (main/mcp-server-waits.ts).
 */

/** With no time given. */
export const REFUSED_WAIT_MS = 60_000;
/** The shortest, whatever the server says; each refusal after the first, with no other answer between, doubles it. */
export const REFUSED_WAIT_MIN_MS = 10_000;
/** The longest wait a server is taken at its word for. */
export const REFUSED_WAIT_MAX_MS = 3_600_000;
/** On top of the wait, at random, so that many computers and agents do not come back in the same second. */
export const REFUSED_SPREAD_MS = 5_000;
/** Between two agents that come back to one address. */
export const REFUSED_GAP_MS = 3_000;
/** At Genie's own start: the longest one agent is held for a server that is full. It may not even need that server. */
export const HOLD_MAX_MS = 2 * 60_000;
/** From the moment the server answers: how long an agent in a turn goes on without its tools before it is restarted between two steps. */
export const TOOLS_BACK_BOUND_MS = 5 * 60_000;

/** What a 429 says: its `Retry-After` header (seconds or a date), else `retry_after` in its answer, else a minute. `refusals`: how many in a row, this one with them. */
export function refusedWaitMs(header: string | null, body: string, nowMs: number, refusals: number): number {
    const capped = (ms: number): number => Math.min(Math.max(REFUSED_WAIT_MIN_MS * 2 ** (refusals - 1), Math.ceil(ms)), REFUSED_WAIT_MAX_MS);
    const h = header?.trim() ?? '';
    if (/^[0-9]+([.][0-9]+)?$/.test(h)) return capped(Number(h) * 1_000);
    const date = h === '' ? NaN : Date.parse(h);
    if (Number.isFinite(date)) return capped(date - nowMs);
    try {
        const said: unknown = JSON.parse(body);
        const after = typeof said === 'object' && said !== null ? (said as Record<string, unknown>)['retry_after'] : undefined;
        if (typeof after === 'number' && Number.isFinite(after) && after >= 0) return capped(after * 1_000);
    } catch { /* not JSON: no time given */ }
    return capped(REFUSED_WAIT_MS);
}

/** The next full minute, so that it is never named before it is asked again. */
const clock = (ms: number): string => { const d = new Date(Math.ceil(ms / 60_000) * 60_000), two = (n: number): string => String(n).padStart(2, '0'); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
/** When it is restarted: a turn is not cut for it at once. */
export const whenBack = (inTurn: boolean): string => (inTurn ? ', after this turn, or in 5 minutes between two steps' : '');

export const refusedWords = (name: string, untilMs: number, inTurn: boolean): string =>
    `The tools of ${name} are not there yet: too many requests. Genie connects again at ${clock(untilMs)}${whenBack(inTurn)}.`;
/** In the place of the line before it, once they are. */
export const toolsBackWords = (names: readonly string[]): string => `The tools of ${names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`} are there again.`;
export const reconnectWords = (said: string, attempt: number, attempts: number, inTurn: boolean): string =>
    `This session came up without ${said}. Genie restarts it on the same conversation to reconnect${inTurn ? whenBack(true) : ' now'} (attempt ${attempt} of ${attempts}).`;
