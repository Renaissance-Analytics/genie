import { LICENSOR } from '../../licensor.js';

/**
 * WHAT IS SAID WITH THE COMPLIANCE CONTENT (Tynn #509): where it comes from, on what terms, and what it is not. Whoever
 * shows the content shows these too. The NOTICE file beside this one is the same text, for whoever reads the repository;
 * a test holds the two together.
 */

export interface Notice {
    readonly title: string;
    readonly text: string;
}

/** The person approved this line: it is used as it is, and nothing is added to it. */
const creditFor = (licensor: string) => `produced with OpenAI Codex for ${licensor}, revised by Genie's maintainers`;
export const CREDIT = creditFor(LICENSOR);

export const NOTICES: readonly Notice[] = [
    { title: 'What this is about', text: 'The compliance content: the obligations, requirements, controls, guides, forms and sources in this folder. The code that loads, checks and shows them is not part of it.' },
    { title: 'Licence', text: 'The compliance content is licensed under the Creative Commons Attribution 4.0 International licence (CC BY 4.0): https://creativecommons.org/licenses/by/4.0/. When you share it, give the credit above, link to the licence, and say what you changed. What belongs to others, as said below, is not ours to license.' },
    { title: 'Not legal advice', text: 'This is general information to help you prepare. It is not legal advice, and no opinion on whether you meet a law, a contract or a standard.' },
    { title: 'No warranty', text: 'It comes as it is, with no warranty of any kind. Each record says when it was checked and how much of its sources was read. Rules change, and a record can be wrong or out of date.' },
    { title: 'No affiliation', text: 'Genie is not affiliated with any authority, standards body or scheme named here, and none of them endorses Genie or this content.' },
    { title: 'Marks', text: 'Names and marks belong to their owners. SOC 1, SOC 2 and SOC 3 are registered trademarks of the AICPA. OWASP is a trademark of the OWASP Foundation, Inc. They and the others are named only to say what a record is about. Genie shows no logo, badge or seal of a certification or an attestation.' },
    { title: 'European Union', text: 'The records on EU law rest on texts of the European Union, © European Union, 1998-2026, https://eur-lex.europa.eu. We shortened them and put them in our own words. Only the Official Journal of the European Union is authentic. What is said about breach notices also draws on guidelines of the European Data Protection Board, https://www.edpb.europa.eu, in our own words.' },
    { title: 'OWASP', text: 'Some controls and requirements draw on the Cheat Sheet Series, the Application Security Verification Standard and the Top 10 lists of the OWASP Foundation and its contributors, https://owasp.org. Those works are under the Creative Commons Attribution-ShareAlike 4.0 International licence (CC BY-SA 4.0): https://creativecommons.org/licenses/by-sa/4.0/. We say in our own words what they recommend. The works themselves stay under their own licence.' },
    { title: 'Other sources', text: 'Every record names its sources, each with its publisher and address.' },
];

/** The NOTICE file beside this one. */
export function noticeFile(licensor = LICENSOR): string {
    return `${["Genie's compliance content", creditFor(licensor), ...NOTICES.map((n) => `${n.title}\n${n.text}`)].join('\n\n')}\n`;
}
