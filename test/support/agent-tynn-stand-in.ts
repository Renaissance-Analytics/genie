/**
 * TYNN'S AGENT API AS GENIE MEETS IT (Tynn #1005), for tests only: with revisions (Tynn #1004) or from before them, and able
 * to change from one to the other between two calls. What it answers follows GenieAgentsController, AgentRevisions and
 * AgentConfig there: a numbered change is merged setting by setting and refused whole when one of its settings changed
 * since; an unnumbered one replaces the seven settings every Genie knows.
 */
export type Config = Record<string, unknown>;
export interface StandInAgent { id: string; name: string; external_id: string | null; status: string; config: Config | null; purpose: Record<string, unknown> | null; revision: number; tokens: unknown[] }
/** Who changed it in Tynn. `agent`: through one of their agents. `withheld`: Tynn keeps the values to itself. */
export interface Who { readonly person?: { readonly id: string; readonly name: string } | null; readonly agent?: string; readonly approved?: { readonly id: string; readonly name: string }; readonly via?: string; readonly withheld?: boolean; readonly at?: string }
export const SAM: Who = { person: { id: 'user-9', name: 'Sam' }, via: 'web' };
interface Row { revision: number; fields: string[]; changeId?: string; body?: string; changes: Record<string, unknown>; who: Who }
export interface Call { readonly method: string; readonly path: string; readonly body: any }

const KNOWN = ['provider', 'model', 'instructions', 'permissions', 'mode', 'auto_approve', 'access_scope'];
const NEWER = ['skills_off', 'mcp_off', 'issue_watch'];
const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)) as T);
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const kept = (c: Config): Config => Object.fromEntries(Object.entries(c).filter(([, v]) => v !== null && v !== undefined && !(Array.isArray(v) && v.length === 0)));

export function agentTynn(project = 'project-42') {
    const agents: StandInAgent[] = [];
    const history = new Map<string, Row[]>();
    const calls: Call[] = [];
    const state = {
        revisions: true, signedIn: true, userId: 'user-7' as string | null, saved: 'user-7' as string | null,
        /** Nothing answers. */ down: false,
        /** The next change is made, and its answer never arrives. */ loseAnswer: false,
        /** Who maintains the project: everybody else is answered 404. */ maintainer: true,
        /** What the account route answers; null = nothing. */ me: 200 as number | null,
        /** Every change is answered with this status instead. */ patchStatus: null as number | null,
        /** Run once, between Genie's reading and its sending. */ beforePatch: null as null | (() => void),
        /** What the history route answers instead; null = the history. */ history: null as null | number | 'nonsense',
        /** How long an answer takes, in ms. */ slow: 0,
        open: 0, mostOpen: 0,
    };
    const answer = (status: number, body: unknown) => { const text = JSON.stringify(body); return { ok: status < 300, status, json: async () => JSON.parse(text) as unknown }; };
    const said = (a: StandInAgent) => { const { revision, ...rest } = clone(a); return state.revisions ? { ...rest, revision } : rest; };
    const fields = (a: StandInAgent): Record<string, unknown> => ({ name: a.name, status: a.status, purpose: a.purpose, ...Object.fromEntries(Object.entries(a.config ?? {}).map(([k, v]) => [`config.${k}`, v])) });
    const write = (a: StandInAgent, next: Partial<StandInAgent>, by: { changeId?: string; body?: string } = {}, who: Who = { person: { id: state.userId ?? 'user-7', name: 'Me' }, via: 'genie' }): string[] => {
        const before = fields(a), after = fields({ ...a, ...next });
        const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !same(before[k], after[k]));
        if (changed.length === 0) return changed;
        Object.assign(a, clone(next)); a.revision += 1;
        history.set(a.id, [...(history.get(a.id) ?? []), { revision: a.revision, fields: changed, ...by, who, changes: Object.fromEntries(changed.map((k) => [k, who.withheld ? { withheld: true } : { before: before[k] ?? null, after: after[k] ?? null }])) }]);
        return changed;
    };
    const base = `/api/v1/projects/${project}/agents`;

    function patch(a: StandInAgent, body: any) {
        const numbered = state.revisions && body.expected_revision !== undefined;
        const allowed = numbered ? [...KNOWN, ...NEWER] : KNOWN;
        if (body.config && Object.keys(body.config).some((k) => !allowed.includes(k))) return answer(422, { message: 'The config field must be an array.', errors: { config: ['The config field must be an array.'] } });
        // UpdateAgent there: a name is one agent's in its project, whatever its case, and an archived agent keeps its own.
        const holder = body.name === undefined ? undefined : agents.find((x) => x !== a && x.name.toLowerCase() === String(body.name).toLowerCase());
        if (holder) return answer(422, { errors: { name: [`Another agent of this project is already called ${holder.name}.`] } });
        const text = JSON.stringify([body.expected_revision, body.config, body.purpose, body.name]);
        const made = numbered && body.change_id ? history.get(a.id)?.find((r) => r.changeId === body.change_id) : undefined;
        if (made) return made.body === text ? answer(200, { agent: said(a), change: { revision: made.revision, repeated: true } }) : answer(422, { errors: { change_id: ['This change id was used for a different change.'] } });
        if (numbered && a.status === 'archived') return answer(409, { error: 'agent-archived', fields: [], agent: said(a) });
        const secret = numbered ? Object.entries(body.config ?? {}).find(([k, v]) => !same(v, a.config?.[k]) && JSON.stringify(v).includes('REFUSE-ME')) : undefined;
        if (secret) return answer(422, { errors: { [`config.${secret[0]}`]: ['This holds a key. The agent is shared: leave that out.'] } });
        const stored = a.config ?? {};
        const next: Partial<StandInAgent> = {};
        if (body.config !== undefined) next.config = numbered ? kept({ ...stored, ...body.config }) : kept({ ...body.config, ...Object.fromEntries(NEWER.filter((k) => stored[k] !== undefined).map((k) => [k, stored[k]])) });
        if (body.purpose !== undefined) next.purpose = body.purpose;
        if (body.name !== undefined) next.name = body.name;
        if (numbered && body.expected_revision !== a.revision) {
            const since = new Set((history.get(a.id) ?? []).filter((r) => r.revision > body.expected_revision).flatMap((r) => r.fields));
            const before = fields(a), after = fields({ ...a, ...next });
            const both = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !same(before[k], after[k]) && since.has(k));
            if (body.expected_revision > a.revision || both.length > 0) return answer(409, { error: 'agent-changed', fields: both, agent: said(a) });
        }
        write(a, next, numbered && body.change_id ? { changeId: body.change_id, body: text } : {});
        return answer(200, { agent: said(a), ...(numbered ? { change: { revision: a.revision, repeated: false } } : {}) });
    }

    const tynn = {
        status: () => ({ signedIn: state.signedIn }),
        userId: () => (state.signedIn ? state.userId : null),
        savedUserId: () => state.saved,
        request: async (path: string, init: { method: string; body?: unknown }) => {
            if (!state.signedIn) throw new Error('Sign in to Tynn first');
            const body = clone(init.body) as any;
            calls.push({ method: init.method, path, body });
            state.open++; state.mostOpen = Math.max(state.mostOpen, state.open);
            try {
                await new Promise((done) => setTimeout(done, state.slow));
                if (state.down) throw new Error('fetch failed');
                if (path === '/api/v1/me') { if (state.me === null) throw new Error('fetch failed'); return answer(state.me, {}); }
                if (!state.maintainer) return answer(404, {});
                if (path === base && init.method === 'GET') return answer(200, { project_id: project, agents: agents.map(said) });
                const asked = /^(.+)\/([^/]+)\/revisions[?](.+)$/.exec(path);
                if (asked && asked[1] === base && init.method === 'GET') {
                    if (!state.revisions) return answer(404, {});
                    if (state.history === 'nonsense') return answer(200, { hello: 'there' });
                    if (state.history !== null) return answer(state.history, {});
                    const a = agents.find((x) => x.id === decodeURIComponent(asked[2]!)), q = new URLSearchParams(asked[3]);
                    if (!a) return answer(404, {});
                    const before = Number(q.get('before') ?? Infinity), limit = Number(q.get('limit') ?? 50);
                    const rows = (history.get(a.id) ?? []).filter((r) => r.revision < before).sort((x, y) => y.revision - x.revision);
                    const page = rows.slice(0, limit).map((r) => ({
                        revision: r.revision, kind: 'updated', at: r.who.at ?? '2026-12-24T09:00:00+00:00', via: r.who.via ?? 'web', person: r.who.person ?? null, agent: r.who.agent ? { id: 'tynn-agent-1', name: r.who.agent } : null,
                        approved_by: r.who.approved ?? null, workstation: null, reason: null, changes: r.changes,
                    }));
                    return answer(200, { agent: { id: a.id, name: a.name, revision: a.revision }, revisions: page, next: rows.length > limit ? page.at(-1)!.revision : null });
                }
                if (init.method === 'PATCH' && path.startsWith(`${base}/`)) {
                    const between = state.beforePatch; state.beforePatch = null; between?.();
                    const a = agents.find((x) => x.id === decodeURIComponent(path.slice(base.length + 1)));
                    if (!a) return answer(404, {});
                    if (state.patchStatus !== null) return answer(state.patchStatus, {});
                    const reply = patch(a, body);
                    if (state.loseAnswer) { state.loseAnswer = false; throw new Error('fetch failed'); }
                    return reply;
                }
                return answer(404, {});
            } finally { state.open--; }
        },
    };
    return {
        project, agents, calls, state, tynn,
        patches: () => calls.filter((c) => c.method === 'PATCH'),
        revisionsOf: (id: string) => (history.get(id) ?? []).length,
        add(name: string, config: Config, over: Partial<StandInAgent> = {}): StandInAgent {
            const a: StandInAgent = { id: `remote-${name}`, name, external_id: `local-${name}`, status: 'active', config, purpose: null, revision: 0, tokens: [], ...over };
            agents.push(a); return a;
        },
        /** Somebody else's change, from another machine or the website. */
        elsewhere(a: StandInAgent, config: Config, more: Partial<StandInAgent> = {}, who: Who = SAM): void { write(a, { ...more, config: kept({ ...(a.config ?? {}), ...config }) }, {}, who); },
    };
}
