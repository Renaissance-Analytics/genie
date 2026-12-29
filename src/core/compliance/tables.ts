import { FORMS } from './content/forms.js';
import { itemOf, NOT_LOOKED_AT, oneLine, plain, REPORT_END, REPORT_MARK, resultWord, sinceThen, type EarlierReport, type Finding, type ReportId } from './report.js';
import type { ComplianceContent, IsoDate } from './types.js';

/**
 * REPORTS THAT ARE A TABLE (Tynn #517), pure: the evidence plan, one row for each chosen control, and the draft for a customer's
 * questionnaire, one row for each question. The same files as every report (report.ts), behind the same mark, written and read
 * back item by item.
 *
 * WHAT IS IMPLEMENTED, PLANNED AND UNVERIFIED IS NEVER ONE COLUMN. A cell says nothing with a word that gives a result; only the
 * customer's own question may have one, because it is theirs.
 */
export type TableReview = 'evidence-plan' | 'customer-questionnaire';
interface Shape {
    /** The first two columns: what a row goes by, and what it is about. */
    readonly key: string;
    readonly subject: string;
    readonly columns: readonly (readonly [key: string, label: string])[];
    readonly says: string;
}

/** What a form asks for (content/forms.ts), by its fields' keys: the page of a report says it, and the form stays the one place it is in. */
function asks(id: string, keys: readonly string[]): string {
    const { fields } = FORMS.find((f) => f.id === id)!;
    return keys.map((key) => fields.find((f) => f.key === key)!.label).join('; ');
}

export const TABLES: Readonly<Record<TableReview, Shape>> = {
    'evidence-plan': {
        key: 'Control', subject: 'What it is about', columns: [['owner', 'Owner'], ['evidence', 'What shows it'], ['cadence', 'How often (a proposal)'], ['repo', 'In the repo already']],
        says: `A plan of what to collect for each chosen control. Nothing here was collected or tested, and it does not say whether a law, a contract or a scheme is met. An owner is somebody that a person named. With each piece, write down: ${asks('FORM-EVIDENCE', ['name', 'service', 'from_system', 'how_collected', 'collected_on', 'whole_set', 'location', 'collected_by'])}.`,
    },
    'customer-questionnaire': {
        key: 'No.', subject: 'The customer asks', columns: [['implemented', 'Implemented'], ['planned', 'Planned'], ['unverified', 'Unverified']],
        says: `A draft. Genie sends it to nobody. Implemented is what Genie found in the code, or what a person said. Planned is what a person said is planned. Unverified is everything else: a README or an agent's word is no more than that. Before an answer goes out, a person still says for each: ${asks('FORM-CUSTOMER-ANSWER', ['service', 'exceptions', 'owner', 'look_again', 'approved'])}`,
    },
};
export const tableOf = (review: string): Shape | null => (Object.hasOwn(TABLES, review) ? TABLES[review as TableReview] : null);
const ofCustomer = (review: string): boolean => review === 'customer-questionnaire';

export interface TableRow {
    /** A control's id, or a question's number. */
    readonly key: string;
    /** The control's title, or the question in the customer's words. */
    readonly subject: string;
    /** What stands in each column. */
    readonly lists: Readonly<Record<string, readonly string[]>>;
}
export interface TableInput { readonly flow: TableReview; readonly rows: readonly TableRow[] }

/** An empty cell says so: a bare one could be read as an answer. */
export const NOTHING = 'Nothing listed';
/** Longer than any item a Flow makes: a finding, its file and what is said around it. */
const LONGEST = 1_000;
export const MOST_ROWS = 100;
const BREAK = ' <br> ';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
type Refused = { readonly ok: false; readonly reason: string };
const refuse = (reason: string): Refused => ({ ok: false, reason: `${reason} Nothing was written.` });
/** Whether an item reads back as it is: what a report could not show later is not written. */
const holds = (text: unknown, judged = true): text is string => typeof text === 'string' && text !== '' && itemOf(plain(text), judged, LONGEST) === text;

/** A finding with its place. A file's name may be a word that judges, in a form that would not read back: then it is left out, and the finding stays. */
export const withPlace = ({ text, where }: Finding): string => { const all = where === undefined ? text : `${text} (${where})`; return holds(all) ? all : `${text} (the name of the file cannot be shown here)`; };

/** What a Flow gave as such a report, checked. */
export function tableInputOf(given: unknown, content: ComplianceContent): { readonly ok: true; readonly input: TableInput } | Refused {
    const shape = isRecord(given) && typeof given.flow === 'string' ? tableOf(given.flow) : null;
    if (!isRecord(given) || shape === null) return refuse('That is not a report of this kind.');
    const flow = given.flow as TableReview, titles = new Map<string, string>(content.controls.map((c) => [c.id, c.title]));
    if (!Array.isArray(given.rows) || given.rows.length === 0 || given.rows.length > MOST_ROWS) return refuse(`This report has 1 to ${MOST_ROWS} rows.`);
    const rows: TableRow[] = [];
    for (const [i, one] of (given.rows as unknown[]).entries()) {
        if (!isRecord(one) || !isRecord(one.lists) || typeof one.key !== 'string' || rows.some((r) => r.key === one.key)) return refuse('A row of this report is not one, or is in it twice.');
        const { key, lists } = one, subject = ofCustomer(flow) ? one.subject : titles.get(key) && oneLine(titles.get(key)!);
        if ((ofCustomer(flow) && key !== String(i + 1)) || !holds(subject, !ofCustomer(flow))) return refuse('A row of this report is about nothing that Genie knows.');
        const cells: Record<string, readonly string[]> = {};
        for (const [column] of shape.columns) {
            const items = lists[column];
            if (!Array.isArray(items)) return refuse(`A row of this report has no ${column}.`);
            const bad = (items as unknown[]).find((item) => !holds(item));
            if (bad !== undefined) { const word = typeof bad === 'string' ? resultWord(bad) : null; return refuse(word === null ? `Something in ${column} cannot be written.` : `Something in ${column} uses "${word}", which reads as a result.`); }
            cells[column] = items as string[];
        }
        rows.push({ key, subject, lists: cells });
    }
    return { ok: true, input: { flow, rows } };
}

const line = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;
const headOf = (shape: Shape): string => line([shape.key, shape.subject, ...shape.columns.map(([, label]) => label)]);
const ruleOf = (shape: Shape): string => line(Array.from({ length: shape.columns.length + 2 }, () => '---'));
const partOf = (lists: TableRow['lists']): string => JSON.stringify(lists);

/** A report of this kind read back for the next one, so that each says what changed. */
export const partsOf = (rows: readonly ReadRow[]): ReadonlyMap<string, string> => new Map(rows.map((r) => [r.key, r.left_out > 0 ? '' : partOf(r.lists)]));

export function tableText({ flow, rows }: TableInput, on: IsoDate, earlier: EarlierReport, content: ComplianceContent, notes: readonly string[] = []): string {
    const shape = TABLES[flow];
    return [
        REPORT_MARK,
        `# Compliance report: ${flow}, ${on}`,
        '',
        shape.says,
        '',
        NOT_LOOKED_AT,
        ...notes,
        // Each customer asks something else, so two drafts are not compared.
        ...(ofCustomer(flow) ? [] : ['', '## Since the last report', '', ...sinceThen(new Map(rows.map((r) => [r.key, partOf(r.lists)])), earlier, content, () => 'in what stands in its row')]),
        '',
        '## The rows',
        '',
        headOf(shape),
        ruleOf(shape),
        ...rows.map((r) => line([r.key, plain(r.subject), ...shape.columns.map(([key]) => (r.lists[key]!.length === 0 ? NOTHING : r.lists[key]!.map(plain).join(BREAK)))])),
        '',
        REPORT_END,
        '',
    ].join('\n');
}

export interface ReadRow extends TableRow {
    /** Items that are not as Genie writes them, or give a result. They are counted and not repeated. */
    readonly left_out: number;
}

/** The cells of a line, still escaped; null: it is no row. */
function cellsOf(row: string): readonly string[] | null {
    if (!/^\|(?:(?:\\.|[^\\|])*\|)+$/.test(row)) return null;
    return [...row.slice(1).matchAll(/((?:\\.|[^\\|])*)\|/g)].map((m) => m[1]!.trim());
}

/**
 * The rows of a report's file; the caller has made sure that it is whole (report.ts `readReport`). Null: there is no table of
 * this review's in it. Anybody can have changed the file, so a cell is taken item by item, as `controlOf` takes a finding.
 */
export function rowsOf(review: string, text: string): readonly ReadRow[] | null {
    const shape = tableOf(review), lines = text.replace(/\r\n/g, '\n').split('\n');
    if (shape === null) return null;
    const head = lines.indexOf(headOf(shape));
    if (head < 0 || lines[head + 1] !== ruleOf(shape)) return null;
    const rows: ReadRow[] = [], end = lines.indexOf('', head);
    for (const written of lines.slice(head + 2, end < 0 ? undefined : end)) {
        const cells = cellsOf(written), [key = '', subject = ''] = cells ?? [];
        if (cells === null || cells.length !== shape.columns.length + 2 || !(ofCustomer(review) ? /^\d{1,3}$/ : /^CTRL-[A-Z0-9]+-\d+$/).test(key) || rows.some((r) => r.key === key)) return null;
        const about = itemOf(subject, !ofCustomer(review), LONGEST), lists: Record<string, string[]> = {};
        let left_out = about === null ? 1 : 0;
        for (const [i, [column]] of shape.columns.entries()) {
            const items = cells[i + 2] === NOTHING ? [] : cells[i + 2]!.split(BREAK).map((item) => itemOf(item, true, LONGEST));
            lists[column] = items.filter((item) => item !== null);
            left_out += items.length - lists[column].length;
        }
        rows.push({ key, subject: about ?? '', lists, left_out });
    }
    return rows;
}

/** Such a report as the page shows it: each row with its columns, and what changed since the last plan. */
export interface TableView {
    readonly review: TableReview;
    /** What it is and is not, and its columns: the host's, so an older page shows a newer report right. */
    readonly says: string;
    readonly columns: Shape['columns'];
    /** Each customer asks something else, so only plans are compared. */
    readonly compared: boolean;
    /** Titles of what was in the last one and is not in this one. */
    readonly gone: readonly string[];
    /** Rows of controls that this Genie does not have. */
    readonly others: number;
    readonly rows: readonly (ReadRow & { readonly change: 'new' | 'changed' | 'same' | null; readonly may_be_out_of_date: boolean })[];
}

/** `before`: the rows of the last one; null when there is none, or it cannot be read. */
export function tableView(report: ReportId, rows: readonly ReadRow[], before: readonly ReadRow[] | null, content: ComplianceContent, today: IsoDate): TableView {
    const customer = ofCustomer(report.review), last = before === null || customer ? null : partsOf(before), now = partsOf(rows);
    const { says, columns } = TABLES[report.review as TableReview], has = (id: string): boolean => content.controls.some((c) => c.id === id);
    return {
        review: report.review as TableReview, says, columns, compared: !customer,
        gone: last === null ? [] : content.controls.filter((c) => last.has(c.id) && !now.has(c.id)).map((c) => c.title),
        others: customer ? 0 : rows.filter((r) => !has(r.key)).length,
        rows: rows.flatMap((row) => {
            const c = content.controls.find((x) => x.id === row.key), was = last?.get(row.key);
            // A control that only the file knows is that file's word.
            if (!customer && c === undefined) return [];
            const change = last === null ? null : was === undefined ? 'new' as const : was === now.get(row.key) ? 'same' as const : 'changed' as const;
            return [{ ...row, subject: c?.title ?? row.subject, change, may_be_out_of_date: c !== undefined && c.volatile && c.recheck_by < today }];
        }),
    };
}
