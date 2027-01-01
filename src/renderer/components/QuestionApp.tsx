import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { Question } from '../../core/attention.js';
import type { QuestionImageDraft } from '../../core/question-images.js';
import { Button, ContentRenderer, Dropdown, Tabs } from '@particle-academy/react-fancy';
import { genieClipboardWriter } from '../clipboard.js';
import { CONTAINED_PROSE } from '../prose-contain.js';
import { useWindowLook } from '../window-look.js';
import { QUESTION_TABS_UNMEASURED, questionTabs, tabsThatFit } from '../../core/question-tabs.js';
import { CodeEditor, FileViewer, resolveFileKind } from '@particle-academy/fancy-code';
import { sizeLabel, type QuestionMedia } from '../../core/question-media.js';
import { extractFileRefs, splitByExistence, type AskFileRef } from '../../core/ask-file-refs.js';
import { questionWindowAction } from '../../core/keys.js';
import { ageLabel, type DeckItem } from '../../core/deck.js';
import { activeQuestion, queueWithLeft, type QuestionDraft, type QuestionDrafts } from '../../core/question-drafts.js';
import { isRemoteQuestionId } from '../../core/remote-question-id.js';
import { resetScrollOnQuestionChange } from '../../core/question-scroll.js';
import { KeptAnswer, type KeptAnswerProps } from './KeptAnswer.js';
import { QuestionForm } from './QuestionForm.js';
import { QuestionVisualsContext } from './QuestionVisuals.js';
import { MaximizeButton, PreviewFullButton, PreviewFullFrame } from './PreviewFull.js';
import { WorkspaceSwatch } from '../workspace-colors.js';

/**
 * THE FORCETHEQUESTION WINDOW'S CONTENT: who asks (and from which workspace — its NAME, as the rail says it, never its id),
 * how long ago, how many more wait, the questions each with its own note, Answer, Later or Dismiss (put aside without an
 * answer; the agent is told — the Deck offers the same). Frameless, so the header is the handle the window is dragged by. A refused answer is said
 * BESIDE the Answer button, where it was given — not at the top of a window the person has scrolled away from (the owner,
 * 2026-10-14: "I click the answer button but nothing happens"), and never only in a log.
 *
 * ## Its own queue
 *
 * The owner, 2026-10-15: "The FTQ window should have its own queue so I can answer any and all questions of all agents
 * just like genie 1 had." With more than one question asked, the window lists every one — the agent, its workspace, how
 * long ago, what it asks — and the person picks which to answer, in any order (Genie 1's queue strip, genie
 * renderer/pages/ask.tsx). One put off with Later is still listed, marked. Each question's form starts from the draft
 * kept for it, so moving between them, or another agent asking meanwhile, loses nothing typed.
 *
 * ## The handle never scrolls; the next question starts at its top (genie#1298)
 *
 * The owner, beta.49: the drag zone scrolled away with the list, so the window moved only while it was scrolled to the
 * top. Genie 1's layout (v0.7.0-beta.342 renderer/pages/ask.tsx, renderer/styles/globals.css): `.ask-head` is the drag
 * region (its buttons no-drag) ABOVE `.ask-body`, the one `overflow-y: auto` region, in an `.ask-frame` of `height: 100vh;
 * overflow: hidden`; `no-drag` only on the controls INSIDE a drag strip (`.ask-head button`, `.ask-queued`), never on
 * `.ask-body`. Here the same: the header strip (`data-question-drag`) is the one app region, outside the content scroller
 * (`data-question-scroll`); the window clips. The queue, the content and the drawer used to say `-webkit-app-region:
 * no-drag` — regions in the window's drag map that live in scrolled content, the one thing that changed with the scroll
 * position. Nothing outside the strip carries an app region now, as in Genie 1. Every
 * scroller is `relative`, the containing block of ContentRenderer's absolutely positioned "Copied" live regions, so none
 * can grow the document (genie#1290). When the question shown changes, the scroller goes back to its top
 * (core/question-scroll.ts) — by its scrollTop, never by moving focus.
 */
export interface QuestionAppView {
    readonly item: DeckItem;
    readonly waiting: number;
    /** Every live question the window holds, oldest first (absent = just `item`). */
    readonly queue?: readonly DeckItem[];
    /** Which of the queue were put off with Later or a closed window. */
    readonly parked?: readonly string[];
    /** Main's kept drafts, by question id. */
    readonly drafts?: QuestionDrafts;
}

export interface QuestionAppProps {
    readonly view: QuestionAppView | null;
    readonly sending: boolean;
    readonly refusal: string | null;
    /** The answer to the question shown, with its id — any question in the queue can be the one answered. */
    /** `revision` only when the version answered is older than the question is at now (Tynn #1250). */
    readonly onAnswer: (selections: string[][], notes: string[], id: string, images?: readonly QuestionImageDraft[], revision?: number) => void;
    readonly onLater: () => void;
    /** Dismiss without an answer, with the notes written in the form (one per question) — they reach the agent. */
    readonly onDismiss: (notes: string[], id: string, revision?: number) => void;
    /** A question no longer asked (Tynn #1250): what was written goes to its agent as a message. Absent = only to copy. */
    readonly onTell?: (text: string, id: string, agentId: string) => void;
    /** A question no longer asked, closed by the person. */
    readonly onLetGo?: (id: string) => void;
    /** The question the person picked from the queue (null = none picked: main's choice is shown). */
    readonly picked?: string | null;
    /** The person picks another question from the queue. */
    readonly onPick?: (id: string) => void;
    /** The drafts the window holds, by question id — what the person typed; they win over main's. */
    readonly drafts?: QuestionDrafts;
    /** Every change to a question's draft. */
    readonly onDraft?: (id: string, draft: QuestionDraft) => void;
    /** The clock the age is read against; now by default (tests pass a fixed one). */
    readonly now?: number;
    /**
     * GENIE 1'S FILE DRAWER (the owner, 2026-10-19). Which of the files the question names are there in its workspace —
     * `null` = it could not be established, and every named file is offered (Genie 1 failed open the same way).
     */
    readonly existing?: ReadonlySet<string> | null;
    /** The file open beside the question, or why it cannot be shown. Absent/`null` = closed. */
    readonly drawer?: { readonly path: string; readonly text?: string; readonly media?: QuestionMedia; readonly line?: number | null; readonly error?: string } | null;
    readonly onOpenFile?: (ref: AskFileRef) => void;
    readonly onCloseFile?: () => void;
    /** A file the drawer cannot draw (a PDF, a binary) opens in Genie's Files panel (Tynn #726). */
    readonly onOpenInFiles?: (path: string) => void;
    /** The shown question's visuals, resolved (ArtBoard posts); `null`/absent = none loaded. */
    readonly visuals?: { readonly posts: readonly import('../../core/artboard.js').DisplayPost[]; readonly error?: string } | null;
    /** The drawer fills the window below its header (preview-full). */
    readonly drawerFull?: boolean;
    readonly onDrawerFull?: (full: boolean) => void;
    /** The whole window maximized (Tynn #1019): main grows it to its display's work area (core/question-maximize.ts). */
    readonly maximized?: boolean;
    readonly onMaximize?: (on: boolean) => void;
    /** The last answer waits for its agent, which the person stopped (Tynn #1771): said at the foot, or alone when nothing else is asked. */
    readonly kept?: KeptAnswerProps | null;
}

/** The extensions the drawer shows as prose (Genie 1's: what its Document plugin claimed, minus binary .docx). */
const PROSE = /\.(md|markdown)$/i;

/** The drawer's body: Markdown as prose (with Source to see the lines), anything else as code at the named line. */
function DrawerBody({ path, text, line }: { path: string; text: string; line: number | null }) {
    const [source, setSource] = useState(false);
    const prose = PROSE.test(path) && !source;
    const kind = resolveFileKind({ filename: path });
    const look = useWindowLook();
    return (
        <div className="flex min-h-0 flex-1 flex-col">
            {PROSE.test(path) ? (
                <div className="flex shrink-0 justify-end px-3 py-1">
                    <Button size="xs" type="button" data-action="question-drawer-source" onClick={() => setSource((v) => !v)} className="rounded-md border border-[var(--border-1)] px-2 py-0.5 text-[11px]">{source ? 'Read' : 'Source'}</Button>
                </div>
            ) : null}
            {prose || !line ? (
                <div className="relative min-h-0 flex-1 overflow-auto px-3 pb-3">
                    {prose ? <ContentRenderer clipboardWriter={genieClipboardWriter} value={text} format="markdown" lineSpacing={1.6} className={`text-[13px] ${CONTAINED_PROSE}`} /> : <FileViewer filename={path} value={text} readOnly theme={look} />}
                </div>
            ) : (
                // The editor goes to its line by scrolling its own panel, so the panel fills the drawer and is what scrolls, as in Files
                // (Tynn #1543). FileViewer gives its panel no height: all of the file stood in it, and nothing moved.
                <div className="flex min-h-0 flex-1 flex-col px-3 pb-3">
                    <CodeEditor className="flex min-h-0 flex-1 flex-col" value={text} language={'language' in kind ? kind.language : 'plaintext'} readOnly cursorLine={line} highlightLines={[line]} theme={look} aria-label={path}>
                        <CodeEditor.Panel className="min-h-0 flex-1" />
                    </CodeEditor>
                </div>
            )}
        </div>
    );
}

/**
 * A file that is not text (Tynn #726). An image is drawn scaled to fit; a click zooms it to its own size (and back). It is
 * always an <img> on a data: URL — an SVG too — so nothing in it runs. A PDF and any other binary are named with their
 * size and opened in Files; the bytes never reach the page.
 */
function MediaBody({ path, media, onOpenInFiles }: { path: string; media: QuestionMedia; onOpenInFiles?: (path: string) => void }) {
    const [zoomed, setZoomed] = useState(false);
    const name = path.split(/[/\\]/).pop() ?? path;
    if (media.kind === 'image') {
        return (
            <div data-question-drawer-image="" className={`min-h-0 flex-1 p-3 ${zoomed ? 'overflow-auto' : 'overflow-hidden'}`}>
                <Button type="button" data-action="question-drawer-zoom" aria-pressed={zoomed} onClick={() => setZoomed((v) => !v)} title={zoomed ? 'Fit to the drawer' : 'Show at full size'}
                    className={`justify-start rounded-md p-0 ${zoomed ? 'cursor-zoom-out' : 'h-full w-full cursor-zoom-in items-center justify-center'}`}>
                    <img src={media.src} alt={name} className={zoomed ? 'max-w-none' : 'max-h-full max-w-full object-contain'} />
                </Button>
            </div>
        );
    }
    return (
        <div data-question-drawer-binary={media.kind} className="flex flex-col items-start gap-2 px-3 py-3 text-[12px]">
            <span className="font-mono text-[13px]">{name}</span>
            <span className="text-[var(--fg-3)]">{media.kind === 'pdf' ? 'PDF' : 'Binary file'} · {sizeLabel(media.size)}</span>
            <Button size="xs" type="button" data-action="question-drawer-open-in-files" onClick={() => onOpenInFiles?.(path)} className="rounded-md border border-[var(--border-1)] px-2 py-0.5">Open in Files</Button>
        </div>
    );
}

/**
 * The one app region in this window: the header strip. Nothing else says `no-drag` — nothing outside the strip needs
 * exempting from a drag, and a region in scrolled content is one the scroll can move (genie#1298). An interactive control
 * ever put IN the strip says `no-drag` itself (Genie 1's `.ask-head button`).
 */
const DRAG = { WebkitAppRegion: 'drag' } as CSSProperties;
const NO_DRAG = { WebkitAppRegion: 'no-drag' } as CSSProperties;

export function QuestionApp({ view, kept = null, sending, refusal, onAnswer, onLater, onDismiss, onTell, onLetGo, picked = null, onPick, drafts, onDraft, now = Date.now(), existing = null, drawer = null, onOpenFile, onCloseFile, onOpenInFiles, drawerFull = false, onDrawerFull, visuals = null, maximized = false, onMaximize }: QuestionAppProps) {
    // ESC IS LATER (Tynn #759; Genie 1's "PARK, never kill"): the question stays in Pending Questions with its draft;
    // Dismiss, which tells the agent, is never a key. Re-bound every render so it acts on the question now shown.
    useEffect(() => {
        if (!view && !kept) return;
        const onKey = (e: KeyboardEvent): void => {
            if (!view) { if (e.key === 'Escape') { e.preventDefault(); kept?.onClose(); } return; }
            // Esc closes the file drawer first (Genie 1's), then is Later.
            // A drawer filling the window is put back before it is closed (core/preview-full.ts).
            const action = questionWindowAction({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey, typing: false }, { drawerOpen: drawer !== null, drawerFull, maximized });
            if (action === 'restore-preview') {
                e.preventDefault();
                onDrawerFull?.(false);
            } else if (action === 'restore-window') {
                e.preventDefault();
                onMaximize?.(false);
            } else if (action === 'close-drawer') {
                e.preventDefault();
                onCloseFile?.();
            } else if (action === 'later') {
                e.preventDefault();
                onLater();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    });
    // With what left while the person was writing in it: their own copy says so before main does.
    const queue = view ? queueWithLeft(view.queue && view.queue.length > 0 ? view.queue : [view.item], drafts ?? {}) : [];
    const activeId = view ? activeQuestion({ picked, shown: view.item.id, queue: queue.map((q) => q.id) }) : null;
    const item = view ? queue.find((q) => q.id === activeId) ?? view.item : null;
    const shownId = item?.id ?? null;
    // Another question shown (the next after an answer, or one picked): its content starts at the top (genie#1298).
    // Before paint, so the old offset is never seen; scrollTop only — no focus, no document scroll.
    const scrollRef = useRef<HTMLElement | null>(null);
    const shownRef = useRef<string | null>(null);
    useLayoutEffect(() => {
        if (shownId === null) return;
        resetScrollOnQuestionChange(scrollRef.current, shownRef.current, shownId);
        shownRef.current = shownId;
    }, [shownId]);
    if ((!view || !item) && kept) {
        return (
            <div data-question-window="kept" className="flex h-screen flex-col bg-[var(--bg-0)] text-[var(--fg-1)]">
                <header data-question-drag="" style={DRAG} className="flex h-11 shrink-0 items-center border-b border-[var(--border-1)] px-4 text-[14px] font-semibold">Your answer</header>
                <KeptAnswer {...kept} />
            </div>
        );
    }
    if (!view || !item) return <div data-question-window="empty" className="h-screen bg-[var(--bg-0)]" />;
    // The shown question's visuals (Tynn #835), by post id, for the form's gallery and option cards.
    const visualPosts = visuals ? new Map(visuals.posts.map((p) => [p.id, p])) : null;
    const parked = new Set(view.parked ?? []);
    // What the person has written in it, and with it the version they are reading (core/question-drafts.ts).
    const draft = drafts?.[item.id] ?? view.drafts?.[item.id];
    const agentId = item.agentId;
    return (
        <div data-question-window={item.id} data-question-maximized={maximized ? 'on' : 'off'} className="flex h-screen flex-col overflow-hidden bg-[var(--bg-0)] text-[var(--fg-1)]">
            {/* THE HANDLE: fixed above the scroller, never inside it (genie#1298). Its one control, Maximize, says no-drag itself. */}
            <header data-question-drag="" style={DRAG} className="flex h-11 shrink-0 items-center gap-2 overflow-hidden whitespace-nowrap border-b border-[var(--border-1)] px-4">
                <span className="min-w-0 truncate text-[14px] font-semibold">{item.agentName ?? 'An agent'} asks you</span>
                {/* Which workspace asks, in its colour beside its name (genie#1300). */}
                {item.workspaceName ? <span data-question-workspace={item.workspaceId ?? ''} className="flex items-center gap-1.5 text-[12px] text-[var(--fg-3)]"><WorkspaceSwatch color={item.workspaceColor} />{item.workspaceName}</span> : null}
                {item.at > 0 ? <time data-question-age="" dateTime={new Date(item.at).toISOString()} className="text-[12px] text-[var(--fg-4)]">{ageLabel(item.at, now)}</time> : null}
                {/* MAXIMIZE (Tynn #1019): the whole window, not only a preview in it. In the strip, so it says no-drag itself. */}
                {onMaximize ? <MaximizeButton maximized={maximized} onToggle={() => onMaximize(!maximized)} action="question-maximize" className="ml-auto shrink-0" style={NO_DRAG} /> : null}
            </header>
            {/* THE QUEUE (Tynn story #378): one row of tabs, always there, never taller — a question arriving adds a tab and moves nothing. */}
            <QuestionTabs queue={queue} selected={item.id} parked={parked} now={now} {...(onPick ? { onPick } : {})} />
            <div className="flex min-h-0 flex-1">
            <main ref={scrollRef} data-question-scroll="" className="relative min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-3">
                {/* HELD, STALE (Tynn #1085): the question on screen whose agent was removed stays, and says so. The form is not
                    folded: what the person was typing stays in front of them, and the answer is still sent if they choose. */}
                {item.stale === 'agent-gone' ? (
                    <p role="status" data-question-stale={item.stale} className="mb-2 rounded-md border border-[var(--border-2)] bg-[var(--bg-2)] px-3 py-2 text-[12px] text-[var(--fg-2)]">
                        {staleNotice(item)}
                    </p>
                ) : null}
                {/* Keyed by the question, never by its revision: another question is another form, whose draft comes back from the
                    window's drafts; this one updated by its agent is the same form, and says so (Tynn #1250). */}
                {visuals?.error ? <p role="alert" data-question-visuals-error="" className="mb-2 text-[12px] text-[var(--warning)]">The visuals could not be loaded: {visuals.error}</p> : null}
                <QuestionVisualsContext.Provider value={visualPosts}>
                <QuestionForm
                    key={item.id}
                    item={item}
                    files={(q) => <QuestionFiles question={q} existing={existing} open={drawer?.path ?? null} {...(onOpenFile ? { onOpen: onOpenFile } : {})} />}
                    answering={sending ? item.id : null}
                    refusal={refusal}
                    cancelLabel="Later"
                    cancelKey="Esc"
                    onCancel={onLater}
                    onDismiss={(notes, read) => (read ? onDismiss(notes, item.id, read.revision ?? 0) : onDismiss(notes, item.id))}
                    onSubmit={(selections, notes, images, read) => (read ? onAnswer(selections, notes, item.id, images, read.revision ?? 0) : onAnswer(selections, notes, item.id, images))}
                    // Another machine's agent is not on this one: what was written for it is copied (Tynn #726).
                    {...(onTell && agentId !== null && !isRemoteQuestionId(item.id) ? { onTell: (text: string) => onTell(text, item.id, agentId) } : {})}
                    {...(onLetGo ? { onLetGo: () => onLetGo(item.id) } : {})}
                    {...(draft ? { initial: draft } : {})}
                    onDraft={(d) => onDraft?.(item.id, d)}
                    fill
                    {...(item.stale ? { submitLabel: 'Answer anyway' } : {})}
                />
                </QuestionVisualsContext.Provider>
            </main>
            {/* GENIE 1'S FILE DRAWER: the file the question names, beside it (the window widens for it, question-drawer.ts). */}
            {drawer ? (
                <aside data-question-drawer={drawer.path} className="flex min-h-0 w-[520px] max-w-[60%] shrink-0 flex-col border-l border-[var(--border-1)] bg-[var(--bg-1)]">
                    {/* FULL WINDOW (the owner, beta.65): the drawer's content fills the window below the header; the aside keeps
                        its box, so the question beside it never moves (core/preview-full.ts). */}
                    <PreviewFullFrame full={drawerFull} window="question" className="flex min-h-0 flex-1 flex-col">
                    <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border-1)] px-3 py-2 text-[12px]">
                        <span className="min-w-0 flex-1 truncate font-mono" title={drawer.path}>{drawer.path}</span>
                        {drawer.error === undefined ? <PreviewFullButton full={drawerFull} onToggle={() => onDrawerFull?.(!drawerFull)} /> : null}
                        <Button size="xs" type="button" data-action="question-drawer-close" onClick={() => onCloseFile?.()} title="Close (Esc)" className="rounded-md border border-[var(--border-1)] px-2 py-0.5">Close</Button>
                    </div>
                    {drawer.error !== undefined ? (
                        <p data-question-drawer-error="" className="px-3 py-2 text-[12px] text-[var(--danger)]">{drawer.error}</p>
                    ) : drawer.media !== undefined ? (
                        <MediaBody key={drawer.path} path={drawer.path} media={drawer.media} {...(onOpenInFiles ? { onOpenInFiles } : {})} />
                    ) : drawer.text !== undefined ? (
                        <DrawerBody key={drawer.path} path={drawer.path} text={drawer.text} line={drawer.line ?? null} />
                    ) : (
                        <p className="px-3 py-2 text-[12px] text-[var(--fg-3)]">Opening…</p>
                    )}
                    </PreviewFullFrame>
                </aside>
            ) : null}
            </div>
            {kept ? <KeptAnswer {...kept} /> : null}
        </div>
    );
}

/** Why a held question no longer has its agent waiting, in words (Tynn #1085). */
function staleNotice(item: DeckItem): string {
    const who = item.agentName ?? 'The agent that asked';
    switch (item.stale) {
        case 'agent-gone': return `${who} is no longer in this workspace, so nobody may read this answer. You can still answer it, or dismiss it.`;
        default: return '';
    }
}

/**
 * The files a question names (core/ask-file-refs.ts, Genie 1's), under its words: a chip for each one that is in its workspace, with the
 * line or section it pointed at; a file it names that is NOT there is said, never offered (a chip that opens nothing is
 * worse than none).
 */
function QuestionFiles({ question, existing, open, onOpen }: { question: Question; existing: ReadonlySet<string> | null; open: string | null; onOpen?: (ref: AskFileRef) => void }) {
    const refs = extractFileRefs(question.question);
    if (refs.length === 0) return null;
    const { present, missing } = splitByExistence(refs, existing);
    return (
        <div data-question-files="" className="flex flex-wrap items-center gap-1.5 text-[12px]">
            {present.map((ref) => (
                <Button size="xs" key={ref.path} type="button" data-question-file={ref.path} aria-pressed={open === ref.path} onClick={() => onOpen?.(ref)} title={ref.path}
                    className={`rounded-md border px-2 py-0.5 font-mono ${open === ref.path ? 'border-[var(--primary)] text-[var(--fg-1)]' : 'border-[var(--border-1)] text-[var(--fg-2)] hover:bg-[var(--bg-2)]'}`}>
                    {ref.name}{ref.line ? `:${ref.line}` : ''}{ref.section ? ` ${ref.section}` : ''}
                </Button>
            ))}
            {missing.map((ref) => (
                <span key={ref.path} data-question-file-missing={ref.path} className="text-[var(--fg-4)]">not found: <span className="font-mono">{ref.path}</span></span>
            ))}
        </div>
    );
}

/**
 * THE QUEUE AS TABS (Tynn story #378; the owner: "make FTQ use tabs for the request queue instead of buttons that stack
 * and push the question ui down"). One row of react-fancy Tabs of a fixed height, present with one question as with
 * twenty, so nothing under it ever moves: each tab the asking agent, its workspace's colour and the question's title,
 * truncated, the whole of it in the tooltip. What does not fit is behind "+N" at the end (core/question-tabs.ts). The
 * selected tab is the question shown; a question arriving is added at the end and never takes the selection.
 */
function QuestionTabs({ queue, selected, parked, now, onPick }: { queue: readonly DeckItem[]; selected: string; parked: ReadonlySet<string>; now: number; onPick?: (id: string) => void }) {
    const stripRef = useRef<HTMLDivElement | null>(null);
    const [width, setWidth] = useState<number | null>(null);
    useLayoutEffect(() => {
        const el = stripRef.current;
        if (!el || typeof ResizeObserver === 'undefined') return;
        setWidth(el.clientWidth);
        const watch = new ResizeObserver(() => setWidth(el.clientWidth));
        watch.observe(el);
        return () => watch.disconnect();
    }, []);
    const fit = width === null ? QUESTION_TABS_UNMEASURED : tabsThatFit(width, queue.length);
    const { shown, more } = questionTabs(queue.map((q) => q.id), selected, fit);
    const byId = new Map(queue.map((q) => [q.id, q]));
    const tooltip = (q: DeckItem) => `${q.agentName ?? 'An agent'}${q.workspaceName ? ` · ${q.workspaceName}` : ''}: ${q.title.trim()}`;
    return (
        <div ref={stripRef} data-question-tabs={queue.length} className="flex h-9 shrink-0 items-stretch overflow-hidden border-b border-[var(--border-1)]">
            <Tabs activeTab={selected} onTabChange={(id) => onPick?.(id)} variant="underline" className="min-w-0 flex-1">
                <Tabs.List className="h-9 flex-nowrap overflow-hidden border-b-0">
                    {shown.map((id) => {
                        const q = byId.get(id)!;
                        return (
                            <Tabs.Tab key={id} value={id} data-question-queue-item={id} title={tooltip(q)} className="flex w-44 shrink-0 items-center gap-1.5 px-2 py-0 text-left text-[12px]">
                                <WorkspaceSwatch color={q.workspaceColor} />
                                <span className="max-w-[45%] shrink-0 truncate font-semibold">{q.agentName ?? 'An agent'}</span>
                                <span className="min-w-0 flex-1 truncate">{q.title.trim()}</span>
                                {parked.has(id) ? <span data-question-parked="" className="shrink-0 text-[11px] text-[var(--fg-4)]">later</span> : null}
                            </Tabs.Tab>
                        );
                    })}
                </Tabs.List>
            </Tabs>
            {more.length > 0 ? (
                <Dropdown placement="bottom-end">
                    <Dropdown.Trigger>
                        <Button size="xs" type="button" data-question-tabs-more={more.length} aria-label={`${more.length} more questions`} title={`${more.length} more questions`} className="my-auto mr-2 shrink-0 rounded-md border border-[var(--border-1)] px-2 py-0.5 font-mono text-[11px]">{`+${more.length}`}</Button>
                    </Dropdown.Trigger>
                    <Dropdown.Items>
                        {more.map((id) => {
                            const q = byId.get(id)!;
                            return (
                                <Dropdown.Item key={id} onClick={() => onPick?.(id)}>
                                    <span data-question-queue-more-item={id} className="flex max-w-[22rem] items-center gap-1.5 text-[12px]">
                                        <WorkspaceSwatch color={q.workspaceColor} />
                                        <span className="shrink-0 font-semibold">{q.agentName ?? 'An agent'}</span>
                                        <span className="min-w-0 truncate">{q.title.trim()}</span>
                                        {q.at > 0 ? <time dateTime={new Date(q.at).toISOString()} className="shrink-0 text-[11px] text-[var(--fg-4)]">{ageLabel(q.at, now)}</time> : null}
                                    </span>
                                </Dropdown.Item>
                            );
                        })}
                    </Dropdown.Items>
                </Dropdown>
            ) : null}
        </div>
    );
}
