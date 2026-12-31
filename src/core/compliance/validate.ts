import { claimsIn, wrongReason } from './claims.js';
import { linksOf } from './graph.js';
import { figureIn, needsAGo, orderIn, stepNeedsAGo } from './plans.js';
import { COMPLIANCE_KINDS, CONTROL_DOMAINS, type ComplianceContent, type ComplianceKind, type ComplianceRecord, type Form, type SourceId } from './types.js';

/**
 * WHAT HOLDS FOR EVERY COMPLIANCE RECORD (Tynn #504), pure: it stands in for the checksums the raw material came with.
 * Checksums say the text did not change; this says it is fit to be shown. Every problem is reported, not the first one.
 */

export type ProblemCode = 'empty' | 'id' | 'duplicate' | 'missing' | 'blank' | 'date' | 'recheck' | 'source' | 'link' | 'claim' | 'not-a-claim' | 'question' | 'field' | 'order' | 'figure';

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

/**
 * The text every record of a kind must have, for content that is read and not compiled: a missing one would be shown as
 * nothing. `x[]` is a list there must be (it may be empty), `x?[]` one there may be. What has a rule of its own below
 * (dates, sources, a source's address) is not repeated here.
 */
const EVERY = ['title', 'not_claims?[].sentence', 'not_claims?[].because'];
const ANSWERS = ['answers?[].ask', 'answers?[].answer', 'answers?[].also_with?[]', 'answers?[].see?[]'];
const REQUIRED: Readonly<Record<ComplianceKind, readonly string[]>> = {
    obligations: [...EVERY, ...ANSWERS, 'nature', 'summary', 'applies_to', 'plain.what', 'plain.kind', 'plain.why', 'plain.leave', 'plain.source_ids[]', 'also_called?[]', 'questions[].id', 'questions[].ask', 'questions[].no_means', 'deadlines[].who', 'deadlines[].trigger', 'deadlines[].notify', 'deadlines[].within'],
    requirements: [...EVERY, ...ANSWERS, 'locator', 'summary'],
    controls: [...EVERY, ...ANSWERS, 'implementation', 'evidence', 'cadence', 'repo_signals[]', 'not_in_a_repo[]', 'requirement_ids[]', 'verification.method', 'verification.synthetic_target', 'verification.positive_control'],
    guides: [...EVERY, ...ANSWERS, 'when', 'steps[].title', 'steps[].text', 'steps[].refs[]', 'steps[].fills?[].form_id', 'steps[].fills?[].keys[]'],
    forms: [...EVERY, ...ANSWERS, 'purpose', 'about[]', 'fields[].key', 'fields[].label', 'fields[].type'],
    sources: [...EVERY, 'origin'],
};

/** Where text that must be there is missing or is something else. */
function missingIn(record: ComplianceRecord, kind: ComplianceKind): ReadonlySet<string> {
    const missing = new Set<string>();
    const look = (value: unknown, [step, ...rest]: readonly string[], path: string): void => {
        if (step === undefined) {
            if (typeof value !== 'string') missing.add(path);
            return;
        }
        if (typeof value !== 'object' || value === null) {
            missing.add(path);
            return;
        }
        const key = step.replace(/\??(?:\[\])?$/, '');
        const next = (value as Record<string, unknown>)[key];
        const at = path === '' ? key : `${path}.${key}`;
        if (!step.endsWith('[]')) look(next, rest, at);
        else if (Array.isArray(next)) next.forEach((item, i) => look(item, rest, `${at}[${i}]`));
        else if (next !== undefined || !step.endsWith('?[]')) missing.add(at);
    };
    const paths = [...REQUIRED[kind]];
    if ('origin' in record) paths.push(...(record.origin === 'published' ? ['publisher', 'read', 'amends?[]'] : record.origin === 'genie' ? ['basis'] : []));
    for (const path of paths) look(record, path.split('.'), '');
    if (kind === 'forms' && missing.size === 0) (record as Form).fields.forEach((f, i) => { if (f.type === 'choice') look(f, ['options[]'], `fields[${i}]`); });
    return missing;
}

export function realDay(day: unknown): day is string {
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
    const moving = new Set<string>(content.obligations.filter((o) => o.volatile).map((o) => o.id));
    const amendedBy = new Map<string, string>();
    for (const s of content.sources) if (s.origin === 'published' && Array.isArray(s.amends)) for (const text of s.amends) amendedBy.set(text, s.id);
    const asked = new Map<string, string>();
    // When each record that is expected to change is looked at again; one whose own dates are wrong is reported there.
    const again = new Map<string, string>();
    for (const kind of COMPLIANCE_KINDS) for (const r of content[kind] as readonly ComplianceRecord[]) if (r.volatile === true && realDay(r.recheck_by) && r.recheck_by > r.as_of) again.set(r.id, r.recheck_by);
    const keysOf = new Map(content.forms.map((f): [string, unknown] => [f.id, f.fields]));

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

            // The rules below read these fields, so they wait until the record has them.
            const missing = missingIn(record, kind);
            for (const path of missing) report('missing', id, path, 'there must be text here, and there is none');
            if (missing.size > 0) continue;

            if ('origin' in record) {
                if (record.origin === 'published' && !(URL.canParse(record.url) && new URL(record.url).protocol === 'https:')) report('source', id, 'url', 'not an https address');
            } else {
                checkSources(id, 'source_ids', record.source_ids, kind === 'obligations' || kind === 'requirements');
                record.answers?.forEach((a, i) => checkSources(id, `answers[${i}].source_ids`, a.source_ids, false));
            }
            if ('questions' in record) {
                checkSources(id, 'plain.source_ids', record.plain.source_ids, true);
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
            if ('verification' in record) {
                const { method, needs_your_go } = record.verification;
                const order = orderIn(method);
                if (order !== null) report('order', id, 'verification.method', `"${order}" reads as an order to whoever reads it: tell what a person does`);
                if (typeof needs_your_go !== 'boolean') report('order', id, 'verification.needs_your_go', 'does not say whether a person must authorize it');
                else if (!needs_your_go && needsAGo(method)) report('order', id, 'verification.needs_your_go', 'it does more than read, so a person must authorize it');
            }
            if ('steps' in record) {
                some('steps', record.steps);
                record.steps.forEach((s, i) => {
                    if (typeof s.needs_your_go !== 'boolean') report('order', id, `steps[${i}].needs_your_go`, 'does not say whether it waits for a go');
                    else if (!s.needs_your_go && stepNeedsAGo(s.text)) report('order', id, `steps[${i}].needs_your_go`, 'it changes something or tells somebody, so it waits for a go');
                    s.fills?.forEach((f, j) => {
                        some(`steps[${i}].fills[${j}].keys`, f.keys);
                        const fields = keysOf.get(f.form_id);
                        // A form with no fields is reported there, once.
                        if (Array.isArray(fields) && fields.length > 0) f.keys.forEach((key, k) => { if (!fields.some((x) => x?.key === key)) report('field', id, `steps[${i}].fills[${j}].keys[${k}]`, `${f.form_id} has no field "${key}"`); });
                    });
                });
            }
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

            // What a record rests on is expected to change: then so is the record, or a requirement says why it stays.
            if ('questions' in record || 'obligation_id' in record) {
                const rests = links.find((l) => (l.type === 'part_of' ? moving : amendedBy).has(l.to));
                const steady = 'steady' in record ? record.steady : undefined;
                if (rests !== undefined && record.volatile === false && steady === undefined) report('recheck', id, 'volatile', `${rests.to} is expected to change${amendedBy.has(rests.to) ? `, by ${amendedBy.get(rests.to)}` : ''}, and this says neither when to look again nor why it stays`);
                // Of an obligation that does not resolve nothing is known; that is reported as a link.
                if (steady !== undefined && (record.volatile || (rests === undefined && links.every((l) => kindOf.has(l.to))))) report('recheck', id, 'steady', 'a reason to stay, where nothing asks for one');
            }

            if ('steps' in record) {
                const first = links.flatMap((l) => (l.type === 'uses' ? again.get(l.to) ?? [] : [])).sort()[0];
                if (first !== undefined && (record.volatile === false || (again.get(id) ?? '') > first)) report('recheck', id, 'recheck_by', `it names something that is looked at again on ${first}, so it is looked at no later`);
            }

            const linkPaths = new Set(links.map((l) => l.path));
            const declared = record.not_claims ?? [];
            const texts = textsOf(record);
            for (const { path, text } of texts) {
                if (text.trim() === '') report('blank', id, path, 'the text is blank');
                if (!linkPaths.has(path)) for (const [named] of text.matchAll(ID_IN_TEXT)) if (!kindOf.has(named)) report('link', id, path, `names ${named}, which is no record`);
                const figure = kind === 'guides' || kind === 'forms' ? figureIn(text) : null;
                if (figure !== null) report('figure', id, path, `"${figure}" belongs in the obligation or requirement: name that instead`);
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
