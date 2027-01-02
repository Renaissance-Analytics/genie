import { Button, Icon, Tooltip } from '@particle-academy/react-fancy';
import { useState } from 'react';
import { mailSubject } from '../../core/chat-view.js';
import { mailLineWords, mailWords, ownWords, wholeMail, type MailEnd, type MailRow } from '../../core/mail-line.js';
import { personLine, personText } from '../../core/person-text.js';
import { PERSON_MESSAGE, PERSON_TEXT } from '../prose-contain.js';
import { PinMessage } from './PinMessage.js';

const clock = (at: number): string => { const d = new Date(at); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
/**
 * WHOSE AGENT (Tynn #1802): `name@workspace@person`, in parts. Where room is short the workspace gives way first, then the agents' names,
 * and the person last. The steps are this far apart because a part that loses a hundredth of a pixel already loses a letter to the dots.
 */
const GIVES = { workspace: 1e10, name: 1e5, person: 1 };
function MailEnds({ ends }: { ends: NonNullable<MailRow['ends']> }) {
    const part = (e: MailEnd) => (
        <>
            <span {...{ [e.person === undefined ? 'data-mail-here' : 'data-mail-agent']: '' }} className="min-w-[3ch] truncate" style={{ flexShrink: GIVES.name }}>{e.name}</span>
            {e.workspace !== undefined ? <span data-mail-workspace="" className="min-w-[2ch] truncate" style={{ flexShrink: GIVES.workspace }}>@{e.workspace}</span> : null}
            {e.person !== undefined ? <span data-mail-person="" className="min-w-0 truncate" style={{ flexShrink: GIVES.person }}>@{e.person}</span> : null}
        </>
    );
    return <span data-mail-ends="" className="flex min-w-0 whitespace-pre">{part(ends.from)}<span className="shrink-0"> → </span>{part(ends.to)}</span>;
}

type OpenMail = ((messageId: string) => void) | undefined;
/** Whether it arrived, in the words of the line that counts them. */
const receiptOf = (m: MailRow) => {
    const refused = !m.delivered && m.reason !== undefined && m.reason !== '';
    return <span data-mail-receipt={m.delivered ? 'delivered' : refused ? 'refused' : 'waiting'} className={`shrink-0 ${refused ? 'text-[var(--warning)]' : 'text-[var(--fg-4)]'}`}>{m.delivered ? 'Delivered' : refused ? 'Not delivered' : 'Waiting'}</span>;
};
const refusalOf = (m: MailRow) => (!m.delivered && m.reason ? <p data-mail-refusal={m.mailId ?? m.id} className="m-0 text-[12px] text-[var(--warning)] [overflow-wrap:anywhere]">{personLine(m.reason)}</p> : null);

/**
 * WHAT CAME BETWEEN TWO MESSAGES, AS ONE THIN LINE (Tynn #1772; the owner's chat was a wall of mail cards). How many and from when to when;
 * one alone says what it is. A press opens the list, and each entry its message in the AgentInbox. It keeps its height whatever comes.
 * Where there is no AgentInbox to open (the phone), an entry opens in place: its words whole, in the chat's own scroll.
 */
export function ChatMailLine({ id, mails, agentId, onOpenMail, onHold = (draw) => { draw(); }, touch = false }: { id: string; mails: readonly MailRow[]; agentId?: string | undefined; onOpenMail?: OpenMail; onHold?: ((draw: () => void) => void) | undefined; touch?: boolean | undefined }) {
    const [open, setOpen] = useState(false), [read, setRead] = useState<readonly string[]>([]);
    const { words, when, lost } = mailLineWords(mails, mailSubject, clock);
    // One mail alone says who wrote it, in the same parts as in the list.
    const only = mails.length === 1 ? mails[0]! : null, ends = only?.ends && words.startsWith(`${only.from}: `) ? only.ends : null;
    return (
        <div data-chat-message={id} data-who="mail" data-mail-line={mails.length} className="flex min-w-0 flex-col">
            <Button variant="ghost" size="xs" type="button" labelClassName="contents" data-action="mail-line" aria-expanded={open} title={open ? 'Close the list' : 'Show these messages'} onClick={() => onHold(() => setOpen(!open))}
                className={`group flex w-full min-w-0 items-center justify-start gap-1.5 whitespace-nowrap p-0 text-left font-mono text-[11px] font-normal text-[var(--fg-3)] hover:bg-transparent hover:text-[var(--fg-2)] ${touch ? 'min-h-11' : 'h-5'}`}>
                <Icon name={open ? 'chevron-down' : 'chevron-right'} size="xs" className="shrink-0" />
                <Icon name="mail" size="xs" className="shrink-0" />
                <span data-mail-words="" className={`flex min-w-0 ${ends ? 'flex-1' : ''}`}>{/* Where room is short, one mail's words give way, and beside a count the time does. */}
                    <span {...(mails.length > 1 ? { 'data-mail-count': '' } : {})} className={`group-hover:underline ${mails.length > 1 ? 'shrink-0' : ends ? 'flex min-w-0 flex-1' : 'min-w-0 truncate'}`}>{ends ? <><span className="max-w-[75%] shrink-0"><MailEnds ends={ends} /></span><span className="min-w-0 truncate whitespace-pre">{words.slice(mails[0]!.from.length)}</span></> : words}</span>{when !== '' ? <span className={mails.length > 1 ? 'min-w-0 truncate' : 'shrink-0'}>, {when}</span> : null}</span>
                {lost !== null ? <span data-mail-lost="" className="shrink-0 text-[var(--warning)]">{lost}</span> : null}
            </Button>
            {open ? (
                <ul data-mail-list="" className={`m-0 mt-1 flex list-none flex-col gap-0.5 border-l-2 border-[var(--border-1)] p-0 pl-2.5 ${mails.some((m) => read.includes(m.id)) ? '' : 'max-h-64 overflow-y-auto'}`}>
                    {mails.map((m) => <MailEntry key={m.id} m={m} agentId={agentId} onOpenMail={onOpenMail} touch={touch} read={read.includes(m.id)} onRead={() => onHold(() => setRead((was) => (was.includes(m.id) ? was.filter((x) => x !== m.id) : [...was, m.id])))} />)}
                </ul>
            ) : null}
        </div>
    );
}

function MailEntry({ m, agentId, onOpenMail, touch, read, onRead }: { m: MailRow; agentId?: string | undefined; onOpenMail?: OpenMail; touch: boolean; read: boolean; onRead: () => void }) {
    const mailId = m.mailId ?? m.id;
    const says = (
        // One of another person has the longer name, and that person is a part of it: where it leaves no room, the words stand under it.
        <span className={`flex min-w-0 flex-1 items-center gap-x-1.5 ${m.ends ? 'flex-wrap' : ''}`}>
            <span className={`${m.ends ? 'max-w-full' : 'max-w-[45%]'} shrink-0 truncate font-mono text-[11px] text-[var(--violet-400)]`}>{m.ends ? <MailEnds ends={m.ends} /> : m.from}</span>
            <span data-mail-preview={m.id} className={`block min-w-0 truncate text-[12px] text-[var(--fg-2)] ${m.ends ? 'flex-[1_1_16ch]' : ''}`}>{mailWords(m, mailSubject)}</span>
        </span>
    );
    // Both ends whole, for the pointer and the keyboard: in the row either may be cut short.
    const whole = <span className="flex flex-col"><span className="[overflow-wrap:anywhere]">{m.from}</span>{m.delivered || onOpenMail ? <span className="opacity-75">{[m.delivered ? 'Delivered.' : '', onOpenMail ? 'Open this message in the AgentInbox' : ''].filter(Boolean).join(' ')}</span> : null}</span>;
    return (
        <li data-mail-entry={mailId} className="min-w-0">
            <div className="flex min-w-0 items-center gap-2 font-mono text-[11px]">
                <Tooltip content={whole} placement="top" className="text-[12px]">
                    {onOpenMail ? (
                        <Button variant="ghost" size="xs" type="button" labelClassName="contents" data-open-mail={mailId} onClick={() => onOpenMail(mailId)}
                            className={`flex min-w-0 flex-1 items-center justify-start gap-1.5 whitespace-nowrap rounded p-0 text-left font-normal hover:bg-[var(--bg-2)] ${touch ? 'min-h-11' : m.ends ? 'h-auto min-h-6' : 'h-6'}`}>{says}</Button>
                    ) : (
                        <Button variant="ghost" size="xs" type="button" labelClassName="contents" data-action="mail-entry" aria-expanded={read} onClick={onRead}
                            className={`flex min-w-0 flex-1 items-center justify-start gap-1.5 whitespace-nowrap rounded p-0 text-left font-normal hover:bg-[var(--bg-2)] ${touch ? 'min-h-11' : m.ends ? 'h-auto min-h-6' : 'h-6'}`}><Icon name={read ? 'chevron-down' : 'chevron-right'} size="xs" className="shrink-0 text-[var(--fg-3)]" />{says}</Button>
                    )}
                </Tooltip>
                {m.delivered ? null : receiptOf(m)}
                {m.at !== null && m.at !== undefined ? <span data-chat-time={m.at} className="shrink-0 text-[var(--fg-4)]">{clock(m.at)}</span> : null}
                {agentId !== undefined ? <PinMessage id={m.id} agentId={agentId} who="mail" at={m.at} text={m.text} from={m.from} /> : null}
            </div>
            {read && !onOpenMail ? (
                <div data-mail-whole={mailId} className="mb-2 mt-1 flex min-w-0 flex-col gap-1">
                    <span className="font-mono text-[11px] text-[var(--violet-400)] [overflow-wrap:anywhere]">{m.from}</span>
                    <div data-mail-whole-words="" className={`${PERSON_TEXT} text-[13px] leading-normal text-[var(--fg-1)]`}>{wholeMail(m)}</div>
                </div>
            ) : null}
            {refusalOf(m)}
        </li>
    );
}

/**
 * MAIL WITH THE PERSON, in full view: what they wrote is on their side and in their words (an answer to a question is what they chose and
 * noted); what a Take Over agent wrote to them is on its side. The head opens it in the AgentInbox; with nowhere to open it, it is words, and all of them.
 */
export function ChatMailRow({ m, agentId, onOpenMail }: { m: MailRow; agentId?: string | undefined; onOpenMail?: OpenMail }) {
    const own = m.person === 'wrote', mailId = m.mailId ?? m.id;
    const head = (
        <span className="flex min-w-0 items-center gap-1.5">
            <Icon name="mail" size="xs" />
            <span className="min-w-0 truncate">{own ? 'you' : m.ends ? <MailEnds ends={m.ends} /> : m.from}</span>
            <span className="shrink-0 text-[var(--fg-4)]">· AgentInbox{m.at !== null && m.at !== undefined ? <> · <span data-chat-time={m.at}>{clock(m.at)}</span></> : null}</span>
        </span>
    );
    return (
        <div data-chat-message={m.id} data-who="mail" className={own ? PERSON_MESSAGE : 'flex min-w-0 max-w-[94%] flex-col gap-1'}>
            <div className="flex min-w-0 max-w-full items-center gap-2 font-mono text-[11px] text-[var(--fg-3)]">
                {onOpenMail ? (
                    <Button variant="ghost" size="xs" type="button" labelClassName="contents" data-open-mail={mailId} title="Open this message in the AgentInbox" onClick={() => onOpenMail(mailId)}
                        className="flex min-w-0 items-center gap-1.5 whitespace-nowrap p-0 font-mono text-[11px] font-normal text-[var(--violet-400)] hover:bg-transparent hover:underline">{head}</Button>
                ) : <div className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-[var(--violet-400)]">{head}</div>}
                {receiptOf(m)}
                {agentId !== undefined ? <PinMessage id={m.id} agentId={agentId} who="mail" at={m.at} text={m.text} from={m.from} /> : null}
            </div>
            <div data-mail-preview={m.id} className={`${PERSON_TEXT} ${onOpenMail ? 'line-clamp-[8]' : ''} rounded-[10px] border border-[var(--border-1)] bg-[var(--bg-1)] px-2.5 py-2 text-[13px] leading-normal text-[var(--fg-1)]`}>{personText(own ? ownWords(m.text) : m.text)}</div>
            {refusalOf(m)}
        </div>
    );
}
