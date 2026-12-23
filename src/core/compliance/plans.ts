/**
 * HOW A CONTROL'S TEST IS WORDED (Tynn #506), pure. An agent reads the controls while it works on a real repo, so
 * "delete the last backup and see" is an order to it. A test is told as what a PERSON does ("A person signs in as ..."),
 * and one that does anything but read is marked as needing that person's go. validate.ts holds the content to both.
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

/** Stand-ins, so that the tests fail for what is missing and not on an import. */
export const stepNeedsAGo = (_text: string): boolean => false;
export const figureIn = (_text: string): string | null => null;
