import { loadCompliance } from '../core/compliance/content/index.js';
import { complianceFile, PROFILE_FILE, profileChangesOf, readProfile, withAnswers, type AnsweredBy, type Profile } from '../core/compliance/profile.js';
import { readReport, reportInputOf, reportPlace, reportsIn, reportText, REPORTS_FOLDER, type ReportId } from '../core/compliance/report.js';
import { questionsOf, scopeCompliance, scopedRecord, type ComplianceScope, type ScopedRecord } from '../core/compliance/scope.js';
import type { ComplianceContent, IsoDate } from '../core/compliance/types.js';
import type { GuidesReply, ReportReply, ReviewsReply, RunReply } from '../core/compliance-view.js';
import { ComplianceFiles, type FoundText, type Settled, type WriteOutcome } from './compliance-files.js';
import type { ComplianceRuns } from './compliance-runs.js';

const NOT_BUILT: Refused = { ok: false, reason: 'Not built yet.' };

/** The Flows that Genie brings (builtin-flows.ts), as an agent's tool lists and starts them. */
export interface ReviewFlows {
    list(workspaceId: string): readonly { readonly id: string; readonly title: string; readonly says: string; readonly running: boolean }[];
    /** `by`: who asked for it. The agent does it either way. */
    start(workspaceId: string, id: string, agent: { readonly id: string; readonly name: string }, by?: AnsweredBy): Promise<{ readonly ok: true; readonly title: string } | Refused>;
    stop(workspaceId: string, id: string): { readonly ok: true } | Refused;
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
    /** Who does a review that a person starts. */
    readonly agentFor?: (workspaceId: string) => { readonly id: string; readonly name: string } | null;
    /** Null while the flows are opening. */
    readonly flows?: () => ReviewFlows | null;
}

const profileOf = (found: FoundText): Profile => (found.state === 'unreadable' ? { state: 'not_known', reason: found.reason } : readProfile(found.state === 'text' ? found.text : null));
const FLOWS_OPENING: Refused = { ok: false, reason: 'Genie\'s Flows are still opening. Try again in a moment. Nothing was run.' };
const NO_WORKSPACE: Refused = { ok: false, reason: 'There is no such workspace on this host.' };

export class ComplianceHost {
    readonly #folderOf: ComplianceHostPorts['folderOf'];
    readonly #files: ComplianceFiles;
    readonly #load: () => ComplianceContent;
    readonly #today: () => IsoDate;
    readonly #flows: () => ReviewFlows | null;
    #content: ComplianceContent | null = null;

    constructor(ports: ComplianceHostPorts) {
        this.#folderOf = ports.folderOf;
        this.#files = ports.files ?? new ComplianceFiles();
        this.#load = ports.content ?? loadCompliance;
        this.#flows = ports.flows ?? (() => null);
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

    /** Starts one for an agent, in its own workspace; it hears by mail how it ended. */
    async run(workspaceId: string, flowId: string, agent: { readonly id: string; readonly name: string }): Promise<{ readonly ok: true; readonly today: IsoDate; readonly title: string } | Refused> {
        if (this.#folderOf(workspaceId) === null) return NO_WORKSPACE;
        const started = await (this.#flows()?.start(workspaceId, flowId, agent) ?? FLOWS_OPENING);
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

    /** One of them, whole. An id is one `runs` gives, so nothing but a report of this workspace is ever opened. */
    async result(workspaceId: string, id: string): Promise<{ readonly ok: true; readonly path: string; readonly report: ReportId; readonly bodies: ReadonlyMap<string, string>; readonly content: ComplianceContent; readonly today: IsoDate } | Refused> {
        const folder = this.#folderOf(workspaceId);
        const runs = await this.runs(workspaceId);
        if (folder === null || !runs.ok) return runs.ok ? NO_WORKSPACE : runs;
        const report = runs.reports.find((r) => r.id === id);
        if (!report) return { ok: false, reason: 'This workspace has no report with that id.' };
        const name = `${REPORTS_FOLDER}/${report.id}.md`;
        const found = await this.#files.read(folder, name);
        const read = readReport(name, found.state === 'text' ? found.text : null);
        if (read.state !== 'known') return { ok: false, reason: 'That report cannot be read whole, so what it found is not known. It was left as it is.' };
        return { ok: true, path: complianceFile(name), report, bodies: read.bodies, content: this.#shown(), today: this.#today() };
    }

    async reviews(_workspaceId: string): Promise<ReviewsReply> { return NOT_BUILT; }
    async report(_workspaceId: string, _id: string): Promise<ReportReply> { return NOT_BUILT; }
    async guides(_workspaceId: string): Promise<GuidesReply> { return NOT_BUILT; }
    async runAsPerson(_workspaceId: string, _flowId: string): Promise<RunReply> { return NOT_BUILT; }
    async stop(_workspaceId: string, _flowId: string): Promise<RunReply> { return NOT_BUILT; }

    /** Answers questions, or takes answers back. `by` is the host's own word for who called, never the caller's.
     * `agentId`: who hears by mail how it ended, if it has to wait. */
    async answer(workspaceId: string, given: unknown, by: AnsweredBy, agentId: string | null = null): Promise<WriteOutcome> {
        const folder = this.#folderOf(workspaceId);
        if (folder === null) return NO_WORKSPACE;
        const changes = profileChangesOf(given, questionsOf(this.#shown()));
        if (changes === null) return { ok: false, reason: 'Each answer names a question there is, with yes, no, or null to take it back.' };
        return this.#files.change({ workspaceId, folder }, PROFILE_FILE, (found) => withAnswers(profileOf(found), changes, by, this.#today()),
            agentId === null ? null : { agentId, what: `your answers to ${[...changes.keys()].join(', ')}` });
    }

    /**
     * Writes a review of the workspace as a new report, and says where. No client method yet: a review calls it on
     * the host. What changed is told against the last report of the same review that this repo has.
     */
    async writeReport(workspaceId: string, given: unknown, agentId: string | null = null, _settled: Settled | null = null): Promise<WriteOutcome> {
        const folder = this.#folderOf(workspaceId);
        if (folder === null) return NO_WORKSPACE;
        const content = this.#shown();
        const read = reportInputOf(given, content);
        if (!read.ok) return read;
        const on = this.#today(), { input } = read, what = `the ${input.flow} report of ${on}`;
        return this.#files.add({ workspaceId, folder }, REPORTS_FOLDER, {
            what,
            place: (names) => reportPlace(names, input.flow, on),
            text: (found, last) => reportText(input, on, last === null ? { state: 'none' } : readReport(last, found.state === 'text' ? found.text : null), content),
        }, agentId === null ? null : { agentId, what });
    }

    async #scope(folder: string): Promise<ComplianceScope> {
        return scopeCompliance(this.#shown(), profileOf(await this.#files.read(folder, PROFILE_FILE)), this.#today());
    }

    /** Checked at the first call and not at the host's start: a fault in the content stops this page, never the host. */
    #shown(): ComplianceContent {
        return (this.#content ??= this.#load());
    }
}
