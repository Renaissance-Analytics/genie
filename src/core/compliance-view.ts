import type { LeftOut } from './compliance/report-check.js';
import { COMPLIANCE_DECK_PREFIX } from './compliance/consent.js';
import { PROFILE_PATH, type AnsweredBy, type YesNo } from './compliance/profile.js';
import type { FlowNeeds } from './builtin-flows.js';
import type { PersonsState } from './compliance/questionnaire.js';
import type { ReportView } from './compliance/report-view.js';
import type { TableView } from './compliance/tables.js';
import type { HistoryRow, RunProgress } from './compliance/runs.js';
import type { DeckItem } from './deck.js';
import { complianceTab, formatRoute, parseRoute } from './route.js';
import type { ComplianceScope, ObligationStanding, RuledOut, ScopedRecord } from './compliance/scope.js';
import type { GuideId, IsoDate } from './compliance/types.js';

/**
 * WHAT A WORKSPACE'S COMPLIANCE TAB DRAWS (Tynn #518, #1290), pure: the host's scope arranged for a person. The page is a client: it reads no
 * file and decides nothing about what applies. `core/compliance/scope.ts` does that, on the host.
 */

type Refused = { readonly ok: false; readonly reason: string };

/** `you`: what an answer given here is written down as. The host's word for its caller (compliance-protocol.ts). */
export type ScopeReply = { readonly ok: true; readonly scope: ComplianceScope; readonly you?: 'person' | 'guest' } | Refused;
export type RecordReply = ({ readonly ok: true } & ScopedRecord) | Refused;
/** `held`: nothing is wrong with the answer; it waits for something to be settled about the repo. */
export type AnswerReply = { readonly ok: true; readonly changed: boolean } | (Refused & { readonly held?: string });

/** A review Genie brings (Tynn #520), and how it stands in this workspace. */
export interface SeenReview {
    readonly id: string;
    readonly title: string;
    readonly says: string;
    /** What a person fills in before it runs; none, nothing. */
    readonly needs?: FlowNeeds;
    /** `id`: the run's own. Another run of the same review has another. */
    readonly running: (RunProgress & { readonly id: string; readonly by: AnsweredBy; readonly agent: string; readonly started: string }) | null;
    /** How the last one ended. */
    readonly last: HistoryRow | null;
    /** Its last report, whatever came after. */
    readonly report: { readonly id: string; readonly on: IsoDate } | null;
}

export type ReviewsReply = {
    readonly ok: true;
    /** The agent that does a review a person starts; null when the workspace has none. */
    readonly agent: string | null;
    /** Said once when it is not the workspace's default agent, and why; `cannot`: why no agent of it can do one on this system (Tynn #1551). An older host says neither. */
    readonly instead?: string | null;
    readonly cannot?: string | null;
    readonly reviews: readonly SeenReview[];
    /** The newest first. */
    readonly history: readonly HistoryRow[];
    /** How many more there are than `history` has. */
    readonly older: number;
    /** Why the reports in the repo cannot be listed, or null. */
    readonly unread: string | null;
    /** Runs that left no report are missing from the history: what an earlier Genie kept cannot be read. */
    readonly lost: boolean;
} | Refused;
/** `table`: the rows of a report that is one (Tynn #517); `view` has no controls then. `not_looked_at`: what the report says Genie did not look at; `left_out`: the findings whose words it left out, and where (Tynn #514). */
export type ReportReply = { readonly ok: true; readonly view: ReportView; readonly table?: TableView; readonly not_looked_at?: string; readonly left_out?: LeftOut } | Refused;
/** What a person filled in for a Flow that `needs` it. The host checks it, and says who gave it. */
export type FlowGiven =
    | { readonly controls: readonly { readonly id: string; readonly owner?: string }[] }
    | { readonly questions: string; readonly answers?: readonly { readonly question: number; readonly state: PersonsState; readonly text: string }[] };
export type GuidesReply = { readonly ok: true; readonly guides: readonly { readonly id: GuideId; readonly title: string; readonly when: string; readonly steps: number; readonly may_be_out_of_date: boolean }[] } | Refused;
/** `over`: the run that was to be stopped has ended already. Nothing is wrong, and nothing was stopped. */
export type RunReply = { readonly ok: true } | (Refused & { readonly over?: true });

/** The host's Compliance, as a page on any machine reaches it. */
export interface ComplianceBridge {
    reviews(workspaceId: string): Promise<ReviewsReply>;
    report(workspaceId: string, id: string): Promise<ReportReply>;
    guides(workspaceId: string): Promise<GuidesReply>;
    /** Starts a review, by the Flow's id. */
    run(workspaceId: string, flow: string, given?: FlowGiven): Promise<RunReply>;
    /** Stops that run, by its own id (`running.id`), and no other of the same review (Tynn #1201). */
    stop(workspaceId: string, run: string): Promise<RunReply>;
    /** That a review started, went on or ended, by its workspace. */
    onRuns(listener: (workspaceId: string) => void): () => void;
    scope(workspaceId: string): Promise<ScopeReply>;
    record(workspaceId: string, id: string): Promise<RecordReply>;
    answer(workspaceId: string, given: Readonly<Record<string, YesNo | null>>): Promise<AnswerReply>;
}

/** An open question, once, with what it decides. */
export interface AskedQuestion {
    readonly id: string;
    readonly ask: string;
    readonly about: readonly Pick<ObligationStanding, 'id' | 'title'>[];
}

/** Work left out for the same reason. */
export interface LeftOutGroup {
    readonly titles: readonly string[];
    readonly because: readonly RuledOut[];
    readonly work: readonly { readonly id: string; readonly title: string }[];
}

export interface ComplianceView {
    readonly applies: readonly ObligationStanding[];
    readonly unresolved: readonly ObligationStanding[];
    readonly doesNotApply: readonly ObligationStanding[];
    readonly questions: readonly AskedQuestion[];
    readonly answered: number;
    /** The days the content was checked: the first and the last of its records'. */
    readonly checked: { readonly from: IsoDate; readonly to: IsoDate } | null;
    readonly outOfDate: number;
    readonly leftOut: readonly LeftOutGroup[];
}

export function complianceView(scope: ComplianceScope): ComplianceView {
    const standing = (is: ObligationStanding['standing']) => scope.obligations.filter((o) => o.standing === is);
    const questions = new Map<string, { id: string; ask: string; about: Pick<ObligationStanding, 'id' | 'title'>[] }>();
    for (const o of scope.obligations) {
        for (const q of o.open) {
            const asked = questions.get(q.question_id) ?? { id: q.question_id, ask: q.ask, about: [] };
            asked.about.push({ id: o.id, title: o.title });
            questions.set(q.question_id, asked);
        }
    }
    const title = new Map<string, string>(scope.obligations.map((o) => [o.id, o.title]));
    const groups = new Map<string, { titles: string[]; because: readonly RuledOut[]; work: { id: string; title: string }[] }>();
    for (const w of scope.left_out) {
        const key = [...w.obligation_ids].sort().join(' ');
        const group = groups.get(key) ?? { titles: w.obligation_ids.map((id) => title.get(id) ?? id), because: w.because, work: [] };
        group.work.push({ id: w.id, title: w.title });
        groups.set(key, group);
    }
    const records = [...scope.obligations, ...scope.work, ...scope.left_out];
    const days = records.map((r) => r.as_of).sort();
    return {
        applies: standing('applies'),
        unresolved: standing('unresolved'),
        doesNotApply: standing('does_not_apply'),
        questions: [...questions.values()],
        answered: scope.profile.state === 'known' ? scope.profile.answers.length : 0,
        checked: days.length === 0 ? null : { from: days[0]!, to: days.at(-1)! },
        outOfDate: records.filter((r) => r.may_be_out_of_date).length,
        leftOut: [...groups.values()],
    };
}

/** What waits for a person before it is saved in this workspace (Tynn #519): the host's own Deck item (compliance/consent.ts). */
export function waitingHere(items: readonly DeckItem[] | null, workspaceId: string | null): DeckItem | null {
    return items?.find((i) => i.workspaceId === workspaceId && i.id.startsWith(COMPLIANCE_DECK_PREFIX)) ?? null;
}

/** What an agent is asked about a profile that does not read. It mends the file; the answers stay the person's. */
export const mendWords = (reason: string): string => `Mend ${PROFILE_PATH} so that Genie can read it again. Genie says: "${reason}" Keep every answer that is in it. Where two versions disagree, ask me which one is right; do not answer for me.`;

/** The question to ask now: the first that was not skipped; when all were, the first again. */
export function nextQuestion(questions: readonly AskedQuestion[], skipped: ReadonlySet<string>): AskedQuestion | null {
    return questions.find((q) => !skipped.has(q.id)) ?? questions[0] ?? null;
}

/**
 * A LINK TO COMPLIANCE THAT NAMES NO WORKSPACE (the command, an old link; Tynn #1290) is the tab of the workspace the person is in or was
 * in last, else of the first; a hibernated one is in no list. With no workspace it is the Dashboard, which offers to add one.
 * Any other page is left as it is, and so is this one while the workspaces are not read (`null`).
 */
export function complianceLink(route: string, last: string | null, workspaces: readonly { readonly id: string; readonly asleep?: boolean | undefined }[] | null): string {
    const asked = parseRoute(route);
    if (asked.surface !== 'compliance' || workspaces === null) return route;
    const awake = workspaces.filter((w) => w.asleep !== true);
    const to = awake.find((w) => w.id === last) ?? awake[0];
    return formatRoute(to ? complianceTab(to.id, asked) : { ...asked, surface: 'dashboard' });
}
