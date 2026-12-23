import type { Guide } from '../types.js';
import { changing } from './sources.js';

/**
 * THE GUIDES (Tynn #507): a task somebody has, in a few steps. "You" is the person. What a law or scheme says is in the
 * records a step names and is not repeated here: no deadline, no amount. How to go about it is our own judgement.
 */
export const GUIDES: readonly Guide[] = [
    {
        id: 'GUIDE-QUESTIONNAIRE', title: 'A customer sent a security questionnaire', ...changing('2026-12-23', '2027-01-31'),
        when: 'A customer, or one you want to win, asks how you protect their data, or for a report.',
        steps: [
            {
                title: 'Find out what they need', needs_your_go: true,
                text: 'Write down which of your services they mean, which report or scheme they ask for, by when they want it, and what their contract would ask of you. Often a few of the questions decide, and the rest is a form: ask them which. An agent may draft that question, and never contacts them.',
                refs: ['CTRL-GOV-04'],
                fills: [{ form_id: 'FORM-CUSTOMER-REVIEW', keys: ['customer', 'service', 'asked_for', 'wanted_by', 'data'] }],
            },
            {
                title: 'See what each question is about', needs_your_go: false,
                text: 'Take a question that asks several things apart. Match each part with the law or scheme it is about. Some ask for a thing that does not exist, such as a certificate for SOC 2: the record has the honest answer. Laws you never looked at stay open until you have.',
                refs: ['OBL-SOC2', 'OBL-ISO27001', 'OBL-GDPR', 'OBL-HIPAA', 'OBL-PCI-DSS'],
            },
            {
                title: 'Answer from what you can show', needs_your_go: false,
                text: 'Yes means: it works today, for all the question asks about, and you can show it. Else it is Partly, with what is left out. What is planned is Planned, and never a yes. What nobody looked at is Not checked. An agent can draft answers from the repo, but a repo shows only a part: each control says what it cannot show.',
                refs: ['CTRL-IAM-01', 'CTRL-IAM-02', 'CTRL-TENANT-01', 'CTRL-DATA-02', 'CTRL-DATA-04', 'CTRL-APP-02', 'CTRL-APP-04', 'CTRL-CLOUD-03', 'CTRL-DETECT-01', 'CTRL-IR-01', 'CTRL-BCDR-02', 'CTRL-VENDOR-01', 'CTRL-AI-01'],
                fills: [{ form_id: 'FORM-CUSTOMER-ANSWER', keys: ['question', 'service', 'state', 'answer', 'evidence', 'exceptions', 'reason', 'owner', 'look_again'] }],
            },
            {
                title: 'Deal with the gaps in the open', needs_your_go: false,
                text: 'For each No, Partly and Planned, write who works on it and what comes next. Promise a day only if the person who does the work agrees. A gap you name yourself costs less than one the customer finds.',
                refs: ['CTRL-GOV-02'],
                fills: [{ form_id: 'FORM-CONTROL-STATE', keys: ['control', 'state', 'owner', 'next_step', 'next_by'] }],
            },
            {
                title: 'Choose what you may show them', needs_your_go: false,
                text: 'Some reports may be read only by certain people: look at the record before you pass one on. Of a test of your product, a summary does. Take out names, keys and anything of other customers.',
                refs: ['OBL-SOC2', 'CTRL-APP-04', 'CTRL-VENDOR-02'],
            },
            {
                title: 'Have it approved, then send it', needs_your_go: true,
                text: 'Somebody who can answer for the service reads every answer and approves it, because an answer can become part of the contract. An agent may prepare the text, and never sends it. Keep a copy, and look at the answers again when the product changes or their day has come.',
                refs: ['CTRL-GOV-04'],
                fills: [{ form_id: 'FORM-CUSTOMER-ANSWER', keys: ['approved'] }, { form_id: 'FORM-CUSTOMER-REVIEW', keys: ['cannot_promise', 'decided_by'] }],
            },
        ],
        source_ids: ['SRC-GENIE'],
    },
    {
        id: 'GUIDE-INCIDENT-CLOCKS', title: 'We had an incident: which clocks are running', ...changing('2026-12-23', '2027-01-31'),
        when: 'Something went wrong, or may have: somebody got in, data went to the wrong place, or the service was down.',
        steps: [
            {
                title: 'Write down what you know, and since when', needs_your_go: false,
                text: 'Do it now, before the memory fades: what you noticed first, who learned what and when, each with the time zone. Keep what you know apart from what you guess. Clocks are counted from these moments.',
                refs: [],
                fills: [{ form_id: 'FORM-INCIDENT', keys: ['name', 'lead', 'first_sign', 'known_when', 'facts', 'guesses'] }],
            },
            {
                title: 'Stop the harm, keep the evidence, get legal advice', needs_your_go: true,
                text: 'Do this at the same time as the rest. Whoever you named for it decides what is cut off. Collect first what disappears first, unless waiting does more harm. Get legal advice early: this guide is none, and legal analysis may have to be kept apart from the log. An agent may write down the steps and look at copies, but does not cut off, change or delete anything without your yes.',
                refs: ['CTRL-IR-01', 'CTRL-IR-02'],
                fills: [{ form_id: 'FORM-INCIDENT', keys: ['contained', 'evidence'] }],
            },
            {
                title: 'Find out whom it touches', needs_your_go: false,
                text: 'Which services, which customers, what kind of data, of people in which countries. For each, say whether it is your own data or a customer\'s that you handle: who has to be told depends on it. What you cannot tell yet goes on the list of open questions.',
                refs: ['REQ-GDPR-PROCESSOR', 'REQ-HIPAA-CONTRACTS', 'CTRL-PRIV-01', 'CTRL-DETECT-01'],
                fills: [{ form_id: 'FORM-INCIDENT', keys: ['services', 'customers', 'data', 'open_questions'] }],
            },
            {
                title: 'Go through each law by itself', needs_your_go: false,
                text: 'Answer the questions of each of these. One you cannot answer stays open: that is not a no. For each that applies, read its deadlines: who tells whom, from which moment, by when. They differ, and more than one can run at the same time. The list is not every law there is: your country, state or trade may have its own.',
                refs: ['OBL-GDPR', 'OBL-NIS2', 'OBL-DORA', 'OBL-EU-CRA', 'OBL-HIPAA', 'OBL-CA-BREACH', 'OBL-FTC-HBNR', 'OBL-FTC-SAFEGUARDS', 'OBL-US-BANK-SERVICE', 'OBL-SEC-REG-SP', 'OBL-CMMC'],
            },
            {
                title: 'Go through your contracts', needs_your_go: false,
                text: 'Read what you promised the customers it touches, the bank or company that handles your payments, your insurer and your suppliers. A contract can have a shorter clock than the law, and can start it at a suspicion.',
                refs: ['OBL-PCI-DSS', 'REQ-GDPR-PROCESSOR', 'REQ-DORA-CONTRACT', 'CTRL-GOV-04', 'CTRL-VENDOR-01'],
            },
            {
                title: 'Fill one form for each deadline, the shortest first', needs_your_go: false,
                text: 'One law can have several for one incident: NIS2, DORA and the Cyber Resilience Act want a first report, a fuller one and a final one. Count from the earliest moment that could be the start, until the person who decides says it is another. Show how you counted, and in which time zone. If you do not know yet whether a clock has started, fill the form all the same, with what is missing and who finds it out.',
                refs: ['CTRL-IR-03', 'OBL-NIS2', 'OBL-DORA', 'OBL-EU-CRA'],
                fills: [{ form_id: 'FORM-NOTICE', keys: ['rule', 'who', 'whom', 'trigger', 'from_moment', 'due', 'missing', 'state', 'reason'] }],
            },
            {
                title: 'Decide, and tell them', needs_your_go: true,
                text: 'A named person decides for each clock, and writes down why, also when nobody is told. Some rules want a first report early and the rest later, so do not wait until you know everything. An agent may draft a notice, and never sends one or decides that none is needed.',
                refs: ['CTRL-IR-03', 'REQ-GDPR-BREACH'],
                fills: [{ form_id: 'FORM-NOTICE', keys: ['decided_by', 'draft', 'sent_on', 'receipt'] }],
            },
            {
                title: 'Afterwards, learn from it', needs_your_go: false,
                text: 'Look for what let it happen and what noticed it late, not for somebody to blame. Each fix has an owner and is tested. Look at your list of clocks again too: was one missing?',
                refs: ['CTRL-IR-04'],
                fills: [{ form_id: 'FORM-INCIDENT', keys: ['lessons', 'fixes'] }],
            },
        ],
        source_ids: ['SRC-NIST-61', 'SRC-GENIE'],
    },
    {
        id: 'GUIDE-CARD-PAYMENTS', title: 'We\'re taking card payments', ...changing('2026-12-23', '2027-01-31'),
        when: 'You take payments by card, or are about to, yourself or for your customers.',
        steps: [
            {
                title: 'Draw the way of a card number', needs_your_go: false,
                text: 'From the page where it is typed to the receipt: whose page is it, whose form, which scripts are on it, which servers see the number. Do the same for the phone, mail and the support desk. An agent can read this in the code; what people do at the desk only you know.',
                refs: ['OBL-PCI-DSS', 'REQ-PCI-SCOPE', 'CTRL-DATA-01'],
                fills: [{ form_id: 'FORM-SCOPE', keys: ['service', 'data', 'places', 'suppliers', 'left_out'] }],
            },
            {
                title: 'Find the case that is yours', needs_your_go: false,
                text: 'The payment company makes the whole payment page or form: SAQ A. Your own site makes part of it: SAQ A-EP. Card numbers reach your servers: the next record. You take or protect payments for other companies: the one after. Two ways of paying can be two cases. Your bank or payment company says what you have to show.',
                refs: ['REQ-PCI-SAQ-A', 'REQ-PCI-SAQ-A-EP', 'REQ-PCI-RAW-CARD', 'REQ-PCI-SAQ-D-SP'],
            },
            {
                title: 'Touch less card data', needs_your_go: true,
                text: 'If card numbers reach your systems, look at whether the payment company\'s own page or form would do. It changes how customers pay, so it is your decision. An agent may write the plan and a pull request, and never changes the live payment flow.',
                refs: ['REQ-PCI-RAW-CARD', 'REQ-PCI-SCOPE', 'CTRL-APP-01', 'CTRL-APP-03'],
            },
            {
                title: 'Look where card data should not be', needs_your_go: false,
                text: 'Logs, error reports, support tickets, recordings, exports and old tables. The card\'s verification code is never kept after the payment. An agent can look in the code for places that may write it; you look in the stores themselves. If there is some, write down where it is and since when, never the number, and see the last step.',
                refs: ['REQ-PCI-CVV', 'CTRL-DATA-01', 'CTRL-DETECT-01'],
            },
            {
                title: 'See what else your case asks for', needs_your_go: true,
                text: 'Read the records for scans from outside, for the scripts on the payment page, and for what came into force later: an old checklist leaves that out. Ask the payment company for its own current proof, and for what it leaves to you. An agent may draft that question, and never contacts them.',
                refs: ['REQ-PCI-SAQ-A', 'REQ-PCI-ASV', 'REQ-PCI-IN-FORCE', 'CTRL-CLOUD-03', 'CTRL-VENDOR-02'],
                fills: [{ form_id: 'FORM-EVIDENCE', keys: ['name', 'controls', 'service', 'from_system', 'collected_on', 'location'] }, { form_id: 'FORM-VENDOR', keys: ['supplier', 'service', 'proof', 'left_to_you'] }],
            },
            {
                title: 'Fill in the form, and hand it over', needs_your_go: true,
                text: 'Get the current form from your bank, your payment company or the PCI council. Who signs it says that it is true. An agent may draft the answers from your evidence, and never signs or submits it. Keep a copy with the evidence.',
                refs: ['OBL-PCI-DSS', 'CTRL-GOV-03'],
            },
            {
                title: 'If card data may have got out', needs_your_go: false,
                text: 'Card data that was kept, seen or taken where it should not be is an incident: go to that guide. Your contract with the bank or payment company says whom to call.',
                refs: ['GUIDE-INCIDENT-CLOCKS', 'OBL-PCI-DSS'],
            },
        ],
        source_ids: ['SRC-PCI-SAQ-A-OR-EP', 'SRC-PCI-SAQ-A-EP', 'SRC-PCI-1578', 'SRC-GENIE'],
    },
];
