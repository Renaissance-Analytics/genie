import { COMPLIANCE_KINDS, type ComplianceContent, type ComplianceKind } from './types.js';

export type ProblemCode = 'empty' | 'id' | 'duplicate' | 'blank' | 'date' | 'recheck' | 'source' | 'link' | 'claim' | 'not-a-claim' | 'question' | 'field';

export interface Problem {
    readonly code: ProblemCode;
    readonly id: string;
    readonly path: string;
    readonly says: string;
}

export function validateCompliance(_content: ComplianceContent, _expects: readonly ComplianceKind[] = COMPLIANCE_KINDS): readonly Problem[] {
    return [];
}
