import { join } from 'node:path';
import { commandWord, exactPin } from '../core/php-versions.js';
import { genHost, laravelServeCommand, serveCaddyfile, type DevServer, type ServeSpec } from '../core/serve-config.js';
import type { SupervisorApi } from './process-supervisor.js';
import { SITE_READY_CEILING_MS } from './port-probe.js';

/**
 * HOSTED `.gen` SITES (§6.6) — the manager.
 *
 * A site is a NAME, a repo and a serve spec. Genie allocates loopback ports, starts the right
 * processes under the supervisor and publishes `<name>.gen → 127.0.0.1:<port>` for the front
 * door. The three modes (see `core/serve-config.ts`):
 *
 * - **proxy**: the repo's own dev server with `{port}` substituted, or `hostPort` for a server
 *   the user already runs (no process of ours — state `external`).
 * - **static**: Genie's bundled Caddy against a Caddyfile Genie wrote under the config dir.
 * - **php**: a `php-cgi` FastCGI worker first, then Caddy; two ports, two processes, torn down
 *   together.
 *
 * **Agents never write a web-server config.** When the bundled Caddy is not available the site is
 * refused with the fix named; nothing falls back to an inline `printf > nginx.conf`.
 *
 * Site state is DERIVED from the supervisor's view of the main process, never cached: a dead
 * dev server shows the site as not running the moment the supervisor knows. A live one is `starting` until its port
 * answers, and only then `running` and routed (parity audit #9, Genie 1's readiness wait — `probeReady` below).
 */

export type SiteServe =
    | { readonly mode: 'proxy' }
    | { readonly mode: 'static'; readonly root: string; readonly spa: boolean }
    /** `version`: the PHP the site is pinned to (Genie 1's `hostServe.version`); absent = the php-cgi on PATH. */
    | { readonly mode: 'php'; readonly root: string; readonly version?: string };

/** Which php-cgi a php site's worker runs: the command to start it with, or why it cannot start (main/php-versions.ts). */
export type PhpCgiResolution = { readonly ok: true; readonly command: string } | { readonly ok: false; readonly reason: string };

export interface CreateSiteInput {
    readonly name: string;
    readonly workspaceId: string;
    readonly repoPath: string;
    readonly serve: SiteServe;
    /** proxy: the dev server to run (`{port}` substituted). */
    readonly devServer?: DevServer;
    /** proxy: a server the user already runs; no process is started. */
    readonly hostPort?: number;
    /**
     * The site's OWN env (its declared port variables), on top of the workspace's service env — which is never captured
     * here: it is read at every start ({@link SiteManagerDeps.serviceEnv}), so a site declared before its engine sees it.
     */
    readonly env?: Readonly<Record<string, string>>;
}

/**
 * `unservable`: a site a workspace DECLARES (its project.json) that Genie 2 cannot serve — listed with
 * the reason in `problem`, never started, never routed. Never silently dropped.
 */
export type SiteState = 'running' | 'starting' | 'restarting' | 'stopped' | 'exited' | 'failed' | 'external' | 'unservable';

/**
 * Where a `starting` site is (genie#1393): `answering` is its first answer window (SITE_READY_TIMEOUT_MS); `slow` is past
 * it, with Genie still asking. Slow is progress, never a failure: a site answers late under load (a boot that starts every
 * site at once), and the moment it does it is running and routed.
 */
export type SiteStep = 'answering' | 'slow';

export interface SiteInfo {
    readonly id: string;
    readonly name: string;
    readonly host: string;
    readonly workspaceId: string;
    readonly repoPath: string;
    /** `null` for an unservable site: there is nothing Genie 2 would serve. */
    readonly serve: SiteServe | null;
    /** The loopback port it is served on; `null` until it has been started once. */
    readonly port: number | null;
    readonly state: SiteState;
    /** Supervisor process ids, main first. Empty for an external site and one never started. */
    readonly processIds: readonly string[];
    /**
     * Why it is not served, in words that are TRUE of its process (genie#1393): an unservable site's reason, the refusal its
     * last start met, its dev server's exit or the supervisor giving up on it, or (its process running) no answer within
     * the ceiling. `null` otherwise.
     */
    readonly problem: string | null;
    /** Present only while `starting`: which part of the start it is in. */
    readonly step?: SiteStep;
    /**
     * Present while it has not run on this machine: what a Start would run, and where. It stays down, and only the person
     * lifts this (envelope-sites-host.ts). `changed`: it did run here, and what it runs has changed since.
     */
    readonly firstStart?: SiteFirstStart;
}

export interface SiteFirstStart {
    readonly runs: string;
    readonly folder: string;
    readonly changed: boolean;
}

export interface UnservableSiteInput {
    readonly workspaceId: string;
    readonly name: string;
    /** The `.gen` name the declaration asks for, as written. */
    readonly host: string;
    readonly repoPath: string;
    readonly reason: string;
    /** Distinguishes two unservable declarations in one workspace (the envelope's key for it). */
    readonly key: string;
}

export interface SiteManagerDeps {
    readonly supervisor: SupervisorApi;
    readonly allocatePort: () => number;
    /** The bundled Caddy, or `null` when this install has none. */
    readonly caddyBin: string | null;
    readonly configDir: string;
    readonly writeConfig: (path: string, content: string) => void;
    /**
     * What every php-cgi worker is given on top of the pty host's environment — Genie's CA ini directory
     * (`PHP_INI_SCAN_DIR`) once Check and repair has written one (toolchain-ops.ts). Read at each start, so a repair
     * reaches the next site started without a relaunch. The site's own env wins over it.
     */
    readonly phpWorkerEnv?: () => Readonly<Record<string, string>>;
    /** How many php-cgi workers a PHP site runs; absent = PHP_WORKERS. */
    readonly phpWorkers?: number;
    /**
     * The php-cgi for a site's pin (T4): unpinned → the one on PATH; pinned → that Genie-managed version's binary, or the
     * reason it cannot start. Read at each start, so a version installed or removed is seen by the next one. Absent = no
     * managed PHP in this Genie: an unpinned site runs `php-cgi`, a pinned one is refused — never served on another PHP.
     */
    readonly resolvePhpCgi?: (pin: string | undefined) => PhpCgiResolution;
    /** Called right before a php site's workers start (never by a lookup): a pinned version's ini brought current. */
    readonly preparePhpCgi?: (pin: string | undefined) => void;
    /** Whether the php-cgi on that port answers FastCGI (port-probe.ts). Absent = yes, at once (a test's manager). */
    readonly phpWorkerAnswers?: (port: number) => Promise<boolean>;
    /**
     * The workspace's service env NOW (its engines' DB_*, REDIS_URL…), read at every start and by
     * {@link SiteManager.serviceEnvChanged}. Never captured at declare time: a site declared before its engine existed
     * kept no DB_PORT through every restart (moic, 2026-10-15). Absent = none. The site's own env wins over it.
     */
    readonly serviceEnv?: (workspaceId: string) => Readonly<Record<string, string>>;
    /**
     * WAIT FOR THE PORT (parity audit #9; Genie 1 `main/dev-server/site-manager.ts:1005-1013`): after a start, the site
     * is `starting` until this answers true for its port, then `running` — and only then routed. False (one probe's budget
     * spent) is NOT a failure (genie#1393): the site reads `starting`/`slow` and is asked again with backoff, `failed` only
     * past `readyCeilingMs`, and an answer at any point makes it running. `behindCaddy`: a static or php site, whose own Caddy
     * answers 502 until the site behind it is up (main/port-probe.ts `siteAnswers`). Absent = no wait: running as soon as
     * the process is (a test's manager; Genie's own is wired in compose.ts).
     */
    readonly probeReady?: (port: number, options: { behindCaddy: boolean }) => Promise<boolean>;
    /**
     * How long, with no answer, before a site whose process runs reads `failed` (genie#1393); absent =
     * SITE_READY_CEILING_MS. Genie keeps asking past it, and a later answer still makes it running.
     */
    readonly readyCeilingMs?: number;
    /** The wait between probes (backoff); absent = a real timer that does not hold Genie open. Injected by tests. */
    readonly sleep?: (ms: number) => Promise<void>;
    /** The clock the ceiling is measured on; absent = Date.now. */
    readonly now?: () => number;
    /**
     * THE SITE'S OWN APP CREDENTIAL (genie#1345): `GENIE_INBOX_URL` / `GENIE_INBOX_TOKEN`, minted for THIS site, so its
     * server can report to an agent of its workspace. Read at every start and compared like the service env (a rotate or a
     * revoke restarts the site). Laid over everything else: a site's declared env cannot replace the token Genie handed it.
     * Never part of `serviceEnv` — that env reaches every agent session, terminal and `.env`. Absent = none.
     */
    readonly appEnv?: (site: { readonly kind: 'site'; readonly id: string; readonly name: string; readonly workspaceId: string }) => Readonly<Record<string, string>>;
}

interface SiteRecord {
    readonly input: CreateSiteInput | null;
    readonly unservable: UnservableSiteInput | null;
    readonly id: string;
    readonly host: string;
    port: number | null;
    processIds: readonly string[];
    external: boolean;
    stopped: boolean;
    problem: string | null;
    /** The env its processes were last started with (canonical JSON) — what an engine change is compared against. */
    startedEnv?: string;
    firstStart?: SiteFirstStart;
    /** A running PHP site's worker: what an engine change restarts ALONE, on the same port (Tynn #756). */
    phpWorker?: { readonly command: string; readonly fcgiPorts: readonly number[] };
    /**
     * Its port's answer since the last start (parity audit #9, genie#1393): `waiting` (first window) and `slow` read
     * `starting`; `silent` (past the ceiling, process running) reads `failed`; `answered` is running.
     */
    readiness?: 'waiting' | 'slow' | 'answered' | 'silent';
    /** When the start the readiness belongs to was made (deps.now). */
    startedAt?: number;
    /** Bumped by every start and stop: an answer for an earlier start is ignored. */
    generation?: number;
}

/** An env as one comparable string: keys sorted, so the same variables in another order are the same env. */
function canonicalEnv(env: Readonly<Record<string, string>>): string {
    return JSON.stringify(Object.keys(env).sort().map((k) => [k, env[k]]));
}

/**
 * WHAT EVERY PHP WORKER RUNS WITH (Genie 1 #664/#665, measured there on the real binary). `php-cgi` in FastCGI mode
 * exits ON ITS OWN after PHP_FCGI_MAX_REQUESTS requests, 500 by default, with status 0, and refuses the next: every
 * PHP site went 502 within minutes of an agent testing it. 0 = no limit. Genie's worker is one `php-cgi -b` with no
 * parent to replace it, so it must not count requests at all.
 */
export const PHP_WORKER_ENV: Readonly<Record<string, string>> = { PHP_FCGI_MAX_REQUESTS: '0' };

/**
 * HOW MANY php-cgi WORKERS A PHP SITE RUNS (genie#1043; moic, 2026-10-21: 4 parallel fetches served one after another,
 * a cold page's ~35 API calls ~1.1 s apart). php-cgi answers one request at a time and ignores PHP_FCGI_CHILDREN on
 * Windows, so concurrency is several processes; the site's Caddy sends each request to the least busy one.
 */
export const PHP_WORKERS = 4;

/** The supervisor ids of a site's PHP workers: `<site>-fcgi` (the first, as it always was), then `<site>-fcgi-2` …. */
export function phpWorkerIds(siteId: string, count: number): string[] {
    return Array.from({ length: count }, (_, i) => (i === 0 ? `${siteId}-fcgi` : `${siteId}-fcgi-${i + 1}`));
}

/** The first wait between readiness probes after a miss, doubling to READY_RETRY_MAX_MS (genie#1393). */
const READY_RETRY_FIRST_MS = 1_000;
const READY_RETRY_MAX_MS = 30_000;

/** Moving a PHP worker to another patch (Tynn #1237): a busy one gets half a minute, the old one five seconds to go, the new one fifteen to answer. */
const WORKER_LOOK_MS = 100;
const WORKER_IDLE_MS = 30_000;
const WORKER_GONE_MS = 5_000;
const WORKER_START_MS = 15_000;

/** A wait that never holds Genie open at quit. */
function realSleep(ms: number): Promise<void> {
    return new Promise((resolve) => { setTimeout(resolve, ms).unref?.(); });
}

export class SiteManager {
    readonly #deps: SiteManagerDeps;
    readonly #sites = new Map<string, SiteRecord>();
    readonly #listeners = new Set<() => void>();

    constructor(deps: SiteManagerDeps) {
        this.#deps = deps;
    }

    /** Declare AND start: a refused start registers nothing. */
    create(input: CreateSiteInput): SiteInfo {
        const record = this.#newRecord(input);
        this.#start(record);
        this.#sites.set(record.id, record);
        this.#changed();
        return this.#info(record);
    }

    /**
     * Know a site WITHOUT starting it — a workspace's declared site that is disabled, asleep, or stopped by
     * the person. Listed as `stopped` until {@link start}. The name is still checked: two sites never share one.
     */
    declare(input: CreateSiteInput): SiteInfo {
        const record = this.#newRecord(input);
        this.#sites.set(record.id, record);
        this.#changed();
        return this.#info(record);
    }

    /** List a declared site Genie 2 cannot serve, with the reason. It is never started and never routed. */
    declareUnservable(input: UnservableSiteInput): SiteInfo {
        const id = `site_${input.workspaceId}_${input.key}`.replace(/[^A-Za-z0-9_-]/g, '_');
        const record: SiteRecord = { input: null, unservable: input, id, host: input.host, port: null, processIds: [], external: false, stopped: true, problem: input.reason };
        this.#sites.set(id, record);
        this.#changed();
        return this.#info(record);
    }

    /** Mark a known site as waiting for the person's first start here, or (`null`) lift that. */
    setFirstStart(id: string, firstStart: SiteFirstStart | null): void {
        const record = this.#sites.get(id);
        if (!record) return;
        if (firstStart === null) delete record.firstStart;
        else record.firstStart = firstStart;
        this.#changed();
    }

    #refuseFirstStart(record: SiteRecord): void {
        if (record.firstStart === undefined) return;
        const why = record.firstStart.changed ? 'what it runs has changed since it last ran on this machine' : 'it has not run on this machine yet';
        throw new Error(`${record.host} was not started: ${why}, so the person starts it from Hosting. It would run: ${record.firstStart.runs}`);
    }

    /**
     * Start a known site that is not running. Throws the reason when it cannot — an unservable site, no
     * bundled Caddy — and keeps that reason on the site (`problem`), so the listing says why it is down.
     */
    start(id: string): SiteInfo {
        const record = this.#sites.get(id);
        if (!record) throw new Error(`no site ${id}`);
        // Its reason stays the problem shown; the refusal names it.
        if (record.unservable) throw new Error(`${record.host} cannot be served by Genie 2: ${record.unservable.reason}`);
        this.#refuseFirstStart(record);
        const info = this.#info(record);
        if (info.state === 'running' || info.state === 'starting' || info.state === 'restarting' || info.state === 'external') return info;
        try {
            // A site whose port never answered still has its processes: stopped first, so the start is a clean one on
            // fresh ports, never a second dev server beside the first (the supervisor keeps a running id as it is).
            if (record.readiness === 'silent') this.#stopProcesses(record);
            this.#start(record);
        } catch (error) {
            record.problem = error instanceof Error ? error.message : String(error);
            this.#changed();
            throw error;
        }
        this.#changed();
        return this.#info(record);
    }

    /**
     * Restart a site by hand: its processes stop and it is STARTED AGAIN the way Start starts it — the Caddyfile written
     * anew and the php worker's env read anew (a Check and repair reaches it), on freshly allocated ports — and a site
     * that was down comes up. Its name, and so its hosts line and certificate, do not change. Throws the reason for a
     * site Genie 2 cannot serve and for an external one (a server you run yourself has no process of Genie's to restart).
     */
    restart(id: string, options: { join?: boolean } = {}): SiteInfo {
        const record = this.#sites.get(id);
        if (!record) throw new Error(`no site ${id}`);
        if (record.unservable) throw new Error(`${record.host} cannot be served by Genie 2: ${record.unservable.reason}`);
        this.#refuseFirstStart(record);
        if (record.input?.hostPort !== undefined) throw new Error(`${record.host} is a server you run yourself on port ${record.input.hostPort}; Genie has no process of its own to restart for it`);
        // A SECOND CLICK JOINS THE FIRST (genie#1393): a start still in its first answer window IS the restart just asked
        // for, and starting again would throw the half-booted one away. Past that window (slow), Retry is a deliberate
        // restart and goes through. `join` is the person's and an agent's Restart; a toolchain update's restart is not.
        if (options.join === true && record.readiness === 'waiting' && this.#info(record).state === 'starting') return this.#info(record);
        try {
            this.#stopProcesses(record);
            this.#start(record);
        } catch (error) {
            record.problem = error instanceof Error ? error.message : String(error);
            this.#changed();
            throw error;
        }
        this.#changed();
        return this.#info(record);
    }

    /**
     * The php-cgi a php site pinned to `pin` would start — THE rule a start applies, read now — or the reason it would be
     * refused. hosting-actions.ts asks it before a pin is saved, so an Add or an agent's update is refused with the
     * start's own reason before anything is written or anyone is asked.
     */
    phpCgiFor(pin: string | undefined): PhpCgiResolution {
        if (this.#deps.resolvePhpCgi) return this.#deps.resolvePhpCgi(pin);
        return pin === undefined || pin === '' ? { ok: true, command: 'php-cgi' } : { ok: false, reason: `this site is pinned to PHP ${pin}, and this Genie has no managed PHP versions to run it on` };
    }

    /**
     * MOVE A RUNNING SITE'S PHP to exactly version `to`, while it serves (Tynn #1237): one worker at a time, on its own port, so the
     * site's Caddy, its port and its route stay and the other workers answer meanwhile (serve-config.ts retries the dial). Each
     * new worker has to answer before the next one is touched. One that does not: all of them are put back on `back`, and
     * the version is at fault. A worker still busy with a request after half a minute is left alone: the site's own reason.
     * A site that is not running PHP, or is stopped or started again meanwhile, has nothing to move.
     */
    async movePhp(id: string, to: string, back: string): Promise<{ ok: true } | { ok: false; fault: 'version' | 'site'; reason: string }> {
        const record = this.#sites.get(id);
        if (!record?.input || !record.phpWorker || record.stopped) return { ok: true };
        const cgi = this.phpCgiFor(exactPin(to));
        if (!cgi.ok) return { ok: false, fault: 'version', reason: cgi.reason };
        if (record.phpWorker.command === cgi.command) return { ok: true };
        this.#deps.preparePhpCgi?.(exactPin(to));
        const { fcgiPorts } = record.phpWorker;
        const generation = record.generation;
        const current = () => record.generation === generation && !record.stopped && this.#sites.get(id) === record;
        for (let i = 0; i < fcgiPorts.length; i += 1) {
            const free = await this.#workerSays(fcgiPorts[i]!, true, WORKER_IDLE_MS);
            if (!current()) return { ok: true };
            if (!free) return { ok: false, fault: 'site', reason: 'it is busy with a request' };
            const answered = await this.#swapWorker(record, i, cgi.command, current);
            if (!current()) return { ok: true };
            if (answered) continue;
            const old = this.phpCgiFor(exactPin(back));
            for (let j = i; old.ok && j >= 0 && current(); j -= 1) await this.#swapWorker(record, j, old.command, current);
            return { ok: false, fault: 'version', reason: `its PHP ${to} did not answer` };
        }
        record.phpWorker = { command: cgi.command, fcgiPorts };
        return { ok: true };
    }

    /** One worker ended and started on `command`, on the same port; whether the new one answers. */
    async #swapWorker(record: SiteRecord, i: number, command: string, current: () => boolean): Promise<boolean> {
        const worker = record.phpWorker!;
        const port = worker.fcgiPorts[i]!;
        this.#deps.supervisor.stop(phpWorkerIds(record.id, worker.fcgiPorts.length)[i]!);
        // The one that ends may answer for a moment longer: what answers next has to be the new one.
        if (this.#deps.phpWorkerAnswers) await this.#workerSays(port, false, WORKER_GONE_MS);
        if (!current()) return false;
        const merged = this.#envOf(record.id, record.input!);
        this.#startPhpWorkers(record, command, Object.keys(merged).length > 0 ? merged : undefined, i);
        return this.#workerSays(port, true, WORKER_START_MS);
    }

    async #workerSays(port: number, answer: boolean, withinMs: number): Promise<boolean> {
        const ask = this.#deps.phpWorkerAnswers;
        if (!ask) return true;
        const until = this.#now() + withinMs;
        for (let look = 1; ; look += 1) {
            if ((await ask(port).catch(() => false)) === answer) return true;
            // Counted as well as timed: one look takes up to a second and a half where nothing listens.
            if (look * WORKER_LOOK_MS >= withinMs || this.#now() >= until) return false;
            await (this.#deps.sleep ?? realSleep)(WORKER_LOOK_MS);
        }
    }

    /** What the site was declared with — the Edit form's starting values. `null` for an unknown or unservable site. */
    spec(id: string): CreateSiteInput | null {
        return this.#sites.get(id)?.input ?? null;
    }

    /**
     * Is `name` free for site `exceptId` (an Edit keeps its own name)? Throws the same refusal {@link create} would, so a
     * caller can check BEFORE it writes anything.
     */
    assertNameFree(name: string, exceptId: string | null): string {
        const host = genHost(name);
        for (const s of this.#sites.values()) {
            if (s.id !== exceptId && s.host === host) throw new Error(`${host} is already a site (${s.id}); two sites cannot share a name`);
        }
        return host;
    }

    /**
     * An EDITED site: the old one stops and is forgotten, the new declaration takes its place — under its new name (and
     * so its new id) when the name changed — and starts when `start` is true. ONE change event. The name is checked
     * before anything stops: a refused name leaves the old site exactly as it was. A start that is refused keeps the
     * site listed with the reason, the way {@link start} does, and is thrown.
     */
    replace(id: string, input: CreateSiteInput, options: { start: boolean }): SiteInfo {
        const old = this.#sites.get(id);
        if (!old) throw new Error(`no site ${id}`);
        this.assertNameFree(input.name, id);
        for (const procId of old.processIds) this.#deps.supervisor.forget(procId);
        this.#sites.delete(id);
        const record = this.#newRecord(input);
        this.#sites.set(record.id, record);
        if (options.start) {
            try {
                this.#start(record);
            } catch (error) {
                record.problem = error instanceof Error ? error.message : String(error);
                this.#changed();
                throw error;
            }
        }
        this.#changed();
        return this.#info(record);
    }

    #newRecord(input: CreateSiteInput): SiteRecord {
        // One or more labels (`tynn.gen`, Genie 1's `web.acme.gen`); the id is the name, so a one-label site's is unchanged.
        const host = this.assertNameFree(input.name, null);
        const id = `site_${host.slice(0, -'.gen'.length)}`;
        return { input, unservable: null, id, host, port: null, processIds: [], external: false, stopped: true, problem: null };
    }

    /** A site's env NOW: the workspace's service env, its own declared env over it, and its own app credential last. */
    #envOf(siteId: string, input: CreateSiteInput): Record<string, string> {
        return {
            ...(this.#deps.serviceEnv?.(input.workspaceId) ?? {}),
            ...(input.env ?? {}),
            ...(this.#deps.appEnv?.({ kind: 'site', id: siteId, name: input.name, workspaceId: input.workspaceId }) ?? {}),
        };
    }

    /** Allocate the ports and start the processes; on a refusal nothing has been started and the record is unchanged. */
    #start(record: SiteRecord): void {
        const input = record.input;
        if (input === null) throw new Error(`${record.host} cannot be served by Genie 2: ${record.problem ?? 'no serve spec'}`);
        const { id, host } = record;
        const proc = (procId: string, name: string, command: string, env: Readonly<Record<string, string>> | undefined, restart: 'on-failure' | 'always' = 'on-failure') =>
            this.#deps.supervisor.start({ id: procId, workspaceId: input.workspaceId, name, command, cwd: input.repoPath, restart, ...(env ? { env } : {}) });
        const merged = this.#envOf(record.id, input);
        const baseEnv = Object.keys(merged).length > 0 ? merged : undefined;
        const startedEnv = canonicalEnv(merged);
        delete record.phpWorker; // set again below for a PHP site only

        if (input.serve.mode === 'proxy') {
            if (input.hostPort !== undefined) {
                Object.assign(record, { port: input.hostPort, processIds: [], external: true });
            } else if (input.devServer) {
                const port = this.#deps.allocatePort();
                const p = String(port);
                // `{port}` in the env too: a dev server that reads PORT is told the port Genie allocated.
                const env = baseEnv ? Object.fromEntries(Object.entries(baseEnv).map(([k, v]) => [k, v.replaceAll('{port}', p)])) : undefined;
                // `php artisan serve`: its own PHP without $_ENV, so Laravel passes Genie's env to the server it starts (genie#1376).
                proc(id, `${host} dev server`, laravelServeCommand(input.devServer.command.replaceAll('{port}', p)), env);
                Object.assign(record, { port, processIds: [id], external: false });
            } else {
                throw new Error(`a proxy site needs a dev server to run or a hostPort it already listens on; ${input.repoPath} offered neither`);
            }
        } else {
            const caddy = this.#deps.caddyBin;
            if (caddy === null) {
                throw new Error(`a ${input.serve.mode} site is served by Genie's bundled Caddy, which this install does not have; reinstall Genie or serve the repo's own dev server (proxy) instead`);
            }
            // The PHP first: a pin Genie cannot honour refuses the start with nothing running and no port taken (never
            // another PHP).
            let cgiCommand = 'php-cgi';
            if (input.serve.mode === 'php') {
                const cgi = this.phpCgiFor(input.serve.version);
                if (!cgi.ok) throw new Error(`${host} was not started: ${cgi.reason}`);
                cgiCommand = cgi.command;
                this.#deps.preparePhpCgi?.(input.serve.version);
            }
            const port = this.#deps.allocatePort();
            // The site's own Caddy storage, beside its Caddyfile — never Caddy's shared default (serveCaddyfile says why).
            const storageDir = join(this.#deps.configDir, id, 'caddy-data');
            const processIds: string[] = [];
            let spec: ServeSpec;
            if (input.serve.mode === 'php') {
                // SEVERAL WORKERS, each on its own port (genie#1043): php-cgi serves one request at a time.
                const fcgiPorts = Array.from({ length: Math.max(1, this.#deps.phpWorkers ?? PHP_WORKERS) }, () => this.#deps.allocatePort());
                spec = { mode: 'php', root: input.serve.root, fcgiPort: fcgiPorts[0]!, fcgiPorts };
                // Rendered BEFORE anything starts: a root that escapes the repo is refused with nothing running.
                const caddyfile = serveCaddyfile({ sitePort: port, repoPath: input.repoPath, storageDir, serve: spec })!;
                record.phpWorker = { command: cgiCommand, fcgiPorts };
                this.#startPhpWorker(record, baseEnv);
                processIds.push(...phpWorkerIds(id, fcgiPorts.length));
                this.#runCaddy(record, caddy, caddyfile, baseEnv, proc);
            } else {
                spec = input.serve;
                const caddyfile = serveCaddyfile({ sitePort: port, repoPath: input.repoPath, storageDir, serve: spec })!;
                this.#runCaddy(record, caddy, caddyfile, baseEnv, proc);
            }
            // Main process first in the list: the route's target and the state's source.
            Object.assign(record, { port, processIds: [id, ...processIds], external: false });
        }
        record.stopped = false;
        record.problem = null;
        record.startedEnv = startedEnv;
        this.#awaitReady(record, input.serve.mode !== 'proxy');
    }

    /**
     * THE READINESS WAIT for the start just made (Genie 1 waited for the port before calling a site ready), and it does
     * not give up (genie#1393). One probe (SITE_READY_TIMEOUT_MS) is the first window; a miss reads `slow` (still
     * starting) and Genie asks again with backoff for as long as the process runs. Past the ceiling with no answer it reads
     * `failed`, and Genie still asks: the moment the port answers the site is running and routed, with no click. A
     * process that exits, or that the supervisor gives up on, ends the asking; the site then reads as its process does.
     * An answer that arrives after another start or a stop belongs to a start that no longer exists and changes nothing.
     */
    #awaitReady(record: SiteRecord, behindCaddy: boolean): void {
        const generation = (record.generation ?? 0) + 1;
        record.generation = generation;
        const probe = this.#deps.probeReady;
        if (!probe || record.external || record.port === null) {
            delete record.readiness;
            return;
        }
        record.readiness = 'waiting';
        record.startedAt = this.#now();
        void this.#watchReady(record, generation, record.port, behindCaddy, probe);
    }

    async #watchReady(record: SiteRecord, generation: number, port: number, behindCaddy: boolean, probe: NonNullable<SiteManagerDeps['probeReady']>): Promise<void> {
        const current = () => record.generation === generation && !record.stopped && this.#sites.has(record.id);
        const ceiling = this.#deps.readyCeilingMs ?? SITE_READY_CEILING_MS;
        const sleep = this.#deps.sleep ?? realSleep;
        let gap = READY_RETRY_FIRST_MS;
        for (;;) {
            const main = this.#deps.supervisor.status(record.processIds[0]!);
            // Exited, gave up, stopped: nothing will answer. The site reads as its process does, in its words (#info).
            if (!main || main.state === 'exited' || main.state === 'failed' || main.state === 'stopped') {
                if (current()) this.#changed();
                return;
            }
            // Between automatic restarts there is no process to ask; ask once it is back.
            const answered = main.state === 'running' ? await probe(port, { behindCaddy }).catch(() => false) : false;
            if (!current()) return;
            if (answered) {
                record.readiness = 'answered';
                this.#changed();
                return;
            }
            const after = this.#deps.supervisor.status(record.processIds[0]!);
            if (!after || after.state === 'exited' || after.state === 'failed' || after.state === 'stopped') {
                this.#changed();
                return;
            }
            const next = this.#now() - (record.startedAt ?? 0) >= ceiling ? 'silent' : 'slow';
            if (record.readiness !== next) {
                record.readiness = next;
                this.#changed();
            }
            await sleep(gap);
            if (!current()) return;
            gap = Math.min(gap * 2, READY_RETRY_MAX_MS);
        }
    }

    #now(): number {
        return (this.#deps.now ?? Date.now)();
    }

    /**
     * The workspace's service env changed (an engine added, removed, chosen or detached): its RUNNING sites whose env is
     * no longer what they were started with are restarted, so the new env reaches them without anyone asking — config is
     * always hot-swappable. A variable in the process env wins over the repo's `.env`, so a worker left on the old env
     * would keep the old database even with the right `.env`. Stopped sites stay stopped (their next start reads it).
     * `workspaceId` absent = every workspace. Answers the sites restarted; a refused restart keeps its reason on the site.
     */
    serviceEnvChanged(workspaceId?: string): string[] {
        const restarted: string[] = [];
        for (const record of this.#sites.values()) {
            const input = record.input;
            if (!input || record.stopped || record.external || record.processIds.length === 0) continue;
            if (workspaceId !== undefined && input.workspaceId !== workspaceId) continue;
            const now = canonicalEnv(this.#envOf(record.id, input));
            if (now === record.startedEnv) continue;
            if (record.phpWorker) {
                // Only PHP reads the service env: its worker alone is restarted, on the same fcgi port, so the site's
                // Caddy, its port and the front door's route stay — and Caddy retries the dial while the worker comes
                // back (serve-config's lb_try_duration). Stopping everything 502'd the site (Tynn #756, moic run 11).
                const merged = this.#envOf(record.id, input);
                for (const workerId of phpWorkerIds(record.id, record.phpWorker.fcgiPorts.length)) this.#deps.supervisor.stop(workerId);
                this.#startPhpWorker(record, Object.keys(merged).length > 0 ? merged : undefined);
                record.startedEnv = canonicalEnv(merged);
                restarted.push(record.id);
                continue;
            }
            this.#stopProcesses(record);
            try {
                this.#start(record);
            } catch (error) {
                record.problem = error instanceof Error ? error.message : String(error);
            }
            restarted.push(record.id);
        }
        if (restarted.length > 0) this.#changed();
        return restarted;
    }

    #runCaddy(record: SiteRecord, caddy: string, caddyfile: string, env: Readonly<Record<string, string>> | undefined, proc: (procId: string, name: string, command: string, env: Readonly<Record<string, string>> | undefined) => unknown): void {
        const configPath = join(this.#deps.configDir, record.id, 'Caddyfile');
        this.#deps.writeConfig(configPath, caddyfile);
        // Each path ONE word for the pty's parser (Tynn #729): Genie's install and config folders sit under the person's
        // profile, and a profile with a space split the binary or the Caddyfile into two arguments.
        proc(record.id, `${record.host} server`, `${commandWord(caddy)} run --config ${commandWord(configPath)} --adapter caddyfile`, env);
    }

    /** Fires after create, declare, start, stop and remove — what re-renders the external front door's Caddyfile. */
    onChange(listener: () => void): () => void {
        this.#listeners.add(listener);
        return () => this.#listeners.delete(listener);
    }

    #changed(): void {
        for (const l of this.#listeners) l();
    }

    get(id: string): SiteInfo | null {
        const record = this.#sites.get(id);
        return record ? this.#info(record) : null;
    }

    list(workspaceId?: string): SiteInfo[] {
        return [...this.#sites.values()]
            .filter((s) => workspaceId === undefined || this.#workspaceOf(s) === workspaceId)
            .map((s) => this.#info(s));
    }

    /** `<name>.gen → 127.0.0.1:<port>` for every site that is up. */
    routes(): Array<{ host: string; target: string }> {
        return [...this.#sites.values()]
            .map((s) => this.#info(s))
            .filter((s) => (s.state === 'running' || s.state === 'external') && s.port !== null)
            .map((s) => ({ host: s.host, target: `127.0.0.1:${s.port}` }));
    }

    stop(id: string): boolean {
        const record = this.#sites.get(id);
        if (!record) return false;
        this.#stopProcesses(record);
        this.#changed();
        return true;
    }

    /** Stop and forget. ONE change event, not two — a listener re-rendering a config file should not do it twice. */
    remove(id: string): boolean {
        const record = this.#sites.get(id);
        if (!record) return false;
        // FORGET, not stop: a stopped supervisor entry would linger in Processes as a ghost row whose
        // Restart revives a site that no longer exists (#242).
        for (const procId of record.processIds) this.#deps.supervisor.forget(procId);
        record.stopped = true;
        this.#sites.delete(id);
        this.#changed();
        return true;
    }

    /** The PHP workers of a site, with the service env given; each on its own fcgi port, all running the site's php-cgi. */
    #startPhpWorker(record: SiteRecord, baseEnv: Readonly<Record<string, string>> | undefined): void {
        this.#startPhpWorkers(record, record.phpWorker!.command, baseEnv);
    }

    /** …or `only` one of them, and on another command (a move to another patch). */
    #startPhpWorkers(record: SiteRecord, command: string, baseEnv: Readonly<Record<string, string>> | undefined, only?: number): void {
        const input = record.input!;
        const worker = record.phpWorker!;
        const phpEnv = this.#deps.phpWorkerEnv?.() ?? {};
        // PHP_WORKER_ENV last: no workspace variable brings the request limit back.
        const env = { ...phpEnv, ...(baseEnv ?? {}), ...PHP_WORKER_ENV };
        // ALWAYS back, a clean exit included: php-cgi's own exits are clean (status 0). A site the person stops stays
        // stopped (the supervisor checks that first).
        const ids = phpWorkerIds(record.id, worker.fcgiPorts.length);
        worker.fcgiPorts.forEach((port, i) => {
            if (only !== undefined && i !== only) return;
            this.#deps.supervisor.start({
                id: ids[i]!,
                workspaceId: input.workspaceId,
                name: worker.fcgiPorts.length > 1 ? `${record.host} php worker ${i + 1}` : `${record.host} php worker`,
                command: `${command} -b 127.0.0.1:${port}`,
                cwd: input.repoPath,
                restart: 'always',
                env,
            });
        });
    }

    #stopProcesses(record: SiteRecord): void {
        for (const procId of record.processIds) this.#deps.supervisor.stop(procId);
        record.stopped = true;
        // A wait in flight belongs to the start this stop ended.
        record.generation = (record.generation ?? 0) + 1;
        delete record.readiness;
    }

    #workspaceOf(record: SiteRecord): string {
        return record.input?.workspaceId ?? record.unservable!.workspaceId;
    }

    #info(record: SiteRecord): SiteInfo {
        let state: SiteState;
        let step: SiteStep | undefined;
        let problem = record.problem;
        if (record.unservable) state = 'unservable';
        else if (record.external) state = record.stopped ? 'stopped' : 'external';
        else if (record.processIds.length === 0) state = 'stopped';
        else {
            const main = this.#deps.supervisor.status(record.processIds[0]!);
            state = main ? main.state : 'stopped';
            // Alive is not answering (parity audit #9): running only once the port has. Slow is still starting (#1393).
            if (state === 'running' && (record.readiness === 'waiting' || record.readiness === 'slow')) {
                state = 'starting';
                step = record.readiness === 'waiting' ? 'answering' : 'slow';
            } else if (state === 'running' && record.readiness === 'silent') {
                state = 'failed';
                const minutes = Math.round((this.#deps.readyCeilingMs ?? SITE_READY_CEILING_MS) / 60_000);
                problem ??= `${record.host} did not answer on 127.0.0.1:${record.port} within ${minutes} min: its process is running, but nothing served the port. Genie is still asking; its log says why, and Retry starts it again`;
            } else if (main && main.state === 'failed') {
                // The supervisor gave up (a crash loop): its own words, never "its process is running".
                problem ??= `${main.name} ${main.reason ?? `stopped after exit code ${main.exitCode ?? '?'}`}`;
            } else if (main && main.state === 'exited') {
                problem ??= `${main.name} exited with code ${main.exitCode ?? '?'}`;
            }
        }
        return {
            id: record.id,
            name: record.input?.name ?? record.unservable!.name,
            host: record.host,
            workspaceId: this.#workspaceOf(record),
            repoPath: record.input?.repoPath ?? record.unservable!.repoPath,
            ...(record.firstStart ? { firstStart: record.firstStart } : {}),
            serve: record.input?.serve ?? null,
            port: record.port,
            state,
            processIds: record.processIds,
            problem,
            ...(step ? { step } : {}),
        };
    }
}
