import type { ComplianceContent, ComplianceKind } from '../types.js';
import { validateCompliance } from '../validate.js';
import { CONTROLS } from './controls.js';
import { OBLIGATIONS } from './obligations.js';
import { REQUIREMENTS } from './requirements.js';
import { SOURCES } from './sources.js';

/** THE COMPLIANCE CONTENT GENIE SHIPS (Tynn #505, #506). Guides and forms come with their own Slices, and are then named here. */
export const SHIPPED_KINDS: readonly ComplianceKind[] = ['obligations', 'requirements', 'controls', 'sources'];

export const SHIPPED: ComplianceContent = { obligations: OBLIGATIONS, requirements: REQUIREMENTS, controls: CONTROLS, guides: [], forms: [], sources: SOURCES };

/** The way in for whoever shows the content: checked as it is loaded, and with a problem in it nothing is shown. */
export function loadCompliance(content: ComplianceContent = SHIPPED, expects: readonly ComplianceKind[] = SHIPPED_KINDS): ComplianceContent {
    const problems = validateCompliance(content, expects);
    if (problems.length > 0) throw new Error(`The compliance content cannot be shown: ${problems.map((p) => `${p.id} ${p.path}: ${p.says}`.trim()).join('; ')}`);
    return content;
}
