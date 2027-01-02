import { Badge, Button, Icon } from '@particle-academy/react-fancy';
import type { QuestionImageDraft } from '../../core/question-images.js';
import { useContext, useEffect, useState, type ReactNode, type RefObject } from 'react';
import { pressOfFeature } from '../../core/feature-press.js';
import { HostButton, useAtWork, useHostWork } from './HostButton.js';
import { QuestionForm } from './QuestionForm.js';
import { draftHeld, questionRead } from '../../core/question-drafts.js';
import { keepAnswer, letAnswerGo, useKeptAnswer } from '../kept-answers.js';
import { CardFoot } from './CardFoot.js';
import { DeckPress } from './DeckPress.js';
import { ProviderLogo } from './ProviderLogo.js';
import { useOnlyLook } from '../only-look.js';
import { RestsContext } from '../approval-hold.js';
import { useHeldWords } from '../card-read.js';
import { useArrived } from '../arrived.js';
import { personText } from '../../core/person-text.js';
import { answeringFor, deckApproval, type ApprovalAnswering } from '../../core/approval-answering.js';
import {
    ageLabel,
    deckBody,
    deckPreview,
    linkParts,
    isDismissable,
    staleLabel,
    type DeckItem,
} from '../../core/deck.js';
import { heldAs, refusedOn, whyBesides, type RefusedAnswer } from '../../core/sent-answers.js';
import { ApprovalCard, ApprovalMarker } from './ApprovalCard.js';
import { DeployPlanCard } from './DeployPlanCard.js';
import { MaximizeButton, usePreviewFull } from './PreviewFull.js';
import { previewFullClass } from '../../core/preview-full.js';

/**
 * ONE WAITING ITEM, AS A ROW - what used to be the Deck page's row, now drawn under its agent's row on the Dashboard (Tynn #730,
 * the owner's option B; the Deck is not a page). Answered WHERE IT IS READ: inline options as buttons, an agent's questions as
 * their form (QuestionForm), a forwarded one shown with the host it belongs to rather than a button that would mark it done while
 * the real question waits forever.
 *
 * ## A question is READ here (the owner, 2026-10-15: "I can't read this")
 *
 * The row's title is the question's short header - plain text. The body is the question itself, rendered from its Markdown by
 * QuestionForm, the same form the question window shows. Every question has a note of its own, which travels with the answer AND
 * with a Dismiss.
 *
 * ## Stale: kept, and said (the owner, 2026-10-15: "Keep, but mark stale")
 *
 * A question whose agent no longer waits stays, greyed, labelled with why, with a one-click Dismiss; its form opens in place with
 * "Answer anyway". A stale question is not counted as waiting on you: its agent is not waiting.
 *
 * ## An approval a toast carries is not answered here
 *
 * The approval toasts (core/approval-toasts.ts) are the one actionable place; this row shows a marker for them.
 */

export interface RowProps {
    answering: readonly ApprovalAnswering[] | null;
    /** `note`: the person's words with an approval's answer (beta.33 item 16); absent = none. Its answer is for the button that shows it (DeckPress). */
    onAnswer: (item: DeckItem, optionId: string, note?: string) => unknown;
    onOpenItem: (item: DeckItem) => void;
    onAnswerForm?: ((item: DeckItem, selections: string[][], notes: string[], images?: readonly QuestionImageDraft[]) => unknown) | undefined;
    /** What was written in a question no longer asked goes to its agent as a message (Tynn #1250). Absent = only to copy. */
    onTell?: ((item: DeckItem, text: string) => unknown) | undefined;
    formRefusal: { itemId: string; reason: string } | null;
    /** The last approval the host would not take (Tynn #1255): its card says why, and holds the note again. */
    refusedAnswer?: RefusedAnswer | null | undefined;
    focusId: string | null;
    focusRef: RefObject<HTMLDivElement | null>;
    onDismiss?: ((item: DeckItem, notes: string[]) => unknown) | undefined;
    now: number;
    initiallyExpanded?: readonly string[] | undefined;
    onTrustWorkspace?: ((workspaceId: string) => Promise<unknown>) | undefined;
    /**
     * The approvals a toast carries (Tynn #730, core/approval-toasts.ts): the toast is where they are answered, so this row
     * shows a marker and no second set of buttons. Absent / not in it = the row's own card answers (Do Not Disturb held it back).
     */
    toastIds?: ReadonlySet<string> | undefined;
    /**
     * A TOAST CARD (Tynn #1068): narrow, so its buttons go on a row of their own under the title and why, never beside
     * the title (at 372 px they crushed it to a word a line, or covered it), and the card's padding, not the board's.
     */
    stacked?: boolean | undefined;
}

/** The room a title always has in its line; with less left beside the rest, the rest goes to the next line. */
const TITLE_ROOM = 'min-w-[min(100%,10rem)] flex-1';
/** Open, Answer and Dismiss stand side by side: one height, one shape. */
const HEAD_BUTTON = 'shrink-0 rounded-md border border-[var(--border-1)] px-2 py-0.5 text-[12px] text-[var(--fg-2)] hover:bg-[var(--bg-2)]';

export function DeckRow({ item, answering, onAnswer, onOpenItem, onAnswerForm, onTell, formRefusal, refusedAnswer: refused, focusId, focusRef, onDismiss, now, initiallyExpanded, onTrustWorkspace, toastIds, stacked = false }: RowProps & { item: DeckItem }) {
    // A stale question's form is folded away until the person chooses to answer it anyway — its agent is not waiting.
    const [opened, setOpened] = useState(false);
    // A long to-do or message shows its first line; a click opens the whole text (the owner, 2026-10-18).
    const [expanded, setExpanded] = useState(initiallyExpanded?.includes(item.id) === true);
    const stale = item.stale;
    // What the person has written in it, and with it the version they are reading (Tynn #1250). Held by the window, so a
    // folded row, another page or a row redrawn costs nothing.
    const draft = useKeptAnswer(item.id);
    const read = questionRead(item, draft), says = useArrived(item);
    const questions = read.answer.kind === 'form' ? (read.answer.questions ?? null) : null;
    // One that may only look reads the row (Tynn #1265): no answer, no Dismiss, no form. What it had written is kept (kept-answers.ts).
    const looking = useOnlyLook() !== null;
    const rests = useContext(RestsContext), held = useHeldWords();
    const dismissable = !looking && onDismiss !== undefined && isDismissable(item);
    const focused = item.id === focusId;
    const opens = Boolean(item.agentId) && item.source !== 'genie';
    const showForm = !looking && item.answer.kind === 'form' && questions !== null && (stale === undefined || opened || draftHeld(draft));
    // THE QUESTION MAXIMIZED (Tynn #1019): it fills the window below the title bar; Esc (taken first) or its button restores it.
    const max = usePreviewFull();
    // This row's own flight: by its request, or by its agent when the host gives none (core/approval-answering.ts).
    // Any other row stays live — one answer used to grey every row in the window for good.
    const answeringHere = answeringFor(answering, item.agentId ?? '', deckApproval(item));
    // ITS ANSWER AND ITS DISMISS ARE ONE AT A TIME (Tynn #1285), here and in every other window of the host.
    const dismissing = pressOfFeature({ kind: 'deck.dismiss', item }), sent = pressOfFeature({ kind: 'deck.answerForm', item, selections: [], notes: [], note: '' });
    const atWork = useAtWork(), form = useHostWork(sent.action, sent.of);
    const formGoing = form.theirs || (form.on && !form.late);
    // The title as the person reads it (Tynn #696): no internal id. An approval's own card still shows its command whole.
    const title = personText(read.title);
    // Its card says what an approval asks, so the row does not say it above as well (Tynn #1332).
    const onCard = item.answer.kind === 'inline' && item.source === 'agent-question' && (looking || !toastIds?.has(item.id));
    /* WHY GENIE ASKS, in place (Tynn #743): what the computer will be asked and why — "Open shop.gen in your
       browser" says the one prompt before it is clicked, never behind Show all. Drawn from the first paint. */
    const why = item.source === 'genie' && says.why ? <p data-deck-why={item.id} className="mt-1 max-w-[72ch] whitespace-pre-line text-[12px] leading-snug text-[var(--fg-3)]">{says.why}</p> : null;
    /* ONE NOTICE FOR SEVERAL THINGS (Tynn #1195): each by its title, which opens its page, with why under it. */
    const listed = item.source === 'genie' && says.lines && says.lines.length > 0 ? (
        <ul data-deck-lines={item.id} className={`mt-1.5 flex flex-col gap-2 text-[12px] leading-snug text-[var(--fg-3)] [overflow-wrap:anywhere] ${stacked ? '' : 'max-h-[50vh] overflow-y-auto'}`}>
            {says.lines.map((line, i) => (
                <li key={i} data-deck-line="" className="flex flex-col items-start gap-0.5">
                    {line.label && line.link ? (
                        <Button variant="ghost" size="xs" href={line.link} target="_blank" rel="noreferrer" data-deck-link="" className="inline h-auto justify-start whitespace-normal p-0 text-left text-[12px] font-medium text-[var(--accent)] underline">{line.label}</Button>
                    ) : line.label ? <span className="font-medium text-[var(--fg-1)]">{line.label}</span> : null}
                    <span>{line.text}</span>
                </li>
            ))}
        </ul>
    ) : null;
    /** Its buttons stand in the card's foot. */
    const inFoot = stacked && item.answer.kind === 'inline' && item.source !== 'agent-question' && item.answer.options.length > 0 && !looking;
    /* A refused action on this row is said here (Tynn #600); an open form says it beside its own buttons. */
    const refusal = formRefusal?.itemId === item.id && !showForm ? <p data-deck-refusal={item.id} role="alert" className={`text-xs text-[var(--danger)] ${inFoot ? 'mb-2' : 'mt-2'}`}>{formRefusal.reason}</p> : null;
    /* The whole text, opened (its line breaks kept): instructions read step by step, not as one run-on line. */
    const whole = expanded && !questions && !onCard ? <DeckItemBody item={item} /> : null;
    return (
        <div
            ref={focused ? focusRef : undefined}
            data-deck-item={item.id}
            {...(focused ? { 'data-deck-focus': 'true' } : {})}
            {...(stale ? { 'data-deck-item-stale': stale } : {})}
            data-blocking={item.blocking && !stale ? 'true' : 'false'}
            data-priority={item.priority}
            className={`${stacked ? 'flex flex-col px-3 pb-3 pt-1' : 'border-b border-[var(--border-1)] px-7 py-3'} ${focused ? 'bg-[var(--bg-1)] shadow-[inset_2px_0_0_var(--accent)]' : ''}`}
        >
            {/* What has no room beside the title goes on in the next line (Tynn #1536): never cut off, and the title is never squeezed away. */}
            <div data-deck-head="" className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 text-[13px]">
                {/* Blocking is the most important bit on the item, so it is the first thing on the row. An agent has
                    STOPPED — unless it no longer waits, and then the row says that instead. */}
                {item.blocking && !stale ? <span data-blocking-dot className="size-2 shrink-0 rounded-full bg-[var(--warning)]" /> : null}

                {/* The provider an item is about, as its logo (Tynn issue #770): a rate-limit notice names no account. */}
                {item.provider ? <span data-deck-provider={item.provider} className="shrink-0 text-[var(--fg-3)]"><ProviderLogo provider={item.provider} size="sm" /></span> : null}

                {/* A pop-up names the agent above, and its Open is the same door. */}
                {item.agentName && !(stacked && opens) ? (
                    <Button size="xs" type="button" data-deck-agent={item.agentId} onClick={() => onOpenItem(item)} title={item.agentName} className="max-w-full shrink-0 truncate font-medium">
                        {item.agentName}
                    </Button>
                ) : null}

                {/* An agent's question is titled by its header — short, plain — and set like a title. */}
                {/* Anything else (a to-do, a message) is its own text: it wraps, read whole — the row is where it is read. */}
                {onCard ? <span className="flex-1" /> : questions ? (
                    <span data-deck-title={item.id} className={`${stacked ? 'basis-full [overflow-wrap:anywhere]' : `${TITLE_ROOM} truncate`} font-semibold text-[var(--fg-1)]`}>{title}</span>
                ) : (() => {
                    // A short bold title (Tynn #602): the item's first line, and all the closed row shows.
                    // The folded detail (Tynn #693) is something to open too, even under a title that fits.
                    const { preview, more: longer } = deckPreview(title);
                    const more = longer || Boolean(item.detail);
                    if (!more) return <span data-deck-title={item.id} className={`${TITLE_ROOM} break-words font-semibold text-[var(--fg-1)]`}>{preview}</span>;
                    return (
                        <span data-deck-title={item.id} className={`flex ${TITLE_ROOM} items-baseline gap-2`}>
                            {expanded ? <span className="min-w-0 break-words font-semibold text-[var(--fg-1)]">{deckBody(title).title}</span> : stacked ? (
                                // A pop-up is narrow: its title goes on in a second line (Tynn #1363). It is plain words: beside the
                                // pop-up's own buttons a title in a button's frame was one more of them (Tynn #1435).
                                <span data-deck-preview={item.id} className="line-clamp-2 min-w-0 font-semibold text-[var(--fg-1)] [overflow-wrap:anywhere]">{preview}</span>
                            ) : (
                                <Button size="xs" type="button" data-deck-preview={item.id} onClick={() => setExpanded(true)} className="min-w-0 justify-start truncate text-left font-semibold text-[var(--fg-1)]">{preview}</Button>
                            )}
                            <Button size="xs" type="button" {...(stacked ? { variant: 'ghost' as const } : {})} data-action="deck-expand" aria-expanded={expanded} onClick={() => setExpanded((e) => !e)} className="shrink-0 text-[12px] text-[var(--accent)]">{expanded ? 'Show less' : 'Show all'}</Button>
                        </span>
                    );
                })()}

                {stale ? (
                    <span data-deck-stale-reason={stale} className="shrink-0">
                        <Badge color="zinc" variant="soft" size="sm">{staleLabel(stale)}</Badge>
                    </span>
                ) : null}
                {/* How long it has waited. */}
                {item.source === 'agent-question' && item.at > 0 ? (
                    <time data-deck-age={item.id} dateTime={new Date(item.at).toISOString()} className="shrink-0 text-[12px] text-[var(--fg-4)]">{ageLabel(item.at, now)}</time>
                ) : null}
                {/* Open: the agent it is about — a door, for when the answer needs its context. */}
                {opens ? (
                    <Button size="xs" type="button" data-action="deck-open" data-deck-open={item.id} onClick={() => onOpenItem(item)} className={HEAD_BUTTON}>
                        Open
                    </Button>
                ) : null}
                {/* Done (a to-do's answer, a message's) ends the row, beside Open (Tynn #602): not a row of its own. */}
                {item.answer.kind === 'inline' && item.source !== 'agent-question' && !stacked ? (
                    <InlineOptions item={item} options={item.answer.options} answering={answeringHere} onAnswer={(optionId) => onAnswer(item, optionId)} inRow />
                ) : null}
                {/* A stale question's form is folded: opened from here, answered all the same. */}
                {item.answer.kind === 'form' && questions && stale && !showForm && !looking ? (
                    <Button size="xs" type="button" data-action="deck-answer-anyway" data-deck-answer-anyway={item.id} onClick={() => setOpened(true)} className={HEAD_BUTTON}>
                        Answer
                    </Button>
                ) : null}
                {/* A stale question goes in one click (its form is folded; once opened, its own Dismiss carries the notes). */}
                {stale && dismissable && !showForm ? (
                    <HostButton {...dismissing} size="xs" type="button" data-action="question-dismiss" data-deck-dismiss={item.id} disabled={formGoing || rests} run={() => onDismiss?.(item, [])} title="Put this question aside; the agent is told" {...held} className={HEAD_BUTTON}>
                        Dismiss
                    </HostButton>
                ) : null}
            </div>

            {/* In a pop-up all of its words come before its buttons, which stay at the lower edge while the column scrolls (Tynn #1744). */}
            {stacked ? <div data-deck-words="">{why}{listed}{whole}</div> : <>{why}{listed}</>}
            {/* A toast card's buttons: their own row, under what they answer (`stacked`). */}
            {inFoot && item.answer.kind === 'inline' ? (
                // What was refused stands over them: the foot ends at the card's edge, so none of them moves.
                <CardFoot>{refusal}<InlineOptions item={item} options={item.answer.options} answering={answeringHere} onAnswer={(optionId) => onAnswer(item, optionId)} inFoot /></CardFoot>
            ) : null}

            {stacked ? null : whole}

            {/* Answered WHERE IT IS READ. Navigating away is what the acceptance test forbids. */}
            {/*
             * A TOOL APPROVAL (an agent-question answered inline) is its card: the command is code, so it is
             * set as code. A to-do or a message is prose already shown whole in the row — its buttons only,
             * never its text again in a monospace box.
             */}
            {item.answer.kind === 'inline' && item.source === 'agent-question' && toastIds?.has(item.id) && !looking ? (
                <ApprovalMarker where="the toast at the bottom left" item={item.id} />
            ) : null}
            {onCard && item.deploy ? (
                <DeployPlanCard item={item} plan={item.deploy} {...refusedOn(refused, item)} onAnswer={(it, optionId) => onAnswer(it, optionId)} />
            ) : onCard && item.answer.kind === 'inline' ? (
                <ApprovalCard key={item.request} compact heldAs={heldAs(item)} noNote={item.noNote} noteHint={item.noteHint} {...refusedOn(refused, item)} approval={{ question: item.title, options: item.answer.options, why: whyBesides(item, refused) }} lines={item.lines} weights={item.weights && { item: item.id, members: item.weights }} answering={answeringHere} onAnswer={(optionId, note) => onAnswer(item, optionId, note)} onTrustWorkspace={onTrustWorkspace && item.workspaceId ? () => onTrustWorkspace(item.workspaceId!) : undefined} />
            ) : null}

            {/*
             * An agent's questions: the body IS the form — each question rendered from its Markdown, its options, its
             * note, Answer and Dismiss (which carries the notes too). Keyed by the question, never its revision: one its
             * agent updated keeps the form and what is typed in it (Tynn #1250). A stale one is folded behind "Answer anyway".
             */}
            {inFoot ? null : refusal}
            {showForm && questions ? (
                // The same element maximized or not — only its class changes — so the form in it keeps what is typed.
                <div data-deck-question-max={item.id} data-maximized={max.full ? 'on' : 'off'}
                    className={max.full ? `${previewFullClass('main')} overflow-y-auto px-8 py-5` : stacked ? 'relative -mx-3 -mb-3 mt-2 border-t border-[var(--border-1)] px-3 pr-10 pt-3' : 'relative mt-2 rounded-lg border border-[var(--border-1)] bg-[var(--bg-1)] px-4 py-3 pr-10'}>
                    <div className={max.full ? 'sticky top-0 z-10 -mx-8 -mt-5 mb-3 flex items-center gap-2 border-b border-[var(--border-1)] bg-[var(--bg-1)] px-8 py-2' : 'absolute right-2 top-2'}>
                        {max.full ? <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{item.agentName ? `${item.agentName}: ` : ''}{title}</span> : null}
                        <MaximizeButton maximized={max.full} onToggle={max.toggle} action="deck-question-maximize" className="shrink-0" />
                    </div>
                    <QuestionForm
                        key={item.id}
                        item={item}
                        answering={formGoing ? item.id : answeringHere}
                        late={form.late}
                        off={atWork(dismissing)}
                        refusal={formRefusal?.itemId === item.id ? formRefusal.reason : null}
                        {...(draft ? { initial: draft } : {})}
                        // Being written in, it is open: emptying the note must not fold the form away under the person.
                        onDraft={(d) => { setOpened(true); keepAnswer(item.id, d); }}
                        onSubmit={(selections, notes, images, older) => { form.start(() => (images ? onAnswerForm?.(older ?? item, selections, notes, images) : onAnswerForm?.(older ?? item, selections, notes))); }}
                        onDismiss={dismissable ? (notes, older) => onDismiss?.(older ?? item, notes) : undefined}
                        onTell={onTell && item.agentId !== null ? (text) => onTell(item, text) : undefined}
                        onLetGo={() => letAnswerGo(item.id)}
                        showHeaders={questions.length > 1}
                        wide={max.full}
                        pinned={stacked && !max.full}
                    />
                </div>
            ) : null}
            {item.answer.kind === 'form' && !questions && !looking ? (
                <div className="mt-2 flex items-center gap-2">
                    <Button size="xs" labelClassName="contents"
                        type="button"
                        data-deck-expand={item.id}
                        onClick={() => onOpenItem(item)}
                        className="flex items-center gap-1.5 rounded-md border border-[var(--border-1)] px-2 py-1 text-xs hover:bg-[var(--bg-2)]"
                    >
                        <Icon name="list-checks" size="xs" />
                        {item.answer.fields === 1 ? 'Answer 1 question' : `Answer ${item.answer.fields} questions`}
                    </Button>
                    {dismissable && !stale ? (
                        <HostButton {...dismissing} size="xs" type="button" data-action="question-dismiss" data-deck-dismiss={item.id} disabled={formGoing || rests} {...held} run={() => onDismiss?.(item, [])} className="rounded-md border border-[var(--border-1)] px-2 py-1 text-xs text-[var(--fg-2)] hover:bg-[var(--bg-2)]">Dismiss</HostButton>
                    ) : null}
                </div>
            ) : null}

            {/*
             * Forwarded: shown, and NOT answerable here. Answering the local copy
             * would mark it done while the real question waits forever — an agent
             * blocked on a decision somebody believes they already made.
             */}
            {item.answer.kind === 'elsewhere' ? (
                <p data-deck-elsewhere={item.answer.host} className="mt-2 text-xs text-[var(--fg-3)]">
                    Raised on <span className="font-mono text-[var(--fg-2)]">{item.answer.host}</span>, and
                    it has to be answered there.
                </p>
            ) : null}
        </div>
    );
}

/** A to-do's, a message's or a finished agent's doors — the buttons alone; the text is the row's. */
/**
 * An item opened (Tynn #602): its text, then its steps as a numbered list, each web address a link that opens in the
 * browser (the window sends every new-window link out, main/external-links.ts). One long line with no steps is shown whole.
 */
function DeckItemBody({ item }: { item: DeckItem }) {
    const body = deckBody(personText(item.title));
    // ONLY what the title does not already say (Tynn #693): an item that is one long line is whole in its opened title, and
    // was drawn a second time here.
    const paragraphs = body.text;
    if (paragraphs.length === 0 && body.steps.length === 0 && !item.detail) return null;
    return (
        <div data-deck-body={item.id} data-deck-full={item.id} className="mt-2 flex max-w-[72ch] flex-col gap-2 break-words text-[13px] leading-relaxed text-[var(--fg-2)]">
            {paragraphs.map((p, i) => <p key={i}>{linked(p)}</p>)}
            {body.steps.length > 0 ? (
                <ol data-deck-steps={item.id} className="flex list-decimal flex-col gap-1 pl-5">
                    {body.steps.map((step, i) => <li key={i} data-deck-step={i + 1}>{linked(step)}</li>)}
                </ol>
            ) : null}
            {/* The detail: once, here. Sentences as sentences, technical output (an error, lines for a file) as it was written; a
                word is cut only when it is longer than a line (Tynn #1363). */}
            {!item.detail ? null : item.detailAs === 'output'
                ? <pre data-deck-detail={item.id} className="overflow-x-auto whitespace-pre-wrap rounded-md border border-[var(--border-1)] bg-[var(--bg-1)] p-2 font-mono text-[12px] text-[var(--fg-3)] [overflow-wrap:anywhere]">{item.detail}</pre>
                : <p data-deck-detail={item.id} className="whitespace-pre-wrap [overflow-wrap:anywhere]">{item.detail}</p>}
        </div>
    );
}

function linked(text: string): ReactNode[] {
    return linkParts(text).map((part, i) => (typeof part === 'string' ? part : (
        <Button key={i} variant="ghost" size="xs" href={part.url} target="_blank" rel="noreferrer" data-deck-link="" className="inline h-auto break-all p-0 align-baseline text-[13px] text-[var(--accent)] underline">{part.url}</Button>
    )));
}

/** Its buttons, one at a time: the pressed one works, and all of them where another window pressed one. Why not is said on the row. */
function InlineOptions({ item, options, answering, onAnswer, inRow = false, inFoot = false }: { item: DeckItem; options: readonly { id: string; label: string }[]; answering: string | null; onAnswer: (optionId: string) => unknown; inRow?: boolean; inFoot?: boolean }) {
    const looking = useOnlyLook() !== null, at = pressOfFeature({ kind: 'deck.answer', item, optionId: '' }), work = useHostWork(at.action, at.of), rests = useContext(RestsContext), held = useHeldWords();
    const busy = work.theirs || (work.on && !work.late), [pressed, setPressed] = useState<string | null>(null);
    useEffect(() => { if (!busy) setPressed(null); }, [busy]);
    if (looking || options.length === 0) return null;
    return (
        <div {...(busy ? { 'data-deck-busy': pressed ?? '' } : {})} className={inRow ? 'flex max-w-full shrink-0 flex-wrap items-center gap-1' : `${inFoot ? '' : 'mt-2 '}flex flex-wrap items-center gap-2`}>
            <DeckPress item={item} onAnswer={(_, optionId) => onAnswer(optionId)} />
            {options.filter((option) => option.id !== item.press?.option).map((option) => (
                <Button size="xs"
                    key={option.id}
                    type="button"
                    data-approval-option={option.id}
                    loading={busy && (pressed === null || pressed === option.id)}
                    disabled={answering !== null || busy || rests}
                    {...held}
                    onClick={() => { setPressed(option.id); work.start(() => onAnswer(option.id)); }}
                    className="rounded-md border border-[var(--border-2)] px-2.5 py-1 text-xs text-[var(--fg-2)] hover:bg-[var(--bg-2)] disabled:opacity-50"
                >
                    {option.label}
                </Button>
            ))}
            {work.late && !busy && item.press === undefined ? <span data-deck-late="" role="status" className="text-[11px] text-[var(--fg-3)]">No answer yet</span> : null}
        </div>
    );
}
