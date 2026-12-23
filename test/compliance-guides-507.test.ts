import { describe, expect, it } from 'vitest';
import { SHIPPED } from '../src/core/compliance/content/index.js';
import { checkFilled } from '../src/core/compliance/forms.js';
import { figureIn, stepNeedsAGo } from '../src/core/compliance/plans.js';
import type { Form, FormField, FormId, Guide, GuideId, ObligationId } from '../src/core/compliance/types.js';

/**
 * THE GUIDES AND FORMS GENIE SHIPS (Tynn #507). A guide is a task in a few steps that names the records and does not
 * repeat them; a form is what a person or a Flow fills. An agent reads both, so a step that changes something or tells
 * somebody outside is marked as needing a go, and a decision in a form is the person's.
 */

const guide = (id: GuideId): Guide => {
    const found = SHIPPED.guides.find((g) => g.id === id);
    expect(found, id).toBeDefined();
    return found!;
};
const form = (id: FormId): Form => {
    const found = SHIPPED.forms.find((f) => f.id === id);
    expect(found, id).toBeDefined();
    return found!;
};
const field = (id: FormId, key: string): FormField => {
    const found = form(id).fields.find((f) => f.key === key);
    expect(found, `${id} ${key}`).toBeDefined();
    return found!;
};
const optionsOf = (id: FormId, key: string) => {
    const f = field(id, key);
    return f.type === 'choice' ? f.options : [];
};
const saidIn = (g: Guide) => g.steps.map((s) => s.text).join(' ');

describe('which steps need a go', () => {
    it.each(['Send the notice.', 'Then publish it.', 'Revoke the key.', 'You may cut off the machine.', 'Somebody signs it.', 'Submit the form to the bank.', 'Notify the customers.', 'Delete what you found.', 'Turn off the integration.'])('"%s"', (text) => {
        expect(stepNeedsAGo(text)).toBe(true);
    });

    it.each(['Read the deadlines of each law that applies.', 'Write down when you first knew.', 'Compare the answer with the evidence.'])('CONTROL: "%s" does not', (text) => {
        expect(stepNeedsAGo(text)).toBe(false);
    });

    // Tynn #1194: a question to somebody outside tells them something too.
    it.each([
        'Ask the payment company for its own current proof.', 'The rest is a form: ask them which.', 'If in doubt, ask the customer.', 'Write it down and ask your bank.', 'Ask for their newest report.', 'You can ask the supplier.',
        'Ask the person at the bank who signs it.', 'Contact the authority.', 'Then call your insurer.', 'Email the supplier.', 'Request the report.', 'Get legal advice.',
    ])('a question outside: "%s"', (text) => {
        expect(stepNeedsAGo(text)).toBe(true);
    });

    it.each([
        'Ask the person.', 'If the repo does not say, ask the person which it is.', 'An agent may ask the person.', 'Ask yourself who could read it.', 'Then ask yourselves why.', 'Write down which report they ask for.',
        'What would their contract ask of you?', 'Answer all that the question asks about.', 'The contract says whom to call.', 'Write down the contact details.', 'Call it Partly.', 'It lists the task and the mask.',
    ])('CONTROL: "%s" asks nobody outside', (text) => {
        expect(stepNeedsAGo(text)).toBe(false);
    });
});

describe('what counts as a legal figure', () => {
    it.each(['within 72 hours', 'a 72-hour clock', 'thirty days', 'one month', '60 calendar days', 'under 1,000 people', 'over 5 %', '$100', 'Article 33', '45 CFR 164', '10 business days'])('"%s"', (text) => {
        expect(figureIn(text)).not.toBeNull();
    });

    it.each(['a SOC 2 report', 'SAQ D', 'ISO/IEC 27001', 'by when', 'every day', 'one question at a time', 'more than one can run', 'CTRL-IR-03'])('CONTROL: "%s" is none', (text) => {
        expect(figureIn(text)).toBeNull();
    });
});

describe('the guides', () => {
    it('are these three tasks, in the words of somebody who has one', () => {
        expect(SHIPPED.guides.map((g) => `${g.id}: ${g.title}`)).toEqual([
            'GUIDE-QUESTIONNAIRE: A customer sent a security questionnaire',
            'GUIDE-INCIDENT-CLOCKS: We had an incident: which clocks are running',
            'GUIDE-CARD-PAYMENTS: We\'re taking card payments',
        ]);
    });

    it('are short, and each step names a record or fills a form', () => {
        expect(SHIPPED.guides.length).toBeGreaterThan(0);
        for (const g of SHIPPED.guides) {
            expect(g.steps.length, g.id).toBeLessThanOrEqual(8);
            expect(g.steps.filter((s) => s.text.length > 450).map((s) => `${g.id} ${s.title}`)).toEqual([]);
            expect(g.steps.filter((s) => s.refs.length + (s.fills?.length ?? 0) === 0).map((s) => `${g.id} ${s.title}`)).toEqual([]);
        }
    });

    it('each names obligations and controls, and fills a form', () => {
        expect(SHIPPED.guides.length).toBeGreaterThan(0);
        for (const g of SHIPPED.guides) {
            const refs = g.steps.flatMap((s) => s.refs);
            for (const kind of ['OBL-', 'CTRL-']) expect(refs.some((r) => r.startsWith(kind)), `${g.id} ${kind}`).toBe(true);
            expect(g.steps.some((s) => (s.fills?.length ?? 0) > 0), g.id).toBe(true);
        }
    });

    it('these steps need a go, and no others: a new one is added here', () => {
        expect(SHIPPED.guides.flatMap((g) => g.steps.filter((s) => s.needs_your_go).map((s) => `${g.id}: ${s.title}`))).toEqual([
            'GUIDE-QUESTIONNAIRE: Find out what they need',
            'GUIDE-QUESTIONNAIRE: Have it approved, then send it',
            'GUIDE-INCIDENT-CLOCKS: Stop the harm, keep the evidence, get legal advice',
            'GUIDE-INCIDENT-CLOCKS: Decide, and tell them',
            'GUIDE-CARD-PAYMENTS: Touch less card data',
            'GUIDE-CARD-PAYMENTS: See what else your case asks for',
            'GUIDE-CARD-PAYMENTS: Fill in the form, and hand it over',
        ]);
    });

    it('each of those says what an agent may do and what it never does', () => {
        const asks = SHIPPED.guides.flatMap((g) => g.steps.filter((s) => s.needs_your_go));
        expect(asks.length).toBeGreaterThan(0);
        expect(asks.filter((s) => !/an agent may [^.]*(never|not)/i.test(s.text)).map((s) => s.title)).toEqual([]);
    });

    it('are said to be our own way of working', () => {
        expect(SHIPPED.guides.length).toBeGreaterThan(0);
        expect(SHIPPED.guides.filter((g) => !g.source_ids.includes('SRC-GENIE')).map((g) => g.id)).toEqual([]);
        expect(SHIPPED.forms.filter((f) => !f.source_ids.includes('SRC-GENIE')).map((f) => f.id)).toEqual([]);
    });
});

describe('the incident guide', () => {
    // Clocks that no incident starts: a customer who leaves, a person who asks for their data.
    const OTHER_CLOCKS: readonly ObligationId[] = ['OBL-EU-DATA-ACT', 'OBL-CCPA'];

    it('names every obligation with an incident clock, so a new one cannot be forgotten', () => {
        const withClock = SHIPPED.obligations.filter((o) => o.deadlines.length > 0 && !OTHER_CLOCKS.includes(o.id)).map((o) => o.id);
        const step = guide('GUIDE-INCIDENT-CLOCKS').steps.find((s) => /each law/i.test(s.title));
        expect(withClock.length).toBeGreaterThan(5);
        expect([...(step?.refs ?? [])].sort()).toEqual(withClock.sort());
    });

    it('CONTROL: the obligations left out have clocks, for something else', () => {
        for (const id of OTHER_CLOCKS) expect(SHIPPED.obligations.find((o) => o.id === id)!.deadlines.map((d) => d.trigger).join(' '), id).not.toMatch(/breach|incident/i);
    });

    it('starts with what was known when, looks at contracts too, and an open question is not a no', () => {
        const g = guide('GUIDE-INCIDENT-CLOCKS');
        expect(g.steps[0]!.text).toMatch(/when/i);
        expect(g.steps[0]!.fills?.flatMap((f) => f.keys)).toContain('known_when');
        expect(g.steps.some((s) => /contract/i.test(s.title))).toBe(true);
        expect(saidIn(g)).toMatch(/open.*not a no/i);
        expect(saidIn(g)).toMatch(/more than one can run/i);
    });

    it('and the form both say: one form for each deadline, and a law can have several', () => {
        const step = guide('GUIDE-INCIDENT-CLOCKS').steps.find((s) => s.fills?.some((f) => f.form_id === 'FORM-NOTICE' && f.keys.includes('due')))!;
        expect(step.title).toMatch(/one form for each deadline/i);
        expect(form('FORM-NOTICE').purpose).toMatch(/one deadline.*one form for each.*several/is);
        for (const said of [/NIS2/, /DORA/, /Cyber Resilience Act/, /several/]) expect(step.text).toMatch(said);
        // Those three, because their records have several that one incident starts.
        const several: readonly ObligationId[] = ['OBL-NIS2', 'OBL-DORA', 'OBL-EU-CRA'];
        expect(step.refs).toEqual(expect.arrayContaining([...several]));
        for (const id of several) expect(SHIPPED.obligations.find((o) => o.id === id)!.deadlines.filter((d) => /incident|report was sent/i.test(d.trigger)).length, id).toBeGreaterThan(2);
        expect(field('FORM-NOTICE', 'rule').help).toMatch(/which of its deadlines/i);
    });

    it('says to get legal advice, and that legal analysis may have to be kept apart from the log', () => {
        const step = guide('GUIDE-INCIDENT-CLOCKS').steps.find((s) => /legal advice/i.test(s.title));
        expect(step?.text).toMatch(/get legal advice.*this guide is none.*legal analysis may have to be kept apart/is);
        expect(step?.needs_your_go).toBe(true);
        expect(form('FORM-INCIDENT').purpose).toMatch(/legal analysis.*apart/i);
    });

    it('has one form for each clock, and the person decides whether it runs', () => {
        const keys = guide('GUIDE-INCIDENT-CLOCKS').steps.flatMap((s) => s.fills ?? []).filter((f) => f.form_id === 'FORM-NOTICE').flatMap((f) => f.keys);
        expect(keys).toEqual(expect.arrayContaining(['rule', 'who', 'whom', 'from_moment', 'due', 'missing', 'state', 'reason']));
        expect(optionsOf('FORM-NOTICE', 'state')[0]).toBe('Not decided');
        for (const key of ['state', 'reason', 'decided_by', 'sent_on']) expect(field('FORM-NOTICE', key).person_only, key).toBe(true);
    });
});

describe('the questionnaire guide', () => {
    it('keeps what works, what is planned and what nobody checked apart', () => {
        expect(optionsOf('FORM-CUSTOMER-ANSWER', 'state')).toEqual(['Yes', 'Partly', 'Planned', 'No', 'Does not apply', 'Not checked']);
        expect(saidIn(guide('GUIDE-QUESTIONNAIRE'))).toMatch(/planned.*never.*yes/i);
        expect(field('FORM-CUSTOMER-ANSWER', 'evidence').required).toBe(true);
        expect(field('FORM-CUSTOMER-ANSWER', 'approved').person_only).toBe(true);
    });

    it('says which report may be passed on by naming the record', () => {
        const step = guide('GUIDE-QUESTIONNAIRE').steps.find((s) => /may show/i.test(s.title));
        expect(step?.refs).toContain('OBL-SOC2');
    });
});

describe('the card guide', () => {
    it('leads to each way of taking a card, and to what is never kept', () => {
        const refs = guide('GUIDE-CARD-PAYMENTS').steps.flatMap((s) => s.refs);
        expect(refs).toEqual(expect.arrayContaining(['OBL-PCI-DSS', 'REQ-PCI-SCOPE', 'REQ-PCI-SAQ-A', 'REQ-PCI-SAQ-A-EP', 'REQ-PCI-RAW-CARD', 'REQ-PCI-SAQ-D-SP', 'REQ-PCI-CVV', 'REQ-PCI-ASV', 'REQ-PCI-IN-FORCE', 'GUIDE-INCIDENT-CLOCKS']));
    });

    it('a card number that is found is not copied into a report', () => {
        expect(saidIn(guide('GUIDE-CARD-PAYMENTS'))).toMatch(/where it is.*never the number/i);
    });
});

describe('the forms', () => {
    // The five templates, each with several records in it: a form is filled once for each thing it is about.
    it.each<[string, readonly FormId[]]>([
        ['answering a customer', ['FORM-CUSTOMER-ANSWER', 'FORM-CUSTOMER-REVIEW']],
        ['evidence and tests', ['FORM-CONTROL-STATE', 'FORM-EVIDENCE', 'FORM-CONTROL-TEST']],
        ['incidents and recovery', ['FORM-INCIDENT', 'FORM-NOTICE', 'FORM-RECOVERY', 'FORM-EXERCISE']],
        ['privacy and suppliers', ['FORM-DATA-USE', 'FORM-PRIVACY-RISK', 'FORM-VENDOR', 'FORM-RIGHTS-REQUEST', 'FORM-DELETION']],
        ['the program', ['FORM-SCOPE', 'FORM-RISK', 'FORM-POLICY', 'FORM-APPLICABILITY', 'FORM-EXCEPTION']],
    ])('%s', (_template, ids) => {
        for (const id of ids) expect(form(id).fields.length, id).toBeGreaterThan(5);
    });

    it('are those 19 and no more', () => {
        expect(SHIPPED.forms).toHaveLength(19);
    });

    it('have keys a Flow can write', () => {
        expect(SHIPPED.forms.length).toBeGreaterThan(0);
        expect(SHIPPED.forms.flatMap((f) => f.fields.filter((x) => !/^[a-z]+(_[a-z]+)*$/.test(x.key)).map((x) => `${f.id} ${x.key}`))).toEqual([]);
    });

    it('these fields are the person\'s alone: decisions, approvals, and what was really sent', () => {
        expect(SHIPPED.forms.flatMap((f) => f.fields.filter((x) => x.person_only).map((x) => `${f.id} ${x.key}`))).toEqual([
            'FORM-CUSTOMER-ANSWER approved', 'FORM-CUSTOMER-REVIEW decided_by',
            'FORM-CONTROL-STATE looked_at_by', 'FORM-EVIDENCE result', 'FORM-EVIDENCE reviewed_by', 'FORM-CONTROL-TEST allowed_by', 'FORM-CONTROL-TEST result',
            'FORM-NOTICE state', 'FORM-NOTICE reason', 'FORM-NOTICE decided_by', 'FORM-NOTICE sent_on', 'FORM-NOTICE receipt',
            'FORM-PRIVACY-RISK decision', 'FORM-VENDOR decision', 'FORM-RIGHTS-REQUEST decision', 'FORM-RIGHTS-REQUEST answered_on', 'FORM-DELETION done',
            'FORM-SCOPE approved_by', 'FORM-RISK decision', 'FORM-RISK decided_by', 'FORM-POLICY approved_by', 'FORM-APPLICABILITY decided_by', 'FORM-EXCEPTION allowed_by',
        ]);
    });

    it('a state that nobody looked at can be said', () => {
        expect(optionsOf('FORM-CONTROL-STATE', 'state')[0]).toBe('Not assessed');
        expect(optionsOf('FORM-EVIDENCE', 'result')[0]).toBe('Not reviewed');
        expect(optionsOf('FORM-CONTROL-TEST', 'result')[0]).toBe('Not run');
    });
});

describe('what a Flow fills', () => {
    const answer = { question: 'Do you encrypt backups?', service: 'The hosted product', state: 'Partly', answer: 'Database backups are encrypted.', evidence: ['The backup settings of 1 December'], exceptions: 'Exports are not covered.', owner: 'The platform team', look_again: '2027-03-01' };
    const keys = (list: readonly { readonly key: string }[]) => list.map((w) => w.key);

    it('is fields the form has; what only a person can say stays open, and is named', () => {
        expect(checkFilled(form('FORM-CUSTOMER-ANSWER'), answer, 'flow')).toEqual({ wrong: [], open: ['approved'] });
        expect(checkFilled(form('FORM-CUSTOMER-ANSWER'), { ...answer, approved: 'Yes' }, 'person')).toEqual({ wrong: [], open: [] });
    });

    it('a field the form does not have is refused', () => {
        expect(keys(checkFilled(form('FORM-CUSTOMER-ANSWER'), { ...answer, score: '97' }, 'flow').wrong)).toEqual(['score']);
        expect(keys(checkFilled(form('FORM-CUSTOMER-ANSWER'), { ...answer, toString: 'x' }, 'flow').wrong)).toEqual(['toString']);
    });

    it('a Flow cannot decide for the person', () => {
        expect(keys(checkFilled(form('FORM-CUSTOMER-ANSWER'), { ...answer, approved: 'Yes' }, 'flow').wrong)).toEqual(['approved']);
    });

    it.each([
        ['an option that is none', { state: 'Mostly' }, 'state'],
        ['a day that is none', { look_again: 'next spring' }, 'look_again'],
        ['one text for a list', { evidence: 'a screenshot' }, 'evidence'],
        ['a list for one text', { answer: ['a', 'b'] }, 'answer'],
    ])('%s is refused', (_what, edit, key) => {
        expect(keys(checkFilled(form('FORM-CUSTOMER-ANSWER'), { ...answer, ...edit }, 'flow').wrong)).toEqual([key]);
    });

    // An agent's JSON can hold anything (Tynn #1194): refused with the field's name, and never thrown.
    it.each<[string, string, unknown]>([
        ['a number', 'owner', 7], ['nought', 'owner', 0], ['true', 'state', true], ['false', 'evidence', false], ['null', 'look_again', null], ['an object', 'answer', { text: 'x' }],
        ['a list with a number in it', 'evidence', ['a', 1]], ['a list with null in it', 'evidence', [null]],
    ])('%s is refused, and nothing is thrown', (_what, key, value) => {
        const got = checkFilled(form('FORM-CUSTOMER-ANSWER'), { ...answer, [key]: value } as never, 'flow');
        expect(got).toEqual({ wrong: [{ key, says: expect.stringMatching(/text/) }], open: ['approved'] });
    });

    it.each<[string, unknown]>([['null', null], ['a number', 7], ['true', true], ['a text', 'yes'], ['a list', []], ['nothing', undefined]])('%s in place of the answers is refused, and all is open', (_what, given) => {
        const got = checkFilled(form('FORM-CUSTOMER-ANSWER'), given as never, 'flow');
        expect(got.wrong).toHaveLength(1);
        expect(got.open).toEqual(checkFilled(form('FORM-CUSTOMER-ANSWER'), {}, 'flow').open);
    });

    it('a gap is never hidden: blank is open', () => {
        expect(checkFilled(form('FORM-CUSTOMER-ANSWER'), { ...answer, owner: '  ', evidence: [] }, 'flow')).toEqual({ wrong: [], open: ['evidence', 'owner', 'approved'] });
        const all = form('FORM-CUSTOMER-ANSWER').fields.filter((f) => f.required).map((f) => f.key);
        expect(checkFilled(form('FORM-CUSTOMER-ANSWER'), {}, 'flow').open).toEqual(all);
    });
});
