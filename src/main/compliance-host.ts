import { loadCompliance } from '../core/compliance/content/index.js';
import { PROFILE_FILE, profileChangesOf, readProfile, withAnswers, type AnsweredBy, type Profile } from '../core/compliance/profile.js';
import { readReport, reportInputOf, reportPlace, reportText, REPORTS_FOLDER } from '../core/compliance/report.js';
import { questionsOf, scopeCompliance, scopedRecord, type ComplianceScope, type ScopedRecord } from '../core/compliance/scope.js';
import type { ComplianceContent, IsoDate } from '../core/compliance/types.js';
import { ComplianceFiles, type FoundText, type WriteOutcome } from './compliance-files.js';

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
}

const profileOf = (found: FoundText): Profile => (found.state === 'unreadable' ? { state: 'not_known', reason: found.reason } : readProfile(found.state === 'text' ? found.text : null));
const NO_WORKSPACE: Refused = { ok: false, reason: 'There is no such workspace on this host.' };

export class ComplianceHost {
    readonly #folderOf: ComplianceHostPorts['folderOf'];
    readonly #files: ComplianceFiles;
    readonly #load: () => ComplianceContent;
    readonly #today: () => IsoDate;
    #content: ComplianceContent | null = null;

    constructor(ports: ComplianceHostPorts) {
        this.#folderOf = ports.folderOf;
        this.#files = ports.files ?? new ComplianceFiles();
        this.#load = ports.content ?? loadCompliance;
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

    /** Answers questions, or takes answers back. `by` is the host's own word for who called, never the caller's. */
    async answer(workspaceId: string, given: unknown, by: AnsweredBy): Promise<WriteOutcome> {
        const folder = this.#folderOf(workspaceId);
        if (folder === null) return NO_WORKSPACE;
        const changes = profileChangesOf(given, questionsOf(this.#shown()));
        if (changes === null) return { ok: false, reason: 'Each answer names a question there is, with yes, no, or null to take it back.' };
        return this.#files.change({ workspaceId, folder }, PROFILE_FILE, (found) => withAnswers(profileOf(found), changes, by, this.#today()));
    }

    /**
     * Writes a review of the workspace as a new report, and says where. No client method yet: a review calls it on
     * the host. What changed is told against the last report of the same review that this repo has.
     */
    async writeReport(workspaceId: string, given: unknown): Promise<WriteOutcome> {
        const folder = this.#folderOf(workspaceId);
        if (folder === null) return NO_WORKSPACE;
        const content = this.#shown();
        const read = reportInputOf(given, content);
        if (!read.ok) return read;
        const on = this.#today(), { input } = read;
        return this.#files.add({ workspaceId, folder }, REPORTS_FOLDER, {
            what: `the ${input.flow} report of ${on}`,
            place: (names) => reportPlace(names, input.flow, on),
            text: (found, last) => reportText(input, on, last === null ? { state: 'none' } : readReport(last, found.state === 'text' ? found.text : null), content),
        });
    }

    async #scope(folder: string): Promise<ComplianceScope> {
        return scopeCompliance(this.#shown(), profileOf(await this.#files.read(folder, PROFILE_FILE)), this.#today());
    }

    /** Checked at the first call and not at the host's start: a fault in the content stops this page, never the host. */
    #shown(): ComplianceContent {
        return (this.#content ??= this.#load());
    }
}
