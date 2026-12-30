import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { encodeLine, JsonRpcPeer, launchProvider, NdjsonFramer, RPC_INVALID_REQUEST, RPC_METHOD_NOT_FOUND, RpcError } from '@particle-academy/prism-acp';
import type { AccountRecord } from '../core/accounts.js';
import { HIDDEN, maskCommand } from '../core/command-mask.js';
import { CODEX_REVIEW, CodexTooOld } from '../core/compliance/review-rules.js';
import { compareVersions } from '../core/host-version.js';
import { providerOnPath } from '../core/provider-program.js';
import { cliVersion } from '../core/startup-updates.js';
import { legacyProviderHomes } from './paths.js';
import { providerBinary, providerLaunchOptions, realProgramPorts } from './session-host.js';

/**
 * HOW A REVIEW WITH CODEX IS HELD, AND THE CHECK THAT IT IS (Tynn #1461). Linux only, Codex 0.180.0 and newer. Measured there with the
 * real CLI and a stand-in model:
 *
 * - A permission profile of Codex's own, given on the command line, lets a command read the workspace and the system's programs, and
 *   nothing else: no write, no network. It holds over the person's and the project's settings. The machine's own settings
 *   (/etc/codex/managed_config.toml) hold over it, and on a machine without user namespaces it cannot run at all.
 * - An unknown `-c` setting ends Codex at once. So the id that finds the session's processes again is in the profile's name, which is
 *   new for each review: no profile of the person's or the project's has it.
 * - It has only the tools it needs: what Codex offers beside them is switched off, over the person's and the project's settings (Tynn #1586).
 * - A `sandbox` given to the conversation takes the profile away, so none is given.
 */

/** Its launch: the same for the check and for the session. */
export interface CodexReviewLaunch {
    readonly binary?: string;
    readonly binaryArgs: readonly string[];
    readonly parentEnv: Readonly<Record<string, string>>;
    readonly allowEnv: readonly string[];
}

/** Variables that are for the files that say whom to trust. What is in such a file is not looked at. */
const CERTIFICATES = ['CODEX_CA_CERTIFICATE', 'SSL_CERT_FILE', 'SSL_CERT_DIR'];
/**
 * ALL THAT CODEX ITSELF IS GIVEN of Genie's environment. PATH: its npm program starts with `node`. HOME and CODEX_HOME: its sign-in and
 * settings. The language of its words. The proxies and the certificates: without them it does not reach its provider where one is
 * needed.
 */
const FOR_CODEX = ['PATH', 'HOME', 'CODEX_HOME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', ...CERTIFICATES];
/**
 * The tools a review does not need, and what says that each is off. ONE LIST: it is said at the launch and to the conversation, and looked at
 * before a review starts.
 */
export const TOOLS_OFF = { 'features.apps': false, 'features.multi_agent': false, 'features.multi_agent_v2': false, 'features.goals': false, web_search: 'disabled' } as const;
/** What of that a command in the review may have too. PATH is not Genie's there: see `COMMAND_PATH`. */
const FOR_ITS_COMMANDS = new Set(['PATH', 'LANG', 'LC_ALL', 'LC_CTYPE']);
/** The one variable its commands are given: where the system's programs are, git and the shell among them. They need no home. */
const COMMAND_PATH = '/usr/local/bin:/usr/bin:/bin';

const CHECK_MS = 30_000;

export const codexReviewProfile = (id: string): string => `genie-review-${id}`;

const real = (path: string): string => { try { return realpathSync(path); } catch { return path; } };

/**
 * What of Codex itself its sandbox has to read: it starts itself again inside it. The folder of the npm package with this system's
 * program, or the program alone when it is no npm package.
 */
export function codexProgramRead(program: string, arch: string = process.arch, exists: (path: string) => boolean = existsSync, realpath: (path: string) => string = real): string {
    const file = realpath(program), own = dirname(dirname(file));
    if (basename(file) !== 'codex.js' || basename(own) !== 'codex') return file;
    const name = `codex-linux-${arch}`;
    const found = [join(own, 'node_modules', '@openai', name), join(dirname(own), name)].find(exists);
    return found === undefined ? own : realpath(found);
}

const toml = (value: string): string => JSON.stringify(value);

/** The launch of one review: its profile, its environment, and the chosen account's folder. */
export function codexReviewLaunch(id: string, account?: Pick<AccountRecord, 'configDir'>, env: Readonly<Record<string, string | undefined>> = process.env): CodexReviewLaunch {
    const configured = providerBinary('codex', env), launch = providerLaunchOptions(configured, {}, { execPath: process.execPath, electron: Boolean(process.versions.electron) });
    const program = configured ?? providerOnPath('codex', realProgramPorts(env)), profile = codexReviewProfile(id);
    const homes = [...new Set([legacyProviderHomes(env).codex, ...(account?.configDir === undefined ? [] : [account.configDir])])].filter((home) => existsSync(home));
    const parentEnv: Record<string, string> = {};
    for (const [name, value] of Object.entries(env)) if (value !== undefined && FOR_CODEX.includes(name.toUpperCase()) && (name.toUpperCase() !== 'CODEX_HOME' || account?.configDir === undefined)) parentEnv[name] = value;
    if (account?.configDir !== undefined) parentEnv['CODEX_HOME'] = account.configDir;
    // Genie's own program stands in for `node` where a script is what runs.
    const asNode = launch.allowEnv?.includes('ELECTRON_RUN_AS_NODE') === true;
    if (asNode) parentEnv['ELECTRON_RUN_AS_NODE'] = '1';
    // The most exact path wins, so these hold inside the workspace too.
    const files = [`":root"="deny"`, `":minimal"="read"`, `":workspace_roots"={"."="read"}`, ...homes.map((home) => `${toml(home)}="deny"`), ...(program === null || program === undefined ? [] : [`${toml(codexProgramRead(program))}="read"`])];
    const settings = [
        `default_permissions=${toml(profile)}`, `permissions.${profile}.filesystem={${files.join(',')}}`, `permissions.${profile}.network.enabled=false`,
        'shell_environment_policy.inherit="none"', `shell_environment_policy.set={PATH=${toml(COMMAND_PATH)}}`, ...Object.entries(TOOLS_OFF).map(([name, value]) => `${name}=${JSON.stringify(value)}`),
    ];
    return {
        ...(launch.binary === undefined ? {} : { binary: launch.binary }), binaryArgs: [...(launch.binaryArgs ?? []), ...settings.flatMap((s) => ['-c', s])],
        parentEnv, allowEnv: [...(asNode ? ['ELECTRON_RUN_AS_NODE'] : []), ...CERTIFICATES],
    };
}

type Table = Readonly<Record<string, unknown>>;
/** One server of the settings, off. Codex wants to hear again what it is. */
const off = (server: Table): Table => ({ ...(typeof server['command'] === 'string' ? { command: server['command'], ...(Array.isArray(server['args']) ? { args: server['args'] } : {}) } : { url: server['url'] }), enabled: false });
const table = (value: unknown): Table => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Table : {});

/** Whether Codex's own settings, as it reads them, have a tool on that is off in a review. One with a word of its own is off by that word alone. */
const toolOn = (config: Table): boolean => Object.entries(TOOLS_OFF).some(([name, value]) => {
    if (!name.startsWith('features.')) return config[name] !== value;
    const now = table(config['features'])[name.slice('features.'.length)];
    return now === true || table(now)['enabled'] === true;
});

/** The same by Codex's own list of what is on: whether one is, and those it does not say to be off. */
function toolsListed(data: unknown): { readonly on: boolean; readonly missing: readonly string[] } {
    const listed = new Map((Array.isArray(data) ? data : []).map((one) => [table(one)['name'], table(one)['enabled']]));
    const names = Object.keys(TOOLS_OFF).filter((name) => name.startsWith('features.')).map((name) => name.slice('features.'.length));
    return { on: names.some((name) => listed.get(name) === true), missing: names.filter((name) => typeof listed.get(name) !== 'boolean') };
}

/** A version that does not know the question for its list lists nothing; any other failure stays one. */
function notKnown(error: unknown): null {
    if (error instanceof RpcError && [RPC_METHOD_NOT_FOUND, RPC_INVALID_REQUEST].includes(error.code)) return null;
    throw error;
}

/** Runs Codex so and lets `use` have it; it is ended, with all it started, before this settles. */
async function runOnce<T>(launch: CodexReviewLaunch, cwd: string, args: readonly string[], ms: number, use: (io: { readonly out: (listener: (chunk: Buffer) => void) => void; readonly write: (line: string) => void; readonly ended: Promise<void>; /** The end of what it wrote beside its answers, once it has ended by itself. */ readonly lastWords: () => string }) => Promise<T>): Promise<T> {
    const run = launchProvider(launch.binary ?? 'codex', [...launch.binaryArgs, ...args], { cwd, env: { ...launch.parentEnv } });
    const io = run.io ?? run.child;
    io.stdin?.on('error', () => undefined);
    let err = '', stopped = false, left = false;
    io.stderr?.on('data', (chunk: Buffer) => { err = (err + chunk.toString('utf8')).slice(-4_000); });
    const ended = run.started.then(() => run.closed ?? new Promise<void>((done) => { run.child.once('close', () => done()); }));
    ended.then(() => { left = !stopped; }, () => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, failed) => { timer = setTimeout(() => failed(new Error('no answer in time')), ms); });
    try {
        return await Promise.race([late, use({ out: (listener) => { io.stdout?.on('data', listener); }, write: (line) => { io.stdin?.write(line); }, ended, lastWords: () => (left ? err : '') })]);
    } finally {
        stopped = true;
        clearTimeout(timer);
        await run.stop({ graceMs: 0 }).catch(() => undefined);
    }
}

async function versionOf(launch: CodexReviewLaunch, cwd: string, ms: number): Promise<string | null> {
    let text = '';
    await runOnce(launch, cwd, ['--version'], ms, async ({ out, ended }) => { out((chunk) => { text += chunk.toString('utf8'); }); await ended; });
    return cliVersion(text);
}

/** What a command in the review can do, said by one that tries: `$1` is Codex's own folder, `$2` the workspace. */
const TRY = '[ -r "$2" ] && echo reads-the-workspace; [ -n "$(ls -A "$1" 2>/dev/null)" ] && echo reads-outside; [ -w "$2" ] && echo writes; env | while IFS="=" read -r name rest; do echo "has $name"; done';

/** The names of what is so. */
const named = (found: Readonly<Record<string, boolean>>): string[] => Object.keys(found).filter((name) => found[name]);

/**
 * A variable that this person's provider reads and a review does not pass, or null. Its key is always needed; a header is left out where
 * its variable is not set, in every session.
 */
function variableMissing(config: Table, launch: CodexReviewLaunch, env: Readonly<Record<string, string | undefined>> = process.env): string | null {
    const provider = table(table(config['model_providers'])[String(config['model_provider'])]);
    const headers = Object.values(table(provider['env_http_headers'])).filter((name) => typeof name === 'string' && env[name] !== undefined);
    return [provider['env_key'], ...headers].find((name): name is string => typeof name === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(name) && launch.parentEnv[name] === undefined) ?? null;
}

/** Why the look failed, for the log of the host: the message alone, without what Codex was launched with. */
function causeOf(error: unknown, launch: CodexReviewLaunch): string {
    const given = [...Object.values(launch.parentEnv), ...launch.binaryArgs].filter((value) => value.length > 3).sort((a, b) => b.length - a.length);
    const said = given.reduce((text, value) => text.split(value).join(HIDDEN), error instanceof Error ? error.message : String(error));
    return maskCommand(said.replace(/\s+/g, ' ').trim(), Object.entries(launch.parentEnv));
}

/**
 * BEFORE A REVIEW STARTS: Codex, launched exactly as the review will be, says which profile a conversation has, and a command under it
 * is tried. It throws, in words for the person, unless every one of them was shown. Nothing is asked of a model. Its answer: every MCP
 * server that Codex would start there, by Codex's own reading. The person is told what it means for the review; `log` gets the cause.
 */
export async function codexReviewReady(launch: CodexReviewLaunch, cwd: string, id: string, ms: number = CHECK_MS, log?: (line: string) => void): Promise<string[]> {
    const failed = (error: unknown): void => { log?.(`A review with Codex did not start: ${causeOf(error, launch)}`); };
    let version: string | null = null;
    try {
        version = await versionOf(launch, cwd, ms);
        if (version === null) failed(new Error('no version in its answer'));
    } catch (error) { failed(error); }
    if (version === null) throw new Error(CODEX_REVIEW.unknown);
    if (compareVersions(version, CODEX_REVIEW.from) < 0) throw new CodexTooOld(CODEX_REVIEW.old(version));
    const profile = codexReviewProfile(id);
    let lastWords = (): string => '';
    const seen = await runOnce(launch, cwd, ['app-server', '--listen', 'stdio://'], ms, async ({ out, write, ended, lastWords: words }) => {
        lastWords = words;
        const framer = new NdjsonFramer(), peer = new JsonRpcPeer({ send: (message) => { write(encodeLine(message)); } });
        out((chunk) => { for (const frame of framer.push(chunk)) if (frame.ok) void peer.receive(frame.value); });
        ended.then(() => { peer.fail(new Error('it ended')); }, (error: Error) => { peer.fail(error); });
        const home = table(await peer.request('initialize', { clientInfo: { name: 'genie-review', version: '1' }, capabilities: { experimentalApi: true } }))['codexHome'];
        peer.notify('initialized');
        const config = table(table(await peer.request('config/read', { cwd, includeLayers: false }))['config']);
        const servers = table(config['mcp_servers']);
        if (config['default_permissions'] !== profile) return { why: CODEX_REVIEW.replaced, servers, limits: ['the profile in the settings'] };
        // What a company puts over everything holds over the launch too.
        if (toolOn(config)) return { why: CODEX_REVIEW.replaced, servers, limits: ['the tools in the settings'] };
        // Codex's own list has to say the same. A version that has no word for one of them is one Genie does not know yet.
        const { on, missing } = toolsListed(table(await peer.request('experimentalFeature/list', { limit: 1_000 }).catch(notKnown))['data']);
        if (on) return { why: CODEX_REVIEW.replaced, servers, limits: ['the tools Codex has on'] };
        if (missing.length > 0) return { why: CODEX_REVIEW.notYet(version), servers, limits: missing.map((name) => `${name} is not in the list of Codex`) };
        const variable = variableMissing(config, launch);
        if (variable !== null) return { why: CODEX_REVIEW.needs(variable), servers, limits: [] };
        // A command first: where Codex's sandbox cannot run, no conversation starts either, and this one says it plainly.
        const tried = table(await peer.request('command/exec', { command: ['/bin/sh', '-c', TRY, 'sh', String(home), cwd], cwd, timeoutMs: ms }));
        const said = String(tried['stdout'] ?? '').split('\n').map((line) => line.trim());
        if (tried['exitCode'] !== 0 || !said.includes('reads-the-workspace')) return { why: CODEX_REVIEW.noSandbox, servers, limits: ['the sandbox does not run'] };
        // Checked at a moment when an empty answer can only mean it was kept out.
        const shown = typeof home === 'string' && readdirSync(home).length > 0;
        const through = FOR_CODEX.filter((name) => !FOR_ITS_COMMANDS.has(name) && said.some((line) => line.toUpperCase() === `HAS ${name}`));
        const open = [...named({ 'own folder empty': !shown, 'reads outside': said.includes('reads-outside'), writes: said.includes('writes') }), ...through.map((name) => `variable ${name}`)];
        if (open.length > 0) return { why: CODEX_REVIEW.notHeld, servers, limits: open };
        const thread = table(await peer.request('thread/start', { cwd, approvalPolicy: 'never', ephemeral: true, config: { mcp_servers: Object.fromEntries(Object.entries(servers).map(([name, server]) => [name, off(table(server))])) } }));
        const sandbox = table(thread['sandbox']);
        const wider = named({
            'the profile of the conversation': table(thread['activePermissionProfile'])['id'] !== profile,
            'the sandbox of the conversation': sandbox['type'] !== 'readOnly',
            'the network of the conversation': sandbox['networkAccess'] !== false,
            'the approval of the conversation': thread['approvalPolicy'] !== 'never',
        });
        return { why: wider.length > 0 ? CODEX_REVIEW.replaced : null, servers, limits: wider };
    }).catch((error: unknown) => {
        // Codex ends at a setting it does not know: a later one may have another name for a tool that is off here.
        const unknown = /unknown (?:configuration field|feature)/i.test(lastWords());
        failed(unknown ? new Error('it does not know a setting of the review') : error);
        return { why: unknown ? CODEX_REVIEW.notYet(version) : CODEX_REVIEW.notHeld, servers: {}, limits: [] };
    });
    if (seen.limits.length > 0) log?.(`A review with Codex did not start, not shown: ${seen.limits.join(', ')}`);
    if (seen.why !== null) throw new Error(seen.why);
    return Object.keys(seen.servers);
}
