import type { Obligation } from '../types.js';
import { changing, checked } from './sources.js';

/**
 * THE OBLIGATIONS (Tynn #505): laws, contract schemes, attestations and standards a SaaS company meets. In our words,
 * and each fact from the source it cites. A clock that is not here was looked for and not found.
 */

export const OBLIGATIONS: readonly Obligation[] = [
    // Reports and certificates customers ask for
    {
        id: 'OBL-SOC2', title: 'SOC 2', nature: 'attestation', also_called: ['SOC2'], ...changing('2026-12-22', '2027-03-31'),
        summary: 'A report by an independent CPA firm on a service company\'s controls, against the AICPA\'s trust services criteria. Security is always in it; availability, processing integrity, confidentiality and privacy are chosen. New criteria for 2027 were published as a draft in November 2026; until they are final, the present ones count.',
        applies_to: 'Service companies whose customers, mostly in the United States, ask for it. No law asks for it.',
        questions: [{ id: 'Q-SOC2-ASKED', ask: 'Do customers, or a contract, ask you for a SOC 2 report?', no_means: 'SOC 2 is done because somebody asks for it.' }],
        deadlines: [],
        answers: [
            { ask: 'Is SOC 2 a certification?', also_with: ['report'], answer: 'SOC 2 is a report by an auditor, and not a certification. In this attestation report a CPA firm gives its opinion on your description and your controls. Nobody issues a certificate.', see: ['REQ-SOC2-DESCRIPTION', 'REQ-SOC2-PERIOD', 'OBL-ISO27001'], limits: 'Drafts for 2027 would change the criteria a report is held to. The drafts themselves were not read.', source_ids: ['SRC-SOC2-GUIDE', 'SRC-SOC2-DRAFT'] },
            { ask: 'May we publish our SOC 2 report?', answer: 'Its use is restricted to readers who know the service, such as customers and their auditors. A SOC 3 report is the one for everybody.', source_ids: ['SRC-SOC2-GUIDE', 'SRC-SOC3'] },
            { ask: 'What is the difference between Type 1 and Type 2?', answer: 'Type 1 looks at the design of the controls on one day. Type 2 also looks at whether they worked over a period.', source_ids: ['SRC-SOC2-GUIDE'] },
        ],
        source_ids: ['SRC-SOC2-GUIDE', 'SRC-SOC3', 'SRC-SOC2-DRAFT'],
    },
    {
        id: 'OBL-ISO27001', title: 'ISO/IEC 27001', nature: 'certification', also_called: ['ISO 27001', 'ISO27001', '27001'], ...checked('2026-12-22'),
        summary: 'A standard for managing information security: a management system driven by risk, with a list of possible controls in Annex A. A certification body can issue a certificate for it. The edition in use is 2022.',
        applies_to: 'Any organization that chooses it, or whose customers ask for the certificate.',
        questions: [{ id: 'Q-ISO27001-ASKED', ask: 'Do customers ask you for an ISO/IEC 27001 certificate, or have you chosen to work by the standard?', no_means: 'ISO/IEC 27001 is a choice, or something a customer asks for.' }],
        deadlines: [],
        answers: [
            { ask: 'Is a certificate for the 2013 edition still good?', answer: 'No. The move to the 2022 edition ended on 31 October 2025, and every certificate for the 2013 edition had to expire or be withdrawn by then.', source_ids: ['SRC-ISO27001-MOVE'] },
            { ask: 'Must we have every control in Annex A?', answer: 'No. You choose controls from your risks, also from outside Annex A, compare them with Annex A, and give the reason for what you left out.', source_ids: ['SRC-ISO27001-SOA', 'SRC-ISO27001-MOVE'] },
        ],
        source_ids: ['SRC-ISO27001-MOVE', 'SRC-ISO27001-SOA'],
    },
    {
        id: 'OBL-ISO27701', title: 'ISO/IEC 27701', nature: 'certification', also_called: ['ISO 27701', 'ISO27701', '27701'], ...changing('2026-12-22', '2027-10-31'),
        summary: 'A standard for managing privacy. Since the 2025 edition it stands on its own; before, it was an extension of ISO/IEC 27001. Certificates are moving to the new edition: the UK accreditation body wants certification bodies moved by 31 October 2027 and their clients by 31 October 2028.',
        applies_to: 'Organizations that decide about personal data or handle it for others, and choose the standard.',
        questions: [{ id: 'Q-ISO27701-ASKED', ask: 'Do customers ask you for an ISO/IEC 27701 certificate, or have you chosen to work by the standard?', no_means: 'ISO/IEC 27701 is a choice, or something a customer asks for.' }],
        deadlines: [],
        source_ids: ['SRC-ISO27701-MOVE'],
    },
    {
        id: 'OBL-ISO42001', title: 'ISO/IEC 42001', nature: 'certification', also_called: ['ISO 42001', 'ISO42001', '42001'], ...checked('2026-12-22'),
        summary: 'A standard for managing how an organization builds, offers or uses AI. The edition is 2023.',
        applies_to: 'Organizations that offer or use products with AI in them, and choose the standard.',
        questions: [{ id: 'Q-ISO42001-ASKED', ask: 'Do you offer or use AI, and do customers ask for ISO/IEC 42001, or have you chosen it?', no_means: 'ISO/IEC 42001 is a choice, or something a customer asks for.' }],
        deadlines: [],
        source_ids: ['SRC-ISO42001'],
    },
    {
        id: 'OBL-ISO-CLOUD', title: 'ISO/IEC 27017 and 27018', nature: 'voluntary', also_called: ['ISO/IEC 27017', 'ISO/IEC 27018', 'ISO 27017', 'ISO 27018', '27017', '27018'], ...checked('2026-11-03'),
        summary: 'Two sets of guidance on top of information security management: 27017 (edition 2026) for cloud services, for the provider and the customer, and 27018 (edition 2025) for personal data that a public cloud handles for its customers.',
        applies_to: 'Cloud providers and their customers who choose them, usually beside ISO/IEC 27001.',
        questions: [{ id: 'Q-ISO-CLOUD-ASKED', ask: 'Do you offer or use cloud services, and do customers ask about ISO/IEC 27017 or 27018, or have you chosen them?', no_means: 'These two are a choice, or something a customer asks for.' }],
        deadlines: [],
        source_ids: ['SRC-ISO-CLOUD', 'SRC-ISO-CLOUD-PRIVACY'],
    },
    {
        id: 'OBL-HITRUST', title: 'HITRUST', nature: 'certification', ...changing('2026-12-22', '2027-04-15'),
        summary: 'An assessment scheme, asked for mostly in US health care, with three levels: e1, i1 and r2. The certificate lasts one year for e1 and i1, two for r2. In version 11.9 the e1 has 44 requirement statements by HITRUST\'s advisory (its product page still says 43) and the i1 has 182. New e1 and i1 assessments on version 11.8 stop on 31 December 2026, and those begun can be handed in until 31 March 2027.',
        applies_to: 'Companies whose customers, often hospitals and health insurers, ask for a HITRUST certificate.',
        questions: [{ id: 'Q-HITRUST-ASKED', ask: 'Does a customer ask you for a HITRUST certificate?', no_means: 'HITRUST is done because a customer asks for it.' }],
        deadlines: [],
        answers: [
            { ask: 'Does HIPAA require HITRUST?', also_with: ['certificate'], answer: 'No. HIPAA is law, and HITRUST is a private scheme with its own certificate. The HIPAA rules do not name HITRUST. They ask for a risk analysis, and for an evaluation of your safeguards from time to time. A customer can still ask for HITRUST in its contract with you.', see: ['OBL-HIPAA', 'REQ-HIPAA-SAFEGUARDS', 'REQ-HITRUST-LEVEL'], limits: 'We searched Parts 160 and 164 of the rules, and not every other federal or state law. Nothing we found there gives a HITRUST certificate a legal effect.', source_ids: ['SRC-HIPAA-RULES', 'SRC-HIPAA-WHO', 'SRC-HITRUST-LEVELS'] },
        ],
        source_ids: ['SRC-HITRUST-HANDBOOK', 'SRC-HITRUST-119', 'SRC-HITRUST-118', 'SRC-HITRUST-LEVELS'],
    },
    {
        id: 'OBL-FEDRAMP', title: 'FedRAMP', nature: 'certification', ...changing('2026-12-22', '2027-05-31'),
        summary: 'The US government\'s way of assessing cloud services before agencies use them. It is moving from the Rev5 path to 20x, and its Consolidated Rules for 2026 are mandatory from 1 January 2027.',
        applies_to: 'Cloud services that US federal agencies use, or that want to sell to them.',
        questions: [{ id: 'Q-US-AGENCY', ask: 'Do US federal agencies use your cloud service, or do you want to sell it to them?', no_means: 'FedRAMP is for cloud services that federal agencies use.' }],
        deadlines: [],
        answers: [{ ask: 'Do we need an agency as a sponsor?', answer: 'It depends on the path. 20x does not start with one, and some Rev5 services have a way without one too.', source_ids: ['SRC-FEDRAMP-SPONSOR', 'SRC-FEDRAMP-NOTICE'] }],
        source_ids: ['SRC-FEDRAMP-NOTICE', 'SRC-FEDRAMP-DATES', 'SRC-FEDRAMP-20X'],
    },

    // Frameworks to work by
    {
        id: 'OBL-NIST-CSF', title: 'NIST Cybersecurity Framework 2.0', nature: 'voluntary', also_called: ['NIST CSF', 'NIST Cybersecurity Framework', 'CSF 2.0'], ...checked('2026-12-22'),
        summary: 'Outcomes for managing cyber risk, in six functions: Govern, Identify, Protect, Detect, Respond, Recover. It says what to reach, not how.',
        applies_to: 'Anybody who wants a common way to describe cyber risk. US federal agencies must use it, and some companies ask it of their suppliers.',
        questions: [{ id: 'Q-NIST-CSF-CHOSEN', ask: 'Have you chosen the NIST Cybersecurity Framework, or does a customer ask for it?', no_means: 'Outside US federal agencies the framework is a choice.' }],
        deadlines: [],
        answers: [{ ask: 'Can we get a NIST certificate for it?', answer: 'No. NIST offers no certifications or endorsements for the framework, and plans none.', source_ids: ['SRC-NIST-CSF-FAQ'] }],
        source_ids: ['SRC-NIST-CSF', 'SRC-NIST-CSF-FAQ'],
    },
    {
        id: 'OBL-NIST-SSDF', title: 'NIST Secure Software Development Framework', nature: 'voluntary', also_called: ['NIST SSDF', 'SSDF', 'SP 800-218'], ...changing('2026-12-22', '2027-06-30'),
        summary: 'Practices for building software with fewer vulnerabilities, NIST SP 800-218. Version 1.1 is the final one; version 1.2 has been a draft since December 2025.',
        applies_to: 'Teams that build software and choose it, or whose customers ask how they build.',
        questions: [{ id: 'Q-SSDF-CHOSEN', ask: 'Do you build software, and have you chosen the SSDF or does a customer ask for it?', no_means: 'The SSDF is a choice, or something a customer asks for.' }],
        deadlines: [],
        source_ids: ['SRC-NIST-SSDF', 'SRC-NIST-SSDF-LIST'],
    },
    {
        id: 'OBL-OWASP-ASVS', title: 'OWASP ASVS', nature: 'voluntary', also_called: ['ASVS'], ...checked('2026-12-22'),
        summary: 'A list of requirements for web applications and services that can be tested one by one. The stable release is 5.0.0, of 30 May 2025.',
        applies_to: 'Teams that build web applications and want something to test against.',
        questions: [{ id: 'Q-ASVS-CHOSEN', ask: 'Do you build a web application or service, and do you want, or does a customer want, a list to test it against?', no_means: 'ASVS is a choice, for web applications and services.' }],
        deadlines: [],
        answers: [{ ask: 'Is the OWASP Top 10 enough?', answer: 'The Top 10 makes people aware of the most common risks. To test an application, use ASVS: it has the single requirements.', source_ids: ['SRC-OWASP-TOP10', 'SRC-ASVS'] }],
        source_ids: ['SRC-ASVS', 'SRC-ASVS-RELEASE', 'SRC-OWASP-TOP10'],
    },
    {
        id: 'OBL-CIS-CONTROLS', title: 'CIS Controls v8.1', nature: 'voluntary', also_called: ['CIS Controls', 'CIS'], ...checked('2026-12-22'),
        summary: '153 safeguards in three groups: 56 in IG1, 74 more in IG2, and all of them in IG3. IG1 is meant as the start for everybody.',
        applies_to: 'Any organization that wants to know what to do first.',
        questions: [{ id: 'Q-CIS-CHOSEN', ask: 'Have you chosen the CIS Controls, or does a customer or insurer ask for them?', no_means: 'The CIS Controls are a choice.' }],
        deadlines: [],
        source_ids: ['SRC-CIS', 'SRC-CIS-IG3'],
    },

    // Contracts
    {
        id: 'OBL-PCI-DSS', title: 'PCI DSS', nature: 'contract', also_called: ['PCI'], ...changing('2026-12-22', '2027-06-30'),
        summary: 'The card industry\'s rules for protecting card data, now v4.0.1 (v4.0 ended on 31 December 2024). They reach you through your contracts with the bank or payment company. The next version is being prepared. How you take payments decides how much of it you have to show, and on which form. By when to report a breach is in your contract and the card brands\' own rules, which we did not read.',
        applies_to: 'Everybody who stores, processes or transmits card data, or can affect how it is protected: merchants, and companies that do it for them.',
        questions: [{ id: 'Q-CARD-DATA', ask: 'Do you store, process or transmit payment card data, or can your systems affect how it is protected (your site sends people to a payment page, or shows one)?', no_means: 'No card data, and nothing that can affect it: PCI DSS has nothing to hold on to.' }],
        deadlines: [],
        answers: [
            { ask: 'We use a hosted payment page. Are we free of PCI DSS?', answer: 'No. You have much less to show, often SAQ A, but the site that sends people to the payment page can still affect it. Which form fits depends on who builds that page. If you take payments for other merchants, the merchant forms are not for you.', see: ['REQ-PCI-SAQ-A', 'REQ-PCI-SAQ-A-EP', 'REQ-PCI-SAQ-D-SP', 'REQ-PCI-ASV'], limits: 'The standard and the SAQ A form were not read, only what the council publishes about them. Your bank or the card brand says which form it accepts.', source_ids: ['SRC-PCI-SAQ-A', 'SRC-PCI-SAQ-A-OR-EP', 'SRC-PCI-1578'] },
        ],
        source_ids: ['SRC-PCI-DSS', 'SRC-PCI-401', 'SRC-PCI-NEXT', 'SRC-PCI-FUTURE'],
    },
    {
        id: 'OBL-CMMC', title: 'CMMC and DFARS 252.204-7012', nature: 'contract', also_called: ['CMMC', 'DFARS'], ...changing('2026-12-22', '2027-02-28'),
        summary: 'How the US Department of Defense (now also called Department of War) checks that its contractors protect the information it shares. Phase 2, with assessments by outside assessors, was paused in July 2026 for a review; what came of the review is not known to us. Self-assessment and the contract clauses stay.',
        applies_to: 'Contractors and subcontractors in US defense contracts that handle federal contract information or controlled unclassified information, and cloud services they put it in.',
        questions: [{ id: 'Q-US-DEFENSE', ask: 'Do you work under a US defense contract or subcontract, or do contractors put its information in your service?', no_means: 'CMMC comes with US defense contracts.' }],
        deadlines: [
            { who: 'The contractor', trigger: 'Discovering a cyber incident that affects covered defense information or the systems it is on', notify: 'The Department of Defense', within: 'Rapidly, within 72 hours of discovery', source_ids: ['SRC-DFARS-7012'] },
        ],
        source_ids: ['SRC-CMMC-RULE', 'SRC-CMMC-PAUSE', 'SRC-DFARS-7012'],
    },

    // Law: European Union
    {
        id: 'OBL-GDPR', title: 'GDPR', nature: 'law', also_called: ['General Data Protection Regulation'], ...changing('2026-12-22', '2027-01-31'),
        summary: 'The EU\'s law on personal data. It gives duties to the controller, who decides why and how data is used, and to the processor, who handles it for a controller. A SaaS company is usually a processor for its customers\' data and a controller for its own.',
        applies_to: 'Organizations with an establishment in the EU, for the data handled in its activities, wherever the people are and wherever it is handled; and organizations elsewhere that offer goods or services to people in the EU or monitor what they do there.',
        questions: [{ id: 'Q-EU-PERSONAL-DATA', ask: 'Do you handle personal data in the activities of an establishment in the EU, or, from elsewhere, to offer goods or services to people in the EU or to monitor what they do there?', no_means: 'Neither of the two ways the GDPR reaches an organization fits.' }],
        deadlines: [
            { who: 'Controller', trigger: 'Becoming aware of a personal data breach, unless it is unlikely to be a risk to people', notify: 'The supervisory authority', within: 'Without undue delay and, where feasible, within 72 hours; if later, with the reasons', source_ids: ['SRC-GDPR', 'SRC-EDPB-BREACH'] },
            { who: 'Controller with no establishment in the EU', trigger: 'Becoming aware of a personal data breach, unless it is unlikely to be a risk to people', notify: 'Every supervisory authority where affected people live', within: 'Without undue delay and, where feasible, within 72 hours; if later, with the reasons', source_ids: ['SRC-EDPB-BREACH'] },
            { who: 'Controller', trigger: 'A breach that is likely to be a high risk to people', notify: 'The people affected', within: 'Without undue delay', source_ids: ['SRC-GDPR'] },
            { who: 'Processor', trigger: 'Becoming aware of a personal data breach', notify: 'The controller', within: 'Without undue delay: the law gives no number of hours, the contract often does', source_ids: ['SRC-GDPR'] },
            { who: 'Controller', trigger: 'A person asks for their data, its correction, its erasure or another right', notify: 'The person who asked', within: 'Without undue delay and within one month; up to two further months for hard cases, said within the first month', source_ids: ['SRC-GDPR'] },
        ],
        answers: [
            { ask: 'Is the breach deadline 96 hours?', answer: 'No. That is a proposal (the Digital Omnibus), and it was still with the Parliament in December 2026. The law still says 72 hours.', source_ids: ['SRC-EU-OMNIBUS', 'SRC-EU-OMNIBUS-STATUS', 'SRC-GDPR'] },
            { ask: 'We are under 1,000 people. Do we still need records of processing?', answer: 'Today yes, in nearly every case. A relief for under 1,000 was signed on 16 December 2026 and counts from the twentieth day after its publication, which was still to come when we looked. It leaves out processing that is likely to be a high risk.', source_ids: ['SRC-EU-SMALL-MIDCAP', 'SRC-EU-SMALL-MIDCAP-STATUS', 'SRC-GDPR'] },
            { ask: 'When are we "aware" of a breach?', answer: 'When you have a reasonable degree of certainty that personal data was compromised. A controller is aware once its processor has told it.', source_ids: ['SRC-EDPB-BREACH'] },
        ],
        source_ids: ['SRC-GDPR', 'SRC-EDPB-BREACH', 'SRC-EDPB-TRANSFERS', 'SRC-EU-OMNIBUS', 'SRC-EU-OMNIBUS-STATUS'],
    },
    {
        id: 'OBL-NIS2', title: 'NIS2', nature: 'law', also_called: ['NIS 2'], ...changing('2026-12-22', '2027-03-31'),
        summary: 'The EU\'s directive on cybersecurity for important sectors: measures against risk, a management that answers for them, and reports of significant incidents. Each member state has its own law for it, which can ask for more.',
        applies_to: 'Listed kinds of organizations in the EU. Cloud computing is one, and the directive names SaaS as a form of it. As a rule only medium-sized or larger organizations are in; a few kinds are in whatever their size.',
        questions: [{ id: 'Q-NIS2-ENTITY', ask: 'Do you offer services in the EU in a sector NIS2 lists (cloud and SaaS, managed services, online marketplaces and others), and are you medium-sized or larger, or of a kind that counts whatever its size?', no_means: 'NIS2 is for the kinds and sizes it lists. Customers it covers may still ask things of you by contract.' }],
        deadlines: [
            { who: 'The entity', trigger: 'Becoming aware of a significant incident', notify: 'The CSIRT or the competent authority', within: 'Early warning without undue delay and within 24 hours', source_ids: ['SRC-NIS2'] },
            { who: 'The entity', trigger: 'Becoming aware of a significant incident', notify: 'The CSIRT or the competent authority', within: 'Incident notification without undue delay and within 72 hours', source_ids: ['SRC-NIS2'] },
            { who: 'The entity, when it provides trust services such as electronic signatures', trigger: 'Becoming aware of a significant incident that affects them', notify: 'The CSIRT or the competent authority', within: 'Incident notification without undue delay and within 24 hours, not 72', source_ids: ['SRC-NIS2'] },
            { who: 'The entity', trigger: 'The incident notification was sent', notify: 'The CSIRT or the competent authority', within: 'Final report within one month of the incident notification', source_ids: ['SRC-NIS2'] },
            { who: 'The entity', trigger: 'A significant incident that is likely to harm the service people receive', notify: 'The recipients of the service, where appropriate', within: 'Without undue delay', source_ids: ['SRC-NIS2'] },
        ],
        answers: [
            { ask: 'Is NIS2 about to change?', answer: 'Two texts would change it, and neither is law. A proposal of January 2026 would take micro and small DNS providers out, count companies up to the small mid-cap size as important and not essential, and ask what is reported about ransomware. The Digital Omnibus would send reports through a national entry point; in the Council\'s text the 24 and 72 hours stay.', source_ids: ['SRC-NIS2-PROPOSAL', 'SRC-NIS2-PROPOSAL-STATUS', 'SRC-EU-OMNIBUS', 'SRC-EU-OMNIBUS-STATUS'] },
        ],
        source_ids: ['SRC-NIS2', 'SRC-NIS2-DIGITAL'],
    },
    {
        id: 'OBL-DORA', title: 'DORA', nature: 'law', also_called: ['Digital Operational Resilience Act'], ...changing('2026-12-22', '2027-06-30'),
        summary: 'The EU\'s law on digital resilience of banks, insurers, investment firms and other financial entities, in use since 17 January 2025. It reaches their software suppliers mostly through the contract, which must have certain terms.',
        applies_to: 'Financial entities in the EU, and through their contracts the companies that give them software and other ICT services.',
        questions: [{ id: 'Q-EU-FINANCE', ask: 'Are you a financial entity in the EU, or do you supply software or other ICT services to one?', no_means: 'DORA is about financial entities in the EU and their ICT suppliers.' }],
        deadlines: [
            { who: 'The financial entity', trigger: 'Classifying an ICT incident as major', notify: 'Its competent authority', within: 'First report within 4 hours of classifying it, and within 24 hours of becoming aware of it', source_ids: ['SRC-DORA-REPORTS'] },
            { who: 'The financial entity that classifies it later', trigger: 'Classifying an ICT incident as major when more than 24 hours have passed since becoming aware of it', notify: 'Its competent authority', within: 'First report within 4 hours of classifying it', source_ids: ['SRC-DORA-REPORTS'] },
            { who: 'The financial entity', trigger: 'The first report was sent', notify: 'Its competent authority', within: 'Intermediate report within 72 hours of the first one', source_ids: ['SRC-DORA-REPORTS'] },
            { who: 'The financial entity', trigger: 'The intermediate report was sent', notify: 'Its competent authority', within: 'Final report within one month of the intermediate one', source_ids: ['SRC-DORA-REPORTS'] },
            { who: 'The ICT supplier', trigger: 'An incident that affects the service', notify: 'The financial entity', within: 'As the contract says; expect hours, because the customer\'s own clock is short', source_ids: ['SRC-DORA'] },
        ],
        answers: [
            { ask: 'Is DORA about to change?', answer: 'The Digital Omnibus, a proposal, would change Article 19: reports would go with the help of a national entry point. In the Council\'s text the times stay.', source_ids: ['SRC-EU-OMNIBUS', 'SRC-EU-OMNIBUS-STATUS'] },
        ],
        source_ids: ['SRC-DORA', 'SRC-DORA-REPORTS'],
    },
    {
        id: 'OBL-EU-DATA-ACT', title: 'EU Data Act', nature: 'law', also_called: ['Data Act'], ...changing('2026-12-22', '2027-01-31'),
        summary: 'Among other things it gives customers of cloud services, SaaS among them, a right to switch to another provider and take their data along. It applies since 12 September 2025.',
        applies_to: 'Providers of data processing services, which includes SaaS, to customers in the EU, wherever the provider is.',
        questions: [{ id: 'Q-EU-CLOUD-CUSTOMERS', ask: 'Do you offer a cloud service, such as SaaS, to customers in the EU?', no_means: 'The switching rules are for cloud services offered to customers in the EU.' }],
        deadlines: [
            { who: 'The provider', trigger: 'The customer\'s notice to switch has ended', notify: 'The customer, who is helped to move', within: 'The move is done within 30 calendar days; the notice itself is at most two months', source_ids: ['SRC-DATA-ACT'] },
            { who: 'The provider', trigger: 'A customer asks to switch, and 30 days is technically unfeasible', notify: 'The customer, with the reasons', within: 'Within 14 working days of the request; the move then takes at most seven months', source_ids: ['SRC-DATA-ACT'] },
        ],
        source_ids: ['SRC-DATA-ACT', 'SRC-EU-OMNIBUS'],
    },
    {
        id: 'OBL-EU-CRA', title: 'EU Cyber Resilience Act', nature: 'law', also_called: ['Cyber Resilience Act', 'CRA'], ...checked('2026-12-22'),
        summary: 'Cybersecurity rules for products with digital elements sold in the EU, such as apps, devices and software people install. Reporting applies since 11 September 2026, the rest from 11 December 2027.',
        applies_to: 'Manufacturers of such products, also of software only. SaaS is mostly outside, unless it does the remote data processing that such a product needs to work.',
        questions: [{ id: 'Q-EU-PRODUCT', ask: 'Do you put a product with digital elements on the EU market (an app, a desktop program, a device), or the remote service it needs to work?', no_means: 'The act is about products. A service used only in the browser is mostly outside.' }],
        deadlines: [
            { who: 'The manufacturer', trigger: 'Becoming aware of an actively exploited vulnerability or a severe incident', notify: 'The CSIRT designated as coordinator, and ENISA', within: 'Early warning without undue delay and within 24 hours', source_ids: ['SRC-CRA'] },
            { who: 'The manufacturer', trigger: 'Becoming aware of an actively exploited vulnerability or a severe incident', notify: 'The CSIRT designated as coordinator, and ENISA', within: 'Notification without undue delay and within 72 hours', source_ids: ['SRC-CRA'] },
            { who: 'The manufacturer', trigger: 'A fix for the vulnerability is available', notify: 'The CSIRT designated as coordinator, and ENISA', within: 'Final report within 14 days', source_ids: ['SRC-CRA'] },
            { who: 'The manufacturer', trigger: 'The notification of a severe incident was sent', notify: 'The CSIRT designated as coordinator, and ENISA', within: 'Final report within one month', source_ids: ['SRC-CRA'] },
            { who: 'The manufacturer', trigger: 'Becoming aware of an actively exploited vulnerability or a severe incident', notify: 'The affected users, and all users where appropriate', within: 'After becoming aware; the act gives no number of hours', source_ids: ['SRC-CRA'] },
        ],
        source_ids: ['SRC-CRA'],
    },

    // Law: United States
    {
        id: 'OBL-CCPA', title: 'CCPA', nature: 'law', also_called: ['CPRA', 'California Consumer Privacy Act'], ...changing('2026-12-22', '2027-12-15'),
        summary: 'California\'s privacy law. It gives people rights over their personal information and businesses duties about it. New rules on risk assessments, cybersecurity audits and automated decisions come in steps between 2026 and 2030.',
        applies_to: 'For-profit businesses that do business in California and pass one of three sizes, and the service providers and contractors that handle personal information for them. Employees and business contacts count as people too.',
        questions: [{ id: 'Q-CALIFORNIA', ask: 'Do you do business in California for profit and pass one of the three sizes (revenue, number of people or households, or half your revenue from selling or sharing personal information), or do you handle personal information for a business that does?', no_means: 'The law is for businesses of those sizes and for those who handle personal information for them.' }],
        deadlines: [
            { who: 'The business', trigger: 'A person asks to know, delete or correct their information', notify: 'The person who asked', within: 'Confirm within 10 business days; answer within 45 calendar days, at most 90 if you say why', source_ids: ['SRC-CCPA-REGS'] },
            { who: 'The business', trigger: 'A person opts out of sale or sharing, or limits the use of sensitive information', notify: 'Whoever the information was sold to or shared with, as the rules say', within: 'As soon as feasible, within 15 business days', source_ids: ['SRC-CCPA-REGS'] },
        ],
        answers: [{ ask: 'Do we have to tell people about a breach under the CCPA?', answer: 'That duty is in another California law, Civil Code 1798.82. What the CCPA adds is that people can sue over some breaches.', source_ids: ['SRC-CA-BREACH', 'SRC-CCPA-STATUTE'] }],
        source_ids: ['SRC-CCPA-STATUTE', 'SRC-CCPA-REGS', 'SRC-CCPA-AMOUNTS', 'SRC-CCPA-FAQ'],
    },
    {
        id: 'OBL-CA-BREACH', title: 'California breach notification', nature: 'law', ...checked('2026-12-22'),
        summary: 'Who must be told when somebody gets hold of unencrypted personal information of Californians, and since 2026 by when. Other US states have their own laws, which are not here.',
        applies_to: 'Persons and businesses that do business in California and have computerized personal information, of whatever size.',
        questions: [{ id: 'Q-CALIFORNIA-DATA', ask: 'Do you do business in California and keep personal information of people there on computers, your own or a customer\'s?', no_means: 'This law is about such information. Other states have laws like it.' }],
        deadlines: [
            { who: 'The business that owns or licenses the data', trigger: 'Discovering the breach, or being told of it', notify: 'The California residents affected', within: 'Within 30 calendar days; later only for the needs of law enforcement, or to find the extent and restore the system', source_ids: ['SRC-CA-BREACH', 'SRC-CA-BREACH-ANALYSIS'] },
            { who: 'The business that has to tell more than 500 residents', trigger: 'The residents were told', notify: 'The California Attorney General, with a sample of the notice', within: 'Within 15 calendar days', source_ids: ['SRC-CA-BREACH', 'SRC-CA-BREACH-ANALYSIS'] },
            { who: 'The business that keeps the data and does not own it, such as a SaaS provider', trigger: 'Discovering the breach', notify: 'The owner or licensee of the data', within: 'Immediately following discovery', source_ids: ['SRC-CA-BREACH'] },
        ],
        source_ids: ['SRC-CA-BREACH', 'SRC-CA-BREACH-ANALYSIS'],
    },
    {
        id: 'OBL-HIPAA', title: 'HIPAA', nature: 'law', ...changing('2026-12-22', '2027-07-01'),
        summary: 'The US rules for health information held by health care providers, health plans and clearinghouses (covered entities) and by the companies that handle it for them (business associates). A SaaS company with such customers is a business associate.',
        applies_to: 'Covered entities, and everybody who creates, receives, maintains or transmits protected health information for them, down the whole chain of subcontractors.',
        questions: [{ id: 'Q-HEALTH-PHI', ask: 'Are you a US health care provider, health plan or clearinghouse, or do you create, receive, maintain or transmit protected health information for one, or for a company that does?', no_means: 'HIPAA follows covered entities and those who work for them. Health data outside that chain can fall under the FTC\'s rule.' }],
        deadlines: [
            { who: 'Business associate', trigger: 'Discovering a breach, or the day it would have been known with reasonable diligence', notify: 'The covered entity', within: 'Without unreasonable delay and within 60 calendar days', source_ids: ['SRC-HIPAA-RULES'] },
            { who: 'Business associate', trigger: 'Becoming aware of any security incident, a breach or not', notify: 'The covered entity', within: 'As the contract says, which is often days or hours; the rule gives no number', source_ids: ['SRC-HIPAA-RULES'] },
            { who: 'Covered entity', trigger: 'Discovering a breach', notify: 'The people affected', within: 'Without unreasonable delay and within 60 calendar days', source_ids: ['SRC-HIPAA-RULES'] },
            { who: 'Covered entity', trigger: 'Discovering a breach', notify: 'The Secretary of HHS', within: 'At the same time as the people for 500 or more of them; for fewer, within 60 days after the end of the calendar year', source_ids: ['SRC-HIPAA-RULES'] },
            { who: 'Covered entity', trigger: 'A breach of more than 500 residents of one state', notify: 'Prominent media there', within: 'Without unreasonable delay and within 60 calendar days', source_ids: ['SRC-HIPAA-RULES'] },
        ],
        answers: [
            { ask: 'Has the HIPAA Security Rule been changed?', answer: 'Not yet. The stricter version of January 2025 is a proposal, and the latest agenda we could read puts the final rule at July 2027. The rule from before is in force.', source_ids: ['SRC-HIPAA-PROPOSAL', 'SRC-HIPAA-AGENDA'] },
            { ask: 'Is a cloud provider with only encrypted health information a business associate?', also_with: ['remove'], answer: 'Encryption does not take the status away. A business associate is whoever creates, receives, maintains or transmits protected health information for a covered entity or for another business associate, and the definition makes no exception for information that is encrypted. Who stores it maintains it, also without the key, so the contract is needed. For a service that only transmits, the definition looks at whether it needs regular access. Encryption does count for breach notices: they are about information that strangers could read.', see: ['REQ-HIPAA-CONTRACTS', 'REQ-HIPAA-BREACH'], limits: 'That it holds without the key is how we read the definition. The health department has a page on cloud providers, which could not be opened, so it is not cited.', source_ids: ['SRC-HIPAA-WHO', 'SRC-HIPAA-RULES'] },
        ],
        source_ids: ['SRC-HIPAA-RULES', 'SRC-HIPAA-WHO', 'SRC-HIPAA-ACCESS', 'SRC-HIPAA-PROPOSAL', 'SRC-HIPAA-AGENDA'],
    },
    {
        id: 'OBL-FTC-HBNR', title: 'FTC Health Breach Notification Rule', nature: 'law', also_called: ['Health Breach Notification Rule', 'HBNR'], ...checked('2026-12-22'),
        summary: 'Breach notices for health apps and other personal health records that HIPAA does not reach. Sharing such data without the person\'s permission counts as a breach too.',
        applies_to: 'Vendors of personal health records, companies related to them, and any third party service provider they use, in so far as HIPAA does not cover them.',
        questions: [{ id: 'Q-HEALTH-APP', ask: 'Do you offer an app or service where people in the US keep their own health records, outside HIPAA, or do you provide services to somebody who does?', no_means: 'The rule is about personal health records outside HIPAA.' }],
        deadlines: [
            { who: 'Vendor of personal health records, or a related company', trigger: 'Discovering a breach of unsecured health information', notify: 'The people affected', within: 'Without unreasonable delay and within 60 calendar days', source_ids: ['SRC-FTC-HBNR'] },
            { who: 'Vendor of personal health records, or a related company', trigger: 'Discovering a breach of unsecured health information', notify: 'The Federal Trade Commission', within: 'At the same time as the people for 500 or more of them; for fewer, within 60 days after the end of the calendar year', source_ids: ['SRC-FTC-HBNR'] },
            { who: 'Vendor of personal health records, or a related company', trigger: 'A breach of 500 or more residents of one state', notify: 'Prominent media there', within: 'Without unreasonable delay and within 60 calendar days', source_ids: ['SRC-FTC-HBNR'] },
            { who: 'Third party service provider', trigger: 'Discovering a breach', notify: 'Its customer, the vendor, who has to acknowledge it', within: 'Without unreasonable delay and within 60 calendar days', source_ids: ['SRC-FTC-HBNR'] },
        ],
        source_ids: ['SRC-FTC-HBNR'],
    },
    {
        id: 'OBL-FTC-SAFEGUARDS', title: 'FTC Safeguards Rule', nature: 'law', also_called: ['Safeguards Rule'], ...checked('2026-12-22'),
        summary: 'A written security program for customer information at US financial institutions the FTC oversees. "Financial" is wide here: lenders, tax preparers and car dealers that finance are in it.',
        applies_to: 'Such institutions, and through their contracts the service providers that hold customer information for them. Institutions with information on fewer than 5,000 consumers are free of some parts.',
        questions: [{ id: 'Q-US-FINANCE-FTC', ask: 'Are you a financial institution the FTC oversees (a lender, a tax preparer, a car dealer that finances and others), or do you hold customer information for one?', no_means: 'The rule is for those institutions and what they ask of their service providers.' }],
        deadlines: [
            { who: 'The financial institution', trigger: 'Discovering that unencrypted information of 500 or more consumers was acquired without permission', notify: 'The Federal Trade Commission', within: 'As soon as possible, and no later than 30 days after discovery', source_ids: ['SRC-FTC-SAFEGUARDS'] },
        ],
        source_ids: ['SRC-FTC-SAFEGUARDS'],
    },
    {
        id: 'OBL-US-BANK-SERVICE', title: 'US bank service providers: computer-security incidents', nature: 'law', ...checked('2026-12-22'),
        summary: 'One rule in three places (OCC, Federal Reserve, FDIC). A company that provides covered services to a bank has a duty of its own to tell the bank about a serious incident, whatever the contract says.',
        applies_to: 'Banks those three oversee, and companies that provide them services which fall under the Bank Service Company Act.',
        questions: [{ id: 'Q-US-BANK', ask: 'Are you a US bank, or do you provide services to one that fall under the Bank Service Company Act (ask the bank if you do not know)?', no_means: 'The rule is about banks and those services.' }],
        deadlines: [
            { who: 'The service provider', trigger: 'Determining that an incident has disrupted or degraded the covered services, or is reasonably likely to, for four or more hours', notify: 'At least one contact named by each affected bank', within: 'As soon as possible', source_ids: ['SRC-BANK-OCC', 'SRC-BANK-FED', 'SRC-BANK-FDIC'] },
            { who: 'The bank', trigger: 'Determining that an incident is serious enough to be a notification incident', notify: 'Its primary federal regulator', within: 'As soon as possible and no later than 36 hours', source_ids: ['SRC-BANK-OCC', 'SRC-BANK-FED', 'SRC-BANK-FDIC'] },
        ],
        source_ids: ['SRC-BANK-OCC', 'SRC-BANK-FED', 'SRC-BANK-FDIC'],
    },
    {
        id: 'OBL-SEC-REG-SP', title: 'SEC Regulation S-P', nature: 'law', also_called: ['Regulation S-P', 'Reg S-P'], ...checked('2026-12-22'),
        summary: 'Rules of the US Securities and Exchange Commission for customer information at investment companies: an incident response program, notices to people, and oversight of service providers.',
        applies_to: 'Brokers, dealers, investment companies, registered investment advisers and transfer agents, and through them the service providers that can reach their customer information.',
        questions: [{ id: 'Q-US-SECURITIES', ask: 'Are you a broker, dealer, investment company, SEC-registered investment adviser or transfer agent, or can you reach customer information of one as its service provider?', no_means: 'The rule is for those institutions and their service providers.' }],
        deadlines: [
            { who: 'The service provider, as the institution has to make sure', trigger: 'Becoming aware of a breach that let somebody into a customer information system it maintains', notify: 'The institution', within: 'As soon as possible, and no later than 72 hours', source_ids: ['SRC-SEC-REG-SP'] },
            { who: 'The institution', trigger: 'Becoming aware that somebody got at customer information, or is reasonably likely to have', notify: 'The people affected', within: 'As soon as practicable, and no later than 30 days', source_ids: ['SRC-SEC-REG-SP'] },
        ],
        source_ids: ['SRC-SEC-REG-SP'],
    },
    {
        id: 'OBL-CIRCIA', title: 'CIRCIA', nature: 'law', ...changing('2026-12-22', '2027-03-31'),
        summary: 'A US law that will make critical infrastructure report cyber incidents to CISA. Nobody has to report under it yet: that starts when the final rule takes effect, and CISA was still working on it in December 2026.',
        applies_to: 'Later, the organizations in critical infrastructure that the final rule names.',
        questions: [
            { id: 'Q-CIRCIA-IN-FORCE', ask: 'Has the CIRCIA final rule taken effect (not by December 2026)?', no_means: 'Until the final rule takes effect nobody has to report under this law.' },
            { id: 'Q-US-CRITICAL', ask: 'Are you in one of the US critical infrastructure sectors, and of a kind the final rule names?', no_means: 'The law is for critical infrastructure only.' },
        ],
        deadlines: [],
        answers: [{ ask: 'What will the clock of CIRCIA be?', answer: 'The law speaks of 72 hours for a covered incident. It does not run before the final rule takes effect.', source_ids: ['SRC-CIRCIA'] }],
        source_ids: ['SRC-CIRCIA'],
    },
];
