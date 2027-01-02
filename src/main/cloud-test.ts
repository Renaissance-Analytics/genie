import { mkdirSync } from 'node:fs';
import { ClaudeDriver, type TurnOutcome } from '@particle-academy/prism-acp';
import type { AccountsActResult } from '../core/account-settings.js';
import { coverKey, maskKeys } from '../core/account-key.js';
import { withoutSignIn, type AccountRecord } from '../core/accounts.js';
import type { CliReading } from '../core/cli-readings.js';
import { failureWords } from '../core/provider-stops.js';
import { MODEL_FAMILIES, type CloudPlace, type CloudTestState } from '../core/cloud-accounts.js';
import { MODEL_META } from '../core/stream-event.js';
import { USAGE_END_MS, USAGE_PROBE_PROMPT } from './claude-usage-read.js';
import { cloudLaunchOptions } from './cloud-launch.js';

export type CloudTestResult = { readonly ok: true; readonly model: string | null } | {
    readonly ok: false; readonly reason: string;
    /** Its provider did not take the sign-in, or the key. */
    readonly refused?: true;
    /** Nobody was asked, and the account's row says why for as long as it is so: said here too, it would stay when that is over (Tynn #1452). */
    readonly onItsRow?: boolean;
};

export interface CloudTestOptions {
    readonly label: string;
    /** The account's cloud, or its API key (Tynn #1452): one of them. */
    readonly place?: CloudPlace | undefined;
    readonly key?: (() => string) | undefined;
    readonly configDir: string | null;
    /** An empty folder: nothing of a workspace is in reach. */
    readonly cwd: string;
    readonly launch: { readonly binary?: string; readonly binaryArgs?: readonly string[]; readonly parentEnv?: Readonly<Record<string, string | undefined>>; readonly allowEnv?: readonly string[] };
    readonly timeoutMs?: number;
    readonly reading?: CliReading;
}

/** Claude Code tries a refused request again by itself for a while. */
const TEST_MS = 2 * 60_000;
/** A turn that is cut off costs money until its process is gone: it gets no more than this to go by itself. */
const CUT_MS = 2_000;
/** How long whoever needs the account's folder waits for that process, at most. */
const GONE_MS = 15_000;
/** What a provider says is kept whole, but not without end. */
const MOST_CHARS = 4_000;
const bounded = (text: string): string => (text.length > MOST_CHARS ? `${text.slice(0, MOST_CHARS)}…` : text);
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));
/** The smallest model the account names, by its family; none named, Claude Code's own choice. Anthropic itself has them all. */
const smallest = (place: CloudPlace | undefined): string | undefined => [...MODEL_FAMILIES].reverse().find((family) => place === undefined || place.models?.[family] !== undefined);

/**
 * ONE SMALL PAID TURN ON A CLOUD ACCOUNT (Tynn #752), or on one with an API key (Tynn #1452), when the person asks: the one way to know that its names, its sign-in and its models
 * work together. A one-word question with no tools, no settings, no MCP and nothing kept. It never rejects: what went wrong is the answer.
 */
export function testCloudAccount(options: CloudTestOptions): Promise<CloudTestResult> {
    const { label, place, key, reading } = options;
    return new Promise((resolve) => {
        let settled = false, driver: ClaudeDriver | null = null, model: string | null = null, said = '';
        const finish = (result: CloudTestResult, graceMs = CUT_MS): void => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reading?.signal.removeEventListener('abort', cut);
            try { const left = driver?.stop({ graceMs }); if (left) reading?.gone(left); } catch { /* already gone */ }
            resolve(result);
        };
        const failed = (reason: string, refused = false): void => finish({ ok: false, reason: maskKeys(reason), ...(refused ? { refused: true as const } : {}) });
        const cut = (): void => failed('The test was ended for an update of Claude Code. Try again when that is done.');
        const timer = setTimeout(() => failed(`${label} did not answer in time.`), options.timeoutMs ?? TEST_MS);
        if (reading?.signal.aborted) return cut();
        reading?.signal.addEventListener('abort', cut);
        try {
            mkdirSync(options.cwd, { recursive: true });
            const launch = cloudLaunchOptions(place ?? 'console', options.launch), named = smallest(place), secret = key?.();
            if (place === undefined && (secret === undefined || options.configDir === null)) throw new Error(`there is no key for ${label}`);
            const cover = <E extends object>(events: E): E => (secret === undefined ? events : coverKey(secret, events));
            driver = new ClaudeDriver({
                ...launch,
                cwd: options.cwd, ...(secret === undefined ? { configDir: options.configDir } : { credentials: { mode: 'apiKey' as const, apiKey: secret, home: options.configDir! } }), strictMcpConfig: true, settingSources: [],
                ...(named === undefined ? {} : { model: named }),
                binaryArgs: [...(launch.binaryArgs ?? []), '--tools', '', '--max-turns', '1', '--no-session-persistence'],
            }, cover({
                onUpdate: (update: unknown) => {
                    const u = update as { _meta?: Record<string, unknown>; sessionUpdate?: unknown; content?: { text?: unknown } };
                    const used = u._meta?.[MODEL_META];
                    if (typeof used === 'string' && used !== '') model = used;
                    if (u.sessionUpdate === 'agent_message_chunk' && typeof u.content?.text === 'string') said = bounded(said + u.content.text);
                },
                onTurnEnd: (outcome: TurnOutcome) => {
                    if (!outcome.isError) { finish({ ok: true, model }, USAGE_END_MS); return; }
                    // The provider's own words when it gave any: a model it does not know is named there.
                    failed(`The test turn on ${label} failed: ${said.trim() || failureWords(outcome.failure?.reason || outcome.raw || 'no reason was given')}`, outcome.failure?.kind === 'auth');
                },
                onExit: () => failed('Claude Code ended before it answered.'),
                onProtocolError: (problem: string) => failed(`Claude Code could not be asked: ${problem}`),
            }));
            driver.start();
            driver.prompt(USAGE_PROBE_PROMPT);
        } catch (error) { failed(`Claude Code could not be asked: ${words(error)}`); }
    });
}

export interface CloudTestPorts {
    /** Its turn on Claude Code: not while that is being replaced. */
    readonly turn: (run: (reading: CliReading) => Promise<CloudTestResult>) => Promise<CloudTestResult>;
    readonly test: (account: AccountRecord, reading: CliReading) => Promise<CloudTestResult>;
    readonly changed: () => void;
    readonly now: () => number;
}

/** One turn asked for: what cuts it off, and when its process is gone. */
interface Turn { readonly id: string; readonly stop: AbortController; left: Promise<void> }

/** The tests asked for, and how the last one of each account went. One press is one turn. */
export class CloudTests {
    readonly #p: CloudTestPorts;
    readonly #turns = new Set<Turn>();
    readonly #states = new Map<string, CloudTestState>();
    constructor(ports: CloudTestPorts) { this.#p = ports; }

    run(account: AccountRecord): AccountsActResult {
        const { id } = account;
        if (!withoutSignIn(account)) return { ok: false, reason: 'Only an account on somebody\u2019s cloud, or one with an API key, is tested this way.' };
        if (this.#states.get(id)?.state === 'running') return { ok: true };
        const running: CloudTestState = { state: 'running' }, turn: Turn = { id, stop: new AbortController(), left: Promise.resolve() };
        this.#turns.add(turn);
        this.#states.set(id, running);
        this.#p.changed();
        void (async () => {
            let result: CloudTestResult;
            try { result = await this.#p.turn((reading) => this.#one(turn, account, reading)); } catch (error) { result = { ok: false, reason: words(error) }; }
            void turn.left.then(() => { this.#turns.delete(turn); });
            // Ended meanwhile, for its account goes or Genie quits.
            if (this.#states.get(id) !== running) return;
            if (!result.ok && result.onItsRow) this.#states.delete(id);
            else this.#states.set(id, result.ok ? { state: 'works', model: result.model, at: this.#p.now() } : { state: 'failed', reason: result.reason, at: this.#p.now() });
            this.#p.changed();
        })();
        return { ok: true };
    }

    /** Cut off by an update of Claude Code, or because its account goes. */
    async #one(turn: Turn, account: AccountRecord, reading: CliReading): Promise<CloudTestResult> {
        if (turn.stop.signal.aborted) return { ok: false, reason: 'The test was ended.' };
        const leaving: Promise<unknown>[] = [];
        const answer = this.#p.test(account, { signal: AbortSignal.any([reading.signal, turn.stop.signal]), gone: (left) => { leaving.push(left); reading.gone(left); } });
        turn.left = answer.then(() => undefined, () => undefined).then(() => Promise.allSettled(leaving)).then(() => undefined);
        return answer;
    }

    /** The turn on that account ended with its process, not only its answer dropped: it goes on costing, and holds the folder. False: it is still there. */
    end(accountId: string, withinMs = GONE_MS): Promise<boolean> { return this.#end((turn) => turn.id === accountId, withinMs); }
    /** Genie quits, which waits no longer for it than for a reading. */
    quit(withinMs = 10_000): Promise<boolean> { return this.#end(() => true, withinMs); }

    async #end(which: (turn: Turn) => boolean, withinMs: number): Promise<boolean> {
        const turns = [...this.#turns].filter(which);
        for (const { id, stop } of turns) { stop.abort(); if (this.#states.get(id)?.state === 'running') this.#states.delete(id); }
        if (turns.length > 0) this.#p.changed();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<boolean>((done) => { timer = setTimeout(() => done(false), withinMs); });
        try { return await Promise.race([Promise.all(turns.map((turn) => turn.left)).then(() => true), late]); } finally { clearTimeout(timer); }
    }

    states(): Readonly<Record<string, CloudTestState>> { return Object.fromEntries(this.#states); }
    async forget(accountId: string): Promise<void> { this.#states.delete(accountId); await this.end(accountId); }
}
