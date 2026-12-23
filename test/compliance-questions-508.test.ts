import { describe, expect, it } from 'vitest';
import { askCompliance, type FoundAnswer } from '../src/core/compliance/ask.js';
import { SHIPPED } from '../src/core/compliance/content/index.js';
import { linksOf } from '../src/core/compliance/graph.js';
import { COMPLIANCE_KINDS, type ComplianceContent, type RecordId } from '../src/core/compliance/types.js';
import { validateCompliance } from '../src/core/compliance/validate.js';

/**
 * THE EIGHT QUESTIONS (Tynn #508). The raw material came with eight questions whose short answer is mostly given wrong,
 * and asked for more than a keyword match: the distinctions, and how far the evidence goes. What is expected here was
 * written from the checked facts and not from the records' own words: `asked` is the question as it came, `reworded` is
 * how a founder would put it, and neither is the wording a record has.
 */

const TODAY = '2026-12-23';
const ask = (question: string, content: ComplianceContent = SHIPPED, today = TODAY) => askCompliance(content, question, today);
const records = new Map(COMPLIANCE_KINDS.flatMap((kind) => SHIPPED[kind].map((r) => [r.id as RecordId, r] as const)));

/** Two questions get this answer, "Is SOC 2 a certification?" and "Is a SOC 2 certification a report?": a no at its start is wrong for one of them. */
const SOC2_STARTS = /^SOC 2 is a report by an auditor, and not a certification\./;

interface Expected {
    readonly asked: string;
    readonly reworded: string;
    /** The record that holds the answer. */
    readonly on: RecordId;
    readonly answer: readonly RegExp[];
    /** Where the distinctions are, and what each must say there. */
    readonly distinctions: readonly (readonly [RecordId, RegExp])[];
    readonly sources: readonly RecordId[];
    readonly limits: RegExp;
}

const EIGHT: readonly Expected[] = [
    {
        asked: 'Is SOC 2 a certification?',
        reworded: 'Can we tell customers that we are SOC 2 certified?',
        on: 'OBL-SOC2',
        answer: [SOC2_STARTS, /attestation report/i, /CPA firm/, /nobody issues a certificate/i],
        distinctions: [['REQ-SOC2-DESCRIPTION', /report is about that description/i], ['REQ-SOC2-PERIOD', /period/i], ['OBL-ISO27001', /certif/i]],
        sources: ['SRC-SOC2-GUIDE'],
        limits: /drafts for 2027.*not read/i,
    },
    {
        asked: 'Is HITRUST legally required by HIPAA?',
        reworded: 'Do we need HITRUST to satisfy HIPAA?',
        on: 'OBL-HITRUST',
        answer: [/^No\b/, /private scheme/i, /do not name HITRUST/, /risk analysis/i, /evaluation/i, /customer can still ask/i],
        distinctions: [['OBL-HIPAA', /covered entities/i], ['REQ-HIPAA-SAFEGUARDS', /risk/i], ['REQ-HITRUST-LEVEL', /customer/i]],
        sources: ['SRC-HIPAA-RULES', 'SRC-HIPAA-WHO', 'SRC-HITRUST-LEVELS'],
        limits: /Parts 160 and 164.*not every other/i,
    },
    {
        asked: 'Does encrypted cloud PHI remove BA status?',
        reworded: 'If we cannot read the health data because it is encrypted in the cloud, are we still a business associate?',
        on: 'OBL-HIPAA',
        answer: [/^Encryption does not take the status/i, /maintains/i, /no exception/i, /contract/i, /only transmits/i],
        distinctions: [['REQ-HIPAA-CONTRACTS', /subcontractor/i], ['REQ-HIPAA-BREACH', /breach/i]],
        sources: ['SRC-HIPAA-WHO', 'SRC-HIPAA-RULES'],
        limits: /how we read.*could not be opened/i,
    },
    {
        asked: 'Does using a payment processor remove all PCI obligations?',
        reworded: 'Our checkout is hosted by a payment provider. Are we exempt from PCI?',
        on: 'OBL-PCI-DSS',
        answer: [/^No\b/, /much less to show/i, /can still affect it/i, /other merchants/i],
        distinctions: [['REQ-PCI-SAQ-A', /scripts/i], ['REQ-PCI-SAQ-A-EP', /much more than SAQ A/i], ['REQ-PCI-SAQ-D-SP', /not for you/i], ['REQ-PCI-ASV', /Approved Scanning Vendor/]],
        sources: ['SRC-PCI-SAQ-A', 'SRC-PCI-SAQ-A-OR-EP', 'SRC-PCI-1578'],
        limits: /were not read.*bank/i,
    },
    {
        asked: 'Is annual penetration testing universal?',
        reworded: 'Must every company do a pen test each year?',
        on: 'CTRL-APP-04',
        answer: [/^Not everybody\b/, /Safeguards Rule.*continuous monitoring/i, /5,000/, /SAQ A-EP/, /contract/i],
        distinctions: [['OBL-FTC-SAFEGUARDS', /\w/], ['REQ-PCI-SAQ-A-EP', /payment page/i]],
        sources: ['SRC-FTC-SAFEGUARDS', 'SRC-PCI-SAQ-A-EP'],
        limits: /only the laws and schemes in these records/i,
    },
    {
        asked: 'Is GDPR always consent-based?',
        reworded: 'Under the GDPR, may we only use data with consent?',
        on: 'REQ-GDPR-BASIS',
        answer: [/^No\b/, /one of six/i, /contract/i, /legal duty/i, /vital interests/i, /public task/i, /legitimate interests/i, /take it back/i],
        distinctions: [['OBL-GDPR', /\w/], ['REQ-GDPR-RIGHTS', /object/i]],
        sources: ['SRC-GDPR'],
        limits: /Articles 6 and 7.*not read/i,
    },
    {
        asked: 'Are draft changes current law?',
        reworded: 'A new rule was proposed. Is it the law already?',
        on: 'CTRL-GOV-04',
        answer: [/^No\b/, /in force/i, /still change, or never come/i, /adopted.*later day/i],
        distinctions: [['OBL-HIPAA', /\w/], ['OBL-GDPR', /\w/], ['OBL-NIS2', /\w/], ['OBL-DORA', /\w/], ['OBL-EU-DATA-ACT', /\w/], ['OBL-CIRCIA', /\w/], ['OBL-SOC2', /\w/]],
        sources: ['SRC-HIPAA-PROPOSAL', 'SRC-HIPAA-ACCESS', 'SRC-EU-OMNIBUS-STATUS'],
        limits: /only the changes we found/i,
    },
    {
        asked: 'Does a cloud certificate cover the SaaS?',
        reworded: 'Our hosting provider has a certificate. Does that cover our own app?',
        on: 'CTRL-VENDOR-02',
        answer: [/^No\b/, /provider's own service/i, /counts on its customers/i, /how you set it up/i, /leave the provider out/i],
        distinctions: [['REQ-SOC2-DESCRIPTION', /customer duties/i], ['REQ-ISO27017-SHARED', /provider's.*customer's/i], ['REQ-HITRUST-SUPPLIERS', /supplier/i]],
        sources: ['SRC-SOC2-GUIDE'],
        limits: /SOC 2 reports.*ISO.*not read/i,
    },
];

/** The one answer to a question, or why there is none. */
function answered(question: string, content: ComplianceContent = SHIPPED, today = TODAY): FoundAnswer {
    const got = ask(question, content, today);
    expect(got.state, `${question} ${JSON.stringify(got).slice(0, 400)}`).toBe('answered');
    return (got as Extract<typeof got, { state: 'answered' }>).answers[0]!;
}

function holds(got: FoundAnswer, e: Expected): void {
    expect(got.record.id).toBe(e.on);
    for (const fact of e.answer) expect(got.answer).toMatch(fact);
    for (const [id, says] of e.distinctions) expect(got.distinctions.find((d) => d.id === id)?.says, id).toMatch(says);
    expect(got.sources.map((s) => s.id)).toEqual(expect.arrayContaining([...e.sources]));
    expect(got.limits).toMatch(e.limits);
}

describe('the eight questions', () => {
    it('are eight', () => { expect(EIGHT.length).toBe(8); });

    it.each(EIGHT.map((e) => [e.asked, e] as const))('%s', (question, e) => { holds(answered(question), e); });

    it.each(EIGHT.map((e) => [e.reworded, e] as const))('in a founder\'s words: %s', (question, e) => { holds(answered(question), e); });

    it.each(EIGHT.map((e) => [e.asked, e] as const))('with its record taken out there is no answer: %s', (question, e) => {
        const without = Object.fromEntries(COMPLIANCE_KINDS.map((kind) => [kind, SHIPPED[kind].filter((r) => r.id !== e.on)])) as unknown as ComplianceContent;
        expect(ask(question, without).state).toBe('no_answer');
    });

    it('with no content none of them is answered, and nothing is made up', () => {
        const nothing: ComplianceContent = { obligations: [], requirements: [], controls: [], guides: [], forms: [], sources: [] };
        const got = EIGHT.map((e) => ask(e.asked, nothing));
        expect(got.map((g) => g.state)).toEqual(EIGHT.map(() => 'no_answer'));
        expect(got.flatMap((g): readonly unknown[] => (g.state === 'no_answer' ? g.records : ['answered']))).toEqual([]);
    });

    it('no record has the question in the words it is asked in here', () => {
        const asks = new Set(COMPLIANCE_KINDS.flatMap((kind) => SHIPPED[kind].flatMap((r) => ('answers' in r ? r.answers ?? [] : []).map((a) => a.ask))));
        expect(asks.size).toBeGreaterThan(8);
        // SOC 2 is the one: the short question is what everybody asks.
        expect(EIGHT.flatMap((e) => [e.asked, e.reworded]).filter((q) => asks.has(q))).toEqual(['Is SOC 2 a certification?']);
    });
});

describe('an answer says what it rests on', () => {
    it.each(EIGHT.map((e) => [e.asked]))('each id, date and limit is the record\'s own: %s', (question) => {
        const got = answered(question);
        const cited = [got.record, ...got.distinctions, ...got.sources, ...got.pending];
        expect(got.distinctions.length).toBeGreaterThan(0);
        for (const c of cited) {
            const record = records.get(c.id)!;
            expect(record, c.id).toBeDefined();
            expect([c.title, c.as_of, c.recheck_by]).toEqual([record.title, record.as_of, record.recheck_by ?? null]);
        }
        for (const s of [...got.sources, ...got.pending]) {
            const source = SHIPPED.sources.find((x) => x.id === s.id)!;
            expect([s.own_judgement, s.url, s.read, s.limits]).toEqual(source.origin === 'published' ? [false, source.url, source.read, source.limits ?? null] : [true, null, null, null]);
        }
    });

    it.each(EIGHT.map((e) => [e.asked]))('rests on something published, not on our judgement alone: %s', (question) => {
        const { sources } = answered(question);
        expect(sources.filter((s) => !s.own_judgement && s.url !== null && s.read !== null)).not.toEqual([]);
    });

    it('shows the changes on the way to what it rests on, which do not count yet', () => {
        expect(answered('Is HITRUST legally required by HIPAA?').pending.map((p) => p.id).sort()).toEqual(['SRC-HIPAA-ACCESS', 'SRC-HIPAA-PROPOSAL']);
        expect(answered('Is SOC 2 a certification?').pending).toEqual([]);
    });

    it('about drafts it leads to EVERY change in the content: one added later must be named too', () => {
        const all = SHIPPED.sources.filter((s) => s.origin === 'published' && (s.amends ?? []).length > 0).map((s) => s.id);
        expect(all.length).toBeGreaterThan(3);
        expect(answered('Are draft changes current law?').pending.map((p) => p.id).sort()).toEqual([...all].sort());
    });

    it('says so when a day to look again has passed', () => {
        const at = (today: string) => answered('Is HITRUST legally required by HIPAA?', SHIPPED, today).record;
        expect(at('2027-04-15')).toMatchObject({ recheck_by: '2027-04-15', may_be_out_of_date: false });
        expect(at('2027-04-16').may_be_out_of_date).toBe(true);
    });
});

describe('a ninth question', () => {
    const shows = (question: string) => {
        const got = ask(question);
        expect(got.state, `${question} ${JSON.stringify(got).slice(0, 300)}`).toBe('no_answer');
        return got as Extract<typeof got, { state: 'no_answer' }>;
    };

    it('is answered as soon as a record has an answer to it, with no code for it', () => {
        const question = 'Must a startup have a DORA register?';
        expect(ask(question).state).toBe('no_answer');
        const more: ComplianceContent = { ...SHIPPED, obligations: SHIPPED.obligations.map((o) => (o.id === 'OBL-DORA' ? { ...o, answers: [...(o.answers ?? []), { ask: 'Do startups need a register under DORA?', answer: 'An invented answer.', source_ids: ['SRC-DORA'] }] } : o)) };
        expect(answered(question, more)).toMatchObject({ answer: 'An invented answer.', record: { id: 'OBL-DORA' }, sources: [{ id: 'SRC-DORA' }] });
        // Asked the other way round, its yes would be a no.
        expect(ask('Can a startup do without a DORA register?', more).state).toBe('no_answer');
    });

    it('every answer in the content is found by the question it has', () => {
        const all = COMPLIANCE_KINDS.flatMap((kind) => SHIPPED[kind].flatMap((r) => ('answers' in r ? r.answers ?? [] : []).map((a) => ({ id: r.id, ask: a.ask }))));
        expect(all.length).toBeGreaterThan(20);
        const lost = all.filter(({ id, ask: q }) => { const got = ask(q); return got.state !== 'answered' || got.answers[0]!.asks !== q || got.answers[0]!.record.id !== id; });
        expect(lost).toEqual([]);
    });

    it.each([
        // About something else, though most of the words are those of an answer.
        ['Is ISO 27001 a certification?', 'OBL-ISO27001'],
        ['Is SOC 2 required by law?', 'OBL-SOC2'],
        ['Is SOC 2 expensive?', 'OBL-SOC2'],
        ['What is in a SOC 2 report?', 'OBL-SOC2'],
        ['Does the HIPAA Security Rule require encryption?', 'OBL-HIPAA'],
        ['How long is a HITRUST certificate valid?', 'OBL-HITRUST'],
        ['Is our payment provider PCI DSS compliant?', 'OBL-PCI-DSS'],
        ['Does DORA want a penetration test every year?', 'OBL-DORA'],
        // All an answer is about is in these, and they still ask something else.
        ['How do we record consent under the GDPR?', 'OBL-GDPR'],
        ['Must we record consent under the GDPR for each newsletter?', 'OBL-GDPR'],
        ['Does HIPAA require HITRUST in a contract, with a risk analysis and an evaluation?', 'OBL-HITRUST'],
        // Each of these is kept from an answer by one rule and no other.
        ['Must everybody under DORA have a penetration test every year?', 'OBL-DORA'],
        ['Why do we always need consent under the GDPR?', 'OBL-GDPR'],
        ['Is SOC 2 certification free?', 'OBL-SOC2'],
        ['Is our customer\'s startup team SOC 2 certified?', 'OBL-SOC2'],
    ])('nobody wrote an answer to is not given another one\'s: %s', (question, id) => {
        const got = shows(question);
        expect(got.says).toMatch(/nobody has written an answer/i);
        expect(got.records.map((r) => r.id)).toContain(id);
        expect(got.records.length).toBeLessThanOrEqual(5);
    });

    it('names the words that stand in no record', () => {
        expect(shows('Is the PDPA always consent-based?').unknown_words).toEqual(['pdpa']);
    });

    it.each(['What does the Brazilian LGPD want?', 'Which pizza?', 'Is it?', ''])('about nothing in here is told so, and that is not a no: "%s"', (question) => {
        const got = shows(question);
        expect(got.records).toEqual([]);
        expect(got.says).toMatch(/nothing about this.*not a no/i);
    });
});

/**
 * NEAR MISSES: every word an answer is about is in these, and they ask something else: how strongly (can, must, should), how
 * often (only, always, ever, some), when (already, still), the other way round (not, without, instead of), or of whom. Each is
 * what somebody would ask, and each names the record whose yes or no it must not get.
 */
const NEAR: readonly (readonly [string, RecordId])[] = [
    ['Do we need a SOC 2 certification?', 'OBL-SOC2'],
    ['Should we get SOC 2 certified?', 'OBL-SOC2'],
    ['Is SOC 2 certification a requirement?', 'OBL-SOC2'],
    ['Isn\'t SOC 2 a certification?', 'OBL-SOC2'],
    ['Is a SOC 2 certification an opinion?', 'OBL-SOC2'],
    ['Must we publish our SOC 2 report?', 'OBL-SOC2'],

    ['Can we use HITRUST for HIPAA?', 'OBL-HITRUST'],
    ['Does HITRUST require HIPAA?', 'OBL-HITRUST'],
    ['Do we need HITRUST instead of HIPAA?', 'OBL-HITRUST'],
    ['Does HIPAA not require HITRUST?', 'OBL-HITRUST'],
    ['May we go without HITRUST under HIPAA?', 'OBL-HITRUST'],

    ['Is a cloud provider without encrypted health information a business associate?', 'OBL-HIPAA'],
    ['Must a cloud provider encrypt the health information of a business associate?', 'OBL-HIPAA'],
    ['Can a business associate store encrypted health information in the cloud?', 'OBL-HIPAA'],
    ['Is a cloud provider only a business associate with encrypted health information?', 'OBL-HIPAA'],

    ['Does a payment provider remove any PCI obligations?', 'OBL-PCI-DSS'],
    ['Do we need a payment provider to be exempt from PCI?', 'OBL-PCI-DSS'],
    ['Are we free of PCI DSS without a hosted payment page?', 'OBL-PCI-DSS'],

    ['Can we do a penetration test every year?', 'CTRL-APP-04'],
    ['Did we have a penetration test this year?', 'CTRL-APP-04'],
    ['Should everybody have a penetration test every year?', 'CTRL-APP-04'],
    ['Must some companies have a penetration test every year?', 'CTRL-APP-04'],

    ['Can we use consent under the GDPR?', 'REQ-GDPR-BASIS'],
    ['Do we only need consent under the GDPR?', 'REQ-GDPR-BASIS'],
    ['Is consent ever enough under the GDPR?', 'REQ-GDPR-BASIS'],
    ['Do we need consent under the GDPR?', 'REQ-GDPR-BASIS'],

    ['Is there a draft law?', 'CTRL-GOV-04'],
    ['Is there already a draft law?', 'CTRL-GOV-04'],
    ['Is the law still a draft?', 'CTRL-GOV-04'],
    ['Is a draft not yet the law?', 'CTRL-GOV-04'],
    ['Has a draft law already been published?', 'CTRL-GOV-04'],

    ['Does our certificate cover our app in the cloud?', 'CTRL-VENDOR-02'],
    ['Must our cloud provider\'s certificate cover our product?', 'CTRL-VENDOR-02'],
    ['Does our cloud provider\'s certificate cover our product instead of theirs?', 'CTRL-VENDOR-02'],

    ['Do we have every control in Annex A?', 'OBL-ISO27001'],
    ['Must we have a control in Annex A?', 'OBL-ISO27001'],
];

/** Every answer in the content, with the record it is written on. */
const ANSWERS = COMPLIANCE_KINDS.flatMap((kind) => SHIPPED[kind].flatMap((r) => ('answers' in r ? r.answers ?? [] : []).map((a) => ({ id: r.id as RecordId, ...a }))));
const NO = /^(?:no|not|none|nobody|nothing|never|neither)\b/i;

/**
 * WHAT IS IN THE ANSWER'S TEXT ONLY. An answer that opens with a no goes on to say what IS so. A question about that has the
 * words of the answer's own question and one or two of its text, and the no is wrong for it. One at least for EVERY answer
 * that opens with a no: the question, the one whose answer it must not get, and the words that are in the text only.
 */
const IN_THE_TEXT: readonly (readonly [string, string, readonly string[]])[] = [
    ['Was a certificate for the 2013 edition still good in 2025?', 'Is a certificate for the 2013 edition still good?', ['2025']],
    ['Must we give a reason for every control in Annex A?', 'Must we have every control in Annex A?', ['reason']],
    ['Must we compare every control with Annex A?', 'Must we have every control in Annex A?', ['compare']],
    ['Does HIPAA require an evaluation, as HITRUST does?', 'Does HIPAA require HITRUST?', ['evaluation']],
    ['Can they ask us for a certificate when we use the NIST framework?', 'Can we get a NIST certificate for it?', ['framework']],
    ['With a hosted payment page, are we free to show less for PCI DSS?', 'We use a hosted payment page. Are we free of PCI DSS?', ['show', 'less']],
    ['Is a breach deadline of 96 hours still a proposal?', 'Is the breach deadline 96 hours?', ['proposal']],
    ['Is a change to the HIPAA Security Rule proposed?', 'Has the HIPAA Security Rule been changed?', ['proposal']],
    ['Do we always have to show consent under the GDPR?', 'Do we always need consent under the GDPR?', ['show']],
    ['Does the law in force now still count when there is a draft?', 'Is a draft or a proposal already the law?', ['counts']],
    ['Can a contract require a penetration test every year?', 'Does everybody have to have a penetration test every year?', ['contract']],
    ['Does our cloud provider\'s certificate cover the service it describes?', 'Does our cloud provider\'s certificate cover our product?', ['describes']],
];

describe('a word that is in the answer\'s text only', () => {
    it('every answer that opens with a no has a near miss here, one written later too', () => {
        const opens = ANSWERS.filter((a) => NO.test(a.answer)).map((a) => a.ask);
        expect(opens.length).toBe(11);
        expect([...new Set(IN_THE_TEXT.map(([, of]) => of))].sort()).toEqual([...opens].sort());
    });

    it.each(IN_THE_TEXT)('%s: not the no of "%s"', (question) => {
        const got = ask(question);
        expect(got.state === 'answered' ? got.answers.map((a) => `${a.asks}: ${a.answer.slice(0, 60)}`) : []).toEqual([]);
        expect(got.state === 'no_answer' ? got.records.length : 0).toBeGreaterThan(0);
    });

    it.each(IN_THE_TEXT)('nothing else keeps them apart: %s', (question, of, words) => {
        const written = ANSWERS.find((a) => a.ask === of)!;
        for (const word of words) expect(written.answer).toMatch(new RegExp(`\\b${word}\\b`, 'i'));
        const naming = Object.fromEntries(COMPLIANCE_KINDS.map((kind) => [kind, SHIPPED[kind].map((r) => ('answers' in r && r.answers ? { ...r, answers: r.answers.map((a) => (a.ask === of ? { ...a, also_with: words } : a)) } : r))])) as unknown as ComplianceContent;
        expect(answered(question, naming).asks).toBe(of);
    });

    it('the words that may be added are named on the answer, and there are four', () => {
        expect(ANSWERS.flatMap((a) => (a.also_with ? [[a.id, ...a.also_with]] : [])).sort()).toEqual([['CTRL-GOV-04', 'change'], ['OBL-HIPAA', 'remove'], ['OBL-HITRUST', 'certificate'], ['OBL-SOC2', 'report']]);
    });

    it('a named word is a word: anything else is found when the content is checked', () => {
        const at = (also_with: unknown) => validateCompliance({ ...SHIPPED, obligations: SHIPPED.obligations.map((o) => (o.id === 'OBL-HITRUST' ? { ...o, answers: [{ ask: 'A?', answer: 'B.', source_ids: ['SRC-HITRUST-LEVELS'], also_with: also_with as string[] }] } : o)) }).map((p) => `${p.code} ${p.id} ${p.path}`);
        expect(at([7])).toEqual(['missing OBL-HITRUST answers[0].also_with[0]']);
        expect(at([' '])).toEqual(['blank OBL-HITRUST answers[0].also_with[0]']);
        expect(at(['certificate'])).toEqual([]);
    });
});

describe('a question that is nearly one of them', () => {
    it.each(NEAR)('%s: not the answer of %s, but the records it touches', (question, not) => {
        const got = ask(question);
        expect(got.state === 'answered' ? got.answers.map((a) => `${a.record.id}: ${a.answer.slice(0, 60)}`) : [], `it got the yes or no of ${not}`).toEqual([]);
        expect(got.state === 'no_answer' ? got.records.length : 0).toBeGreaterThan(0);
    });

    // The rules must not cost the questions that do ask the same.
    it.each([
        ['Is a SOC 2 report a certification?', 'OBL-SOC2'],
        ['Is HITRUST mandatory under HIPAA?', 'OBL-HITRUST'],
        ['Does HIPAA require a HITRUST certificate?', 'OBL-HITRUST'],
        ['Is our app covered by our cloud provider\'s certificate?', 'CTRL-VENDOR-02'],
        ['Must we have a penetration test every year?', 'CTRL-APP-04'],
        ['Do we always need consent under the GDPR?', 'REQ-GDPR-BASIS'],
        ['Is a proposal already in force?', 'CTRL-GOV-04'],
        ['Is the breach deadline 96 hours?', 'OBL-GDPR'],
        ['Has the HIPAA Security Rule already changed?', 'OBL-HIPAA'],
    ] as const)('one that asks the same gets the answer: %s', (question, id) => { expect(answered(question).record.id).toBe(id); });
});

describe('asked either way round', () => {
    it.each(['Is a SOC 2 certification a report?', 'Is a SOC 2 report a certification?', 'Is SOC 2 a certification?'])('the answer starts right: %s', (question) => {
        const { asks, answer } = answered(question);
        expect(asks).toBe('Is SOC 2 a certification?');
        expect(answer).toMatch(SOC2_STARTS);
        expect(answer).not.toMatch(NO);
    });
});

describe('the records behind it', () => {
    it('what an answer leads to is a link, checked like the others', () => {
        const hitrust = SHIPPED.obligations.find((o) => o.id === 'OBL-HITRUST')!;
        expect(linksOf(hitrust).filter((l) => l.type === 'see').map((l) => l.to)).toContain('OBL-HIPAA');
        const broken = (see: string[]) => validateCompliance({ ...SHIPPED, obligations: SHIPPED.obligations.map((o) => (o.id === 'OBL-HITRUST' ? { ...o, answers: [{ ask: 'A?', answer: 'B.', source_ids: ['SRC-HITRUST-LEVELS'], see: see as `OBL-${string}`[] }] } : o)) }).map((p) => `${p.code} ${p.id} ${p.path}`);
        expect(broken(['OBL-GONE'])).toEqual(['link OBL-HITRUST answers[0].see[0]']);
        expect(broken(['SRC-HIPAA-RULES'])).toEqual(['link OBL-HITRUST answers[0].see[0]']);
        expect(broken('OBL-HIPAA' as never)).toEqual(['missing OBL-HITRUST answers[0].see']);
        expect(broken(['OBL-HIPAA'])).toEqual([]);
    });

    it('a control whose answer rests on something that changes is looked at again as soon as that is', () => {
        const again = new Map(SHIPPED.sources.filter((s) => s.volatile).map((s) => [s.id, s.recheck_by!]));
        const late = SHIPPED.controls.flatMap((c) => (c.answers ?? []).flatMap((a) => a.source_ids).filter((s) => again.has(s) && !(c.volatile && c.recheck_by! <= again.get(s)!)).map((s) => `${c.id} ${s}`));
        expect(late).toEqual([]);
        expect(SHIPPED.controls.find((c) => c.id === 'CTRL-GOV-04')!.volatile).toBe(true);
    });
});
