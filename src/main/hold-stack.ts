import { appendFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';

/**
 * WHAT GENIE-HOST WAS AT WHILE ITS LOOP WAS HELD (Tynn #1629). The host's log said that the loop had been held, and for how
 * long, never by what: a hold of 17 s in ordinary work could not be traced to anything.
 *
 * The profiler of `stall-profile.ts` samples all the time and its own start has held a thread for seconds, so the host does
 * without it. This looks from a second thread instead, and asks the first one NOTHING until it is held: the loop counts up a
 * number in shared memory with every beat of its watchdog; the thread reads that number, and only when it has stood still for
 * {@link HELD_MS} does it ask, once, for the stack of what is running. Asked again when the hold is twice as long, and so on.
 *
 * - It counts its OWN ticks, not the clock: a computer that slept stops both threads, and is no hold.
 * - It writes the line itself. The host cannot while it is held, and one ended for hanging would never have.
 * - Function names and file:line only, never a value.
 * - At most {@link LINES_AN_HOUR} lines an hour: past that it asks nothing either, and the first line of the next hour says how many holds went unread.
 * - It never keeps the host: its thread ends with the host's first one, also in the middle of an answer. Node waits at its end for
 *   whoever is still connected as a debugger, and this thread is one while it asks; so the host's end tells it to let go first.
 * - A stack is read where the engine can stop: between two steps of a program. Work inside Node or the system (a program waited
 *   for, a very large JSON) is read when it returns; `answered_after_ms` says how long that took.
 */
export const HELD_MS = 5_000;
export const TICK_MS = 500;
export const LINES_AN_HOUR = 20;
const HOUR_MS = 3_600_000;
const FRAMES = 12;
/** The host's end waits this long at most for the thread to let go; it takes a few milliseconds. */
const LETS_GO_MS = 250;
/** What the two threads share: the beats; whether the thread is connected; whether the host ends. */
const BEATS = 0, CONNECTED = 1, ENDS = 2;

/** The thread's source as text, for the reason `files-watch-worker.ts` gives: the bundler rewrites a function's own text. */
export const HOLD_WORKER_SOURCE = [
    "const { workerData, parentPort } = require('node:worker_threads');",
    "const { appendFileSync } = require('node:fs');",
    'const { count, file, heldMs, tickMs, frames, most, hourMs } = workerData;',
    'let seen = Atomics.load(count, 0), still = 0, next = heldMs, asking = false, session = null, off = false, hour = performance.now(), written = 0, unread = 0;',
    "const write = (line) => { try { appendFileSync(file, new Date().toISOString() + ' host ' + line.replace(/[\\r\\n]+/g, ' ').slice(0, 1500) + '\\n'); } catch { /* the hold itself is logged by the host */ } };",
    "const EXPRESSION = '(() => { const was = Error.stackTraceLimit; Error.stackTraceLimit = 40; const text = String(new Error().stack); Error.stackTraceLimit = was; return text; })()';",
    'const read = (text) => {',
    '    const out = [];',
    "    for (const line of String(text).split('\\n').slice(1)) {",
    '        const at = /^\\s*at (?:(.*) \\()?(.*?)(?::(\\d+):\\d+)?\\)?$/.exec(line);',
    // What asked for the stack is on top of it, and is not the work.
    "        if (!at || (at[2] === '<anonymous>' && at[3] !== undefined)) continue;",
    // A function can be named by a value (`{ [value]() {} }`): only a plain name is written.
    "        const name = !at[1] ? '(anonymous)' : /^[\\w$.<>#]+(?: [\\w$.<>#]+){0,2}(?: \\[as [\\w$.#]+\\])?$/.test(at[1]) && at[1].length <= 80 ? at[1] : '(a name not written)';",
    "        const where = at[2] === '<anonymous>' ? '' : at[2].split(/[\\\\/]/).pop().replace(/[^\\w$.:-]/g, '').slice(0, 60);",
    "        out.push(where === '' ? name : name + ' ' + where + (at[3] === undefined ? '' : ':' + at[3]));",
    '        if (out.length === frames) break;',
    '    }',
    '    return out;',
    '};',
    `const end = () => { asking = false; try { session?.disconnect(); } catch { /* gone */ } session = null; Atomics.store(count, ${CONNECTED}, 0); Atomics.notify(count, ${CONNECTED}); };`,
    "parentPort.on('message', end);",
    'const ask = () => {',
    '    const ms = still, from = performance.now();',
    "    const never = (error) => { off = true; end(); write('stall main stack not available: ' + String(error?.message ?? error)); };",
    // Said before it is looked at, as the host says that it ends before it looks here: one of the two sees the other.
    `    asking = true; Atomics.store(count, ${CONNECTED}, 1);`,
    `    if (Atomics.load(count, ${ENDS}) !== 0) { end(); return; }`,
    '    try {',
    "        const { Session } = require('node:inspector');",
    '        session = new Session(); session.connectToMainThread();',
    "        session.post('Runtime.evaluate', { expression: EXPRESSION, returnByValue: true }, (error, answer) => {",
    '            if (!asking) return;',
    '            if (error) { never(error); return; }',
    '            const took = Math.round(performance.now() - from), stack = read(answer?.result?.value);',
    '            end();',
    "            const late = took >= tickMs ? ' answered_after_ms=' + took : '';",
    "            write('stall main stack ms=' + ms + late + ' top=' + (stack[0] ?? '?') + ' stack=' + (stack.join(' < ') || '(work inside Node or the system: nothing to read)'));",
    '        });',
    '    } catch (error) { never(error); }',
    '};',
    'setInterval(() => {',
    '    const now = Atomics.load(count, 0);',
    '    if (now !== seen) { seen = now; still = 0; next = heldMs; return; }',
    '    still += tickMs;',
    '    if (off || asking || still < next) return;',
    '    next = still * 2;',
    '    if (performance.now() - hour >= hourMs) { hour = performance.now(); written = 0; }',
    '    if (written >= most) { unread += 1; return; }',
    '    written += 1;',
    "    if (unread > 0) { write('stall main stack: ' + unread + ' more in the hour before were not read, ' + most + ' an hour are'); unread = 0; }",
    '    ask();',
    '}, tickMs);',
].join('\n');

export interface HoldStack {
    /** The loop goes on: called with every beat of the watchdog. */
    beat(): void;
    stop(): void;
}

/** Never throws: without the second thread the host runs as before, and the log says so once. */
export function watchHolds({ file, heldMs = HELD_MS, tickMs = TICK_MS, most = LINES_AN_HOUR, hourMs = HOUR_MS }: { readonly file: string; readonly heldMs?: number; readonly tickMs?: number; readonly most?: number; readonly hourMs?: number }): HoldStack {
    const count = new Int32Array(new SharedArrayBuffer(12));
    const off = (error: unknown): void => {
        const why = error instanceof Error ? error.message.replace(/[\r\n]+/g, ' ') : 'its thread did not start';
        try { appendFileSync(file, `${new Date().toISOString()} host stall main stack not available: ${why}\n`); } catch { /* no log to say it in */ }
    };
    let worker: Worker | null = null;
    try {
        worker = new Worker(HOLD_WORKER_SOURCE, { eval: true, workerData: { count, file, heldMs, tickMs, frames: FRAMES, most, hourMs } });
        worker.on('error', off);
        worker.unref();
    } catch (error) { off(error); }
    const ends = (): void => {
        Atomics.store(count, ENDS, 1);
        if (worker === null || Atomics.load(count, CONNECTED) === 0) return;
        worker.postMessage('ends');
        Atomics.wait(count, CONNECTED, 1, LETS_GO_MS);
    };
    process.once('exit', ends);
    return {
        beat() { Atomics.add(count, BEATS, 1); },
        stop() { process.removeListener('exit', ends); ends(); void worker?.terminate(); worker = null; },
    };
}
