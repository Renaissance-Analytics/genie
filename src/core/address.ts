import { onceCalled } from './agent-folder.js';
import { councilRoute } from './council-page.js';
import { mailRoute } from './person-inbox.js';
import { formatRoute, parseRoute, WORKSPACE_VIEWS, type Route } from './route.js';

/**
 * GENIE'S ADDRESSES: genie://{workstation}/{workspace-slug}/{tab} (the owner, 2026-10-19: "this whole address is wrong. it
 * should be genie://{workstation}/{workspace-slug}/{tab}"; the grammar approved in q_6ac7e66d):
 *
 * ```
 * genie://alphar/tynn-ai                      a workspace — its Dashboard (…/dashboard says the same)
 * genie://alphar/tynn-ai/settings             its Settings; …/github, …/terminals; a designed tab by its slug (…/ops-board)
 * genie://alphar/tynn-ai/atlas                an agent's tab; its own sub-tab after it (…/atlas/changes)
 * genie://alphar/tynn-ai/@dashboard           an agent whose NAME is a tab word
 * genie://alphar/genie                        genie's own agent
 * genie://alphar/dashboard | deck | hosting | settings/{section} | knowledge | flows | toolchain | inbox | browser
 * genie://alphar/mail | mail/{message}         the Inbox (Genie Mail), and one mail in it
 * …/tynn-ai/dashboard?files=src/a.ts&line=42  the file panel: a query, because it is a panel and not a tab
 * ```
 *
 * No `chat=` anywhere (the chat follows the view), no ULIDs. The app keeps its INTERNAL routes (ids; core/route.ts) —
 * this is the translation at the edge: what the hash holds and the title bar shows. An internal route Genie cannot name
 * yet (an unknown id, the snapshot not read) is left as it is, never written as a wrong address; an OLD address
 * (`genie://workspace/<id>…`) is understood as it is, and the app rewrites it.
 */

export interface AddressWorkspace {
    readonly id: string;
    readonly name?: string | undefined;
    readonly path: string;
}
export interface AddressAgent {
    readonly id: string;
    readonly name: string;
    readonly formerNames?: readonly string[] | undefined;
    readonly workspaceId: string;
}
export interface AddressContext {
    /** This window's workstation — the machine it is connected to (a remote host's window: that host's name). */
    readonly workstation: string;
    readonly workspaces: readonly AddressWorkspace[];
    /** Those of them that are hibernated: they keep their number (`addressed`), and have no page. */
    readonly asleep?: ReadonlySet<string> | undefined;
    readonly agents: readonly AddressAgent[];
    /** A workspace's designed tabs (its `workspace_tabs` setting), when known. */
    readonly tabsOf?: ((workspaceId: string) => ReadonlyArray<{ id: string; name: string }> | undefined) | undefined;
}

const OS_WORKSPACE = '__genie__';
/** The words after the workstation that are pages, not workspaces. */
const PAGES = ['dashboard', 'mail', 'deck', 'hosting', 'compliance', 'settings', 'knowledge', 'flows', 'toolchain', 'inbox', 'browser', 'councils', 'takeover', 'genie'] as const;
/**
 * A workspace's named views as address words: every view route.ts knows (`home` is written `dashboard`). Taken from
 * route.ts, never listed twice: a list kept here missed ArtBoard and Storage, and their tabs landed on the Dashboard.
 */
const VIEW_WORDS: readonly string[] = WORKSPACE_VIEWS.filter((v) => v !== 'home');
/** The words after a workspace that are its tabs (and its popped-out file window), not agents or designed tabs. */
const TABS: readonly string[] = ['dashboard', ...VIEW_WORDS, 'files'];
/**
 * The old heads (`genie://workspace/<id>`…): an address that starts with one is read as it is. `flow` is the flow editor
 * window's own route (`genie://flow/<id>`, genie#1204): without it here the window read its route as "not a route" and
 * rendered the main shell — a second copy of the app instead of the canvas (genie#1302).
 */
const OLD_HEADS = ['dashboard', 'mail', 'deck', 'agent', 'workspace', 'takeover', 'files', 'flow', 'settings', 'browser', 'hosting', 'compliance', 'knowledge', 'flows', 'toolchain', 'inbox', 'councils'];
const AGENT_TABS = ['stream', 'files', 'changes', 'shells', 'terminal', 'activity', 'settings'];

/** Whether a string is an INTERNAL route (the old address form): `genie://workspace/<id>…`, `genie://dashboard`… */
export function isInternalRoute(s: string): boolean {
    return /^genie:\/\/([a-z]+)(\/|\?|$)/.test(s) && OLD_HEADS.includes(/^genie:\/\/([a-z]+)/.exec(s)![1]!);
}

/** `Tynn.ai` → `tynn-ai`; nothing nameable → `workspace`. */
export function slugify(name: string): string {
    return name.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'workspace';
}

const folderOf = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/**
 * EVERY WORKSPACE THAT HAS AN ADDRESS, in the order its number is given by (`web`, `web-2`): the host's own, which only grows at its
 * end. The hibernated ones are listed apart in a snapshot, each with its `place` in that order.
 */
export function addressed({ workspaces, hibernatedWorkspaces }: { readonly workspaces: readonly AddressWorkspace[]; readonly hibernatedWorkspaces?: readonly (AddressWorkspace & { readonly place?: number | undefined })[] | undefined }): AddressWorkspace[] {
    const all = [...workspaces], asleep = (hibernatedWorkspaces ?? []).filter((h) => !workspaces.some((w) => w.id === h.id));
    // From the first place on, each lands where it stands. An older host says none: after the others.
    const placeOf = (w: { readonly place?: number | undefined }): number => w.place ?? Number.MAX_SAFE_INTEGER;
    for (const w of [...asleep].sort((a, b) => placeOf(a) - placeOf(b))) all.splice(placeOf(w), 0, w);
    return all;
}

/** A unique slug per workspace, in list order: never a page word, a repeat gets -2, -3… */
export function slugsFor(workspaces: readonly AddressWorkspace[]): Map<string, string> {
    const taken = new Set<string>(PAGES);
    const out = new Map<string, string>();
    for (const w of workspaces) {
        const base = slugify(w.name ?? folderOf(w.path));
        let slug = base;
        for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
        taken.add(slug);
        out.set(w.id, slug);
    }
    return out;
}

/**
 * THE NAMES IN AGENTS' ADDRESSES (`kestrel@web-2`), with the hibernated workspaces counted: one that sleeps keeps its name, so nobody
 * else's changes and its mail is not taken for another's (Tynn #1372). The map lists the awake ones alone, for a hibernated one is in no
 * list; `taken` is what `resolveAddress` (core/inbox.ts) asks so that nobody else answers to its name.
 */
export class AwakeSlugs extends Map<string, string> {
    readonly taken: ReadonlySet<string>;
    /** `workspaces`: every one, in the registry's own order. */
    constructor(workspaces: readonly (AddressWorkspace & { readonly asleep: boolean })[]) {
        const all = slugsFor(workspaces), asleep = new Set(workspaces.filter((w) => w.asleep).map((w) => w.id));
        super([...all].filter(([id]) => !asleep.has(id)));
        this.taken = new Set([...all].filter(([id]) => asleep.has(id)).map(([, slug]) => slug));
    }
}

/** A workspace's slug, when it has a page here. */
const slugIn = (ctx: AddressContext, workspaceId: string): string | undefined => (ctx.asleep?.has(workspaceId) ? undefined : slugsFor(ctx.workspaces).get(workspaceId));

/** A workspace's designed tabs by slug (unique, never a tab word or an agent's name there). */
function tabSlugs(ctx: AddressContext, workspaceId: string): Map<string, string> {
    const taken = new Set<string>([...TABS, ...ctx.agents.filter((a) => a.workspaceId === workspaceId).map((a) => a.name)]);
    const out = new Map<string, string>();
    for (const t of ctx.tabsOf?.(workspaceId) ?? []) {
        const base = slugify(t.name);
        let slug = base;
        for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
        taken.add(slug);
        out.set(t.id, slug);
    }
    return out;
}

/** An agent's segment: its name, or `@name` when the name is a tab word or a designed tab's slug there. */
function agentSegment(ctx: AddressContext, agent: AddressAgent): string {
    const designed = new Set(tabSlugs(ctx, agent.workspaceId).values());
    return (TABS as readonly string[]).includes(agent.name) || designed.has(agent.name) ? `@${agent.name}` : agent.name;
}

function withQuery(path: string, params: URLSearchParams): string {
    const q = params.toString();
    return q ? `genie://${path}?${q}` : `genie://${path}`;
}

/** `?inbox=<v>` (or `&inbox=<v>`) on the end of a route or address: the AgentInbox flyout rides every page. */
function withInbox(target: string, inbox: string | null): string {
    if (inbox === null) return target;
    const p = new URLSearchParams();
    p.set('inbox', inbox);
    return `${target}${target.includes('?') ? '&' : '?'}${p.toString()}`;
}

/** The internal route as its address; left as it is when Genie cannot name it. The AgentInbox flyout rides along. */
export function addressOf(internal: string, ctx: AddressContext): string {
    const r: Route = parseRoute(internal);
    const base = addressOfPage(r, internal, ctx);
    // Left as it is (Genie cannot name it): the internal route already carries its own `inbox=`.
    return base === internal ? base : withInbox(base, r.inbox ?? null);
}

function addressOfPage(r: Route, internal: string, ctx: AddressContext): string {
    const ws = ctx.workstation;
    const params = new URLSearchParams();
    switch (r.surface) {
        case 'workspace': {
            const slug = slugIn(ctx, r.workspaceId);
            if (!slug) return internal;
            let tab = 'dashboard';
            if (VIEW_WORDS.includes(r.view)) tab = r.view;
            else if (r.view.startsWith('tab:')) {
                const designed = tabSlugs(ctx, r.workspaceId).get(r.view.slice(4));
                if (!designed) return internal;
                tab = designed;
            }
            if (r.panel === 'files') {
                params.set('files', r.detached ? 'detached' : r.file ?? '');
                if (r.filter === 'changed' && !r.detached) params.set('filter', 'changed');
                if (r.file && r.line !== null && !r.detached) params.set('line', String(r.line));
            }
            // A link to one ArtBoard item (Tynn #739) opens the tab on it.
            if (r.view === 'artboard' && r.artboardItem) params.set('item', r.artboardItem);
            return withQuery(`${ws}/${slug}/${tab}`, params);
        }
        case 'files': {
            const slug = slugIn(ctx, r.workspaceId);
            return slug ? `genie://${ws}/${slug}/files` : internal;
        }
        case 'agent': {
            const agent = ctx.agents.find((a) => a.id === r.agentId || a.name === r.agentId) ?? onceCalled(ctx.agents, r.agentId);
            if (!agent) return internal;
            if (r.lane) params.set('lane', r.lane);
            const range = new URLSearchParams(formatRoute(r).split('?')[1] ?? '').get('range');
            if (range) params.set('range', range);
            if (r.at) params.set('at', r.at);
            if (r.layout === 'turns') params.set('layout', 'turns');
            if (r.helper) params.set('helper', r.helper);
            const sub = r.tab === 'stream' ? '' : `/${r.tab}`;
            if (agent.workspaceId === OS_WORKSPACE) return withQuery(`${ws}/genie${sub}`, params);
            const slug = slugIn(ctx, agent.workspaceId);
            if (!slug) return internal;
            return withQuery(`${ws}/${slug}/${agentSegment(ctx, agent)}${sub}`, params);
        }
        case 'dashboard':
            if (r.item) params.set('item', r.item);
            return withQuery(`${ws}/dashboard`, params);
        case 'hosting':
            if (r.tab) params.set('tab', r.tab);
            if (r.commandRun) {
                params.set('process', r.commandRun.processId);
                params.set('workspace', r.commandRun.workspaceId);
            }
            return withQuery(`${ws}/hosting`, params);
        case 'settings':
            return `genie://${ws}/settings${r.section ? `/${r.section}` : ''}`;
        case 'browser':
            if (r.url) params.set('url', r.url);
            return withQuery(`${ws}/browser`, params);
        case 'mail':
            return `genie://${ws}/${mailRoute(r.message).slice('genie://'.length)}`;
        case 'councils':
            return `genie://${ws}/${councilRoute(r.council, r.ref).slice('genie://'.length)}`;
        case 'takeover':
            if (r.login) params.set('login', r.login);
            if (r.login && r.switching) params.set('switch', '1');
            if (r.login && r.switching && r.choose) params.set('choose', r.choose);
            if (r.noTynn) params.set('tynn', r.noTynn);
            return withQuery(`${ws}/takeover/${r.terminalId}`, params);
        // The flow editor window keeps its route as it is (genie#1302): it is a window's identity, never a page in the
        // bar, and main finds an open editor by it (`openFlowEditorWindow`). The default below would have written
        // `genie://<workstation>/flow`, which names no page, and the window would have fallen back to the main shell.
        case 'flow':
            return internal;
        default:
            return `genie://${ws}/${r.surface}`;
    }
}

/** The address as the internal route; an OLD address as it is; `null` when it names nothing here. */
export function routeOfAddress(address: string, ctx: AddressContext): string | null {
    const internal = routeOfPage(address, ctx);
    if (internal === null || internal === address.trim()) return internal;
    const query = address.trim().split('?')[1] ?? '';
    const params = new URLSearchParams(query);
    // The page's own route may already say it (`…/inbox` opens the flyout): never twice.
    if (parseRoute(internal).inbox !== undefined) return internal;
    return withInbox(internal, params.has('inbox') ? params.get('inbox') ?? '' : null);
}

function routeOfPage(address: string, ctx: AddressContext): string | null {
    const m =/^genie:\/\/([^?]*)(?:\?(.*))?$/.exec(address.trim());
    if (!m) return null;
    const segs = (m[1] ?? '').split('/').filter(Boolean);
    const query = m[2] ?? '';
    const params = new URLSearchParams(query);
    const [first, second, third, fourth] = segs;
    if (first === undefined) return null;
    if (first.toLowerCase() !== ctx.workstation.toLowerCase()) {
        return OLD_HEADS.includes(first) ? address.trim() : null;
    }
    const keep = (names: readonly string[]): URLSearchParams => {
        const out = new URLSearchParams();
        for (const n of names) { const v = params.get(n); if (v !== null) out.set(n, v); }
        return out;
    };
    const q = (p: URLSearchParams): string => (p.toString() ? `?${p.toString()}` : '');
    const agentRoute = (agent: AddressAgent, tab: string | undefined): string | null => {
        if (tab !== undefined && !AGENT_TABS.includes(tab)) return null;
        const p = new URLSearchParams({ tab: tab ?? 'stream' });
        for (const n of ['lane', 'range', 'at', 'layout', 'helper']) { const v = params.get(n); if (v !== null) p.set(n, v); }
        return `genie://agent/${agent.id}?${p.toString()}`;
    };
    if (second === undefined) return null;
    switch (second) {
        case 'dashboard': return `genie://dashboard?group=${params.get('group') === 'status' ? 'status' : 'workspace'}${params.get('item') ? `&item=${encodeURIComponent(params.get('item')!)}` : ''}`;
        // The Deck merged into the Dashboard (Tynn #730): its address is the Dashboard's, on the item it named.
        case 'deck': return `genie://dashboard${q(keep(['item']))}`;
        case 'hosting': return `genie://hosting${q(keep(['tab', 'process', 'workspace']))}`;
        // Compliance is a workspace's tab now (Tynn #1290): the address its page had leads there.
        case 'compliance': return params.get('workspace') ? `genie://workspace/${params.get('workspace')}?view=compliance` : 'genie://compliance';
        case 'settings': return third ? `genie://settings/${third}` : 'genie://settings';
        case 'browser': return `genie://browser${q(keep(['url']))}`;
        case 'takeover': return third ? `genie://takeover/${third}${q(keep(['login', 'switch', 'choose', 'tynn']))}` : null;
        case 'knowledge': case 'flows': return `genie://${second}`;
        case 'mail': case 'councils': return `genie://${segs.slice(1).join('/')}`;
        // The old Toolchain page is a Settings section now (beta.33 item 20): its address lands there.
        case 'toolchain': return 'genie://settings/toolchain';
        // The AgentInbox was a page; its address opens the flyout over the Dashboard.
        case 'inbox': return `genie://dashboard?group=workspace&inbox=${encodeURIComponent(params.get('inbox') ?? '')}`;
        case 'genie': {
            const os = ctx.agents.find((a) => a.workspaceId === OS_WORKSPACE && a.name === 'genie');
            return os ? agentRoute(os, third) : agentRoute({ id: 'genie', name: 'genie', workspaceId: OS_WORKSPACE }, third);
        }
    }
    const workspaceId = [...slugsFor(ctx.workspaces)].find(([, slug]) => slug === second)?.[0];
    if (!workspaceId || ctx.asleep?.has(workspaceId)) return null;
    const wsQuery = q(keep(['files', 'filter', 'line']));
    if (third === undefined || third === 'dashboard') return `genie://workspace/${workspaceId}${wsQuery}`;
    if (VIEW_WORDS.includes(third)) {
        const p = keep(third === 'artboard' ? ['files', 'filter', 'line', 'item'] : ['files', 'filter', 'line']);
        p.set('view', third);
        return `genie://workspace/${workspaceId}?${p.toString()}`;
    }
    if (third === 'files') return `genie://files/${workspaceId}`;
    const designed = [...tabSlugs(ctx, workspaceId)].find(([, slug]) => slug === third)?.[0];
    if (designed) {
        const p = keep(['files', 'filter', 'line']);
        p.set('view', `tab:${designed}`);
        return `genie://workspace/${workspaceId}?${p.toString()}`;
    }
    const name = third.startsWith('@') ? third.slice(1) : third;
    const here = ctx.agents.filter((a) => a.workspaceId === workspaceId), agent = here.find((a) => a.name === name) ?? onceCalled(here, name);
    if (agent) return agentRoute(agent, fourth);
    // Its designed tabs not read yet: the workspace, until they are (the same address then resolves to the tab).
    if (!third.startsWith('@') && fourth === undefined && ctx.tabsOf?.(workspaceId) === undefined) return `genie://workspace/${workspaceId}`;
    return null;
}

/** WHICH WORKSPACE AN ADDRESS WAS READ AS (Tynn #1371): kept beside the address, for a name can pass to another workspace and an id cannot. */
export interface AddressPlace {
    readonly address: string;
    readonly workstation: string;
    readonly workspaceId: string;
    /** What it was called, for the words once it is gone. */
    readonly name: string;
}

/** The workspace this address names now; `null` when it is no page of one here. */
export function placeOf(address: string, ctx: AddressContext): AddressPlace | null {
    const m = /^genie:\/\/([^/?]+)\/([^/?]+)/.exec(address);
    if (!m || m[1]!.toLowerCase() !== ctx.workstation.toLowerCase()) return null;
    const workspaceId = [...slugsFor(ctx.workspaces)].find(([id, slug]) => slug === m[2] && !ctx.asleep?.has(id))?.[0];
    const found = ctx.workspaces.find((w) => w.id === workspaceId);
    return found ? { address, workstation: ctx.workstation, workspaceId: found.id, name: found.name ?? folderOf(found.path) } : null;
}

/** That address with the name its workspace has now; `null` when the workspace has no page here any more. */
export function addressAtPlace(place: AddressPlace, ctx: AddressContext): string | null {
    // Another machine's list says nothing about this one's workspaces: it is read there by its name (rehomeAddress).
    if (place.workstation.toLowerCase() !== ctx.workstation.toLowerCase()) return place.address;
    const slug = slugIn(ctx, place.workspaceId);
    return slug === undefined ? null : place.address.replace(/^(genie:\/\/[^/?]+\/)[^/?]+/, (_all, before: string) => `${before}${slug}`);
}

/**
 * Leaving a remote host (the two-VM proof, 2026-10-20): the address that named THAT machine names this one, same page —
 * Disconnect on the host's Remote access lands on this machine's Remote access, not the Dashboard. Only `from`'s own
 * addresses move; anything else is returned as it is.
 */
export function rehomeAddress(address: string, from: string, to: string): string {
    const m = /^genie:\/\/([^/?]+)(.*)$/.exec(address.trim());
    if (!m || m[1]!.toLowerCase() !== from.toLowerCase()) return address;
    return `genie://${to}${m[2]}`;
}
