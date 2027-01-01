import { createHash } from 'node:crypto';
// Releases' own import (the board block imports from the same module by name).
import * as releaseKind from '../src/core/release-kind.js';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BOARD_LIVE } from '../src/core/tynn-board.js';
import {
    RELEASES_ANSWER,
    RELEASES_API,
    RELEASE_DECISION_ANSWER,
    RELEASES_DATA_API,
    RELEASES_FIELDS,
    RELEASES_GAPS,
    RELEASES_LIVE,
    RELEASES_QUERY,
    RELEASES_STATE_GAPS,
    RELEASES_STATES,
    RELEASES_TOP_SLICES,
    RELEASES_TOTALS,
    TYNN_PAGES,
    TYNN_SECTIONS,
    HOME_ANSWER,
    HOME_API,
    HOME_DASHBOARD,
    HOME_DATA_API,
    HOME_DETAILS,
    HOME_DETAILS_FIELDS,
    HOME_DETAILS_GAPS,
    HOME_FIELDS,
    HOME_FIELD_GAPS,
    HOME_LIVE,
    HOME_QUERY,
    HOME_RANGES,
    HOME_SECTIONS,
    HOME_STATES,
    HOME_WRITE_GUARD,
} from '../src/core/tynn-pages.js';
import {
    FEATURES_ANSWER,
    FEATURES_API,
    FEATURES_DATA_API,
    FEATURES_ENVELOPE,
    FEATURES_FIELDS,
    FEATURES_FORMS,
    FEATURES_LIVE,
    FEATURES_MANAGE_GUARD,
    FEATURES_SCOPE,
    FEATURES_STATES,
    FEATURES_TABS,
} from '../src/core/tynn-features.js';

/**
 * THE WORKSPACE-UX DRIFT WATCHER, Genie's side (genie#1295).
 *
 * The owner, 2026-10-27: "our CI and active spec documentation should include a drift watcher on workspace UX (not just
 * ui). tynn and genie and genie cloud (and supporting repos) are tightly connected and need to stay in sync."
 *
 * contracts/workspace-ux.json says, surface by surface, what a person can DO, what they SEE, and the Tynn API each action
 * uses. tynn.ai owns the contract (the owner, 2026-10-31, q_cb19b598): every published version is canonical in
 * Renaissance-Analytics/tynn.ai at contracts/workspace-ux/<version>/workspace-ux.json, and tynn.ai checks its side there
 * (its routes, its state machines, its web board's own rules) and watches this repo's pin. This checks Genie's: the Tynn tab's declared behaviour in src/core/tynn-board.ts must be the contract's, action for action. An
 * action Genie does not offer yet is named in BOARD_GAPS with the reason — never silently missing.
 */
type Api = { method: string; path: string } | null;
type Action = { id: string; web: string; api: Api; to?: string };
type Board = {
    data: {
        api: { method: string; path: string };
        levels: Record<string, { scope: string; columns: string[] }>;
        fields: Record<string, string[]>;
        claims: Record<string, unknown>;
        drag: Record<string, unknown>;
        transitions: Record<string, Record<string, string[]>>;
        quickActions: Record<string, Record<string, { verb: string; guard?: string }>>;
        live: Record<string, unknown>;
    };
    states: Array<{ id: string }>;
    actions: Action[];
};

const bytes = readFileSync(new URL('../contracts/workspace-ux.json', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const contract = JSON.parse(bytes) as { $id: string; contract: string; version: string; surfaces: Array<{ id: string } & Board> };
/**
 * The pin beside the copy: the tynn.ai commit that published the version this repo declares against, its path there,
 * and its bytes' hash. tynn.ai is private and this repo's CI is public, so nothing here can fetch it: the pin RECORDS the
 * published bytes' hash and the copy is held to it offline.
 */
const pin = JSON.parse(readFileSync(new URL('../contracts/workspace-ux.pin.json', import.meta.url), 'utf8')) as Record<string, unknown> & {
    repository: string; contract: string; version: string; commit: string; path: string; sha256: string;
};
/** 0.1.0–0.5.0 were published in Civicognita/shared-schemas and brought to tynn.ai byte for byte, so their $id names its tags. */
const LAST_SHARED_SCHEMAS_VERSION = '0.5.0';
const compareVersions = (v: string, w: string) => {
    const p = v.split('.').map(Number);
    const q = w.split('.').map(Number);
    for (let i = 0; i < 3; i++) {
        const d = (p[i] ?? 0) - (q[i] ?? 0);
        if (d !== 0) return d;
    }
    return 0;
};
const publishedInSharedSchemas = (v: string) => compareVersions(v, LAST_SHARED_SCHEMAS_VERSION) <= 0;
const board = contract.surfaces.find((s) => s.id === 'board')!;

describe('the contract file', () => {
    it('pins the board, Issues, Releases, Home and Features to the 0.17.0 contract', () => {
        expect(pin).toEqual({
            repository: 'Renaissance-Analytics/tynn.ai',
            contract: 'workspace-ux',
            version: '0.17.0',
            commit: 'dc5b1d4ba76597a401b3f9bcae3aa5db8d49b8a2',
            path: 'contracts/workspace-ux/0.17.0/workspace-ux.json',
            sha256: '0b9fa33698cd46aaf6a7fa797c5ae1b5fa70f1421f3a0977db689d286c73f31a',
        });
    });

    it('pins a PUBLISHED contract: a commit of Renaissance-Analytics/tynn.ai, the version\'s path there and the sha256 of its bytes', () => {
        expect(pin.repository).toBe('Renaissance-Analytics/tynn.ai');
        expect(pin.contract).toBe('workspace-ux');
        expect(pin.version).toMatch(/^\d+\.\d+\.\d+$/);
        expect(pin.path).toBe(`contracts/workspace-ux/${pin.version}/workspace-ux.json`);
        expect(pin.commit).toMatch(/^[0-9a-f]{40}$/);
        expect(pin.sha256).toMatch(/^[0-9a-f]{64}$/);
        // A version is published by merging it to tynn.ai main; there is no tag to name (the shared-schemas tags are gone).
        expect(pin).not.toHaveProperty('tag');
        expect(pin).not.toHaveProperty('tagObject');
    });

    it('is not stale: the copy here is byte for byte the pinned version (it changes in tynn.ai first)', () => {
        expect(createHash('sha256').update(bytes).digest('hex')).toBe(pin.sha256);
        expect(contract.contract).toBe(pin.contract);
        expect(contract.version).toBe(pin.version);
        expect(contract.$id).toBe(publishedInSharedSchemas(pin.version)
            ? `https://raw.githubusercontent.com/Civicognita/shared-schemas/workspace-ux/v${pin.version}/${pin.path}`
            : `https://raw.githubusercontent.com/${pin.repository}/main/${pin.path}`);
        expect(board).toBeDefined();
    });

    it('names each version\'s $id by where it was published', () => {
        expect(publishedInSharedSchemas('0.1.0')).toBe(true);
        expect(publishedInSharedSchemas('0.5.0')).toBe(true);
        expect(publishedInSharedSchemas('0.6.0')).toBe(false);
        expect(publishedInSharedSchemas('0.10.0')).toBe(false);
        expect(publishedInSharedSchemas('1.0.0')).toBe(false);
    });
});

describe('WIP and VIP are gone (0.15.0)', () => {
    it('the contract has no wip or vip surface, and the tab has no such page or section', () => {
        const ids = contract.surfaces.map((s) => s.id);
        expect(ids).not.toContain('wip');
        expect(ids).not.toContain('vip');
        expect(TYNN_PAGES as readonly string[]).not.toContain('wip');
        expect(TYNN_PAGES as readonly string[]).not.toContain('vip');
        expect(TYNN_SECTIONS.map((s) => s.id as string)).not.toContain('wip');
        expect(TYNN_SECTIONS.map((s) => s.id as string)).not.toContain('vip');
        // CONTROL: the pages the contract does name are the tab's.
        for (const page of TYNN_PAGES) expect(ids).toContain(page);
    });
});

describe('the Tynn tab\'s Releases, against the contract (0.17.0)', () => {
    type Releases = {
        data: {
            api: { method: string; path: string }; query: string[]; answer: string[]; fields: Record<string, string[]>; order: string; topSlices: number; totals: string[];
            list: { method: string; path: string }; decision: { method: string; path: string; answer: string[] }; releaseKinds: string[]; live: Record<string, unknown>;
        };
        states: Array<{ id: string }>;
        actions: Action[];
    };
    const releases = contract.surfaces.find((s) => s.id === 'releases') as unknown as Releases | undefined;

    it('is in the contract', () => {
        expect(releases).toBeDefined();
    });

    it('reads Releases at the overview, with its query, answer, fields, top Slices and totals', () => {
        expect(RELEASES_DATA_API).toEqual(releases!.data.api);
        expect(RELEASES_QUERY).toEqual(releases!.data.query);
        expect(RELEASES_ANSWER).toEqual(releases!.data.answer);
        expect(RELEASES_FIELDS).toEqual(releases!.data.fields);
        expect(RELEASES_TOP_SLICES).toBe(releases!.data.topSlices);
        expect(RELEASES_TOTALS).toEqual(releases!.data.totals);
        expect([...releaseKind.RELEASE_KINDS]).toEqual(releases!.data.releaseKinds);
        // Genie keeps Tynn's order: it sorts nothing itself.
        expect(releases!.data.order).toBe('newest first');
        // The decision's answer, sign_url included: the page its signer signs on (tynn #535), which Genie links to as is.
        expect(RELEASE_DECISION_ANSWER).toEqual(releases!.data.decision.answer);
        expect(RELEASE_DECISION_ANSWER).toContain('sign_url');
    });

    it('calls exactly the contract\'s API for every action it offers, and names every action it does not', () => {
        const ids = new Set(releases!.actions.map((a) => a.id));
        for (const action of releases!.actions) {
            const offered = RELEASES_API[action.id];
            if (offered) expect({ id: action.id, ...offered }).toEqual({ id: action.id, ...action.api });
            else expect(RELEASES_GAPS[action.id], `${action.id} is neither offered nor a named gap`).toMatch(/\S/);
        }
        for (const id of [...Object.keys(RELEASES_API), ...Object.keys(RELEASES_GAPS)]) expect(ids.has(id), `${id} is not in the contract`).toBe(true);
        expect(Object.keys(RELEASES_API).filter((id) => Object.hasOwn(RELEASES_GAPS, id))).toEqual([]);
    });

    it('goes live on the board\'s rings as the contract says, and draws every state the contract names or says why not', () => {
        const { about: _about, web: _web, ...shape } = releases!.data.live;
        expect(RELEASES_LIVE).toEqual(shape);
        expect(RELEASES_LIVE.channel).toBe(BOARD_LIVE.channel);
        const named = releases!.states.map((s) => s.id).sort();
        expect([...RELEASES_STATES, ...Object.keys(RELEASES_STATE_GAPS)].sort()).toEqual(named);
        for (const why of Object.values(RELEASES_STATE_GAPS)) expect(why).toMatch(/\S/);
    });
});

describe('the Tynn tab\'s Home, against the contract (0.17.0)', () => {
    type Home = {
        data: {
            api: { method: string; path: string }; query: string[]; sections: string[]; ranges: number[]; answer: string[]; dashboard: string[]; details: string[];
            fields: Record<string, string[]>; write: { action: string; guard: string; fields: string[] }; live: Record<string, unknown>;
        };
        states: Array<{ id: string }>;
        actions: Action[];
    };
    const home = contract.surfaces.find((s) => s.id === 'home') as unknown as Home | undefined;

    it('is in the contract', () => {
        expect(home).toBeDefined();
    });

    it('reads the Home where the contract says, with its query, sections, ranges, answer, dashboard, details and their rows', () => {
        expect(HOME_DATA_API).toEqual(home!.data.api);
        expect(HOME_QUERY).toEqual(home!.data.query);
        expect(HOME_SECTIONS).toEqual(home!.data.sections);
        expect(HOME_RANGES.map(Number)).toEqual(home!.data.ranges);
        expect(HOME_ANSWER).toEqual(home!.data.answer);
        expect(HOME_DASHBOARD).toEqual(home!.data.dashboard);
        // What the Details do not show yet is named, each with the Slice that brings it; nothing is silently missing.
        expect([...HOME_DETAILS]).toEqual(home!.data.details.filter((id) => !Object.hasOwn(HOME_DETAILS_GAPS, id)));
        expect(HOME_FIELDS).toEqual(Object.fromEntries(Object.entries(home!.data.fields).filter(([id]) => !Object.hasOwn(HOME_FIELD_GAPS, id))));
        expect(Object.keys(HOME_DETAILS_GAPS).filter((id) => !home!.data.details.includes(id))).toEqual([]);
        expect(Object.keys(HOME_FIELD_GAPS).filter((id) => !Object.hasOwn(home!.data.fields, id))).toEqual([]);
        for (const why of [...Object.values(HOME_DETAILS_GAPS), ...Object.values(HOME_FIELD_GAPS)]) expect(why).toMatch(/Tynn #[0-9]+/);
    });

    it('saves the Details at exactly the contract\'s door, with the web form\'s fields, behind its guard', () => {
        expect(home!.actions.map((a) => a.id)).toEqual(Object.keys(HOME_API));
        for (const action of home!.actions) expect({ id: action.id, ...HOME_API[action.id] }).toEqual({ id: action.id, ...action.api });
        expect(home!.data.write.action).toBe('details.update');
        expect([...HOME_DETAILS_FIELDS]).toEqual(home!.data.write.fields);
        expect(HOME_WRITE_GUARD).toBe(home!.data.write.guard);
    });

    it('goes live on the board\'s rings as the contract says, with a view for every state', () => {
        const { about: _about, web: _web, ...shape } = home!.data.live;
        expect(HOME_LIVE).toEqual(shape);
        expect(HOME_LIVE.channel).toBe(BOARD_LIVE.channel);
        expect([...HOME_STATES].sort()).toEqual(home!.states.map((s) => s.id).sort());
    });
});

describe('the Tynn tab\'s Features, against the contract (0.10.0)', () => {
    type Features = {
        scope: string;
        data: {
            api: { method: string; path: string }; tabs: string[]; answer: string[]; fields: Record<string, string[]>;
            forms: Record<string, { fields: string[]; required: string[]; max?: Record<string, number> }>;
            manage: { guard: string }; envelope: { field: string; values: string[] }; live: Record<string, unknown>;
        };
        states: Array<{ id: string }>;
        actions: Action[];
    };
    const features = contract.surfaces.find((s) => s.id === 'features') as unknown as Features | undefined;

    it('is in the contract, on its own pairing scope', () => {
        expect(features).toBeDefined();
        expect(FEATURES_SCOPE).toBe(features!.scope);
    });

    it('reads the page where the contract says, with its tabs, answer and every row\'s fields', () => {
        expect(FEATURES_DATA_API).toEqual(features!.data.api);
        expect(FEATURES_TABS).toEqual(features!.data.tabs);
        expect(FEATURES_ANSWER).toEqual(features!.data.answer);
        expect(FEATURES_FIELDS).toEqual(features!.data.fields);
        expect(FEATURES_ENVELOPE).toEqual({ field: features!.data.envelope.field, values: features!.data.envelope.values });
        expect(FEATURES_MANAGE_GUARD).toBe(features!.data.manage.guard);
    });

    it('writes with exactly the web forms\' fields, requirements and limits', () => {
        const forms = Object.fromEntries(Object.entries(features!.data.forms).map(([k, f]) => [k, { fields: f.fields, required: f.required, max: f.max ?? {} }]));
        expect(FEATURES_FORMS).toEqual(forms);
    });

    it('calls exactly the contract\'s API for every action, and offers no other', () => {
        expect(Object.keys(FEATURES_API).sort()).toEqual(features!.actions.map((a) => a.id).sort());
        for (const action of features!.actions) expect({ id: action.id, ...FEATURES_API[action.id] }).toEqual({ id: action.id, ...action.api });
    });

    it('goes live on the page\'s own channel as the contract says, with a view for every state', () => {
        const { about: _about, web: _web, ...shape } = features!.data.live;
        expect(FEATURES_LIVE).toEqual(shape);
        expect([...FEATURES_STATES].sort()).toEqual(features!.states.map((s) => s.id).sort());
    });
});

