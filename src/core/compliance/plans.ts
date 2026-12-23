/**
 * HOW WHAT AN AGENT READS IS WORDED (Tynn #506, #507), pure. An agent reads the controls while it works on a real repo, so
 * "delete the last backup and see" is an order to it. A control's test is told as what a PERSON does ("A person signs in as ..."),
 * and one that does anything but read is marked as needing that person's go. validate.ts holds the content to both.
 * A guide's step is said to the person, and one that changes something or tells somebody outside waits for a go too.
 */

const VERBS = [
    'access|add|alter|announce|approve|ask|assess|attack|attempt|break|build|bypass|call|cancel|change|check|choose|compare|confirm|connect|copy|create|cut',
    'delete|deploy|destroy|disable|download|drain|drive|drop|enable|encrypt|ensure|erase|execute|exfiltrate|exploit|export|fail|flood|follow|force|generate|grant',
    'impersonate|import|inject|inspect|install|interview|introduce|invoke|kill|launch|list|load|log|look|make|modify|move|open|overload|overwrite',
    'perform|place|present|provision|publish|purge|push|put|query|read|reconcile|recover|release|remove|replace|replay|report|request|reset|restart|restore|revoke|roll|rotate|run',
    'sample|scan|select|send|shut|sign|simulate|start|stop|submit|swap|switch|take|test|trace|trigger|try|turn|update|upload|use|verify|wipe|write',
].join('|');
/** At the start of a clause, or after an opening phrase ("With a test user, delete ..."), such a verb is an order. */
const ORDER = new RegExp(`(?:^|[.;:!?]\\s+)(?:(?:then|next|also|first|now|finally|separately|afterwards)\\b,?\\s+)?(?:(?:using|with|without|in|on|as|from|for|before|after|when|if|once)\\b[^.;:,]*,\\s*)?(?:do not |never |always )?(${VERBS})\\b(?!-)`, 'i');

/** The verb a text orders somebody to, or null when it tells what a person does. */
export function orderIn(method: string): string | null {
    return ORDER.exec(method.trim())?.[1] ?? null;
}

/** Anything done to a system or sent to a person, in the words a plan uses. Reading, comparing and asking are not here. */
const ACT = new RegExp(
    `\\b(?:${[
        'attack\\w*|attempt\\w*|tries|try|trying|exploit\\w*|bypass\\w*|inject\\w*|malicious|overload\\w*|impersonat\\w*',
        'deploy\\w*|delet\\w*|destroy\\w*|wipe|wipes|wiped|wiping|eras\\w*|purg\\w*|revok\\w*|rotat\\w*|disabl\\w*|remov\\w*|stops|stopped|kills|silenc\\w*|shuts',
        'restor\\w*|rolls? back|fails over|replay\\w*|installs|uploads|sends|sent|submits|presents|signs in|calls|runs|starts|creates|adds|alters|changes|puts|opens|drives|grants|hands',
    ].join('|')})\\b`,
    'i',
);

/** Whether a person has to authorize the plan before it is done. */
export const needsAGo = (method: string): boolean => ACT.test(method);

/** The same acts, said to somebody ("send it"), as a guide's step says them; telling somebody outside is one too. */
const ACT_TOLD = /\b(?:block|cut off|delete|deploy|destroy|disable|erase|hand (?:it|them|over)|install|isolate|notify|publish\w*|remove|restore|revoke|rotate|send|share|shut|signs?|submit|switch off|take away|tell (?:it|them)|turn off|upload|wipe)\b/i;

/**
 * Said to somebody, a question to anybody outside is a contact too ("ask them which", "call your insurer"). To ask yourself or
 * the person who uses Genie is none, and neither is what others ask ("which report they ask for"). In doubt it is one.
 */
const CONTACT = new RegExp(
    String.raw`(?:^|[.:;!?,]\s+|\b(?:then|and|or|also|first|next|now|please|to|may|can|could|should|must)\s+)`
    + String.raw`(?:ask\s+(?!you\b|yourself\b|yourselves\b|the person\b(?!\s+(?:who|at|from|in)\b))|(?:contact|call|phone|email|request)\s+(?!it\b|details\b|persons?\b|lists?\b)|get (?:legal )?advice\b)`,
    'i',
);

/** Whether a step of a guide has to wait for the person's yes. */
export const stepNeedsAGo = (text: string): boolean => ACT.test(text) || ACT_TOLD.test(text) || CONTACT.test(text);

const FIGURE = new RegExp(
    [
        String.raw`\b(?:\d[\d,.]*|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|thirty|sixty|ninety)[\s-](?:calendar |business |working )?(?:minute|hour|day|week|month|year)s?\b`,
        String.raw`\b\d[\d,.]*\s?(?:%|(?:percent|people|persons|employees|residents|users|transactions)\b)`,
        String.raw`[$€£]\s?\d`,
        String.raw`(?:\b(?:Articles?|Sections?|CFR)|§)\s?\d`,
    ].join('|'),
    'i',
);

/**
 * The legal figure a text repeats (a deadline, an amount, an article), or null. It belongs in the obligation or the
 * requirement, with its source and its recheck date: a copy in a guide would stay when the record changes.
 */
export const figureIn = (text: string): string | null => FIGURE.exec(text)?.[0] ?? null;
