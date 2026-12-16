import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    RULES_ANSWER,
    RULES_API,
    RULES_BODIES,
    RULES_FIELDS,
    RULES_GAPS,
    RULES_PROPOSALS_ANSWER,
    RULES_STATE_GAPS,
    RULES_STATES,
} from '../src/core/tynn-rules.js';

/**
 * THE TYNN TAB'S RULES, AGAINST THE CONTRACT (workspace-ux 0.15.0 surface `rules`, tynn.ai #536; PM GC-4, Tynn #935).
 * Genie reads and writes the project's rules at exactly the contract's doors, with exactly its bodies; the two actions
 * with no route (the effective read, which is inside GET /rules, and a repository preset, which tynn.ai applies) are
 * named as gaps and never called; and every state the contract names is drawn.
 */
type Api = { method: string; path: string } | null;
type Rules = {
    data: {
        api: { method: string; path: string };
        answer: string[];
        fields: Record<string, string[]>;
        proposals: { method: string; path: string; answer: string[] };
    };
    states: Array<{ id: string }>;
    actions: Array<{ id: string; api: Api; body?: string[] }>;
};
const contract = JSON.parse(readFileSync(new URL('../contracts/workspace-ux.json', import.meta.url), 'utf8')) as { surfaces: Array<{ id: string }> };
const rules = contract.surfaces.find((s) => s.id === 'rules') as unknown as Rules | undefined;

describe('the Tynn tab\'s Rules, against the contract (0.15.0)', () => {
    it('is in the contract', () => {
        expect(rules).toBeDefined();
    });

    it('reads the rules and the pending proposals where the contract says, with its answers and every row\'s fields', () => {
        expect(RULES_API['rules.read']).toEqual(rules!.data.api);
        expect(RULES_API['rule_proposal.list']).toEqual({ method: rules!.data.proposals.method, path: rules!.data.proposals.path });
        expect(RULES_ANSWER).toEqual(rules!.data.answer);
        expect(RULES_PROPOSALS_ANSWER).toEqual(rules!.data.proposals.answer);
        expect(RULES_FIELDS).toEqual(rules!.data.fields);
    });

    it('calls exactly the contract\'s API for every action it offers, and names every action with no route', () => {
        const ids = new Set(rules!.actions.map((a) => a.id));
        for (const action of rules!.actions) {
            const offered = RULES_API[action.id];
            if (offered) expect({ id: action.id, ...offered }).toEqual({ id: action.id, ...action.api });
            else expect(RULES_GAPS[action.id], `${action.id} is neither offered nor a named gap`).toMatch(/\S/);
        }
        for (const id of [...Object.keys(RULES_API), ...Object.keys(RULES_GAPS)]) expect(ids.has(id), `${id} is not in the contract`).toBe(true);
        expect(Object.keys(RULES_API).filter((id) => Object.hasOwn(RULES_GAPS, id))).toEqual([]);
        // The two with no route are exactly these, and the contract says so (api null).
        expect(Object.keys(RULES_GAPS).sort()).toEqual(['rules.effective', 'rules.repo.preset']);
        for (const id of Object.keys(RULES_GAPS)) expect(rules!.actions.find((a) => a.id === id)?.api).toBeNull();
    });

    it('writes with exactly the body each action names in the contract', () => {
        for (const action of rules!.actions.filter((a) => a.api !== null && a.api.method !== 'GET')) {
            expect({ id: action.id, body: [...(RULES_BODIES[action.id] ?? [])] }).toEqual({ id: action.id, body: action.body ?? [] });
        }
    });

    it('draws every state the contract names, or says why not', () => {
        const named = rules!.states.map((s) => s.id).sort();
        expect([...RULES_STATES, ...Object.keys(RULES_STATE_GAPS)].sort()).toEqual(named);
        for (const why of Object.values(RULES_STATE_GAPS)) expect(why).toMatch(/\S/);
    });
});
