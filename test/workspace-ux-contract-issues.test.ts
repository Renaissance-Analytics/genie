import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    ISSUE_PRIORITIES,
    ISSUE_TYPE_LOOK,
    ISSUES_ANSWER,
    ISSUES_API,
    ISSUES_BODIES,
    ISSUES_DATA_API,
    ISSUES_FIELDS,
    ISSUES_FILTERS,
    ISSUES_FORM,
    ISSUES_GAPS,
    ISSUES_LIMIT,
    ISSUES_LIVE,
    ISSUES_QUERY,
    ISSUES_SCOPE,
    ISSUES_STATES,
    ISSUES_STATUSES,
    ISSUES_TO,
    ISSUES_TRIAGE,
    issueActionRequest,
    triageBody,
} from '../src/core/tynn-issues.js';

/**
 * THE TYNN TAB'S ISSUES, AGAINST THE WORKSPACE-UX CONTRACT (genie#1295 drift watcher; PM GC-1, Tynn #1099).
 *
 * contracts/workspace-ux.json (pinned and hash-checked in test/workspace-ux-contract.test.ts) declares the Issues surface:
 * its filters, answer, fields, form, the ONE triage door (POST /issues/{issueId}/triage, {action: propose|spike|correction|
 * discard|resolve, …}) with each action's body and the status it leads to, the links back to what an issue became, live,
 * and the states the tab draws. src/core/tynn-issues.ts must be exactly that: every action offered through exactly its
 * API and body, or named in ISSUES_GAPS with the reason — never silently missing. Convert and close are gone (0.15.0).
 */
type Api = { method: string; path: string } | null;
type Action = { id: string; web: string; api: Api; body?: Record<string, string>; to?: string };
type Issues = {
    id: string;
    scope: string;
    data: {
        api: { method: string; path: string };
        query: string[];
        filters: { status: string[]; default: string; source: string[] };
        limit: number;
        answer: string[];
        fields: Record<string, string[]>;
        types: string[];
        priorities: string[];
        form: { fields: string[]; required: string[]; defaults: Record<string, string> };
        triage: {
            door: { method: string; path: string; body: string[] };
            actions: string[];
            releases: string;
            link: string[];
            linkKinds: string[];
        } & Record<string, unknown>;
        live: Record<string, unknown>;
        statuses: string[];
    } & Record<string, unknown>;
    states: Array<{ id: string }>;
    actions: Action[];
};

const bytes = readFileSync(new URL('../contracts/workspace-ux.json', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const contract = JSON.parse(bytes) as { version: string; surfaces: Array<{ id: string }> };
const issues = contract.surfaces.find((s) => s.id === 'issues') as Issues | undefined;
const triageActions = () => issues!.actions.filter((a) => a.api?.path === issues!.data.triage.door.path);

describe('the Tynn tab\'s Issues, against the contract (0.15.0)', () => {
    it('is in the 0.15.0 contract, on its own pairing scope', () => {
        expect(contract.version).toBe('0.15.0');
        expect(issues).toBeDefined();
        expect(ISSUES_SCOPE).toBe(issues!.scope);
    });

    it('reads the queue where the contract says, with its filters, answer, fields, statuses, types, priorities and limit', () => {
        expect(ISSUES_DATA_API).toEqual(issues!.data.api);
        expect(ISSUES_QUERY).toEqual(issues!.data.query);
        const { status, default: dflt, source } = issues!.data.filters;
        expect(ISSUES_FILTERS).toEqual({ status, default: dflt, source });
        expect(ISSUES_LIMIT).toBe(issues!.data.limit);
        expect(ISSUES_ANSWER).toEqual(issues!.data.answer);
        expect(ISSUES_FIELDS).toEqual(issues!.data.fields);
        expect(ISSUES_STATUSES).toEqual(issues!.data.statuses);
        expect(Object.keys(ISSUE_TYPE_LOOK)).toEqual(issues!.data.types);
        expect(ISSUE_PRIORITIES).toEqual(issues!.data.priorities);
    });

    it('has none of the Stories-and-Versions words 0.15.0 removed', () => {
        expect(ISSUES_FILTERS.status).not.toContain('converted');
        expect(ISSUES_ANSWER).not.toContain('convertible_versions');
        for (const gone of ['version_number', 'converted_story_id', 'converted_story_number']) expect(ISSUES_FIELDS.issue).not.toContain(gone);
        for (const gone of ['issue.convert', 'issue.close']) {
            expect(ISSUES_API[gone]).toBeUndefined();
            expect(ISSUES_GAPS[gone]).toBeUndefined();
        }
        expect(issues!.data).not.toHaveProperty('convert');
        expect(issues!.data).not.toHaveProperty('close');
    });

    it('files by the contract\'s form', () => {
        const { fields, required, defaults } = issues!.data.form;
        expect(ISSUES_FORM).toEqual({ fields, required, defaults });
    });

    it('triages through the ONE door the contract names, with its actions, releases and links back', () => {
        const { door, actions, releases, link, linkKinds } = issues!.data.triage;
        expect(ISSUES_TRIAGE).toEqual({ door, actions, releases, link, linkKinds });
        // The answer carries the releases the door's propose chooses from.
        expect(ISSUES_ANSWER).toContain(ISSUES_TRIAGE.releases);
        // Each triage verb is exactly one contract action on the door, whose body names that verb.
        const onDoor = triageActions();
        expect(onDoor.map((a) => a.body?.action)).toEqual(actions);
        for (const a of onDoor) expect(a.id).toBe(`issue.${a.body!.action}`);
    });

    it('sends each triage action\'s body exactly as the contract declares it, and leads where the contract says', () => {
        const declared = Object.fromEntries(issues!.actions.filter((a) => a.body).map((a) => [a.id, a.body]));
        expect(ISSUES_BODIES).toEqual(declared);
        const to = Object.fromEntries(issues!.actions.filter((a) => a.to !== undefined).map((a) => [a.id, a.to]));
        expect(ISSUES_TO).toEqual(to);
        for (const status of Object.values(ISSUES_TO)) expect(issues!.data.statuses).toContain(status);
    });

    it('builds no triage body without a required field, and names the verb in every one it builds', () => {
        for (const a of triageActions()) {
            const fields = Object.entries(a.body!).filter(([k]) => k !== 'action');
            const full = Object.fromEntries(fields.map(([k]) => [k, `${k}-value`]));
            const built = triageBody(a.id, full);
            expect(built, a.id).not.toBeNull();
            expect(built!.action).toBe(a.body!.action);
            // Never a field the contract does not declare for this action.
            for (const k of Object.keys(built!)) expect(Object.keys(a.body!), `${a.id} sends ${k}`).toContain(k);
            for (const [k, need] of fields) {
                if (need !== 'required') continue;
                const { [k]: _gone, ...without } = full;
                expect(triageBody(a.id, without), `${a.id} without ${k}`).toBeNull();
                expect(triageBody(a.id, { ...without, [k]: '   ' }), `${a.id} with a blank ${k}`).toBeNull();
            }
        }
    });

    it('calls exactly the contract\'s API for every action it offers, and names every action it does not', () => {
        const ids = new Set(issues!.actions.map((a) => a.id));
        for (const action of issues!.actions) {
            const offered = ISSUES_API[action.id];
            if (offered) expect({ id: action.id, ...offered }).toEqual({ id: action.id, ...action.api });
            else expect(ISSUES_GAPS[action.id], `${action.id} is neither offered nor a named gap`).toMatch(/\S/);
            if (action.api === null) expect(ISSUES_API[action.id]).toBeUndefined();
            // Offered or a gap, never both.
            expect(Boolean(offered) && Boolean(ISSUES_GAPS[action.id]), `${action.id} is offered AND a gap`).toBe(false);
        }
        for (const id of [...Object.keys(ISSUES_API), ...Object.keys(ISSUES_GAPS)]) expect(ids.has(id), `${id} is not in the contract`).toBe(true);
        // And the request the client sends for each offered action is that API under the project.
        for (const [id, api] of Object.entries(ISSUES_API)) {
            const r = issueActionRequest('P', id, 'I');
            expect(r).toEqual({ method: api.method, path: `/api/v1/projects/P${api.path.replace('{issueId}', 'I')}` });
        }
    });

    it('goes live as the contract says: the queue\'s own channel and events, its auth, cursor and changes', () => {
        const { about: _about, web: _web, reconnect: _reconnect, ...shape } = issues!.data.live;
        expect(ISSUES_LIVE).toEqual(shape);
    });

    it('has a view for every state the contract names, and none it does not', () => {
        expect([...ISSUES_STATES].sort()).toEqual(issues!.states.map((s) => s.id).sort());
        expect(ISSUES_STATES).not.toContain('convert');
    });
});
