import type { ComplianceContent, ComplianceRecord, RecordId } from './types.js';

export type LinkType = 'cites' | 'part_of' | 'supports' | 'uses' | 'about';

export interface Link {
    readonly from: RecordId;
    readonly to: RecordId;
    readonly type: LinkType;
}

export interface ComplianceGraph {
    readonly records: ReadonlyMap<RecordId, ComplianceRecord>;
    readonly links: readonly Link[];
    from(id: RecordId): readonly Link[];
    to(id: RecordId): readonly Link[];
}

export function complianceGraph(_content: ComplianceContent): ComplianceGraph {
    return { records: new Map(), links: [], from: () => [], to: () => [] };
}
