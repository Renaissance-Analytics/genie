// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TynnBoardPorts } from '../src/main/tynn-board-client.js';
import { readTynnReleases } from '../src/main/tynn-releases-client.js';
import {
    parseReleaseDecision,
    parseReleaseList,
    RELEASES_API,
    RELEASES_GAPS,
    RELEASES_STATE_GAPS,
    RELEASES_STATES,
    type ReleasesView,
} from '../src/core/tynn-pages.js';
import { TynnReleasesPanel } from '../src/renderer/components/TynnReleasesPanel.js';

/**
 * PM GC-3 (Tynn #936), the Releases half: the panel rebuilt around the release decision (plan 01m8gn4kg6 §4.2).
 *  - Roadmap and hotfix releases apart, each with its label and colour token; the list filters to one kind (`kind`).
 *  - A release waiting for its go (status `review`) shows its release decision on its card (`decision`): what is IN, what
 *    is NOT in, the evidence, and who signs. Unsigned, it is the draft Tynn would sign; signing stays in Tynn's web app
 *    (the contract has no sign action), and the card says so in words.
 *  - Read at the contract's doors only: GET /releases/overview, GET /releases (kind), GET /releases/{id}/decision.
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

type Call = { path: string; method: string };
function ports(byPath: Record<string, { status: number; body: unknown }>) {
    const calls: Call[] = [];
    const p: TynnBoardPorts = {
        signedIn: () => true,
        projectFor: (ws) => (ws === 'ws1' ? 'p1' : null),
        request: async (path, init) => {
            calls.push({ path, method: init.method });
            const a = byPath[path] ?? { status: 404, body: { message: 'Not Found' } };
            return { ok: a.status < 300, status: a.status, json: async () => a.body };
        },
    };
    return { p, calls };
}
const P = '/api/v1/projects/p1';
const OVERVIEW = {
    project_id: 'p1',
    releases: [
        { id: 'v2', number: '2.3.1', title: 'Sign-in fix', description: null, why: null, released_at: '2026-12-02T00:00:00+00:00', pr_id: '88', repository_id: null, slice_count: 1, slices_accepted_count: 1, top_slices: [] },
        { id: 'v1', number: '2.3.0', title: 'Autumn polish', description: 'Faster exports', why: null, released_at: '2026-11-24T00:00:00+00:00', pr_id: '80', repository_id: null, slice_count: 2, slices_accepted_count: 2, top_slices: [] },
    ],
};
const LIST = {
    ok: true, type: 'release.list', version: '1', meta: { count: 3 },
    data: [
        { id: 'v3', number: '2.4.0', title: 'Winter release', status: 'review', release_kind: 'roadmap', updated_at: '2026-12-10T00:00:00+00:00' },
        { id: 'v2', number: '2.3.1', title: 'Sign-in fix', status: 'released', release_kind: 'hotfix', updated_at: '2026-12-02T00:00:00+00:00' },
        { id: 'v1', number: '2.3.0', title: 'Autumn polish', status: 'released', release_kind: 'roadmap', updated_at: '2026-11-24T00:00:00+00:00' },
        { id: 'v4', number: '2.5.0', title: 'Spring planning', status: 'draft', release_kind: 'roadmap', updated_at: '2026-12-11T00:00:00+00:00' },
    ],
};
const ITEM = (n: number, title: string, state: string) => ({ kind: 'slice', id: `s${n}`, number: n, title, state });
/** Unsigned: Tynn's draft is what the signer would sign. */
const DRAFT = {
    schema: 'release_decision.v1',
    version: { id: 'v3', repository_id: 'r1', number: '2.4.0', release_kind: 'roadmap', title: 'Winter release', status: 'review' },
    required: true,
    decision: { required: true, signed: false, valid: false, consumed: false, problem: { code: 'unsigned', message: 'No release decision is signed yet.' }, record_id: null, signed_by: null, signed_at: null, in: [], not_in: [], hidden: { in: 0, not_in: 0 }, evidence: [] },
    draft: {
        version: { id: 'v3', number: '2.4.0', release_kind: 'roadmap', title: 'Winter release', status: 'review' },
        in: [ITEM(45, 'Keyboard shortcuts sheet', 'accepted'), ITEM(39, 'Release notes page', 'accepted')],
        not_in: [ITEM(46, 'Empty states for reports', 'ready'), ITEM(38, 'Sign-in survives a restart', 'blocked')],
        evidence: [{ kind: 'gate_run', outcome: 'pass', gate: 'scripts/ci/gate.sh', commit: 'c0ffee1', url: 'https://ci.example.test/runs/140' }],
        release_commit: null, version_digest: 'd1', hidden: { in: 0, not_in: 3 },
    },
};
const SIGNED = {
    ...DRAFT,
    decision: {
        ...DRAFT.decision, signed: true, valid: true, problem: null, record_id: 'rd1', signed_by: { type: 'user', id: 'u1', name: 'Release Signer' }, signed_at: '2026-12-12T10:00:00+00:00',
        in: DRAFT.draft.in, not_in: DRAFT.draft.not_in, evidence: DRAFT.draft.evidence, hidden: { in: 0, not_in: 3 },
    },
};

describe('the contract: Releases now reads the list and the decision', () => {
    it('offers releases.list and releases.decision at their doors; no gaps, and kind and decision are drawn', () => {
        expect(RELEASES_API['releases.list']).toEqual({ method: 'GET', path: '/releases' });
        expect(RELEASES_API['releases.decision']).toEqual({ method: 'GET', path: '/releases/{releaseId}/decision' });
        expect(RELEASES_GAPS).toEqual({});
        expect(RELEASES_STATE_GAPS).toEqual({});
        expect(RELEASES_STATES).toContain('kind');
        expect(RELEASES_STATES).toContain('decision');
    });
});

describe('the core reads Tynn\'s list and decision', () => {
    it('parseReleaseList reads each release\'s kind and status; a kind Genie does not know is none, never guessed (release-kind.ts)', () => {
        expect(parseReleaseList(LIST)?.map((r) => [r.id, r.kind, r.status])).toEqual([['v3', 'roadmap', 'review'], ['v2', 'hotfix', 'released'], ['v1', 'roadmap', 'released'], ['v4', 'roadmap', 'draft']]);
        expect(parseReleaseList({ data: [{ id: 'x', number: '1', title: 'X', status: 'draft', release_kind: 'odd' }] })?.[0]?.kind).toBeNull();
        expect(parseReleaseList({ nope: true })).toBeNull();
    });

    it('parseReleaseDecision: unsigned, it is the draft (in, NOT in, evidence) with Tynn\'s problem; signed, the signed one and who signed', () => {
        const d = parseReleaseDecision(DRAFT)!;
        expect(d.signed).toBe(false);
        expect(d.source).toBe('draft');
        expect(d.in.map((i) => [i.number, i.title, i.state])).toEqual([['#45', 'Keyboard shortcuts sheet', 'accepted'], ['#39', 'Release notes page', 'accepted']]);
        expect(d.notIn.map((i) => i.number)).toEqual(['#46', '#38']);
        expect(d.hiddenNotIn).toBe(3);
        expect(d.evidence).toEqual([{ kind: 'gate_run', outcome: 'pass', label: 'scripts/ci/gate.sh', commit: 'c0ffee1', url: 'https://ci.example.test/runs/140' }]);
        expect(d.problem).toBe('No release decision is signed yet.');
        expect(d.signedBy).toBeNull();
        const s = parseReleaseDecision(SIGNED)!;
        expect(s.signed).toBe(true);
        expect(s.source).toBe('signed');
        expect(s.signedBy).toBe('Release Signer');
        expect(s.signedAt).toBe('2026-12-12T10:00:00+00:00');
        expect(s.problem).toBeNull();
        expect(parseReleaseDecision({ schema: 'board.v1' })).toBeNull();
    });
});

describe('the read: the overview, the list (by kind), and each waiting release\'s decision', () => {
    it('reads at the contract\'s doors, labels each released card with its kind, and puts a release in review with its decision', async () => {
        const { p, calls } = ports({
            [`${P}/releases/overview`]: { status: 200, body: OVERVIEW },
            [`${P}/releases`]: { status: 200, body: LIST },
            [`${P}/releases/v3/decision`]: { status: 200, body: DRAFT },
        });
        const r = await readTynnReleases(p, 'ws1', {});
        expect(r.ok).toBe(true);
        const view = (r as { ok: true; view: ReleasesView }).view;
        expect(calls).toEqual([
            { path: `${P}/releases/overview`, method: 'GET' },
            { path: `${P}/releases`, method: 'GET' },
            { path: `${P}/releases/v3/decision`, method: 'GET' },
        ]);
        expect(view.kind).toBeNull();
        expect(view.releases.map((x) => [x.id, x.kind])).toEqual([['v2', 'hotfix'], ['v1', 'roadmap']]);
        expect(view.waiting.map((w) => [w.id, w.number, w.kind, w.decision?.source])).toEqual([['v3', '2.4.0', 'roadmap', 'draft']]);
    });

    it('a kind narrows the list at Tynn (?kind=) and the cards to that kind', async () => {
        const hotfixes = { ...LIST, data: LIST.data.filter((x) => x.release_kind === 'hotfix') };
        const { p, calls } = ports({
            [`${P}/releases/overview`]: { status: 200, body: OVERVIEW },
            [`${P}/releases?kind=hotfix`]: { status: 200, body: hotfixes },
        });
        const r = await readTynnReleases(p, 'ws1', { kind: 'hotfix' });
        const view = (r as { ok: true; view: ReleasesView }).view;
        expect(calls.map((c) => c.path)).toEqual([`${P}/releases/overview`, `${P}/releases?kind=hotfix`]);
        expect(view.kind).toBe('hotfix');
        expect(view.releases.map((x) => x.id)).toEqual(['v2']);
        expect(view.waiting).toEqual([]);
        // Anything else is no kind: Tynn is asked for every release.
        const any = ports({ [`${P}/releases/overview`]: { status: 200, body: OVERVIEW }, [`${P}/releases`]: { status: 200, body: { data: [] } } });
        await readTynnReleases(any.p, 'ws1', { kind: 'everything' });
        expect(any.calls.map((c) => c.path)).toEqual([`${P}/releases/overview`, `${P}/releases`]);
    });

    it('a decision Tynn will not give is said on that release\'s card; the page still reads', async () => {
        const { p } = ports({
            [`${P}/releases/overview`]: { status: 200, body: OVERVIEW },
            [`${P}/releases`]: { status: 200, body: LIST },
            [`${P}/releases/v3/decision`]: { status: 422, body: { message: 'This release has no repository to decide for.' } },
        });
        const view = ((await readTynnReleases(p, 'ws1', {})) as { ok: true; view: ReleasesView }).view;
        expect(view.waiting[0]!.decision).toBeNull();
        expect(view.waiting[0]!.decisionRefused).toContain('no repository');
    });

    it('not linked and signed out read as the board\'s do', async () => {
        const { p } = ports({});
        expect(await readTynnReleases(p, 'other', {})).toMatchObject({ ok: false, state: 'not-linked' });
        const out: TynnBoardPorts = { ...p, signedIn: () => false };
        expect(await readTynnReleases(out, 'ws1', {})).toMatchObject({ ok: false, state: 'signed-out' });
    });
});

const VIEW = (over: Partial<ReleasesView> = {}): ReleasesView => ({
    releases: [
        { id: 'v2', number: '2.3.1', title: 'Sign-in fix', description: null, date: '2026-12-02', pr: '88', sliceCount: 1, slicesAccepted: 1, top: [], more: 0, kind: 'hotfix' },
        { id: 'v1', number: '2.3.0', title: 'Autumn polish', description: 'Faster exports', date: '2026-11-24', pr: '80', sliceCount: 2, slicesAccepted: 2, top: [], more: 0, kind: 'roadmap' },
    ],
    totalSlices: 3,
    kind: null,
    waiting: [{ id: 'v3', number: '2.4.0', title: 'Winter release', kind: 'roadmap', decision: parseReleaseDecision(DRAFT), decisionRefused: null }],
    ...over,
});
const draw = (view: ReleasesView, onKind = vi.fn()) => { act(() => root.render(<TynnReleasesPanel state={{ state: 'ready', view }} onKind={onKind} />)); return onKind; };

describe('the Releases panel around the release decision', () => {
    it('each card says its kind with its colour token; the filter offers All, Roadmap and Hotfix and sends the one picked', () => {
        const onKind = draw(VIEW());
        expect($('[data-release="v2"] [data-release-kind]')?.getAttribute('data-release-kind')).toBe('hotfix');
        expect($('[data-release="v2"] [data-release-kind]')?.textContent).toMatch(/hotfix/i);
        expect($('[data-release="v1"] [data-release-kind]')?.getAttribute('data-release-kind')).toBe('roadmap');
        // Tynn's colour token (the list sends none, so the kind's own: red for a hotfix, slate for roadmap; release-kind.ts).
        expect($('[data-release="v2"] [data-release-kind]')?.getAttribute('data-release-colour')).toBe('red');
        expect($('[data-release="v1"] [data-release-kind]')?.getAttribute('data-release-colour')).toBe('slate');
        const filters = $$('[data-releases-kind-filter]').map((b) => b.getAttribute('data-releases-kind-filter'));
        expect(filters).toEqual(['all', 'roadmap', 'hotfix']);
        expect($('[data-releases-kind-filter="all"]')?.getAttribute('aria-pressed')).toBe('true');
        act(() => { ($('[data-releases-kind-filter="hotfix"]') as HTMLElement).click(); });
        expect(onKind).toHaveBeenLastCalledWith('hotfix');
        act(() => { ($('[data-releases-kind-filter="all"]') as HTMLElement).click(); });
        expect(onKind).toHaveBeenLastCalledWith(null);
    });

    it('a release waiting for its go shows its decision: IN, NOT in (and how many more), the evidence, and who signs', () => {
        draw(VIEW());
        const card = $('[data-release-waiting="v3"]')!;
        expect(card).not.toBeNull();
        const dec = card.querySelector('[data-release-decision]')!;
        expect(dec.getAttribute('data-release-decision')).toBe('draft');
        expect([...dec.querySelectorAll('[data-decision-in]')].map((e) => e.textContent)).toEqual([expect.stringContaining('#45'), expect.stringContaining('#39')]);
        expect([...dec.querySelectorAll('[data-decision-not-in]')].map((e) => e.getAttribute('data-decision-not-in'))).toEqual(['s46', 's38']);
        expect(dec.querySelector('[data-decision-hidden="not_in"]')?.textContent).toMatch(/3 more/);
        expect(dec.querySelector('[data-decision-evidence]')?.textContent).toContain('scripts/ci/gate.sh');
        expect(dec.querySelector('[data-decision-problem]')?.textContent).toContain('No release decision is signed yet.');
        // Signing is Tynn's web app's: the card says where, and offers no sign button of its own.
        expect(dec.querySelector('[data-decision-signer]')?.textContent).toMatch(/release signer signs it on Tynn's Releases page/i);
        expect(dec.querySelector('button[data-decision-sign]')).toBeNull();
    });

    it('a signed decision says who signed it and when', () => {
        draw(VIEW({ waiting: [{ id: 'v3', number: '2.4.0', title: 'Winter release', kind: 'roadmap', decision: parseReleaseDecision(SIGNED), decisionRefused: null }] }));
        const dec = $('[data-release-waiting="v3"] [data-release-decision]')!;
        expect(dec.getAttribute('data-release-decision')).toBe('signed');
        expect(dec.querySelector('[data-decision-signer]')?.textContent).toContain('Release Signer');
        expect(dec.querySelector('[data-decision-problem]')).toBeNull();
    });

    it('a decision Tynn would not give says why on the card', () => {
        draw(VIEW({ waiting: [{ id: 'v3', number: '2.4.0', title: 'Winter release', kind: 'roadmap', decision: null, decisionRefused: 'This release has no repository to decide for.' }] }));
        expect($('[data-release-waiting="v3"] [data-release-decision-refused]')?.textContent).toContain('no repository');
    });

    it('with a kind picked, the filter shows it pressed', () => {
        draw(VIEW({ kind: 'hotfix', waiting: [] }));
        expect($('[data-releases-kind-filter="hotfix"]')?.getAttribute('aria-pressed')).toBe('true');
        expect($('[data-releases-kind-filter="all"]')?.getAttribute('aria-pressed')).toBe('false');
    });
});
