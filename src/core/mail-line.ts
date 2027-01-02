import { personLine, personText } from './person-text.js';

/**
 * AGENTS' MAIL IN A CHAT IS ONE LINE (Tynn #1772; core/chat-view.ts makes the rows). All that came between two messages is one entry, in
 * the place of the first of it. What the person wrote, and what they can read nowhere else, is a message and ends it.
 */
/** One end of a mail, in the parts of `name@workspace@person`: an agent here has a name alone. */
export interface MailEnd { readonly name: string; readonly workspace?: string | undefined; readonly person?: string | undefined }
/** The parts of an address as core/outside-comms.ts `outsideSender` says it. A contact's agent may have no workspace in it. */
export function awayEnd(said: string): MailEnd {
    const [name = '', ...rest] = said.split('@');
    if (rest.length === 0) return { name };
    return rest.length === 1 ? { name, person: rest[0]! } : { name, workspace: rest[0]!, person: rest.slice(1).join('@') };
}
export interface MailRow {
    readonly id: string;
    readonly sendId?: string | undefined;
    readonly from: string;
    readonly text: string;
    readonly who?: string | undefined;
    readonly at?: number | null | undefined;
    readonly delivered: boolean;
    readonly reason?: string | undefined;
    readonly mailId?: string | undefined;
    /** Who wrote to whom, in parts, where the one is an agent of another workstation (Tynn #1802). `from` says it whole. */
    readonly ends?: { readonly from: MailEnd; readonly to: MailEnd } | undefined;
    /** The person is the one end of it. */
    readonly person?: 'wrote' | 'got' | undefined;
    /** What Genie or an app says it is about. */
    readonly subject?: string | undefined;
    /** The oldest the host still sends: there may be more before it. */
    readonly oldest?: true | undefined;
}
export type ChatEntry<M> = { readonly m: M; readonly mails?: undefined } | { readonly id: string; readonly mails: readonly M[]; readonly m?: undefined };

/** Rows a message does not end at: the agent's thinking and Genie's own words stand among the mail of one stretch. */
const AMONG: readonly string[] = ['thinking', 'system', 'delivery'];
/** `mailOnly`: a Take Over agent's chat, which is its mail with the person (§4.4). */
export function withMailLines<M extends MailRow>(messages: readonly M[], mailOnly = false): ChatEntry<M>[] {
    const out: ChatEntry<M>[] = [];
    let line: M[] | null = null, after = '';
    for (const m of messages) {
        if (m.who === 'mail' && m.person !== 'wrote' && !(mailOnly && m.person === 'got')) {
            if (line) { line.push(m); continue; }
            line = [m];
            // Named by what it stands under: it is the same line while mail comes and goes.
            out.push({ id: `mail after ${after}`, mails: line });
            continue;
        }
        if (!AMONG.includes(m.who ?? '')) { line = null; after = m.sendId ?? m.id; }
        out.push({ m });
    }
    return out;
}

const field = (text: string, name: string): string | null => new RegExp(`"${name}"[ ]*:[ ]*"([^"]{1,200})"`).exec(text)?.[1] ?? null;
/** A sentence for what was written for a program. The words are looked for, not parsed: it may be cut short. */
function dataWords(text: string): string {
    const event = field(text, 'event'), about = field(text, 'ref');
    if (event === null) return field(text, 'subject') ?? field(text, 'title') ?? field(text, 'summary') ?? 'Data for the agent';
    if (event === 'round_opened' && field(text, 'tier') === 'required') return `Your vote is needed on ${about ?? 'a proposal'}`;
    const words = event.replace(/[_-]+/g, ' ').trim();
    return `${words.charAt(0).toUpperCase()}${words.slice(1)}${about === null ? '' : `: ${about}`}`;
}
const isData = (text: string): boolean => /^\s*[{[]\s*["{[}]/.test(text);
/** What a mail says, in one line. `subjectOf`: core/chat-view.ts `mailSubject`. */
export function mailWords(m: Pick<MailRow, 'text' | 'subject'>, subjectOf: (text: string) => string): string {
    if (m.subject !== undefined && m.subject.trim() !== '') return personLine(m.subject);
    return isData(m.text) ? personLine(dataWords(m.text)) : subjectOf(personLine(m.text));
}

/** A mail's words whole, where it opens in the chat itself. What was written for a program is its sentence there too. */
export const wholeMail = (m: Pick<MailRow, 'text'>): string => (isData(m.text) ? personLine(dataWords(m.text)) : personText(m.text));

/** What the person wrote: an answer to a question is what they chose and noted, under its header; anything else is as they wrote it. */
export function ownWords(text: string): string {
    if (!/^Answer to (version \d+ of )?your question\b/.test(text)) return text;
    const out: string[] = [];
    for (const line of text.split('\n')) {
        const header = /^- \*\*(.+?)\*\*/.exec(line)?.[1], chosen = /^\s+→ (.*)$/.exec(line)?.[1], note = /^\s*Note: (.*)$/.exec(line)?.[1];
        const last = out.length - 1;
        if (header !== undefined) out.push(`${header}:`);
        else if (chosen !== undefined && last >= 0) { if (!chosen.startsWith('(no option chosen')) out[last] += ` ${chosen}`; }
        else if (note !== undefined) { if (out[last]?.endsWith(':')) out[last] += ` ${note}`; else out.push(note); }
    }
    return out.length > 0 ? out.join('\n') : text;
}

/** The line's words: one mail says what it is, several say how many. `clock`: the reader's. */
export function mailLineWords(mails: readonly MailRow[], subjectOf: (text: string) => string, clock: (at: number) => string): { readonly words: string; readonly when: string; readonly lost: string | null } {
    const times = mails.flatMap((m) => (m.at === null || m.at === undefined ? [] : [m.at]));
    const first = times.length > 0 ? clock(Math.min(...times)) : '', last = times.length > 0 ? clock(Math.max(...times)) : '';
    const lost = mails.filter((m) => !m.delivered && m.reason !== undefined && m.reason !== '').length;
    const more = mails.some((m) => m.oldest === true);
    return {
        words: mails.length === 1 && !more ? `${mails[0]!.from}: ${mailWords(mails[0]!, subjectOf)}` : `${mails.length}${more ? '+' : ''} AgentInbox messages`,
        when: first === last ? first : `${first} to ${last}`,
        lost: lost > 0 ? `${lost} not delivered` : null,
    };
}
