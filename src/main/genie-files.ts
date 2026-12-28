import { complianceFile, PROFILE_PATH } from '../core/compliance/profile.js';
import { isGenieReport, REPORTS_FOLDER } from '../core/compliance/report.js';
import { GENIE_SKILL_FILES } from './agent-skills.js';
import { genieEntriesIn, isProtocolFile } from './config-sync-targets.js';

/**
 * WHAT GENIE WRITES INTO A REPO AND KEEPS (Tynn #1432), asked of the code that writes it. A review is of the person's repo, so none
 * of this is a place in it. A file is Genie's by where Genie writes it, never by a name that looks like Genie's; in a file Genie
 * shares with the person only its own entries are.
 */
const ALONE: ReadonlySet<string> = new Set([...GENIE_SKILL_FILES, PROFILE_PATH].map((path) => path.toLowerCase()));

/** `path`: in the workspace, with `/`. Null: the whole file is Genie's. Else the text with Genie's own parts blank, each line where it was. */
export function withoutGenies(path: string, text: string): string | null {
    const name = path.toLowerCase();
    if (ALONE.has(name) || isProtocolFile(name) || (name.startsWith(`${complianceFile(REPORTS_FOLDER)}/`) && isGenieReport(text))) return null;
    return genieEntriesIn(name, text).reduce((rest, [from, to]) => rest.slice(0, from) + rest.slice(from, to).replace(/[^\r\n]/g, ' ') + rest.slice(to), text);
}
