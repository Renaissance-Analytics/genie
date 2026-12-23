import { useEffect, useRef, useState } from 'react';
import { Button, Drawer, Icon, Progress } from '@particle-academy/react-fancy';
import { ago } from '../../core/inbox-threads.js';
import type { GenieMailItem, GenieMailList, GenieMailMessage, GenieMailSetup, GenieMailStep } from '../../core/genie-mail-inbox.js';
import { formatElapsed } from '../toolchain-view.js';

/**
 * THE SIDEBAR INBOX IS GENIE MAIL (Tynn #1135; the owner, 2026-12-18: "The fucking Inbox is for the genie hosted
 * mailpit!!! Not a fucking user directed AgentInbox"). What Genie's hosted Mailpit caught, every workspace's, newest
 * first, read by the host (main/feature-mail.ts) and asked for through the window's feature path.
 *
 *  - a message opens IN PLACE, under its own row, which does not move (the unread mark keeps its slot when it goes);
 *    opening it reads it through the host, and Mailpit marks it read;
 *  - a message is drawn as TEXT, escaped by React like any other string: the host never sends its HTML;
 *  - nothing here is the AgentInbox: no agent mail, and no Reply into it. An agent answers the person in its chat.
 *
 * It slides in from the LEFT, beside the rail row it was opened from, over the page, which stays (Tynn #742's place).
 */
export interface GenieMailInboxViewProps {
    /** `null` = being read. */
    list: GenieMailList | null;
    /** The message open in place; `null` = none. */
    openId: string | null;
    /** The open message, once the host answered; `null` while it is read. */
    message: GenieMailMessage | null;
    /** Why the open message could not be read, in words. */
    messageProblem?: string | null | undefined;
    now: number;
    onOpen: (id: string | null) => void;
    onClose: () => void;
    /** Genie Mail is not ready, and this is how it stands (Tynn #1242); absent/null = it is. */
    setup?: GenieMailSetup | null | undefined;
    /** The one button of what stands in the way. */
    onSetup?: (() => void) | undefined;
    /** That button was pressed and is not answered yet. */
    setupBusy?: boolean | undefined;
    /** Why the last press came to nothing. */
    setupProblem?: string | null | undefined;
}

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

function MessageBody({ id, message, problem }: { id: string; message: GenieMailMessage | null; problem?: string | null | undefined }) {
    if (problem) return <p data-mail-problem={id} className="border-b border-[var(--border-1)] bg-[var(--bg-1)] px-3 py-2 text-[12px] text-[var(--danger)]">{problem}</p>;
    if (!message || message.id !== id) return <p data-mail-loading={id} className="border-b border-[var(--border-1)] bg-[var(--bg-1)] px-3 py-2 text-[12px] text-[var(--fg-4)]">Opening…</p>;
    return (
        <div data-mail-open={id} className="flex flex-col gap-2 border-b border-[var(--border-1)] bg-[var(--bg-1)] px-3 py-2">
            <span className="flex flex-col gap-0.5 text-[12px] text-[var(--fg-3)]">
                <span className="break-all">From {message.fromName ? `${message.fromName} <${message.from ?? ''}>` : message.from ?? 'no sender'}</span>
                {message.to.length > 0 ? <span className="break-all">To {message.to.join(', ')}</span> : null}
                {message.cc.length > 0 ? <span className="break-all">Cc {message.cc.join(', ')}</span> : null}
            </span>
            {message.htmlOnly ? (
                <p data-mail-html-only="" className="text-[13px] text-[var(--fg-3)]">{message.webInbox ? 'This message has only HTML. Genie shows mail as text, so it is not drawn here; Genie Mail’s web inbox (mail.gen) shows it.' : 'This mail has no text version.'}</p>
            ) : (
                <p className="whitespace-pre-wrap break-words text-[13px] text-[var(--fg-2)]">{message.text}</p>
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

function Row({ item, open, now, onOpen }: { item: GenieMailItem; open: boolean; now: number; onOpen: (id: string | null) => void }) {
    const sender = item.fromName ?? item.from ?? 'no sender';
    return (
        <Button
            type="button"
            variant="ghost"
            data-mail-item={item.id}
            data-unread={item.unread ? 'true' : 'false'}
            aria-expanded={open}
            onClick={() => onOpen(open ? null : item.id)}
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

export function GenieMailInboxView(p: GenieMailInboxViewProps) {
    const list = p.list;
    return (
        <div data-person-inbox="" className="flex h-full min-h-0 flex-col">
            {/* A plain header, not Drawer.Header: the list draws the same wherever it is put (its own tests, a drawer). */}
            <div className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--border-1)] px-4">
                <Icon name="inbox" size="sm" />
                <span className="text-[14px] font-semibold">Inbox</span>
                <span className="text-[12px] text-[var(--fg-4)]">Genie Mail</span>
                <span className="ml-auto" />
                <Button type="button" size="xs" variant="ghost" labelClassName="contents" aria-label="Close" title="Close" data-person-close="" onClick={p.onClose} className="size-7 p-0">
                    <Icon name="x" size="sm" />
                </Button>
            </div>
            {p.setup ? (
                <SetupPane setup={p.setup} onPress={p.onSetup} busy={p.setupBusy === true} problem={p.setupProblem ?? null} />
            ) : list === null ? (
                <p data-mail-loading="" className="px-4 py-6 text-center text-[13px] text-[var(--fg-4)]">Reading Genie Mail…</p>
            ) : list.problem ? (
                <p data-mail-problem="" className="px-4 py-6 text-center text-[13px] text-[var(--fg-3)]">{list.problem}</p>
            ) : list.items.length === 0 ? (
                <p data-mail-empty="" className="px-4 py-6 text-center text-[13px] text-[var(--fg-4)]">No mail caught yet. What your apps send through Genie Mail shows here.</p>
            ) : (
                <ul className="min-h-0 flex-1 overflow-y-auto">
                    {list.items.map((item) => {
                        const open = item.id === p.openId;
                        return (
                            <li key={item.id}>
                                <Row item={item} open={open} now={p.now} onOpen={p.onOpen} />
                                {open ? <MessageBody id={item.id} message={p.message} problem={p.messageProblem} /> : null}
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}

export interface GenieMailInboxProps {
    open: boolean;
    /** The host's count of arrivals (`features.mail.changed`): when it moves, an open drawer lists again. */
    changed: number;
    list: () => Promise<GenieMailList>;
    read: (id: string) => Promise<GenieMailMessage>;
    onClose: () => void;
    /** How Genie Mail's set-up stands now, as the host pushes it (`features.mail.setup`). */
    setup?: GenieMailSetup | null | undefined;
    /** Do the one thing `setup` offers. Answers why it came to nothing, or null. */
    onSetup?: ((setup: GenieMailSetup) => Promise<string | null>) | undefined;
    /** The clock the list reads `ago` from; absent = now. */
    now?: number | undefined;
}

const why = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * The drawer. MOUNTED ONLY WHILE OPEN, as the AgentInbox flyout is (Genie loads no react-fancy keyframes, so a Drawer's
 * exit animation never ends and a closed one would stay on screen). It lists when opened and when mail arrives.
 */
export function GenieMailInbox(p: GenieMailInboxProps) {
    const [list, setList] = useState<GenieMailList | null>(null);
    const [openId, setOpenId] = useState<string | null>(null);
    const [message, setMessage] = useState<GenieMailMessage | null>(null);
    const [messageProblem, setMessageProblem] = useState<string | null>(null);
    const [setupBusy, setSetupBusy] = useState(false);
    const [setupProblem, setSetupProblem] = useState<string | null>(null);
    const listRef = useRef(p.list);
    listRef.current = p.list;

    useEffect(() => {
        if (!p.open) return;
        let live = true;
        listRef.current().then((l) => { if (live) setList(l); }, (error: unknown) => { if (live) setList({ items: [], total: 0, problem: why(error) }); });
        return () => { live = false; };
    }, [p.open, p.changed]);

    if (!p.open) return null;
    // The host's word as it stands now; before its first push, what the list was answered with.
    const setup = p.setup ?? list?.setup ?? null;
    const onSetup = p.onSetup;
    const pressSetup = onSetup && setup ? (): void => {
        setSetupBusy(true);
        setSetupProblem(null);
        onSetup(setup).then(setSetupProblem, (error: unknown) => setSetupProblem(why(error))).finally(() => setSetupBusy(false));
    } : undefined;
    const onOpen = (id: string | null): void => {
        setOpenId(id);
        setMessage(null);
        setMessageProblem(null);
        if (id === null) return;
        p.read(id).then((m) => {
            setMessage(m);
            // Read now: its row's mark goes, in place.
            setList((l) => (l ? { ...l, items: l.items.map((i) => (i.id === id ? { ...i, unread: false } : i)) } : l));
        }, (error: unknown) => setMessageProblem(why(error)));
    };
    return (
        <Drawer open onClose={p.onClose} side="left" attach="container" className="w-[min(420px,92%)] bg-[var(--surface)] text-[var(--fg-1)]" data-person-inbox-drawer="">
            <GenieMailInboxView list={list} openId={openId} message={message} messageProblem={messageProblem} now={p.now ?? Date.now()} onOpen={onOpen} onClose={p.onClose} setup={setup} onSetup={pressSetup} setupBusy={setupBusy} setupProblem={setupProblem} />
        </Drawer>
    );
}

export type GenieMailPageViewProps = Omit<GenieMailInboxViewProps, 'onClose'> & {
    /** Read the list again, when it could not be read. */
    onAgain?: (() => void) | undefined;
    /** It is being read again. */
    againBusy?: boolean | undefined;
};
export function GenieMailPageView(_p: GenieMailPageViewProps) { return null; }

export type GenieMailPageProps = Omit<GenieMailInboxProps, 'open' | 'onClose'> & {
    /** The open mail, from the address; `null` = the list alone. */
    openId: string | null;
    onOpen: (id: string | null) => void;
};
export function GenieMailPage(_p: GenieMailPageProps) { return null; }
