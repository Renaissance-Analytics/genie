import { releaseLookOf, RELEASE_KINDS, type ReleaseKind } from './release-kind.js';
import { sliceStateLabel, sliceStateOf, type ShownSliceState } from './slice-state.js';
import type { TynnMismatchKind } from './tynn-api-version.js';
import { type BoardLiveSignal, BOARD_LIVE, LIVE_QUIET_MS, type BoardOp, type BoardRefusal, type TynnBoardHost } from './tynn-board.js';
import { parseFeatures, type FeaturesView } from './tynn-features.js';
import { issuesQueryPath, normalizeIssueFilters, parseIssueQueue, type IssueQueueView } from './tynn-issues.js';
import type { SpikesView } from './tynn-spikes.js';
import type { RulesView } from './tynn-rules.js';

/**
 * THE TYNN TAB IS tynn.ai's WORKSPACE (genie#1295). The owner, 2026-10-31: "all I see is the board view for the tynn
 * features in Genie" — full parity with tynn.ai's workspace, minus the user and project menus.
 *
 * This file declares the tab's pages beyond the board, each against its surface in the workspace-UX contract
 * (contracts/workspace-ux.json; test/workspace-ux-contract.test.ts holds every constant here to it), and how each one is
 * read, drawn and kept live. The board keeps its own file (core/tynn-board.ts).
 */

// ── The tab's pages, in tynn.ai's order with tynn.ai's icons (projectTabs.js) ────────────────────────────────────────

export type TynnSectionId = 'home' | 'issues' | 'plans' | 'board' | 'spikes' | 'releases' | 'features' | 'activity' | 'manage' | 'rules';
export interface TynnSection { readonly id: TynnSectionId; readonly icon: string; readonly label: string }

/**
 * The pages the tab has, in tynn.ai's nav order (Home, Issues, Plans, Board, Releases, Features, Activity, Settings) and
 * with its icons. A page is listed once it is built; the rest of tynn.ai's nav joins as its row lands. The PM cutover
 * (workspace-ux 0.15.0) deleted WIP and VIP: WIP's lenses are the pull board's, and a hotfix is a release.
 */
export const TYNN_SECTIONS: readonly TynnSection[] = [
    { id: 'home', icon: 'home', label: 'Home' },
    { id: 'issues', icon: 'sparkles', label: 'Issues' },
    { id: 'board', icon: 'columns-3', label: 'Board' },
    // tynn.ai's Spike page (PM GC-3, Tynn #936), where tynn.ai's nav has it: after the Board, before Releases.
    { id: 'spikes', icon: 'flask-conical', label: 'Spikes' },
    { id: 'releases', icon: 'rocket', label: 'Releases' },
    { id: 'features', icon: 'layout-grid', label: 'Features' },
    // tynn.ai's Rules page (PM GC-4, Tynn #935): last, where tynn.ai keeps it (under Settings). The project owner's alone:
    // Tynn answers anyone else 404, and a share-link guest's window is refused the page doors by the host (OWNER_ONLY).
    { id: 'rules', icon: 'shield-check', label: 'Rules' },
];

/** The page the tab opens on: the project's Home, as tynn.ai's project opens on it (row H1). Without a page door, the board. */
export const TYNN_FIRST_SECTION: TynnSectionId = 'home';

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const lastSectionKey = (workspaceId: string) => `genie.tynn.section.${workspaceId}`;

/**
 * THE PAGE YOU WERE ON (Tynn #545): leaving the tab for an agent unmounts it, and it comes back where you left it, per
 * workspace, on this device. `null` when nothing is remembered, the page is not one this window offers, or the store refuses.
 */
export function readTynnSection(storage: Store | null, workspaceId: string, offered: readonly TynnSectionId[]): TynnSectionId | null {
    try {
        const raw = storage?.getItem(lastSectionKey(workspaceId)) ?? null;
        return offered.find((id) => id === raw) ?? null;
    } catch { return null; }
}

export function writeTynnSection(storage: Store | null, workspaceId: string, section: TynnSectionId): void {
    try { storage?.setItem(lastSectionKey(workspaceId), section); } catch { /* a choice that cannot be kept still applies now */ }
}

/** A page of the tab that is read as one answer (the board has its own door and scope query). */
export type TynnPage = 'issues' | 'releases' | 'home' | 'features' | 'spikes' | 'rules';
export const TYNN_PAGES: readonly TynnPage[] = ['issues', 'releases', 'home', 'features', 'spikes', 'rules'];

/**
 * What a page of the tab hears on the board's channel (0.15.0's releases and home `live.events`): each one is a doorbell
 * for one read of the page.
 */
export const TYNN_PAGE_EVENTS = ['release.created', 'release.updated', 'release.deleted', 'slice.created', 'slice.updated', 'slice.deleted', 'task.created', 'task.updated', 'task.deleted'] as const;

// ── Reading Tynn's rows ───────────────────────────────────────────────────────────────────────────────────────────

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : typeof v === 'number' ? String(v) : null);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter(isRow) : []);

// ── Releases (workspace-ux 0.15.0, surface `releases`) ───────────────────────────────────────────────────────────────

/** The page's read: GET /releases/overview, the project's released releases newest first (Tynn's order; Genie sorts nothing). */
export const RELEASES_DATA_API = { method: 'GET', path: '/releases/overview' } as const;
export const RELEASES_QUERY = ['product'] as const;
export const RELEASES_ANSWER = ['project_id', 'releases'] as const;
export const RELEASES_FIELDS = {
    release: ['id', 'number', 'title', 'description', 'why', 'released_at', 'pr_id', 'repository_id', 'slice_count', 'slices_accepted_count', 'top_slices'],
    slice: ['id', 'slice_number', 'title', 'state'],
} as const;
/** How many Slices a card lists by number; the rest are "+ n more". */
export const RELEASES_TOP_SLICES = 5;
export const RELEASES_TOTALS = ['releases', 'slices'] as const;
/** The page's calls, by the contract's action id (relative to the project's API base). */
export const RELEASES_API: Readonly<Record<string, { readonly method: 'GET'; readonly path: string }>> = {
    'releases.overview': RELEASES_DATA_API,
    // PM GC-3 (Tynn #936): each release's kind and status (narrowed by kind), and a waiting release's decision.
    'releases.list': { method: 'GET', path: '/releases' },
    'releases.decision': { method: 'GET', path: '/releases/{releaseId}/decision' },
};
/** What the page does not offer yet, and why: never silently missing (test/workspace-ux-contract.test.ts). */
export const RELEASES_GAPS: Readonly<Record<string, string>> = {};
/** The status of a release waiting for its go: its card shows the release decision (the contract's `decision` state). */
/** A release decision's answer (release_decision.v1); sign_url is the tynn.ai page where it is signed (tynn #535). */
export const RELEASE_DECISION_ANSWER: readonly string[] = ['schema', 'version', 'required', 'decision', 'draft', 'sign_url'];
export const RELEASE_WAITING_STATUS = 'review';
/** Live on the board's own channel and rings: each burst is one read of Releases (as tynn.ai reloads its props). */
export const RELEASES_LIVE = { channel: BOARD_LIVE.channel, events: TYNN_PAGE_EVENTS, refresh: 'read' } as const;
/** The states the panel draws. */
export const RELEASES_STATES = ['loading', 'kind', 'totals', 'release-card', 'more-slices', 'decision', 'refused', 'empty', 'live', 'reconnecting', 'not-linked', 'signed-out'] as const;
/** The contract's states the panel does not draw yet, and why. */
export const RELEASES_STATE_GAPS: Readonly<Record<string, string>> = {};

export interface ReleaseSlice { readonly id: string; readonly number: string | null; readonly title: string; readonly state: ShownSliceState | null }
export interface Release {
    readonly id: string;
    readonly number: string | null;
    readonly title: string;
    readonly description: string | null;
    /** When it shipped, the full time: the window makes the day of it, in its reader's time zone. A host of an older Genie sends `date` alone. */
    readonly releasedAt?: string | null | undefined;
    /** The day in UTC, for the window of an older Genie. */
    readonly date: string | null;
    readonly pr: string | null;
    readonly sliceCount: number;
    readonly slicesAccepted: number;
    readonly top: readonly ReleaseSlice[];
    /** How many more Slices than the card lists. */
    readonly more: number;
    /** Roadmap or hotfix, from the release list (the overview names none); null when Tynn named none Genie knows. */
    readonly kind: ReleaseKind | null;
}
/** One release in Tynn's list (GET /releases): its kind and where it is (draft, active, review, released...). */
export interface ReleaseListItem { readonly id: string; readonly number: string | null; readonly title: string; readonly status: string; readonly kind: ReleaseKind | null }
/** A Slice (or issue) the decision names: in the release, or NOT in it. */
export interface DecisionItem { readonly kind: string; readonly id: string; readonly number: string | null; readonly title: string; readonly state: string | null }
/** A piece of evidence the decision rests on (a gate run, a review). */
export interface DecisionEvidence { readonly kind: string; readonly outcome: string | null; readonly label: string | null; readonly commit: string | null; readonly url: string | null }
/**
 * A release decision (release_decision.v1) as the card draws it. Signed, it is the signed one; unsigned, it is Tynn's
 * draft, what the signer would sign. Signing is Tynn's web app's (the contract has no sign action).
 */
export interface ReleaseDecisionView {
    readonly source: 'signed' | 'draft';
    readonly required: boolean;
    readonly signed: boolean;
    readonly valid: boolean;
    readonly signedBy: string | null;
    readonly signedAt: string | null;
    /** Tynn's word for why it does not hold (unsigned, stale, used); null when it does. */
    readonly problem: string | null;
    readonly in: readonly DecisionItem[];
    readonly notIn: readonly DecisionItem[];
    readonly hiddenIn: number;
    readonly hiddenNotIn: number;
    readonly evidence: readonly DecisionEvidence[];
    /** Where this decision is signed on tynn.ai (release_decision.v1 `sign_url`): an absolute https page, else null. */
    readonly signUrl: string | null;
}
/** A release waiting for its go, with its decision (or why Tynn would not give it). */
export interface WaitingRelease {
    readonly id: string;
    readonly number: string | null;
    readonly title: string;
    readonly kind: ReleaseKind | null;
    readonly decision: ReleaseDecisionView | null;
    readonly decisionRefused: string | null;
}
export interface ReleasesView {
    readonly releases: readonly Release[];
    readonly totalSlices: number;
    /** The kind the page is narrowed to; null = every kind. */
    readonly kind: ReleaseKind | null;
    /** Releases waiting for their go (status review), each with its decision. */
    readonly waiting: readonly WaitingRelease[];
    /** Releases GitHub has published that are still unfinished here; null or absent = this Tynn (or the host) does not say. */
    readonly published?: PublishedEarlierView | null | undefined;
}

/**
 * RELEASES GITHUB PUBLISHED THAT TYNN STILL SHOWS IN FLIGHT (Tynn #1819): GET /releases/published names them, POST marks
 * exactly the ones sent. Not in RELEASES_API: the pinned page contract does not have this door, and a Tynn without it answers 404.
 */
export const PUBLISHED_PATH = '/releases/published';
export const MARK_PUBLISHED = 'releases.mark_published';
export interface PublishedEarlier {
    readonly id: string;
    readonly number: string;
    /** When GitHub published it, as Tynn wrote it: sent back unchanged. */
    readonly at: string;
    readonly url: string | null;
    /** Its number was given here only after the publication: when, as Tynn wrote it, and what it was before (Tynn #1839). */
    readonly numberedAt: string | null;
    readonly numberBefore: string | null;
    readonly title: string;
    /** Its tag is not on GitHub any more, so it cannot be marked from there. */
    readonly gone: boolean;
}
export interface PublishedEarlierView {
    readonly canMark: boolean;
    /** How many one press takes. */
    readonly atOnce: number;
    readonly releases: readonly PublishedEarlier[];
}
/** What one press did: the numbers marked, why others were not (Tynn's words), and how many nothing was done about yet. */
export interface PublishedMarked {
    readonly marked: readonly string[];
    readonly notMarked: readonly string[];
    readonly left: number;
}

/** release.published_earlier.v1; null when it is not that. A row that could not be sent back exactly is left out. */
export function parsePublishedEarlier(json: unknown): PublishedEarlierView | null {
    if (!isRow(json) || json.schema !== 'release.published_earlier.v1' || !Array.isArray(json.releases)) return null;
    const atOnce = num(json.at_once);
    if (atOnce < 1) return null;
    const releases = rows(json.releases).flatMap((r): PublishedEarlier[] => {
        const id = str(r.id), number = str(r.number), at = str(r.at);
        if (id === null || number === null || at === null) return [];
        return [{ id, number, at, url: tynnWebUrl(r.url), numberedAt: str(r.numbered_at), numberBefore: str(r.number_before), title: str(r.title) ?? '', gone: r.gone === true }];
    });
    return { canMark: json.can_mark === true, atOnce, releases };
}

/** release.published_marked.v1; null when it is not that. */
export function parsePublishedMarked(json: unknown): PublishedMarked | null {
    if (!isRow(json) || json.schema !== 'release.published_marked.v1' || !Array.isArray(json.marked) || !Array.isArray(json.not_marked)) return null;
    return { marked: rows(json.marked).flatMap((r) => str(r.number) ?? []), notMarked: json.not_marked.flatMap((w) => str(w) ?? []), left: num(json.left) };
}

/** The press's body: the releases that were shown, each as it was shown. */
export function markPublishedBody(shown: readonly PublishedEarlier[]): { releases: ReadonlyArray<Record<string, string | null>> } {
    return { releases: shown.map(({ id, number, at, numberedAt }) => ({ id, number, at, numbered_at: numberedAt })) };
}
/** The same from a window, checked; null = nothing to send. */
export function publishedNamed(raw: unknown): { releases: ReadonlyArray<Record<string, string | null>> } | null {
    if (!isRow(raw) || !Array.isArray(raw.releases) || raw.releases.length === 0) return null;
    const named = rows(raw.releases).flatMap((r) => {
        const { id, number, at, numbered_at: numbered } = r;
        return typeof id === 'string' && typeof number === 'string' && typeof at === 'string' ? [{ id, number, at, numbered_at: typeof numbered === 'string' ? numbered : null }] : [];
    });
    return named.length === raw.releases.length ? { releases: named } : null;
}

/** Tynn's Releases overview (GET /releases/overview) as the tab draws it; null when it is not Releases. */
export function parseReleases(json: unknown): ReleasesView | null {
    if (!isRow(json) || !Array.isArray(json.releases)) return null;
    const releases = rows(json.releases).flatMap((r): Release[] => {
        const id = str(r.id);
        if (id === null) return [];
        const top = rows(r.top_slices).slice(0, RELEASES_TOP_SLICES).flatMap((t): ReleaseSlice[] => {
            const sid = str(t.id);
            const n = str(t.slice_number);
            return sid === null ? [] : [{ id: sid, number: n === null ? null : `#${n}`, title: str(t.title) ?? '', state: 'state' in t ? sliceStateOf(t) : null }];
        });
        const sliceCount = num(r.slice_count);
        const at = str(r.released_at);
        return [{
            id,
            number: str(r.number),
            title: str(r.title) ?? '',
            description: str(r.description),
            releasedAt: at,
            date: at === null ? null : at.slice(0, 10),
            pr: str(r.pr_id),
            sliceCount,
            slicesAccepted: num(r.slices_accepted_count),
            top,
            more: Math.max(0, sliceCount - top.length),
            kind: releaseLookOf(r)?.kind ?? null,
        }];
    });
    return { releases, totalSlices: releases.reduce((n, r) => n + r.sliceCount, 0), kind: null, waiting: [] };
}

/** Tynn's release list (GET /releases, release.list: its `data`); null when it is not one. */
export function parseReleaseList(json: unknown): ReleaseListItem[] | null {
    if (!isRow(json) || !Array.isArray(json.data)) return null;
    return rows(json.data).flatMap((r): ReleaseListItem[] => {
        const id = str(r.id);
        return id === null ? [] : [{ id, number: str(r.number), title: str(r.title) ?? '', status: str(r.status) ?? '', kind: releaseLookOf(r)?.kind ?? null }];
    });
}

const decisionItems = (v: unknown): DecisionItem[] => rows(v).flatMap((i): DecisionItem[] => {
    const id = str(i.id);
    const n = str(i.number);
    return id === null ? [] : [{ kind: str(i.kind) ?? 'slice', id, number: n === null ? null : `#${n}`, title: str(i.title) ?? '', state: str(i.state) }];
});
const decisionEvidence = (v: unknown): DecisionEvidence[] => rows(v).map((e) => ({
    kind: str(e.kind) ?? 'evidence',
    outcome: str(e.outcome),
    label: str(e.gate) ?? str(e.gate_name) ?? str(e.title) ?? str(e.note),
    commit: str(e.commit),
    url: str(e.url),
}));
const nameOf = (v: unknown): string | null => (isRow(v) ? str(v.name) : str(v));
/** A tynn.ai page Tynn sends to open outside the app: only an absolute https URL is one; anything else is no link. */
export function tynnWebUrl(v: unknown): string | null {
    const s = str(v);
    if (s === null) return null;
    try { return new URL(s).protocol === 'https:' ? s : null; } catch { return null; }
}

/** A release decision (release_decision.v1) as the card draws it; null when it is not one. */
export function parseReleaseDecision(json: unknown): ReleaseDecisionView | null {
    if (!isRow(json) || json.schema !== 'release_decision.v1' || !isRow(json.decision)) return null;
    const d = json.decision;
    const signed = d.signed === true;
    const from = signed ? d : isRow(json.draft) ? json.draft : d;
    const hidden = isRow(from.hidden) ? from.hidden : {};
    const problem = isRow(d.problem) ? str(d.problem.message) ?? str(d.problem.code) : str(d.problem);
    return {
        source: signed ? 'signed' : 'draft',
        required: json.required !== false && d.required !== false,
        signed,
        valid: d.valid === true,
        signedBy: nameOf(d.signed_by),
        signedAt: str(d.signed_at),
        problem,
        in: decisionItems(from.in),
        notIn: decisionItems(from.not_in),
        hiddenIn: num(hidden.in),
        hiddenNotIn: num(hidden.not_in),
        evidence: decisionEvidence(from.evidence),
        signUrl: tynnWebUrl(json.sign_url),
    };
}

// ── Home: Dashboard and Details (workspace-ux 0.15.0, surface `home`, parity row H1) ──────────────────────────────────

/** Read at GET /home; the section, range and release are the contract's query. */
export const HOME_DATA_API = { method: 'GET', path: '/home' } as const;
export const HOME_QUERY = ['section', 'range', 'release'] as const;
export const HOME_SECTIONS = ['dashboard', 'details'] as const;
export const HOME_RANGES = ['7', '30', '90'] as const;
export const HOME_ANSWER = ['project_id', 'section', 'dashboard', 'details'] as const;
export const HOME_DASHBOARD = ['range', 'metrics', 'taskBreakdown', 'sliceStates', 'sparkline', 'charts', 'availableReleases', 'release', 'releaseComparison', 'attention', 'recentActivity'] as const;
/** The rows inside the Dashboard and Details, as the contract lists them (home.data.fields). */
export const HOME_FIELDS = {
    metrics: ['velocity', 'tasks_done', 'corrections', 'slices_accepted', 'agent_contribution', 'velocity_avg', 'velocity_trend', 'velocity_change_percent', 'slices'],
    sliceStates: ['proposed', 'ready', 'running', 'awaiting_review', 'blocked', 'accepted', 'rejected', 'failed', 'cancelled'],
    attention: ['id', 'slug', 'number', 'title', 'state', 'state_label', 'open_tasks', 'updated_at'],
    repository: ['id', 'url', 'short', 'is_primary', 'default_branch', 'branch_hierarchy', 'protected_branches', 'access_method', 'repo_mode', 'scm_provider', 'ssh_fingerprint', 'ci_provider', 'ci_config_path', 'codeowners_path', 'auth_connected', 'webhook_active', 'rules_url', 'can_open_rules'],
    agent: ['id', 'name', 'status', 'persona_role', 'purpose_description', 'rules_url', 'can_manage_rules', 'token_count', 'active_token_count', 'last_used', 'created_by', 'created_at_human'],
    workflow: ['versioning_pattern', 'versioning_patterns', 'auto_version_number', 'max_active_releases', 'feature_locking', 'rules_url', 'can_open_rules'],
} as const;
export const HOME_DETAILS = ['can_edit', 'identity', 'vision', 'ai_guidance', 'knowledge', 'repositories', 'members', 'agents', 'workflow', 'approvals', 'related'] as const;
/** What Tynn's Details answer and the page does not show yet, and the Slice that brings it. */
export const HOME_DETAILS_GAPS: Readonly<Record<string, string>> = {
    new_work: 'Who may start new work where: shown with the rest of the Details (Tynn #1829)',
    invitations: 'The people asked to join: shown with the rest of the Details (Tynn #1829)',
};
/** Their rows' fields, for the same reason. */
export const HOME_FIELD_GAPS: Readonly<Record<string, string>> = {
    newWork: HOME_DETAILS_GAPS.new_work!,
    newWorkRepository: HOME_DETAILS_GAPS.new_work!,
    newWorkProblem: HOME_DETAILS_GAPS.new_work!,
    invitation: HOME_DETAILS_GAPS.invitations!,
};
/** The Details fields the web form saves (`manage/details`), each optional: one group saves at a time. */
export const HOME_DETAILS_FIELDS = [
    'name', 'slug', 'vision', 'ai_guidance',
    'personas', 'strategic_themes', 'constraints', 'risk_register', 'technologies', 'scripts', 'integration_catalog', 'servers', 'design_tokens',
    'feature_locking', 'auto_version_number', 'versioning_pattern', 'max_active_releases', 'is_gapp',
] as const;
/** Who may save: the Details answer's own `can_edit` (Tynn still decides; a refusal is its 404). */
export const HOME_WRITE_GUARD = 'can_edit';
/** The Home's one write, by the contract's action id, at its door (relative to the project's API base). */
export const HOME_API: Readonly<Record<string, { readonly method: 'PATCH'; readonly path: string }>> = {
    'details.update': { method: 'PATCH', path: '/details' },
};
/** Live on the board's own channel and rings: each burst is one read of the open section (as tynn.ai reloads its props). */
export const HOME_LIVE = { channel: BOARD_LIVE.channel, events: TYNN_PAGE_EVENTS, refresh: 'read' } as const;
export const HOME_STATES = ['loading', 'section', 'range', 'release-picker', 'verdict', 'rate-of-work', 'releases', 'throughput', 'attention', 'activity', 'details', 'edit-in-place', 'save', 'live', 'reconnecting', 'not-linked', 'signed-out'] as const;

export type HomeSection = (typeof HOME_SECTIONS)[number];
export interface ChartData { readonly labels: readonly string[]; readonly series: ReadonlyArray<{ readonly label: string; readonly data: readonly number[] }> }
export interface HomeForecast { readonly tone: string; readonly label: string; readonly etaDate: string | null; readonly targetDate: string | null; readonly daysDelta: number | null; readonly remaining: number }
export interface HomeRelease {
    readonly id: string; readonly number: string | null; readonly title: string;
    readonly completedTasks: number; readonly totalTasks: number; readonly completedSlices: number; readonly totalSlices: number;
    readonly cycleTimeDays: number | null; readonly burndown: ChartData; readonly creep: { readonly atActivation: number; readonly addedAfter: number | null } | null;
    readonly window: { readonly startsAt: string | null; readonly endsAt: string | null }; readonly forecast: HomeForecast;
}
export interface HomeAttention { readonly id: string; readonly slug: string; readonly number: string | null; readonly title: string; readonly state: ShownSliceState | null; readonly stateLabel: string; readonly openTasks: number }
export interface HomeActivity { readonly id: string; readonly actor: string; readonly agent: boolean; readonly action: string; readonly subject: string | null; readonly when: string | null }
export interface HomeDashboard {
    readonly range: number;
    readonly metrics: Readonly<Record<string, number | string | null>>;
    readonly taskBreakdown: Readonly<Record<string, number>>;
    /** Slices by state, every state named, in Tynn's order (HOME_FIELDS.sliceStates). */
    readonly sliceStates: Readonly<Record<string, number>>;
    readonly sparkline: readonly number[];
    readonly charts: { readonly velocity: ChartData; readonly agentActivity: ChartData };
    /** The current roadmap only (#848): the active release, then any in review, then the upcoming ones in roadmap order. */
    readonly releases: readonly HomeReleaseRef[];
    readonly release: HomeRelease | null;
    readonly comparison: ReadonlyArray<Readonly<Record<string, unknown>> & { readonly id: string; readonly status: string }>;
    readonly attention: readonly HomeAttention[];
    readonly activity: readonly HomeActivity[];
}
export interface HomeWorkflow {
    readonly versioningPattern: string;
    readonly patterns: ReadonlyArray<{ readonly key: string; readonly label: string }>;
    readonly autoVersionNumber: boolean;
    readonly maxActiveReleases: number;
    readonly featureLocking: boolean;
    /** The claim, approval, signing, review and WIP rules are not on the Home: they are on Tynn's Rules page (0.15.0). */
    readonly rulesUrl: string | null;
    readonly canOpenRules: boolean;
}
export interface HomeDetails {
    readonly canEdit: boolean;
    readonly identity: Readonly<Record<string, unknown>>;
    readonly vision: string;
    readonly aiGuidance: string;
    readonly knowledge: Readonly<Record<string, readonly unknown[]>>;
    readonly repositories: ReadonlyArray<Readonly<Record<string, unknown>>>;
    readonly members: ReadonlyArray<Readonly<Record<string, unknown>>>;
    readonly agents: ReadonlyArray<Readonly<Record<string, unknown>>>;
    readonly workflow: HomeWorkflow;
    readonly approvals: ReadonlyArray<Readonly<Record<string, unknown>>>;
    readonly related: { readonly releases: number; readonly counts: Readonly<Record<string, number>> };
}
export interface HomeView { readonly section: HomeSection; readonly dashboard: HomeDashboard | null; readonly details: HomeDetails | null }

const nul = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const counts = (v: unknown): Record<string, number> => {
    const out: Record<string, number> = {};
    if (isRow(v)) for (const [k, n] of Object.entries(v)) if (typeof n === 'number' && Number.isFinite(n)) out[k] = n;
    return out;
};
function chart(v: unknown): ChartData {
    const c = isRow(v) ? v : {};
    return {
        labels: Array.isArray(c.labels) ? c.labels.map((l) => String(l)) : [],
        series: rows(c.series).map((s) => ({ label: str(s.label) ?? '', data: Array.isArray(s.data) ? s.data.map((d) => (typeof d === 'number' && Number.isFinite(d) ? d : 0)) : [] })),
    };
}
const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: String.fromCharCode(0xa0) };
/**
 * Tynn stores some titles HTML-escaped ("R&amp;D"); React escapes again, so they would show raw. One pass, so an
 * escaped entity ("&amp;amp;") decodes to its text ("&amp;") and never further. Unknown names stay as they are.
 */
export function decodeEntities(s: string): string {
    return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, e: string) => {
        if (e[0] === '#') {
            const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
            return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
        }
        return ENTITIES[e.toLowerCase()] ?? whole;
    });
}

export interface HomeReleaseRef { readonly id: string; readonly number: string | null; readonly title: string; readonly status: string }
/**
 * Tynn #848: the picker's releases are the current roadmap only. tynn.ai's ProjectHome answers `availableReleases` as
 * every active, in-review, accepted and released release, `order` descending (its web dashboard wants the released
 * ones too). Genie keeps the active release(s), then any in review, then the upcoming (`accepted`) ones in roadmap
 * order, which is that order reversed. Anything else (released, done, archived, draft, rejected) is never offered.
 */
function roadmapReleases(served: unknown): HomeReleaseRef[] {
    const all = rows(served).flatMap((v): HomeReleaseRef[] => {
        const id = str(v.id);
        return id === null ? [] : [{ id, number: str(v.number), title: decodeEntities(str(v.title) ?? ''), status: str(v.status) ?? '' }];
    });
    return [...all.filter((v) => v.status === 'active'), ...all.filter((v) => v.status === 'review'), ...all.filter((v) => v.status === 'accepted').reverse()];
}
/** The release the picker shows as chosen: the served one when it is on the roadmap, else none (never a different one). */
export const pickedRelease = (d: HomeDashboard): string | null => (d.release !== null && d.releases.some((x) => x.id === d.release!.id) ? d.release.id : null);

/** The activity list arrives bare from the JSON door, or wrapped in `data` the way Inertia hands the web page a resource collection. */
const listOf = (v: unknown): Row[] => rows(isRow(v) && Array.isArray(v.data) ? v.data : v);

function homeRelease(v: unknown): HomeRelease | null {
    if (!isRow(v)) return null;
    const id = str(v.id);
    if (id === null) return null;
    const f = isRow(v.forecast) ? v.forecast : {};
    const creep = isRow(v.creep) ? v.creep : null;
    const w = isRow(v.window) ? v.window : {};
    return {
        id, number: str(v.number), title: str(v.title) ?? '',
        completedTasks: num(v.completed_tasks), totalTasks: num(v.total_tasks), completedSlices: num(v.completed_slices), totalSlices: num(v.total_slices),
        cycleTimeDays: nul(v.cycle_time_days), burndown: chart(v.burndown),
        creep: creep ? { atActivation: num(creep.at_activation), addedAfter: nul(creep.added_after) } : null,
        window: { startsAt: str(w.starts_at), endsAt: str(w.ends_at) },
        forecast: { tone: str(f.tone) ?? 'unknown', label: str(f.label) ?? 'No forecast', etaDate: str(f.eta_date), targetDate: str(f.target_date), daysDelta: nul(f.days_delta), remaining: num(f.remaining_tasks) },
    };
}

function homeDashboard(d: Row): HomeDashboard {
    const metrics: Record<string, number | string | null> = {};
    if (isRow(d.metrics)) for (const [k, v] of Object.entries(d.metrics)) metrics[k] = typeof v === 'number' || typeof v === 'string' ? v : null;
    const charts = isRow(d.charts) ? d.charts : {};
    return {
        range: num(d.range) || 30,
        metrics,
        taskBreakdown: counts(d.taskBreakdown),
        sliceStates: counts(d.sliceStates),
        sparkline: Array.isArray(d.sparkline) ? d.sparkline.map((n) => (typeof n === 'number' && Number.isFinite(n) ? n : 0)) : [],
        charts: { velocity: chart(charts.velocity), agentActivity: chart(charts.agentActivity) },
        releases: roadmapReleases(d.availableReleases),
        release: homeRelease(d.release),
        comparison: rows(d.releaseComparison).flatMap((r) => { const id = str(r.id); return id === null ? [] : [{ ...r, id, status: str(r.status) ?? '' }]; }),
        attention: rows(d.attention).flatMap((a): HomeAttention[] => {
            const id = str(a.id);
            if (id === null) return [];
            const state = 'state' in a ? sliceStateOf(a) : null;
            return [{ id, slug: str(a.slug) ?? '', number: str(a.number), title: str(a.title) ?? '', state, stateLabel: str(a.state_label) ?? (state ? sliceStateLabel(state) : ''), openTasks: num(a.open_tasks) }];
        }),
        activity: listOf(d.recentActivity).map((a, i): HomeActivity => ({ id: str(a.id) ?? String(i), actor: str(a.actor) ?? '', agent: typeof a.actor_type === 'string' && a.actor_type !== 'user', action: str(a.action) ?? '', subject: str(a.subject_label), when: str(a.when) })),
    };
}

function homeDetails(d: Row): HomeDetails {
    const wf = isRow(d.workflow) ? d.workflow : {};
    const rel = isRow(d.related) ? d.related : {};
    const knowledge: Record<string, readonly unknown[]> = {};
    if (isRow(d.knowledge)) for (const [k, v] of Object.entries(d.knowledge)) knowledge[k] = Array.isArray(v) ? v : [];
    return {
        canEdit: d.can_edit === true,
        identity: isRow(d.identity) ? d.identity : {},
        vision: str(d.vision) ?? '',
        aiGuidance: str(d.ai_guidance) ?? '',
        knowledge,
        repositories: rows(d.repositories),
        members: rows(d.members),
        agents: rows(d.agents),
        workflow: {
            versioningPattern: str(wf.versioning_pattern) ?? 'semantic',
            patterns: rows(wf.versioning_patterns).flatMap((p) => { const key = str(p.key); return key === null ? [] : [{ key, label: str(p.label) ?? key }]; }),
            autoVersionNumber: wf.auto_version_number === true,
            maxActiveReleases: num(wf.max_active_releases) || 1,
            featureLocking: wf.feature_locking === true,
            rulesUrl: str(wf.rules_url),
            canOpenRules: wf.can_open_rules === true,
        },
        approvals: rows(d.approvals),
        related: { releases: isRow(rel.releases) ? num(rel.releases.total) : 0, counts: counts(rel.counts) },
    };
}

/** Tynn's Home answer (GET /home, and PATCH /details's) as the tab draws it; null when it is not the Home. */
export function parseHome(json: unknown): HomeView | null {
    if (!isRow(json) || !(HOME_SECTIONS as readonly unknown[]).includes(json.section)) return null;
    const section = json.section as HomeSection;
    const dashboard = isRow(json.dashboard) ? homeDashboard(json.dashboard) : null;
    const details = isRow(json.details) ? homeDetails(json.details) : null;
    if ((section === 'dashboard' && dashboard === null) || (section === 'details' && details === null)) return null;
    return { section, dashboard, details };
}

/** The Home's write request for an action the contract names; null for anything else. */
export function homeActionRequest(projectId: string, action: string): { method: 'PATCH'; path: string } | null {
    const api = Object.hasOwn(HOME_API, action) ? HOME_API[action] : undefined;
    return api ? { method: api.method, path: `/api/v1/projects/${encodeURIComponent(projectId)}${api.path}` } : null;
}

/** A Details save: only the fields the web form takes; null when there is nothing to send. */
export function detailsBody(raw: unknown): Record<string, unknown> | null {
    if (!isRow(raw)) return null;
    const out: Record<string, unknown> = {};
    for (const k of HOME_DETAILS_FIELDS) if (Object.hasOwn(raw, k)) out[k] = raw[k];
    return Object.keys(out).length > 0 ? out : null;
}

/** One write on a page of the tab, by the contract's action id (the Home's `details.update`). */
export interface TynnPageActionInput {
    readonly action: string;
    /** The row a row's write names (a feature, domain or repository); absent for a create or the Home's save. */
    readonly id?: string;
    readonly body?: unknown;
}
/**
 * A page write's answer: the page as Tynn now has it (the Home's Details save answers its Details), or `page: null` when
 * the write answers only its row and the tab reads the page again (Features' writes).
 */
export type TynnPageActionAnswer = ({ ok: true } & TynnPageView) | { ok: true; page: null; /** What `releases.mark_published` did. */ marked?: PublishedMarked } | BoardRefusal;

// ── Reading a page ──────────────────────────────────────────────────────────────────────────────────────────────────

export type TynnPageQuery = Readonly<Record<string, string | undefined>>;
export type TynnPageView = { readonly page: 'issues'; readonly view: IssueQueueView } | { readonly page: 'releases'; readonly view: ReleasesView } | { readonly page: 'home'; readonly view: HomeView } | { readonly page: 'features'; readonly view: FeaturesView } | { readonly page: 'spikes'; readonly view: SpikesView } | { readonly page: 'rules'; readonly view: RulesView };

/** GET a page of the workspace's project: only the query the page's contract declares, and only real values. */
export function tynnPagePath(projectId: string, page: TynnPage, query: TynnPageQuery): string {
    if (page === 'issues') return issuesQueryPath(projectId, normalizeIssueFilters(query));
    const q = new URLSearchParams();
    // Features is read whole: the page takes no query (its tabs are the tab's own).
    if (page === 'features') return `/api/v1/projects/${encodeURIComponent(projectId)}/features`;
    // Spikes is read by its own client (list, then a group); this is its list.
    if (page === 'spikes') return `/api/v1/projects/${encodeURIComponent(projectId)}/spike-groups`;
    // Rules is read by its own client (the rules, and the pending proposals beside them); this is the rules.
    if (page === 'rules') return `/api/v1/projects/${encodeURIComponent(projectId)}/rules`;
    if (page === 'home') {
        if (query.section !== undefined && (HOME_SECTIONS as readonly string[]).includes(query.section)) q.append('section', query.section);
        if (query.range !== undefined && (HOME_RANGES as readonly string[]).includes(query.range)) q.append('range', query.range);
        if (query.release !== undefined && query.release !== '') q.append('release', query.release);
        const s = q.toString();
        return `/api/v1/projects/${encodeURIComponent(projectId)}${HOME_DATA_API.path}${s === '' ? '' : `?${s}`}`;
    }
    if (query.product !== undefined && query.product !== '') q.append('product', query.product);
    const s = q.toString();
    return `/api/v1/projects/${encodeURIComponent(projectId)}${RELEASES_DATA_API.path}${s === '' ? '' : `?${s}`}`;
}

/** Tynn's answer for a page, as the tab draws it; null when it is not that page. */
export function parseTynnPage(page: TynnPage, json: unknown): TynnPageView | null {
    if (page === 'issues') {
        const view = parseIssueQueue(json);
        return view ? { page, view } : null;
    }
    if (page === 'releases') {
        const view = parseReleases(json);
        return view ? { page, view } : null;
    }
    if (page === 'home') {
        const view = parseHome(json);
        return view ? { page, view } : null;
    }
    if (page === 'features') {
        const view = parseFeatures(json);
        return view ? { page, view } : null;
    }
    return null;
}

/** What the tab needs from the host: the board, and the workspace's other pages — all of its own project. */
export interface TynnTabHost extends TynnBoardHost {
    page?(workspaceId: string, page: TynnPage, query: TynnPageQuery): Promise<({ ok: true } & TynnPageView) | BoardRefusal>;
    /** One write on a page (the Home's Details save); answers the page as Tynn now has it. */
    pageAct?(workspaceId: string, input: TynnPageActionInput): Promise<TynnPageActionAnswer>;
    /** Follow the workspace's Features page (its own channel, row F1) until the answer is called. */
    featuresWatch?(workspaceId: string, listener: (signal: BoardLiveSignal) => void): () => void;
}

export type TynnPageState<V> =
    | { readonly state: 'loading' }
    | { readonly state: 'not-linked' }
    | { readonly state: 'signed-out'; readonly reason: string }
    | { readonly state: 'error'; readonly reason: string }
    | { readonly state: 'mismatch'; readonly kind: TynnMismatchKind; readonly reason: string }
    | { readonly state: 'ready'; readonly view: V; readonly op?: BoardOp | null };

// ── Live: read again, once per burst, one read at a time ────────────────────────────────────────────────────────────

export interface PageFollowerPorts {
    read(): Promise<void>;
    schedule(fn: () => void, ms: number): () => void;
}

/**
 * A page that refreshes on a ring (`refresh: read`): every ring is a doorbell. A burst of rings is one read after a
 * quiet moment; a ring while a read runs is one more read after it — never two at once, never one per event.
 */
export class PageFollower {
    readonly #ports: PageFollowerPorts;
    #cancel: (() => void) | null = null;
    #reading = false;
    #again = false;
    #stopped = false;

    constructor(ports: PageFollowerPorts) {
        this.#ports = ports;
    }

    ring(): void {
        if (this.#stopped) return;
        this.#cancel?.();
        this.#cancel = this.#ports.schedule(() => { this.#cancel = null; void this.#run(); }, LIVE_QUIET_MS);
    }

    stop(): void {
        this.#stopped = true;
        this.#cancel?.();
        this.#cancel = null;
    }

    async #run(): Promise<void> {
        if (this.#stopped) return;
        if (this.#reading) { this.#again = true; return; }
        this.#reading = true;
        try { await this.#ports.read(); } catch { /* the page's own read says what went wrong */ }
        this.#reading = false;
        if (this.#again && !this.#stopped) { this.#again = false; this.ring(); }
    }
}
