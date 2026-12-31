import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Icon, Progress, Tabs } from '@particle-academy/react-fancy';
import { ago } from '../../core/inbox-threads.js';
import type { GenieMailAttachment, GenieMailFile, GenieMailItem, GenieMailMessage, GenieMailSource } from '../../core/genie-mail-inbox.js';
import { pressOfFeature } from '../../core/feature-press.js';
import { MAIL_FILE_MAX } from '../../core/mail-source.js';
import { mailDocument } from '../mail-html.js';
import { bytesOf, saveBytes } from '../save-bytes.js';
import { CopyAnnounce, copyWords, useCopyText } from './CopyText.js';
import { HostButton } from './HostButton.js';

/**
 * ONE MAIL, FOR SOMEBODY WHO TESTS WHAT AN APP SENDS (Tynn #498): as it looks at two widths, its text, its HTML, its source, its
 * headers and its files, with what it says of itself over them. The whole layout is here; the page around it is PersonInbox.tsx.
 *
 *  - nothing of a mail runs or is opened: it is drawn in a frame without scripts and with no part in this page (renderer/mail-html.ts),
 *    everything else is plain text, and a file is only ever saved;
 *  - the source and the files are asked for when they are looked at, never by opening the mail;
 *  - large ones: TEXT_STEP characters are drawn at a time, the source comes cut at MAIL_RAW_SHOWN, a file in pieces.
 */
export type MailTab = 'look' | 'text' | 'html' | 'raw' | 'headers' | 'files';
export type MailWidth = 'desktop' | 'phone';
/** What is looked at; the next mail opens the same way. */
export interface MailView { readonly tab: MailTab; readonly width: MailWidth }
export const FIRST_VIEW: MailView = { tab: 'look', width: 'desktop' };

/** Fetches a mail's remote pictures: those that came, as data by their address. */
export type AskPictures = (id: string, urls: readonly string[]) => Promise<Readonly<Record<string, string>>>;
export interface MailAsks {
    readonly pictures?: AskPictures | undefined;
    /** The mail as it was sent. Absent, with `file` = this window has nobody to ask. */
    readonly source?: ((id: string) => Promise<GenieMailSource>) | undefined;
    readonly file?: ((id: string, part: string | null, from: number) => Promise<GenieMailFile>) | undefined;
}

/** How much of a long text is drawn at once: a mail of some MB in one go holds the window up for seconds. */
export const TEXT_STEP = 256 * 1024;
/** A phone's width; and what the desktop one never goes under. */
const PHONE = 390;
const DESKTOP_MIN = 600;
const TOO_OLD = 'The Genie on that computer is too old to show this.';

/** What every window and machine is told while these are deleted (Tynn #1285). */
export const deletionOf = (ids: readonly string[]) => pressOfFeature({ kind: 'mail.delete', ids });

const why = (error: unknown): string => (error instanceof Error ? error.message : String(error));
export function sizeWords(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function Note({ finding, children, ...rest }: { finding?: boolean; children: ReactNode } & Record<`data-${string}`, string>) {
    return (
        <p {...rest} className="flex items-start gap-2 text-[12px] text-[var(--fg-3)]">
            {finding ? <Icon name="triangle-alert" size="sm" className="mt-px shrink-0 text-[var(--warning)]" /> : null}
            <span className="min-w-0 break-words">{children}</span>
        </p>
    );
}

function CopyAll({ text, words = 'Copy' }: { text: string; words?: string }) {
    const { state, copy } = useCopyText();
    return (
        <span className="ml-auto flex shrink-0 items-center">
            <Button type="button" size="xs" variant="ghost" icon="copy" className="border border-[var(--border-2)]" data-action="mail-copy" onClick={() => void copy(text)}>{copyWords(state, words)}</Button>
            <CopyAnnounce state={state} />
        </span>
    );
}

/** Text as it is, never markup: wrapped, so that it needs no sideways page; the rest of a long one when it is asked for. */
function Plain({ text, mono = false, ...rest }: { text: string; mono?: boolean } & Record<`data-${string}`, string>) {
    const [shown, setShown] = useState(TEXT_STEP);
    return (
        <>
            <pre {...rest} className={`min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] text-[var(--fg-2)] ${mono ? 'font-mono text-[12px] leading-relaxed' : 'font-sans text-[13px]'}`}>{text.length > shown ? text.slice(0, shown) : text}</pre>
            {text.length > shown ? (
                <span data-mail-more="" className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--fg-3)]">
                    <span>{Math.floor((shown / text.length) * 100)}% is shown.</span>
                    <Button type="button" size="xs" variant="ghost" className="border border-[var(--border-2)]" data-action="mail-more" onClick={() => setShown((n) => n + TEXT_STEP)}>Show more</Button>
                </span>
            ) : null}
        </>
    );
}

/** The mail as it looks, with what is left out of it said over it. */
function Look({ message, html, pictures, width }: { message: GenieMailMessage; html: string; pictures?: AskPictures | undefined; width: MailWidth }) {
    const [came, setCame] = useState<Readonly<Record<string, string>>>({});
    const [state, setState] = useState<'off' | 'asked' | 'answered'>('off');
    const [problem, setProblem] = useState<string | null>(null);
    const { doc, remote } = useMemo(() => mailDocument(html, { inline: message.inline, pictures: came }, width === 'phone'), [html, message.inline, came, width]);
    const live = useRef(true);
    useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
    // Only https is ever fetched (main/mail-pictures.ts): asking for the others again could bring nothing.
    const able = remote.filter((url) => /^https:/i.test(url));
    const missing = state === 'answered' || able.length === 0;
    const press = (): void => {
        if (!pictures) return;
        setState('asked');
        setProblem(null);
        pictures(message.id, able).then((got) => { if (live.current) setCame((c) => ({ ...c, ...got })); }, (error: unknown) => { if (live.current) setProblem(why(error)); })
            .finally(() => { if (live.current) setState('answered'); });
    };
    return (
        <>
            {remote.length > 0 ? (
                <div data-mail-pictures={state} className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--fg-3)]">
                    <Icon name="image-off" size="sm" className="shrink-0" />
                    <span className="min-w-0 break-words">{problem ?? (missing ? `${remote.length === 1 ? '1 image' : `${remote.length} images`} could not be loaded.` : 'Images from the internet are not loaded.')}</span>
                    {pictures && able.length > 0 ? <Button type="button" size="xs" color="blue" icon={state === 'answered' ? 'rotate-cw' : 'image'} loading={state === 'asked'} disabled={state === 'asked'} data-action="mail-pictures" className="ml-auto" onClick={press}>{state === 'answered' ? 'Try again' : `Show images (${able.length})`}</Button> : null}
                </div>
            ) : null}
            {/* The line around it is the box's, so the frame is exactly as wide as it says: the mail's own rules for narrow screens go by that. */}
            <div data-mail-width={width} className="flex min-h-[20rem] flex-1 overflow-x-auto rounded-md border border-[var(--border-1)] bg-[var(--bg-1)]">
                {/* No script and no part in this page. `allow-popups` lets a link ask for a window, which main opens in the person's browser (main/external-links.ts). */}
                <iframe data-mail-html="" title="The mail as it looks" sandbox="allow-popups" srcDoc={doc} className="mx-auto block shrink-0 border-0 bg-white" style={width === 'phone' ? { width: PHONE } : { width: '100%', minWidth: DESKTOP_MIN }} />
            </div>
        </>
    );
}

/** A mail that is not drawn: why, and its text. */
function NoLook({ message }: { message: GenieMailMessage }) {
    const { details, text } = message, words = text.trim() !== '';
    const reason = message.htmlTooLarge ? 'This mail is too large to show here.'
        : message.htmlOnly ? (message.webInbox ? 'This message has only HTML. Genie shows mail as text, so it is not drawn here; Genie Mail’s web inbox (mail.gen) shows it.' : 'This mail has no text version.')
        : details?.bodies.html === 'empty' ? `Its HTML part is empty.${words ? ' This is its text.' : ''}`
        : details ? (words ? 'This mail has no HTML part. This is its text.' : 'This mail is empty.') : null;
    return (
        <>
            {reason === null ? null : message.htmlOnly || message.htmlTooLarge ? <Note data-mail-html-only="">{reason}</Note> : <Note data-mail-no-html="" finding={!words}>{reason}</Note>}
            {words ? <Plain data-mail-text="" text={text} /> : null}
        </>
    );
}

const TEXT_FINDING = { missing: 'This mail has no text part.', empty: 'Its text part is empty.' } as const;
const textFinding = (m: GenieMailMessage): string | null => { const t = m.details?.bodies.text; return t === 'missing' || t === 'empty' ? TEXT_FINDING[t] : null; };

function TextTab({ message }: { message: GenieMailMessage }) {
    const finding = textFinding(message), words = message.text.trim() !== '';
    return (
        <>
            <div className="flex items-start gap-2">
                {finding ? <Note finding data-mail-no-text="">{finding}{words ? ' Genie Mail made this one from its HTML.' : ''}</Note> : message.textCut ? <Note>This is the start of it. Save the mail from Raw to have all of it.</Note> : !words ? <Note data-mail-no-text="">This mail has no text version.</Note> : null}
                {words ? <CopyAll text={message.text} /> : null}
            </div>
            {words ? <Plain data-mail-text="" text={message.text} /> : null}
        </>
    );
}

function HtmlTab({ message }: { message: GenieMailMessage }) {
    if (message.html === undefined) return <Note data-mail-no-html="">{message.htmlTooLarge ? 'Its HTML is too large to show here. Save the mail from Raw to have it.' : 'This mail has no HTML part.'}</Note>;
    return (
        <>
            <div className="flex"><CopyAll text={message.html} /></div>
            <Plain mono data-mail-source="html" text={message.html} />
        </>
    );
}

/** A file, or the mail itself (`part: null`), fetched piece by piece and saved. */
async function save(file: NonNullable<MailAsks['file']>, id: string, part: string | null, name: string): Promise<true> {
    const pieces: Uint8Array[] = [];
    let from = 0;
    for (let next: number | null = 0; next !== null;) {
        const piece: GenieMailFile = await file(id, part, next);
        pieces.push(bytesOf(piece.base64));
        next = piece.next;
        if (next !== null && next <= from) throw new Error('Genie Mail did not answer with the rest of it');
        from = next ?? from;
    }
    saveBytes(name, pieces);
    return true;
}

function Save({ message, part, name, size, asks, children }: { message: GenieMailMessage; part: string | null; name: string; size: number; asks: MailAsks; children: string }) {
    const { file } = asks;
    if (!file) return null;
    if (size > MAIL_FILE_MAX) return <span className="shrink-0 text-[12px] text-[var(--fg-3)]">Too large to save here</span>;
    return <HostButton action="mail.save" of={`${message.id} ${part ?? 'mail'}`} type="button" size="xs" variant="ghost" icon="download" className="border border-[var(--border-2)]" data-action="mail-save" data-mail-part={part ?? ''} run={() => save(file, message.id, part, name)}>{children}</HostButton>;
}

/** A name for the mail as a file: its subject, without what a file system does not take. */
export const emlName = (subject: string): string => `${subject.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').replace(/^[ .]+|[ .]+$/g, '').slice(0, 80).trim() || 'mail'}.eml`;

/** Raw and Headers, both read from the source. */
function SourceTab({ message, asks, of }: { message: GenieMailMessage; asks: MailAsks; of: 'raw' | 'headers' }) {
    const [read, setRead] = useState<GenieMailSource | { problem: string } | null>(null);
    const [again, setAgain] = useState(0);
    const ask = useRef(asks.source);
    ask.current = asks.source;
    const able = asks.source !== undefined && message.details !== undefined, { id } = message;
    useEffect(() => {
        if (!able) return undefined;
        let live = true;
        setRead(null);
        ask.current!(id).then((s) => { if (live) setRead(s); }, (error: unknown) => { if (live) setRead({ problem: why(error) }); });
        return () => { live = false; };
    }, [id, able, again]);
    if (!able) return <Note data-mail-source-problem="">{TOO_OLD}</Note>;
    if (read === null) return <div data-mail-source-loading="" className="flex flex-col gap-2 text-[12px] text-[var(--fg-3)]"><Progress indeterminate size="sm" color="blue" aria-label="Reading the mail’s source" /><span>Reading its source…</span></div>;
    if ('problem' in read) return <div data-mail-source-problem="" className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--danger)]"><span className="min-w-0 break-words">{read.problem}</span><Button type="button" size="xs" color="blue" icon="rotate-cw" data-action="mail-source-again" onClick={() => setAgain((n) => n + 1)}>Try again</Button></div>;
    const added = read.headers.filter((h) => h.added).length, addedWords = `Genie Mail added the first ${added === 1 ? 'header' : `${added} headers`}.`;
    if (of === 'raw') return (
        <>
            <div className="flex flex-wrap items-center gap-2">
                {read.cut ? <Note data-mail-cut="">The first 1 MB of {sizeWords(message.details!.size)} is shown. The file has all of it.</Note> : null}
                {added > 0 ? <Note data-mail-added-raw="">{addedWords}</Note> : null}
                <span className="ml-auto flex shrink-0 items-center gap-2">
                    <CopyAll text={read.raw} words={read.cut ? 'Copy what is here' : 'Copy'} />
                    <Save message={message} part={null} name={emlName(message.subject)} size={message.details!.size} asks={asks}>Save as .eml</Save>
                </span>
            </div>
            <Plain mono data-mail-source="raw" text={read.raw} />
        </>
    );
    return (
        <>
            <div className="flex items-center gap-2">
                <Note data-mail-headers-count="">{read.headers.length === 1 ? '1 header' : `${read.headers.length} headers`}, in the order they came{added > 0 ? `. Genie Mail added the first ${added === 1 ? 'one' : added}.` : ''}</Note>
                <CopyAll text={read.headers.map((h) => `${h.name}: ${h.value}`).join('\n')} words="Copy all" />
            </div>
            <dl data-mail-headers="" className="flex min-w-0 flex-col text-[12px]">
                {read.headers.map((h, i) => (
                    <div key={i} data-mail-header={h.name} className="flex flex-col gap-x-4 border-b border-[var(--border-1)] py-1.5 @[700px]:flex-row">
                        <dt className="shrink-0 text-[var(--fg-3)] [overflow-wrap:anywhere] @[700px]:w-[11rem]">{h.name}{h.added ? <span data-mail-added="" className="block text-[11px]">added by Genie Mail</span> : null}</dt>
                        <dd className="min-w-0 flex-1 font-mono text-[var(--fg-1)] [overflow-wrap:anywhere]">{h.value}</dd>
                    </div>
                ))}
            </dl>
        </>
    );
}

function FilesTab({ message, asks }: { message: GenieMailMessage; asks: MailAsks }) {
    if (message.attachmentFiles.length === 0) return <Note data-mail-no-files="">This mail has no attachments.</Note>;
    return (
        <ul className="flex min-w-0 flex-col">
            {message.attachmentFiles.map((a: GenieMailAttachment, i) => (
                <li key={a.part ?? i} data-mail-attachment={a.name} className="flex items-center gap-3 border-b border-[var(--border-1)] py-2 text-[13px]">
                    <Icon name={a.inline ? 'image' : 'paperclip'} size="sm" className="shrink-0 text-[var(--fg-4)]" />
                    <span className="flex min-w-0 flex-1 flex-col">
                        <span className="text-[var(--fg-1)] [overflow-wrap:anywhere]">{a.name || '(no name)'}</span>
                        <span className="text-[12px] text-[var(--fg-3)] [overflow-wrap:anywhere]">{[a.type, sizeWords(a.size), ...(a.inline ? ['inside the mail'] : [])].filter(Boolean).join(' · ')}</span>
                    </span>
                    {a.part === undefined ? null : <Save message={message} part={a.part} name={a.name || 'attachment'} size={a.size} asks={asks}>Save</Save>}
                </li>
            ))}
        </ul>
    );
}

/** What the mail says of itself: only what it has, and which of it the app did not send. */
function Details({ message }: { message: GenieMailMessage }) {
    const d = message.details, sent = d?.sent ?? null;
    /** `true` = something for the app's maker to look at. */
    const notes: Record<string, readonly [string, boolean] | undefined> = {
        Bcc: sent === null ? ['Named in neither To nor Cc.', false]
            : sent.bcc ? ['The app sent this as a header: everybody who gets the mail may see it.', true]
            : ['From the envelope: whom the app sent it to, named in neither To nor Cc.', false],
        Date: sent && !sent.date ? ['The app sent no date: this is when the mail came.', true] : undefined,
        'Message-ID': sent && !sent.messageId ? ['The app sent none: Genie Mail made this one.', true] : undefined,
    };
    const rows: Array<readonly [string, string]> = [
        ['From', message.fromName ? `${message.fromName} <${message.from ?? ''}>` : message.from ?? ''],
        ['To', message.to.join(', ')],
        ['Cc', message.cc.join(', ')],
        ['Bcc', d?.bcc.join(', ') ?? ''],
        ['Reply-To', d?.replyTo.join(', ') ?? ''],
        ['Return-Path', d?.returnPath ?? ''],
        ['Date', Number.isFinite(message.at) ? new Date(message.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' }) : ''],
        ['Size', d ? sizeWords(d.size) : ''],
        ['Message-ID', d?.messageId ?? ''],
        ['Workspace', message.workspaces.join(', ')],
    ];
    return (
        <dl data-mail-details="" className="grid max-h-[16rem] min-w-0 grid-cols-1 gap-x-8 gap-y-1.5 overflow-y-auto rounded-md border border-[var(--border-1)] bg-[var(--bg-1)] px-3.5 py-3 text-[12px] @[1020px]:grid-cols-2">
            {rows.filter(([, value]) => value !== '').map(([name, value]) => (
                <div key={name} data-mail-detail={name} className="flex min-w-0 gap-3">
                    <dt className="w-[5.5rem] shrink-0 text-[var(--fg-3)]">{name}</dt>
                    <dd className="min-w-0 flex-1 text-[var(--fg-1)] [overflow-wrap:anywhere]">
                        {value}
                        {notes[name] ? (
                            <span data-mail-note={name} className="flex items-start gap-1.5 text-[11px] text-[var(--fg-3)]">
                                {notes[name][1] ? <Icon name="triangle-alert" size="xs" className="mt-0.5 shrink-0 text-[var(--warning)]" /> : null}
                                <span className="min-w-0">{notes[name][0]}</span>
                            </span>
                        ) : null}
                    </dd>
                </div>
            ))}
        </dl>
    );
}

/** The first two, and how many more. */
function toWords(to: readonly string[]): string {
    return to.length > 3 ? `${to.slice(0, 2).join(', ')} and ${to.length - 2} more` : to.join(', ');
}

const TABS: ReadonlyArray<readonly [MailTab, string]> = [['look', 'Preview'], ['text', 'Text'], ['html', 'HTML'], ['raw', 'Raw'], ['headers', 'Headers'], ['files', 'Attachments']];
const chosen = 'bg-[var(--bg-3)] text-[var(--fg-1)] hover:bg-[var(--bg-3)] dark:bg-[var(--bg-3)] dark:text-[var(--fg-1)] dark:hover:bg-[var(--bg-3)]';

function Opened({ message, view, onView, asks }: { message: GenieMailMessage; view: MailView; onView: (view: MailView) => void; asks: MailAsks }) {
    const [details, setDetails] = useState(false);
    const { tab, width } = view, { html } = message;
    return (
        <div data-mail-open={message.id} className="flex min-h-full min-w-0 flex-col gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
                <span data-mail-who="" className="min-w-0 text-[var(--fg-3)] [overflow-wrap:anywhere]"><span className="text-[var(--fg-1)]">{message.fromName ?? message.from ?? 'no sender'}</span>{message.to.length > 0 ? <> to <span className="text-[var(--fg-1)]">{toWords(message.to)}</span></> : null}</span>
                <Button type="button" size="xs" variant="ghost" iconTrailing={details ? 'chevron-up' : 'chevron-down'} aria-expanded={details} data-action="mail-details" onClick={() => setDetails((on) => !on)}>Details</Button>
            </div>
            {details ? <Details message={message} /> : null}
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--border-1)]">
                <Tabs activeTab={tab} onTabChange={(t) => onView({ ...view, tab: t as MailTab })} variant="underline" className="min-w-0">
                    <Tabs.List className="flex-wrap border-transparent dark:border-transparent">
                        {TABS.map(([id, name]) => (
                            <Tabs.Tab key={id} value={id} data-mail-as={id} className={`flex shrink-0 items-center gap-1 whitespace-nowrap px-2.5 py-1.5 text-[13px] ${id === tab ? 'border-[var(--fg-1)] text-[var(--fg-1)] dark:border-[var(--fg-1)] dark:text-[var(--fg-1)]' : 'text-[var(--fg-3)] hover:text-[var(--fg-1)] dark:text-[var(--fg-3)]'}`}>
                                {name}
                                {id === 'files' && message.attachmentFiles.length > 0 ? <span className="text-[11px] tabular-nums">{message.attachmentFiles.length}</span> : null}
                                {id === 'text' && textFinding(message) ? <span data-mail-finding="" title={textFinding(message)!} className="flex"><Icon name="triangle-alert" size="xs" className="text-[var(--warning)]" /></span> : null}
                            </Tabs.Tab>
                        ))}
                    </Tabs.List>
                </Tabs>
                {tab === 'look' && html !== undefined ? (
                    <span role="group" aria-label="How wide it is drawn" className="mb-1 ml-auto flex shrink-0 gap-0.5 rounded-md bg-[var(--bg-1)] p-0.5">
                        {([['desktop', 'Desktop', 'monitor'], ['phone', 'Phone', 'smartphone']] as const).map(([id, name, icon]) => (
                            <Button key={id} type="button" size="xs" variant="ghost" icon={icon} data-mail-wide={id} aria-pressed={id === width} className={id === width ? chosen : 'text-[var(--fg-3)]'} onClick={() => onView({ ...view, width: id })}>{name}</Button>
                        ))}
                    </span>
                ) : null}
            </div>
            <div role="tabpanel" data-mail-panel={tab} className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
                {tab === 'look' ? (html !== undefined ? <Look message={message} html={html} pictures={asks.pictures} width={width} /> : <NoLook message={message} />)
                    : tab === 'text' ? <TextTab message={message} />
                    : tab === 'html' ? <HtmlTab message={message} />
                    : tab === 'files' ? <FilesTab message={message} asks={asks} />
                    : <SourceTab message={message} asks={asks} of={tab} />}
            </div>
        </div>
    );
}

export interface MailPreviewProps {
    id: string;
    /** Its row in the list: what is known until it is read, and when it came. */
    item: GenieMailItem | null;
    message: GenieMailMessage | null;
    problem?: string | null | undefined;
    now: number;
    view: MailView;
    onView: (view: MailView) => void;
    asks: MailAsks;
    onBack: () => void;
    /** Deletes it. Absent = nobody here may. */
    onDelete?: ((ids: readonly string[]) => unknown) | undefined;
}

export function MailPreview({ id, item, message, problem, now, view, onView, asks, onBack, onDelete }: MailPreviewProps) {
    const read = message?.id === id ? message : null, known = read ?? item;
    return (
        <>
            <div className="flex shrink-0 items-start gap-2 px-5 pt-4">
                <Button type="button" size="xs" variant="ghost" icon="arrow-left" data-mail-back="" aria-label="Back to the list" title="Back to the list" onClick={onBack} className="@[1020px]:hidden" />
                <h2 data-mail-subject="" className="max-h-[6.5rem] min-w-0 flex-1 overflow-y-auto text-[15px] font-semibold text-[var(--fg-1)] [overflow-wrap:anywhere]">{known ? known.subject || '(no subject)' : null}</h2>
                {/* When it came, which only its row knows; the mail itself has the date the app wrote (Details). */}
                {item && Number.isFinite(item.at) ? <span className="shrink-0 pt-0.5 font-mono text-[11px] text-[var(--fg-4)]">{ago(item.at, now)}</span> : null}
                {onDelete ? <HostButton action="mail.delete" of={id} listed={deletionOf([id])} type="button" size="sm" variant="ghost" icon="trash-2" data-action="mail-delete-open" className="border border-[var(--border-2)]" run={() => onDelete([id])}>Delete</HostButton> : null}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-2 pb-5">
                {problem ? <p data-mail-problem={id} className="text-[13px] text-[var(--danger)]">{problem}</p>
                    : read ? <Opened key={id} message={read} view={view} onView={onView} asks={asks} />
                    : <p data-mail-loading={id} className="text-[13px] text-[var(--fg-4)]">Opening…</p>}
            </div>
        </>
    );
}
