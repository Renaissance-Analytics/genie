import { claimsIn, wrongReason } from './claims.js';
import { linksOf } from './graph.js';
import { COMPLIANCE_KINDS, CONTROL_DOMAINS, type ComplianceContent, type ComplianceKind, type ComplianceRecord, type SourceId } from './types.js';

/**
 * WHAT HOLDS FOR EVERY COMPLIANCE RECORD (Tynn #504), pure: it stands in for the checksums the raw material came with.
 * Checksums say the text did not change; this says it is fit to be shown. Every problem is reported, not the first one.
 */

export type ProblemCode = 'empty' | 'id' | 'duplicate' | 'blank' | 'date' | 'recheck' | 'source' | 'link' | 'claim' | 'not-a-claim' | 'question' | 'field';

export interface Problem {
    readonly code: ProblemCode;
    /** The record's id; empty when the problem is a whole kind's. */
    readonly id: string;
    /** The field in the record ("steps[0].text"), or the kind. */
    readonly path: string;
    readonly says: string;
}

const NAME = '[A-Z0-9]+(?:-[A-Z0-9]+)*';
const ID: Readonly<Record<ComplianceKind, RegExp>> = {
    obligations: new RegExp(`^OBL-${NAME}$`),
    requirements: new RegExp(`^REQ-${NAME}$`),
    controls: new RegExp(`^CTRL-(?:${Object.keys(CONTROL_DOMAINS).join('|')})-\\d{2}$`),
    guides: new RegExp(`^GUIDE-${NAME}$`),
    forms: new RegExp(`^FORM-${NAME}$`),
    sources: new RegExp(`^SRC-${NAME}$`),
};
const ID_IN_TEXT = new RegExp(`(?<![A-Za-z0-9])(?:OBL|REQ|CTRL|GUIDE|FORM|SRC)-${NAME}`, 'g');

function realDay(day: unknown): day is string {
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
    const at = new Date(`${day}T00:00:00Z`);
    return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(day);
}

/** Every text in a record with its path, whatever the field: one added later is looked at too. */
function textsOf(record: ComplianceRecord): { path: string; text: string }[] {
    // Dates have their own rules, an address is not a sentence, and a declared sentence is a copy of one looked at.
    const skip = new Set(['as_of', 'recheck_by', 'not_claims', ...('origin' in record ? ['url'] : [])]);
    const texts: { path: string; text: string }[] = [];
    const walk = (value: unknown, path: string): void => {
        if (typeof value === 'string') texts.push({ path, text: value });
        else if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${path}[${i}]`));
        else if (typeof value === 'object' && value !== null) for (const [key, v] of Object.entries(value)) walk(v, `${path}.${key}`);
    };
    for (const [key, value] of Object.entries(record)) if (!skip.has(key)) walk(value, key);
    return texts;
}

/**
 * Every problem in the content; none means it may ship. A kind in `expects` with no records is a problem, so an empty
 * set never passes. While kinds arrive one Slice at a time, the caller names the ones that ship.
 */
export function validateCompliance(content: ComplianceContent, expects: readonly ComplianceKind[] = COMPLIANCE_KINDS): readonly Problem[] {
    const problems: Problem[] = [];
    const report = (code: ProblemCode, id: string, path: string, says: string) => problems.push({ code, id, path, says });

    if (expects.length === 0) report('empty', '', 'content', 'no kind of record is expected, so nothing would be checked');
    for (const kind of expects) if (content[kind].length === 0) report('empty', '', kind, `there are no ${kind}`);

    const kindOf = new Map<string, ComplianceKind>();
    for (const kind of COMPLIANCE_KINDS) {
        for (const { id } of content[kind]) {
            if (!ID[kind].test(id)) report('id', id, 'id', `not an id of ${kind}`);
            if (kindOf.has(id)) report('duplicate', id, 'id', 'another record has this id');
            kindOf.set(id, kind);
        }
    }
    const published = new Set<string>(content.sources.filter((s) => s.origin === 'published').map((s) => s.id));
    const asked = new Map<string, string>();

    const checkSources = (id: string, path: string, ids: readonly SourceId[] | undefined, needsPublished: boolean) => {
        if (ids === undefined || ids.length === 0) report('source', id, path, 'no source');
        // One that does not resolve is reported as a link.
        else if (needsPublished && ids.every((s) => kindOf.has(s) && !published.has(s))) report('source', id, path, 'a rule needs a published source, not our own judgement');
    };

    for (const kind of COMPLIANCE_KINDS) {
        for (const record of content[kind] as readonly ComplianceRecord[]) {
            const { id } = record;
            const some = (path: string, list: readonly unknown[]) => { if (list.length === 0) report('blank', id, path, 'there are none'); };

            if (!realDay(record.as_of)) report('date', id, 'as_of', 'not a day (YYYY-MM-DD)');
            if (typeof record.volatile !== 'boolean') report('recheck', id, 'volatile', 'does not say whether it is expected to change');
            else if (record.volatile) {
                if (!realDay(record.recheck_by) || record.recheck_by <= record.as_of) report('recheck', id, 'recheck_by', 'a volatile record needs a day after as_of to look again');
            } else if (record.recheck_by !== undefined) report('recheck', id, 'recheck_by', 'a recheck date on a record that says it is not volatile');

            if ('origin' in record) {
                if (record.origin === 'published' && !(URL.canParse(record.url) && new URL(record.url).protocol === 'https:')) report('source', id, 'url', 'not an https address');
            } else {
                checkSources(id, 'source_ids', record.source_ids, kind === 'obligations' || kind === 'requirements');
                record.answers?.forEach((a, i) => checkSources(id, `answers[${i}].source_ids`, a.source_ids, false));
            }
            if ('questions' in record) {
                some('questions', record.questions);
                const here = new Set<string>();
                record.questions.forEach((q, i) => {
                    if (here.has(q.id)) report('question', id, `questions[${i}]`, `${q.id} is asked twice`);
                    else if ((asked.get(q.id) ?? q.ask) !== q.ask) report('question', id, `questions[${i}]`, `${q.id} is asked in other words elsewhere: "${asked.get(q.id)}"`);
                    here.add(q.id);
                    if (!asked.has(q.id)) asked.set(q.id, q.ask);
                });
                record.deadlines.forEach((d, i) => checkSources(id, `deadlines[${i}].source_ids`, d.source_ids, true));
            }
            if ('not_in_a_repo' in record) some('not_in_a_repo', record.not_in_a_repo);
            if ('steps' in record) some('steps', record.steps);
            if ('fields' in record) {
                some('fields', record.fields);
                record.fields.forEach((f, i) => { if (record.fields.findIndex((g) => g.key === f.key) !== i) report('field', id, `fields[${i}].key`, `"${f.key}" is another field's key`); });
            }

            const links = linksOf(record);
            for (const link of links) {
                const to = kindOf.get(link.to);
                if (to === undefined) report('link', id, link.path, `${link.to} is no record`);
                else if (!link.kinds.includes(to)) report('link', id, link.path, `${link.to} is one of the ${to}, not of the ${link.kinds.join(', ')}`);
                else if (link.to === id) report('link', id, link.path, 'links to itself');
            }

            const linkPaths = new Set(links.map((l) => l.path));
            const declared = record.not_claims ?? [];
            const texts = textsOf(record);
            for (const { path, text } of texts) {
                if (text.trim() === '') report('blank', id, path, 'the text is blank');
                if (!linkPaths.has(path)) for (const [named] of text.matchAll(ID_IN_TEXT)) if (!kindOf.has(named)) report('link', id, path, `names ${named}, which is no record`);
                for (const claim of claimsIn(text, declared)) report('claim', id, path, `"${claim.word}" in "${claim.sentence}": say it without the word, or declare the sentence in not_claims with its reason`);
            }
            declared.forEach((d, i) => {
                const wrong = wrongReason(d);
                if (wrong !== null) report('not-a-claim', id, `not_claims[${i}]`, wrong);
                // Declared, but with nothing in the record it silences: left behind by an edit, or never matched.
                else if (texts.every(({ text }) => claimsIn(text).length === claimsIn(text, [d]).length)) report('not-a-claim', id, `not_claims[${i}]`, 'the record does not have this sentence');
            });
        }
    }
    return problems;
}
