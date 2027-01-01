import { BUILT_IN_MCP_SERVERS, mcpOffFor, REQUIRED_MCP, type McpChoices } from './agent-mcp.js';

/**
 * AN AGENT'S APP MCP SERVERS (Tynn #1033; the owner, 2026-11-22: "Genie agents need to be able to use mcp connections
 * locally made by apps they are building on a per agent basis that is configurable in the agent settings").
 *
 * Per agent, on its record (`appMcp`), each one of:
 *
 * - `{ name, site, path }`: one of its workspace's Genie sites (by id) and the path its app serves MCP on. The address is not
 *   kept: it is looked up at each session start in the router's table (`routes()`), because a site may come up on another port.
 * - `{ name, url }`: a loopback address the person typed, or the default agent asked for and the person allowed.
 *
 * LOCAL ONLY, AND NO KEYS: an address off this computer is refused, and so is anything that would carry a key (one in the
 * address, a query, headers, a token).
 * NONE IN A WORKSPACE THAT IS NOT TRUSTED: an app's server is the app's own code acting as the agent's tools.
 *
 * Each is switched on and off like any server (core/agent-mcp.ts mcpOffFor): one that is off is not handed over at all. They
 * are handed after Genie's own servers and never in place of one (main/session-host.ts `appMcpServersFor`).
 */
export type AppMcpEntry =
    | { readonly name: string; readonly site: string; readonly path: string }
    | { readonly name: string; readonly url: string };

/** A site of the workspace as this module needs it (main/site-manager.ts SiteInfo). */
export interface AppSite { readonly id: string; readonly name: string; readonly host: string }
/** A running background process as this module needs it. `said`: what its run of now printed. */
export interface AppProcess { readonly id: string; readonly name: string; readonly command: string; readonly said?: string | undefined }
/** The router's table (core/gen-router.ts GenRoute): `<name>.gen → 127.0.0.1:<port>` for every site that is up. */
export interface AppRoute { readonly host: string; readonly target: string }

/** What answered at an address: an MCP server; something that wants a key first; nothing that speaks MCP. */
export type AppMcpAnswer = 'answers' | 'locked' | 'silent';
/** One of the agent's own, as its settings show it. */
export type AppMcpState = AppMcpAnswer | 'not-running' | 'site-gone' | 'invalid' | 'not-asked';

/** Somewhere an MCP server may be: a running site, or a port of a running process. */
export interface AppMcpPlace {
    readonly kind: 'site' | 'process';
    /** Whose it is: the site's address, or the process's name. */
    readonly label: string;
    /** Where it is reached, as the person reads it. */
    readonly url: string;
    /** The address asked. */
    readonly ask: string;
    /** What an add of it names (`parseAppMcpEntry`). */
    readonly add: AppMcpAdd;
}
export type AppMcpAdd = { readonly name?: string; readonly site?: string; readonly path?: string; readonly url?: string };
export type AppMcpChange = { readonly add: AppMcpAdd } | { readonly remove: string };
/** An MCP server found in the workspace that the agent does not have. */
export interface AppMcpFound extends Omit<AppMcpPlace, 'ask'> { readonly state: 'answers' | 'locked' }
/** An agent's app servers as they are now (`agents.appMcp`). */
export interface AppMcpView {
    readonly trusted: boolean;
    readonly servers: readonly { readonly name: string; readonly address: string; readonly state: AppMcpState }[];
    readonly found: readonly AppMcpFound[];
    /** The running sites and processes that were asked and serve no MCP at `/mcp`. */
    readonly silent: readonly string[];
}

/** prism-acp's `McpServer`, http: the shape handed to a session. */
export interface AppMcpServer { type: 'http'; name: string; url: string; headers: { name: string; value: string }[] }

export const DEFAULT_APP_MCP_PATH = '/mcp';
/** The most ports of one process that are asked: one that prints many addresses (a proxy) is not asked at each of them. */
export const PROCESS_PORTS_MOST = 8;
/** The names of the servers Genie hands a session itself. */
const RESERVED: readonly string[] = [...REQUIRED_MCP, ...BUILT_IN_MCP_SERVERS.map((s) => s.name)];
const NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const PATH = /^\/[A-Za-z0-9._~\/-]{0,199}$/;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const INPUT_KEYS = new Set(['name', 'site', 'path', 'url']);

export const APP_MCP_WORDS = {
    title: 'From apps in this workspace',
    note: (agent: string) => `MCP servers that the apps here serve, for ${agent} alone. A change applies the next time ${agent} starts a session.`,
    localOnly: 'Only an address on this computer: a site of this workspace (https://name.gen/mcp), or http://localhost or http://127.0.0.1 with its port.',
    noSecrets: 'An address with a key in it cannot be added: no password, no “?” part, no headers and no token.',
    noSite: (site: string) => `This workspace has no site “${site}”.`,
    what: 'Name a site of this workspace, or a local address.',
    path: 'The path starts with / and has no spaces, like /mcp.',
    name: 'A name has letters, digits, dots, dashes and underscores only, 64 at most.',
    reserved: (name: string) => `“${name}” is the name of a server Genie gives every agent. Choose another.`,
    taken: (name: string) => `It has an MCP server named “${name}” already. Choose another name.`,
    has: (name: string) => `It has the MCP server at this address already, named “${name}”.`,
    unknown: (name: string) => `It has no app MCP server named “${name}”.`,
    change: 'Say what to add, or which one to remove.',
    untrusted: 'This workspace is not trusted, so its agents get no MCP server of its apps.',
    state: { answers: 'Running', locked: 'Wants a key', silent: 'No answer', 'not-running': 'Site not running', 'site-gone': 'Site removed', invalid: 'Not a local address', 'not-asked': 'Not asked: workspace not trusted' } satisfies Record<AppMcpState, string>,
    about: {
        answers: 'It answers now.',
        locked: 'It answers, but asks for a key. Genie cannot give it one yet.',
        silent: 'Nothing answers there as an MCP server now. The agent starts all the same.',
        'not-running': 'Its site is not running. Until it runs, the agent starts without this server.',
        'site-gone': 'The site it belonged to is no longer in this workspace.',
        invalid: 'Its saved address is not one on this computer, so the agent is not given it.',
        'not-asked': 'Genie asks nothing of the apps of a workspace that is not trusted.',
    } satisfies Record<AppMcpState, string>,
    saved: (agent: string) => `Saved. It applies the next time ${agent} starts a session.`,
    add: 'Add',
    remove: 'Remove',
    look: 'Look again',
    looking: 'Looking at the sites and processes that run here…',
    found: 'Found here',
    silentHere: (who: readonly string[]) => `No MCP server at /mcp: ${who.join(', ')}. If one has another path, type its address below.`,
    nothingRuns: 'No other MCP server was found: no site or process that could serve one runs here now.',
    urlLabel: 'Address of an MCP server on this computer',
    urlPlaceholder: 'http://127.0.0.1:8000/mcp',
} as const;

type Refused = { ok: false; reason: string };
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 64) || 'app';
const findSite = (sites: readonly AppSite[], key: string): AppSite | undefined => sites.find((s) => s.id === key || s.name === key || s.host === key.toLowerCase());
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

function nameRefusal(name: string): string | null {
    if (!NAME.test(name)) return APP_MCP_WORDS.name;
    return RESERVED.some((r) => same(r, name)) ? APP_MCP_WORDS.reserved(name) : null;
}

/** An http(s) address with nothing in it that could be a key. `null`: no such address. */
function plainUrl(raw: string): URL | 'secret' | null {
    let url: URL;
    try { url = new URL(raw); } catch { return null; }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.username !== '' || url.password !== '' || /[?#]/.test(raw) ? 'secret' : url;
}

/** The port an address names; one typed out counts also where it is its scheme's own (80, 443), which `URL` leaves out. */
const portOf = (raw: string, url: URL): string => url.port || (/^https?:\/\/(?:\[[^/]*\]|[^/:]*):0*(80|443)(?:\/|$)/i.exec(raw.trim())?.[1] ?? '');

type WithApps = McpChoices & { readonly appMcp?: readonly AppMcpEntry[] | undefined };
/** The agent's own, as far as its list is whole: the record is a file, and what is damaged in it is not read. */
export function appMcpOf(record: WithApps): readonly AppMcpEntry[] {
    const list: unknown = record.appMcp;
    return !Array.isArray(list) ? [] : list.filter((e: Record<string, unknown> | null) => typeof e?.['name'] === 'string' && (typeof e['url'] === 'string' || (typeof e['site'] === 'string' && typeof e['path'] === 'string')));
}

/** Gives each wanted name as it is, or with a number behind it: never Genie's own, and none that the agent has or that was given out before. */
function freeNames(record: WithApps): (wanted: string) => string {
    const names = new Set([...RESERVED, ...appMcpOf(record).map((e) => e.name), ...(record.mcpSeen ?? [])].map((n) => n.toLowerCase()));
    return (wanted) => { let name = wanted; for (let n = 2; names.has(name); n += 1) name = `${wanted.slice(0, 60)}-${n}`; names.add(name); return name; };
}

/**
 * What someone asked to add, checked: the entry kept on the record, or the refusal in words. `sites` are the agent's
 * workspace's: a site elsewhere is "no site" here. Without a name given it gets one that is free for `record`.
 */
export function parseAppMcpEntry(input: unknown, sites: readonly AppSite[], record: WithApps = {}): { ok: true; entry: AppMcpEntry } | Refused {
    const no = (reason: string): Refused => ({ ok: false, reason });
    if (input === null || typeof input !== 'object' || Array.isArray(input)) return no(APP_MCP_WORDS.what);
    const raw = input as Record<string, unknown>;
    if (Object.keys(raw).some((key) => !INPUT_KEYS.has(key) && raw[key] !== undefined)) return no(APP_MCP_WORDS.noSecrets);
    const site = str(raw.site), url = str(raw.url), given = str(raw.name);
    if ((site === undefined) === (url === undefined)) return no(APP_MCP_WORDS.what);

    const forSite = (key: string, path: string) => {
        const found = findSite(sites, key);
        if (!found) return no(APP_MCP_WORDS.noSite(key));
        if (/[?#]/.test(path)) return no(APP_MCP_WORDS.noSecrets);
        if (!PATH.test(path)) return no(APP_MCP_WORDS.path);
        const name = given ?? freeNames(record)(slug(found.name)), refused = nameRefusal(name);
        return refused !== null ? no(refused) : { ok: true as const, entry: { name, site: found.id, path } };
    };
    if (site !== undefined) return forSite(site, str(raw.path) ?? DEFAULT_APP_MCP_PATH);
    if (raw.path !== undefined) return no(APP_MCP_WORDS.what);
    const parsed = plainUrl(url!);
    if (parsed === 'secret') return no(APP_MCP_WORDS.noSecrets);
    if (parsed === null) return no(APP_MCP_WORDS.localOnly);
    const host = parsed.hostname.toLowerCase();
    if (host.endsWith('.gen')) return forSite(host, parsed.pathname === '/' ? DEFAULT_APP_MCP_PATH : parsed.pathname);
    const port = portOf(url!, parsed);
    if (!LOOPBACK.has(host) || port === '') return no(APP_MCP_WORDS.localOnly);
    if (!PATH.test(parsed.pathname)) return no(APP_MCP_WORDS.path);
    const name = given ?? freeNames(record)(`app-${port}`), refused = nameRefusal(name);
    return refused !== null ? no(refused) : { ok: true, entry: { name, url: `${parsed.protocol}//${host}:${port}${parsed.pathname}` } };
}

/** Where a kept one is, to tell two of the same place. */
const placeOf = (e: AppMcpEntry): string => ('url' in e ? e.url.replace('//localhost:', '//127.0.0.1:') : `${e.site} ${e.path}`);

/** What an agent keeps beside a server of this name: its switch, and that a session reported it. */
function withoutName<T extends McpChoices>(record: T, name: string): T {
    const drop = (list: readonly string[]) => list.filter((n) => n !== name);
    return { ...record, ...(record.mcpOff ? { mcpOff: drop(record.mcpOff) } : {}), ...(record.mcpOn ? { mcpOn: drop(record.mcpOn) } : {}), ...(record.mcpSeen ? { mcpSeen: drop(record.mcpSeen) } : {}) };
}

/**
 * The agent with one more. A name that another of its servers has is refused: to the provider the two would be one. An old
 * switch of that name goes, so what is added is on. An address it has already is refused too.
 */
export function withAppMcp<T extends WithApps>(record: T, entry: AppMcpEntry): { ok: true; record: T } | Refused {
    const now = appMcpOf(record), at = placeOf(entry), there = now.find((e) => placeOf(e) === at);
    if ([...now.map((e) => e.name), ...(record.mcpSeen ?? [])].some((name) => same(name, entry.name))) return { ok: false, reason: APP_MCP_WORDS.taken(entry.name) };
    if (there) return { ok: false, reason: APP_MCP_WORDS.has(there.name) };
    return { ok: true, record: { ...withoutName(record, entry.name), appMcp: [...now, entry] } };
}

/** The agent without the one of that name, and without what was kept beside it. */
export function withoutAppMcp<T extends WithApps>(record: T, name: unknown): { ok: true; record: T } | Refused {
    const key = typeof name === 'string' ? name.trim() : '', now = appMcpOf(record);
    if (!now.some((e) => e.name === key)) return { ok: false, reason: APP_MCP_WORDS.unknown(key) };
    return { ok: true, record: { ...withoutName(record, key), appMcp: now.filter((e) => e.name !== key) } };
}

const aPort = (raw: string | undefined): number[] => { const n = Number(raw); return raw !== undefined && /^\d{1,5}$/.test(raw) && n > 0 && n < 65536 ? [n] : []; };

/** The ports a process's own command names: its `PORT=`, and the one it is given. */
function commandPorts(p: AppProcess): number[] {
    const env = /(?:^|\s)PORT=(\d{1,5})(?=\s|$)/.exec(p.command)?.[1];
    const command = /(?:^|\s)(?:--port(?:=|\s+)|-p\s+|-S\s+(?:localhost|127\.0\.0\.1|0\.0\.0\.0):)(\d{1,5})(?=\s|$)/.exec(p.command)?.[1];
    return [...aPort(env), ...aPort(command)];
}

/** The ports a process says it listens on: the `PORT=` or the port in its command, then the local addresses it printed; `PROCESS_PORTS_MOST` at most. */
export function processPorts(p: AppProcess): number[] {
    const plain = (p.said ?? '').replace(/\u001b\[[0-9;]*m/g, '');
    const printed = [...plain.matchAll(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{1,5})(?!\d)/g)].flatMap((m) => aPort(m[1]));
    return [...new Set([...commandPorts(p), ...printed])].slice(0, PROCESS_PORTS_MOST);
}

/**
 * Where a kept entry is reached now, or why it is not. It is checked again: the record is a file that could have been changed.
 */
export function appMcpReach(entry: AppMcpEntry, sites: readonly AppSite[], routes: readonly AppRoute[]): { readonly url: string } | { readonly why: 'not-running' | 'site-gone' | 'invalid' } {
    if (nameRefusal(entry.name) !== null) return { why: 'invalid' };
    if ('site' in entry) {
        if (typeof entry.path !== 'string' || !PATH.test(entry.path)) return { why: 'invalid' };
        const site = sites.find((s) => s.id === entry.site);
        if (!site) return { why: 'site-gone' };
        const target = routes.find((r) => r.host === site.host)?.target;
        return target !== undefined && /^127\.0\.0\.1:\d+$/.test(target) ? { url: `http://${target}${entry.path}` } : { why: 'not-running' };
    }
    const url = typeof entry.url === 'string' ? plainUrl(entry.url) : null, port = url === null || url === 'secret' ? '' : portOf(entry.url, url);
    if (url === null || url === 'secret' || !LOOPBACK.has(url.hostname.toLowerCase()) || port === '' || !PATH.test(url.pathname)) return { why: 'invalid' };
    return { url: `${url.protocol}//${url.hostname}:${port}${url.pathname}` };
}

/**
 * Where to look for what the agent does not have: `/mcp` of each running site, then of each port of a running process. A port that
 * the command of another workspace's process (`elsewhere`) names, or that a site of one is on, is not offered: it may be theirs. One
 * such a process only printed is offered when the command of the process here names it: what is printed can be anyone's address.
 */
export function appMcpPlaces(record: WithApps, sites: readonly AppSite[], routes: readonly AppRoute[], processes: readonly AppProcess[], elsewhere: readonly AppProcess[] = []): AppMcpPlace[] {
    const have = appMcpOf(record), path = DEFAULT_APP_MCP_PATH, free = freeNames(record);
    const printed = new Set(elsewhere.flatMap(processPorts));
    const theirs = new Set([...elsewhere.flatMap(commandPorts), ...routes.filter((r) => !sites.some((s) => s.host === r.host)).map((r) => Number(r.target.split(':').at(-1)))]);
    const known = new Set(have.flatMap((e) => { const at = appMcpReach(e, sites, routes); return 'url' in at ? [at.url.replace('//localhost:', '//127.0.0.1:')] : []; }));
    const places: AppMcpPlace[] = [];
    const add = (ask: string, place: () => Omit<AppMcpPlace, 'ask'>) => { if (!known.has(ask)) { known.add(ask); places.push({ ...place(), ask }); } };
    for (const site of sites) {
        const at = appMcpReach({ name: 'a', site: site.id, path }, sites, routes);
        if ('url' in at) add(at.url, () => ({ kind: 'site', label: site.host, url: `https://${site.host}${path}`, add: { name: free(slug(site.name)), site: site.id, path } }));
    }
    for (const p of processes) for (const port of processPorts(p).filter((n) => !theirs.has(n) && (!printed.has(n) || commandPorts(p).includes(n)))) {
        const url = `http://127.0.0.1:${port}${path}`;
        add(url, () => ({ kind: 'process', label: p.name, url, add: { name: free(slug(p.name)), url } }));
    }
    return places;
}

/** A kept entry as a person reads it: `shop.gen/mcp`, or its address. */
export function appMcpAddress(entry: AppMcpEntry, sites: readonly AppSite[]): string {
    if ('url' in entry) return entry.url;
    return `${sites.find((s) => s.id === entry.site)?.host ?? 'a removed site, '}${entry.path}`;
}

/**
 * WHAT A SESSION IS HANDED, read at each launch: the agent's app servers that are on for it, each where it is now. One that is
 * not handed over says why (`left`), for the host's log; the agent starts without it.
 */
export function appMcpServersFor(
    record: WithApps,
    now: { readonly sites: readonly AppSite[]; readonly routes: readonly AppRoute[]; readonly trusted: boolean; readonly workspaceOff?: readonly string[] },
): { servers: AppMcpServer[]; left: { name: string; why: string }[] } {
    const off = new Set(mcpOffFor(record, now.workspaceOff ?? []));
    const servers: AppMcpServer[] = [], left: { name: string; why: string }[] = [];
    for (const entry of appMcpOf(record)) {
        const name = entry.name;
        if (off.has(name)) continue;
        if (!now.trusted) { left.push({ name, why: APP_MCP_WORDS.untrusted }); continue; }
        const at = appMcpReach(entry, now.sites, now.routes);
        if ('why' in at) left.push({ name, why: APP_MCP_WORDS.about[at.why] });
        else if (!servers.some((s) => same(s.name, name))) servers.push({ type: 'http', name, url: at.url, headers: [] });
    }
    return { servers, left };
}
