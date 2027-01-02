import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ClaudeDriver, CodexDriver } from '@particle-academy/prism-acp';
import { coverKey } from '../core/account-key.js';
import { paysThrough, type AccountRecord } from '../core/accounts.js';
import type { CliReading } from '../core/cli-readings.js';
import { CodexTooOld, codexServerNames, reviewPrompt, reviewRefusal, REVIEW_TOOLS, whoCanReview } from '../core/compliance/review-rules.js';
import type { AgentRecord } from '../core/identity.js';
import { failureWords } from '../core/provider-stops.js';
import { processTreesOf } from '../core/leftover-providers.js';
import { mcpReportsFromMeta } from '../core/mcp-missing.js';
import type { SessionDriver, SessionDriverFactory } from '../core/session.js';
import { USAGE_END_MS } from './claude-usage-read.js';
import { cloudLaunchOptions } from './cloud-launch.js';
import { codexReviewLaunch, codexReviewReady, TOOLS_OFF } from './codex-review.js';
import { systemSweepIoAsync, type SweepIoAsync } from './leftover-sweep.js';
import { userHome } from './paths.js';
import { claudeDriverAccountOptions, codexTrustOptions, driverEvents, gracefulEndFor, onCloud, providerBinary, providerLaunchOptions, providerStartProblem } from './session-host.js';
import { writeJsonAtomic } from './store.js';

/**
 * THE SESSION A REVIEW IS DONE IN (Tynn #514): Genie's own, for one run, in the workspace of the agent that asked, with that
 * agent's provider and account. It can only read, whatever a file in the workspace says to it, because of how it is launched:
 *
 * - Claude Code (measured with the real CLI on Linux and Windows): only Read, Grep and Glob exist in it, and nobody is asked for
 *   more (`dontAsk`), which also refuses reading outside the folder; no settings file, so no hook, rule or plugin; no MCP server.
 * - Codex, on Linux only: measured there with the real CLI, and nowhere else, so on Windows and macOS there is none
 *   (`reviewRefusal`). It is under a permission profile of its own, which reads the workspace alone and has no network, looked at
 *   before each start (codex-review.ts, Tynn #1461); nobody is asked for more; no MCP server of the person's or the project's; the
 *   project's own instructions are not loaded.
 *
 * Genie gives it no MCP server either: its tools write. A session that comes up with a server all the same is ended.
 * It is no agent (no record, no thread, no row), is never resumed, and ends with its run: at the run's end, on a failure, when a
 * step takes too long, when the person stops it, when its CLI is replaced, and with Genie. For a Genie that was killed, each
 * session's id is in a file and on its command line, and the next start ends whatever still runs with it.
 *
 * IT LEAVES AS A READING OF AN ACCOUNT DOES (Tynn #1378, claude-usage-read.ts): Claude Code may be renewing the account's sign-in. So its
 * turn is cancelled, its input is closed, and it is ended by force only when it is still there after a minute. The run is over at
 * once: nobody waits for that. Codex is not known to end by itself, so it is ended at once.
 */

/** How long one step may take. */
export const REVIEW_STEP_MS = 20 * 60_000;
const MAX_REPLY = 1_000_000;

export interface ReviewExtras { readonly account?: AccountRecord | undefined; /** The key of an account that works with one (Tynn #1452). */ readonly accountKey?: (() => string) | undefined; readonly serversOff?: readonly string[] }

/** The real launch, by provider. `id` is on its command line, for `sweep`. */
export function reviewDriverFor(record: Pick<AgentRecord, 'provider' | 'model'>, cwd: string, id: string, extras: ReviewExtras = {}): SessionDriverFactory {
    const problem = providerStartProblem(record.provider);
    if (problem !== null) throw new Error(problem);
    const { binaryArgs = [], ...launch } = providerLaunchOptions(providerBinary(record.provider), {}, { execPath: process.execPath, electron: Boolean(process.versions.electron) });
    const chosen = onCloud(record, extras.account).model, model = chosen ? { model: chosen } : {};
    if (record.provider === 'claude') {
        const key = extras.account?.method === 'key' ? extras.accountKey?.() : undefined;
        return ({ events }) => new ClaudeDriver({
            cwd, ...model, ...cloudLaunchOptions(paysThrough(extras.account), launch), ...claudeDriverAccountOptions(extras.account, process.env, key),
            permissionMode: 'dontAsk', settingSources: [], strictMcpConfig: true,
            binaryArgs: [...binaryArgs, '--tools', REVIEW_TOOLS.join(','), '--no-session-persistence', '--session-id', id],
        }, key === undefined ? driverEvents(events) : coverKey(key, driverEvents(events)));
    }
    if (record.provider !== 'codex') throw new Error('There is no review with this provider.');
    // No `sandbox`: it would take the profile away.
    return ({ events }) => new CodexDriver({
        cwd, ...model, ...codexReviewLaunch(id, extras.account),
        approvalPolicy: 'never', disabledMcpServers: [...new Set(extras.serversOff ?? [])],
        // The project's own words for agents: its AGENTS.md, its skills, and the instructions its config can hold.
        config: { ...codexTrustOptions({} as never).config, developer_instructions: reviewPrompt('codex', 'Each message is one.'), ...TOOLS_OFF, notify: [] },
    }, driverEvents(events));
}

/** The session of a review, ready to start. With Codex the launch is looked at first, and it rejects, saying why and who can, when it is not held. */
export async function reviewSessionFor(record: Pick<AgentRecord, 'provider' | 'model'>, cwd: string, id: string, account: AccountRecord | undefined, others: readonly Pick<AgentRecord, 'name' | 'provider'>[], accountKey?: () => string, log?: (line: string) => void): Promise<SessionDriverFactory> {
    if (record.provider !== 'codex') return reviewDriverFor(record, cwd, id, { account, accountKey });
    const problem = providerStartProblem(record.provider);
    if (problem !== null) throw new Error(problem);
    const known = await codexServersOf(cwd, account?.configDir);
    const seen = await codexReviewReady(codexReviewLaunch(id, account), cwd, id, undefined, log).catch((error: Error) => { throw new (error instanceof CodexTooOld ? CodexTooOld : Error)(`${error.message} ${whoCanReview(others)}`); });
    return reviewDriverFor(record, cwd, id, { account, serversOff: [...known, ...seen] });
}

/** Every MCP server a Codex session in that folder would start: the person's, and those of each project folder above it. */
export async function codexServersOf(cwd: string, home: string = process.env['CODEX_HOME'] || join(userHome(), '.codex')): Promise<string[]> {
    const files = [join(home, 'config.toml')];
    for (let dir = cwd; ; dir = dirname(dir)) { files.push(join(dir, '.codex', 'config.toml')); if (dirname(dir) === dir) break; }
    const names = await Promise.all(files.map(async (file) => codexServerNames(await readFile(file, 'utf8').catch(() => ''))));
    return [...new Set(names.flat())];
}

export interface ReviewSessionsPorts {
    readonly agent: (id: string) => AgentRecord | null;
    readonly agentsIn: (workspaceId: string) => readonly AgentRecord[];
    readonly folder: (workspaceId: string) => string | null;
    /** The workspace is trusted now. Asked again before each step. */
    readonly trusted: (workspaceId: string) => boolean;
    /** Why nothing starts on that provider just now, or null. */
    readonly blocked?: (provider: string) => string | null;
    readonly driver: (record: AgentRecord, cwd: string, id: string) => SessionDriverFactory | Promise<SessionDriverFactory>;
    /** Runs of a provider's CLI that an update of it waits for, and ends (core/cli-readings.ts). */
    readonly run?: <T>(provider: string, read: (reading: CliReading) => Promise<T>) => Promise<T>;
    /** The ids of the sessions under way; null keeps none. */
    readonly file: string | null;
    readonly platform?: string;
    readonly stepMs?: number;
    readonly processes?: SweepIoAsync;
    readonly log?: (line: string) => void;
}

interface Turn { text: string; readonly done: (text: string) => void; readonly failed: (error: Error) => void }
interface Going {
    readonly id: string;
    readonly provider: string;
    driver: SessionDriver | null;
    /** Why it is over, once it is. */
    over: Error | null;
    turn: Turn | null;
    /** What waits for its end. */
    readonly onOver: Set<(error: Error) => void>;
    /** Its processes have left. */
    left: Promise<unknown> | null;
}

export class ReviewSessions {
    readonly #ports: ReviewSessionsPorts;
    /** One in a workspace. */
    readonly #going = new Map<string, Going>();
    /** Ids of sessions whose review is over and that have not left yet. */
    #kept: string[] = [];
    #writing: Promise<unknown> = Promise.resolve();
    #swept: Promise<void> | null = null;

    constructor(ports: ReviewSessionsPorts) { this.#ports = ports; }

    /** Why this agent gets no review here, or null. */
    refusal(agentId: string): string | null {
        const record = this.#ports.agent(agentId);
        if (record === null) return 'Genie does not know the agent that asked.';
        return reviewRefusal(record.provider, this.#ports.platform ?? process.platform, this.#ports.agentsIn(record.workspaceId).filter((a) => a.id !== agentId)) ?? this.#ports.blocked?.(record.provider) ?? null;
    }

    /** Starts the run's session. It rejects, saying why, when there is none; `signal` ends it as `end` does. */
    async open(workspaceId: string, agentId: string, signal?: AbortSignal): Promise<void> {
        const record = this.#ports.agent(agentId), folder = this.#ports.folder(workspaceId), refusal = this.refusal(agentId);
        if (record === null || refusal !== null) throw new Error(refusal ?? 'Genie does not know the agent that asked.');
        if (folder === null || record.workspaceId !== workspaceId) throw new Error('That agent is not of this workspace.');
        if (this.#going.has(workspaceId)) throw new Error('A review is under way in this workspace already.');
        const going: Going = { id: randomUUID(), provider: record.provider, driver: null, over: null, turn: null, onOver: new Set(), left: null };
        this.#going.set(workspaceId, going);
        try { await this.#begin(going, record, folder, signal); } catch (error) { await this.end(workspaceId); throw error; }
    }

    async #begin(going: Going, record: AgentRecord, folder: string, signal: AbortSignal | undefined): Promise<void> {
        const stop = (): void => this.#over(going, 'The run was stopped.');
        if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
        going.onOver.add(() => signal?.removeEventListener('abort', stop));
        const over = new Promise<never>((_, reject) => { this.#whenOver(going, reject); });
        over.catch(() => undefined);
        await Promise.race([over, this.sweep()]);
        // On disk before it runs: a Genie killed right after finds it again.
        await Promise.race([over, this.#save()]);
        const run = this.#ports.run ?? ((_provider, read) => read({ signal: new AbortController().signal, gone: () => undefined }));
        await Promise.race([over, new Promise<void>((started, failed) => {
            run(record.provider, async (reading) => {
                if (going.over !== null) return;
                const replaced = (): void => this.#over(going, 'Genie is updating its CLI.');
                reading.signal.addEventListener('abort', replaced, { once: true });
                try {
                    const factory = await this.#ports.driver(record, folder, going.id);
                    if (going.over !== null) return;
                    going.driver = factory({ cwd: folder, events: this.#events(going) });
                    going.driver.start();
                    started();
                    await new Promise<void>((done) => { this.#whenOver(going, () => done()); });
                } finally {
                    reading.signal.removeEventListener('abort', replaced);
                    if (going.left) reading.gone(going.left);
                }
            }).catch((error: unknown) => { const e = error instanceof Error ? error : new Error(String(error)); this.#over(going, e); failed(e); });
        })]);
    }

    /** One step, asked of the run's session. Its answer is what it said last, after everything it read. */
    async ask(workspaceId: string, step: string): Promise<string> {
        const going = this.#going.get(workspaceId);
        if (!going) throw new Error('The review has no session.');
        if (going.over === null && !this.#ports.trusted(workspaceId)) this.#over(going, 'This workspace is not trusted any more.');
        if (going.over !== null) throw going.over;
        if (going.turn !== null || going.driver === null) throw new Error('The review is at another step.');
        const ms = this.#ports.stepMs ?? REVIEW_STEP_MS;
        const timer = setTimeout(() => this.#over(going, `A step took longer than ${Math.round(ms / 60_000)} minutes.`), ms);
        try {
            return await new Promise<string>((done, failed) => {
                going.turn = { text: '', done, failed };
                try { going.driver!.prompt(reviewPrompt(going.provider, step)); } catch (error) { failed(error instanceof Error ? error : new Error(String(error))); }
            });
        } finally { clearTimeout(timer); going.turn = null; }
    }

    /** Ends the run's session, if it has one. Its processes leave after that: until they have, its id stays on disk for the next start. */
    async end(workspaceId: string): Promise<void> {
        const going = this.#going.get(workspaceId);
        if (!going) return;
        this.#over(going, 'The review ended.');
        this.#going.delete(workspaceId);
        if (going.left !== null) {
            this.#kept.push(going.id);
            going.left.then(() => { this.#kept = this.#kept.filter((id) => id !== going.id); return this.#save().catch(() => undefined); },
                () => { this.#ports.log?.(`review session ${going.id}: could not be ended; the next start looks for it`); });
        }
        await this.#save().catch(() => undefined);
    }

    /** Genie stops: every session is told to end before this returns. */
    endAll(): Promise<void> {
        for (const going of this.#going.values()) this.#over(going, 'Genie is stopping.');
        return Promise.all([...this.#going.keys()].map((id) => this.end(id))).then(() => undefined);
    }

    /** ONCE, BEFORE THE FIRST: what a Genie that was killed left running. */
    sweep(): Promise<void> {
        return (this.#swept ??= (async () => {
            const { file } = this.#ports, io = this.#ports.processes ?? systemSweepIoAsync;
            if (file === null) return;
            try { const kept: unknown = JSON.parse(await readFile(file, 'utf8')); this.#kept = Array.isArray(kept) ? kept.filter((v): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v)) : []; } catch { return; }
            const ids = this.#kept;
            if (ids.length === 0) return;
            try {
                const pids = processTreesOf(await io.list(), (r) => ids.some((id) => r.cmd.includes(id)), process.pid);
                await Promise.all(pids.map((pid) => io.end(pid)));
                this.#kept = [];
                if (pids.length > 0) this.#ports.log?.(`review sessions: ended ${pids.length} process(es) of a Genie that is gone (${pids.join(', ')})`);
            } catch (error) { this.#ports.log?.(`review sessions: could not look for leftovers: ${error instanceof Error ? error.message : String(error)}`); this.#swept = null; }
        })());
    }

    #events(going: Going): Parameters<SessionDriverFactory>[0]['events'] {
        return {
            onUpdate: (update) => {
                const servers = mcpReportsFromMeta((update['_meta'] ?? {}) as Record<string, unknown>)?.filter((s) => s.status !== 'disabled') ?? [];
                if (servers.length > 0) { this.#over(going, `Its session came up with an MCP server (${servers.map((s) => s.name).join(', ')}), so it could do more than read.`, true); return; }
                if (going.turn === null) return;
                const content = update['content'] as { text?: unknown } | undefined;
                // What it says before a call is about the call.
                if (update['sessionUpdate'] === 'tool_call') going.turn.text = '';
                else if (update['sessionUpdate'] === 'agent_message_chunk' && typeof content?.text === 'string') going.turn.text += content.text;
                if (going.turn.text.length > MAX_REPLY) this.#over(going, 'Its answer is too long.');
            },
            // Nobody gives it more than it has.
            onRequestPermission: async () => ({ outcome: 'cancelled' }),
            onTurnEnd: (outcome) => {
                const { turn } = going;
                if (turn === null) return;
                if (outcome.isError || outcome.stopReason !== 'end_turn') this.#over(going, `Its session failed: ${failureWords(outcome.failure?.reason ?? outcome.raw ?? outcome.stopReason ?? 'it gave no reason')}.`);
                else turn.done(turn.text.trim());
            },
            onProtocolError: (problem, detail) => { if (detail?.recoverable !== true) this.#over(going, `Its session failed: ${problem}`); },
            onExit: () => this.#over(going, 'Its session ended by itself.'),
        };
    }

    #whenOver(going: Going, tell: (error: Error) => void): void { if (going.over !== null) tell(going.over); else going.onOver.add(tell); }

    /** It is over, now: its process is told to leave here, whoever still waits for it. `atOnce`: it could do harm. The first reason stays. */
    #over(going: Going, reason: string | Error, atOnce = false): void {
        if (going.over !== null) return;
        // An error is kept as it is: what kind it is says what mends it.
        const error = going.over = reason instanceof Error ? reason : new Error(reason);
        const { driver } = going;
        if (driver !== null) {
            const graceMs = !atOnce && gracefulEndFor(going.provider) ? USAGE_END_MS : 0;
            // Cancelled first: it asks nothing more, and costs nothing more. One that cannot be is ended all the same.
            if (graceMs > 0) void (async () => { await driver.cancel?.(); })().catch(() => undefined);
            try { going.left = driver.stop ? driver.stop({ graceMs }) : (driver.kill('SIGKILL'), Promise.resolve()); } catch (e) { going.left = Promise.reject(e); }
            going.left.catch(() => undefined);
        }
        going.turn?.failed(error);
        for (const tell of [...going.onOver]) tell(error);
        going.onOver.clear();
    }

    #save(): Promise<void> {
        const { file } = this.#ports;
        const mine = this.#writing.then(async () => { if (file !== null) await writeJsonAtomic(file, [...this.#kept, ...[...this.#going.values()].map((g) => g.id)]); });
        this.#writing = mine.catch(() => undefined);
        return mine;
    }
}
