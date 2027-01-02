import { Button, Icon, Input } from '@particle-academy/react-fancy';
import { Fragment, useContext, useState, type ReactNode } from 'react';
import { AUTONOMY_UNTRUSTED } from '../../core/agent-ops.js';
import type { Approval, OptionTone } from '../../core/approval.js';
import { CHANGES_ALWAYS_SHOWN, FOR_ITSELF, OPEN_VOTES, WHAT_YOU_DECIDE } from '../../core/council-deck.js';
import type { DeckLine } from '../../core/deck.js';
import { approvalKey } from '../../core/approval-answering.js';
import { approvalChoice } from '../../core/keys.js';
import { visibleApprovalText, type ApprovalTextPart } from '../../core/approval-text.js';
import { drawnWhole, foldApproval, type ApprovalBlock } from '../../core/fold-approval.js';
import { isAlertUrl } from '../../core/security-notices.js';
import { ApprovalsBehindContext } from '../approval-behind.js';
import { useApprovalHold } from '../approval-hold.js';
import { NOT_HELD, useHeldWords, type HeldWords } from '../card-read.js';
import { useKeptWords } from '../kept-words.js';
import { useOnlyLook } from '../only-look.js';
import { useWeightFields, type CardWeights, type WeightFields } from '../request-weights.js';
import { CardFoot } from './CardFoot.js';
import { RequestWeights } from './RequestWeights.js';

/**
 * A PARKED APPROVAL — the one thing on screen that an agent is genuinely blocked on.
 *
 * ## It renders wherever the composer is, and nowhere else
 *
 * One fact can appear three times: a Deck row, a Stream row, and a chat row. `approvalPlacement`
 * decides which one is ACTIONABLE; everywhere else shows a marker. Two live sets of buttons for
 * one decision is not cosmetic — answering in one leaves the other showing a resolved question,
 * and the reader cannot tell whether their answer landed.
 *
 * ## The colours come from the protocol, never from the words
 *
 * `tone` is read from ACP's option `kind` in `core/approval.ts` and is `neutral` for anything
 * unrecognised. A provider could ship an option called *"Allow once and remember"* that denies,
 * or one in another language; a substring match on "allow" would paint a deny button green,
 * which is the single most dangerous way this surface could be wrong.
 */

const TONE: Record<OptionTone, string> = {
    ok: 'border-[var(--success)]/40 text-[var(--success)] hover:bg-[var(--success)]/10',
    bad: 'border-[var(--danger)]/40 text-[var(--danger)] hover:bg-[var(--danger)]/10',
    // Deliberately uncoloured. The reader sees the provider's own words and no claim from us
    // about what they mean.
    neutral: 'border-[var(--border-2)] text-[var(--fg-2)] hover:bg-[var(--bg-2)]',
};

export interface ApprovalCardProps {
    approval: Approval;
    /** The option id in flight for THIS approval (core/approval-answering.ts), so its buttons refuse a second press; `null` = none. */
    answering: string | null;
    /** What is said under the question, a line each, its label in bold (Tynn #1184). */
    lines?: readonly DeckLine[] | undefined;
    /** The vote weights the person may change before approving, each in a field (Tynn #1288). */
    weights?: CardWeights | undefined;
    /** The host's refusal of the last answer to THIS approval, in words; said on the card, since a refusal only in the console is nothing happening. */
    refusal?: string | null | undefined;
    /** What the note holds when the card is drawn: an answer that came back brings its own (Tynn #1255). */
    initialNote?: string | undefined;
    /** `note`: the person's words with the answer (beta.33 item 16) — Genie delivers them to the agent; '' = none. */
    onAnswer: (optionId: string, note: string) => void;
    /** The asking agent, for the board's heading `atlas asks to run Bash`; without it the heading names the tool alone. */
    agentName?: string | undefined;
    /**
     * Trust the asking agent's workspace (Tynn #618): offered on a card that asks only because the workspace isn't trusted.
     * Rejects, or answers `{ ok: false, reason }`, when it could not. Absent = this surface cannot trust it, and offers nothing.
     */
    onTrustWorkspace?: (() => Promise<unknown>) | undefined;
    /**
     * Drawn INSIDE another surface's own frame (the approval toast, Tynn #730): no card margin, border or fill, and no
     * A / D key hints — those keys act in the chat, never on a toast.
     */
    flat?: boolean | undefined;
    /** Offers no note: nobody would read one (DeckItem.noNote). */
    noNote?: boolean | undefined;
    /** What the note field says instead of naming the agent (DeckItem.noteHint). */
    noteHint?: string | undefined;
    /**
     * SHORT (Tynn #1255): on a page or over one. What is asked is folded when it is long, with all of it one press away, and
     * the note opens on a press; the card scrolls in itself only where its height is set (`bounded`). In a chat it is not `compact`:
     * there the text scrolls inside a bounded height, beside the composer.
     */
    compact?: boolean | undefined;
    /** The button that opens all of it on its own page, beside the answers. */
    read?: ReactNode;
    /** Which request it draws, where `approval` does not carry it (a Deck item: `sentKey`). */
    heldAs?: string | undefined;
    /**
     * THE BUTTONS STAY WHERE THEY ARE (Tynn #1332) when what became of an answer is said. A card that lies on something, the
     * chat's on its composer and a notice on the window's edge, grows upwards: there it is said above the buttons. Elsewhere below.
     */
    growsUp?: boolean | undefined;
    /**
     * IN A CARD OF A SET HEIGHT (Tynn #1435; a notice over the page): what is asked takes what is left of it and scrolls, so the
     * answers are always in view.
     */
    bounded?: boolean | undefined;
    /** Whether A and D answer this one. Its letters stand only on the two buttons they press. */
    keys?: boolean | undefined;
}

/** Genie's labels on a line that warns, says what else it touches or what an answer does: such a line is never folded away. */
const WARNS: ReadonlySet<string | undefined> = new Set(['Careful', 'Unusual', FOR_ITSELF, OPEN_VOTES, WHAT_YOU_DECIDE]);

/** Where "Trust this workspace" stands on a card. */
export type CardTrustPhase = 'idle' | 'pending' | 'trusted' | { readonly failed: string };

/**
 * THE NOTE (beta.33 item 16; the owner: "I rejected with a note in the rejection but compass did not get the rejection
 * notice"): every approval takes one, optional, sent with whichever option is pressed. Held here; the card itself is
 * hook-free (`ApprovalCardView`), so a test can press it.
 */
export function ApprovalCard(props: ApprovalCardProps) {
    const [note, setNote] = useKeptWords('note', props.initialNote ?? '');
    const [noteOpen, setNoteOpen] = useState(false);
    const [whole, setWhole] = useState(false);
    // Which lines were on screen whole once: other lines on the same card are to be seen again (Tynn #1394).
    const lines = JSON.stringify(props.lines ?? []);
    const [seen, setSeen] = useState<string | null>(null);
    const [trust, setTrust] = useState<CardTrustPhase>('idle');
    const pressTrust = (): void => {
        const run = props.onTrustWorkspace;
        if (!run || trust === 'pending') return;
        setTrust('pending');
        void Promise.resolve().then(run).then(
            (outcome) => {
                // A refusal that comes back as an answer is a failure too (features.act's `{ ok: false, reason }`).
                const refused = typeof outcome === 'object' && outcome !== null && 'ok' in outcome && outcome.ok === false && 'reason' in outcome ? String(outcome.reason) : null;
                setTrust(refused === null ? 'trusted' : { failed: refused });
            },
            (error: unknown) => { setTrust({ failed: error instanceof Error ? error.message : String(error) }); },
        );
    };
    // One that may only look reads what is asked (Tynn #1265): no answer, no note, no trust step (an alert's page opens on this machine). A note begun is still there after.
    const looking = useOnlyLook() !== null;
    const fields = useWeightFields(props.weights);
    const { off, pressed } = useApprovalHold(props.heldAs ?? approvalKey(props.approval));
    const answered = (optionId: string, words: string): void => { pressed(); props.onAnswer(optionId, words); };
    const shown = looking ? { ...props, approval: { ...props.approval, options: props.approval.options.filter((o) => isAlertUrl(o.link)) }, noNote: true, onTrustWorkspace: undefined, refusal: null } : props;
    return <ApprovalCardView {...shown} onAnswer={answered} off={off} held={useHeldWords()} note={note} onNote={setNote} trust={trust} onTrust={pressTrust} noteOpen={noteOpen} onOpenNote={() => setNoteOpen(true)} whole={whole} onWhole={(on) => { if (on) setSeen(lines); setWhole(on); }} seenAll={whole || seen === lines} fields={fields} mayWeigh={!looking && fields !== null && fields.may} />;
}

/** From this many characters on, a card says how long the command is: more than its box shows at once (Tynn #1192). */
const LONG_COMMAND = 2_000;

/** All of an approval's text (core/approval-text.ts). The toast draws this too. */
export function ApprovalText({ text, parts }: { text: string; parts?: readonly ApprovalTextPart[] | undefined }) {
    return <>{(parts ?? visibleApprovalText(text)).map((part, i) => (part.named ? <span key={i} data-approval-named="" className="rounded bg-[var(--warning)]/15 px-0.5 font-semibold text-[var(--warning)]">{part.text}</span> : part.text))}</>;
}

export function ApprovalCardView({ approval, lines: given, fields = null, mayWeigh = false, answering, refusal = null, onAnswer, agentName, note, onNote, onTrustWorkspace, trust = 'idle', onTrust, flat = false, noNote = false, noteHint, compact = false, read, growsUp = false, bounded = false, keys = !flat && !compact, off = false, held = NOT_HELD, noteOpen = false, onOpenNote, whole = false, onWhole, seenAll = whole }: ApprovalCardProps & { fields?: WeightFields | null; mayWeigh?: boolean; /** All of it was on screen once. */ seenAll?: boolean; off?: boolean; held?: HeldWords; note: string; onNote: (note: string) => void; trust?: CardTrustPhase; onTrust?: () => void; noteOpen?: boolean; onOpenNote?: () => void; whole?: boolean; onWhole?: (whole: boolean) => void }) {
    const command = approval.command && approval.command !== approval.question ? approval.command : null;
    // Said in the fields, so not in a line as well.
    const lines = fields ? given?.filter((l) => !l.weights) : given;
    const changes = (lines ?? []).filter((l) => l.change), always = new Set(changes.slice(0, CHANGES_ALWAYS_SHOWN));
    const blocks: ApprovalBlock[] = compact ? [
        { text: approval.question, columns: 44 },
        ...(lines ?? []).map((l) => ({ label: l.label, text: l.text, columns: 52, ...(WARNS.has(l.label) || always.has(l) ? { keep: true } : {}), ...(isAlertUrl(l.link) ? { tall: 3 } : {}) })),
        ...(command ? [{ text: command, columns: 48 }] : []),
    ] : [];
    // Folded only where the rest can be opened.
    const folded = compact && onWhole ? foldApproval(blocks) : null;
    const cut = folded && !whole ? folded : null;
    const people = fields?.rows.length ?? 0, folds = compact && onWhole !== undefined && people > CHANGES_ALWAYS_SHOWN;
    /** The changes and the vote weights that are folded away, and whether nobody has seen them yet: what goes ahead waits until somebody has. */
    const rows = (fields?.rows ?? []).filter((r, i) => !folds || whole || i < CHANGES_ALWAYS_SHOWN || r.touched), heads = people - rows.length;
    const hidden = cut ? (lines ?? []).filter((l, i) => l.change && !drawnWhole(cut, blocks, i + 1)).length : 0, unseen = hidden + heads > 0 && !seenAll;
    const away = [...(hidden > 0 ? [`${hidden} ${hidden === 1 ? 'change' : 'changes'}`] : []), ...(heads > 0 ? [`${heads} vote ${heads === 1 ? 'weight' : 'weights'}`] : [])].join(' and ');
    /** Why what goes ahead cannot be pressed yet. */
    const holds = unseen ? (hidden > 0 ? 'Look at all the changes first' : 'Look at all the vote weights first') : fields?.waits ?? null;
    /** What is drawn of the block at `at`: all of it, part of it, or null when it is folded away. */
    const partOf = (at: number): readonly ApprovalTextPart[] | null | undefined => (cut ? cut.shown[at] ?? null : undefined);
    const drawnLines = (lines ?? []).map((line, i) => ({ line, i, parts: partOf(i + 1) })).filter((l) => l.parts !== null);
    const commandParts = partOf((lines?.length ?? 0) + 1);
    const noteShown = !compact || noteOpen || note !== '';
    /** Who reads the note: in the field, and on the button that opens it, before a word is written. */
    const noteFor = noteHint ?? (agentName ? `Note for ${agentName} (optional)` : 'Note (optional)');
    // Asked ONLY because the workspace isn't trusted, on a surface that can trust it: the way out is offered right here.
    const canTrust = approval.why === AUTONOMY_UNTRUSTED && onTrustWorkspace !== undefined;
    // The board's heading and meta, each only when the request reported the piece; the question itself always.
    const heading = approval.tool ? `${agentName ? `${agentName} asks` : 'asks'} to run ${approval.tool}` : null;
    /** The letter that presses this button: `approvalChoice` is what the keys ask too. */
    const letterOf = (id: string): string | null => (!keys ? null : approvalChoice(approval, 'allow') === id ? 'A' : approvalChoice(approval, 'deny') === id ? 'D' : null);
    const said = growsUp ? 'mb-2 text-xs' : 'mt-2 text-xs';
    // Pressed, and on its way: said, besides the button that turns (Tynn #1255). Refused: why, here, where the press was.
    const became = <>
        {answering !== null && answering !== '' ? <div data-approval-sending="" role="status" className={`${said} text-[var(--fg-3)]`}>Sending your answer</div> : null}
        {refusal ? <div data-approval-refusal="" role="alert" className={`${said} text-[var(--danger)]`}>{refusal}</div> : null}
    </>;
    const Beside = bounded ? CardFoot : Fragment;
    const meta = approval.toolCallId ? `tool_call ${approval.toolCallId.replace(/^toolu_/, '').slice(0, 4)} · 1 of 1 pending` : null;
    return (
        <div
            data-approval
            {...(flat ? { 'data-approval-flat': '' } : {})}
            className={flat ? `text-[13px]${bounded ? ' flex flex-col' : ''}` : 'm-3 rounded-lg border border-[var(--warning)]/40 bg-[var(--warning)]/5 p-3 text-[13px]'}
        >
            {heading ? (
                <div className="mb-1 flex items-center gap-2">
                    <span data-approval-heading="" className="text-[13px] font-semibold text-[var(--fg-1)]">{heading}</span>
                    {meta ? <span data-approval-meta="" className="font-mono text-[11px] text-[var(--fg-4)]">{meta}</span> : null}
                </div>
            ) : null}
            {/*
              * WHAT IS ASKED SCROLLS; THE ANSWER DOES NOT (Tynn #618; the owner, 2026-11-11): a long command pushed Allow and
              * Deny off the bottom of the card. The question and the command read whole inside a bounded height, and
              * everything after this block (why, the note, the options) stays in view.
              */}
            <div data-approval-body="" className={bounded ? '' : compact ? 'mb-2' : 'mb-2 max-h-[40vh] min-h-0 overflow-y-auto'}>
                <div className="flex items-start gap-2">
                    <Icon name="circle-help" size="sm" className="mt-0.5 shrink-0 text-[var(--warning)]" />
                    <span data-approval-question className="min-w-0 flex-1 whitespace-pre-wrap font-mono text-xs text-[var(--fg-1)] [overflow-wrap:anywhere]">
                        <ApprovalText text={approval.question} parts={partOf(0) ?? undefined} />
                    </span>
                </div>
                {drawnLines.length > 0 ? (
                    <div data-approval-lines="" className="mt-2 grid gap-1.5 text-xs leading-snug text-[var(--fg-2)] [overflow-wrap:anywhere]">
                        {/* A name with an alert's page opens it, as in the Deck's row (Tynn #1195): a line of its own, tall enough to press. */}
                        {drawnLines.map(({ line, i, parts }) => <p key={i}>{line.label && isAlertUrl(line.link) ? (
                            <Button variant="ghost" size="xs" href={line.link} target="_blank" rel="noreferrer" data-approval-link="" className="flex h-auto min-h-11 w-fit max-w-full items-center justify-start whitespace-normal p-0 text-left text-xs font-medium text-[var(--accent)] underline"><ApprovalText text={line.label} /></Button>
                        ) : line.label ? <b className="font-semibold text-[var(--fg-1)]"><ApprovalText text={line.label} />: </b> : null}<ApprovalText text={line.text} parts={parts ?? undefined} /></p>)}
                    </div>
                ) : null}
                {command ? commandParts === null ? null : (
                    <pre data-approval-command="" className="mt-2 whitespace-pre-wrap rounded-md bg-[var(--bg-2)] px-2.5 py-1.5 font-mono text-[11px] leading-[17px] text-[var(--fg-2)] [overflow-wrap:anywhere]"><ApprovalText text={command} parts={commandParts} /></pre>
                ) : approval.command ? (
                    <pre data-approval-command="" className="hidden">{approval.command}</pre>
                ) : null}
                {fields ? <RequestWeights fields={fields} may={mayWeigh} rows={rows} /> : null}
                {folded || folds ? (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                        <Button type="button" size="xs" icon={whole ? 'chevron-up' : 'chevron-down'} data-approval-show-all={whole ? 'less' : ''} onClick={() => onWhole?.(!whole)}>{whole ? 'Show less' : hidden > 0 ? `Show all ${changes.length} changes` : folded ? `Show all (${folded.size})` : `Show all ${people} vote weights`}</Button>
                        {away ? <span data-approval-unseen={unseen ? hidden + heads : undefined} className={unseen ? 'font-medium text-[var(--warning)]' : 'text-[var(--fg-3)]'}>{`${away} ${hidden + heads === 1 ? 'is' : 'are'} not shown${unseen ? ' yet' : ''}`}</span> : null}
                        {cut && cut.named.length > 0 ? (
                            <span data-approval-further="" className="text-[var(--fg-2)]">Further down: {cut.named.map(({ text, count }) => <span key={text} data-approval-named="" className="mr-1 rounded bg-[var(--warning)]/15 px-0.5 font-mono font-semibold text-[var(--warning)]">{count > 1 ? `${text} ×${count}` : text}</span>)}</span>
                        ) : null}
                    </div>
                ) : null}
            </div>
            <Beside>
            {/* Outside the box that scrolls, so it is in view whatever part of the command is. */}
            {(approval.command ?? approval.question).length > LONG_COMMAND ? <div data-approval-length="" className="mb-2 text-xs text-[var(--warning)]">This is {(approval.command ?? approval.question).length.toLocaleString('en-US')} characters long. Scroll to read all of it.</div> : null}
            {/* Asked although the agent is Autonomous (Tynn #439): why, in words, before the answer. */}
            {approval.why ? <div data-approval-why="" className="mb-2 text-xs text-[var(--fg-2)]">{approval.why}</div> : null}
            {canTrust && trust === 'trusted' ? (
                <div data-approval-trusted="" role="status" className="mb-2 text-xs text-[var(--success)]">
                    This workspace is trusted. Autonomous applies from {agentName ?? 'the agent'}’s next request; this one still needs your answer.
                </div>
            ) : canTrust && typeof trust === 'object' ? (
                <div data-approval-trust-failed="" role="alert" className="mb-2 flex flex-wrap items-center gap-2 text-xs text-[var(--danger)]">
                    <span>Couldn’t trust this workspace: {trust.failed}</span>
                    <Button size="xs" type="button" icon="rotate-ccw" data-action="approval-trust-retry" disabled={off} {...held} onClick={onTrust}>Retry</Button>
                </div>
            ) : canTrust ? (
                <div className="mb-2">
                    <Button size="xs" type="button" icon="shield-check" data-action="approval-trust-workspace" loading={trust === 'pending'} disabled={off || trust === 'pending'} {...held} onClick={onTrust}>Trust this workspace</Button>
                </div>
            ) : null}

            {growsUp ? became : null}
            {/* An optional note, sent with the answer — the agent is told "You rejected …: <note>" (item 16). */}
            {noNote || !noteShown ? null : <Input
                autoFocus={noteOpen && note === ''}
                data-approval-note=""
                value={note}
                onValueChange={onNote}
                size="sm"
                placeholder={noteFor}
                aria-label={noteHint ?? 'Note with your answer'}
                className="mb-2"
            />}
            <div data-approval-actions="" className="flex shrink-0 flex-wrap gap-2">
                {approval.options.filter((option) => !option.readFirst).map((option) => (isAlertUrl(option.link) ? (
                    // Opened on this device, never answered to the host (Tynn #1195).
                    <Button size="xs" labelClassName="contents" key={option.id} href={option.link} target="_blank" rel="noreferrer" data-approval-option={option.id} data-tone={option.tone} className={`h-auto min-h-11 rounded-md border px-2.5 py-1 text-xs ${TONE[option.tone]}`}>{option.label}</Button>
                ) : (
                    <Button size="xs" labelClassName="contents"
                        key={option.id}
                        type="button"
                        data-approval-option={option.id}
                        data-tone={option.tone}
                        // Once an answer is in flight the buttons stop accepting a second press.
                        // The provider is blocked on a single promise; a second answer resolves
                        // nothing and the second press would look ignored.
                        disabled={answering !== null || off || (holds !== null && option.tone === 'ok')}
                        title={option.tone === 'ok' ? holds ?? undefined : undefined}
                        {...held}
                        loading={answering === option.id}
                        onClick={() => onAnswer(option.id, note)}
                        // What turns stands in the label's place, not beside it: the button stays as wide, and none beside it moves (Tynn #1332).
                        className={`relative rounded-md border px-2.5 py-1 text-xs disabled:opacity-50 [&>.animate-spin]:absolute ${TONE[option.tone]}`}
                    >
                        <span className={answering === option.id ? 'opacity-0' : undefined}>{option.label}</span>
                        {letterOf(option.id) ? <span data-key-hint={letterOf(option.id)} className={`ml-1.5 rounded-sm border border-current/30 px-1 font-mono text-[10px] ${answering === option.id ? 'opacity-0' : 'opacity-70'}`}>{letterOf(option.id)}</span> : null}
                    </Button>
                )))}
                {read}
                {noNote || noteShown || !onOpenNote ? null : <Button size="xs" type="button" variant="ghost" icon="pencil" data-approval-note-open="" title={noteFor} disabled={answering !== null} onClick={onOpenNote} className="text-xs">Add a note</Button>}
            </div>
            {growsUp ? null : became}
            </Beside>
        </div>
    );
}

/**
 * The MARKER, for everywhere the approval is not actionable.
 *
 * It says a decision is parked and where to make it. A surface that showed nothing would leave
 * someone reading a stream that has silently stopped, which is the worst version of this: the
 * agent looks idle and is in fact waiting on them.
 *
 * `item`: the request's Deck id. One that waits behind "+N more" has no notice to answer it in yet: the marker says so, and
 * shows it on a press (Tynn #1342).
 */
export function ApprovalMarker({ where, item }: { where: string; item?: string | undefined }) {
    const looking = useOnlyLook() !== null;
    const waiting = useContext(ApprovalsBehindContext);
    const behind = !looking && item !== undefined && waiting?.ids.has(item) ? waiting : null;
    return (
        <div data-approval-marker className="m-3 flex items-center gap-2 rounded-md border border-[var(--border-1)] px-3 py-1.5 text-xs text-[var(--warning)]">
            <Icon name="circle-help" size="xs" className="shrink-0" />
            {looking ? 'This agent is waiting on a decision.' : behind ? (
                <>
                    <span className="min-w-0 flex-1">{`This agent is waiting on a decision. It is behind “+${behind.more} more” at the bottom left.`}</span>
                    <Button type="button" size="xs" data-action="approval-show" onClick={() => behind.show(item)} className="shrink-0">Show it</Button>
                </>
            ) : `This agent is waiting on a decision — answer it in ${where}.`}
        </div>
    );
}
