import { tynnWebUrl } from './tynn-pages.js';

/**
 * THE TYNN TAB'S SPIKES (PM GC-3, Tynn #936; workspace-ux 0.15.0 surface `spikes`, tynn.ai #534) — tynn.ai's Spike page:
 * the project's Spike groups, each one question with its success boundary, baseline and time-box, its Spikes side by
 * side with their measured results, and the decision memo.
 *
 * Read at the contract's doors (GET /spike-groups, GET /spike-groups/{groupId}) and decided at its one write (POST
 * /spike-groups/{groupId}/decide). A PERSON's decide through Genie is a draft memo: the group is then `deciding`, and the
 * signer spike.memo_signoff names signs it on tynn.ai's Spike page. Signing has no API (spike_group.sign is web only), so
 * the panel links to the group's page (`signoff.url`) and never offers a sign button of its own.
 */
type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : typeof v === 'number' ? String(v) : null);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter(isRow) : []);

// ── The contract ────────────────────────────────────────────────────────────────────────────────────────────────────

export const SPIKES_API: Readonly<Record<string, { readonly method: string; readonly path: string }>> = {
    'spike_group.list': { method: 'GET', path: '/spike-groups' },
    'spike_group.detail': { method: 'GET', path: '/spike-groups/{groupId}' },
    'spike_group.decide': { method: 'POST', path: '/spike-groups/{groupId}/decide' },
};
/** What the tab does not offer, and why. */
export const SPIKES_GAPS: Readonly<Record<string, string>> = {
    'spike_group.sign': 'Signing is tynn.ai\'s alone (the contract has no API): the panel links to the group\'s Spike page (signoff.url) and offers no sign button.',
};
/** The list takes a state; the tab reads every group (tynn.ai's page has no state filter). */
export const SPIKES_LIST_QUERY: readonly string[] = ['state'];
export const SPIKE_GROUP_STATES = ['open', 'deciding', 'decided', 'cancelled'] as const;
export const SPIKES_FIELDS: Readonly<Record<string, readonly string[]>> = {
    group: ['id', 'number', 'question', 'state', 'timebox_ends_at', 'overdue', 'spike_count', 'hidden_spikes', 'awaiting_review', 'updated_at'],
    detail: ['id', 'number', 'question', 'success_boundary', 'baseline', 'representative_data', 'timebox_ends_at', 'overdue', 'state', 'revision', 'repository', 'created_at', 'spikes', 'hidden_spikes', 'winner_slice_id', 'follow_on', 'memo', 'memo_history', 'signoff'],
    spike: ['id', 'number', 'slug', 'title', 'state', 'state_label', 'overdue', 'winner', 'results'],
    result: ['id', 'note', 'url', 'at'],
    signoff: ['rule', 'label', 'owner_may_sign', 'url'],
};
/** The decide body Genie sends: the contract's required fields and the follow-on, never more. */
export const SPIKES_DECIDE_BODY: readonly string[] = ['winner', 'decision', 'measured_results', 'follow_on', 'no_follow_on_reason', 'expected_revision'];
export const SPIKES_STATES: readonly string[] = [
    'loading', 'groups', 'group', 'overdue', 'hidden-spikes', 'decide', 'decide-blocked', 'deciding', 'decided', 'refused', 'empty', 'not-linked', 'signed-out',
];
export const SPIKES_STATE_GAPS: Readonly<Record<string, string>> = {};

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface SpikeGroupRow {
    readonly id: string;
    readonly number: number;
    readonly question: string;
    readonly state: string;
    readonly timeboxEndsAt: string | null;
    readonly overdue: boolean;
    readonly spikeCount: number;
    readonly hiddenSpikes: number;
    readonly awaitingReview: number;
}
export interface SpikeResult { readonly id: string; readonly note: string; readonly url: string | null; readonly at: string | null }
export interface Spike {
    readonly id: string;
    readonly number: number;
    readonly title: string;
    readonly state: string;
    readonly stateLabel: string;
    readonly overdue: boolean;
    readonly winner: boolean;
    readonly results: readonly SpikeResult[];
}
export interface SpikeMemo { readonly status: string; readonly decision: string | null; readonly followOnTitle: string | null; readonly noFollowOnReason: string | null }
export interface SpikeGroupDetail {
    readonly id: string;
    readonly number: number;
    readonly question: string;
    readonly successBoundary: string | null;
    readonly baseline: string | null;
    readonly timeboxEndsAt: string | null;
    readonly overdue: boolean;
    readonly state: string;
    readonly revision: number;
    readonly repository: string | null;
    readonly spikes: readonly Spike[];
    readonly hiddenSpikes: number;
    readonly followOn: { readonly number: number; readonly title: string; readonly state: string } | null;
    readonly memo: SpikeMemo | null;
    /** Who signs the memo (signoff.label), and the tynn.ai page where they do (signoff.url; null = no link). */
    readonly signoff: { readonly label: string | null; readonly url: string | null };
    /** Tynn says this person may not change it (`can_act: false`, Tynn #1816); a Tynn that does not say is read as before. */
    readonly readOnly: boolean;
}
export interface SpikesView {
    readonly groups: readonly SpikeGroupRow[];
    /** The group shown (its number); null when there are none. */
    readonly chosen: number | null;
    readonly group: SpikeGroupDetail | null;
    /** Why Tynn would not give the chosen group, in its words; the list still draws. */
    readonly groupRefused: string | null;
}

/** GET /spike-groups (spike_group.list): newest first, as Tynn sends it; null when it is not the list. */
export function parseSpikeGroups(json: unknown): SpikeGroupRow[] | null {
    if (!isRow(json) || !Array.isArray(json.data)) return null;
    return rows(json.data).flatMap((g) => {
        const id = str(g.id);
        if (id === null || typeof g.number !== 'number') return [];
        return [{
            id, number: g.number, question: str(g.question) ?? '', state: str(g.state) ?? 'open', timeboxEndsAt: str(g.timebox_ends_at),
            overdue: g.overdue === true, spikeCount: num(g.spike_count), hiddenSpikes: num(g.hidden_spikes), awaitingReview: num(g.awaiting_review),
        }];
    });
}

/** GET /spike-groups/{group} (spike_group.v1); null when it is not one. */
export function parseSpikeGroup(json: unknown): SpikeGroupDetail | null {
    const g = isRow(json) ? json.spike_group : null;
    if (!isRow(g) || str(g.id) === null || typeof g.number !== 'number') return null;
    const memo = isRow(g.memo) ? g.memo : null;
    const body = memo && isRow(memo.body) ? memo.body : {};
    const followOnBody = isRow(body.follow_on) ? body.follow_on : null;
    const followOn = isRow(g.follow_on) && typeof g.follow_on.number === 'number' ? { number: g.follow_on.number, title: str(g.follow_on.title) ?? '', state: str(g.follow_on.state) ?? '' } : null;
    const signoff = isRow(g.signoff) ? g.signoff : {};
    return {
        id: str(g.id)!,
        number: g.number,
        question: str(g.question) ?? '',
        successBoundary: str(g.success_boundary),
        baseline: str(g.baseline),
        timeboxEndsAt: str(g.timebox_ends_at),
        overdue: g.overdue === true,
        state: str(g.state) ?? 'open',
        revision: num(g.revision),
        repository: isRow(g.repository) ? str(g.repository.name) : null,
        spikes: rows(g.spikes).flatMap((s) => (str(s.id) === null || typeof s.number !== 'number' ? [] : [{
            id: str(s.id)!, number: s.number, title: str(s.title) ?? '', state: str(s.state) ?? '', stateLabel: str(s.state_label) ?? str(s.state) ?? '',
            overdue: s.overdue === true, winner: s.winner === true,
            results: rows(s.results).map((r) => ({ id: str(r.id) ?? '', note: str(r.note) ?? '', url: tynnWebUrl(r.url), at: str(r.at) })),
        }])),
        hiddenSpikes: num(g.hidden_spikes),
        followOn,
        memo: memo ? { status: str(memo.status) ?? '', decision: str(body.decision), followOnTitle: followOnBody ? str(followOnBody.title) : null, noFollowOnReason: str(body.no_follow_on_reason) } : null,
        signoff: { label: str(signoff.label), url: tynnWebUrl(signoff.url) },
        readOnly: g.can_act === false,
    };
}

/** What holds an open group's decide up, in the words tynn.ai uses (SpikeGroupView::abilities); empty = it can be decided. */
export function decideBlockers(g: SpikeGroupDetail): string[] {
    const out: string[] = [];
    if (g.hiddenSpikes > 0) out.push(`${g.hiddenSpikes} Spike${g.hiddenSpikes === 1 ? '' : 's'} in this group ${g.hiddenSpikes === 1 ? 'is' : 'are'} hidden from you`);
    for (const s of g.spikes) if (s.state !== 'awaiting_review' && s.state !== 'cancelled') out.push(`Spike #${s.number} is ${s.stateLabel}`);
    if (g.spikes.length === 0 && g.hiddenSpikes === 0) out.push('The group has no Spikes yet');
    return out;
}
export const canDecide = (g: SpikeGroupDetail): boolean => !g.readOnly && g.state === 'open' && decideBlockers(g).length === 0;

// ── Deciding ────────────────────────────────────────────────────────────────────────────────────────────────────────

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * The decide body, as SpikeGroupDecision::rules takes it: the decision, the winner (a Spike or "none"), at least one
 * measured result (Spike, metric, value; conditions optional), and the follow-on Slice or why there is none. Rows left
 * empty are not sent; anything the contract does not name is dropped. Refused here, in words, when Tynn would refuse it.
 */
export function decideBody(raw: unknown): { ok: true; body: Record<string, unknown> } | { ok: false; reason: string } {
    if (!isRow(raw)) return { ok: false, reason: 'Nothing to decide.' };
    const decision = text(raw.decision);
    if (decision === '') return { ok: false, reason: 'Write the decision.' };
    const winner = text(raw.winner);
    if (winner === '') return { ok: false, reason: 'Pick the winner, or "none".' };
    const measured: Array<Record<string, unknown>> = [];
    for (const r of rows(raw.measured_results)) {
        const slice = text(r.slice); const metric = text(r.metric); const value = text(r.value); const conditions = text(r.conditions);
        if (metric === '' && value === '' && conditions === '') continue;
        if (slice === '' || metric === '' || value === '') return { ok: false, reason: 'Each measured result needs its metric and its value.' };
        measured.push({ slice, metric, value, conditions: conditions === '' ? null : conditions });
    }
    if (measured.length === 0) return { ok: false, reason: 'Give at least one measured result.' };
    const body: Record<string, unknown> = { winner, decision, measured_results: measured };
    const follow = isRow(raw.follow_on) ? raw.follow_on : null;
    const title = follow ? text(follow.title) : '';
    const reason = text(raw.no_follow_on_reason);
    if (title !== '') {
        const description = text(follow!.description);
        const releaseId = text(follow!.release_id);
        body.follow_on = { title, ...(description !== '' ? { description } : {}), ...(releaseId !== '' ? { release_id: releaseId } : {}) };
    } else if (reason !== '') body.no_follow_on_reason = reason;
    else return { ok: false, reason: 'Name the follow-on Slice, or say why there is none.' };
    if (typeof raw.expected_revision === 'number' && Number.isInteger(raw.expected_revision)) body.expected_revision = raw.expected_revision;
    return { ok: true, body };
}

/** The decide door for a group (its number or id); null for anything else the tab does not offer here. */
export function spikesActionRequest(projectId: string, action: string, id: string | undefined): { method: 'POST'; path: string } | null {
    if (action !== 'spike_group.decide' || id === undefined || id === '') return null;
    return { method: 'POST', path: `/api/v1/projects/${encodeURIComponent(projectId)}/spike-groups/${encodeURIComponent(id)}/decide` };
}
