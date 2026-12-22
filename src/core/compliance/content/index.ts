import type { ComplianceContent, ComplianceKind } from '../types.js';
import { OBLIGATIONS } from './obligations.js';
import { REQUIREMENTS } from './requirements.js';
import { SOURCES } from './sources.js';

export const SHIPPED_KINDS: readonly ComplianceKind[] = ['obligations', 'requirements', 'sources'];
export const SHIPPED: ComplianceContent = { obligations: OBLIGATIONS, requirements: REQUIREMENTS, controls: [], guides: [], forms: [], sources: SOURCES };

export function loadCompliance(content: ComplianceContent = SHIPPED, _expects: readonly ComplianceKind[] = SHIPPED_KINDS): ComplianceContent {
    return content;
}
