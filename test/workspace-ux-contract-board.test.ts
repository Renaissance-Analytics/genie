import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    BOARD_ACCEPTED_DAYS,
    BOARD_ANSWER,
    BOARD_API,
    BOARD_CLAIMS,
    BOARD_COLLAPSED,
    BOARD_COLUMNS,
    BOARD_DATA_ALL,
    BOARD_DATA_API,
    BOARD_FIELDS,
    BOARD_GAPS,
    BOARD_LENSES,
    BOARD_LIVE,
    BOARD_QUERY,
    BOARD_STATE_GAPS,
    BOARD_STATES,
    BOARD_PROGRESS_KEYS,
    SLICE_VERBS,
    taskSteps,
} from '../src/core/tynn-board.js';
import { RELEASE_COLOURS, RELEASE_KINDS } from '../src/core/release-kind.js';
import { SLICE_STATES } from '../src/core/slice-state.js';
import { boardJson, card, changesJson, keyPaths, shapePaths, sliceJson, ADA } from './tynn-board-fixture.js';

/**
 * THE BOARD AGAINST workspace-ux 0.17.0 (PM GC-1, Tynn #1099).
 *
 * Tynn's PM cutover replaced the Stories/Versions board (levels, drags, transitions, quick actions) with the PULL board:
 * Slices by state in five columns, proposed collapsed apart, lenses, a WIP counter, Pull next, and a card that moves
 * only by a Slice verb, never by a drop. src/core/tynn-board.ts declares Genie's side; this holds it to the contract
 * action for action: every action is offered through exactly its API or named in BOARD_GAPS with the reason, never
 * silently missing. The owner's ruling: the PM refactor REPLACES the old, so nothing of the old board is left to check.
 */
type Api = { method: string; path: string } | null;
type Action = { id: string; api: Api; to?: string };
type BoardSurface = {
    data: Record<string, unknown> & { live: Record<string, unknown> & { changes: Record<string, unknown> }; wip: Record<string, string> };
    states: Array<{ id: string }>;
    actions: Action[];
};

const contract = JSON.parse(readFileSync(new URL('../contracts/workspace-ux.json', import.meta.url), 'utf8')) as { version: string; surfaces: Array<{ id: string } & BoardSurface> };
const board = contract.surfaces.find((s) => s.id === 'board')!;
const shapes = JSON.parse(readFileSync(new URL('../contracts/tynn-rest/2026-12-01/shapes.json', import.meta.url), 'utf8')) as {
    bodies: Record<string, { shape: Record<string, string> }>;
};
/** A gap with a door in Tynn names the Slice that brings it, or says where the thing is shown instead. */
const NAMED = /Tynn #[0-9]+/;
/**
 * The actions the tab can really send (Tynn #1816: an action without a button is no action): every id its components hand
 * on as `action: '…'`, or choose for a form's one send, with the steps a card and the Slice panel offer by state, and those
 * a task offers by status. An id that is only quoted (progress words, a comparison, a lookup, a label) is no button.
 */
const ID = "'((?:slice|task|release|board)[.][a-z-]+)'";
const handedOn = (src: string): string[] => [
    ...[...src.matchAll(new RegExp(`(?<![A-Za-z0-9_.])action: ${ID}`, 'g'))].map((m) => m[1]!),
    ...[...src.matchAll(/const action = [^;]*;/g)].flatMap((m) => [...m[0].matchAll(new RegExp(ID, 'g'))].map((x) => x[1]!)),
];
const SOURCES = ['TynnBoardPanel', 'TynnBoardForms', 'TynnSlicePanel', 'TynnClaimControls'].map((f) => readFileSync(new URL(`../src/renderer/components/${f}.tsx`, import.meta.url), 'utf8'));
const sendable = new Set([
    ...SOURCES.flatMap(handedOn),
    ...Object.values(SLICE_VERBS).flat().map((verb) => `slice.${verb}`),
    ...['backlog', 'doing', 'qa', 'done', 'blocked'].flatMap((status) => taskSteps(status)).map((verb) => `task.${verb}`),
    // `slice.claim-start` is claim, then run; opening a card reads its Slice.
    'slice.claim',
    'slice.detail',
]);

describe('the Tynn tab\'s board, against the contract (0.17.0)', () => {
    it('is held to 0.17.0', () => {
        expect(contract.version).toBe('0.17.0');
    });

    it('reads one repository\'s board, or the whole project\'s, where the contract says, narrowed by its query and lenses', () => {
        expect(BOARD_DATA_API).toEqual(board.data.api);
        expect(BOARD_DATA_ALL).toEqual(board.data.all);
        expect([...BOARD_QUERY]).toEqual(board.data.query);
        expect([...BOARD_LENSES]).toEqual(board.data.lenses);
    });

    it('shows the contract\'s five columns, proposed collapsed apart, the accepted window, the answer and every field', () => {
        expect([...BOARD_COLUMNS]).toEqual(board.data.columns);
        expect([...BOARD_COLLAPSED]).toEqual(board.data.collapsed);
        expect(BOARD_ACCEPTED_DAYS).toBe(board.data.acceptedDays);
        expect([...BOARD_ANSWER]).toEqual(board.data.answer);
        expect(BOARD_FIELDS).toEqual(board.data.fields);
    });

    it('reads every WIP key the contract names (hotfix is a rule about the counts, not a key)', () => {
        expect([...BOARD_PROGRESS_KEYS].sort()).toEqual(Object.keys(board.data.wip).filter((k) => k !== 'hotfix').sort());
    });

    it('calls exactly the contract\'s API for every action it offers, and names every action it does not', () => {
        const ids = new Set(board.actions.map((a) => a.id));
        for (const action of board.actions) {
            const offered = BOARD_API[action.id];
            if (offered) expect({ id: action.id, ...offered }).toEqual({ id: action.id, ...action.api });
            else expect(BOARD_GAPS[action.id], `${action.id} is neither offered nor a named gap`).toMatch(/\S/);
            // An action Tynn's contract gives no API cannot be offered: it is a gap until it has one.
            if (action.api === null) expect(BOARD_API[action.id], action.id).toBeUndefined();
            // One with an API that the board does not offer yet names the Slice it comes with.
            else if (!offered) expect(BOARD_GAPS[action.id], action.id).toMatch(NAMED);
        }
        for (const id of [...Object.keys(BOARD_API), ...Object.keys(BOARD_GAPS)]) expect(ids.has(id), `${id} is not in the contract`).toBe(true);
        for (const id of Object.keys(BOARD_API)) expect(BOARD_GAPS[id], id).toBeUndefined();
    });

    it('every action it says it offers has something in the tab that sends it (Tynn #1816)', () => {
        expect(Object.keys(BOARD_API).filter((id) => !sendable.has(id))).toEqual([]);
        // CONTROL: the scan finds a plain button, a step and a form, and is not fooled by the words for a step's progress.
        for (const id of ['slice.assign', 'slice.run', 'task.start', 'release.edit', 'slice.propose']) expect(sendable.has(id), id).toBe(true);
        for (const id of ['task.unclaim', 'task.assign', 'release.archive']) expect(sendable.has(id), id).toBe(false);
        // CONTROL: an id that is only quoted is no button; one that is handed on is.
        expect(handedOn("const W = { 'task.claim': { running: 'x' } }; const k = ['task.claim', 'task.move']; opFor(op, 'task.claim'); if (op.action === 'task.claim') {} step={{ actionId: 'task.claim' }} refused?.action !== 'task.move'")).toEqual([]);
        expect(handedOn("onAction({ action: 'task.claim', ids }); const action = editing ? 'release.edit' : 'release.create';")).toEqual(['task.claim', 'release.edit', 'release.create']);
    });

    it('the Slice evidence panel\'s accept and reject are offered (PM GC-2), each at the contract\'s door', () => {
        expect(BOARD_GAPS['slice.accept']).toBeUndefined();
        expect(BOARD_GAPS['slice.reject']).toBeUndefined();
        expect(BOARD_API['slice.accept']).toEqual({ method: 'POST', path: '/slices/{sliceId}/accept' });
        expect(BOARD_API['slice.reject']).toEqual({ method: 'POST', path: '/slices/{sliceId}/reject' });
    });

    it('offers each card only verbs it has the call for, each to the state the contract names', () => {
        const byId = new Map(board.actions.map((a) => [a.id, a]));
        for (const [state, verbs] of Object.entries(SLICE_VERBS)) {
            expect(SLICE_STATES as readonly string[], state).toContain(state);
            for (const verb of verbs) {
                expect(BOARD_API[`slice.${verb}`], `${state} → slice.${verb}`).toBeDefined();
                expect(byId.get(`slice.${verb}`), `slice.${verb}`).toBeDefined();
            }
        }
    });

    it('names the Slice states, the release kinds and the colour tokens the contract names', () => {
        expect([...SLICE_STATES]).toEqual(board.data.sliceStates);
        expect([...RELEASE_KINDS]).toEqual(board.data.releaseKinds);
        expect([...RELEASE_COLOURS]).toEqual(board.data.releaseColours);
    });

    it('claims by the contract\'s rules', () => {
        expect(BOARD_CLAIMS).toEqual(board.data.claims);
    });

    it('goes live as the contract says: its channel, Slice, release and task events, auth, cursor and changes', () => {
        // The prose (`about`, `web`, `reconnect`, the changes' `about`) is for people; everything a client calls is compared.
        const { about: _a, web: _w, reconnect: _r, changes, ...shape } = board.data.live;
        const { about: _ca, ...changesShape } = changes;
        expect(BOARD_LIVE).toEqual({ ...shape, changes: changesShape });
    });

    it('draws every state the contract names, or names why not: never silently missing', () => {
        const contractStates = board.states.map((s) => s.id).sort();
        expect([...BOARD_STATES, ...Object.keys(BOARD_STATE_GAPS)].sort()).toEqual(contractStates);
        for (const id of Object.keys(BOARD_STATE_GAPS)) expect(BOARD_STATES as readonly string[]).not.toContain(id);
        for (const why of Object.values(BOARD_STATE_GAPS)) expect(why).toMatch(/\S/);
    });

    it('speaks only the new model: no story, version or legacy action, event or field', () => {
        const old = /\b(story|stories|version|versions|vip)\b/;
        for (const id of [...Object.keys(BOARD_API), ...Object.keys(BOARD_GAPS)]) expect(id).not.toMatch(old);
        for (const e of BOARD_LIVE.events) expect(e).not.toMatch(old);
        // A task keeps its status (tasks are not Slices); a card, a column and a release carry none.
        const { task: _task, ...sliceFields } = BOARD_FIELDS;
        for (const f of Object.values(sliceFields).flat()) expect(f).not.toMatch(/^status$|story|version/);
    });
});

describe('the board tests\' bodies are Tynn\'s (contracts/tynn-rest/2026-12-01/shapes.json)', () => {
    it('board.v1, key for key', () => {
        const body = boardJson([card('a', 'running', { holder: ADA })]);
        expect([...keyPaths(body)].sort()).toEqual([...shapePaths(shapes.bodies['board.v1']!.shape)].sort());
    });

    it('board_changes.v1, key for key', () => {
        const body = changesJson([card('a', 'running', { holder: ADA })], ['a']);
        expect([...keyPaths(body)].sort()).toEqual([...shapePaths(shapes.bodies['board_changes.v1']!.shape)].sort());
    });

    it('slice.v1, key for key', () => {
        expect([...keyPaths(sliceJson('s1'))].sort()).toEqual([...shapePaths(shapes.bodies['slice.v1']!.shape)].sort());
    });
});
