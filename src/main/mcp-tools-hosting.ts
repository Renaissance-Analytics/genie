import { OS_WORKSPACE } from '../core/os-agent.js';
import { randomUUID } from 'node:crypto';
import { relative as relativePath, resolve as resolvePath } from 'node:path';
import { sandboxRefusal } from '../core/envelope-sites.js';
import { confinePathSync, OutsideWorkspaceError } from './workspace-confine.js';
import type { JsonObject, McpToolResult } from '@particle-academy/prism-mcp';
import { builtinToolDefinition, declareBuiltinTool, type BuiltinTool } from './builtin-tool.js';
import type { EngineStatusView } from '../core/engine-reconcile.js';
import { validateServiceForm, type ServiceForm, type SiteForm, type SiteMode } from '../core/forms.js';
import { normalizeSiteName } from '../core/gen-name.js';
import { pinWords } from '../core/php-versions.js';
import type { Stack } from '../core/serve-config.js';
import { mailpitInboxUrl, mailpitNameLeadsTo, opensInInbox } from '../core/mailpit-name.js';
import { CUSTOM_KINDS, DEFAULT_CUSTOM_NAME, engineKindOf, imageFor, SERVICE_CATALOG, sliceIsDroppable, variantExtensions, type ServiceInstance } from '../core/services.js';
import {
    createService, createSite, detachService, detectSite, openSite, removeService, removeSite, restartSite, serviceLogs, siteDefaultsIn, siteEditProblems, siteEditTarget, siteLogs, siteStatus, startService, startSite, stopService, stopSite, updateService, updateSite, useService,
    type HostingServices, type OpenInBrowser,
} from './hosting-actions.js';
import { callerFrom } from './mcp-callers.js';
import { MIRRORED_TERMINAL_ID, type Caller, type McpCall, type Registration, type ToolContext, type ToolHandler, type ToolProgress } from './mcp-tools.js';
import type { SiteInfo } from './site-manager.js';
import { refusalWords } from '../core/approval-words.js';

/**
 * THE AGENTS' SERVICES AND SITES (the owner, 2026-10-14: "agents should be using genie mcp tools to do all configuration
 * and genie app (not the agent), handles sites and services setup, start, etc."). An agent never needs `docker`: it asks
 * Genie, and Genie makes the very calls the Services and Hosting tabs make (hosting-actions.ts).
 *
 * What an agent may do is decided HERE, before anything is called:
 * - Its OWN workspace only. It sees its workspace's engines and the shared ones; it changes only its workspace's own
 *   (a shared engine serves every workspace, so stopping or removing one is the person's). A site is its workspace's.
 * - `services add`, `update` and `remove`, and `sites update` and `remove`, wait for the PERSON's approval (approval-queue.ts). For
 *   an add the person sees the engine, the version and the image Genie will pull — that approval is the pull's consent;
 *   for a site update, every field that changes, before and after. A change Genie would refuse is refused WITHOUT asking.
 *   An engine update names the actual image and every affected workspace/site/process, including a shared engine's.
 * - `sites detect` reads a folder and answers what Genie would serve: nothing is started, written or kept. `status`,
 *   `logs`, `restart` and `open` act at once, on the workspace's own sites only; `open` puts the site in front of the
 *   person in Genie's browser.
 * - Never deleting data: `remove` keeps the engine's data volume, and asking for anything else is refused outright.
 * - A custom image is added only through the same approval, with the IMAGE named to the person (and the env names, never
 *   their values) — an agent never runs an image the person did not see.
 * - `env` names every variable with its value, secrets masked — the processes get the real ones, the transcript does not.
 * - A shared WebSockets engine serves every workspace, but each workspace's APP on it is its own: `remove` on it drops
 *   this workspace's app (approved by the person) and leaves the engine and every other workspace's app running.
 * - `logs` is the end of an engine's output with every credential Genie holds for that engine masked in it: a shared
 *   engine's log can carry another workspace's statements (a failed `ALTER ROLE … PASSWORD` is logged whole) — and a
 *   WebSockets engine's, every workspace's app secret (each is its slice's password).
 * - WHICH engine of a kind the workspace uses (`use`) and stopping a shared one giving it its env (`detach`) wait for the
 *   person's approval, which names the engine and what the workspace uses before and after. A detach keeps the slice and
 *   the data; `use` on that engine attaches again. Another workspace's engine is refused without asking.
 * A refusal never asks for approval, and an answer never carries a credential.
 */

/**
 * THE HOSTS FILE (Tynn #753): what an agent and the person are told about it. A site's name in the hosts file needs an
 * administrator, and Genie never raises that prompt because an agent changed a site: it asks the person in the Deck.
 */
export const HOSTS_ADMIN_NOTE = 'Genie then asks you on the Dashboard for administrator permission to update the hosts file, so your normal browser can open the site; nothing is asked of your computer until you approve there';
// Tynn #743: an agent that did not know this wrote the person its own step list (and a Tynn release to accept) for
// what is one row of Genie's.
const hostsAgentNote = (host: string): string => `served in Genie’s browser now. For the person’s normal browser, Genie shows them one “Open ${host} in your browser” on its Dashboard, which asks their computer once (the hosts file, Genie’s certificate) and opens the site. Do not ask them to edit the hosts file, trust a certificate or run anything elevated, and do not put steps for it on their list.`;
const UNTRUSTED = (workspace: string) => `this workspace (${workspace}) is not trusted, so its agents cannot change its services or sites; the person trusts it from Genie’s Trust step first. Nothing was done`;

export type HostingApproval = 'services.add' | 'services.createDatabase' | 'services.remove' | 'services.use' | 'services.exec' | 'services.update' | 'sites.update' | 'sites.remove';

/**
 * Runs ONE command line through the platform's shell (core/shell-launch.ts) in `cwd`, with `env` over Genie's own
 * environment, and answers its exit code and its output (the tail, stdout and stderr together). `timedOut` = it was
 * stopped at `timeoutMs`. main/service-exec.ts is the real one; tests give their own.
 */
export type ServiceExec = (input: {
    command: string;
    cwd: string;
    env: Readonly<Record<string, string>>;
    timeoutMs: number;
    /** The MCP call (genie#1360): when it aborts, the command's process tree — and only it — is stopped. */
    signal?: AbortSignal | undefined;
    /** Tells a client still there how much output the command has written. */
    progress?: ToolProgress | undefined;
    /** Host-created metadata after approval; never read from the agent's arguments. */
    run?: { readonly id: string; readonly workspaceId: string; readonly agentId: string; readonly name: string; readonly secrets: readonly string[] };
}) => Promise<{ exitCode: number | null; output: string; timedOut: boolean; /** Stopped because its call went away. */ aborted?: boolean; processId?: string }>;

/** How long a `services exec` may run before it is stopped (a migration and seed take minutes, not hours). */
export const SERVICE_EXEC_TIMEOUT_MS = 15 * 60_000;

export interface HostingToolsDeps {
    readonly resolveCaller: (terminalId: string) => Caller | null;
    /** `call`: the MCP call waiting on the person (genie#1360) — when it goes away, the approval is withdrawn. */
    readonly approve: (caller: Caller, action: HostingApproval, detail: string, call: McpCall | undefined) => Promise<'allowed' | 'denied' | 'expired'>;
    /** The composed services; `null` where this Genie has none (doctor mode), and every action says so. */
    readonly services: HostingServices | null;
    /** Genie's browser, for `sites open` — the same one the Hosting tab's Open uses. Absent = none here (doctor mode). */
    readonly openInBrowser?: OpenInBrowser;
    /** Runs a `services exec` command (main/service-exec.ts). Absent = this Genie cannot (doctor mode), and it says so. */
    readonly exec?: ServiceExec;
    /**
     * The workspace's trust verdict as last read (Tynn #753): an untrusted workspace's agent changes no hosting at all.
     * genieToolDeps passes `() => false` when nothing is wired (fail closed).
     */
    readonly trusted: (workspaceId: string) => boolean;
}

/** How much of each of a site's processes' output `sites logs` reads by default — as `processes logs` does. */
export const DEFAULT_SITE_LOG_LINES = 200;

const ok = (payload: unknown): McpToolResult => ({ text: JSON.stringify(payload), isError: false });
const err = (message: string, extra: Record<string, unknown> = {}): McpToolResult => ({ text: JSON.stringify({ ok: false, error: message, ...extra }), isError: true });
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);

const MASK = '********';
// `…_KEY` too: Meilisearch's MEILISEARCH_KEY is its master key (an `AWS_ACCESS_KEY_ID` ends `_ID`: the bucket name, not a secret).
const SECRET_NAME = /PASSWORD|SECRET|TOKEN|(^|_)KEY$/i;

/** Every credential Genie holds for an engine — its admin's, its own, each workspace slice's: what a log answer masks. */
function secretsOf(i: ServiceInstance): string[] {
    return [i.admin?.password, i.credentials.password, ...Object.values(i.slices ?? {}).map((x) => x.password)]
        .filter((p): p is string => typeof p === 'string' && p.length >= 4);
}

/** Text with each of `secrets` replaced by the mask, longest first (one secret may contain another). */
export function maskSecrets(text: string, secrets: readonly string[]): string {
    let out = text;
    for (const s of [...secrets].sort((a, b) => b.length - a.length)) out = out.split(s).join(MASK);
    return out;
}

/**
 * A workspace's service env for an agent to READ: every name, every value — except secrets. A variable whose name says
 * it is one is masked whole; a password inside any other value (a `DATABASE_URL`, a `MONGODB_URI`) is masked in place.
 *
 * PUBLIC BY CONTRACT: a value the env also gives a `VITE_` name is not a secret, whatever its other names say — Vite
 * builds every `VITE_` variable into the page a browser downloads. That is how a WebSocket app's KEY reads (REVERB_APP_KEY
 * and VITE_REVERB_APP_KEY carry the same public key; its SECRET is never given a VITE_ name), while Meilisearch's
 * MEILISEARCH_KEY, which no VITE_ name carries, stays masked.
 */
export function maskEnv(env: Readonly<Record<string, string>>): { variables: Record<string, string>; masked: string[] } {
    const published = new Set(Object.entries(env).filter(([k, v]) => k.startsWith('VITE_') && v !== '').map(([, v]) => v));
    const isSecret = (name: string, value: string) => SECRET_NAME.test(name) && !name.startsWith('VITE_') && !published.has(value);
    const secrets = Object.entries(env).filter(([k, v]) => v !== '' && isSecret(k, v)).map(([, v]) => v);
    const variables: Record<string, string> = {};
    const masked: string[] = [];
    for (const [name, value] of Object.entries(env)) {
        let out: string;
        if (isSecret(name, value)) out = value === '' ? '' : MASK;
        else {
            out = value.replace(/(\/\/[^:/@\s]*:)[^@\s]+@/g, `$1${MASK}@`);
            for (const s of secrets) out = out.split(s).join(MASK);
        }
        variables[name] = out;
        if (out !== value) masked.push(name);
    }
    return { variables, masked };
}

/** Does this workspace see this engine? Its own, and the shared ones (a Genie 1 engine only through the workspace's slice). */
function visibleTo(i: ServiceInstance, workspaceId: string): boolean {
    if (i.scope.kind === 'dedicated') return i.scope.workspaceId === workspaceId;
    return i.adopted === 'v1' ? i.slices?.[workspaceId] !== undefined : true;
}

/**
 * An engine without its credentials: an answer never carries one (`env` is where a process's connection lives).
 * `inUse` = this is the engine of its kind the workspace's env comes from (core/services.ts `chooseEngines`).
 */
function serviceView(s: HostingServices, i: ServiceInstance, workspaceId: string, status?: Pick<EngineStatusView, 'status' | 'note'>, inUse?: ReadonlySet<string>): Record<string, unknown> {
    // A multi-tenant engine (adopted, or a new shared one) is active per workspace: its slice's.
    const active = i.slices !== undefined ? i.slices[workspaceId]?.active === true : i.active;
    return {
        id: i.id,
        engine: i.engine,
        ...(i.variant ? { variant: i.variant } : {}),
        ...(i.kind ? { kind: i.kind } : {}),
        version: i.version,
        scope: i.scope.kind,
        host: '127.0.0.1',
        port: i.publishedPort,
        active,
        ...(inUse ? { inUse: inUse.has(i.id) } : {}),
        ...(i.detached?.includes(workspaceId) ? { detached: true } : {}),
        // The workspace's own WebSocket app — its id and its PUBLIC key. Never its secret (that is `env`'s, masked).
        ...(sliceIsDroppable(i.engine) && i.slices?.[workspaceId] ? { app: { id: i.slices[workspaceId]!.identifier, key: i.slices[workspaceId]!.identifier } } : {}),
        // The Genie agent sees EVERY workspace's app on the server; a workspace agent its own only (the owner, 2026-10-17).
        // Ids and public keys — never a secret.
        ...(sliceIsDroppable(i.engine) && workspaceId === OS_WORKSPACE && i.slices ? { apps: Object.entries(i.slices).map(([ws, s]) => ({ workspaceId: ws, id: s.identifier, key: s.identifier })) } : {}),
        // The surfaces beside the primary port, by name — and Mailpit's web inbox as the address to open.
        ...(i.publishedPorts && Object.keys(i.publishedPorts).length > 0 ? { surfaces: { ...i.publishedPorts } } : {}),
        // Genie's own while `mail.gen` is Genie 1's: that address is somebody else's mail, so what does read it is named (Tynn #1242).
        ...(mailpitInboxUrl(i) === null ? {} : opensInInbox(i) && !mailpitNameLeadsTo(i, s.engines.list()) ? { readMail: 'its mail is read with the `mail` tool' } : { inbox: mailpitInboxUrl(i) }),
        ...(i.engine === 'custom' && i.image ? { image: i.image } : {}),
        ...(i.adopted ? { takenOverFromGenie1: true } : {}),
        ...(status ? { status: status.status, ...(status.note ? { note: status.note } : {}) } : {}),
    };
}

/** The ids of the engines this workspace's env comes from, one per kind (core/services.ts `chooseEngines`). */
function inUseBy(s: HostingServices, workspaceId: string): Set<string> {
    return new Set(s.engines.choices(workspaceId).flatMap((c) => (c.chosen ? [c.chosen.id] : [])));
}

/** An engine's name alone: `postgres (pgvector) 17`, `custom pgvector`. */
function nameOf(i: ServiceInstance): string {
    return i.engine === 'custom' ? `custom ${i.version}${i.kind ? ` (a ${i.kind})` : ''}` : `${i.engine}${i.variant ? ` (${i.variant})` : ''} ${i.version}`;
}

/** An engine as the person reads it in an approval: `postgres (pgvector) 17`, `postgres 17, shared`; one taken over from Genie 1 reads like any other. */
function labelOf(i: ServiceInstance): string {
    return `${nameOf(i)}${i.scope.kind === 'shared' ? ', shared' : ''}`;
}

/** An agent's `env` argument for a custom image: an object of string values, or why not. */
function customEnvArg(v: unknown): Record<string, string> | string {
    if (v === undefined) return {};
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return '`env` is an object of NAME: value strings';
    const out: Record<string, string> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (typeof x !== 'string') return `\`env\`: ${JSON.stringify(k)} must be a string`;
        out[k] = x;
    }
    return out;
}

function siteView(s: SiteInfo): Record<string, unknown> {
    return { id: s.id, name: s.name, host: s.host, url: `https://${s.host}/`, state: s.state, port: s.port, repoPath: s.repoPath, problem: s.problem, ...(s.firstStart ? { waitsForThePerson: s.firstStart } : {}) };
}

const NOT_HERE = 'this Genie has no services or sites to manage (doctor mode runs none); nothing was done';
const ENV_NOTE = 'Genie hands these to every terminal and every site process in this workspace; never copy them into a file or start an engine yourself. A site that was already running gets a new engine’s variables when it is stopped and started again.';

export function hostingTools(deps: HostingToolsDeps): Registration[] {
    const withServices = (body: (s: HostingServices, caller: Caller, args: JsonObject, context: ToolContext) => McpToolResult | Promise<McpToolResult>): ToolHandler => async (args: JsonObject, context: ToolContext) => {
        const caller = callerFrom(args, context.headers, deps.resolveCaller);
        if (typeof caller === 'string') return err(caller);
        if (!deps.services) return err(NOT_HERE);
        if (!deps.trusted(caller.workspaceId)) return err(UNTRUSTED(caller.workspaceId));
        try {
            return await body(deps.services, caller, args, context);
        } catch (error) {
            return err((error as Error).message);
        }
    };

    const services: Registration = {
        definition: builtinToolDefinition(SERVICES_TOOL),
        handler: withServices(async (s, caller, args, context) => {
            const action = str(args.action) ?? '';
            const own = (id: string | undefined): ServiceInstance | string => {
                if (!id) return `${action} needs \`id\`; \`services list\` shows them`;
                const i = s.engines.list().find((x) => x.id === id);
                return i && visibleTo(i, caller.workspaceId) ? i : `${id} is not one of this workspace’s services; \`services list\` shows them`;
            };
            const mineOutright = (i: ServiceInstance): string | null =>
                i.scope.kind === 'dedicated' ? null : `${i.engine} ${i.version} is shared by every workspace on this machine; stopping or removing it is the person’s, from the Services tab`;
            const statusOf = async (id: string) => (await s.engineStatuses()).find((v) => v.instance.id === id);
            switch (action) {
                case 'startDocker': {
                    const r = await s.startDocker('work');
                    return r.ok ? ok({ ok: true, docker: 'running', version: r.version }) : err(r.reason);
                }
                case 'catalog':
                    return ok({
                        ok: true,
                        engines: SERVICE_CATALOG.filter((d) => !d.adoptOnly).map((d) => ({
                            engine: d.engine,
                            versions: d.majors,
                            scopes: d.sharing === 'shared-only' ? ['shared'] : d.sharing === 'dedicated-only' ? ['dedicated'] : ['dedicated', 'shared'],
                            images: d.majors.map((m) => imageFor(d, m)),
                            ...(d.variants ? { variants: Object.entries(d.variants).map(([variant, v]) => ({ variant, summary: v.summary, images: d.majors.map((m) => imageFor(d, m, variant)) })) } : {}),
                            ...(d.custom ? { note: 'any image you name, with its port and env — the person sees the image and approves it before anything is pulled', kinds: [...CUSTOM_KINDS] } : {}),
                        })),
                    });
                case 'list': {
                    const views = (await s.engineStatuses()).filter((v) => visibleTo(v.instance, caller.workspaceId));
                    const inUse = inUseBy(s, caller.workspaceId);
                    return ok({ ok: true, services: views.map((v) => serviceView(s, v.instance, caller.workspaceId, v, inUse)) });
                }
                case 'env': {
                    const { variables, masked } = maskEnv(s.engines.envFor(caller.workspaceId));
                    return ok({ ok: true, variables, masked, note: ENV_NOTE });
                }
                case 'exec': {
                    // The owner, 2026-10-16: only Genie-managed services' variables go through, and no key comes back.
                    const command = str(args.command);
                    if (!command) return err('exec needs `command`: the command line to run');
                    if (!deps.exec) return err('this Genie cannot run commands (doctor mode); nothing was run');
                    const root = resolvePath(caller.workspacePath);
                    // The SHARED check (genie#1354, workspace-confine.ts): lexical, then after links; the workspace itself is a folder.
                    let cwd: string;
                    try {
                        cwd = confinePathSync(root, str(args.cwd) ?? '.', 'nothing was run', { allowRoot: true });
                    } catch (error) {
                        if (error instanceof OutsideWorkspaceError) return err(`${str(args.cwd) ?? '.'} is outside this workspace (${root}); nothing was run`);
                        throw error;
                    }
                    const verdict = await deps.approve(caller, 'services.exec', command, context);
                    if (verdict !== 'allowed') return err(refusalWords(verdict, 'this command', 'nothing was run'));
                    const env = s.engines.envFor(caller.workspaceId);
                    // Every credential the env carries, and every one Genie holds for this workspace's engines: masked in
                    // the output, even one the command printed.
                    const { variables } = maskEnv(env);
                    const secrets = [
                        ...Object.entries(env).filter(([k, v]) => variables[k] === MASK && v !== '').map(([, v]) => v),
                        ...Object.values(env).flatMap((v) => [...v.matchAll(/\/\/[^:/@\s]*:([^@\s]+)@/g)].map((m) => m[1]!)),
                        ...s.engines.list().filter((i) => visibleTo(i, caller.workspaceId)).flatMap(secretsOf),
                    ].filter((v) => v.length >= 4);
                    // The host owns attribution and identity, never an agent-supplied run/workspace argument (#633).
                    // Select credentials BEFORE execution: live output needs the same masking as the final answer.
                    const run = { id: `service-command-${randomUUID()}`, workspaceId: caller.workspaceId, agentId: caller.agentId, name: `${caller.agentName} · services exec`, secrets };
                    const r = await deps.exec({ command, cwd, env, run, timeoutMs: SERVICE_EXEC_TIMEOUT_MS, signal: context.signal, progress: context.progress });
                    const identity = r.processId ? { processId: r.processId } : {};
                    if (r.aborted) return err('the command was stopped', identity);
                    return ok({ ok: true, ...identity, exitCode: r.exitCode, timedOut: r.timedOut, output: maskSecrets(r.output, secrets) });
                }
                case 'logs': {
                    const i = own(str(args.id));
                    if (typeof i === 'string') return err(i);
                    if (args.tail !== undefined && typeof args.tail !== 'number') return err('`tail` is a number of lines');
                    const r = await serviceLogs(s, i.id, typeof args.tail === 'number' ? args.tail : undefined);
                    return ok({ ok: true, id: i.id, engine: i.engine, version: i.version, tail: r.tail, logs: maskSecrets(r.text, secretsOf(i)) });
                }
                case 'add': {
                    const engine = str(args.engine);
                    const custom = engine === 'custom';
                    // A custom image has no version: its name stands in (one per name per workspace).
                    const version = custom ? (str(args.name) ?? DEFAULT_CUSTOM_NAME) : str(args.version);
                    if (!engine || !version) return err('add needs `engine` and `version`; `services catalog` lists them');
                    if (args.scope !== undefined && args.scope !== 'dedicated' && args.scope !== 'shared') return err('`scope` is dedicated or shared');
                    const env = custom ? customEnvArg(args.env) : {};
                    if (typeof env === 'string') return err(env);
                    if (custom && args.port !== undefined && typeof args.port !== 'number') return err('`port` is a number');
                    if (args.variant !== undefined && typeof args.variant !== 'string') return err('`variant` is a name `catalog` lists (postgres: pgvector)');
                    if (args.kind !== undefined && typeof args.kind !== 'string') return err(`\`kind\` is one of ${CUSTOM_KINDS.join(', ')}`);
                    if (!custom && args.kind !== undefined) return err('`kind` is for a custom image: a catalog engine already is one');
                    const variant = str(args.variant);
                    const kind = str(args.kind);
                    const form: ServiceForm = {
                        // No scope named: dedicated, except an engine that is only ever shared (WebSockets, Mailpit, S3), which is.
                        workspaceId: caller.workspaceId, engine, major: custom ? '' : version, scope: args.scope === 'shared' || (args.scope === undefined && SERVICE_CATALOG.find((d) => d.engine === engine)?.sharing === 'shared-only') ? 'shared' : 'dedicated',
                        ...(variant !== undefined ? { variant } : {}),
                        ...(custom ? { custom: { name: version, image: str(args.image) ?? '', port: typeof args.port === 'number' ? args.port : null, env, ...(kind !== undefined ? { kind } : {}) } } : {}),
                    };
                    // The form's own validation, BEFORE anyone is asked: a request Genie would refuse is never put to the person.
                    const problems = validateServiceForm(form);
                    if (problems.length > 0) return err(problems.map((p) => p.message).join(' '), { problems });
                    const def = SERVICE_CATALOG.find((d) => d.engine === engine)!;
                    const image = form.custom ? form.custom.image : imageFor(def, version, variant);
                    const where = form.scope === 'shared' ? 'shared by every workspace on this machine' : 'for this workspace only';
                    // A custom image is named to the person BEFORE anything runs — the image, its port, and its env NAMES (never values).
                    const what = form.custom
                        ? `a custom image ${image} named "${version}" (listening on ${form.custom.port} inside)${kind !== undefined ? `, as this workspace’s ${kind}` : ''}${Object.keys(env).length > 0 ? `, env ${Object.keys(env).join(', ')}` : ''}`
                        : `${engine}${variant !== undefined ? ` (${variant})` : ''} ${version}`;
                    // A shared engine already here is ATTACHED to this workspace, as Genie 1's `add` did (genie#1332): nothing is
                    // pulled or created, and the person is told so.
                    const existing = form.scope === 'shared'
                        ? s.engines.list().find((x) => x.engine === engine && x.version === version && (x.variant ?? null) === (variant ?? null) && x.scope.kind === 'shared')
                        : undefined;
                    const how = existing
                        ? `it is already running (127.0.0.1:${existing.publishedPort}); Genie attaches this workspace to it — nothing is pulled or created`
                        : `Genie pulls the image ${image} if it is not on this machine yet, then creates and starts the container`;
                    const verdict = await deps.approve(caller, 'services.add', `${what}, ${where} — ${how}`, context);
                    if (verdict !== 'allowed') return err(refusalWords(verdict, `adding ${form.custom ? `the custom image ${image}` : `${engine} ${version}`}`, 'nothing was pulled or created'));
                    // The person's approval, which named the image, IS the pull's consent.
                    const r = await createService(s, form, true);
                    if (r.kind === 'problems') return err(r.problems.map((p) => p.message).join(' '), { problems: r.problems });
                    if (r.kind === 'needs-consent') return err(`${r.image} was not pulled: ${r.note}`);
                    return ok({ ok: true, outcome: r.kind, service: serviceView(s, r.instance, caller.workspaceId, await statusOf(r.instance.id), inUseBy(s, caller.workspaceId)), note: ENV_NOTE });
                }
                case 'createDatabase': {
                    const i = own(str(args.id));
                    if (typeof i === 'string') return err(i);
                    if (args.name !== undefined && typeof args.name !== 'string') return err('`name` is the new database’s name, a string; nothing was created');
                    const database = str(args.name);
                    if (!database) return err('createDatabase needs `name`: the new database’s name; nothing was created');
                    // Every refusal — the name, the engine, this workspace's use of it, a name that exists — BEFORE the person is asked.
                    const refusal = await s.engines.createDatabaseRefusal(i.id, caller.workspaceId, database);
                    if (refusal) return err(refusal);
                    const owner = i.slices![caller.workspaceId]!.identifier;
                    const carried = variantExtensions(i.engine, i.variant);
                    const extensions = carried.length > 0 ? `, with the ${carried.map((e) => `\`${e}\``).join(', ')} extension${carried.length > 1 ? 's' : ''} in it` : '';
                    const verdict = await deps.approve(caller, 'services.createDatabase', `the database ${database} on ${labelOf(i)} (127.0.0.1:${i.publishedPort}), owned by this workspace’s role ${owner}${extensions} — created by Genie as the engine’s superuser; no other workspace can connect to it`, context);
                    if (verdict !== 'allowed') return err(refusalWords(verdict, `creating the database ${database}`, 'nothing was created'));
                    const r = await s.engines.createDatabase(i.id, caller.workspaceId, database);
                    return ok({ ok: true, database: r.database, owner: r.owner, service: serviceView(s, r.instance, caller.workspaceId, await statusOf(i.id), inUseBy(s, caller.workspaceId)), note: `connect as this workspace’s own user (the env’s DB_USERNAME / PGUSER) with ${r.database} as the database; the env’s DB_DATABASE still names the workspace’s own one` });
                }
                case 'use':
                case 'detach': {
                    const i = own(str(args.id));
                    if (typeof i === 'string') return err(i);
                    const kind = engineKindOf(i);
                    const before = s.engines.choices(caller.workspaceId).find((c) => c.kind === kind)?.chosen ?? null;
                    // Refused WITHOUT asking — the registry's own refusals, checked first, so nothing Genie would refuse is put to the person.
                    if (action === 'detach' && i.scope.kind !== 'shared') return err(`${labelOf(i)} is this workspace’s own engine: stop or remove it to stop using it; nothing was done`);
                    if (action === 'use' && i.scope.kind === 'shared' && i.slices === undefined && !i.active) return err(`${labelOf(i)} is shared with one connection for every workspace and is not its engine’s active version; it cannot be chosen for one workspace; nothing was done`);
                    if (action === 'use' && i.engine === 'custom' && i.kind === undefined) return err(`the custom image ${i.version} has not said which engine it is (add it again with \`kind\`), so it cannot be this workspace’s engine of a kind; nothing was done`);
                    if (action === 'use' && before?.id === i.id && !i.detached?.includes(caller.workspaceId)) return ok({ ok: true, using: serviceView(s, i, caller.workspaceId, await statusOf(i.id), inUseBy(s, caller.workspaceId)), note: `this workspace already uses ${labelOf(i)} for ${kind}; the person was not asked` });
                    if (action === 'detach' && i.detached?.includes(caller.workspaceId)) return ok({ ok: true, detached: i.id, note: `this workspace is already detached from ${labelOf(i)}; the person was not asked` });
                    const now = before ? labelOf(before) : `no ${kind}`;
                    const detail = action === 'use'
                        ? `${kind} for this workspace: ${now} → ${labelOf(i)} (127.0.0.1:${i.publishedPort}) — its terminals and sites get ${labelOf(i)}’s connection; nothing is deleted, and the other engine keeps its data`
                        : `stop the shared ${nameOf(i)} (127.0.0.1:${i.publishedPort}) giving this workspace its ${kind} connection — its database and data stay in it, and \`use\` attaches it again`;
                    const verdict = await deps.approve(caller, 'services.use', detail, context);
                    if (verdict !== 'allowed') return err(refusalWords(verdict, `${action === 'use' ? `using ${labelOf(i)}` : `detaching from ${labelOf(i)}`}`, 'nothing was changed'));
                    const choice = action === 'use' ? await useService(s, caller.workspaceId, i.id) : await detachService(s, caller.workspaceId, i.id);
                    return ok({
                        ok: true,
                        kind,
                        using: choice.chosen ? serviceView(s, choice.chosen, caller.workspaceId, await statusOf(choice.chosen.id), inUseBy(s, caller.workspaceId)) : null,
                        ...(choice.chosen ? {} : { note: `this workspace now has no ${kind}: its processes get no ${kind} variables from Genie. A .env Genie wrote earlier still names the old engine until it is edited` }),
                        ...(choice.chosen ? { note: ENV_NOTE } : {}),
                    });
                }
                case 'start': {
                    const i = own(str(args.id));
                    if (typeof i === 'string') return err(i);
                    await startService(s, i.id);
                    return ok({ ok: true, service: serviceView(s, i, caller.workspaceId, await statusOf(i.id)) });
                }
                case 'stop': {
                    const i = own(str(args.id));
                    if (typeof i === 'string') return err(i);
                    const notMine = mineOutright(i);
                    if (notMine) return err(notMine);
                    await stopService(s, i.id);
                    return ok({ ok: true, service: serviceView(s, i, caller.workspaceId, await statusOf(i.id)) });
                }
                case 'update': {
                    const i = own(str(args.id));
                    if (typeof i === 'string') return err(i);
                    const preview = await updateService(s, i.id);
                    if (preview.kind !== 'needs-consent') return err('the engine did not return an update preview; nothing was updated');
                    const affected = preview.dependents.length > 0 ? ` Affected: ${preview.dependents.join('; ')}. Confirm interruption of these dependents.` : '';
                    const verdict = await deps.approve(caller, 'services.update', `${labelOf(i)} — ${preview.note}${affected}`, context);
                    if (verdict !== 'allowed') return err(refusalWords(verdict, 'updating this engine', 'nothing was updated'));
                    const r = await updateService(s, i.id, { consent: true, confirmed: true, expectedImage: preview.image, approvedDependents: preview.dependents });
                    if (r.kind === 'needs-consent') return err('the engine image or its dependents changed after approval; ask again so the person can review the new impact');
                    return ok({ ok: true, update: r, service: serviceView(s, i, caller.workspaceId, await statusOf(i.id)) });
                }
                case 'remove': {
                    // Refused outright, never put to the person: an agent does not delete data, approved or not.
                    if (args.deleteData !== undefined && args.deleteData !== false) return err('an agent never deletes a service’s data; `remove` always keeps it. Deleting the data is the person’s, from the Services tab. Nothing was done');
                    const i = own(str(args.id));
                    if (typeof i === 'string') return err(i);
                    // A shared WebSockets engine: this workspace's app is its own to drop; the engine is everyone's.
                    if (i.scope.kind === 'shared' && sliceIsDroppable(i.engine)) {
                        if (!i.slices?.[caller.workspaceId]) return err(`${i.engine} ${i.version} has no app for this workspace; nothing was done`);
                        const appVerdict = await deps.approve(caller, 'services.remove', `this workspace’s app on the shared ${i.engine} ${i.version} (127.0.0.1:${i.publishedPort}) — its credentials stop working; the engine and every other workspace’s app keep running`, context);
                        if (appVerdict !== 'allowed') return err(refusalWords(appVerdict, `removing this workspace’s ${i.engine} app`, 'nothing was done'));
                        await s.engines.releaseSlice(i.id, caller.workspaceId);
                        return ok({ ok: true, removed: i.id, appRemoved: true });
                    }
                    const notMine = mineOutright(i);
                    if (notMine) return err(notMine);
                    const verdict = await deps.approve(caller, 'services.remove', `${i.engine} ${i.version} (127.0.0.1:${i.publishedPort}) — its container is removed; its data volume is KEPT`, context);
                    if (verdict !== 'allowed') return err(refusalWords(verdict, `removing ${i.engine} ${i.version}`, 'nothing was done'));
                    await removeService(s, i.id, { deleteData: false });
                    return ok({ ok: true, removed: i.id, dataKept: true });
                }
                default:
                    return err(`unknown action ${JSON.stringify(action)}; the actions are catalog, list, env, logs, exec, add, createDatabase, use, detach, start, startDocker, stop, update, remove`);
            }
        }),
    };

    const modes: readonly SiteMode[] = ['proxy', 'static', 'php'];
    const stacks: readonly Stack[] = ['laravel', 'node', 'django', 'go'];
    /** The arguments' shape, refused by name before anything is read or asked. */
    const shapeProblem = (args: JsonObject): string | null => {
        if (args.mode !== undefined && !modes.includes(args.mode as SiteMode)) return '`mode` is proxy, static or php';
        if (args.stack !== undefined && !stacks.includes(args.stack as Stack)) return '`stack` is laravel, node, django or go';
        if (args.hostPort !== undefined && typeof args.hostPort !== 'number') return '`hostPort` is a number';
        if (args.lines !== undefined && (typeof args.lines !== 'number' || !Number.isFinite(args.lines) || args.lines < 1)) return '`lines` is a positive number';
        if (args.phpVersion !== undefined && args.phpVersion !== null && typeof args.phpVersion !== 'string') return '`phpVersion` is a PHP version like 8.4 or 8.4.26, or "" for the PHP on PATH';
        return null;
    };
    /** A folder the agent named, resolved in ITS workspace — or the refusal, before anything is read there. */
    const folderIn = (caller: Caller, given: string | undefined, fallback: string): string | { refused: string } => {
        // The SHARED check (genie#1354, workspace-confine.ts): lexical, then after links — a link into another workspace
        // is refused — and the workspace itself is a folder a site may serve.
        try {
            const folder = confinePathSync(caller.workspacePath, given || fallback, 'nothing was read or done', { allowRoot: true });
            // Never from sandbox/ (Tynn #738), said before anything is read there, for detect as for add and update.
            const sandbox = sandboxRefusal(relativePath(caller.workspacePath, folder));
            return sandbox === null ? folder : { refused: `${sandbox} Nothing was read or done.` };
        } catch (error) {
            if (error instanceof OutsideWorkspaceError) return { refused: `${given || fallback} is outside this workspace; a site serves a folder inside it, and nothing was read or done` };
            throw error;
        }
    };
    /**
     * The form an agent asks for: `base` (the folder's detected defaults for an add, the site as it is for an update),
     * then whatever the agent said. A command given is the dev server; a port given is a server it already runs.
     */
    const formOf = (base: SiteForm, args: JsonObject): SiteForm => {
        const mode = (args.mode as SiteMode | undefined) ?? base.mode;
        const devCommand = str(args.devCommand);
        // A command given replaces a port the site had (it is now Genie's dev server), as a port given replaces the command.
        const hostPort = typeof args.hostPort === 'number' ? args.hostPort : devCommand ? null : base.hostPort;
        const devServer = devCommand
            ? { stack: (args.stack as Stack | undefined) ?? base.devServer?.stack ?? 'node', command: devCommand }
            : typeof args.hostPort === 'number' ? null : base.devServer;
        // The PHP pin: kept from `base` unless given; `""` / null clears it (the PATH PHP). Only a php site carries one —
        // a pin GIVEN for another mode is passed on, so the form's validation refuses it by name rather than dropping it.
        const givenPin = args.phpVersion === null ? null : typeof args.phpVersion === 'string' ? (args.phpVersion.trim() || null) : undefined;
        const phpVersion = givenPin !== undefined ? givenPin : mode === 'php' ? (base.phpVersion ?? null) : null;
        return {
            name: str(args.name) ?? base.name,
            mode,
            devServer: mode === 'proxy' ? devServer : null,
            hostPort: mode === 'proxy' ? hostPort : null,
            root: mode === 'proxy' ? null : (str(args.root) ?? base.root),
            spa: typeof args.spa === 'boolean' ? args.spa : base.spa,
            ...(mode === 'php' || givenPin !== undefined ? { phpVersion } : {}),
        };
    };
    /** What an update changes, for the person who approves it: each field that differs, before → after. */
    const changesOf = (before: SiteForm, after: SiteForm): string[] => {
        const show = (v: unknown) => (v === null || v === undefined || v === '' ? 'none' : String(v));
        const out: string[] = [];
        if (normalizeSiteName(after.name) !== normalizeSiteName(before.name)) out.push(`name ${normalizeSiteName(before.name)}.gen → ${normalizeSiteName(after.name)}.gen`);
        if (after.mode !== before.mode) out.push(`mode ${before.mode} → ${after.mode}`);
        if (after.root !== before.root) out.push(`root ${show(before.root)} → ${show(after.root)}`);
        if (after.spa !== before.spa) out.push(`spa ${before.spa} → ${after.spa}`);
        if (after.hostPort !== before.hostPort) out.push(`port ${show(before.hostPort)} → ${show(after.hostPort)}`);
        if ((after.devServer?.command ?? null) !== (before.devServer?.command ?? null)) out.push(`command ${show(before.devServer?.command)} → ${show(after.devServer?.command)}`);
        const pin = (v: string | null | undefined) => (v ? `PHP ${pinWords(v)}` : 'the PHP on PATH');
        if ((after.phpVersion || null) !== (before.phpVersion || null)) out.push(`PHP version ${pin(before.phpVersion)} → ${pin(after.phpVersion)}`);
        return out;
    };
    const SITE_ACTIONS = 'list, status, detect, add, start, stop, restart, logs, open, update, remove';

    const sites: Registration = {
        definition: builtinToolDefinition(SITES_TOOL),
        handler: withServices(async (s, caller, args, context) => {
            const action = str(args.action) ?? '';
            const shape = shapeProblem(args);
            if (shape) return err(shape);
            // Its OWN workspace's sites only: another workspace's is "no site" here, refused before anything is asked or done.
            const own = (key: string | undefined): SiteInfo | string => {
                if (!key) return `${action} needs \`site\`; \`sites list\` shows them`;
                const site = s.sites.list(caller.workspaceId).find((x) => x.id === key || x.name === key || x.host === key);
                return site ?? `no site "${key}" in this workspace; \`sites list\` shows them`;
            };
            switch (action) {
                case 'list':
                    return ok({ ok: true, sites: s.sites.list(caller.workspaceId).map(siteView) });
                case 'status': {
                    const site = own(str(args.site));
                    if (typeof site === 'string') return err(site);
                    const st = siteStatus(s, site.id);
                    return ok({ ok: true, site: siteView(st.site), processes: st.processes.map((p) => ({ id: p.id, name: p.name, state: p.state, pid: p.pid, exitCode: p.exitCode, restarts: p.restarts, ...(p.reason ? { reason: p.reason } : {}) })) });
                }
                case 'detect': {
                    const repoPath = folderIn(caller, str(args.repoPath), caller.workspacePath);
                    if (typeof repoPath !== 'string') return err(repoPath.refused);
                    const d = await detectSite(s, { workspaceId: caller.workspaceId, repoPath });
                    const taken = s.sites.list().some((x) => x.host === `${d.name}.gen`);
                    return ok({ ok: true, repoPath, detected: d, host: `${d.name}.gen`, ...(taken ? { note: `${d.name}.gen is already a site; \`add\` needs another \`name\`` } : {}), sideEffects: 'none — nothing was started, written or kept' });
                }
                case 'add': {
                    const repoPath = folderIn(caller, str(args.repoPath), caller.workspacePath);
                    if (typeof repoPath !== 'string') return err(repoPath.refused);
                    // The Hosting tab's defaults for this folder, then what the agent said — and the tab's own validation.
                    const d = await siteDefaultsIn(s, caller.workspaceId, repoPath);
                    const form = formOf(d, args);
                    const r = await createSite(s, { workspaceId: caller.workspaceId, repoPath, form });
                    if (r.kind === 'problems') return err(r.problems.map((p) => p.message).join(' '), { problems: r.problems, form });
                    return ok({ ok: true, site: siteView(r.site), hostsFile: hostsAgentNote(r.site.host) });
                }
                case 'start': {
                    const site = own(str(args.site));
                    if (typeof site === 'string') return err(site);
                    return ok({ ok: true, site: siteView(await startSite(s, site.id)) });
                }
                case 'stop': {
                    const site = own(str(args.site));
                    if (typeof site === 'string') return err(site);
                    await stopSite(s, site.id);
                    const after = s.sites.get(site.id);
                    return ok({ ok: true, site: after ? siteView(after) : { id: site.id, state: 'stopped' } });
                }
                case 'restart': {
                    const site = own(str(args.site));
                    if (typeof site === 'string') return err(site);
                    return ok({ ok: true, site: siteView(await restartSite(s, site.id)) });
                }
                case 'logs': {
                    const site = own(str(args.site));
                    if (typeof site === 'string') return err(site);
                    const logs = siteLogs(s, site.id, typeof args.lines === 'number' ? Math.floor(args.lines) : DEFAULT_SITE_LOG_LINES);
                    return ok({
                        ok: true,
                        site: siteView(site),
                        processes: logs.map((l) => ({ id: l.processId, name: l.name, state: l.state, log: l.text, lines: l.lines, dropped: l.dropped })),
                        ...(logs.length === 0 ? { note: site.state === 'external' ? 'a server you run yourself: Genie runs no process for it, so it has no log here' : 'Genie has no output from this site since Genie started: none of its processes has run since then' } : {}),
                    });
                }
                case 'open': {
                    const site = own(str(args.site));
                    if (typeof site === 'string') return err(site);
                    if (!deps.openInBrowser) return err('this Genie has no browser to open it in (doctor mode); nothing was opened', { url: `https://${site.host}/` });
                    const r = await openSite(s, site.id, deps.openInBrowser);
                    return ok({ ok: true, url: r.url, opened: 'in Genie’s browser, behind what the person is doing; this workspace’s row pulses until they look' });
                }
                case 'update': {
                    const site = own(str(args.site));
                    if (typeof site === 'string') return err(site);
                    const target = siteEditTarget(s, site.id);
                    const given = str(args.repoPath);
                    const repoPath = given ? folderIn(caller, given, target.site.repoPath) : target.site.repoPath;
                    if (typeof repoPath !== 'string') return err(repoPath.refused);
                    const form = formOf(target.form, args);
                    // The Edit form's own validation, BEFORE anyone is asked: a change Genie would refuse is never put to the person.
                    const problems = siteEditProblems(s, site.id, form);
                    if (problems.length > 0) return err(problems.map((p) => p.message).join(' '), { problems, form });
                    const changes = changesOf(target.form, form);
                    if (repoPath !== target.site.repoPath) changes.push(`folder ${target.site.repoPath} → ${repoPath}`);
                    if (changes.length === 0) return ok({ ok: true, site: siteView(site), note: 'nothing to change: the site is already served that way; the person was not asked' });
                    const renamed = form.name !== target.form.name;
                    const verdict = await deps.approve(caller, 'sites.update', `${site.host} — ${changes.join('; ')} — written to this workspace’s project.json and served as changed${renamed ? `. ${HOSTS_ADMIN_NOTE}` : ''}`, context);
                    if (verdict !== 'allowed') return err(refusalWords(verdict, `changing ${site.host}`, 'nothing was done'));
                    const r = await updateSite(s, { siteId: site.id, form, repoPath });
                    if (r.kind === 'problems') return err(r.problems.map((p) => p.message).join(' '), { problems: r.problems, form });
                    return ok({ ok: true, site: siteView(r.site), changed: changes });
                }
                case 'remove': {
                    const site = own(str(args.site));
                    if (typeof site === 'string') return err(site);
                    const verdict = await deps.approve(caller, 'sites.remove', `${site.host} (${site.repoPath}) — stopped and removed from this workspace’s project.json; the folder and its files are not touched. ${HOSTS_ADMIN_NOTE}`, context);
                    if (verdict !== 'allowed') return err(refusalWords(verdict, `removing ${site.host}`, 'nothing was done'));
                    await removeSite(s, site.id);
                    return ok({ ok: true, removed: site.id });
                }
                default:
                    return err(`unknown action ${JSON.stringify(action)}; the actions are ${SITE_ACTIONS}`);
            }
        }),
    };

    return [services, sites];
}


// ---------------------------------------------------------------- compiled declarations (ADF A2, Tynn #446)
// What these tools ARE, as data: the catalog registers them (main/genie-catalog.ts); the factory above binds handlers.
export const SERVICES_TOOL: BuiltinTool = declareBuiltinTool(
    'services',
    'Your workspace’s service engines — Postgres, MySQL, MariaDB, Redis, MongoDB, Mailpit (SMTP + a web inbox), WebSockets (Sockudo, Pusher protocol; Laravel reads it through its reverb driver), Meilisearch, S3 (SeaweedFS), or a custom image. GENIE runs them: never run `docker` (or docker compose) yourself. '
        + 'Genie pulls the image, creates, starts and stops the container, and gives every terminal and site in this workspace the connection variables (DB_*, DATABASE_URL, REDIS_URL, MAIL_*, REVERB_*, MEILISEARCH_*, AWS_*…). '
        + 'Actions: `catalog` — the engines and versions Genie offers, with each image and variant (postgres: `pgvector`). '
        + '`update` {id} — the person approves a fresh pull of this engine’s existing image tag and recreation in place. The approval names every affected workspace/site/process. Name, data volumes, ports and credentials stay; a stopped engine stays stopped. '
        + '`list` — this workspace’s engines and the shared ones, with live status (Mailpit’s `inbox` is its web inbox; without one, `readMail` says what reads its mail); `inUse` marks the one of each kind the env comes from. '
        + '`env` — the variables a process here gets: names and values, secrets masked. '
        + '`logs` {id, tail?} — the last lines the engine wrote (default 500), credentials masked. '
        + '`exec` {command, cwd? (a folder in this workspace; default its root)} — run ONE command line (a migration, a seed, a database client) through the shell WITH this workspace’s current service variables; the person approves the command first; answers its exit code and output, every credential masked. Use it rather than reading Genie’s files for a password. '
        + '`add` {engine, version, variant?, scope: dedicated (default, this workspace only) | shared (one for the whole machine)} — the person approves it first and sees the image Genie will pull. A workspace’s own engine is the one its env comes from, before any shared one. '
        + 'Postgres with pgvector: `add` {engine: "postgres", version: "17", variant: "pgvector"} — on a shared one Genie creates the `vector` extension in this workspace’s database (its role cannot). '
        + '`createDatabase` {id, name} — on a SHARED Postgres this workspace uses, another database of its own (a test database, say): the person approves it, then Genie creates it as the engine’s superuser, owned by this workspace’s role (its role cannot create one), reachable by no other workspace; on pgvector, with `vector` in it. `name`: lower-case letters, digits and underscores, starting with a letter or underscore, at most 63; not ws_… or pg_…. Refused, with the reason, for a name that exists, an engine that is not a shared Postgres, or one this workspace does not use. The env still names the workspace’s own database: connect to the new one by its name. '
        + 'A custom image: `add` {engine: "custom", image, port (the one it listens on inside), env?, name?, kind? (postgres | mysql | mariadb | redis | mongo: the env then carries that engine’s DB_*/REDIS_*… from the image’s own POSTGRES_USER/POSTGRES_PASSWORD/POSTGRES_DB…)} — always dedicated; the person sees the image before anything is pulled; re-added under the same name it keeps its port. '
        + '`use` {id} — make this engine the one of its kind this workspace’s env comes from (attaches a detached shared one again); the person approves it. '
        + '`detach` {id} — a SHARED engine stops giving this workspace its env; its database and data stay; the person approves it. '
        + '`start` / `stop` {id} — this workspace’s own engines (a shared one is started, never stopped, by an agent). '
        + '`startDocker` — if YOU need Docker and it is not running, ask here: Genie starts it and answers once it is up. Never start Docker Desktop from a shell: what your shell starts ends when you are stopped, and every workspace’s databases with it. '
        + '`remove` {id} — the person approves it; the data is ALWAYS kept (deleting data is the person’s alone, in the Services tab). On the shared WebSockets engine it removes only THIS workspace’s app.',
    {
        type: 'object',
        properties: {
            terminalId: MIRRORED_TERMINAL_ID,
            action: { type: 'string', enum: ['catalog', 'list', 'env', 'logs', 'exec', 'add', 'createDatabase', 'use', 'detach', 'start', 'startDocker', 'stop', 'update', 'remove'] },
            command: { type: 'string', description: 'exec: the command line to run, as you would type it (&&, pipes and quoting work).' },
            cwd: { type: 'string', description: 'exec: the folder to run it in, inside this workspace (default the workspace root).' },
            engine: { type: 'string', description: 'add: the engine, as `catalog` names it (postgres, mysql, mariadb, redis, mongo, mailpit, websockets, meilisearch, seaweedfs, custom).' },
            version: { type: 'string', description: 'add: a version `catalog` lists for that engine (postgres: 14–17). Not for custom.' },
            variant: { type: 'string', description: 'add: a variant `catalog` lists for that engine — postgres: "pgvector" (pgvector/pgvector:pg<version>).' },
            kind: { type: 'string', enum: ['postgres', 'mysql', 'mariadb', 'redis', 'mongo'], description: 'add (custom): the engine the image IS, so this workspace gets that engine’s env (DB_*, PG*, DATABASE_URL…) from it with its live port.' },
            scope: { type: 'string', enum: ['dedicated', 'shared'], description: 'add: dedicated (this workspace only; the default) or shared (one engine for every workspace on this machine). An engine `catalog` lists as shared only (WebSockets, Mailpit, S3) is always shared.' },
            image: { type: 'string', description: 'add (custom): the image to run, e.g. registry.example/team/app:1.' },
            port: { type: 'number', description: 'add (custom): the port the image listens on inside its container.' },
            env: { type: 'object', description: 'add (custom): NAME: value strings for the container — and this workspace’s processes.' },
            name: { type: 'string', description: `add (custom): a short name (lowercase, digits, hyphens); default "${DEFAULT_CUSTOM_NAME}". createDatabase: the new database’s name (lower-case letters, digits, underscores; not ws_… or pg_…).` },
            id: { type: 'string', description: 'logs / createDatabase / use / detach / start / stop / update / remove: the engine’s id, from `list`.' },
            tail: { type: 'number', description: 'logs: how many of the last lines (default 500, at most 5000).' },
            deleteData: { type: 'boolean', description: 'Never true: an agent cannot delete a service’s data.' },
        },
        required: ['action'],
    },
    'Services'
);
export const SITES_TOOL: BuiltinTool = declareBuiltinTool(
    'sites',
    'Your workspace’s sites, served by Genie at https://<name>.gen — `<name>` one or more labels: `web`, or `web.acme` (Genie’s default is `<folder>.<workspace>`). GENIE runs them — the dev server (or the static / PHP server) and the front door — and gives every process the workspace’s service variables; never start a server with `docker`, or keep one running in a terminal, for this. '
        + 'Sites are never served from sandbox/ (it holds throwaway work): build a site in repos/<name> and serve it from there. '
        + 'A site is only for something that keeps running, a site the workspace actually uses: not for smoke tests, quick checks, previews of unmerged work, or anything started to look at once and then torn down. A test runs in the project’s own test setup (its CI or test machines), not as a Genie site. '
        + 'Actions: `list`. '
        + '`status` {site} — the site and each of its processes as Genie sees them now. '
        + '`detect` {repoPath?} — what Genie WOULD serve for a folder (mode, dev server, built directory, default name); nothing is started or written. '
        + '`add` {name?, repoPath? (a folder in this workspace; default its root), mode? proxy | static | php, devCommand? (put {port} where the port goes — Genie picks it), stack? laravel | node | django | go, hostPort? (a server you already run), root? (static/php: the folder to serve), spa?, phpVersion? (php: a PHP version Genie manages, like 8.4 or 8.4.26; absent = the PHP on PATH)} — anything left out takes the defaults Genie detects from the folder, exactly as the Hosting tab’s form does, and it is kept in the workspace’s project.json. '
        + '`start` / `stop` / `restart` {site} — by id, name or host. '
        + '`logs` {site, lines?} — the end of each of its processes’ output (default 200 lines), still there after a crash. '
        + '`open` {site} — opens it in Genie’s browser for the person, and answers its URL. '
        + '`update` {site, and any of name, repoPath, mode, devCommand, stack, hostPort, root, spa, phpVersion ("" = back to the PHP on PATH)} — the Hosting tab’s Edit: the person approves it, then it is written to project.json and served as changed. '
        + '`remove` {site} — the person approves it; the folder and its files are never touched. '
        + 'Adding, renaming or removing a site may need the person’s administrator permission for the hosts file: Genie asks them in its Deck and never raises the prompt on its own; the site works in Genie’s browser meanwhile. '
        + 'Only in a trusted workspace: an untrusted one’s agents cannot change its services or sites.',
    {
        type: 'object',
        properties: {
            terminalId: MIRRORED_TERMINAL_ID,
            action: { type: 'string', enum: ['list', 'status', 'detect', 'add', 'start', 'stop', 'restart', 'logs', 'open', 'update', 'remove'] },
            site: { type: 'string', description: 'status / start / stop / restart / logs / open / update / remove: the site’s id, name or host, from `list`.' },
            name: { type: 'string', description: 'add / update: one or more hostname labels separated by dots (a-z, 0-9, hyphens); the site is https://<name>.gen.' },
            repoPath: { type: 'string', description: 'detect / add / update: the folder to serve, inside this workspace (relative to its root, or absolute).' },
            mode: { type: 'string', enum: ['proxy', 'static', 'php'] },
            devCommand: { type: 'string', description: 'add / update (proxy): the dev server Genie runs, with {port} where the port goes.' },
            stack: { type: 'string', enum: ['laravel', 'node', 'django', 'go'] },
            hostPort: { type: 'number', description: 'add / update (proxy): a port a server you already run listens on; Genie starts nothing. On update, a devCommand replaces it.' },
            root: { type: 'string', description: 'add / update (static / php): the folder to serve, relative to repoPath (dist, public…).' },
            spa: { type: 'boolean', description: 'add / update (static): serve index.html for unknown paths.' },
            phpVersion: { type: 'string', description: 'add / update (php): the PHP version the site runs — one Genie manages (8.4 or 8.4.26: the newest patch of that line; =8.4.26: that patch alone, without later security fixes); a version it does not manage is refused, nothing asked. Absent on add = the PHP on PATH; on update = kept; "" = back to the PHP on PATH.' },
            lines: { type: 'number', description: 'logs: how many lines from the end of each process’s output (default 200).' },
        },
        required: ['action'],
    },
    'Sites'
);
/** This module's tools, in the order its factory returns them. */
export const HOSTING_TOOLS: readonly BuiltinTool[] = [SERVICES_TOOL, SITES_TOOL];
