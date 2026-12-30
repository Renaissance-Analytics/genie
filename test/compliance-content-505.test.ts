import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadCompliance, SHIPPED, SHIPPED_KINDS } from '../src/core/compliance/content/index.js';
import { complianceGraph } from '../src/core/compliance/graph.js';
import { COMPLIANCE_KINDS, type ComplianceContent, type ObligationId, type RequirementId } from '../src/core/compliance/types.js';
import { validateCompliance } from '../src/core/compliance/validate.js';

/**
 * THE OBLIGATIONS AND REQUIREMENTS GENIE SHIPS (Tynn #505). The raw material was checked twice against law and standards
 * and corrected; each correction has a test here that asserts its key fact, so an edit cannot bring the old text back.
 */

const obligation = (id: ObligationId) => {
    const found = SHIPPED.obligations.find((o) => o.id === id);
    expect(found, id).toBeDefined();
    return found!;
};
const requirement = (id: RequirementId) => {
    const found = SHIPPED.requirements.find((r) => r.id === id);
    expect(found, id).toBeDefined();
    return found!;
};
const said = (record: object) => JSON.stringify(record);
/** The clocks of an obligation that `who` has and that are told to `notify`. */
const clocks = (id: ObligationId, who: RegExp, notify: RegExp) => obligation(id).deadlines.filter((d) => who.test(d.who) && notify.test(d.notify));

describe('what ships', () => {
    it('is the code and these content files, nothing else', () => {
        expect(readdirSync('src/core/compliance', { recursive: true }).map((f) => String(f).replaceAll('\\', '/')).sort()).toEqual([
            'agent-answers.ts', 'ask.ts', 'claims.ts', 'consent.ts', 'content', 'content/NOTICE', 'content/controls.ts', 'content/forms.ts', 'content/guides.ts', 'content/index.ts', 'content/notices.ts', 'content/obligations.ts', 'content/requirements.ts', 'content/sources.ts', 'evidence-plan.ts', 'forms.ts', 'gap-review.ts', 'graph.ts', 'plans.ts', 'profile.ts', 'questionnaire.ts', 'report-check.ts', 'report-view.ts', 'report.ts', 'review-rules.ts', 'review-steps.ts', 'runs.ts', 'scope.ts', 'tables.ts', 'types.ts', 'validate.ts', 'which-apply.ts',
        ]);
    });

    it('is every kind of record, with no problem in them', () => {
        expect(SHIPPED_KINDS).toEqual(['obligations', 'requirements', 'controls', 'guides', 'forms', 'sources']);
        expect(validateCompliance(SHIPPED, SHIPPED_KINDS)).toEqual([]);
        expect(COMPLIANCE_KINDS.filter((kind) => SHIPPED[kind].length > 0)).toEqual(SHIPPED_KINDS);
    });

    it('declares no sentence as "no claim": a new one is added here, where a reviewer reads its reason', () => {
        const declared = COMPLIANCE_KINDS.flatMap((kind) => SHIPPED[kind].flatMap((r) => (r.not_claims ?? []).map((n) => `${r.id} ${n.because}: ${n.sentence}`)));
        expect(SHIPPED.obligations.length).toBeGreaterThan(0);
        expect(declared).toEqual([]);
    });

    it('leaves nothing hanging: each obligation has a requirement, each source is cited', () => {
        const graph = complianceGraph(SHIPPED);
        expect(SHIPPED.obligations.length).toBeGreaterThan(0);
        expect(SHIPPED.obligations.filter((o) => !graph.to(o.id).some((l) => l.type === 'part_of')).map((o) => o.id)).toEqual([]);
        expect(SHIPPED.sources.filter((s) => !graph.to(s.id).some((l) => l.type === 'cites')).map((s) => s.id)).toEqual([]);
    });

    it('says how a source fell short when it was not read itself', () => {
        const published = SHIPPED.sources.filter((s) => s.origin === 'published');
        expect(published.length).toBeGreaterThan(0);
        expect(published.filter((s) => s.read === 'secondary' && !s.limits).map((s) => s.id)).toEqual([]);
    });
});

describe('the plain words behind the ? (Tynn #1658)', () => {
    const plain = () => SHIPPED.obligations.map((o) => ({ id: o.id, ...o.plain }));

    it('every obligation says what it is, what kind of thing, why you might need it, and when you can leave it', () => {
        expect(plain().length).toBeGreaterThan(20);
        expect(plain().filter((p) => ![p.what, p.kind, p.why, p.leave].every((t) => /^["A-Z].*[.]$/s.test(t))).map((p) => p.id)).toEqual([]);
    });

    it('in words of everyday: no name of the trade, and short enough to read there', () => {
        const trade = /\b(?:attestation|trust services|statement of applicability|annex|ePHI|PHI|CUI|FCI|covered entit|business associate|controllers?|processors?|cardholder|merchant|acquirer|POA&M|SBOM|assessor|entity)\b/i;
        expect(plain().flatMap((p) => [p.what, p.kind, p.why, p.leave].filter((t) => trade.test(t)).map((t) => `${p.id}: ${t}`))).toEqual([]);
        expect(plain().filter((p) => p.what.length > 200 || p.kind.length > 130 || p.why.length > 420 || p.leave.length > 330).map((p) => p.id)).toEqual([]);
    });

    it.each([
        ['OBL-SOC2', /Type 2.*over a period/s], ['OBL-GDPR', /20 million euros or 4%/], ['OBL-NIS2', /24 hours.*10 million euros or 2%/s], ['OBL-EU-CRA', /11 September 2026.*11 December 2027.*15 million euros or 2[.]5%/s],
        ['OBL-EU-DATA-ACT', /12 January 2027/], ['OBL-CA-BREACH', /within 30 days/], ['OBL-US-BANK-SERVICE', /36 hours/], ['OBL-SEC-REG-SP', /72 hours/], ['OBL-CIS-CONTROLS', /56 steps/], ['OBL-FTC-SAFEGUARDS', /fewer than 5,000/],
    ] as const)('%s keeps its fact', (id, fact) => {
        const { what, kind, why, leave } = obligation(id).plain;
        expect([what, kind, why, leave].join(' ')).toMatch(fact);
    });
});

describe('loading', () => {
    it('gives the shipped content', () => {
        expect(loadCompliance()).toBe(SHIPPED);
        expect(loadCompliance().obligations.length).toBeGreaterThan(0);
    });

    it('refuses content with a problem, and says which record and field', () => {
        const broken: ComplianceContent = { obligations: [], requirements: [], controls: [], guides: [], forms: [], sources: [{ id: 'SRC-X', title: 'X', as_of: '2026-12-22', volatile: false, origin: 'genie', basis: ' ' }] };
        expect(() => loadCompliance(broken, ['sources'])).toThrow(/SRC-X basis/);
        expect(() => loadCompliance({ ...broken, sources: [] }, ['sources'])).toThrow(/sources/);
    });
});

describe('every notification clock is in the records', () => {
    // [obligation, who has the clock, whom they tell, by when]
    it.each<[ObligationId, RegExp, RegExp, RegExp]>([
        ['OBL-GDPR', /^controller/i, /supervisory authority/i, /without undue delay.*where feasible.*72 hours.*reasons/i],
        ['OBL-GDPR', /^controller with no.*establishment/i, /every.*authority/i, /72 hours/],
        ['OBL-GDPR', /^controller/i, /the people/i, /without undue delay/i],
        ['OBL-GDPR', /^processor/i, /controller/i, /without undue delay.*no number of hours/i],
        ['OBL-HIPAA', /business associate/i, /covered entity/i, /60 calendar days/],
        ['OBL-HIPAA', /business associate/i, /covered entity/i, /contract/i],
        ['OBL-HIPAA', /covered entity/i, /the people/i, /60 calendar days/],
        ['OBL-HIPAA', /covered entity/i, /Secretary|HHS/, /500/],
        ['OBL-HIPAA', /covered entity/i, /media/i, /60 calendar days/],
        ['OBL-CA-BREACH', /owns or licenses/i, /residents/i, /30 calendar days/],
        ['OBL-CA-BREACH', /500/, /Attorney General/, /15 calendar days/],
        ['OBL-CA-BREACH', /does not own/i, /owner/i, /immediately/i],
        ['OBL-FTC-SAFEGUARDS', /financial institution/i, /Federal Trade Commission/, /30 days/],
        ['OBL-FTC-HBNR', /^vendor/i, /the people/i, /60 calendar days/],
        ['OBL-FTC-HBNR', /^vendor/i, /Federal Trade Commission/, /same time.*500/i],
        ['OBL-FTC-HBNR', /^vendor/i, /media/i, /60 calendar days/],
        ['OBL-FTC-HBNR', /third party service provider/i, /customer/i, /60 calendar days/],
        ['OBL-US-BANK-SERVICE', /service provider/i, /bank/i, /as soon as possible/i],
        ['OBL-US-BANK-SERVICE', /^the bank/i, /regulator/i, /36 hours/],
        ['OBL-SEC-REG-SP', /service provider/i, /institution/i, /72 hours/],
        ['OBL-SEC-REG-SP', /institution/i, /the people/i, /30 days/],
        ['OBL-CMMC', /contractor/i, /Department of Defense/, /72 hours/],
        ['OBL-NIS2', /entity/i, /CSIRT/, /early warning.*24 hours/i],
        ['OBL-NIS2', /entity/i, /CSIRT/, /72 hours/],
        ['OBL-NIS2', /entity/i, /CSIRT/, /final report.*one month/i],
        ['OBL-NIS2', /trust services/i, /CSIRT/, /incident notification.*24 hours/i],
        ['OBL-NIS2', /entity/i, /recipients/i, /without undue delay/i],
        ['OBL-DORA', /financial entity/i, /competent authority/i, /4 hours.*24 hours/],
        ['OBL-DORA', /financial entity/i, /competent authority/i, /72 hours/],
        ['OBL-DORA', /financial entity/i, /competent authority/i, /one month/i],
        ['OBL-DORA', /classifies it later/i, /competent authority/i, /^(?!.*24 hours).*4 hours of classifying/],
        ['OBL-DORA', /supplier/i, /financial entity/i, /contract/i],
        ['OBL-EU-CRA', /manufacturer/i, /CSIRT.*ENISA/, /24 hours/],
        ['OBL-EU-CRA', /manufacturer/i, /CSIRT.*ENISA/, /72 hours/],
        ['OBL-EU-CRA', /manufacturer/i, /CSIRT.*ENISA/, /final report within 14 days/i],
        ['OBL-EU-CRA', /manufacturer/i, /CSIRT.*ENISA/, /final report within one month/i],
        ['OBL-EU-DATA-ACT', /provider/i, /customer/i, /14 working days.*seven months/],
    ])('%s: %s tells %s', (id, who, notify, within) => {
        expect(clocks(id, who, notify).some((d) => within.test(d.within)), said(clocks(id, who, notify))).toBe(true);
    });

    it('an obligation with no clock is one of these, and no law among them is in force', () => {
        expect(SHIPPED.obligations.filter((o) => o.deadlines.length === 0).map((o) => o.id).sort()).toEqual([
            'OBL-CIRCIA', 'OBL-CIS-CONTROLS', 'OBL-FEDRAMP', 'OBL-HITRUST', 'OBL-ISO-CLOUD', 'OBL-ISO27001', 'OBL-ISO27701', 'OBL-ISO42001', 'OBL-NIST-CSF', 'OBL-NIST-SSDF', 'OBL-OWASP-ASVS', 'OBL-PCI-DSS', 'OBL-SOC2',
        ]);
        expect(said(obligation('OBL-CIRCIA'))).toMatch(/final rule/i);
        expect(obligation('OBL-CIRCIA').questions.some((q) => /final rule.*effect/i.test(q.ask))).toBe(true);
    });
});

describe('law, corrected', () => {
    it('GDPR applies by establishment OR by offering or monitoring, as one question', () => {
        const [question, ...more] = obligation('OBL-GDPR').questions;
        expect(more).toEqual([]);
        expect(question!.ask).toMatch(/establishment.* or .*(offer|monitor)/i);
        expect(obligation('OBL-GDPR').applies_to).toMatch(/wherever the people are/i);
    });

    it('GDPR prior consultation is a must, a processor has no 72 hours, and records are Article 30', () => {
        expect(requirement('REQ-GDPR-DPIA').summary).toMatch(/must consult/i);
        expect(requirement('REQ-GDPR-BREACH').summary).toMatch(/processor.*no 72 hour/i);
        expect(said(requirement('REQ-GDPR-RECORDS'))).toMatch(/Article 30.*processor/);
        expect(said(obligation('OBL-GDPR').deadlines)).toMatch(/one month.*two further months/i);
    });

    it('GDPR records: the relief is for under 250 today, and for under 1,000 once the adopted change is in force', () => {
        const { summary, source_ids } = requirement('REQ-GDPR-RECORDS');
        expect(summary).toMatch(/under 250 employees.*not hold for regular/i);
        expect(summary).toMatch(/adopted in December 2026.*under 1,000.*high risk.*data protection officer/i);
        expect(source_ids).toEqual(expect.arrayContaining(['SRC-GDPR', 'SRC-EU-SMALL-MIDCAP', 'SRC-EU-SMALL-MIDCAP-STATUS']));
    });

    it('a pending change is said as pending, beside what holds today', () => {
        expect(requirement('REQ-HIPAA-ADDRESSABLE').summary).toMatch(/proposal.*end/i);
        expect(requirement('REQ-HIPAA-CONTRACTS').summary).toMatch(/18 January 2028.*proposal.*24 hours/i);
        expect(requirement('REQ-GDPR-BREACH').summary).toMatch(/proposal/i);
        expect(requirement('REQ-DATA-ACT-SWITCH').summary).toMatch(/proposal/i);
        expect(requirement('REQ-SOC2-CRITERIA').summary).toMatch(/draft/i);
        expect(obligation('OBL-NIS2').answers!.map((a) => a.answer).join(' ')).toMatch(/proposal.*small DNS/i);
        expect(obligation('OBL-DORA').answers!.map((a) => a.answer).join(' ')).toMatch(/Article 19/);
    });

    it('GDPR transfers name the usual routes, and 96 hours is a proposal', () => {
        expect(requirement('REQ-GDPR-TRANSFERS').summary).toMatch(/Data Privacy Framework.*standard contractual clauses/i);
        const answer = obligation('OBL-GDPR').answers!.find((a) => /96 hours/.test(a.ask));
        expect(answer?.answer).toMatch(/^No.*proposal.*72 hours/i);
    });

    it('CCPA: the revenue amount has its dates, and people can sue over a breach', () => {
        const scope = said(requirement('REQ-CCPA-SCOPE'));
        expect(scope).toMatch(/\$26,625,000 until 31 December 2026/);
        expect(scope).toMatch(/\$28,488,750 from 1 January 2027/);
        expect(scope).toMatch(/more than/i);
        expect(said(requirement('REQ-CCPA-BREACH-SUIT'))).toMatch(/\$107.*\$799.*\$114.*\$855/);
    });

    it('CCPA: request times, risk assessments, audits and automated decisions', () => {
        expect(said(obligation('OBL-CCPA').deadlines)).toMatch(/10 business days.*45 calendar days.*90.*15 business days/);
        expect(requirement('REQ-CCPA-RISK').summary).toMatch(/31 December 2027.*three years.*45 calendar days.*five years/i);
        expect(requirement('REQ-CCPA-AUDIT').summary).toMatch(/1 April 2028.*2029.*2030/);
        expect(requirement('REQ-CCPA-ADMT').summary).toMatch(/1 January 2027/);
        expect(requirement('REQ-CCPA-RIGHTS').summary).toMatch(/24 months/);
    });

    it('CCPA: a risk assessment is kept as long as the processing goes on, and automated means no human reviewer', () => {
        expect(requirement('REQ-CCPA-RISK').summary).toMatch(/as long as the processing goes on.*at least five years/i);
        expect(requirement('REQ-CCPA-ADMT').summary).toMatch(/nobody who understands its output and can change the decision/i);
        expect(requirement('REQ-CCPA-RIGHTS').summary).toMatch(/1 January 2027 deletion also covers/i);
    });

    it('HIPAA: any security incident is reported, discovery is wider than knowing, and an agent starts the customer\'s clock', () => {
        const summary = requirement('REQ-HIPAA-BREACH').summary;
        expect(summary).toMatch(/any security incident/i);
        expect(summary).toMatch(/attempt/i);
        expect(summary).toMatch(/reasonable diligence/i);
        expect(summary).toMatch(/agent/i);
        expect(requirement('REQ-HIPAA-ADDRESSABLE').summary).toMatch(/not optional/i);
    });

    it('HIPAA: the Security Rule change is a proposal, the access change is final with its dates', () => {
        const hipaa = obligation('OBL-HIPAA');
        expect(hipaa.answers!.find((a) => /Security Rule/.test(a.ask))?.answer).toMatch(/proposal.*July 2027/i);
        expect(requirement('REQ-HIPAA-ACCESS').summary).toMatch(/30 days.*15 calendar days.*19 July 2027/i);
    });

    it('a bank\'s vendor has a duty of its own, from the rule and not only from the contract', () => {
        const bank = obligation('OBL-US-BANK-SERVICE');
        expect(bank.nature).toBe('law');
        expect(said(bank.deadlines)).toMatch(/four or more hours/);
        expect(requirement('REQ-BANK-NOTICE').locator).toMatch(/12 CFR 53\.4.*225\.303.*304\.24/);
        expect(requirement('REQ-REGSP-VENDOR').summary).toMatch(/72 hours/);
    });

    it('the FTC health rule covers a vendor\'s vendor', () => {
        expect(obligation('OBL-FTC-HBNR').applies_to).toMatch(/third party service provider/i);
    });

    it('FedRAMP: no new Rev5 after 11 June 2027, and a sponsor is not a condition everywhere', () => {
        expect(requirement('REQ-FEDRAMP-PATH').summary).toMatch(/Rev5.*11 June 2027/);
        expect(requirement('REQ-FEDRAMP-PATH').summary).toMatch(/sponsor.*depends|depends.*sponsor/i);
    });

    it('CMMC: what is behind its ? says that the assessments by outside assessors are paused, before anybody pays for one', () => {
        const { why, source_ids } = obligation('OBL-CMMC').plain;
        expect(why).toMatch(/Phase 2, the assessments by outside assessors, was paused in July 2026/);
        expect(why).toMatch(/before you pay for one/);
        expect(why).toMatch(/subcontractors/);
        expect(source_ids).toContain('SRC-CMMC-PAUSE');
    });

    it('CMMC: Phase 2 is paused, the duties are not, and the revision is Rev. 2', () => {
        const cmmc = said(obligation('OBL-CMMC'));
        expect(cmmc).toMatch(/paused/i);
        expect(requirement('REQ-CMMC-SAFEGUARD').summary).toMatch(/252\.204-7012.*still/i);
        expect(requirement('REQ-CMMC-REVISION').summary).toMatch(/Rev\. 2.*Rev\. 3/);
    });

    it('NIS2 names SaaS, its size floor, its thresholds and its registry', () => {
        expect(obligation('OBL-NIS2').applies_to).toMatch(/SaaS.*medium-sized/i);
        expect(requirement('REQ-NIS2-SIGNIFICANT').summary).toMatch(/30 minutes/);
        expect(requirement('REQ-NIS2-REGISTRY').summary).toMatch(/main establishment/i);
    });

    it('the EU Data Act gives SaaS customers a right to switch', () => {
        const act = said(obligation('OBL-EU-DATA-ACT'));
        expect(act).toMatch(/SaaS/);
        expect(act).toMatch(/12 September 2025/);
        expect(said(requirement('REQ-DATA-ACT-SWITCH'))).toMatch(/two months.*30 calendar days/i);
        expect(requirement('REQ-DATA-ACT-CHARGES').summary).toMatch(/12 January 2027/);
        expect(said(requirement('REQ-DATA-ACT-CHARGES'))).toMatch(/custom-built/i);
    });

    it('the Cyber Resilience Act reporting already applies, also to products sold before', () => {
        expect(requirement('REQ-CRA-REPORT').summary).toMatch(/11 September 2026.*already on the market/i);
    });
});

describe('standards, corrected', () => {
    it('PCI has the four self-assessment routes, and SAQ A-EP is one of them', () => {
        expect(requirement('REQ-PCI-SAQ-A').summary).toMatch(/no part of the payment page.*your site/i);
        expect(requirement('REQ-PCI-SAQ-A-EP').summary).toMatch(/never receives.*card data.*affect/i);
        expect(said(requirement('REQ-PCI-SAQ-A-EP'))).toContain('SAQ A-EP');
        expect(requirement('REQ-PCI-SAQ-D-SP').summary).toMatch(/only.*SAQ D for Service Providers/i);
        expect(requirement('REQ-PCI-RAW-CARD').summary).toMatch(/SAQ D.*Report on Compliance/);
    });

    it('PCI: a script check for embedded forms, and not for redirects', () => {
        expect(requirement('REQ-PCI-SAQ-A').summary).toMatch(/6\.4\.3 and 11\.6\.1.*confirmation.*not.*redirect/i);
    });

    it('PCI: verification codes are never kept by anybody, also for subscriptions', () => {
        const rule = requirement('REQ-PCI-CVV');
        expect(rule.locator).toMatch(/3\.3\.1\.2/);
        expect(rule.summary).toMatch(/nobody.*encrypted.*recurring/i);
        expect(rule.summary).not.toMatch(/merchant/i);
    });

    it('PCI: outside scans every three months, and what has been in force since March 2025', () => {
        expect(said(requirement('REQ-PCI-ASV'))).toMatch(/11\.3\.2.*three months/);
        expect(requirement('REQ-PCI-IN-FORCE').summary).toMatch(/51.*31 March 2025/);
        expect(said(obligation('OBL-PCI-DSS'))).toMatch(/v4\.0\.1/);
        expect(obligation('OBL-PCI-DSS').volatile).toBe(true);
    });

    it('ISO 27001: a 2013 certificate ended on 31 October 2025', () => {
        const answer = obligation('OBL-ISO27001').answers!.find((a) => /2013/.test(a.ask));
        expect(answer?.answer).toMatch(/^No.*31 October 2025/);
        expect(requirement('REQ-ISO27001-SOA').summary).toMatch(/not a list of products/i);
    });

    it('ISO 27701 stands alone, and its certificates are in transition', () => {
        expect(said(obligation('OBL-ISO27701'))).toMatch(/31 October 2027.*31 October 2028/);
        expect(obligation('OBL-ISO27701').summary).toMatch(/on its own/i);
    });

    it('SOC 2 is a report, for few readers, over a period long enough', () => {
        const soc2 = obligation('OBL-SOC2');
        expect(soc2.nature).toBe('attestation');
        expect(soc2.answers!.find((a) => /certification/i.test(a.ask))?.answer).toMatch(/^SOC 2 is a report by an auditor, and not a certification\..*attestation report/i);
        expect(soc2.answers!.find((a) => /publish/i.test(a.ask))?.answer).toMatch(/restricted.*SOC 3/i);
        expect(requirement('REQ-SOC2-PERIOD').summary).toMatch(/two months/);
        expect(requirement('REQ-SOC2-PERIOD').source_ids).toEqual(['SRC-SOC2-GUIDE']);
        expect(said(soc2)).toMatch(/2027/);
    });

    it('HITRUST: 90 days in use, 90 days of testing, an interim for r2, and carve-outs only below r2', () => {
        expect(requirement('REQ-HITRUST-TIMING').summary).toMatch(/90 days.*90 days.*r2.*one-year/i);
        expect(requirement('REQ-HITRUST-SUPPLIERS').summary).toMatch(/e1 and i1.*r2/);
        expect(said(obligation('OBL-HITRUST'))).toMatch(/44.*43/);
    });

    it('NIST issues no certificate for its framework, and federal agencies must use it', () => {
        const csf = obligation('OBL-NIST-CSF');
        expect(csf.nature).toBe('voluntary');
        expect(said(csf)).toMatch(/federal agencies/i);
        expect(csf.answers!.find((a) => /certif/i.test(a.ask))?.answer).toMatch(/^No/);
    });

    it('the frameworks cite the documents that have the facts, not a page about them', () => {
        const url = (id: string) => { const s = SHIPPED.sources.find((x) => x.id === id); return s?.origin === 'published' ? s.url : ''; };
        expect(url('SRC-NIST-SSDF')).toMatch(/NIST\.SP\.800-218\.pdf$/);
        expect(url('SRC-NIST-CSF')).toMatch(/NIST\.CSWP\.29\.pdf$/);
        expect(url('SRC-ASVS')).toMatch(/OWASP\/ASVS\/blob\/v5\.0\.0\//);
        expect(requirement('REQ-NIST-SSDF-PRACTICES').locator).toMatch(/PO, PS, PW and RV/);
        expect(requirement('REQ-OWASP-ASVS-LEVEL').summary).toMatch(/level 1 is the start.*level 2.*most applications.*level 3/i);
        expect(obligation('OBL-CIS-CONTROLS').summary).toMatch(/153.*56 in IG1.*74 more in IG2/);
    });

    it('OWASP Top 10 is for awareness; ASVS is what can be checked', () => {
        expect(obligation('OBL-OWASP-ASVS').answers!.find((a) => /Top 10/.test(a.ask))?.answer).toMatch(/ASVS/);
    });
});

describe('what changes says when to look again', () => {
    it.each<ObligationId>(['OBL-CCPA', 'OBL-CIRCIA', 'OBL-CMMC', 'OBL-DORA', 'OBL-EU-DATA-ACT', 'OBL-FEDRAMP', 'OBL-GDPR', 'OBL-HIPAA', 'OBL-HITRUST', 'OBL-ISO27701', 'OBL-NIS2', 'OBL-NIST-SSDF', 'OBL-PCI-DSS', 'OBL-SOC2'])('%s', (id) => {
        const record = obligation(id);
        expect(record.volatile).toBe(true);
        expect(record.recheck_by! > record.as_of).toBe(true);
    });

    it.each<RequirementId>([
        'REQ-GDPR-RECORDS', 'REQ-GDPR-RIGHTS', 'REQ-GDPR-DPIA', 'REQ-GDPR-BREACH', 'REQ-NIS2-MEASURES', 'REQ-NIS2-SIGNIFICANT', 'REQ-NIS2-REGISTRY', 'REQ-DATA-ACT-SWITCH', 'REQ-DATA-ACT-CHARGES',
        'REQ-HIPAA-SAFEGUARDS', 'REQ-HIPAA-ADDRESSABLE', 'REQ-HIPAA-CONTRACTS', 'REQ-HIPAA-BREACH', 'REQ-HIPAA-ACCESS', 'REQ-SOC2-CRITERIA', 'REQ-SOC2-DESCRIPTION', 'REQ-NIST-SSDF-PRACTICES', 'REQ-CMMC-REVISION', 'REQ-CCPA-RIGHTS',
        'REQ-PCI-SCOPE', 'REQ-PCI-SAQ-A', 'REQ-PCI-SAQ-A-EP', 'REQ-PCI-SAQ-D-SP', 'REQ-PCI-RAW-CARD', 'REQ-PCI-CVV', 'REQ-PCI-ASV',
    ])('%s', (id) => {
        expect(requirement(id).volatile).toBe(true);
    });

    it('the adopted change to the GDPR is looked at again within weeks', () => {
        for (const record of [requirement('REQ-GDPR-RECORDS'), obligation('OBL-GDPR')]) expect(record.recheck_by! <= '2027-01-31', record.id).toBe(true);
    });

    it('a requirement that stays while its obligation changes is one of these, with its reason: a new one is added here', () => {
        expect(SHIPPED.requirements.filter((r) => r.steady !== undefined).map((r) => r.id).sort()).toEqual([
            'REQ-CCPA-SERVICE-PROVIDER', 'REQ-DORA-CONTRACT', 'REQ-DORA-REGISTER', 'REQ-GDPR-BASIS', 'REQ-GDPR-PROCESSOR', 'REQ-GDPR-SECURITY', 'REQ-PCI-IN-FORCE', 'REQ-SOC2-PERIOD',
        ]);
    });

    it('a source that would change a law names that law', () => {
        const amends = (id: string) => { const s = SHIPPED.sources.find((x) => x.id === id); return s?.origin === 'published' ? s.amends : undefined; };
        expect(amends('SRC-EU-SMALL-MIDCAP')).toEqual(['SRC-GDPR']);
        expect(amends('SRC-EU-OMNIBUS')).toEqual(['SRC-GDPR', 'SRC-NIS2', 'SRC-DORA', 'SRC-DATA-ACT']);
        expect(amends('SRC-NIS2-PROPOSAL')).toEqual(['SRC-NIS2']);
        expect(amends('SRC-HIPAA-PROPOSAL')).toEqual(['SRC-HIPAA-RULES', 'SRC-HIPAA-WHO']);
        expect(amends('SRC-HIPAA-ACCESS')).toEqual(['SRC-HIPAA-RULES', 'SRC-HIPAA-WHO']);
    });

    it('a record that cites something volatile is volatile itself', () => {
        const volatile = new Set<string>(SHIPPED.sources.filter((s) => s.volatile).map((s) => s.id));
        expect(volatile.size).toBeGreaterThan(0);
        const quiet = [...SHIPPED.obligations, ...SHIPPED.requirements].filter((r) => !r.volatile && [...r.source_ids, ...(r.answers ?? []).flatMap((a) => a.source_ids)].some((s) => volatile.has(s)));
        expect(quiet.map((r) => r.id)).toEqual([]);
    });
});
