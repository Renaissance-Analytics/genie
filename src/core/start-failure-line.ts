/**
 * AN AGENT DID NOT START AND GENIE DOES NOT KNOW WHY (Tynn #1836). The person reads a fixed sentence, for the error's own text can hold a
 * key. So the log gets what cannot hold one: the step the start had got to, the kind of error, and the line of code it arose in. One line
 * per run, in lifecycle.log and so in a crash record. Nothing here may pass on a text an error brought with it.
 */

/** Where a start was. `connections`: the agent's MCP servers and sign-ins. `launch`: its program is started. `handshake`: its first answer is awaited. */
export type StartStep = 'begin' | 'trust' | 'connections' | 'settings' | 'plugins' | 'key' | 'driver' | 'launch' | 'handshake';

/** A class of error, by the shape of its name. */
const CLASS = /^[A-Z][A-Za-z]{0,48}$/;
/** A code of Node's or the system's, `ENOENT` or `ERR_INVALID_ARG_TYPE`. */
const CODE = /^(?:E[A-Z0-9]{2,19}|ERR_[A-Z_]{2,48})$/;
/** A frame of a stack: what was running, and its file, line and column. Only the file's own name is kept: its folder can name the person. */
const FRAME = /^ {4}at (?:(?:async |new )?([A-Za-z_$#.<>]{1,80}) (?:\[as [A-Za-z_$#.]{1,80}\] )?\()?(?:file:\/\/\/?)?(?:.*[\\/])?([A-Za-z][\w.-]{0,60}\.[cm]?[jt]s):(\d{1,7}):(\d{1,7})\)?$/;

const own = (value: unknown, key: string): unknown => { try { return (typeof value === 'object' || typeof value === 'function') && value !== null ? (value as Record<string, unknown>)[key] : undefined; } catch { return undefined; } };
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Its class and its code: `Error`, `TypeError/ECONNREFUSED`. The code of what caused it, where it has none. */
export function errorKind(error: unknown): string {
    if (!(error instanceof Error)) return 'not-an-error';
    // The class it was made with: `name` is a text anybody can set.
    const made = text(own(own(error, 'constructor'), 'name')), code = [error, own(error, 'cause')].map((e) => text(own(e, 'code'))).find((c) => CODE.test(c));
    return `${CLASS.test(made) ? made : 'Error'}${code === undefined ? '' : `/${code}`}`;
}

/** The first line of Genie's code, or a package's, in its stack: `prepare genie-host.js:120:7`. A line that stands in the error's text too is not taken for one. */
export function errorPlace(error: unknown): string {
    const said = text(own(error, 'message'));
    for (const line of text(own(error, 'stack')).split('\n')) {
        const frame = FRAME.exec(line.trimEnd());
        if (frame === null || said.includes(line.trim())) continue;
        return `${frame[1] === undefined ? '' : `${frame[1]} `}${frame[2]}:${frame[3]}:${frame[4]}`;
    }
    return 'unknown';
}

/** What a driver that only says a sentence leaves of it: the kind in its brackets ("failed to spawn Codex (ProcessTreeError)"). */
export function saidKind(failure: string | null, exit: { readonly code: number | null; readonly signal: string | null } | null): string {
    const named = /\(([A-Za-z_0-9]{1,50})\)\.?$/.exec(failure ?? '')?.[1];
    if (named !== undefined && (CODE.test(named) || /^[A-Za-z]{0,42}Error$/.test(named))) return named;
    return exit?.signal != null && /^SIG[A-Z0-9]{2,10}$/.test(exit.signal) ? exit.signal : typeof exit?.code === 'number' ? `exit-code-${exit.code}` : 'not-said';
}

export interface StartFault { readonly step: StartStep; readonly kind: string; readonly where: string }
export const startFault = (step: StartStep, error: unknown): StartFault => ({ step, kind: errorKind(error), where: errorPlace(error) });

/** The line in lifecycle.log. `run` is null when none had begun. */
export function startFaultLine(agentId: string, run: number | null, fault: StartFault): string {
    return `agent start owner=${agentId} run=${run ?? 'none'} failed step=${fault.step} kind=${fault.kind} where=${fault.where}`;
}
