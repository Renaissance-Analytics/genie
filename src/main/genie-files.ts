import { complianceFile, PROFILE_PATH } from '../core/compliance/profile.js';
import { isGenieReport, REPORTS_FOLDER } from '../core/compliance/report.js';
import { jsonPlaces, type JsonPlace } from '../core/json-places.js';
import { WORKSPACE_PALETTE } from '../core/workspace-color.js';
import { isGenieSchema } from '../core/workspace-model.js';
import { OURS as AGENT_LINES } from './agent-gitignore.js';
import { GENIE_SKILL_FILES } from './agent-skills.js';
import { genieEntriesIn, isProtocolFile } from './config-sync-targets.js';
import { DIRTY_LINES } from './envelope-dirty.js';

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

type Span = readonly [from: number, to: number];
const isTable = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Genie's lines in the person's `.gitignore`: a heading of Genie's, and under it, up to an empty line, those Genie writes there. */
function ignoreLines(text: string): Span[] {
    const out: Span[] = [];
    let under: readonly string[] | null = null, at = 0;
    for (const whole of text.split('\n')) {
        const line = whole.replace(/\r$/, ''), begins = [AGENT_LINES, DIRTY_LINES].find((own) => own.heading === line);
        if (begins) under = begins.lines; else if (line === '') under = null;
        if (begins || under?.includes(line)) out.push([at, at + line.length]);
        at += whole.length + 1;
    }
    return out;
}

/** Genie's entries in the person's `project.json`, while they are as Genie writes them: which schema it is, and a colour out of Genie's own. */
function projectEntries(text: string): Span[] {
    const from = text.startsWith('\ufeff') ? 1 : 0, body = text.slice(from);
    let project: unknown;
    try { project = JSON.parse(body); } catch { return []; }
    if (!isTable(project)) return [];
    const at = jsonPlaces(body), own: JsonPlace[] = [], look = project.appearance;
    if (isGenieSchema(project.$schema)) own.push(at.within.get('$schema')!);
    if (isTable(look) && typeof look.color === 'string' && WORKSPACE_PALETTE.includes(look.color)) {
        const place = at.within.get('appearance')!;
        own.push(Object.keys(look).length === 1 ? place : place.within.get('color')!);
    }
    return own.map((p) => [from + p.from, from + p.to]);
}

/** Stands for a character of Genie's; no space, so that a line keeps its shape. */
const GENIES = '\0';
/**
 * The text of a file that is the person's, with what Genie wrote into it marked: each character that is no space by {@link GENIES}. Only
 * what is still exactly as Genie writes it; a value that was changed, or anything beside it, is the person's.
 */
export function withGeniesMarked(path: string, text: string): string {
    const name = path.toLowerCase(), spans = name === '.gitignore' ? ignoreLines(text) : name === 'project.json' ? projectEntries(text) : [];
    return spans.reduce((rest, [from, to]) => rest.slice(0, from) + rest.slice(from, to).replace(/\S/g, GENIES) + rest.slice(to), text);
}
/** Whether these words, wherever they stand on the line, are Genie's and nobody else's. */
export function onlyGenies(line: string, marked: string, words: string): boolean {
    let found = false;
    for (let at = line.indexOf(words); at >= 0; at = line.indexOf(words, at + 1)) {
        const there = marked.slice(at, at + words.length);
        if (!there.includes(GENIES) || /[\p{L}\p{N}]/u.test(there)) return false;
        found = true;
    }
    return found;
}
