import type { Reviewer } from '../core/compliance/review-rules.js';
import { loadCompliance } from '../core/compliance/content/index.js';
import { complianceFile, PROFILE_FILE, profileChangesOf, readProfile, withAnswers, type AnsweredBy, type Profile } from '../core/compliance/profile.js';
import { NOT_LOOKED_AT, readReport, reportInputOf, reportPlace, reportsIn, reportText, REPORTS_FOLDER, type EarlierReport, type ReportId } from '../core/compliance/report.js';
import { partsOf, rowsOf, tableInputOf, tableOf, tableText, tableView, type ReadRow } from '../core/compliance/tables.js';
import { reportView } from '../core/compliance/report-view.js';
import { historyOf, reviewOf } from '../core/compliance/runs.js';
import { questionsOf, scopeCompliance, scopedRecord, type ComplianceScope, type ScopedRecord } from '../core/compliance/scope.js';
import type { ComplianceContent, IsoDate } from '../core/compliance/types.js';
import { checkLines, checkRead, type LeftOut, type SecretCheck } from '../core/compliance/report-check.js';
import type { FlowNeeds } from '../core/builtin-flows.js';
import type { GuidesReply, ReportReply, ReviewsReply, RunReply, SeenReview } from '../core/compliance-view.js';
import { ComplianceFiles, type FoundText, type Settled, type WriteOutcome } from './compliance-files.js';
import { ComplianceRuns } from './compliance-runs.js';

/** The Flows that Genie brings (builtin-flows.ts), as an agent's tool lists and starts them. */
export interface ReviewFlows {
    list(workspaceId: string): readonly { readonly id: string; readonly title: string; readonly says: string; readonly running: boolean; readonly needs?: FlowNeeds }[];
    /** `by`: who asked for it. The agent does it either way. `given`: what the Flow needs (Tynn #517), in the caller's shape. */
    start(workspaceId: string, id: string, agent: { readonly id: string; readonly name: string }, by?: AnsweredBy, given?: unknown): Promise<{ readonly ok: true; readonly title: string } | Refused>;
    /** `run`: one run's id, as compliance-runs.ts gave it. */
    stop(workspaceId: string, run: string): RunReply;
}

/** A workspace as an agent's question is answered from it: the content, what of it concerns the workspace, and the day. */
export interface ComplianceView {
    readonly content: ComplianceContent;
    readonly scope: ComplianceScope;
    readonly today: IsoDate;
}

/**
 * COMPLIANCE, ON THE HOST (Tynn #510): each workspace's answers, read from its repo at every call, and the content scoped
 * to them. A client asks through the protocol (compliance-protocol.ts), an agent through its tool (#512); both get this
 * same answer, and only the host touches the file. Nothing is kept here: an edit or a pull is seen at the next call.
 */

type Refused = { readonly ok: false; readonly reason: string };

export interface ComplianceHostPorts {
    /** A registered workspace's folder on this host. */
    readonly folderOf: (workspaceId: string) => string | null;
    readonly files?: ComplianceFiles;
    readonly content?: () => ComplianceContent;
    readonly today?: () => IsoDate;
    /** Every run on this host (Tynn #520). */
    readonly runs?: ComplianceRuns;
    /** Who does a review that a person starts, as things stand now: asked for the page, and again at the press. */
    readonly agentFor?: (workspaceId: string) => Reviewer | null;
    /** Null while the flows are opening. */
    readonly flows?: () => ReviewFlows | null;
}

const profileOf = (found: FoundText): Profile => (found.state === 'unreadable' ? { state: 'not_known', reason: found.reason } : readProfile(found.state === 'text' ? found.text : null));
const FLOWS_OPENING: Refused = { ok: false, reason: 'Genie\'s Flows are still opening. Try again in a moment. Nothing was run.' };
/** What the page has room for. */
const SHOWN = 50;
const NO_WORKSPACE: Refused = { ok: false, reason: 'There is no such workspace on this host.' };

export class ComplianceHost {
    readonly #folderOf: ComplianceHostPorts['folderOf'];
    readonly #files: ComplianceFiles;
    readonly #load: () => ComplianceContent;
    readonly #today: () => IsoDate;
    readonly #flows: () => ReviewFlows | null;
    readonly #runs: ComplianceRuns;
    readonly #agentFor: NonNullable<ComplianceHostPorts['agentFor']>;
    #content: ComplianceContent | null = null;

    constructor(ports: ComplianceHostPorts) {
        this.#folderOf = ports.folderOf;
        this.#files = ports.files ?? new ComplianceFiles();
        this.#load = ports.content ?? loadCompliance;
        this.#flows = ports.flows ?? (() => null);
        this.#runs = ports.runs ?? new ComplianceRuns();
        this.#agentFor = ports.agentFor ?? (() => null);
        this.#today = ports.today ?? (() => new Date().toISOString().slice(0, 10));
    }

    /** What concerns this workspace, what is unresolved, and what is left out and why. */
    async scope(workspaceId: string): Promise<{ readonly ok: true; readonly scope: ComplianceScope } | Refused> {
        const folder = this.#folderOf(workspaceId);
        return folder === null ? NO_WORKSPACE : { ok: true, scope: await this.#scope(folder) };
    }

    /** One record and how it stands here, left out or not. */
    async record(workspaceId: string, id: string): Promise<({ readonly ok: true } & ScopedRecord) | Refused> {
        const folder = this.#folderOf(workspaceId);
        if (folder === null) return NO_WORKSPACE;
        const found = scopedRecord(this.#shown(), await this.#scope(folder), id, this.#today());
        return found ? { ok: true, ...found } : { ok: false, reason: 'There is no record with that id.' };
    }

    async view(workspaceId: string): Promise<({ readonly ok: true } & ComplianceView) | Refused> {
        const folder = this.#folderOf(workspaceId);
        return folder === null ? NO_WORKSPACE : { ok: true, content: this.#shown(), scope: await this.#scope(folder), today: this.#today() };
    }

    /** The reviews Genie brings, and whether each is under way here. */
    async flows(workspaceId: string): Promise<{ readonly ok: true; readonly today: IsoDate; readonly flows: ReturnType<ReviewFlows['list']> } | Refused> {
        if (this.#folderOf(workspaceId) === null) return NO_WORKSPACE;
        const flows = this.#flows();
        return flows === null ? FLOWS_OPENING : { ok: true, today: this.#today(), flows: flows.list(workspaceId) };
    }

    /** Starts one, done by this agent of the workspace. An agent that asked for it hears by mail how it ended. */
    async run(workspaceId: string, flowId: string, agent: { readonly id: string; readonly name: string }, by: AnsweredBy = 'agent', given?: unknown): Promise<{ readonly ok: true; readonly today: IsoDate; readonly title: string } | Refused> {
        if (this.#folderOf(workspaceId) === null) return NO_WORKSPACE;
        const started = await (this.#flows()?.start(workspaceId, flowId, agent, by, given) ?? FLOWS_OPENING);
        return started.ok ? { ...started, today: this.#today() } : started;
    }

    /** The reports in this workspace's repo, the newest first. */
    async runs(workspaceId: string): Promise<{ readonly ok: true; readonly today: IsoDate; readonly path: string; readonly reports: readonly ReportId[]; readonly others: number } | Refused> {
        const folder = this.#folderOf(workspaceId);
        if (folder === null) return NO_WORKSPACE;
        try {
            return { ok: true, today: this.#today(), path: complianceFile(REPORTS_FOLDER), ...reportsIn(await this.#files.names(folder, REPORTS_FOLDER)) };
        } catch (error) {
            return { ok: false, reason: (error as Error).message };
        }
    }

    /** One of them, whole; `table`: its rows, where it is one (Tynn #517); `notes`: what it says was not looked at (Tynn #1432); `left_out`: what was left out of it (Tynn #514). An id is one `runs` gives, so nothing but a report of this workspace is ever opened. */
    async result(workspaceId: string, id: string): Promise<{ readonly ok: true; readonly path: string; readonly report: ReportId; readonly bodies: ReadonlyMap<string, string>; readonly table: readonly ReadRow[] | null; readonly notes: readonly string[]; readonly left_out: LeftOut | null; readonly content: ComplianceContent; readonly today: IsoDate } | Refused> {
        const folder = this.#folderOf(workspaceId);
        const runs = await this.runs(workspaceId);
        if (folder === null || !runs.ok) return runs.ok ? NO_WORKSPACE : runs;
        const report = runs.reports.find((r) => r.id === id);
        if (!report) return { ok: false, reason: 'This workspace has no report with that id.' };
        const name = `${REPORTS_FOLDER}/${report.id}.md`;
        const found = await this.#files.read(folder, name);
        const read = readReport(name, found.state === 'text' ? found.text : null);
        const table = found.state === 'text' ? rowsOf(report.review, found.text) : null;
        if (read.state !== 'known' || (table === null && tableOf(report.review) !== null)) return { ok: false, reason: 'That report cannot be read whole, so what it found is not known. It was left as it is.' };
        const top = found.state === 'text' ? found.text.split(/^## /m)[0]!.split(/\r?\n/) : [];
        const { left_out, notes } = checkRead(top);
        return { ok: true, path: complianceFile(name), report, bodies: read.bodies, table, left_out, notes: [...top.filter((line) => line === NOT_LOOKED_AT), ...notes], content: this.#shown(), today: this.#today() };
    }

    /** WHAT THE PAGE SHOWS OF THE REVIEWS (Tynn #520): each Genie brings, how it stands here, and every run by how it ended. */
    async reviews(workspaceId: string): Promise<ReviewsReply> {
        const flows = await this.flows(workspaceId);
        if (!flows.ok) return flows;
        const [found, kept] = [await this.runs(workspaceId), await this.#runs.of(workspaceId)];
        const agent = this.#agentFor(workspaceId);
        const history = historyOf(kept, found.ok ? found.reports : null, new Map(flows.flows.map((f) => [f.id, f.title])));
        return {
            ok: true, agent: agent?.name ?? null, instead: agent?.instead ?? null, cannot: agent?.cannot ?? null,
            reviews: flows.flows.map(({ id, title, says, needs }): SeenReview => {
                const now = kept.find((r) => r.flow === id && r.end === null), report = found.ok ? found.reports.find((r) => r.review === reviewOf(id)) : undefined;
                return {
                    id, title, says, ...(needs === undefined ? {} : { needs }), last: history.find((h) => h.flow === id) ?? null, report: report ? { id: report.id, on: report.on } : null,
                    running: now?.progress ? { ...now.progress, id: now.id, by: now.by, agent: now.agent, started: now.started } : null,
                };
            }),
            history: history.slice(0, SHOWN), older: Math.max(0, history.length - SHOWN), unread: found.ok ? null : found.reason, lost: this.#runs.lost(),
        };
    }

    /** One report with what changed since the last of the same review. */
    async report(workspaceId: string, id: string): Promise<ReportReply> {
        const [now, runs] = [await this.result(workspaceId, id), await this.runs(workspaceId)];
        if (!now.ok) return now;
        const same = runs.ok ? runs.reports.filter((r) => r.review === now.report.review) : [];
        const before = same[same.findIndex((r) => r.id === id) + 1];
        const last = before ? await this.result(workspaceId, before.id) : null;
        const view = reportView(now, before ? { report: before, bodies: last?.ok ? last.bodies : null } : null, now.content, now.today);
        return { ok: true, view, ...(now.notes.length > 0 ? { not_looked_at: now.notes.join(' ') } : {}), ...(now.left_out === null ? {} : { left_out: now.left_out }), ...(now.table === null ? {} : { table: tableView(now.report, now.table, last?.ok ? last.table : null, now.content, now.today) }) };
    }

    /** Every guide: each is for a task somebody has, so no answer leaves one out. One whole is a `record`. */
    async guides(workspaceId: string): Promise<GuidesReply> {
        if (this.#folderOf(workspaceId) === null) return NO_WORKSPACE;
        const today = this.#today();
        return { ok: true, guides: this.#shown().guides.map((g) => ({ id: g.id, title: g.title, when: g.when, steps: g.steps.length, may_be_out_of_date: g.volatile && g.recheck_by < today })) };
    }

    /**
     * A RUN FROM THE PAGE, the owner's or a guest's (`by`): the workspace's agent does it, by the one call an agent's own run
     * goes through (`run`). What the agent may do in one is settled behind that call (Tynn #514), and nowhere else.
     */
    async runAsPerson(workspaceId: string, flowId: string, by: 'person' | 'guest', given?: unknown): Promise<RunReply> {
        if (this.#folderOf(workspaceId) === null) return NO_WORKSPACE;
        const agent = this.#agentFor(workspaceId);
        if (agent === null) return { ok: false, reason: 'This workspace has no agent that could do it. Nothing was run.' };
        const started = await this.run(workspaceId, flowId, agent, by, given);
        return started.ok ? { ok: true } : started;
    }

    /** A person's stop, of the one run they were looking at. The agents' tool has none. */
    async stop(workspaceId: string, run: string): Promise<RunReply> {
        return this.#flows()?.stop(workspaceId, run) ?? FLOWS_OPENING;
    }

    /** Answers questions, or takes answers back. `by` is the host's own word for who called, never the caller's.
     * `agentId`: who hears by mail how it ended, if it has to wait. */
    async answer(workspaceId: string, given: unknown, by: AnsweredBy, agentId: string | null = null): Promise<WriteOutcome> {
        const folder = this.#folderOf(workspaceId);
        if (folder === null) return NO_WORKSPACE;
        const changes = profileChangesOf(given, questionsOf(this.#shown()));
        if (changes === null) return { ok: false, reason: 'Each answer names a question there is, with yes, no, or null to take it back.' };
        return this.#files.change({ workspaceId, folder }, PROFILE_FILE, (found, about) => withAnswers(profileOf(found), new Map([...changes].filter(([id]) => about.includes(id))), by, this.#today()),
            { by: JSON.stringify([by, agentId]), about: [...changes.keys()], words: (ids) => `your answers to ${ids.join(', ')}` }, agentId);
    }

    /**
     * The yeses that a review found in the repo's code, each with where (Tynn #515), as an agent's. Only what is still open when
     * it is written: an answer that anybody gave meanwhile stays. `settled` hears how it ended if it has to wait.
     */
    async fill(workspaceId: string, found: ReadonlyMap<string, readonly string[]>, agentId: string | null, settled: Settled | null = null): Promise<WriteOutcome> {
        const folder = this.#folderOf(workspaceId);
        if (folder === null) return NO_WORKSPACE;
        const ids = [...found.keys()], questions = questionsOf(this.#shown());
        if (!ids.every((id) => questions.has(id))) return { ok: false, reason: 'Each answer names a question there is. Nothing was saved.' };
        // `review`: apart from what the agent itself answers, which this never takes the place of.
        return this.#files.change({ workspaceId, folder }, PROFILE_FILE, (text, about) => {
            const profile = profileOf(text), open = about.filter((id) => profile.state !== 'known' || !profile.answers.has(id));
            return withAnswers(profile, new Map(open.map((id) => [id, 'yes'] as const)), 'agent', this.#today(), found);
        }, { by: JSON.stringify(['review', agentId]), about: ids, words: (left) => `what the repo shows about ${left.join(', ')}` }, agentId, settled);
    }

    /**
     * Writes a review of the workspace as a new report, and says where. No client method yet: a review calls it on
     * the host. What changed is told against the last report of the same review that this repo has. `check`: how its
     * check for keys went (Tynn #514), which its top says.
     */
    async writeReport(workspaceId: string, given: unknown, agentId: string | null = null, settled: Settled | null = null, check: SecretCheck | null = null): Promise<WriteOutcome> {
        const folder = this.#folderOf(workspaceId);
        if (folder === null) return NO_WORKSPACE;
        const content = this.#shown(), notes = check === null ? [] : checkLines(check);
        const flow = (given as { flow?: unknown } | null)?.flow, isTable = typeof flow === 'string' && tableOf(flow) !== null;
        const read = isTable ? tableInputOf(given, content) : reportInputOf(given, content);
        if (!read.ok) return read;
        const on = this.#today(), { input } = read, what = `the ${input.flow} report of ${on}`;
        const earlier = (last: string, text: string | null): EarlierReport => {
            const was = readReport(last, text), rows = isTable && text !== null ? rowsOf(input.flow, text) : null;
            return !isTable || was.state !== 'known' ? was : rows === null ? { state: 'not_known', name: last } : { ...was, bodies: partsOf(rows) };
        };
        return this.#files.add({ workspaceId, folder }, REPORTS_FOLDER, {
            what,
            place: (names) => reportPlace(names, input.flow, on),
            text: (found, last) => {
                const before = last === null ? { state: 'none' as const } : earlier(last, found.state === 'text' ? found.text : null);
                return 'rows' in input ? tableText(input, on, before, content, notes) : reportText(input, on, before, content, notes);
            },
        }, agentId === null ? null : { agentId, what }, settled);
    }

    async #scope(folder: string): Promise<ComplianceScope> {
        return scopeCompliance(this.#shown(), profileOf(await this.#files.read(folder, PROFILE_FILE)), this.#today());
    }

    /** Checked at the first call and not at the host's start: a fault in the content stops this page, never the host. */
    #shown(): ComplianceContent {
        return (this.#content ??= this.#load());
    }
}
