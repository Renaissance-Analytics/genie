import { describe, expect, it } from 'vitest';
import { complianceGraph } from '../src/core/compliance/graph.js';
import type { ComplianceContent, Control, Dated } from '../src/core/compliance/types.js';
import { validateCompliance } from '../src/core/compliance/validate.js';

/**
 * WHAT HOLDS FOR EVERY COMPLIANCE RECORD (Tynn #504): one id each, links that resolve, a source and a date, a recheck
 * date on what changes, no claim, and a graph derived from the links. The records here are invented; the real ones are
 * held to the same validator, and what ships to its exact files, in compliance-content-505.test.ts.
 */

const valid = (): ComplianceContent => ({
    obligations: [
        {
            id: 'OBL-EXAMPLE',
            title: 'Example Data Act',
            nature: 'law',
            as_of: '2026-11-03',
            volatile: true,
            recheck_by: '2027-01-31',
            summary: 'Asks a service to report incidents.',
            applies_to: 'Services sold in Exampleland.',
            plain: { what: 'A law about incidents.', kind: 'A law.', why: 'You have to tell the authority about an incident.', leave: 'You sell nothing in Exampleland.', source_ids: ['SRC-EXAMPLE-ACT'] },
            questions: [{ id: 'Q-EXAMPLELAND', ask: 'Do you have an office in Exampleland, or sell there?', no_means: 'Nothing is sold in Exampleland.' }],
            deadlines: [{ who: 'The service', trigger: 'It becomes aware of an incident', notify: 'The example authority', within: '72 hours', source_ids: ['SRC-EXAMPLE-ACT'] }],
            source_ids: ['SRC-EXAMPLE-ACT'],
            answers: [{ ask: 'Is a report under the act a certification?', answer: 'No: it is a notice to the authority.', source_ids: ['SRC-EXAMPLE-FAQ'] }],
        },
    ],
    requirements: [
        { id: 'REQ-EXAMPLE-01', title: 'Report incidents', obligation_id: 'OBL-EXAMPLE', locator: 'Article 3', summary: 'Tell the authority about an incident.', as_of: '2026-11-03', volatile: false, steady: 'The pending change leaves this article alone.', source_ids: ['SRC-EXAMPLE-ACT'] },
        { id: 'REQ-EXAMPLE-02', title: 'Keep a register', obligation_id: 'OBL-EXAMPLE', locator: 'Article 4', summary: 'Keep a register of incidents.', as_of: '2026-11-03', volatile: false, steady: 'The pending change leaves this article alone.', source_ids: ['SRC-EXAMPLE-ACT'] },
    ],
    controls: [
        {
            id: 'CTRL-IR-01',
            title: 'Incident contacts',
            as_of: '2026-11-03',
            volatile: false,
            implementation: 'Keep a list of who is told, and by whom.',
            evidence: 'The list, with its date.',
            cadence: 'Every quarter',
            repo_signals: ['A runbook that names the contacts'],
            not_in_a_repo: ['Whether the people on the list answer'],
            verification: { method: 'A person sends a test notice to each contact.', synthetic_target: 'A notice marked as a drill', positive_control: 'A contact known to work receives it', needs_your_go: true },
            requirement_ids: ['REQ-EXAMPLE-01'],
            source_ids: ['SRC-GENIE'],
        },
    ],
    guides: [
        {
            id: 'GUIDE-INCIDENT',
            title: 'We had an incident',
            as_of: '2026-11-03',
            volatile: true,
            recheck_by: '2027-01-31',
            when: 'Something happened and a clock may be running.',
            steps: [{ title: 'Which clocks', text: 'Read the deadlines, then fill the log.', needs_your_go: false, refs: ['OBL-EXAMPLE', 'CTRL-IR-01', 'FORM-INCIDENT'], fills: [{ form_id: 'FORM-INCIDENT', keys: ['first_alert'] }] }],
            source_ids: ['SRC-GENIE'],
        },
    ],
    forms: [
        {
            id: 'FORM-INCIDENT',
            title: 'Incident log',
            as_of: '2026-11-03',
            volatile: false,
            purpose: 'What happened, and when.',
            fields: [
                { key: 'first_alert', label: 'First alert', required: true, type: 'date' },
                { key: 'state', label: 'State', required: true, type: 'choice', options: ['Open', 'Closed'] },
            ],
            about: ['REQ-EXAMPLE-01'],
            source_ids: ['SRC-GENIE'],
        },
    ],
    sources: [
        { id: 'SRC-EXAMPLE-ACT', title: 'Example Data Act', as_of: '2026-11-03', volatile: false, origin: 'published', publisher: 'Exampleland', url: 'https://law.example/act', read: 'full' },
        // The address has one of the words in it: an address is not a sentence.
        { id: 'SRC-EXAMPLE-FAQ', title: 'Questions about the act', as_of: '2026-11-03', volatile: false, origin: 'published', publisher: 'Exampleland', url: 'https://law.example/be-compliant/faq', read: 'part' },
        { id: 'SRC-GENIE', title: 'Our own judgement', as_of: '2026-11-03', volatile: false, origin: 'genie', basis: 'Engineering practice; no outside source.' },
    ],
});

// A fixture broken on purpose, past what the types allow.
type Loose = Record<string, any>;
const broken = (edit: (content: Loose) => void) => {
    const content = structuredClone(valid()) as Loose;
    edit(content);
    return validateCompliance(content as ComplianceContent).map((p) => `${p.code} ${p.id} ${p.path}`.trim());
};

describe('a valid set', () => {
    it('has no problems', () => {
        expect(validateCompliance(valid())).toEqual([]);
    });
});

describe('an empty set is a problem', () => {
    const empty: ComplianceContent = { obligations: [], requirements: [], controls: [], guides: [], forms: [], sources: [] };

    it('one for each kind with no records', () => {
        expect(validateCompliance(empty).map((p) => `${p.code} ${p.path}`)).toEqual(['empty obligations', 'empty requirements', 'empty controls', 'empty guides', 'empty forms', 'empty sources']);
    });

    it('kinds that ship later can be left out, and only by naming the ones that ship', () => {
        const some = { ...empty, sources: valid().sources };
        expect(validateCompliance(some, ['sources'])).toEqual([]);
        expect(validateCompliance(some, ['obligations', 'sources']).map((p) => p.path)).toEqual(['obligations']);
        expect(validateCompliance(some, []).map((p) => p.code)).toEqual(['empty']);
    });
});

describe('the plain words of an obligation (Tynn #1658)', () => {
    it.each(['what', 'kind', 'why', 'leave'])('it says %s: without it, or with nothing in it, it does not ship', (field) => {
        expect(broken((c) => { delete c.obligations[0].plain[field]; })).toEqual([`missing OBL-EXAMPLE plain.${field}`]);
        expect(broken((c) => { c.obligations[0].plain[field] = ' '; })).toEqual([`blank OBL-EXAMPLE plain.${field}`]);
        expect(broken((c) => { c.obligations[0].plain[field] = 'With it you are compliant.'; })).toEqual([`claim OBL-EXAMPLE plain.${field}`]);
    });

    it('are there, and rest on a published source there is', () => {
        expect(broken((c) => { delete c.obligations[0].plain; }).filter((p) => p.startsWith('missing OBL-EXAMPLE plain')).length).toBeGreaterThan(0);
        expect(broken((c) => { c.obligations[0].plain.source_ids = []; })).toEqual(['source OBL-EXAMPLE plain.source_ids']);
        expect(broken((c) => { c.obligations[0].plain.source_ids = ['SRC-GENIE']; })).toEqual(['source OBL-EXAMPLE plain.source_ids']);
        expect(broken((c) => { c.obligations[0].plain.source_ids = ['SRC-GONE']; })).toEqual(['link OBL-EXAMPLE plain.source_ids[0]']);
    });
});

describe('ids', () => {
    it('are unique', () => {
        expect(broken((c) => c.requirements.push(structuredClone(c.requirements[0])))).toEqual(['duplicate REQ-EXAMPLE-01 id']);
    });

    it('have the shape of their kind', () => {
        expect(broken((c) => { c.requirements[1].id = 'OBL-SECOND'; })).toEqual(['id OBL-SECOND id']);
        expect(broken((c) => { c.requirements[1].id = 'REQ-example'; })).toEqual(['id REQ-example id']);
    });

    it('of a control name a domain there is', () => {
        expect(broken((c) => { c.controls.push({ ...structuredClone(c.controls[0]), id: 'CTRL-MAGIC-01' }); })).toEqual(['id CTRL-MAGIC-01 id']);
    });
});

describe('links', () => {
    it.each([
        ['a record\'s source', (c: Loose) => { c.controls[0].source_ids.push('SRC-GONE'); }, 'link CTRL-IR-01 source_ids[1]'],
        ['an answer\'s source', (c: Loose) => { c.obligations[0].answers[0].source_ids.push('SRC-GONE'); }, 'link OBL-EXAMPLE answers[0].source_ids[1]'],
        ['a deadline\'s source', (c: Loose) => { c.obligations[0].deadlines[0].source_ids.push('SRC-GONE'); }, 'link OBL-EXAMPLE deadlines[0].source_ids[1]'],
        ['a requirement\'s obligation', (c: Loose) => { c.requirements[0].obligation_id = 'OBL-GONE'; }, 'link REQ-EXAMPLE-01 obligation_id'],
        ['a control\'s requirement', (c: Loose) => { c.controls[0].requirement_ids.push('REQ-GONE'); }, 'link CTRL-IR-01 requirement_ids[1]'],
        ['a guide\'s step', (c: Loose) => { c.guides[0].steps[0].refs.push('FORM-GONE'); }, 'link GUIDE-INCIDENT steps[0].refs[3]'],
        ['what a form is about', (c: Loose) => { c.forms[0].about.push('CTRL-IR-09'); }, 'link FORM-INCIDENT about[1]'],
        ['an id in a sentence', (c: Loose) => { c.guides[0].steps[0].text = 'Then do CTRL-IR-09.'; }, 'link GUIDE-INCIDENT steps[0].text'],
    ])('%s resolves', (_what, edit, problem) => {
        expect(broken(edit)).toEqual([problem]);
    });

    it('go to the kind they name', () => {
        expect(broken((c) => { c.controls[0].requirement_ids.push('OBL-EXAMPLE'); })).toEqual(['link CTRL-IR-01 requirement_ids[1]']);
        expect(broken((c) => { c.obligations[0].deadlines[0].source_ids.push('REQ-EXAMPLE-01'); })).toEqual(['link OBL-EXAMPLE deadlines[0].source_ids[1]']);
        expect(broken((c) => { c.obligations[0].answers[0].source_ids.push('REQ-EXAMPLE-01'); })).toEqual(['link OBL-EXAMPLE answers[0].source_ids[1]']);
        expect(broken((c) => { c.guides[0].steps[0].refs.push('SRC-GENIE'); })).toEqual(['link GUIDE-INCIDENT steps[0].refs[3]']);
        expect(broken((c) => { c.forms[0].about.push('GUIDE-INCIDENT'); })).toEqual(['link FORM-INCIDENT about[1]']);
    });

    it('never go to the record itself', () => {
        expect(broken((c) => { c.guides[0].steps[0].refs.push('GUIDE-INCIDENT'); })).toEqual(['link GUIDE-INCIDENT steps[0].refs[3]']);
    });

    it('CONTROL: an id in a sentence that resolves is fine', () => {
        expect(broken((c) => { c.guides[0].steps[0].text = 'Then do CTRL-IR-01.'; })).toEqual([]);
    });
});

describe('sources', () => {
    it.each(['obligations', 'requirements', 'controls', 'guides', 'forms'])('every record has one: %s', (kind) => {
        const at = (valid() as Loose)[kind][0].id;
        expect(broken((c) => { c[kind][0].source_ids = []; })).toEqual([`source ${at} source_ids`]);
        expect(broken((c) => { delete c[kind][0].source_ids; })).toEqual([`source ${at} source_ids`]);
    });

    it('so does every deadline and every answer', () => {
        expect(broken((c) => { c.obligations[0].deadlines[0].source_ids = []; })).toEqual(['source OBL-EXAMPLE deadlines[0].source_ids']);
        expect(broken((c) => { c.obligations[0].answers[0].source_ids = []; })).toEqual(['source OBL-EXAMPLE answers[0].source_ids']);
    });

    it('a rule is never our own judgement: it needs a published one', () => {
        expect(broken((c) => { c.obligations[0].source_ids = ['SRC-GENIE']; })).toEqual(['source OBL-EXAMPLE source_ids']);
        expect(broken((c) => { c.requirements[0].source_ids = ['SRC-GENIE']; })).toEqual(['source REQ-EXAMPLE-01 source_ids']);
        expect(broken((c) => { c.obligations[0].deadlines[0].source_ids = ['SRC-GENIE']; })).toEqual(['source OBL-EXAMPLE deadlines[0].source_ids']);
        expect(broken((c) => { c.requirements[0].source_ids.push('SRC-GENIE'); })).toEqual([]);
    });

    it.each(['', 'http://law.example/act', 'not an address', 'javascript:alert(1)'])('a published one has an https address: "%s"', (url) => {
        expect(broken((c) => { c.sources[0].url = url; })).toEqual(['source SRC-EXAMPLE-ACT url']);
    });
});

describe('dates', () => {
    it.each([undefined, '', '2026-13-01', '2026-02-30', '3 Nov 2026', '2026-11-03T00:00:00Z'])('as_of is a real day: %s', (day) => {
        expect(broken((c) => { c.requirements[0].as_of = day; })).toEqual(['date REQ-EXAMPLE-01 as_of']);
        expect(broken((c) => { c.sources[0].as_of = day; })).toEqual(['date SRC-EXAMPLE-ACT as_of']);
    });

    it('a record says whether it is volatile', () => {
        expect(broken((c) => { delete c.controls[0].volatile; })).toEqual(['recheck CTRL-IR-01 volatile']);
    });

    it('a volatile one says when to look again, on a real day after as_of', () => {
        const problem = ['recheck OBL-EXAMPLE recheck_by'];
        expect(broken((c) => { delete c.obligations[0].recheck_by; })).toEqual(problem);
        expect(broken((c) => { c.obligations[0].recheck_by = 'next year'; })).toEqual(problem);
        expect(broken((c) => { c.obligations[0].recheck_by = '2026-11-03'; })).toEqual(problem);
    });

    it('a requirement of an obligation that is expected to change is so too, or says why not', () => {
        const problem = ['recheck REQ-EXAMPLE-01 volatile'];
        expect(broken((c) => { delete c.requirements[0].steady; })).toEqual(problem);
        expect(broken((c) => { delete c.requirements[0].steady; Object.assign(c.requirements[0], { volatile: true, recheck_by: '2027-01-31' }); })).toEqual([]);
        expect(broken((c) => { c.requirements[0].steady = ' '; })).toEqual(['blank REQ-EXAMPLE-01 steady']);
    });

    it('so is what cites a text that another one is about to change', () => {
        const amend = (c: Loose) => {
            c.sources[1].amends = ['SRC-EXAMPLE-ACT'];
            c.obligations[0].volatile = false;
            delete c.obligations[0].recheck_by;
        };
        expect(broken(amend)).toEqual(['recheck OBL-EXAMPLE volatile']);
        expect(broken((c) => { amend(c); delete c.requirements[0].steady; })).toEqual(['recheck OBL-EXAMPLE volatile', 'recheck REQ-EXAMPLE-01 volatile']);
        // Also when only a deadline cites it.
        expect(broken((c) => { amend(c); c.obligations[0].source_ids = ['SRC-EXAMPLE-FAQ']; })).toEqual(['recheck OBL-EXAMPLE volatile']);
    });

    it('a reason to stay is only for a requirement that needs one', () => {
        const still = (c: Loose) => { c.obligations[0].volatile = false; delete c.obligations[0].recheck_by; };
        expect(broken(still)).toEqual(['recheck REQ-EXAMPLE-01 steady', 'recheck REQ-EXAMPLE-02 steady']);
        expect(broken((c) => { Object.assign(c.requirements[0], { volatile: true, recheck_by: '2027-01-31' }); })).toEqual(['recheck REQ-EXAMPLE-01 steady']);
    });

    it('a guide is looked at again no later than what it names', () => {
        const problem = ['recheck GUIDE-INCIDENT recheck_by'];
        expect(broken((c) => { c.guides[0].volatile = false; delete c.guides[0].recheck_by; })).toEqual(problem);
        expect(broken((c) => { c.guides[0].recheck_by = '2027-02-01'; })).toEqual(problem);
        expect(broken((c) => { c.guides[0].recheck_by = '2027-01-30'; })).toEqual([]);
        // A control it names counts too.
        expect(broken((c) => { Object.assign(c.controls[0], { volatile: true, recheck_by: '2026-12-31' }); })).toEqual(problem);
        // Naming nothing that changes, it need not change.
        expect(broken((c) => { c.guides[0].volatile = false; delete c.guides[0].recheck_by; c.guides[0].steps[0].refs = ['CTRL-IR-01']; })).toEqual([]);
    });

    it('what a source changes is another source', () => {
        expect(broken((c) => { c.sources[1].amends = ['SRC-NOWHERE']; })).toEqual(['link SRC-EXAMPLE-FAQ amends[0]']);
        expect(broken((c) => { c.sources[1].amends = ['REQ-EXAMPLE-01']; })).toEqual(['link SRC-EXAMPLE-FAQ amends[0]']);
        expect(broken((c) => { c.sources[1].amends = 'SRC-EXAMPLE-ACT'; })).toEqual(['missing SRC-EXAMPLE-FAQ amends']);
    });

    it('one that is not volatile has no recheck date to contradict it', () => {
        expect(broken((c) => { c.controls[0].recheck_by = '2027-01-31'; })).toEqual(['recheck CTRL-IR-01 recheck_by']);
    });
});

describe('claims', () => {
    it.each([
        ['a title', (c: Loose) => { c.controls[0].title = 'Compliant contacts'; }, 'claim CTRL-IR-01 title'],
        ['a nested sentence', (c: Loose) => { c.guides[0].steps[0].text = 'Now you are certified.'; }, 'claim GUIDE-INCIDENT steps[0].text'],
        ['an option', (c: Loose) => { c.forms[0].fields[1].options[1] = 'Audited'; }, 'claim FORM-INCIDENT fields[1].options[1]'],
        ['a source\'s title', (c: Loose) => { c.sources[1].title = 'How to be exempt'; }, 'claim SRC-EXAMPLE-FAQ title'],
        ['a field no type names', (c: Loose) => { c.obligations[0].note = 'This is secure.'; }, 'claim OBL-EXAMPLE note'],
    ])('are found in %s', (_where, edit, problem) => {
        expect(broken(edit)).toEqual([problem]);
    });

    it('a declared sentence passes, with a reason that holds', () => {
        const sentence = 'The authority never calls a product certified.';
        const say = (c: Loose) => { c.obligations[0].summary = `Asks for reports. ${sentence}`; };
        expect(broken(say)).toEqual(['claim OBL-EXAMPLE summary']);
        expect(broken((c) => { say(c); c.obligations[0].not_claims = [{ sentence, because: 'denies' }]; })).toEqual([]);
        expect(broken((c) => { say(c); c.obligations[0].not_claims = [{ sentence, because: 'asks' }]; })).toEqual(['not-a-claim OBL-EXAMPLE not_claims[0]']);
    });

    it('a declaration for a sentence the record does not have is refused', () => {
        expect(broken((c) => { c.obligations[0].not_claims = [{ sentence: 'Nothing is certified by it.', because: 'denies' }]; })).toEqual(['not-a-claim OBL-EXAMPLE not_claims[0]']);
    });
});

describe('the rest of a record', () => {
    it('no text is blank', () => {
        expect(broken((c) => { c.controls[0].verification.positive_control = ' '; })).toEqual(['blank CTRL-IR-01 verification.positive_control']);
    });

    // Past the types: content that is read, not compiled, has only this check (review of Tynn #504).
    it.each([
        ['obligations', 'OBL-EXAMPLE', ['title', 'nature', 'summary', 'applies_to', 'questions', 'questions[0].id', 'questions[0].ask', 'questions[0].no_means', 'deadlines', 'deadlines[0].who', 'deadlines[0].trigger', 'deadlines[0].notify', 'deadlines[0].within', 'answers[0].ask', 'answers[0].answer']],
        ['requirements', 'REQ-EXAMPLE-01', ['title', 'locator', 'summary']],
        ['controls', 'CTRL-IR-01', ['title', 'implementation', 'evidence', 'cadence', 'repo_signals', 'not_in_a_repo', 'requirement_ids', 'verification', 'verification.method', 'verification.synthetic_target', 'verification.positive_control']],
        ['guides', 'GUIDE-INCIDENT', ['title', 'when', 'steps', 'steps[0].title', 'steps[0].text', 'steps[0].refs', 'steps[0].fills[0].form_id', 'steps[0].fills[0].keys']],
        ['forms', 'FORM-INCIDENT', ['title', 'purpose', 'about', 'fields', 'fields[0].key', 'fields[0].label', 'fields[0].type']],
        ['sources', 'SRC-EXAMPLE-ACT', ['title', 'origin', 'publisher', 'read']],
    ])('required text that is missing, or is no text, is reported: %s', (kind, id, paths) => {
        for (const path of paths) {
            const steps = path.split(/[.[\]]+/).filter(Boolean);
            const last = steps.pop()!;
            const at = (c: Loose) => steps.reduce((v, step) => v[step], c[kind][0]);
            expect(broken((c) => { delete at(c)[last]; }), path).toContain(`missing ${id} ${path}`);
            expect(broken((c) => { at(c)[last] = 7; }), path).toContain(`missing ${id} ${path}`);
        }
    });

    it('a source of our own says on what it rests, and a choice what can be chosen', () => {
        expect(broken((c) => { delete c.sources[2].basis; })).toContain('missing SRC-GENIE basis');
        expect(broken((c) => { delete c.forms[0].fields[1].options; })).toContain('missing FORM-INCIDENT fields[1].options');
    });

    it('CONTROL: what is optional can be left out', () => {
        expect(broken((c) => { delete c.obligations[0].answers; delete c.forms[0].fields[0].help; })).toEqual([]);
    });

    it.each([
        ['an obligation asks what decides it', (c: Loose) => { c.obligations[0].questions = []; }, 'blank OBL-EXAMPLE questions'],
        ['a control says what no repo can show', (c: Loose) => { c.controls[0].not_in_a_repo = []; }, 'blank CTRL-IR-01 not_in_a_repo'],
        ['a guide has steps', (c: Loose) => { c.guides[0].steps = []; }, 'blank GUIDE-INCIDENT steps'],
        ['a form has fields', (c: Loose) => { c.forms[0].fields = []; }, 'blank FORM-INCIDENT fields'],
    ])('%s', (_what, edit, problem) => {
        expect(broken(edit)).toEqual([problem]);
    });

    it('a control\'s test is a plan: an order is refused, and so is a risky step that asks nobody', () => {
        expect(broken((c) => { c.controls[0].verification.method = 'Delete the last backup.'; })).toEqual(['order CTRL-IR-01 verification.method']);
        expect(broken((c) => { c.controls[0].verification.needs_your_go = false; })).toEqual(['order CTRL-IR-01 verification.needs_your_go']);
        expect(broken((c) => { delete c.controls[0].verification.needs_your_go; })).toEqual(['order CTRL-IR-01 verification.needs_your_go']);
        expect(broken((c) => { Object.assign(c.controls[0].verification, { method: 'A person reads the list.', needs_your_go: false }); })).toEqual([]);
    });

    it('a guide\'s step that changes something or tells somebody outside waits for a go', () => {
        const step = (edit: Loose) => broken((c) => { Object.assign(c.guides[0].steps[0], edit); });
        expect(step({ text: 'Send the notice to the authority.' })).toEqual(['order GUIDE-INCIDENT steps[0].needs_your_go']);
        expect(step({ text: 'Send the notice to the authority.', needs_your_go: true })).toEqual([]);
        expect(step({ needs_your_go: undefined })).toEqual(['order GUIDE-INCIDENT steps[0].needs_your_go']);
    });

    it.each([
        ['a guide\'s step', (c: Loose) => { c.guides[0].steps[0].text = 'Tell the authority within 72 hours.'; }, 'figure GUIDE-INCIDENT steps[0].text'],
        ['when a guide is for', (c: Loose) => { c.guides[0].when = 'You have thirty days.'; }, 'figure GUIDE-INCIDENT when'],
        ['a form\'s help', (c: Loose) => { c.forms[0].fields[0].help = 'Article 33 asks for it.'; }, 'figure FORM-INCIDENT fields[0].help'],
    ])('a legal figure stays in its record, and is not repeated in %s', (_what, edit, problem) => {
        expect(broken(edit)).toEqual([problem]);
    });

    it('CONTROL: the record itself says it', () => {
        expect(valid().obligations[0]!.deadlines[0]!.within).toBe('72 hours');
        expect(broken((c) => { c.requirements[0].summary = 'Tell the authority within 72 hours.'; })).toEqual([]);
    });

    it('a step fills fields that its form has', () => {
        expect(broken((c) => { c.guides[0].steps[0].fills[0].keys.push('second_alert'); })).toEqual(['field GUIDE-INCIDENT steps[0].fills[0].keys[1]']);
        expect(broken((c) => { c.guides[0].steps[0].fills[0].keys = []; })).toEqual(['blank GUIDE-INCIDENT steps[0].fills[0].keys']);
        expect(broken((c) => { c.guides[0].steps[0].fills[0].form_id = 'FORM-GONE'; })).toEqual(['link GUIDE-INCIDENT steps[0].fills[0].form_id']);
        expect(broken((c) => { c.guides[0].steps[0].fills[0].form_id = 'CTRL-IR-01'; })).toEqual(['link GUIDE-INCIDENT steps[0].fills[0].form_id']);
        expect(broken((c) => { delete c.guides[0].steps[0].fills; })).toEqual([]);
    });

    it('CONTROL: a control no repo shows anything about has no repo signals', () => {
        expect(broken((c) => { c.controls[0].repo_signals = []; })).toEqual([]);
    });

    it('a question two obligations share has the same words in both', () => {
        const second = (c: Loose) => {
            const o = { ...structuredClone(c.obligations[0]), id: 'OBL-SECOND' };
            c.obligations.push(o);
            return o;
        };
        expect(broken((c) => { second(c); })).toEqual([]);
        expect(broken((c) => { second(c).questions[0].ask = 'Do you sell in Exampleland?'; })).toEqual(['question OBL-SECOND questions[0]']);
        // Why a no rules it out is each obligation's own.
        expect(broken((c) => { second(c).questions[0].no_means = 'It is for sellers there.'; })).toEqual([]);
    });

    it('a question is asked once in an obligation', () => {
        expect(broken((c) => { c.obligations[0].questions.push(c.obligations[0].questions[0]); })).toEqual(['question OBL-EXAMPLE questions[1]']);
    });

    it('a form\'s fields have one key each', () => {
        expect(broken((c) => { c.forms[0].fields[1].key = 'first_alert'; })).toEqual(['field FORM-INCIDENT fields[1].key']);
    });
});

describe('the types say the same before anything runs', () => {
    it('a volatile record without its recheck date, and a link to the wrong kind, do not typecheck', () => {
        // @ts-expect-error a volatile record needs recheck_by
        const dated: Dated = { as_of: '2026-11-03', volatile: true };
        // @ts-expect-error a control supports requirements, not obligations
        const ids: Control['requirement_ids'] = ['OBL-EXAMPLE'];
        expect([dated.volatile, ids.length]).toEqual([true, 1]);
    });
});

describe('the graph is derived from the links', () => {
    const graph = complianceGraph(valid());

    it('has every record, and each link once', () => {
        expect([...graph.records.keys()]).toEqual(['OBL-EXAMPLE', 'REQ-EXAMPLE-01', 'REQ-EXAMPLE-02', 'CTRL-IR-01', 'GUIDE-INCIDENT', 'FORM-INCIDENT', 'SRC-EXAMPLE-ACT', 'SRC-EXAMPLE-FAQ', 'SRC-GENIE']);
        // The obligation cites the act for itself and again for its deadline.
        expect(graph.links.map((l) => `${l.from} ${l.type} ${l.to}`)).toEqual([
            'OBL-EXAMPLE cites SRC-EXAMPLE-ACT',
            'OBL-EXAMPLE cites SRC-EXAMPLE-FAQ',
            'REQ-EXAMPLE-01 cites SRC-EXAMPLE-ACT',
            'REQ-EXAMPLE-01 part_of OBL-EXAMPLE',
            'REQ-EXAMPLE-02 cites SRC-EXAMPLE-ACT',
            'REQ-EXAMPLE-02 part_of OBL-EXAMPLE',
            'CTRL-IR-01 cites SRC-GENIE',
            'CTRL-IR-01 supports REQ-EXAMPLE-01',
            'GUIDE-INCIDENT cites SRC-GENIE',
            'GUIDE-INCIDENT uses OBL-EXAMPLE',
            'GUIDE-INCIDENT uses CTRL-IR-01',
            'GUIDE-INCIDENT uses FORM-INCIDENT',
            'FORM-INCIDENT cites SRC-GENIE',
            'FORM-INCIDENT about REQ-EXAMPLE-01',
        ]);
    });

    it('answers both ways: which controls support a requirement, and which requirement has none', () => {
        const controls = (id: 'REQ-EXAMPLE-01' | 'REQ-EXAMPLE-02') => graph.to(id).filter((l) => l.type === 'supports').map((l) => l.from);
        expect(controls('REQ-EXAMPLE-01')).toEqual(['CTRL-IR-01']);
        expect(controls('REQ-EXAMPLE-02')).toEqual([]);
        expect(graph.from('CTRL-IR-01').map((l) => l.to)).toEqual(['SRC-GENIE', 'REQ-EXAMPLE-01']);
        // Cited twice by the obligation, listed once.
        expect(graph.to('SRC-EXAMPLE-ACT').map((l) => l.from)).toEqual(['OBL-EXAMPLE', 'REQ-EXAMPLE-01', 'REQ-EXAMPLE-02']);
    });
});
