import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Button, Icon, Modal, Progress } from '@particle-academy/react-fancy';
import { ago } from '../../core/inbox-threads.js';
import type { GenieMailFile, GenieMailItem, GenieMailList, GenieMailMessage, GenieMailSetup, GenieMailSource, GenieMailStep } from '../../core/genie-mail-inbox.js';
import { idsShown, NO_WORKSPACE, type GenieMailDone, type GenieMailGroup, type GenieMailWhose, type MailShow } from '../../core/genie-mail-keep.js';
import type { FeatureData } from '../features.js';
import { mailDocument } from '../mail-html.js';
import { formatElapsed } from '../toolchain-view.js';
import { HostButton } from './HostButton.js';

/**
 * THE SIDEBAR INBOX IS GENIE MAIL (Tynn #1135; the owner, 2026-12-18: "The fucking Inbox is for the genie hosted
 * mailpit!!! Not a fucking user directed AgentInbox"). What Genie's hosted Mailpit caught, every workspace's, newest
 * first, read by the host (main/feature-mail.ts) and asked for through the window's feature path.
 *
 *  - a message opens beside the list or in its place, and the list's rows do not move (the unread mark keeps its slot when it goes); opening it reads
 *    it through the host, and Mailpit marks it read;
 *  - a mail with HTML opens as it looks (Tynn #1247), in a frame that runs no script and has no part in this page
 *    (renderer/mail-html.ts), with its text one press away; its remote pictures come when the person asks, each time anew, and a
 *    link opens in their browser;
 *  - it is emptied one workspace at a time (Tynn #1431; the person's pick of 2026-12-28): a button for each workspace over the
 *    list, and what the header offers acts on what is shown. Only what was counted or has a tick on screen goes;
 *  - nothing here is the AgentInbox: no agent mail, and no Reply into it. An agent answers the person in its chat.
 *
 * IT IS A PAGE (Tynn #1258; the owner, 2026-12-23: "the Genie Inbox should not be a flyout, it should be a page like everything
 * else"), with the open mail in its address (core/person-inbox.ts `mailRoute`). List and mail stand beside each other only
 * where that leaves the mail about 600 px (Tynn #1247): from 1020 px of the page's own width, 380 of them the list's. Narrower, as at
 * 1280 with the chat open, the mail takes the list's place, with a way back.
 */
export interface GenieMailPageViewProps {
    /** `null` = being read. */
    list: GenieMailList | null;
    /** The open mail; `null` = none. */
    openId: string | null;
    /** The open message, once the host answered; `null` while it is read. */
    message: GenieMailMessage | null;
    /** Why the open message could not be read, in words. */
    messageProblem?: string | null | undefined;
    now: number;
    onOpen: (id: string | null) => void;
    /** Fetch these remote pictures of a mail; answers those that came, as data. */
    pictures?: AskPictures | undefined;
    /** It has been read for LIST_WAIT_MS with no answer (Tynn #1447). */
    late?: boolean | undefined;
    /** Read the list again, when it could not be read and nothing says what would mend that. */
    onAgain?: (() => void) | undefined;
    /** It is being read again. */
    againBusy?: boolean | undefined;
    /** Genie Mail is not ready, and this is how it stands (Tynn #1242); absent/null = it is. */
    setup?: GenieMailSetup | null | undefined;
    /** The one button of what stands in the way. */
    onSetup?: (() => void) | undefined;
    /** That button was pressed and is not answered yet. */
    setupBusy?: boolean | undefined;
    /** Why the last press came to nothing. */
    setupProblem?: string | null | undefined;
    /** What empties it and marks it read (Tynn #1431). Absent = nothing here can. */
    tools?: MailTools | undefined;
    /** What is being emptied with its question closed, or stopped then. */
    away?: readonly Away[] | undefined;
}

/** What came of deleting or marking read, with the list as it is now; `null` = that could not be read. */
export interface MailCame { readonly done: GenieMailDone; readonly list: GenieMailList | null }
export function mailCame(d: FeatureData): MailCame {
    if (!d.mail?.done) throw new Error('Genie Mail did not say what came of it');
    return { done: d.mail.done, list: d.mail.list ?? null };
}

export interface MailTools {
    /** The computer this is on: what came of a press is said there. */
    readonly at: string;
    readonly show: MailShow;
    readonly onShow: (show: MailShow) => void;
    /** The mails with a tick; `null` = the rows have no box. */
    readonly ticks: ReadonlySet<string> | null;
    readonly onPick: (on: boolean) => void;
    readonly onTick: (id: string) => void;
    /** Each answers, or refuses in words. */
    readonly onEmpty: () => Promise<unknown>;
    readonly onReadAll: () => Promise<unknown>;
    readonly onDelete: (ids: readonly string[]) => Promise<unknown>;
    readonly onKeep: (value: string) => Promise<unknown>;
}

export type AskPictures = (id: string, urls: readonly string[]) => Promise<Readonly<Record<string, string>>>;

const STEP_WORDS: Record<GenieMailStep, string> = { docker: 'Starting Docker', download: 'Downloading', start: 'Starting' };

/** GENIE MAIL ON ITS WAY (Tynn #1242): what Genie is doing, or the one thing the person can press. */
function SetupPane({ setup, onPress, busy, problem }: { setup: GenieMailSetup; onPress?: (() => void) | undefined; busy: boolean; problem: string | null }) {
    const working = setup.state === 'working';
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (!working) return undefined;
        setNow(Date.now());
        const tick = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(tick);
    }, [working]);
    if (setup.state === 'working') {
        return (
            <div data-mail-setup="working" data-mail-step={setup.step} className="flex flex-col gap-3 px-6 py-10">
                <span className="flex items-center gap-2 text-[14px] font-semibold text-[var(--fg-1)]">
                    <Icon name="loader-circle" size="sm" className="shrink-0 animate-spin" />
                    Setting up Genie Mail
                </span>
                <Progress indeterminate size="sm" color="blue" aria-label="Setting up Genie Mail" />
                <span className="flex items-center text-[12px] text-[var(--fg-3)]">
                    <span>{STEP_WORDS[setup.step]}</span>
                    <span data-mail-elapsed="" className="ml-auto font-mono">{formatElapsed(Math.max(0, now - setup.since))}</span>
                </span>
            </div>
        );
    }
    const say = setup.state === 'docker'
        ? setup.how === 'install' ? { icon: 'server', title: 'Genie Mail needs Docker', button: 'Get Docker', go: 'arrow-right' } : { icon: 'server', title: 'Docker is not running', button: 'Start Docker', go: 'play' }
        : setup.state === 'stopped' ? { icon: 'inbox', title: 'Genie Mail is stopped', button: 'Start', go: 'play' }
        : { icon: 'triangle-alert', title: 'Genie Mail did not start', button: 'Try again', go: 'rotate-cw' };
    const why = problem ?? (setup.state === 'failed' ? setup.reason : null);
    return (
        <div data-mail-setup={setup.state} className="flex flex-col items-center gap-3 px-6 py-10 text-center">
            <Icon name={say.icon} size="lg" className="text-[var(--fg-3)]" />
            <span className="text-[14px] font-semibold text-[var(--fg-1)]">{say.title}</span>
            {why ? <span data-mail-setup-why="" className="max-w-full break-words text-[12px] text-[var(--fg-3)]">{why}</span> : null}
            <Button type="button" size="sm" color="blue" icon={say.go} loading={busy} disabled={busy} data-action="mail-setup" onClick={onPress}>{say.button}</Button>
        </div>
    );
}

/** How long a list is waited for before the page says that none came. One that comes later is still shown. */
const LIST_WAIT_MS = 20_000;

/** The list being read, with how long already. */
function ReadingList() {
    const [since] = useState(() => Date.now());
    const [now, setNow] = useState(since);
    useEffect(() => { const tick = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(tick); }, []);
    return (
        <div data-mail-loading="" className="flex min-h-0 flex-1 flex-col gap-3 px-6 py-10 text-[13px] text-[var(--fg-3)]">
            <Progress indeterminate size="sm" color="blue" aria-label="Reading Genie Mail" />
            <span className="flex items-center">
                <span>Reading Genie Mail…</span>
                <span data-mail-elapsed="" className="ml-auto font-mono text-[12px]">{formatElapsed(Math.max(0, now - since))}</span>
            </span>
        </div>
    );
}

/** Why there is no list, and the button that reads it again. */
function NoList({ reason, late, onAgain, busy }: { reason: string; late: boolean; onAgain?: (() => void) | undefined; busy: boolean }) {
    return (
        <div data-mail-problem="" {...(late ? { 'data-mail-late': '' } : {})} className="flex min-h-0 flex-1 flex-col items-center gap-3 px-6 py-10 text-center">
            <Icon name="inbox" size="lg" className="text-[var(--fg-3)]" />
            <span className="max-w-full break-words text-[13px] text-[var(--fg-2)]">{reason}</span>
            {onAgain ? <Button type="button" size="sm" color="blue" icon="rotate-cw" loading={busy} disabled={busy} data-action="mail-again" onClick={onAgain}>Try again</Button> : null}
        </div>
    );
}

function sizeWords(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** A mail as it looks, with what is left out of it said over it. */
function MailLook({ message, html, pictures }: { message: GenieMailMessage; html: string; pictures?: AskPictures | undefined }) {
    const [came, setCame] = useState<Readonly<Record<string, string>>>({});
    const [state, setState] = useState<'off' | 'asked' | 'answered'>('off');
    const [problem, setProblem] = useState<string | null>(null);
    const { doc, remote } = useMemo(() => mailDocument(html, { inline: message.inline, pictures: came }), [html, message.inline, came]);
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
                    <span className="min-w-0 break-words">{problem ?? (missing ? `${remote.length === 1 ? '1 picture' : `${remote.length} pictures`} could not be loaded.` : 'Pictures from the internet are not loaded.')}</span>
                    {pictures && able.length > 0 ? <Button type="button" size="xs" color="blue" icon={state === 'answered' ? 'rotate-cw' : 'image'} loading={state === 'asked'} disabled={state === 'asked'} data-action="mail-pictures" onClick={press}>{state === 'answered' ? 'Try again' : 'Show pictures'}</Button> : null}
                </div>
            ) : null}
            {/* No script and no part in this page. `allow-popups` lets a link ask for a window, which main opens in the person's browser (main/external-links.ts). */}
            <iframe data-mail-html="" title="The mail as it looks" sandbox="allow-popups" srcDoc={doc} className="block min-h-[16rem] w-full flex-1 rounded-sm border border-[var(--border-1)] bg-white" />
        </>
    );
}

function MessageBody({ id, message, problem, pictures }: { id: string; message: GenieMailMessage | null; problem?: string | null | undefined; pictures?: AskPictures | undefined }) {
    const [asText, setAsText] = useState(false);
    if (problem) return <p data-mail-problem={id} className="text-[13px] text-[var(--danger)]">{problem}</p>;
    if (!message || message.id !== id) return <p data-mail-loading={id} className="text-[13px] text-[var(--fg-4)]">Opening…</p>;
    const { html } = message;
    const look = html !== undefined && !asText;
    return (
        <div data-mail-open={id} className="flex min-h-full flex-col gap-4">
            <span className="flex flex-col gap-0.5 text-[12px] text-[var(--fg-3)]">
                <span className="break-all">From {message.fromName ? `${message.fromName} <${message.from ?? ''}>` : message.from ?? 'no sender'}</span>
                {message.to.length > 0 ? <span className="break-all">To {message.to.join(', ')}</span> : null}
                {message.cc.length > 0 ? <span className="break-all">Cc {message.cc.join(', ')}</span> : null}
            </span>
            {html !== undefined && message.text.trim() !== '' ? (
                <span className="flex gap-1">
                    <Button type="button" size="xs" variant={look ? 'default' : 'ghost'} icon="mail" data-mail-as="look" aria-pressed={look} onClick={() => setAsText(false)}>Mail</Button>
                    <Button type="button" size="xs" variant={look ? 'ghost' : 'default'} icon="file-text" data-mail-as="text" aria-pressed={!look} onClick={() => setAsText(true)}>Text</Button>
                </span>
            ) : null}
            {look ? <MailLook message={message} html={html} pictures={pictures} /> : message.htmlOnly ? (
                <p data-mail-html-only="" className="text-[13px] text-[var(--fg-3)]">{message.htmlTooLarge ? 'This mail is too large to show here.' : message.webInbox ? 'This message has only HTML. Genie shows mail as text, so it is not drawn here; Genie Mail’s web inbox (mail.gen) shows it.' : 'This mail has no text version.'}</p>
            ) : (
                <p data-mail-text="" className="whitespace-pre-wrap break-words text-[13px] text-[var(--fg-2)]">{message.text}</p>
            )}
            {message.attachmentFiles.length > 0 ? (
                <ul className="flex flex-wrap gap-1.5">
                    {message.attachmentFiles.map((a, i) => (
                        <li key={`${a.name}-${i}`} data-mail-attachment={a.name} className="flex items-center gap-1 rounded-sm border border-[var(--border-1)] px-1.5 py-0.5 text-[11px] text-[var(--fg-3)]">
                            <Icon name="paperclip" size="xs" />
                            <span>{a.name}</span>
                            <span className="text-[var(--fg-4)]">{sizeWords(a.size)}</span>
                        </li>
                    ))}
                </ul>
            ) : null}
        </div>
    );
}

const mails = (n: number): string => (n === 1 ? '1 mail' : `${n.toLocaleString('en-US')} mails`);

/** `tick`: the row has a box, and a press on it is the box's. */
function Row({ item, open, now, tick, onOpen }: { item: GenieMailItem; open: boolean; now: number; tick?: boolean | undefined; onOpen: (id: string) => void }) {
    const sender = item.fromName ?? item.from ?? 'no sender';
    return (
        <Button
            type="button"
            variant="ghost"
            data-mail-item={item.id}
            data-unread={item.unread ? 'true' : 'false'}
            {...(tick === undefined ? { 'aria-pressed': open } : { role: 'checkbox', 'aria-checked': tick })}
            onClick={() => onOpen(item.id)}
            className={`w-full flex-col items-stretch justify-start rounded-none border-b border-[var(--border-1)] px-3 py-2 text-left font-normal hover:bg-[var(--bg-2)] ${open || tick ? 'bg-[var(--bg-2)]' : ''}`}
            labelClassName={`relative flex w-full flex-col gap-0.5 whitespace-normal ${tick === undefined ? '' : 'pl-[26px]'}`}
        >
            {tick === undefined ? null : <span aria-hidden="true" className={`absolute left-0 top-0.5 flex size-4 items-center justify-center rounded border ${tick ? 'border-transparent bg-[var(--blue-600,#2563eb)] text-white' : 'border-[var(--fg-4)]'}`}>{tick ? <Icon name="check" size="xs" /> : null}</span>}
            <span className="flex items-center gap-2 text-[13px]">
                {/* The unread mark keeps its slot when it goes: reading a message moves nothing. */}
                <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${item.unread ? 'bg-[var(--warning)]' : 'bg-transparent'}`} />
                <span className={`truncate ${item.unread ? 'font-semibold text-[var(--fg-1)]' : 'text-[var(--fg-2)]'}`}>{sender}</span>
                {item.attachments > 0 ? <Icon name="paperclip" size="xs" className="shrink-0 text-[var(--fg-4)]" /> : null}
                <span className="ml-auto shrink-0 font-mono text-[11px] text-[var(--fg-4)]">{Number.isFinite(item.at) ? ago(item.at, now) : ''}</span>
            </span>
            <span className={`truncate pl-3.5 text-[12px] ${item.unread ? 'text-[var(--fg-1)]' : 'text-[var(--fg-3)]'}`}>{item.subject || '(no subject)'}</span>
            <span className="flex items-center gap-2 pl-3.5 text-[11px] text-[var(--fg-4)]">
                <span className="truncate">{item.snippet}</span>
                {item.workspaces.length > 0 ? <span data-mail-workspace={item.workspaces.join(',')} className="ml-auto shrink-0 rounded-sm bg-[var(--bg-2)] px-1 font-mono">{item.workspaces.join(', ')}</span> : null}
            </span>
        </Button>
    );
}

/** A button for each workspace that has mail; none while one has all of it. */
function Shows({ all, groups, tools }: { all: number; groups: readonly GenieMailGroup[]; tools: MailTools }) {
    if (groups.length < 2 && tools.show === null) return null;
    const chip = (show: MailShow, name: string, count: number) => {
        const on = tools.show === show;
        return (
            <Button key={show ?? 'all'} type="button" size="xs" variant="ghost" data-mail-show={show ?? 'all'} aria-pressed={on} title={name} onClick={() => tools.onShow(show)}
                className={`max-w-full rounded-full border font-normal ${on ? 'border-transparent bg-[var(--fg-1)] text-[var(--bg-0)] hover:bg-[var(--fg-1)] dark:text-[var(--bg-0)] dark:hover:bg-[var(--fg-1)]' : 'border-[var(--border-2)] text-[var(--fg-2)]'}`} labelClassName="flex min-w-0 items-center gap-1">
                <span className="max-w-[10rem] truncate">{name}</span>{' '}<span className={`shrink-0 tabular-nums ${on ? 'opacity-75' : 'text-[var(--fg-3)]'}`}>{count.toLocaleString('en-US')}</span>
            </Button>
        );
    };
    return (
        // About three rows of them; more scroll here, and the list keeps its place.
        <div data-mail-shows="" role="group" aria-label="Whose mail is shown" className="flex shrink-0 flex-wrap gap-1.5 max-h-[6.5rem] overflow-y-auto border-b border-[var(--border-1)] px-3 py-2">
            {chip(null, 'All', all)}
            {groups.map((g) => chip(g.id, g.name, g.count))}
        </div>
    );
}

/** The open mail: what it is about, then what it says. */
function Reading({ id, item, message, problem, now, onBack, pictures, onDelete }: { onDelete?: MailTools['onDelete'] | undefined; pictures?: AskPictures | undefined; id: string; item: GenieMailItem | null; message: GenieMailMessage | null; problem?: string | null | undefined; now: number; onBack: () => void }) {
    const known = message?.id === id ? message : item;
    return (
        <>
            <div className="flex shrink-0 items-start gap-2 px-5 pt-4">
                <Button type="button" size="xs" variant="ghost" icon="arrow-left" data-mail-back="" aria-label="Back to the list" title="Back to the list" onClick={onBack} className="@[1020px]:hidden" />
                <h2 className="min-w-0 flex-1 break-words text-[15px] font-semibold text-[var(--fg-1)]">{known ? known.subject || '(no subject)' : null}</h2>
                {known && Number.isFinite(known.at) ? <span className="shrink-0 pt-0.5 font-mono text-[11px] text-[var(--fg-4)]">{ago(known.at, now)}</span> : null}
                {onDelete ? <HostButton action="mail.delete" of={id} type="button" size="sm" variant="ghost" icon="trash-2" data-action="mail-delete-open" className="border border-[var(--border-2)]" run={() => onDelete([id])}>Delete</HostButton> : null}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-3 pb-[calc(1.25rem+var(--toast-clear,0px))]">
                <MessageBody id={id} message={message} problem={problem} pictures={pictures} />
            </div>
        </>
    );
}

export function GenieMailPageView(p: GenieMailPageViewProps) {
    const list = p.list;
    const none = p.late ? <NoList late reason={`Genie Mail did not answer within ${LIST_WAIT_MS / 1000} seconds.`} onAgain={p.onAgain} busy={p.againBusy === true} /> : <ReadingList />;
    // One thing over the whole page while there is no mail to choose from and none open.
    const whole = p.setup ? (
        <SetupPane setup={p.setup} onPress={p.onSetup} busy={p.setupBusy === true} problem={p.setupProblem ?? null} />
    ) : list === null ? (
        none
    ) : list.problem ? (
        <NoList late={false} reason={list.problem} onAgain={p.onAgain} busy={p.againBusy === true} />
    ) : list.items.length === 0 && p.openId === null ? (
        <div data-mail-empty="" className="flex flex-col items-center gap-3 px-6 py-10 text-center">
            <Icon name="inbox" size="lg" className="text-[var(--fg-4)]" />
            <span className="text-[13px] text-[var(--fg-4)]">No mail. What your apps send through Genie Mail shows here.</span>
        </div>
    ) : null;
    const items = list?.items ?? [];
    const groups = whole === null ? list?.groups : undefined, tools = groups ? p.tools : undefined;
    const group = tools && tools.show !== null ? groups?.find((g) => g.id === tools.show) ?? null : null;
    // The rows of the one that was shown before are not this one's.
    const coming = tools !== undefined && (list?.show ?? null) !== tools.show;
    const shown = group?.count ?? list?.total ?? 0, unread = group ? group.unread : list?.unread ?? 0;
    // Only what is on screen: a tick that newer mail pushed off the page counts no more.
    const ticked = tools?.ticks && !coming ? items.filter((i) => tools.ticks!.has(i.id)).map((i) => i.id) : [];
    const line = 'border border-[var(--border-2)]';
    return (
        <div data-surface="mail" data-person-inbox="" className="@container flex h-full min-h-0 flex-1 flex-col">
            <div data-view-header="" className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--border-1)] py-2 pl-7 pr-5">
                <h1 className="min-w-0 truncate text-lg font-semibold tracking-tight">Inbox</h1>
                <span data-mail-total="" className="shrink-0 text-sm text-[var(--fg-3)]">Genie Mail{groups && list ? ` · ${mails(list.total)}` : ''}</span>
                {tools ? (
                    // They act on the list, so they go with it where the open mail is in its place.
                    <div data-mail-acts="" className={`${p.openId === null ? 'flex' : 'hidden @[1020px]:flex'} ml-auto flex-wrap items-center gap-2`}>
                        <Button type="button" size="sm" variant="ghost" icon="square-check" className={line} data-action="mail-pick" aria-pressed={tools.ticks !== null} onClick={() => tools.onPick(tools.ticks === null)}>Pick</Button>
                        <HostButton action="mail.read-all" of={tools.show ?? 'all'} during={tools.at} type="button" size="sm" variant="ghost" icon="check-check" className={line} data-action="mail-read-all" disabled={unread === 0} title={`Mark the ${unread} unread${group ? ` of ${ofWords(group)}` : ''} read`} run={tools.onReadAll}>{group ? 'Mark these read' : 'Mark all read'}</HostButton>
                        <HostButton action="mail.whose" of={tools.show ?? 'all'} during={tools.at} type="button" size="sm" variant="ghost" icon="trash-2" className={line} data-action="mail-empty" title={group ? `Delete the mail of ${ofWords(group)}` : 'Delete all mail'} run={tools.onEmpty}>Empty</HostButton>
                    </div>
                ) : null}
            </div>
            {tools && list?.askKeep ? (
                <div data-mail-ask-keep="" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--border-1)] bg-[var(--bg-1)] py-2 pl-7 pr-5 text-[13px] text-[var(--fg-1)]">
                    <Icon name="clock" size="sm" className="shrink-0" />
                    <span className="min-w-0 flex-1 basis-60">Genie can delete mail after {list.askKeep.days} days.{list.askKeep.older > 0 ? ` ${list.askKeep.older} of these ${list.askKeep.older === 1 ? 'is' : 'are'} older.` : ''}</span>
                    <span className="flex flex-wrap gap-2">
                        <HostButton action="mail.keep" of="days" during={tools.at} type="button" size="sm" color="blue" data-action="mail-keep-days" run={() => tools.onKeep(String(list.askKeep!.days))}>Delete after {list.askKeep.days} days</HostButton>
                        <HostButton action="mail.keep" of="all" during={tools.at} type="button" size="sm" variant="ghost" className={line} data-action="mail-keep-all" run={() => tools.onKeep('none')}>Keep them</HostButton>
                    </span>
                </div>
            ) : null}
            {(p.away ?? []).map((a) => (
                <div key={a.run} data-mail-emptying="" role={a.why === null ? 'status' : 'alert'} className="flex shrink-0 items-start gap-2 border-b border-[var(--border-1)] bg-[var(--bg-1)] py-2 pl-7 pr-5 text-[13px]">
                    {a.why === null ? <Icon name="loader-circle" size="sm" className="mt-0.5 shrink-0 animate-spin" /> : null}
                    <span className={`min-w-0 flex-1 break-words ${a.why === null ? 'text-[var(--fg-1)]' : 'text-[var(--danger)]'}`}>Deleting {a.what}{a.why === null ? '' : ` stopped: ${a.why}`}</span>
                    {a.why === null ? null : <Button type="button" size="xs" variant="ghost" icon="x" data-action="mail-emptying-dismiss" aria-label="Dismiss" title="Dismiss" onClick={() => away.end(a.run)} />}
                </div>
            ))}
            {whole !== null ? <div className="min-h-0 flex-1 overflow-y-auto pb-[var(--toast-clear,0px)]">{whole}</div> : (
                <div className="flex min-h-0 flex-1">
                    <div data-mail-list="" className={`${p.openId === null ? 'flex' : 'hidden @[1020px]:flex'} min-h-0 w-full min-w-0 flex-col border-[var(--border-1)] @[1020px]:w-[40%] @[1020px]:max-w-[380px] @[1020px]:shrink-0 @[1020px]:border-r`}>
                        {tools ? <Shows all={list?.total ?? 0} groups={groups!} tools={tools} /> : null}
                        {tools?.ticks ? (
                            <div data-mail-picked="" className="flex min-h-11 shrink-0 items-center gap-2 border-b border-[var(--border-1)] bg-[var(--bg-1)] py-1.5 pl-3 pr-2 text-[13px]">
                                <span className="font-semibold text-[var(--fg-1)]">{ticked.length} picked</span>
                                <span className="ml-auto flex items-center gap-1">
                                    <HostButton action="mail.delete" of={`picked ${tools.show ?? 'all'}`} during={tools.at} type="button" size="sm" color="red" icon="trash-2" data-action="mail-delete-picked" disabled={ticked.length === 0} run={() => tools.onDelete(ticked)}>Delete</HostButton>
                                    <Button type="button" size="sm" variant="ghost" icon="x" data-action="mail-pick-end" aria-label="Stop picking" title="Stop picking" onClick={() => tools.onPick(false)} />
                                </span>
                            </div>
                        ) : null}
                        {coming ? none : (
                            <ul className="min-h-0 flex-1 overflow-y-auto pb-[var(--toast-clear,0px)]">
                                {items.map((item) => <li key={item.id}><Row item={item} open={item.id === p.openId} now={p.now} tick={tools?.ticks?.has(item.id)} onOpen={tools?.ticks ? tools.onTick : p.onOpen} /></li>)}
                            </ul>
                        )}
                        {tools && !coming && shown > items.length ? <p data-mail-newest="" className="shrink-0 border-t border-[var(--border-1)] px-3 py-1.5 text-[11px] text-[var(--fg-3)]">The newest {items.length} of {shown.toLocaleString('en-US')}</p> : null}
                    </div>
                    <div key={p.openId ?? ''} data-mail-reading={p.openId ?? ''} className={`${p.openId === null ? 'hidden @[1020px]:flex' : 'flex'} min-h-0 min-w-0 flex-1 flex-col`}>
                        {p.openId === null
                            ? <p className="px-5 py-10 text-center text-[13px] text-[var(--fg-4)]">Choose a mail to read it.</p>
                            : <Reading id={p.openId} item={items.find((i) => i.id === p.openId) ?? null} message={p.message} problem={p.messageProblem} now={p.now} onBack={() => p.onOpen(null)} pictures={p.pictures} onDelete={tools?.onDelete} />}
                    </div>
                </div>
            )}
        </div>
    );
}

const ofWords = (g: GenieMailGroup): string => (g.id === NO_WORKSPACE ? 'no workspace' : g.name);

/** One emptying under way, or stopped (`why`). */
interface Away { readonly run: number; /** The computer it is on. */ readonly at: string; readonly what: string; readonly why: string | null }
/** Kept by the window: closing the question, or leaving the page, does not stop it, and why it stopped is still to be said. */
class Aways {
    #all: readonly Away[] = [];
    readonly #listeners = new Set<() => void>();
    readonly all = (): readonly Away[] => this.#all;
    readonly subscribe = (listener: () => void): (() => void) => { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; };
    put(one: Away): void { this.#set([...this.#all.filter((a) => a.run !== one.run), one]); }
    end(run: number): void { this.#set(this.#all.filter((a) => a.run !== run)); }
    #set(all: readonly Away[]): void { this.#all = all; for (const listener of this.#listeners) listener(); }
}
const away = new Aways();
let runs = 0;

/** What Empty is about to delete: the mails as they were counted when it was pressed. */
interface Emptying {
    /** This question, and no other: what came of one is not said by the next. */
    readonly run: number;
    readonly ids: readonly string[];
    /** How many of them are still there. */
    readonly left: number;
    readonly shared: number;
    /** Whose; `null` = all of it. */
    readonly of: string | null;
}

/** THE QUESTION BEFORE IT IS EMPTIED: how many mails, of which workspace. What comes while it is open is not among them, and stays. */
function EmptyQuestion({ what, onDelete, onClose }: { what: Emptying; onDelete: () => Promise<unknown>; onClose: () => void }) {
    const [deleting, setDeleting] = useState(false);
    const run = async (): Promise<unknown> => {
        setDeleting(true);
        try { return await onDelete(); } finally { setDeleting(false); }
    };
    return (
        <Modal open onClose={onClose} size="sm" data-mail-question="">
            <Modal.Header>{`Delete ${what.left === 1 ? '' : 'all '}${mails(what.left)}${what.of === null ? '' : ` of ${what.of}`}?`}</Modal.Header>
            <Modal.Body>
                <p className="break-words text-sm text-[var(--fg-2)]">{what.shared > 0 ? `${what.shared} of them ${what.shared === 1 ? 'is' : 'are'} another workspace’s too. ` : ''}This cannot be undone.</p>
            </Modal.Body>
            <Modal.Footer>
                <Button type="button" size="sm" variant="ghost" className="border border-[var(--border-2)]" data-action="mail-empty-cancel" disabled={deleting} onClick={onClose}>Cancel</Button>
                <HostButton action="mail.delete" of="empty" during={what.run} type="button" size="sm" color="red" icon="trash-2" data-action="mail-empty-confirm" run={run}>{deleting ? 'Deleting' : 'Delete'} {mails(what.left)}</HostButton>
            </Modal.Footer>
        </Modal>
    );
}

/** Why it stopped, and how much of it is as it was. */
function stopped(done: GenieMailDone): { ok: false; reason: string } {
    const left = done.left === null ? 'Genie Mail does not say how many are left.' : `${done.left} of the ${done.asked} ${done.left === 1 ? 'is' : 'are'} still ${done.did === 'read' ? 'unread' : 'here'}.`;
    return { ok: false, reason: `${(done.problem ?? '').replace(/[.]$/, '')}. ${left}` };
}

export interface GenieMailPageProps {
    /** The computer whose mail this is: a window can show another one in its place. Absent = there is one only. */
    at?: string | undefined;
    /** The host's count of arrivals (`features.mail.changed`): when it moves, the page lists again. */
    changed: number;
    /** The open mail, from the address; `null` = the list alone. */
    openId: string | null;
    /** Goes to a mail's address, or back to the list's. */
    onOpen: (id: string | null) => void;
    list: (show: MailShow) => Promise<GenieMailList>;
    /** Every mail by workspace; delete exactly these; mark read what is unread of these; how long it is kept (Tynn #1431). All, or none of them. */
    whose?: (() => Promise<GenieMailWhose>) | undefined;
    remove?: ((ids: readonly string[], show: MailShow) => Promise<MailCame>) | undefined;
    readAll?: ((show: MailShow) => Promise<MailCame>) | undefined;
    keep?: ((value: string) => Promise<void>) | undefined;
    read: (id: string) => Promise<GenieMailMessage>;
    /** The remote pictures of a mail, when the person asks for them. */
    pictures?: AskPictures | undefined;
    /** The mail as it was sent, and a file of it, when they are looked at (Tynn #498). */
    source?: ((id: string) => Promise<GenieMailSource>) | undefined;
    file?: ((id: string, part: string | null, from: number) => Promise<GenieMailFile>) | undefined;
    /** How Genie Mail's set-up stands now, as the host pushes it (`features.mail.setup`). */
    setup?: GenieMailSetup | null | undefined;
    /** Do the one thing `setup` offers. Answers why it came to nothing, or null. */
    onSetup?: ((setup: GenieMailSetup) => Promise<string | null>) | undefined;
    /** The clock the list reads `ago` from; absent = now. */
    now?: number | undefined;
}

const why = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Another computer's mail is another page: no question, tick, row or workspace of the one shown before. */
export function GenieMailPage(p: GenieMailPageProps) { return <MailOfOne key={p.at ?? ''} {...p} />; }
/** The page over a host. It lists when opened and when mail arrives, and reads the mail its address names once there is a list. */
function MailOfOne(p: GenieMailPageProps) {
    const at = p.at ?? '';
    const [list, setList] = useState<GenieMailList | null>(null);
    const [message, setMessage] = useState<GenieMailMessage | null>(null);
    const [messageProblem, setMessageProblem] = useState<string | null>(null);
    const [setupBusy, setSetupBusy] = useState(false);
    const [setupProblem, setSetupProblem] = useState<string | null>(null);
    /** The person asked for the list again, and is not answered yet. */
    const [againBusy, setAgainBusy] = useState(false);
    const [late, setLate] = useState(false);
    const [show, setShow] = useState<MailShow>(null);
    const [ticks, setTicks] = useState<ReadonlySet<string> | null>(null);
    const [emptying, setEmptying] = useState<Emptying | null>(null);
    const ports = useRef(p);
    ports.current = p;
    const showing = useRef(show);
    showing.current = show;
    /** The question on screen; none once the page is left. */
    const asking = useRef<number | null>(null);
    asking.current = emptying?.run ?? null;
    const here = useRef(true);
    useEffect(() => { here.current = true; return () => { here.current = false; asking.current = null; }; }, []);
    const under = useSyncExternalStore(away.subscribe, away.all, away.all);

    /**
     * THE LIST, ONE READ AT A TIME (Tynn #1447). `last` and `shown` number the reads: an answer is shown when it is newer than the one
     * on screen, also when mail has arrived since it was asked for; `more` then has it read once more. `open` is the read that is
     * waited for, and none is waited for longer than LIST_WAIT_MS.
     */
    const reads = useRef<{ last: number; shown: number; more: boolean; open: { readonly n: number; readonly of: MailShow; readonly timer: ReturnType<typeof setTimeout> } | null }>({ last: 0, shown: 0, more: false, open: null });
    const readList = (): void => {
        const r = reads.current, n = ++r.last, of = showing.current;
        if (r.open) clearTimeout(r.open.timer);
        const over = (): void => {
            if (r.open?.n !== n) return;
            clearTimeout(r.open.timer);
            r.open = null;
            if (r.more) readList();
        };
        r.more = false;
        r.open = { n, of, timer: setTimeout(() => { setLate(true); setAgainBusy(false); over(); }, LIST_WAIT_MS) };
        const listed = (l: GenieMailList): void => {
            if (!here.current) return;
            if (n > r.shown && showing.current === of) { r.shown = n; setList(l); setLate(false); setAgainBusy(false); }
            over();
        };
        ports.current.list(of).then(listed, (error: unknown) => listed({ items: [], total: 0, problem: why(error) }));
    };
    useEffect(() => {
        const r = reads.current;
        if (r.open?.of === show) r.more = true;
        else { setLate(false); readList(); }
    }, [p.changed, show]);
    useEffect(() => () => { const r = reads.current; if (r.open) clearTimeout(r.open.timer); r.open = null; r.more = false; }, []);

    /** Another one's mail: what had a tick is out of sight, so it has none any more. */
    const showOf = (next: MailShow): void => { setShow(next); setTicks((t) => (t ? new Set() : null)); };
    // Its last mail is gone, by whoever's hand: all of it again.
    const gone = show !== null && list !== null && !list.problem && !list.setup && (list.total === 0 || (list.show === show && list.groups?.some((g) => g.id === show) === false));
    useEffect(() => { if (gone) showOf(null); }, [gone]);

    const came = (c: MailCame): void => { if (c.list && (c.list.total === 0 || (c.list.show ?? null) === showing.current)) { reads.current.shown = reads.current.last; setList(c.list); } };
    const remove = async (ids: readonly string[]): Promise<GenieMailDone> => {
        const c = await ports.current.remove!(ids, showing.current);
        came(c);
        // It is gone: nothing to read there.
        if (here.current && c.done.problem === undefined && ports.current.openId !== null && ids.includes(ports.current.openId)) ports.current.onOpen(null);
        return c.done;
    };
    const tools: MailTools | undefined = p.whose && p.remove && p.readAll ? {
        at, show, onShow: (next) => { if (next !== show) showOf(next); },
        ticks, onPick: (on) => setTicks(on ? new Set() : null),
        onTick: (id) => setTicks((t) => { const next = new Set(t); if (!next.delete(id)) next.add(id); return next; }),
        onEmpty: async () => {
            const group = list?.groups?.find((g) => g.id === show), whose = await ports.current.whose!(), ids = idsShown(whose, show);
            if (ids.length === 0) return { ok: false, reason: 'There is no mail of it any more.' };
            setEmptying({ run: ++runs, ids, left: ids.length, shared: whose.workspaces.find((w) => w.workspaceId === show)?.shared ?? 0, of: show === null ? null : group ? ofWords(group) : 'this workspace' });
            return true;
        },
        onReadAll: async () => { const c = await ports.current.readAll!(show); came(c); return c.done.problem === undefined ? true : stopped(c.done); },
        onDelete: async (ids) => { const done = await remove(ids); if (done.problem !== undefined) return stopped(done); setTicks((t) => (t && ids.some((id) => t.has(id)) ? null : t)); return true; },
        onKeep: async (value) => { await ports.current.keep!(value); setList((l) => (l ? { ...l, askKeep: undefined } : l)); return true; },
    } : undefined;
    const empty = async (): Promise<unknown> => {
        const { run, ids, of } = emptying!, what = `${mails(emptying!.left)}${of === null ? '' : ` of ${of}`}`;
        // Its question says why while it is open; else the page does.
        const end = (reason: string | null): void => { if (reason === null || asking.current === run) away.end(run); else away.put({ run, at, what, why: reason }); };
        away.put({ run, at, what, why: null });
        try {
            const done = await remove(ids);
            if (done.problem === undefined) { end(null); setEmptying((e) => (e?.run === run ? null : e)); return true; }
            const no = stopped(done);
            end(no.reason);
            setEmptying((e) => (e?.run === run ? { ...e, left: done.left ?? e.left } : e));
            return no;
        } catch (error) { end(why(error)); throw error; }
    };

    // The host's word as it stands now; before its first push, what the list was answered with.
    const setup = p.setup ?? list?.setup ?? null;
    const readable = list !== null && !list.problem && setup === null;
    const { openId } = p;
    useEffect(() => {
        setMessage(null);
        setMessageProblem(null);
        if (openId === null || !readable) return undefined;
        let live = true;
        ports.current.read(openId).then((m) => {
            if (live) setMessage(m);
            // Read now: its row's mark goes, in place.
            setList((l) => (l ? { ...l, items: l.items.map((i) => (i.id === openId ? { ...i, unread: false } : i)) } : l));
        }, (error: unknown) => { if (live) setMessageProblem(why(error)); });
        return () => { live = false; };
    }, [openId, readable]);

    const onSetup = p.onSetup;
    const pressSetup = onSetup && setup ? (): void => {
        setSetupBusy(true);
        setSetupProblem(null);
        onSetup(setup).then(setSetupProblem, (error: unknown) => setSetupProblem(why(error))).finally(() => setSetupBusy(false));
    } : undefined;
    return (<>
        <GenieMailPageView
            list={list} openId={openId} message={message} messageProblem={messageProblem} now={p.now ?? Date.now()} onOpen={p.onOpen}
            onAgain={() => { setAgainBusy(true); readList(); }} againBusy={againBusy} late={late}
            pictures={p.pictures} setup={setup} onSetup={pressSetup} setupBusy={setupBusy} setupProblem={setupProblem}
            tools={tools} away={under.filter((a) => a.at === at && a.run !== emptying?.run)}
        />
        {emptying ? <EmptyQuestion what={emptying} onDelete={empty} onClose={() => setEmptying(null)} /> : null}
    </>);
}
