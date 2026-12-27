import { mkdirSync } from 'node:fs';
import { ClaudeDriver } from '@particle-academy/prism-acp';
import { RATE_LIMIT_META, headroomFromMeta, type Headroom } from '../core/headroom.js';
import { USAGE_FAILURE, UsageReadError, usageFailureCode } from '../core/usage-failure.js';

/** What it asks: one word back, so the turn costs as little as a turn can. */
export const USAGE_PROBE_PROMPT = 'Reply with the single word OK.';
const DEFAULT_TIMEOUT_MS = 60_000;
/** How long Claude Code gets to end by itself, its input closed, before it is ended (Tynn #1378). */
export const USAGE_END_MS = 60_000;

export interface ClaudeUsageReadOptions {
    /** The account's folder (CLAUDE_CONFIG_DIR), or `null` for Claude Code's own default home. */
    readonly configDir: string | null;
    /** An empty folder of the probe's own: nothing of a workspace is in reach, and no project's history gains a session. */
    readonly cwd: string;
    readonly binary?: string;
    readonly binaryArgs?: readonly string[];
    readonly parentEnv?: Readonly<Record<string, string | undefined>>;
    readonly allowEnv?: readonly string[];
    readonly timeoutMs?: number;
    /** Somebody waits for it to leave: its CLI is about to be replaced (Tynn #1163), or an agent starts in that folder. Its input is closed, and it answers if it still can. */
    readonly signal?: AbortSignal;
    /** Told what settles once the process and all it started have left: the answer comes before that. */
    readonly gone?: (left: Promise<unknown>) => void;
    readonly endMs?: number;
    /** Told once it has left: whether by itself, and how long after its input was closed. */
    readonly left?: (how: { readonly byItself: boolean; readonly ms: number }) => void;
}

/**
 * READ A CLAUDE ACCOUNT'S USAGE WITH NO AGENT (Tynn #1084). Claude Code reports an account's limits only in a turn (its
 * `rate_limit_event`, which prism-acp hands on as the rate-limit `_meta` every agent reading already comes from), and
 * prism-acp 0.48.0's ClaudeDriver has no turn-free read. So this is one tiny turn in THAT account's folder:
 *  - the account's own default model (Genie names no model, Tynn #608: there is no list to pick a cheaper one from without
 *    naming it), one turn, a one-word prompt;
 *  - no tools (`--tools ""`), no MCP (strict, with none), no user/project settings (so no hooks or plugins);
 *  - nothing kept in the session history (`--no-session-persistence`), run from an empty folder of its own;
 *  - it is not an agent: no record, no ledger, no row anywhere.
 * Genie reads no credential: Claude Code signs the request with the account's own login, as it does for any agent. It
 * resolves with the first reading the turn reports, and rejects, saying why, when the turn reports none, the CLI ends, or it
 * does not answer in time.
 *
 * IT IS NEVER CUT OFF (Tynn #1378). Claude Code may be renewing the account's sign-in, and one renewed and not saved is lost: the
 * account is signed out. So whatever ends the reading only closes the CLI's input, which ends it once it is done; it is ended by
 * force only when it is still there after a minute. The answer does not wait for that.
 *
 * A rejection is a UsageReadError (Tynn #789): its code is the provider's own reason when the turn failed with one (e.g.
 * `oauth_org_not_allowed`), else Genie's own; its message is the raw detail.
 *
 * prism-acp's `nativeTools: 'none'` is not used: it is measured against one exact CLI version (2.1.311) and refuses any other.
 */
export function readClaudeUsage(options: ClaudeUsageReadOptions): Promise<Headroom> {
    mkdirSync(options.cwd, { recursive: true });
    return new Promise<Headroom>((resolve, reject) => {
        let settled = false;
        let driver: ClaudeDriver | null = null;
        // What the turn did say, for a failure's words: a notice's text, or why a frame was not mapped.
        const said: string[] = [];
        const finish = (outcome: { room: Headroom } | { code: string; error: string }) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            options.signal?.removeEventListener('abort', stopped);
            leave();
            if ('room' in outcome) resolve(outcome.room); else reject(new UsageReadError(outcome.code, outcome.error));
        };
        let leaving = false;
        /** Its input closed, so that it ends by itself; `stop` settles when nothing of it is left. */
        const leave = () => {
            if (leaving || !driver) return;
            leaving = true;
            const at = Date.now();
            try {
                const left = driver.stop({ graceMs: options.endMs ?? USAGE_END_MS });
                left.then((how) => {
                    options.left?.({ byItself: how.graceful, ms: Date.now() - at });
                    // It says itself that it ended, after its last words; this is for one that does not.
                    setTimeout(() => finish({ code: USAGE_FAILURE.ended, error: 'Claude Code ended before it reported this account\'s usage' }), 1_000);
                }, () => {});
                options.gone?.(left);
            } catch { /* already gone */ }
        };
        const timer = setTimeout(() => finish({ code: USAGE_FAILURE.timeout, error: 'Claude Code did not answer in time' }), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
        const stopped = () => leave();
        if (options.signal?.aborted) return finish({ code: USAGE_FAILURE.ended, error: 'This reading was ended before it began' });
        options.signal?.addEventListener('abort', stopped);
        try {
            driver = new ClaudeDriver({
                cwd: options.cwd,
                configDir: options.configDir,
                strictMcpConfig: true,
                settingSources: [],
                ...(options.binary !== undefined ? { binary: options.binary } : {}),
                binaryArgs: [...(options.binaryArgs ?? []), '--tools', '', '--max-turns', '1', '--no-session-persistence'],
                ...(options.parentEnv !== undefined ? { parentEnv: options.parentEnv } : {}),
                ...(options.allowEnv !== undefined ? { allowEnv: options.allowEnv } : {}),
            }, {
                onUpdate: (update) => {
                    const u = update as Record<string, unknown>;
                    const meta = u['_meta'];
                    const notice = u['notice'];
                    if (typeof notice === 'object' && notice !== null && typeof (notice as Record<string, unknown>)['message'] === 'string') said.push(String((notice as Record<string, unknown>)['message']).slice(0, 160));
                    const unmapped = typeof meta === 'object' && meta !== null ? (meta as Record<string, unknown>)['particle.academy/unmapped_frame'] : undefined;
                    if (typeof unmapped === 'object' && unmapped !== null && typeof (unmapped as Record<string, unknown>)['reason'] === 'string') said.push(String((unmapped as Record<string, unknown>)['reason']).slice(0, 160));
                    if (typeof meta !== 'object' || meta === null || !(RATE_LIMIT_META in meta)) return;
                    const room = headroomFromMeta((meta as Record<string, unknown>)[RATE_LIMIT_META]);
                    if (room) finish({ room });
                },
                // The reading comes before the turn's result; a turn that ends without one reported none.
                onTurnEnd: (outcome) => {
                    const why = outcome.isError ? ` (the turn failed${outcome.failure ? `: ${JSON.stringify(outcome.failure).slice(0, 200)}` : ''})` : said.length > 0 ? ` (it said: ${said.join(' | ')})` : '';
                    // The provider's own reason is the code when the turn failed with one; a failure naming none, or a clean turn
                    // with no report, is Genie's own: it was ended, when Genie asked it to leave.
                    const code = outcome.isError ? (outcome.failure?.reason || (leaving ? USAGE_FAILURE.ended : USAGE_FAILURE.unknown)) : USAGE_FAILURE.noReading;
                    setTimeout(() => finish({ code, error: `Claude Code reported no usage for this account${why}` }), 0);
                },
                onExit: () => { setTimeout(() => finish({ code: USAGE_FAILURE.ended, error: 'Claude Code ended before it reported this account\'s usage' }), 0); },
                onProtocolError: (problem) => finish({ code: USAGE_FAILURE.cannotAsk, error: `Claude Code could not be asked: ${problem}` }),
            });
            driver.start();
            driver.prompt(USAGE_PROBE_PROMPT);
        } catch (error) {
            finish({ code: USAGE_FAILURE.cannotAsk, error: `Claude Code could not be asked: ${error instanceof Error ? error.message : String(error)}` });
        }
    });
}

/** A reason code of the provider's, for a log: nothing that could be a name, an address or a secret. */
const reasonOf = (code: string): string => (/^[a-z_-]{1,48}$/.test(code) ? code : USAGE_FAILURE.unknown);

/** {@link readClaudeUsage}, with a line in the log when Claude Code refused, or had to be ended: the account's id in Genie and nothing else of it. */
export async function readClaudeUsageLogged(accountId: string, options: ClaudeUsageReadOptions, log: (line: string) => void): Promise<Headroom> {
    let answered = false, failed: string | null = null, how: { readonly byItself: boolean; readonly ms: number } | null = null;
    /** Once it both answered and left, in whichever order. */
    const say = (): void => {
        if (!answered || how === null || (failed === null && how.byItself)) return;
        log(`account usage: ${accountId}: ${failed === null ? '' : `not read (${reasonOf(failed)}); `}Claude Code ${how.byItself ? 'ended by itself' : 'had to be ended'} after ${(how.ms / 1000).toFixed(1)} s`);
    };
    try {
        return await readClaudeUsage({ ...options, left: (h) => { how = h; options.left?.(h); say(); } });
    } catch (error) {
        failed = usageFailureCode(error);
        throw error;
    } finally { answered = true; say(); }
}
