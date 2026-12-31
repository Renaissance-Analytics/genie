// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TynnBoardPorts } from '../src/main/tynn-board-client.js';
import { runTynnPageAction } from '../src/main/tynn-page-client.js';
import { readTynnSpikes } from '../src/main/tynn-spikes-client.js';
import { TYNN_PAGES, TYNN_SECTIONS } from '../src/core/tynn-pages.js';
import {
    decideBlockers,
    decideBody,
    parseSpikeGroup,
    parseSpikeGroups,
    spikesActionRequest,
    type SpikesView,
} from '../src/core/tynn-spikes.js';
import { TynnSpikesPanel, type SpikeDecideOp } from '../src/renderer/components/TynnSpikesPanel.js';

/**
 * PM GC-3 (Tynn #936), the Spikes half: tynn.ai's Spike page in the Tynn tab (workspace-ux 0.15.0 surface `spikes`).
 *  - The project's Spike groups, newest first; one group with its question, success boundary, baseline and time-box, and
 *    its Spikes side by side with their measured results.
 *  - Decide (POST /spike-groups/{group}/decide): the decision, the winner or "none", the measured results per Spike, and
 *    the follow-on Slice or why there is none. Offered only when the group is open and every Spike awaits review (or was
 *    cancelled); otherwise it says which Spike holds it up, or that some Spikes are hidden from this person.
 *  - A person's decide through Genie is a DRAFT memo: the group is then `deciding`, and the panel says plainly that it
 *    awaits the signer's signature on tynn.ai, with a direct "Open in Tynn to sign" link to the group's page
 *    (`signoff.url`; no link when Tynn sends none). Signing has no API (spike_group.sign is web only).
 *  - A refused decide shows Tynn's code, words, rule, what is missing and who can fix it.
 */
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
});
const $ = (sel: string) => host.querySelector(sel);
const $$ = (sel: string) => [...host.querySelectorAll(sel)];

type Call = { path: string; method: string; body?: unknown };
function ports(byPath: Record<string, { status: number; body: unknown }>) {
    const calls: Call[] = [];
    const p: TynnBoardPorts = {
        signedIn: () => true,
        projectFor: (ws) => (ws === 'ws1' ? 'p1' : null),
        request: async (path, init) => {
            calls.push({ path, method: init.method, ...(init.body !== undefined ? { body: init.body } : {}) });
            const a = byPath[`${init.method} ${path}`] ?? byPath[path] ?? { status: 404, body: { message: 'Not Found' } };
            return { ok: a.status < 300, status: a.status, json: async () => a.body };
        },
    };
    return { p, calls };
}
const P = '/api/v1/projects/p1';
const SIGN_URL = 'https://tynn.ai/u/sample-owner/sample-project/spikes?group=7';

/** GET /spike-groups (spike_group.list). */
const LIST = {
    data: [
        { id: 'g7', number: 7, question: 'Which sync engine keeps up with 10k files?', state: 'open', timebox_ends_at: '2026-12-20T00:00:00+00:00', overdue: false, spike_count: 2, hidden_spikes: 0, awaiting_review: 2, updated_at: '2026-12-15T10:00:00+00:00' },
        { id: 'g6', number: 6, question: 'Can search run offline?', state: 'deciding', timebox_ends_at: '2026-12-01T00:00:00+00:00', overdue: true, spike_count: 2, hidden_spikes: 0, awaiting_review: 0, updated_at: '2026-12-10T10:00:00+00:00' },
    ],
};
const spike = (n: number, title: string, state: string, label: string, over: Record<string, unknown> = {}) => ({
    id: `s${n}`, number: n, slug: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'), title, state, state_label: label, overdue: false, winner: false, results: [], ...over,
});
/** GET /spike-groups/7 (spike_group.v1): open, both Spikes awaiting review, so it can be decided. */
const OPEN = {
    spike_group: {
        id: 'g7', number: 7, question: 'Which sync engine keeps up with 10k files?', success_boundary: 'Under 2 s for a full rescan of 10k files',
        baseline: 'Today: 9 s', representative_data: null, timebox_ends_at: '2026-12-20T00:00:00+00:00', overdue: false, state: 'open', revision: 4,
        repository: { id: 'r1', name: 'sample-app' }, created_at: '2026-12-08T00:00:00+00:00',
        spikes: [
            spike(61, 'Watcher on inotify', 'awaiting_review', 'Awaiting review', { results: [{ id: 'e1', note: 'Rescan 1.4 s on 10k files', url: 'https://ci.example.test/runs/61', at: '2026-12-14T00:00:00+00:00' }] }),
            spike(62, 'Polling with a hash cache', 'awaiting_review', 'Awaiting review', { results: [{ id: 'e2', note: 'Rescan 3.8 s on 10k files', url: null, at: '2026-12-14T01:00:00+00:00' }] }),
        ],
        hidden_spikes: 0, winner_slice_id: null, follow_on: null, memo: null, memo_history: [],
        signoff: { rule: 'owner', label: 'the project owner', owner_may_sign: true, url: SIGN_URL },
    },
};
/** After a person's decide through Genie: a draft memo waiting for the signer. */
const DECIDING = {
    spike_group: {
        ...OPEN.spike_group, state: 'deciding', revision: 5,
        spikes: [{ ...OPEN.spike_group.spikes[0]!, winner: true }, OPEN.spike_group.spikes[1]!],
        winner_slice_id: 's61',
        memo: { id: 'm1', status: 'draft', digest: 'd1', author_type: 'user', created_at: '2026-12-15T11:00:00+00:00', body: { decision: 'Go with the inotify watcher.', winner_slice_id: 's61', measured_results: [{ slice: '61', metric: 'rescan', value: '1.4 s', conditions: '10k files' }], follow_on: { title: 'Ship the inotify watcher' }, no_follow_on_reason: null } },
        memo_history: [{ id: 'm1', status: 'draft', author_type: 'user', created_at: '2026-12-15T11:00:00+00:00' }],
    },
};
const DECIDED = {
    spike_group: {
        ...DECIDING.spike_group, state: 'decided', revision: 6,
        follow_on: { id: 's70', number: 70, title: 'Ship the inotify watcher', state: 'proposed' },
        memo: { ...DECIDING.spike_group.memo, status: 'signed' },
    },
};
const DECIDE_REFUSAL = {
    refused: true, code: 'state', message: 'Spike group 7 is decided: it has nothing left to decide.',
    rule: { scope: 'spike', key: 'decide.state' }, missing: ['an open Spike group'], fix: { who: 'anyone' },
};

describe('the Spikes page joins the tab', () => {
    it('is a page of the tab, between the Board and Releases as in tynn.ai\'s nav, with tynn.ai\'s flask', () => {
        expect(TYNN_PAGES).toContain('spikes');
        const ids = TYNN_SECTIONS.map((s) => s.id);
        expect(ids.indexOf('spikes')).toBe(ids.indexOf('board') + 1);
        expect(ids.indexOf('releases')).toBe(ids.indexOf('spikes') + 1);
        expect(TYNN_SECTIONS.find((s) => s.id === 'spikes')).toMatchObject({ icon: 'flask-conical', label: 'Spikes' });
    });
});

describe('the core reads Tynn\'s Spike groups', () => {
    it('parseSpikeGroups reads the list, newest first as Tynn sends it; not a list is null', () => {
        const groups = parseSpikeGroups(LIST)!;
        expect(groups.map((g) => [g.number, g.state, g.overdue, g.spikeCount, g.awaitingReview, g.hiddenSpikes])).toEqual([[7, 'open', false, 2, 2, 0], [6, 'deciding', true, 2, 0, 0]]);
        expect(groups[0]!.question).toBe('Which sync engine keeps up with 10k files?');
        expect(parseSpikeGroups({ spike_group: {} })).toBeNull();
    });

    it('parseSpikeGroup reads a group: question, boundary, baseline, time-box, its Spikes with results, the memo and who signs where', () => {
        const g = parseSpikeGroup(OPEN)!;
        expect([g.number, g.state, g.revision, g.successBoundary, g.baseline]).toEqual([7, 'open', 4, 'Under 2 s for a full rescan of 10k files', 'Today: 9 s']);
        expect(g.spikes.map((s) => [s.number, s.state, s.stateLabel, s.winner, s.results.map((r) => r.note)])).toEqual([
            [61, 'awaiting_review', 'Awaiting review', false, ['Rescan 1.4 s on 10k files']],
            [62, 'awaiting_review', 'Awaiting review', false, ['Rescan 3.8 s on 10k files']],
        ]);
        expect(g.spikes[0]!.results[0]!.url).toBe('https://ci.example.test/runs/61');
        expect(g.signoff).toEqual({ label: 'the project owner', url: SIGN_URL });
        expect(g.memo).toBeNull();
        const d = parseSpikeGroup(DECIDING)!;
        expect(d.memo).toMatchObject({ status: 'draft', decision: 'Go with the inotify watcher.', followOnTitle: 'Ship the inotify watcher' });
        // Only an absolute https page is a link.
        expect(parseSpikeGroup({ spike_group: { ...OPEN.spike_group, signoff: { ...OPEN.spike_group.signoff, url: 'javascript:alert(1)' } } })!.signoff.url).toBeNull();
        expect(parseSpikeGroup({ spike_group: { ...OPEN.spike_group, signoff: { rule: 'owner', label: 'the project owner', owner_may_sign: true } } })!.signoff.url).toBeNull();
        expect(parseSpikeGroup(LIST)).toBeNull();
    });

    it('decide is held up by any Spike not awaiting review (or cancelled), by Spikes this person cannot see, and by no Spikes at all', () => {
        expect(decideBlockers(parseSpikeGroup(OPEN)!)).toEqual([]);
        const running = parseSpikeGroup({ spike_group: { ...OPEN.spike_group, spikes: [OPEN.spike_group.spikes[0]!, spike(62, 'Polling', 'running', 'Running')] } })!;
        expect(decideBlockers(running)).toEqual(['Spike #62 is Running']);
        const cancelled = parseSpikeGroup({ spike_group: { ...OPEN.spike_group, spikes: [OPEN.spike_group.spikes[0]!, spike(62, 'Polling', 'cancelled', 'Cancelled')] } })!;
        expect(decideBlockers(cancelled)).toEqual([]);
        const hidden = parseSpikeGroup({ spike_group: { ...OPEN.spike_group, hidden_spikes: 1 } })!;
        expect(decideBlockers(hidden)).toEqual(['1 Spike in this group is hidden from you']);
        expect(decideBlockers(parseSpikeGroup({ spike_group: { ...OPEN.spike_group, spikes: [] } })!)).toEqual(['The group has no Spikes yet']);
    });

    it('decideBody sends only the contract\'s fields, and refuses what Tynn would refuse before asking', () => {
        const good = { winner: '61', decision: '  Go with the inotify watcher. ', measured_results: [{ slice: '61', metric: 'rescan', value: '1.4 s', conditions: '' }, { slice: '62', metric: '', value: '', conditions: '' }], follow_on: { title: 'Ship the inotify watcher', description: 'Behind a flag' }, no_follow_on_reason: 'ignored when there is a follow-on', expected_revision: 4, extra: 'never sent' };
        expect(decideBody(good)).toEqual({
            ok: true,
            body: { winner: '61', decision: 'Go with the inotify watcher.', measured_results: [{ slice: '61', metric: 'rescan', value: '1.4 s', conditions: null }], follow_on: { title: 'Ship the inotify watcher', description: 'Behind a flag' }, expected_revision: 4 },
        });
        expect(decideBody({ ...good, follow_on: { title: ' ' }, no_follow_on_reason: 'Polling is good enough' })).toEqual({
            ok: true,
            body: { winner: '61', decision: 'Go with the inotify watcher.', measured_results: [{ slice: '61', metric: 'rescan', value: '1.4 s', conditions: null }], no_follow_on_reason: 'Polling is good enough', expected_revision: 4 },
        });
        expect(decideBody({ ...good, winner: 'none' })).toMatchObject({ ok: true, body: { winner: 'none' } });
        expect(decideBody({ ...good, decision: ' ' })).toMatchObject({ ok: false, reason: expect.stringMatching(/decision/i) });
        expect(decideBody({ ...good, winner: '' })).toMatchObject({ ok: false, reason: expect.stringMatching(/winner/i) });
        expect(decideBody({ ...good, measured_results: [{ slice: '61', metric: '', value: '1 s' }] })).toMatchObject({ ok: false, reason: expect.stringMatching(/measured/i) });
        expect(decideBody({ ...good, follow_on: undefined, no_follow_on_reason: '' })).toMatchObject({ ok: false, reason: expect.stringMatching(/follow-on/i) });
        expect(decideBody(null)).toMatchObject({ ok: false });
    });

    it('spikesActionRequest is the decide door for a group, and nothing else', () => {
        expect(spikesActionRequest('p1', 'spike_group.decide', '7')).toEqual({ method: 'POST', path: `${P}/spike-groups/7/decide` });
        expect(spikesActionRequest('p1', 'spike_group.decide', undefined)).toBeNull();
        expect(spikesActionRequest('p1', 'spike_group.sign', '7')).toBeNull();
        expect(spikesActionRequest('p1', 'details.update', undefined)).toBeNull();
    });
});

describe('the read: the groups, then the group asked for (or the newest)', () => {
    it('reads the list, then the newest group\'s detail', async () => {
        const { p, calls } = ports({ [`${P}/spike-groups`]: { status: 200, body: LIST }, [`${P}/spike-groups/7`]: { status: 200, body: OPEN } });
        const r = await readTynnSpikes(p, 'ws1', {});
        expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([`GET ${P}/spike-groups`, `GET ${P}/spike-groups/7`]);
        const view = (r as { ok: true; page: 'spikes'; view: SpikesView }).view;
        expect(r).toMatchObject({ ok: true, page: 'spikes' });
        expect(view.groups.map((g) => g.number)).toEqual([7, 6]);
        expect(view.chosen).toBe(7);
        expect(view.group?.number).toBe(7);
    });

    it('reads the group asked for when it is in the list; anything else is the newest', async () => {
        const { p, calls } = ports({ [`${P}/spike-groups`]: { status: 200, body: LIST }, [`${P}/spike-groups/6`]: { status: 200, body: DECIDING } });
        const view = ((await readTynnSpikes(p, 'ws1', { group: '6' })) as { ok: true; view: SpikesView }).view;
        expect(calls.at(-1)?.path).toBe(`${P}/spike-groups/6`);
        expect(view.chosen).toBe(6);
        const other = ports({ [`${P}/spike-groups`]: { status: 200, body: LIST }, [`${P}/spike-groups/7`]: { status: 200, body: OPEN } });
        await readTynnSpikes(other.p, 'ws1', { group: '99' });
        expect(other.calls.at(-1)?.path).toBe(`${P}/spike-groups/7`);
    });

    it('no groups asks for no detail; a detail Tynn will not give is said in its place, and the list still reads', async () => {
        const empty = ports({ [`${P}/spike-groups`]: { status: 200, body: { data: [] } } });
        const ev = ((await readTynnSpikes(empty.p, 'ws1', {})) as { ok: true; view: SpikesView }).view;
        expect(empty.calls).toHaveLength(1);
        expect(ev).toMatchObject({ groups: [], group: null, chosen: null });
        const refused = ports({ [`${P}/spike-groups`]: { status: 200, body: LIST }, [`${P}/spike-groups/7`]: { status: 500, body: { message: 'Boom' } } });
        const rv = ((await readTynnSpikes(refused.p, 'ws1', {})) as { ok: true; view: SpikesView }).view;
        expect(rv.groups).toHaveLength(2);
        expect(rv.group).toBeNull();
        expect(rv.groupRefused).toContain('Boom');
    });

    it('not linked, signed out and Tynn\'s 404 read as the board\'s do', async () => {
        const { p } = ports({});
        expect(await readTynnSpikes(p, 'other', {})).toMatchObject({ ok: false, state: 'not-linked' });
        expect(await readTynnSpikes({ ...p, signedIn: () => false }, 'ws1', {})).toMatchObject({ ok: false, state: 'signed-out' });
        expect(await readTynnSpikes(p, 'ws1', {})).toMatchObject({ ok: false, state: 'signed-out' });
    });
});

describe('decide goes to Tynn\'s door, through the page\'s write', () => {
    const body = { winner: '61', decision: 'Go with the inotify watcher.', measured_results: [{ slice: '61', metric: 'rescan', value: '1.4 s', conditions: '10k files' }], follow_on: { title: 'Ship the inotify watcher' }, expected_revision: 4 };
    const ANSWER = { spike_group: { id: 'g7', number: 7 }, state: 'deciding', revision: 5, timebox_ends_at: '2026-12-20T00:00:00+00:00', memo: { id: 'm1', status: 'draft', digest: 'd1' }, signoff: { status: 'pending', needed: 'the project owner', url: SIGN_URL } };

    it('POSTs exactly the decide body to /spike-groups/{group}/decide; the tab then reads the group again', async () => {
        const { p, calls } = ports({ [`POST ${P}/spike-groups/7/decide`]: { status: 200, body: ANSWER } });
        const r = await runTynnPageAction(p, 'ws1', { action: 'spike_group.decide', id: '7', body });
        expect(calls).toEqual([{ path: `${P}/spike-groups/7/decide`, method: 'POST', body: { winner: '61', decision: 'Go with the inotify watcher.', measured_results: [{ slice: '61', metric: 'rescan', value: '1.4 s', conditions: '10k files' }], follow_on: { title: 'Ship the inotify watcher' }, expected_revision: 4 } }]);
        expect(r).toEqual({ ok: true, page: null });
    });

    it('a refused decide comes back in Tynn\'s words with its code, rule, what is missing and who can fix it', async () => {
        const { p } = ports({ [`POST ${P}/spike-groups/7/decide`]: { status: 422, body: DECIDE_REFUSAL } });
        const r = await runTynnPageAction(p, 'ws1', { action: 'spike_group.decide', id: '7', body });
        expect(r).toMatchObject({ ok: false, reason: expect.stringContaining('nothing left to decide'), code: 'state', rule: { scope: 'spike', key: 'decide.state' }, missing: ['an open Spike group'], fix: { who: 'anyone' } });
    });

    it('a body Tynn would refuse is not sent', async () => {
        const { p, calls } = ports({});
        const r = await runTynnPageAction(p, 'ws1', { action: 'spike_group.decide', id: '7', body: { ...body, decision: '' } });
        expect(r).toMatchObject({ ok: false, state: 'error', reason: expect.stringMatching(/decision/i) });
        expect(calls).toEqual([]);
    });
});

// ── The panel ────────────────────────────────────────────────────────────────────────────────────────────────────────

const VIEW = (detail: unknown, over: Partial<SpikesView> = {}): SpikesView => ({
    groups: parseSpikeGroups(LIST)!,
    chosen: 7,
    group: detail === null ? null : parseSpikeGroup(detail),
    groupRefused: null,
    ...over,
});
function draw(view: SpikesView, decide: SpikeDecideOp | null = null) {
    const onGroup = vi.fn<(n: number) => void>();
    const onDecide = vi.fn<(body: Record<string, unknown>) => void>();
    act(() => root.render(<TynnSpikesPanel state={{ state: 'ready', view }} onGroup={onGroup} onDecide={onDecide} decide={decide} />));
    return { onGroup, onDecide };
}
function type(el: Element | null, value: string) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    act(() => {
        Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
        el!.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    });
}

describe('the Spikes panel', () => {
    it('lists the groups newest first: number, question, state, time-box (overdue marked), Spikes and how many await review; picking one asks for it', () => {
        const { onGroup } = draw(VIEW(OPEN));
        const rows = $$('[data-spike-group-row]');
        expect(rows.map((r) => r.getAttribute('data-spike-group-row'))).toEqual(['7', '6']);
        expect(rows[0]!.getAttribute('aria-pressed')).toBe('true');
        expect(rows[0]!.getAttribute('data-spike-group-state')).toBe('open');
        expect(rows[0]!.textContent).toContain('Which sync engine keeps up with 10k files?');
        expect(rows[0]!.querySelector('[data-spike-group-count]')?.textContent).toMatch(/2 Spikes.*2 awaiting review/);
        expect(rows[0]!.querySelector('[data-spike-group-overdue]')).toBeNull();
        expect(rows[1]!.querySelector('[data-spike-group-overdue]')).not.toBeNull();
        act(() => { (rows[1] as HTMLElement).click(); });
        expect(onGroup).toHaveBeenLastCalledWith(6);
    });

    it('shows the group: its question, success boundary, baseline, time-box, and its Spikes side by side with their measured results', () => {
        draw(VIEW(OPEN));
        const g = $('[data-spike-group="7"]')!;
        expect(g.querySelector('[data-spike-question]')?.textContent).toContain('Which sync engine');
        expect(g.querySelector('[data-spike-boundary]')?.textContent).toContain('Under 2 s');
        expect(g.querySelector('[data-spike-baseline]')?.textContent).toContain('Today: 9 s');
        expect(g.querySelector('[data-spike-timebox]')?.textContent).toContain(new Date('2026-12-20T00:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
        const spikes = [...g.querySelectorAll('[data-spike]')];
        expect(spikes.map((s) => [s.getAttribute('data-spike'), s.getAttribute('data-spike-state')])).toEqual([['61', 'awaiting_review'], ['62', 'awaiting_review']]);
        expect(spikes[0]!.querySelector('[data-spike-result]')?.textContent).toContain('Rescan 1.4 s on 10k files');
        expect(spikes[0]!.querySelector('[data-spike-result-link]')?.getAttribute('href')).toBe('https://ci.example.test/runs/61');
        expect(spikes[1]!.querySelector('[data-spike-result-link]')).toBeNull();
    });

    it('an open group whose Spikes all await review offers decide: the decision, the winner or none, measured results per Spike, and the follow-on or why none', () => {
        const { onDecide } = draw(VIEW(OPEN));
        expect($('form[data-spike-decide-form]')).toBeNull();
        act(() => { ($('[data-spike-decide-open]') as HTMLElement).click(); });
        const form = $('form[data-spike-decide-form]')!;
        expect(form).not.toBeNull();
        expect([...form.querySelectorAll('[data-spike-winner-select] option')].map((o) => (o as HTMLOptionElement).value)).toEqual(['', '61', '62', 'none']);
        expect([...form.querySelectorAll('[data-spike-measured]')].map((r) => r.getAttribute('data-spike-measured'))).toEqual(['61', '62']);
        const send = () => form.querySelector('button[type="submit"]') as HTMLButtonElement;
        expect(send().disabled).toBe(true);
        type(form.querySelector('[data-spike-decision]'), 'Go with the inotify watcher.');
        type(form.querySelector('[data-spike-winner-select]'), '61');
        type(form.querySelector('[data-spike-measured="61"] [data-measured-metric]'), 'rescan');
        type(form.querySelector('[data-spike-measured="61"] [data-measured-value]'), '1.4 s');
        type(form.querySelector('[data-spike-measured="61"] [data-measured-conditions]'), '10k files');
        expect(send().disabled).toBe(true); // the follow-on Slice, or why there is none
        type(form.querySelector('[data-spike-follow-title]'), 'Ship the inotify watcher');
        expect(send().disabled).toBe(false);
        act(() => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
        expect(onDecide).toHaveBeenCalledTimes(1);
        expect(onDecide.mock.calls[0]![0]).toEqual({
            winner: '61', decision: 'Go with the inotify watcher.',
            measured_results: [{ slice: '61', metric: 'rescan', value: '1.4 s', conditions: '10k files' }],
            follow_on: { title: 'Ship the inotify watcher', description: '' }, no_follow_on_reason: '', expected_revision: 4,
        });
    });

    it('a group with a Spike still running says which and offers no decide; hidden Spikes say how many and offer no decide', () => {
        draw(VIEW({ spike_group: { ...OPEN.spike_group, spikes: [OPEN.spike_group.spikes[0]!, spike(62, 'Polling', 'running', 'Running', { overdue: true })] } }));
        expect($('[data-spike-decide-blocked]')?.textContent).toContain('Spike #62 is Running');
        expect($('[data-spike="62"] [data-spike-overdue]')).not.toBeNull();
        expect($('[data-spike-decide-open]')).toBeNull();
        draw(VIEW({ spike_group: { ...OPEN.spike_group, hidden_spikes: 1 } }));
        expect($('[data-spike-hidden]')?.textContent).toContain('1 Spike');
        expect($('[data-spike-decide-open]')).toBeNull();
    });

    it('after a decide (deciding): it says plainly it awaits the signer\'s signature on tynn.ai, with a direct link to sign; no link when Tynn sends none', () => {
        draw(VIEW(DECIDING, { chosen: 7 }));
        const wait = $('[data-spike-awaiting-signature]')!;
        expect(wait.textContent).toMatch(/awaiting the project owner's signature on tynn\.ai/i);
        const link = $('[data-spike-sign-link]')!;
        expect(link.getAttribute('href')).toBe(SIGN_URL);
        expect(link.getAttribute('target')).toBe('_blank');
        expect(link.textContent).toContain('Open in Tynn to sign');
        expect($('[data-spike-memo]')?.textContent).toContain('Go with the inotify watcher.');
        expect($('[data-spike="61"] [data-spike-winner]')).not.toBeNull();
        expect($('[data-spike-decide-open]')).toBeNull();
        expect($('button[data-spike-sign]')).toBeNull();
        draw(VIEW({ spike_group: { ...DECIDING.spike_group, signoff: { rule: 'owner', label: 'the project owner', owner_may_sign: true, url: null } } }));
        expect($('[data-spike-awaiting-signature]')).not.toBeNull();
        expect($('[data-spike-sign-link]')).toBeNull();
    });

    it('a decided group shows its winner, its signed memo and its follow-on Slice, and nothing to sign', () => {
        draw(VIEW(DECIDED));
        const done = $('[data-spike-decided]')!;
        expect(done.textContent).toContain('#61');
        expect($('[data-spike-follow-on]')?.textContent).toContain('#70');
        expect($('[data-spike-follow-on]')?.textContent).toContain('Ship the inotify watcher');
        expect($('[data-spike-awaiting-signature]')).toBeNull();
        expect($('[data-spike-sign-link]')).toBeNull();
    });

    it('a refused decide shows Tynn\'s words, its code and rule, what is missing and who can fix it', () => {
        draw(VIEW(OPEN), { phase: 'refused', refusal: { ok: false, state: 'transition-refused', reason: DECIDE_REFUSAL.message, code: 'state', rule: { scope: 'spike', key: 'decide.state' }, missing: ['an open Spike group'], fix: { who: 'anyone' } } });
        const r = $('[data-spike-decide-refused]')!;
        expect(r.getAttribute('role')).toBe('alert');
        expect(r.textContent).toContain('nothing left to decide');
        expect(r.querySelector('[data-spike-decide-refused-rule]')?.textContent).toContain('spike · decide.state');
        expect(r.textContent).toContain('an open Spike group');
        expect(r.textContent).toContain('anyone');
    });

    it('no groups says where they come from; a group Tynn would not give says why in its place', () => {
        draw(VIEW(null, { groups: [], chosen: null }));
        expect($('[data-spikes-state="empty"]')?.textContent).toMatch(/spiked in triage|opens one/i);
        draw(VIEW(null, { groupRefused: 'Boom' }));
        expect($('[data-spike-group-refused]')?.textContent).toContain('Boom');
    });
});
