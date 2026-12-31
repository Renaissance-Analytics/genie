import { COMPLIANCE_KINDS, type ComplianceContent, type ComplianceKind, type ComplianceRecord, type RecordId } from './types.js';

/**
 * THE COMPLIANCE GRAPH (Tynn #504), pure: derived from the records' own links, never written down beside them.
 * `linksOf` is the one place that knows which fields are links; the validator checks exactly those.
 */

export type LinkType = 'cites' | 'amends' | 'part_of' | 'supports' | 'uses' | 'about' | 'see';

export interface Link {
    readonly from: RecordId;
    readonly to: RecordId;
    readonly type: LinkType;
}

/** A link where it is written: its field, and the kinds of record it may go to. */
export interface WrittenLink extends Link {
    readonly path: string;
    readonly kinds: readonly ComplianceKind[];
}

export function linksOf(record: ComplianceRecord): readonly WrittenLink[] {
    const links: WrittenLink[] = [];
    const add = (type: LinkType, kinds: readonly ComplianceKind[], path: string, ids: readonly RecordId[] | undefined) =>
        ids?.forEach((to, i) => links.push({ from: record.id, to, type, kinds, path: `${path}[${i}]` }));

    if ('origin' in record) {
        if (record.origin === 'published') add('amends', ['sources'], 'amends', record.amends);
        return links;
    }
    add('cites', ['sources'], 'source_ids', record.source_ids);
    record.answers?.forEach((a, i) => {
        add('cites', ['sources'], `answers[${i}].source_ids`, a.source_ids);
        add('see', ['obligations', 'requirements', 'controls'], `answers[${i}].see`, a.see);
    });
    if ('plain' in record) add('cites', ['sources'], 'plain.source_ids', record.plain.source_ids);
    if ('deadlines' in record) record.deadlines.forEach((d, i) => add('cites', ['sources'], `deadlines[${i}].source_ids`, d.source_ids));
    if ('obligation_id' in record) links.push({ from: record.id, to: record.obligation_id, type: 'part_of', kinds: ['obligations'], path: 'obligation_id' });
    if ('requirement_ids' in record) add('supports', ['requirements'], 'requirement_ids', record.requirement_ids);
    if ('steps' in record) {
        record.steps.forEach((s, i) => {
            add('uses', ['obligations', 'requirements', 'controls', 'guides', 'forms'], `steps[${i}].refs`, s.refs);
            s.fills?.forEach((f, j) => links.push({ from: record.id, to: f.form_id, type: 'uses', kinds: ['forms'], path: `steps[${i}].fills[${j}].form_id` }));
        });
    }
    if ('about' in record) add('about', ['obligations', 'requirements', 'controls'], 'about', record.about);
    return links;
}

export interface ComplianceGraph {
    readonly records: ReadonlyMap<RecordId, ComplianceRecord>;
    /** Each link once, however many fields of a record write it. */
    readonly links: readonly Link[];
    from(id: RecordId): readonly Link[];
    to(id: RecordId): readonly Link[];
}

/** Of content the validator passes: a link that goes nowhere is its to report, and stays in here as written. */
export function complianceGraph(content: ComplianceContent): ComplianceGraph {
    const records = new Map<RecordId, ComplianceRecord>();
    const links = new Map<string, Link>();
    const from = new Map<RecordId, Link[]>();
    const to = new Map<RecordId, Link[]>();
    const put = (index: Map<RecordId, Link[]>, id: RecordId, link: Link) => {
        const list = index.get(id);
        if (list) list.push(link);
        else index.set(id, [link]);
    };
    for (const record of COMPLIANCE_KINDS.flatMap((kind): readonly ComplianceRecord[] => content[kind])) {
        records.set(record.id, record);
        for (const { from: a, to: b, type } of linksOf(record)) {
            const key = `${a} ${type} ${b}`;
            if (links.has(key)) continue;
            const link: Link = { from: a, to: b, type };
            links.set(key, link);
            put(from, a, link);
            put(to, b, link);
        }
    }
    return { records, links: [...links.values()], from: (id) => from.get(id) ?? [], to: (id) => to.get(id) ?? [] };
}
