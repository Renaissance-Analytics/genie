import { COMPLIANCE_KINDS, type ComplianceContent, type ComplianceKind } from '../types.js';
import { validateCompliance } from '../validate.js';
import { CONTROLS } from './controls.js';
import { FORMS } from './forms.js';
import { GUIDES } from './guides.js';
import { OBLIGATIONS } from './obligations.js';
import { REQUIREMENTS } from './requirements.js';
import { SOURCES } from './sources.js';

/** THE COMPLIANCE CONTENT GENIE SHIPS (Tynn #505, #506, #507): every kind of record. */
export const SHIPPED_KINDS: readonly ComplianceKind[] = COMPLIANCE_KINDS;

export const SHIPPED: ComplianceContent = { obligations: OBLIGATIONS, requirements: REQUIREMENTS, controls: CONTROLS, guides: GUIDES, forms: FORMS, sources: SOURCES };

/** The way in for whoever shows the content: checked as it is loaded, and with a problem in it nothing is shown. */
export function loadCompliance(content: ComplianceContent = SHIPPED, expects: readonly ComplianceKind[] = SHIPPED_KINDS): ComplianceContent {
    const problems = validateCompliance(content, expects);
    if (problems.length > 0) throw new Error(`The compliance content cannot be shown: ${problems.map((p) => `${p.id} ${p.path}: ${p.says}`.trim()).join('; ')}`);
    return content;
}
