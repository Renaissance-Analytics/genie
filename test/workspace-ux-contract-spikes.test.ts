import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    SPIKE_GROUP_STATES,
    SPIKES_API,
    SPIKES_DECIDE_BODY,
    SPIKES_FIELDS,
    SPIKES_GAPS,
    SPIKES_LIST_QUERY,
    SPIKES_STATE_GAPS,
    SPIKES_STATES,
} from '../src/core/tynn-spikes.js';

/**
 * THE TYNN TAB'S SPIKES, AGAINST THE CONTRACT (workspace-ux 0.15.0 surface `spikes`, tynn.ai #534; PM GC-3, Tynn #936).
 * Genie reads and decides at exactly the contract's doors, with exactly its fields; signing is web only and is named as
 * such, never offered; and every state the contract names is drawn.
 */
type Api = { method: string; path: string } | null;
type Spikes = {
    data: {
        api: { method: string; path: string };
        list: { method: string; path: string; query: string[]; answer: string[] };
        detail: { method: string; path: string; answer: string[] };
        groupStates: string[];
        fields: Record<string, string[]>;
        order: string;
    };
    states: Array<{ id: string }>;
    actions: Array<{ id: string; api: Api; body?: string[] }>;
};
const contract = JSON.parse(readFileSync(new URL('../contracts/workspace-ux.json', import.meta.url), 'utf8')) as { surfaces: Array<{ id: string }> };
const spikes = contract.surfaces.find((s) => s.id === 'spikes') as unknown as Spikes | undefined;

describe('the Tynn tab\'s Spikes, against the contract (0.15.0)', () => {
    it('is in the contract', () => {
        expect(spikes).toBeDefined();
    });

    it('reads the groups and a group where the contract says, with its query, states and every row\'s fields', () => {
        expect(SPIKES_API['spike_group.list']).toEqual(spikes!.data.api);
        expect(SPIKES_API['spike_group.list']).toEqual({ method: spikes!.data.list.method, path: spikes!.data.list.path });
        expect(SPIKES_API['spike_group.detail']).toEqual({ method: spikes!.data.detail.method, path: spikes!.data.detail.path });
        expect(SPIKES_LIST_QUERY).toEqual(spikes!.data.list.query);
        expect(SPIKE_GROUP_STATES).toEqual(spikes!.data.groupStates);
        expect(SPIKES_FIELDS).toEqual(spikes!.data.fields);
        // Genie keeps Tynn's order: it sorts nothing itself.
        expect(spikes!.data.order).toBe('newest group first; a group\'s Spikes by number');
    });

    it('calls exactly the contract\'s API for every action it offers, names every action it does not (signing is web only)', () => {
        const ids = new Set(spikes!.actions.map((a) => a.id));
        for (const action of spikes!.actions) {
            const offered = SPIKES_API[action.id];
            if (offered) expect({ id: action.id, ...offered }).toEqual({ id: action.id, ...action.api });
            else expect(SPIKES_GAPS[action.id], `${action.id} is neither offered nor a named gap`).toMatch(/\S/);
        }
        for (const id of [...Object.keys(SPIKES_API), ...Object.keys(SPIKES_GAPS)]) expect(ids.has(id), `${id} is not in the contract`).toBe(true);
        expect(Object.keys(SPIKES_API).filter((id) => Object.hasOwn(SPIKES_GAPS, id))).toEqual([]);
        expect(spikes!.actions.find((a) => a.id === 'spike_group.sign')?.api).toBeNull();
        expect(Object.keys(SPIKES_GAPS)).toEqual(['spike_group.sign']);
    });

    it('decides with only the fields the contract\'s body names', () => {
        const decide = spikes!.actions.find((a) => a.id === 'spike_group.decide')!;
        for (const field of SPIKES_DECIDE_BODY) expect(decide.body, `${field} is not in the decide body`).toContain(field);
    });

    it('draws every state the contract names, or says why not', () => {
        const named = spikes!.states.map((s) => s.id).sort();
        expect([...SPIKES_STATES, ...Object.keys(SPIKES_STATE_GAPS)].sort()).toEqual(named);
        for (const why of Object.values(SPIKES_STATE_GAPS)) expect(why).toMatch(/\S/);
    });
});
