import { Button, ContentRenderer } from '@particle-academy/react-fancy';
import { OptionVisual, QuestionGallery } from './QuestionVisuals.js';
import { genieClipboardWriter } from '../clipboard.js';
import { CONTAINED_PROSE } from '../prose-contain.js';
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { Question } from '../../core/attention.js';
import type { DeckItem } from '../../core/deck.js';
import { toggleChoice, unansweredCount } from '../../core/deck-resolve.js';
import { carryDraft, draftMessage, draftWritten, questionChanged, questionRead, writeDraft, type QuestionDraft } from '../../core/question-drafts.js';
import { isRemoteQuestionId } from '../../core/remote-question-id.js';
import { ReadOn } from './CardFoot.js';
import type { CopyState } from './ChatProse.js';
import { copyText, copyWords } from './CopyText.js';
import { pressOfFeature } from '../../core/feature-press.js';
import { HostButton } from './HostButton.js';
import { RestsContext } from '../approval-hold.js';
import { useHeldWords } from '../card-read.js';
import { imageTypeOf } from '../../core/prompt-content.js';
import { QUESTION_IMAGE_COUNT_REFUSAL, QUESTION_IMAGE_LIMITS, questionImageRefusal, type QuestionImageDraft } from '../../core/question-images.js';

/**
 * ONE AGENT'S QUESTIONS, AS A FORM (§6.3): each question with its options (radio, or checkboxes for multi-select) and ITS
 * OWN note right under them — Genie 1's FTQ, which the owner asked for back (2026-10-14: "I should have a note section for
 * every question asked and this automatically provided"). A question is answered by an option OR a note; the Answer button
 * stays disabled until every question is, and the line beside it says how many still need one (the owner: "I had to give
 * an answer to every question or I couldn't submit … That was not obvious due to the button being enabled"). A refusal
 * from main is said beside the buttons, where the person clicked — never only at the top of a scrolled window. The Deck
 * shows it in place; the question window shows it the moment an agent asks — one component, so the two never differ.
 *
 * ## It is READ before it is answered
 *
 * The owner, 2026-10-15, on the Deck: "I can't read this." The question is prose an agent wrote in Markdown, so it is
 * rendered (ContentRenderer), in the sans face at 13px with room between lines, at a reading width — never monospace,
 * never cut off. The options read at the same size as the question. The header chip labels a question among several; a
 * surface whose title already IS the one header (the Deck) leaves it out.
 *
 * ## Dismiss
 *
 * Beside Answer: the question is put aside WITHOUT an answer and its agent is told so (attention-store.ts) — with the
 * notes written in the form, so a person can say why, or what to do instead (the owner, 2026-10-15: "I NEED THE ABILITY TO
 * ADD NOTES TO ANY AND ALL QUESTIONS"). A note is never required to dismiss. Offered only where the surface wires it.
 *
 * ## The draft outlives the form
 *
 * `initial` starts it and `onDraft` hears every change, so a surface that shows several questions (the question window's
 * queue) keeps each one's draft by question id and hands it back when the person returns to it — nothing typed is lost
 * to another agent's question arriving, or to looking at another question (the owner, 2026-10-15).
 *
 * ## Its agent never changes it under the person (Tynn #1250)
 *
 * The owner, 2026-12-23: "I was just typing in the FTQ and the agent updated the question and I lost everything I was
 * typing." Once anything is picked or written, the version being answered stays in front of the person when its agent
 * updates it; the form says so, and one press goes to the new version with what was written. An answer to the version in
 * front of them is sent as that (`read`). A question no longer asked keeps the form, with its words to copy or to send to
 * the agent as a message, until the person closes it. Keyed by the question alone, never by its revision: a new wording is
 * drawn in the same fields, so the cursor stays where it is.
 */
// The draft is the question's, not the form's (core/question-drafts.ts): the question window keeps one per question id.
export type { QuestionDraft };

export interface QuestionFormProps {
    readonly item: DeckItem;
    /** The item being sent: its submit is disabled meanwhile. */
    readonly answering: string | null;
    /**
     * `images` only when the person added some (Tynn #1105): each pasted or dropped image, its bytes and its question.
     * `read` only when they answered an older version than the question is at now (Tynn #1250): the version they read.
     */
    readonly onSubmit: (selections: string[][], notes: string[], images?: QuestionImageDraft[], read?: DeckItem) => void;
    /** "Later" in the question window (the question stays in the Deck). Absent = no such button (the Deck's form is always open). */
    readonly onCancel?: (() => void) | undefined;
    readonly cancelLabel?: string;
    /** The key that does what the cancel button does (the FTQ window's Esc is Later); named in its title. */
    readonly cancelKey?: string | undefined;
    /** Dismiss without an answer, with the notes written so far (one per question); absent = not offered here. */
    readonly onDismiss?: ((notes: string[], read?: DeckItem) => unknown) | undefined;
    /** A question no longer asked (Tynn #1250): send what was written to its agent as a message. Absent = only to copy. */
    readonly onTell?: ((text: string) => unknown) | undefined;
    /** A question no longer asked: the person closes it, and what was written with it. */
    readonly onLetGo?: (() => void) | undefined;
    /** Why main refused the last answer — said beside the buttons. */
    readonly refusal?: string | null;
    /** No answer came to the last one sent (Tynn #1285): it can be sent again. */
    readonly late?: boolean;
    /** It is being put aside: not answered meanwhile. */
    readonly off?: boolean;
    /** A starting draft (tests render a filled-in form with it). */
    readonly initial?: QuestionDraft;
    /** Show each question's header chip. The Deck hides it for a single question: the row's title is that header. */
    readonly showHeaders?: boolean;
    /** What to put under a question's words: the files it names, where they can be opened. */
    readonly files?: ((question: Question) => ReactNode) | undefined;
    /** The Deck's overlay full (Tynn #1019): the form uses the room instead of its reading column. */
    readonly wide?: boolean;
    /**
     * The question window (Tynn #1104): the form is as wide as the window at ANY size — resized by hand, maximized by the
     * OS or by Genie's own Maximize. A reading column floating in a big window, or one wider than a small window, is what
     * the owner saw. The Deck keeps its column (`wide`): there the form sits beside the rest of the Dashboard.
     */
    readonly fill?: boolean;
    /** Every change to the draft (an option picked or cleared, a note written), as the whole draft. */
    readonly onDraft?: ((draft: QuestionDraft) => void) | undefined;
    /** The answer button's words: "Answer anyway" for a question whose agent no longer waits (Tynn #1085). */
    readonly submitLabel?: string;
    /** In a card that scrolls (Tynn #1435): the buttons, and why an answer was refused, stay at its lower edge, over the questions. */
    readonly pinned?: boolean;
}

const NO_DRAFT: QuestionDraft = { selections: [], notes: [] };
const startFrom = (initial: QuestionDraft | undefined, item: DeckItem): QuestionDraft => (!initial ? NO_DRAFT : initial.item || (initial.revision ?? 0) === (item.revision ?? 0) ? initial : carryDraft(initial, item));
/** A line above the questions about the question itself; the first one stays in view while the form scrolls. */
const NOTICE = 'm-0 rounded-md border border-[var(--border-2)] bg-[var(--bg-2)] px-3 py-2 text-[12px] text-[var(--fg-2)]';

export function QuestionForm({ item, answering, onSubmit, onCancel, cancelLabel = 'Cancel', cancelKey, onDismiss, refusal = null, late = false, off = false, initial, showHeaders = true, files, onDraft, onTell, onLetGo, wide = false, fill = false, submitLabel = 'Answer', pinned = false }: QuestionFormProps) {
    // What the person has written, with the version of the question they wrote it on (core/question-drafts.ts). A draft kept
    // for another version, without that version, has only its places to go by.
    const [draft, setDraft] = useState<QuestionDraft>(() => startFrom(initial, item));
    const written = useRef(draft);
    // A draft that comes back from the device after the form is drawn is taken up, unless the person has begun (Tynn #1250).
    const begun = useRef(false);
    const started = useRef(initial);
    useEffect(() => {
        if (!initial || begun.current || started.current === initial) return;
        started.current = initial;
        written.current = startFrom(initial, item);
        setDraft(written.current);
    }, [initial, item]);
    const read = questionRead(item, draft);
    const changed = questionChanged(item, draft);
    const questions = read.answer.kind === 'form' ? (read.answer.questions ?? null) : null;
    const count = questions?.length ?? 0;
    const selections: string[][] = Array.from({ length: count }, (_, i) => [...(draft.selections[i] ?? [])]);
    const notes: string[] = Array.from({ length: count }, (_, i) => draft.notes[i] ?? '');
    const images = draft.images ?? [];
    const [imageRefusal, setImageRefusal] = useState<{ question: number; reason: string } | null>(null);
    const [copied, setCopied] = useState<CopyState>('idle');
    // The words of a question no longer asked are on their way: the form says so on that button, and is not the answer's again.
    const [telling, setTelling] = useState(false);
    // Each image's thumbnail address, by its bytes; given back when it is removed and when the form goes.
    const urls = useRef(new Map<Uint8Array, string>());
    useEffect(() => { const held = urls.current; return () => { for (const url of held.values()) URL.revokeObjectURL?.(url); held.clear(); }; }, []);
    // THE CURSOR STAYS IN THE NOTE when the page around it is redrawn: a row that moves in the list takes its field out of the
    // document for a moment, and with it the focus. Only when nothing else took the focus.
    const formRef = useRef<HTMLFormElement | null>(null);
    const active = typeof document === 'undefined' ? null : document.activeElement;
    const typingIn = active !== null && active instanceof HTMLTextAreaElement && formRef.current?.contains(active) ? { field: active, start: active.selectionStart, end: active.selectionEnd } : null;
    useLayoutEffect(() => {
        if (!typingIn || !typingIn.field.isConnected || (document.activeElement !== null && document.activeElement !== document.body)) return;
        typingIn.field.focus({ preventScroll: true });
        typingIn.field.setSelectionRange(typingIn.start, typingIn.end);
    });
    if (!questions) return null;

    const keep = (next: QuestionDraft) => {
        begun.current = true;
        written.current = next;
        setDraft(next);
        onDraft?.(next);
    };
    /** One change to what is written, on the version it was made on. */
    const change = (part: Partial<Pick<QuestionDraft, 'selections' | 'notes' | 'images'>>, on: DeckItem = read) => {
        const now = written.current;
        keep(writeDraft(now, item, on, { selections: part.selections ?? now.selections, notes: part.notes ?? now.notes, images: part.images ?? now.images ?? [] }));
    };

    /** Files from a paste or a drop: the clipboard's or the drag's files, or its file items. */
    const filesOf = (data: DataTransfer | null | undefined): File[] => {
        const files = Array.from(data?.files ?? []);
        if (files.length > 0) return files;
        return Array.from(data?.items ?? []).filter((it) => it.kind === 'file').map((it) => it.getAsFile()).filter((f): f is File => f !== null);
    };
    /** Each file in turn: refused in words (the count, its size, not an image by its bytes), or kept with a thumbnail. */
    const addImages = async (question: number, files: readonly File[]) => {
        const on = read; // the version they were pasted on, whatever arrives while they are read
        for (const file of files) {
            const name = file.name || 'The pasted image';
            if ((written.current.images?.length ?? 0) >= QUESTION_IMAGE_LIMITS.count) { setImageRefusal({ question, reason: QUESTION_IMAGE_COUNT_REFUSAL }); return; }
            // Over the cap is refused before it is read: a large file is never loaded into the window.
            if (file.size > QUESTION_IMAGE_LIMITS.maxBytes) { setImageRefusal({ question, reason: `${name} is larger than 5 MB; send a smaller image.` }); continue; }
            const bytes = new Uint8Array(await file.arrayBuffer());
            const refusal = questionImageRefusal(bytes, name);
            if (refusal) { setImageRefusal({ question, reason: refusal }); continue; }
            change({ images: [...(written.current.images ?? []), { question, name, bytes }] }, questionRead(on, written.current));
            setImageRefusal(null);
        }
    };
    const thumbnail = (image: QuestionImageDraft): string => {
        const known = urls.current.get(image.bytes);
        if (known !== undefined) return known;
        const url = URL.createObjectURL(new Blob([image.bytes as Uint8Array<ArrayBuffer>], { type: imageTypeOf(image.bytes) ?? 'application/octet-stream' }));
        urls.current.set(image.bytes, url);
        return url;
    };
    const removeImage = (image: QuestionImageDraft) => {
        const url = urls.current.get(image.bytes);
        if (url !== undefined) URL.revokeObjectURL?.(url);
        urls.current.delete(image.bytes);
        change({ images: (written.current.images ?? []).filter((x) => x.bytes !== image.bytes) });
        setImageRefusal(null);
    };
    const onPaste = (question: number, e: ClipboardEvent<HTMLTextAreaElement>) => {
        const files = filesOf(e.clipboardData);
        if (files.length === 0) return; // Text: the textarea's own paste.
        e.preventDefault();
        void addImages(question, files);
    };
    const onDragOver = (e: DragEvent<HTMLDivElement>) => {
        if (Array.from(e.dataTransfer?.types ?? []).includes('Files')) e.preventDefault();
    };
    const onDrop = (question: number, e: DragEvent<HTMLDivElement>) => {
        const files = filesOf(e.dataTransfer);
        if (files.length === 0) return;
        e.preventDefault();
        void addImages(question, files);
    };

    const remaining = unansweredCount(count, selections, notes, images);
    const sending = answering === item.id;
    const rests = useContext(RestsContext), held = useHeldWords();
    const who = item.agentName ?? 'The agent';
    // No longer asked, and not because this very form is sending its answer now.
    const leftOver = item.stale === 'no-longer-asked' && (!sending || telling);
    const leftWords = (wrote: boolean): string => `${isRemoteQuestionId(item.id) ? 'This question is no longer asked, or its machine is not connected.' : 'This question is no longer asked: it was answered, dismissed or withdrawn.'} ${wrote ? 'What you wrote is still here.' : 'It stays until you close it.'}`;
    // Genie 1's toggle (core/deck-resolve.ts `toggleChoice`): a picked option clicked again clears.
    const pick = (i: number, label: string, multi: boolean) => {
        change({ selections: selections.map((s, j) => (j !== i ? s : toggleChoice(s, label, multi))), notes });
    };
    const write = (i: number, text: string) => {
        change({ selections, notes: notes.map((n, j) => (j === i ? text : n)) });
    };
    // Arrows move between a question's cards, wrapping; Home and End go to the first and the last (Tynn #646).
    const moveFocus = (e: KeyboardEvent<HTMLDivElement>) => {
        const cards = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-question-option]')];
        const at = cards.indexOf(document.activeElement as HTMLButtonElement);
        if (at < 0) return;
        const next = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? (at + 1) % cards.length
            : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? (at - 1 + cards.length) % cards.length
                : e.key === 'Home' ? 0 : e.key === 'End' ? cards.length - 1 : -1;
        if (next < 0) return;
        e.preventDefault();
        cards[next]!.focus({ preventScroll: true });
    };
    const submit = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (remaining > 0 || sending || off || rests || leftOver) return;
        const sent = images.map(({ question, name, bytes }) => ({ question, name, bytes }));
        // AN ANSWER TO AN OLDER VERSION IS SENT AS THAT (Tynn #1250), so its agent knows which wording was answered.
        if (changed) onSubmit(selections.map((s) => [...s]), [...notes], sent.length > 0 ? sent : undefined, read);
        else if (sent.length > 0) onSubmit(selections.map((s) => [...s]), [...notes], sent);
        else onSubmit(selections.map((s) => [...s]), [...notes]);
    };
    return (
        <form ref={formRef} data-deck-form={item.id} data-question-version={read.revision ?? 0} onSubmit={submit} className={`flex min-w-0 ${fill ? 'w-full' : wide ? 'max-w-[160ch]' : 'max-w-[72ch]'} flex-col gap-4 font-sans text-[13px]`}>
            {leftOver ? (
                // The two sentences lie on each other, one of them unseen (and not read out): the field under them stays where it is
                // when one gives way to the other, also where one of them needs a line more.
                <p role="status" data-question-left="" data-room={leftWords(!draftWritten(draft))} className={`${NOTICE} sticky top-0 z-[5] grid before:invisible before:[grid-area:1/1] before:content-[attr(data-room)]`}><span className="[grid-area:1/1]">{leftWords(draftWritten(draft))}</span></p>
            ) : null}
            {!leftOver && changed ? (
                <div role="status" data-question-changed="" className={`${NOTICE} sticky top-0 z-[5] flex flex-wrap items-center gap-x-3 gap-y-1`}>
                    <span className="min-w-0 flex-1"><span className="font-semibold">{`${who} changed this question.`}</span> You are answering the version you began.</span>
                    <Button size="xs" type="button" icon="arrow-right" data-action="question-show-new" disabled={sending} title="What you wrote goes with you" onClick={() => keep(carryDraft(written.current, item))} className="shrink-0 rounded-lg border border-[var(--primary)] px-3 py-1 text-[12px] font-medium text-[var(--fg-1)]">Show the new version</Button>
                </div>
            ) : null}
            {draft.gone && draft.gone.length > 0 ? (
                <p role="status" data-question-picks-gone={draft.gone.length} className={NOTICE}>{`No longer offered, so no longer picked: ${draft.gone.map((g) => `“${g.label}” (${g.header})`).join(', ')}.`}</p>
            ) : null}
            {draft.left && draft.left.length > 0 ? (
                <div data-question-parts-left={draft.left.length} className={`${NOTICE} flex flex-col gap-1`}>
                    {draft.left.map((l, i) => (
                        <p key={i} className="m-0 select-text whitespace-pre-wrap [overflow-wrap:anywhere]"><span className="font-semibold">{`“${l.header}” is no longer asked.`}</span>{` You wrote: ${[l.picks.join(', '), l.note].filter((x) => x !== '').join(' · ')}`}</p>
                    ))}
                </div>
            ) : null}
            {questions.map((q, i) => (
                <fieldset key={i} data-deck-question={i} className="flex min-w-0 flex-col gap-2">
                    {showHeaders ? (
                        <legend className="mb-1 w-full">
                            <span data-question-header={i} className="rounded-sm bg-[var(--bg-3)] px-1.5 py-px text-[11px] font-semibold uppercase tracking-wide text-[var(--fg-3)]">{q.header}</span>
                        </legend>
                    ) : null}
                    {/* The question is Markdown (§6.3): agents write bold, lists and links into it. Prose: sans, 13px, 1.6. */}
                    <div data-question-text={i} {...(i === 0 ? { 'data-read-end': 'the first question' } : {})} className="min-w-0 [overflow-wrap:anywhere]">
                        <ContentRenderer clipboardWriter={genieClipboardWriter} value={q.question} format="markdown" lineSpacing={1.6} className={`font-sans text-[13px] text-[var(--fg-1)] ${CONTAINED_PROSE}`} />
                    </div>
                    {files?.(q)}
                    {/* What the agent attached to look at while deciding (Tynn #835): the ArtBoard's own previews, with full screen. */}
                    <QuestionGallery question={q} index={i} />
                    {/* OPTIONS AS CARDS (Tynn #646): one column, every card as wide as the question; the title bold on its own line,
                        broken only between words; the description under it, muted. A radio (one choice) or a check (several)
                        fills when picked, with the accent border and background; a hover is a light tint, never the picked look.
                        Every colour is given for dark mode too: Fancy's Button brings its own dark background, border and hover,
                        and in Genie's dark theme they covered the picked look (a likely cause of "I can't tell what is selected").
                        Still Genie 1's TOGGLE (a picked option pressed again clears; a radio could not be unpicked). Arrows move
                        between the cards, Space and Enter press one, and only one card per question takes Tab. */}
                    <div role="group" aria-label={q.header} onKeyDown={moveFocus} className="flex w-full min-w-0 flex-col gap-1.5">
                        {q.options.map((o, k) => {
                            const picked = selections[i] ?? [];
                            const on = picked.includes(o.label);
                            const multi = q.multiSelect === true;
                            // The one Tab stop: the first picked card, else the first.
                            const stop = picked.length > 0 ? on && q.options.findIndex((x) => picked.includes(x.label)) === k : k === 0;
                            return (
                                <Button size="sm" labelClassName="contents"
                                    key={o.label}
                                    type="button"
                                    data-question-option={o.label}
                                    data-select={multi ? 'multi' : 'single'}
                                    aria-pressed={on}
                                    tabIndex={stop ? 0 : -1}
                                    onClick={() => pick(i, o.label, multi)}
                                    className={`flex h-auto w-full min-w-0 items-start justify-start gap-2.5 rounded-lg border px-3 py-2 text-left font-normal outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:ring-offset-1 ${on ? 'border-[var(--primary)] bg-[color-mix(in_srgb,var(--primary)_14%,transparent)] text-[var(--fg-1)] dark:border-[var(--primary)] dark:bg-[color-mix(in_srgb,var(--primary)_14%,transparent)] dark:text-[var(--fg-1)] hover:bg-[color-mix(in_srgb,var(--primary)_18%,transparent)] dark:hover:bg-[color-mix(in_srgb,var(--primary)_18%,transparent)]' : 'border-[var(--border-1)] bg-transparent text-[var(--fg-1)] dark:border-[var(--border-1)] dark:bg-transparent dark:text-[var(--fg-1)] hover:bg-[var(--bg-2)] dark:hover:bg-[var(--bg-2)] hover:border-[var(--border-1)] dark:hover:border-[var(--border-1)]'}`}
                                >
                                    <span
                                        aria-hidden="true"
                                        data-option-indicator={multi ? 'checkbox' : 'radio'}
                                        data-on={on ? 'true' : 'false'}
                                        className={`mt-0.5 flex size-4 shrink-0 items-center justify-center border-2 ${multi ? 'rounded-[4px]' : 'rounded-full'} ${on ? 'border-[var(--primary)] bg-[var(--primary)] text-white' : 'border-[var(--fg-4)] bg-transparent'}`}
                                    >
                                        {on ? (multi ? <svg viewBox="0 0 12 12" className="size-3" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M2.5 6.2 5 8.6 9.5 3.6" /></svg> : <span className="size-1.5 rounded-full bg-white" />) : null}
                                    </span>
                                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                                        <span data-option-title="" className="block break-normal text-[13px] font-semibold leading-snug">{o.label}</span>
                                        {o.description ? <span data-option-description="" className="block break-normal text-[12px] leading-snug text-[var(--fg-3)]">{o.description}</span> : null}
                                        {/* Pick a mockup (Tynn #835): an option that IS a visual shows it; the card is still the choice. */}
                                        {o.visual ? <OptionVisual visual={o.visual} /> : null}
                                    </span>
                                </Button>
                            );
                        })}
                    </div>
                    {/* This question's own note (§6.3; Genie 1's FTQ had one per question). A note alone answers it. */}
                    {/* Images go in the note too (Tynn #1105): pasted or dropped here, removable until sent; the limits said under it. */}
                    <div data-question-note-drop={i} onDragOver={onDragOver} onDrop={(e) => onDrop(i, e)} className="flex min-w-0 flex-col gap-1.5">
                        <textarea
                            name={`note${i}`}
                            data-deck-note={item.id}
                            data-question-note={i}
                            rows={2}
                            value={notes[i] ?? ''}
                            onChange={(e) => write(i, e.currentTarget.value)}
                            onPaste={(e) => onPaste(i, e)}
                            placeholder="Add a note (optional if you picked an option or added an image)"
                            className="rounded-md border border-[var(--border-1)] bg-transparent px-2 py-1 font-sans text-[13px]"
                        />
                        {images.some((x) => x.question === i) ? (
                            <div data-question-note-images={i} className="flex flex-wrap gap-2">
                                {images.filter((x) => x.question === i).map((x, k) => (
                                    <figure key={thumbnail(x)} data-question-note-image={k} className="relative m-0 size-20 overflow-hidden rounded-md border border-[var(--border-1)] bg-[var(--bg-1)]">
                                        <img src={thumbnail(x)} alt={x.name} title={x.name} className="size-full object-cover" />
                                        <Button size="xs" type="button" data-action="question-note-image-remove" aria-label={`Remove ${x.name}`} title={`Remove ${x.name}`} onClick={() => removeImage(x)} className="absolute right-0.5 top-0.5 rounded-full border border-[var(--border-1)] bg-[var(--bg-0)] px-1.5 py-0 text-[11px] leading-5 text-[var(--fg-1)] hover:bg-[var(--bg-2)]">✕</Button>
                                    </figure>
                                ))}
                            </div>
                        ) : null}
                        {imageRefusal?.question === i ? <p role="alert" data-question-note-image-refusal={i} className="m-0 text-[11px] text-[var(--danger)]">{imageRefusal.reason}</p> : null}
                        <p data-question-note-image-limits={i} className="m-0 text-[11px] text-[var(--fg-3)]">{`Paste or drop images into the note: ${QUESTION_IMAGE_LIMITS.text}`}</p>
                    </div>
                </fieldset>
            ))}
            {/* Out to the edges of the box it is in (DeckRow, `stacked`: px-3, pr-10), so nothing shows beside or under it. */}
            <div data-question-foot="" className={pinned ? 'sticky bottom-0 z-[5] -ml-3 -mr-10 flex flex-col gap-2 rounded-b-lg border-t border-[var(--border-1)] bg-[var(--bg-1)] px-3 pb-3 pt-2 in-data-[foot-flows]:relative' : 'contents'}>
            {pinned ? <ReadOn /> : null}
            {leftOver ? (
                <div data-question-left-actions="" className="flex flex-wrap items-center gap-2">
                    {onTell && item.agentId !== null ? <HostButton {...pressOfFeature({ kind: 'inbox.send', to: item.agentId, text: '' })} size="xs" color="blue" type="button" icon="message-square" data-action="question-tell" disabled={sending || !draftWritten(draft)} run={() => { setTelling(true); return onTell(draftMessage(item, written.current)); }} title={`${who} gets what you wrote as a message${images.length > 0 ? '; the images stay here' : ''}`} className="rounded-lg px-3 py-1 text-[12px] font-medium disabled:opacity-60">{`Send to ${who}`}</HostButton> : null}
                    <Button size="xs" type="button" icon="copy" data-action="question-copy" disabled={!draftWritten(draft)} onClick={() => { void copyText(draftMessage(item, written.current)).then((ok) => { setCopied(ok ? 'copied' : 'failed'); setTimeout(() => setCopied('idle'), 2_000); }); }} className="rounded-lg border border-[var(--border-1)] px-3 py-1 text-[12px]">{copyWords(copied, 'Copy')}</Button>
                    {onLetGo ? <Button size="xs" type="button" icon="x" data-action="question-let-go" disabled={sending} onClick={onLetGo} title="Close this question and what you wrote in it" className="rounded-lg border border-[var(--border-1)] px-3 py-1 text-[12px] text-[var(--fg-2)] hover:bg-[var(--bg-2)]">Close</Button> : null}
                </div>
            ) : <>
            {/* Beside the button that sends it: this answer does not start its agent (Tynn #1771). */}
            {item.stoppedByYou === true ? <p role="status" data-question-stopped="" className="m-0 text-[12px] text-[var(--warning)]">{`You stopped ${item.agentName ?? 'this agent'}. It reads your answer when you start it.`}</p> : null}
            <div className="flex flex-wrap items-center gap-2">
                <Button size="xs" color="blue" type="submit" data-action="deck-submit" loading={sending} disabled={sending || off || rests || remaining > 0} {...held} className="rounded-lg px-3 py-1 text-[12px] font-medium disabled:cursor-not-allowed disabled:opacity-60">{submitLabel}</Button>
                {onCancel ? <Button size="xs" type="button" data-action="question-cancel" onClick={onCancel} {...(cancelKey ? { title: `${cancelLabel} (${cancelKey})`, 'aria-keyshortcuts': cancelKey === 'Esc' ? 'Escape' : cancelKey } : {})} className="rounded-lg border border-[var(--border-1)] px-3 py-1 text-[12px]">{cancelLabel}</Button> : null}
                {onDismiss ? (
                    <HostButton {...pressOfFeature({ kind: 'deck.dismiss', item })} size="xs" type="button" data-action="question-dismiss" data-deck-dismiss={item.id} disabled={sending || rests} run={() => (changed ? onDismiss([...notes], read) : onDismiss([...notes]))} title="Put this question aside without an answer; the agent is told, with any note you wrote" {...held} className="rounded-lg border border-[var(--border-1)] px-3 py-1 text-[12px] text-[var(--fg-2)] hover:bg-[var(--bg-2)] disabled:opacity-60">Dismiss</HostButton>
                ) : null}
                {late && !sending ? <span data-question-late="" role="status" className="text-[11px] text-[var(--fg-3)]">No answer yet</span> : null}
                {remaining > 0 ? (
                    <span data-question-remaining={remaining} className="text-[11px] text-[var(--fg-3)]">
                        {`${remaining} of ${count} still ${remaining === 1 ? 'needs' : 'need'} an option, a note or an image`}
                    </span>
                ) : null}
            </div></>}
            {refusal ? <p role="alert" data-question-refusal="" className="rounded-md border border-[var(--danger)] px-2 py-1 text-[12px] text-[var(--danger)]">{refusal}</p> : null}
            </div>
        </form>
    );
}
