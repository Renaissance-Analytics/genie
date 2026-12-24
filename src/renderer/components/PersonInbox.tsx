import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Icon, Progress } from '@particle-academy/react-fancy';
import { ago } from '../../core/inbox-threads.js';
import type { GenieMailItem, GenieMailList, GenieMailMessage, GenieMailSetup, GenieMailStep } from '../../core/genie-mail-inbox.js';
import { mailDocument } from '../mail-html.js';
import { formatElapsed } from '../toolchain-view.js';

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

function Row({ item, open, now, onOpen }: { item: GenieMailItem; open: boolean; now: number; onOpen: (id: string) => void }) {
    const sender = item.fromName ?? item.from ?? 'no sender';
    return (
        <Button
            type="button"
            variant="ghost"
            data-mail-item={item.id}
            data-unread={item.unread ? 'true' : 'false'}
            aria-pressed={open}
            onClick={() => onOpen(item.id)}
            className={`w-full flex-col items-stretch justify-start rounded-none border-b border-[var(--border-1)] px-3 py-2 text-left font-normal hover:bg-[var(--bg-2)] ${open ? 'bg-[var(--bg-2)]' : ''}`}
            labelClassName="flex w-full flex-col gap-0.5 whitespace-normal"
        >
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

/** The open mail: what it is about, then what it says. */
function Reading({ id, item, message, problem, now, onBack, pictures }: { pictures?: AskPictures | undefined; id: string; item: GenieMailItem | null; message: GenieMailMessage | null; problem?: string | null | undefined; now: number; onBack: () => void }) {
    const known = message?.id === id ? message : item;
    return (
        <>
            <div className="flex shrink-0 items-start gap-2 px-5 pt-4">
                <Button type="button" size="xs" variant="ghost" icon="arrow-left" data-mail-back="" aria-label="Back to the list" title="Back to the list" onClick={onBack} className="@[1020px]:hidden" />
                <h2 className="min-w-0 flex-1 break-words text-[15px] font-semibold text-[var(--fg-1)]">{known ? known.subject || '(no subject)' : null}</h2>
                {known && Number.isFinite(known.at) ? <span className="shrink-0 pt-0.5 font-mono text-[11px] text-[var(--fg-4)]">{ago(known.at, now)}</span> : null}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-3 pb-[calc(1.25rem+var(--toast-clear,0px))]">
                <MessageBody id={id} message={message} problem={problem} pictures={pictures} />
            </div>
        </>
    );
}

export function GenieMailPageView(p: GenieMailPageViewProps) {
    const list = p.list;
    // One thing over the whole page while there is no mail to choose from and none open.
    const whole = p.setup ? (
        <SetupPane setup={p.setup} onPress={p.onSetup} busy={p.setupBusy === true} problem={p.setupProblem ?? null} />
    ) : list === null ? (
        <p data-mail-loading="" className="px-4 py-10 text-center text-[13px] text-[var(--fg-4)]">Reading Genie Mail…</p>
    ) : list.problem ? (
        <div data-mail-problem="" className="flex flex-col items-center gap-3 px-6 py-10 text-center">
            <Icon name="inbox" size="lg" className="text-[var(--fg-3)]" />
            <span className="max-w-full break-words text-[13px] text-[var(--fg-2)]">{list.problem}</span>
            {p.onAgain ? <Button type="button" size="sm" color="blue" icon="rotate-cw" loading={p.againBusy === true} disabled={p.againBusy === true} data-action="mail-again" onClick={p.onAgain}>Try again</Button> : null}
        </div>
    ) : list.items.length === 0 && p.openId === null ? (
        <div data-mail-empty="" className="flex flex-col items-center gap-3 px-6 py-10 text-center">
            <Icon name="inbox" size="lg" className="text-[var(--fg-4)]" />
            <span className="text-[13px] text-[var(--fg-4)]">No mail caught yet. What your apps send through Genie Mail shows here.</span>
        </div>
    ) : null;
    const items = list?.items ?? [];
    return (
        <div data-surface="mail" data-person-inbox="" className="@container flex h-full min-h-0 flex-1 flex-col">
            <div data-view-header="" className="flex h-14 shrink-0 items-center gap-3 border-b border-[var(--border-1)] pl-7 pr-5">
                <h1 className="min-w-0 truncate text-lg font-semibold tracking-tight">Inbox</h1>
                <span className="shrink-0 text-sm text-[var(--fg-3)]">Genie Mail</span>
            </div>
            {whole !== null ? <div className="min-h-0 flex-1 overflow-y-auto pb-[var(--toast-clear,0px)]">{whole}</div> : (
                <div className="flex min-h-0 flex-1">
                    <div data-mail-list="" className={`${p.openId === null ? 'flex' : 'hidden @[1020px]:flex'} min-h-0 w-full min-w-0 flex-col border-[var(--border-1)] @[1020px]:w-[40%] @[1020px]:max-w-[380px] @[1020px]:shrink-0 @[1020px]:border-r`}>
                        <ul className="min-h-0 flex-1 overflow-y-auto pb-[var(--toast-clear,0px)]">
                            {items.map((item) => <li key={item.id}><Row item={item} open={item.id === p.openId} now={p.now} onOpen={p.onOpen} /></li>)}
                        </ul>
                    </div>
                    <div key={p.openId ?? ''} data-mail-reading={p.openId ?? ''} className={`${p.openId === null ? 'hidden @[1020px]:flex' : 'flex'} min-h-0 min-w-0 flex-1 flex-col`}>
                        {p.openId === null
                            ? <p className="px-5 py-10 text-center text-[13px] text-[var(--fg-4)]">Choose a mail to read it.</p>
                            : <Reading id={p.openId} item={items.find((i) => i.id === p.openId) ?? null} message={p.message} problem={p.messageProblem} now={p.now} onBack={() => p.onOpen(null)} pictures={p.pictures} />}
                    </div>
                </div>
            )}
        </div>
    );
}

export interface GenieMailPageProps {
    /** The host's count of arrivals (`features.mail.changed`): when it moves, the page lists again. */
    changed: number;
    /** The open mail, from the address; `null` = the list alone. */
    openId: string | null;
    /** Goes to a mail's address, or back to the list's. */
    onOpen: (id: string | null) => void;
    list: () => Promise<GenieMailList>;
    read: (id: string) => Promise<GenieMailMessage>;
    /** The remote pictures of a mail, when the person asks for them. */
    pictures?: AskPictures | undefined;
    /** How Genie Mail's set-up stands now, as the host pushes it (`features.mail.setup`). */
    setup?: GenieMailSetup | null | undefined;
    /** Do the one thing `setup` offers. Answers why it came to nothing, or null. */
    onSetup?: ((setup: GenieMailSetup) => Promise<string | null>) | undefined;
    /** The clock the list reads `ago` from; absent = now. */
    now?: number | undefined;
}

const why = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The page over a host. It lists when opened and when mail arrives, and reads the mail its address names once there is a list. */
export function GenieMailPage(p: GenieMailPageProps) {
    const [list, setList] = useState<GenieMailList | null>(null);
    const [message, setMessage] = useState<GenieMailMessage | null>(null);
    const [messageProblem, setMessageProblem] = useState<string | null>(null);
    const [setupBusy, setSetupBusy] = useState(false);
    const [setupProblem, setSetupProblem] = useState<string | null>(null);
    /** Times the person asked for the list again; and whether the last of them is not answered yet. */
    const [again, setAgain] = useState(0);
    const [againBusy, setAgainBusy] = useState(false);
    const ports = useRef(p);
    ports.current = p;

    useEffect(() => {
        let live = true;
        const show = (l: GenieMailList): void => { if (live) { setList(l); setAgainBusy(false); } };
        ports.current.list().then(show, (error: unknown) => show({ items: [], total: 0, problem: why(error) }));
        return () => { live = false; };
    }, [p.changed, again]);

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
    return (
        <GenieMailPageView
            list={list} openId={openId} message={message} messageProblem={messageProblem} now={p.now ?? Date.now()} onOpen={p.onOpen}
            onAgain={() => { setAgainBusy(true); setAgain((n) => n + 1); }} againBusy={againBusy}
            pictures={p.pictures} setup={setup} onSetup={pressSetup} setupBusy={setupBusy} setupProblem={setupProblem}
        />
    );
}
