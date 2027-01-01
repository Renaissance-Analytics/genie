import { Badge, Button, Callout, Card, Icon, Skeleton, Tabs } from '@particle-academy/react-fancy';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { COMPLIANCE_DROP_OPTION, COMPLIANCE_IGNORE_OPTION, COMPLIANCE_UNTRACK_OPTION, COMPLIANCE_WRITE_OPTION } from '../../core/compliance/consent.js';
import { helpFor, PROFILE_PATH, type YesNo } from '../../core/compliance/profile.js';
import type { AnsweredQuestion, ObligationStanding, RuledOut } from '../../core/compliance/scope.js';
import type { DeckItem } from '../../core/deck.js';
import type { Obligation, ObligationNature } from '../../core/compliance/types.js';
import { complianceView, mendWords, nextQuestion, type AskedQuestion, type ComplianceBridge, type LeftOutGroup, type RecordReply } from '../../core/compliance-view.js';
import { ComplianceFindingsTab, ComplianceGuidesTab, ComplianceRunsTab } from './ComplianceReviews.js';
import { AskWhy } from './ComplianceHelp.js';
import { Actions, Failed, MUTED, ReadAgainButton, Reading, ROW, STALE, thumb, WHO, WHO_ICON } from './compliance-parts.js';
import type { WaitingAnswered } from '../deck-answer.js';
import { useOnPage } from '../on-page.js';
import { useCompliance, type Answering, type Compliance, type Unsaved } from '../use-compliance.js';

/**
 * A WORKSPACE'S COMPLIANCE TAB (Tynn #518, #1290): what applies in that workspace, what does not and why, and what is still open, answered
 * right there; its reviews, what they found, and the guides are the other tabs in it (Tynn #520, ComplianceReviews.tsx). A client of the
 * host on every machine (use-compliance.ts): it reads no file and decides nothing.
 *
 * IT NEVER JUDGES. "Applies" is not "met", so nothing here is green or ticked, there is no score and no percentage, and no
 * word says that a workspace is in order. A workspace nobody answered for is asked one question, not shown a wall of them.
 *
 * WHAT GIT WOULD COMMIT WAITS HERE TOO (Tynn #519): the host's own Deck item, drawn where the person gave the answer. The host
 * does what they choose; nothing on this page asks them to edit a file.
 */
export interface ComplianceBodyProps {
    readonly bridge: ComplianceBridge | undefined;
    readonly workspaceId: string;
    /** Why this window only reads; `null` = its person can answer. */
    readonly readOnly?: string | null | undefined;
    /** The phone: targets a thumb can hit. */
    readonly touch?: boolean | undefined;
    /** Opens a file of the workspace in Genie's Files. */
    readonly onOpenFile?: ((path: string, line?: number) => void) | undefined;
    /** The workspace's agent, and its chat with these words ready to send. */
    readonly ask?: { readonly name: string; readonly run: (text: string) => void } | undefined;
    /** This window's own way to its Settings, which are those of the machine it shows. Absent: it has none, or may change nothing there. */
    readonly onNavigate?: ((route: string) => void) | undefined;
    /** What waits for a person before it is saved here (compliance-view.ts `waitingHere`). */
    readonly waiting?: DeckItem | null | undefined;
    /** Answers it on the host, and says what became of that. Absent: this person may not (the host's owner decides). */
    readonly onAnswerWaiting?: ((item: DeckItem, optionId: string) => Promise<WaitingAnswered>) | undefined;
}

const NATURE: Readonly<Record<ObligationNature, string>> = { law: 'Law', contract: 'By contract', attestation: 'Report', certification: 'Certificate', voluntary: 'By choice' };
const BY_GUEST = `Answered by ${WHO.guest}`;
const WORD: Readonly<Record<YesNo, string>> = { yes: 'Yes', no: 'No' };
/** What every part of the page needs to offer an answer; `null` where nothing can be answered. */
interface Offer {
    readonly saving: Answering | null;
    readonly give: (what: Answering) => void;
    readonly touch: boolean;
    /** What this person's answers are written down as. */
    readonly you: 'person' | 'guest' | undefined;
}

/** The tab: what it is, and the page. It is the workspace's own, so there is nothing to pick. */
export function ComplianceTab(props: ComplianceBodyProps) {
    return (
        <div className="flex flex-col gap-4 px-7 py-5">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <h1 className="text-lg font-semibold tracking-tight">Compliance</h1>
                <p className="text-[13px] text-[var(--fg-3)]">What applies, what's open. Genie never certifies anything.</p>
            </div>
            <ComplianceBody {...props} />
        </div>
    );
}

/** What applies comes first, always. The guides are one click down, never what the page opens on. */
const TABS = [['workspace', 'This workspace'], ['runs', 'Runs'], ['findings', 'Findings'], ['guides', 'Guides']] as const;
type Tab = (typeof TABS)[number][0];

/** One workspace's, whole: another one starts from nothing, so no answer is ever drawn under the wrong name. */
export function ComplianceBody(props: ComplianceBodyProps) {
    return <Workspace key={props.workspaceId} {...props} />;
}

function Workspace({ bridge, workspaceId, readOnly = null, touch = false, onOpenFile, onNavigate, ask, waiting = null, onAnswerWaiting }: ComplianceBodyProps) {
    const [tab, setTab] = useState<Tab>('workspace');
    const host = useCompliance(bridge, workspaceId, tab === 'workspace');
    const asked = useWaiting(waiting, readOnly === null ? onAnswerWaiting : undefined, host, tab);
    const [report, setReport] = useState<string | null>(null);
    const go = (to: Tab): void => { if (to !== tab) asked.leave(); setTab(to); };
    const open = (id: string): void => { setReport(id); go('findings'); };
    const { reading } = host;
    const shared = { bridge, workspaceId, touch };
    return (
        <div {...(reading.state === 'ready' ? { 'data-compliance-ready': workspaceId } : {})} className="flex max-w-3xl flex-col gap-4">
            <Tabs activeTab={tab} onTabChange={(t) => go(t as Tab)} variant="underline">
                <Tabs.List className="overflow-x-auto border-[var(--border-1)] dark:border-[var(--border-1)]">
                    {TABS.map(([id, name]) => (
                        <Tabs.Tab key={id} value={id} data-compliance-tab={id} className={`shrink-0 whitespace-nowrap ${touch ? 'min-h-11 px-3' : 'px-3 py-1.5'} ${id === tab ? 'border-[var(--fg-1)] text-[var(--fg-1)] dark:border-[var(--fg-1)] dark:text-[var(--fg-1)]' : 'text-[var(--fg-3)] hover:text-[var(--fg-1)] dark:text-[var(--fg-3)]'}`}>{name}</Tabs.Tab>
                    ))}
                </Tabs.List>
            </Tabs>
            {/* What waits for a person is above every tab: a report waits as an answer does. */}
            <Waits waiting={waiting} asked={asked} unsaved={host.unsaved} touch={touch} />
            {tab === 'workspace' ? (
                reading.state === 'reading' ? <Reading />
                : reading.state === 'failed' ? <Failed data-compliance-failed="" reason={reading.reason} onAgain={host.readAgain} touch={touch} />
                : (
                    <div data-compliance-panel="workspace" role="tabpanel" className="flex flex-col gap-4">
                        {host.unsaved && !(host.unsaved.held && asked.item) ? <NotSaved what={host.unsaved} host={host} touch={touch} /> : null}
                        {reading.scope.profile.state === 'not_known' ? <NotKnown reason={reading.scope.profile.reason} host={host} touch={touch} onOpenFile={onOpenFile} ask={readOnly === null ? ask : undefined} /> : <Scoped host={host} scope={reading.scope} readOnly={readOnly} touch={touch} />}
                    </div>
                )
            ) : tab === 'runs' ? <ComplianceRunsTab {...shared} after={asked.after} readOnly={readOnly !== null} onReport={open} onNavigate={onNavigate} />
            : tab === 'findings' ? <ComplianceFindingsTab {...shared} after={asked.after} asked={report} onReport={setReport} onRuns={() => go('runs')} onOpenFile={onOpenFile} />
            : <ComplianceGuidesTab {...shared} />}
        </div>
    );
}

function Scoped({ host, scope, readOnly, touch }: { host: Compliance; scope: Extract<Compliance['reading'], { state: 'ready' }>['scope']; readOnly: string | null; touch: boolean }) {
    const [skipped, setSkipped] = useState<ReadonlySet<string>>(() => new Set());
    const view = complianceView(scope);
    const profile = scope.profile.state === 'known' ? scope.profile : null;
    const given = new Map<string, AnsweredQuestion>(profile?.answers.map((a) => [a.question_id, a] as const) ?? []);
    const offer: Offer | null = readOnly === null ? { saving: host.saving, give: host.answer, touch, you: host.reading.state === 'ready' ? host.reading.you : undefined } : null;
    const next = offer ? nextQuestion(view.questions, skipped) : null;
    const decides = new Map(view.questions.map((q) => [q.id, q.about] as const));
    const standing = (list: readonly ObligationStanding[]) => list.map((o) => <OneObligation key={o.id} standing={o} given={given} offer={offer} decides={decides} record={host.record} touch={touch} />);
    return (
        <>
            {readOnly !== null ? (
                <p data-compliance-read-only="" className="flex items-center gap-2 text-[13px] text-[var(--fg-2)]">
                    <Icon name="eye" size="sm" />{`${readOnly}${view.answered === 0 ? ' Nobody has answered the questions here yet.' : ''}`}
                </p>
            ) : null}
            {offer && next ? (
                <Next question={next} offer={offer} record={host.record} answered={view.answered} left={view.questions.length}
                    onSkip={view.questions.length > 1 ? () => setSkipped((now) => (view.questions.some((q) => q.id !== next.id && !now.has(q.id)) ? new Set([...now, next.id]) : new Set([next.id]))) : undefined} />
            ) : null}
            <Group id="applies" icon="circle-dot" name="Applies" count={view.applies.length} starts="open">{standing(view.applies)}</Group>
            <Group id="does_not_apply" icon="circle-slash" name="Doesn't apply" count={view.doesNotApply.length} starts="open">{standing(view.doesNotApply)}</Group>
            {/* Before the first answer this is only the list of questions, and says how many there are: nothing to be behind on. */}
            <Group id="unresolved" icon="circle-help" name={view.answered === 0 ? 'All questions' : 'Unresolved'} count={view.answered === 0 ? view.questions.length : view.unresolved.length} starts="closed">{standing(view.unresolved)}</Group>
            <Group id="left_out" icon="eye-off" name="Left out" count={scope.left_out.length} starts="closed">{view.leftOut.map((g) => <LeftOut key={g.work[0]!.id} group={g} />)}</Group>
            {profile && profile.not_asked.length > 0 ? (
                <p data-compliance-not-asked="" className={MUTED}>{`${profile.not_asked.length} ${profile.not_asked.length === 1 ? 'answer is' : 'answers are'} to a question this Genie does not ask. Kept as it is.`}</p>
            ) : null}
            <p className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${MUTED}`}>
                {view.checked ? (
                    <span data-compliance-checked="" className="flex items-center gap-1.5"><Icon name="clock" size="xs" />{`Content checked ${view.checked.from === view.checked.to ? view.checked.to : `${view.checked.from} to ${view.checked.to}`}`}</span>
                ) : null}
                {view.outOfDate > 0 ? <span data-compliance-stale="" className="text-[var(--warning-text)]">{`${view.outOfDate} may be out of date`}</span> : null}
            </p>
        </>
    );
}

/** The one question to answer now. */
function Next({ question, offer, record, answered, left, onSkip }: { question: AskedQuestion; offer: Offer; record: Compliance['record']; answered: number; left: number; onSkip?: (() => void) | undefined }) {
    const saving = offer.saving !== null;
    return (
        <Card data-compliance-next={question.id} aria-busy={saving}>
            <div className="flex flex-col gap-3">
                <p className={MUTED}>{answered === 0 ? 'Answer what you know. Genie shows what concerns this workspace.' : `${answered} answered, ${left} open`}</p>
                <div aria-live="polite" className="flex flex-col gap-1">
                    <h2 className="text-[15px] font-medium leading-snug">{question.ask}</h2>
                    <p className={MUTED}>{`Decides ${question.about.map((o) => o.title).join(', ')}`}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <YesOrNo question={question} offer={offer} large />
                    {/* In the row of Yes and No: what it opens stands above or below that row, never over it. Another question is another ?. */}
                    <AskWhy key={question.id} id={question.id} ask={question.ask} about={question.about} record={record} touch={offer.touch} />
                    {onSkip ? <Button size={offer.touch ? 'md' : 'sm'} variant="ghost" type="button" data-action="skip-question" disabled={saving} onClick={onSkip} className={thumb(offer.touch)}>Skip</Button> : null}
                </div>
            </div>
        </Card>
    );
}

function YesOrNo({ question, offer, large = false }: { question: { readonly id: string; readonly ask: string }; offer: Offer; large?: boolean }) {
    const { saving } = offer;
    return (
        <>
            {(['yes', 'no'] as const).map((answer) => (
                <Button
                    key={answer}
                    size={offer.touch ? 'md' : large ? 'sm' : 'xs'}
                    type="button"
                    data-answer={answer}
                    aria-label={`${WORD[answer]}: ${question.ask}`}
                    disabled={saving !== null}
                    loading={saving?.question.id === question.id && saving.answer === answer}
                    // The next question takes this one's place: the second click of a double click is not its answer.
                    onClick={(e: MouseEvent) => { if (e.detail <= 1) offer.give({ question: { id: question.id, ask: question.ask }, answer }); }}
                    className={`${large ? 'min-w-20' : 'min-w-12'} ${thumb(offer.touch)}`}
                >
                    {WORD[answer]}
                </Button>
            ))}
        </>
    );
}

function Group({ id, icon, name, count, starts, children }: { id: string; icon: string; name: string; count: number; starts: 'open' | 'closed'; children: ReactNode }) {
    const [open, setOpen] = useState(starts === 'open');
    if (count === 0) return null;
    return (
        <section data-compliance-group={id} className="flex flex-col gap-2">
            <h2>
                <Button size="sm" variant="ghost" labelClassName="contents" type="button" data-action="toggle-group" aria-expanded={open} onClick={() => setOpen(!open)} className={`${ROW} text-sm font-semibold`}>
                    <Icon name={open ? 'chevron-down' : 'chevron-right'} size="xs" className="shrink-0 text-[var(--fg-3)]" />
                    <Icon name={icon} size="sm" className="shrink-0 text-[var(--fg-2)]" />
                    <span>{name}</span>
                    <Badge size="sm" variant="soft" color="zinc">{String(count)}</Badge>
                </Button>
            </h2>
            {open ? <div className="flex flex-col gap-2">{children}</div> : null}
        </section>
    );
}

function OneObligation({ standing: o, given, offer, decides, record, touch }: { standing: ObligationStanding; decides: ReadonlyMap<string, AskedQuestion['about']>; given: ReadonlyMap<string, AnsweredQuestion>; offer: Offer | null; record: Compliance['record']; touch: boolean }) {
    const [open, setOpen] = useState(false);
    const about = [{ id: o.id, title: o.title }];
    const answered = o.standing !== 'unresolved';
    const stale = o.may_be_out_of_date ? <span className="ml-auto flex shrink-0 items-center gap-1 text-xs text-[var(--warning-text)]"><Icon name="clock" size="xs" />{STALE}</span> : null;
    return (
        <Card data-obligation={o.id} data-standing={o.standing} padding="sm">
            <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                    <Button size="sm" variant="ghost" labelClassName="contents" type="button" data-action="toggle-obligation" aria-expanded={open} onClick={() => setOpen(!open)} className={`${ROW} ${answered ? 'w-auto min-w-0' : ''}`}>
                        <Icon name={open ? 'chevron-down' : 'chevron-right'} size="xs" className="shrink-0 text-[var(--fg-3)]" />
                        <span className="min-w-0 text-sm font-medium">{o.title}</span>
                        <span data-nature={o.nature} className="shrink-0 whitespace-nowrap"><Badge size="sm" variant="outline" color="zinc">{NATURE[o.nature]}</Badge></span>
                        {!answered ? stale : null}
                    </Button>
                    {/* An open one has its ? beside its question. */}
                    {answered ? <AskWhy id={o.id} about={about} record={record} touch={touch} /> : null}
                    {answered ? stale : null}
                </div>
                {/* Opened, each answer is below with its buttons. */}
                {o.because.length > 0 ? <Because because={o.because} offer={open ? null : offer} /> : null}
                {o.open.map((q) => (
                    <div key={q.question_id} data-open-question={q.question_id} className="flex flex-wrap items-center gap-2 pl-6">
                        <p className="min-w-60 flex-1 text-[13px] text-[var(--fg-2)]">{q.ask}</p>
                        <span className="flex items-center gap-2">
                            {offer ? <YesOrNo question={{ id: q.question_id, ask: q.ask }} offer={offer} /> : null}
                            <AskWhy id={q.question_id} ask={q.ask} about={decides.get(q.question_id) ?? about} record={record} touch={touch} />
                        </span>
                    </div>
                ))}
                {open ? <Details id={o.id} given={given} offer={offer} record={record} /> : null}
            </div>
        </Card>
    );
}

/** Each reason once; beside it, whether a guest gave the answer behind it (Tynn #1198). */
function Because({ because, offer = null }: { because: readonly RuledOut[]; offer?: Offer | null }) {
    return <>{[...new Set(because.map((b) => b.no_means))].map((why) => {
        const guests = [...new Map(because.filter((b) => b.no_means === why && b.answered_by === 'guest').map((b) => [b.question_id, b] as const)).values()];
        return (
            <div key={why} className="flex flex-wrap items-center gap-2 pl-6 text-[13px] text-[var(--fg-2)]">
                <p className={guests.length > 0 ? 'min-w-60 flex-1' : ''}>
                    {why}
                    {guests.length > 0 ? <span role="img" aria-label={BY_GUEST} title={BY_GUEST} className="ml-1.5 inline-flex align-middle text-[var(--fg-3)]"><Icon name="user-plus" size="xs" /></span> : null}
                </p>
                {guests.map((g) => <ConfirmOrChange key={g.question_id} question={{ id: g.question_id, ask: g.ask }} answer="no" offer={offer} />)}
            </div>
        );
    })}</>;
}

/** For the owner, beside a guest's answer: one click makes it theirs, or gives the other one. */
function ConfirmOrChange({ question, answer, offer }: { question: { readonly id: string; readonly ask: string }; answer: YesNo; offer: Offer | null }) {
    if (offer?.you !== 'person') return null;
    const { saving, touch, give } = offer;
    const other: YesNo = answer === 'yes' ? 'no' : 'yes';
    const button = (gives: YesNo, action: string, label: string, said: string) => (
        <Button size={touch ? 'md' : 'xs'} type="button" data-action={action} aria-label={`${said}: ${question.ask}`} disabled={saving !== null} loading={saving?.question.id === question.id && saving.answer === gives}
            onClick={(e: MouseEvent) => { if (e.detail <= 1) give({ question, answer: gives }); }} className={thumb(touch)}>{label}</Button>
    );
    return (
        <span className="flex gap-2">
            {button(answer, 'confirm-answer', 'Confirm', `Confirm ${WORD[answer]}`)}
            {button(other, 'change-answer', `Change to ${WORD[other]}`, `Change to ${WORD[other]}`)}
        </span>
    );
}

/** Behind a row: what it is, and the answers it stands on. */
function Details({ id, given, offer, record }: { id: string; given: ReadonlyMap<string, AnsweredQuestion>; offer: Offer | null; record: Compliance['record'] }) {
    const [read, setRead] = useState<RecordReply | null>(null);
    useEffect(() => {
        let live = true;
        void record(id).then((r) => { if (live) setRead(r); });
        return () => { live = false; };
    }, [id, record]);
    if (read === null) return <div className="pl-6"><Skeleton shape="text" width="60%" /></div>;
    if (!read.ok) return <p role="alert" className="pl-6 text-[13px] text-[var(--danger)]">{read.reason}</p>;
    const o = read.record as Obligation;
    const answers = o.questions.flatMap((q) => given.get(q.id) ?? []);
    return (
        <div data-compliance-details="" className="flex flex-col gap-3 pl-6 text-[13px]">
            <p>{o.summary}</p>
            {answers.map((a) => {
                const busy = offer?.saving ?? null;
                return (
                    <div key={a.question_id} data-given={a.question_id} className="flex flex-wrap items-center gap-2 rounded-md bg-[var(--bg-2)] px-3 py-2">
                        <div className="min-w-60 flex-1">
                            <p className="text-[var(--fg-2)]">{a.ask}</p>
                            <p className="flex items-center gap-1.5">
                                <span className="font-medium">{WORD[a.answer]}</span>
                                <Icon name={WHO_ICON[a.by]} size="xs" className="text-[var(--fg-3)]" />
                                <span className={MUTED}>{`${a.by === 'guest' ? BY_GUEST : WHO[a.by]}, ${a.on}`}</span>
                            </p>
                            {a.seen_in ? <p data-seen-in="" className={`flex items-start gap-1.5 break-all ${MUTED}`}><Icon name="file-text" size="xs" className="mt-0.5 shrink-0" />{a.seen_in.join(', ')}</p> : null}
                        </div>
                        {a.by === 'guest' ? <ConfirmOrChange question={{ id: a.question_id, ask: a.ask }} answer={a.answer} offer={offer} /> : null}
                        {/* The host refuses a guest who takes back what a person answered. */}
                        {offer && !(offer.you === 'guest' && a.by === 'person') ? (
                            <Button size={offer.touch ? 'md' : 'xs'} type="button" icon="rotate-ccw" data-action="take-back" aria-label={`Take back: ${a.ask}`} disabled={busy !== null} loading={busy?.question.id === a.question_id && busy.answer === null}
                                onClick={() => offer.give({ question: { id: a.question_id, ask: a.ask }, answer: null })} className={thumb(offer.touch)}>Take back</Button>
                        ) : null}
                    </div>
                );
            })}
            <p className={MUTED}>{`Checked ${read.as_of}${read.may_be_out_of_date ? `. ${STALE}.` : ''}`}</p>
        </div>
    );
}

function LeftOut({ group }: { group: LeftOutGroup }) {
    return (
        <Card padding="sm">
            <div className="flex flex-col gap-2">
                <p className="pl-6 text-sm font-medium">{group.titles.join(', ')}</p>
                <Because because={group.because} />
                <ul className="flex flex-col gap-0.5 pl-6 text-[13px] text-[var(--fg-3)]">
                    {group.work.map((w) => <li key={w.id} data-left-out={w.id}>{w.title}</li>)}
                </ul>
            </div>
        </Card>
    );
}

/** The file is there and cannot be read: what applies is not known, so nothing is listed as if it were. */
function NotKnown({ reason, host, touch, onOpenFile, ask }: { reason: string; host: Compliance; touch: boolean } & Pick<ComplianceBodyProps, 'onOpenFile' | 'ask'>) {
    const help = helpFor(reason);
    const size = touch ? 'md' : 'xs';
    return (
        <Callout color="amber" icon={<Icon name="triangle-alert" size="sm" />} role="status" data-compliance-not-known="">
            <p className="font-medium">The answers here cannot be read</p>
            <p className="text-[13px]">{reason}</p>
            {help === 'conflict' ? <p className="text-[13px]">Usually that is a merge conflict: two sets of answers in one file.</p> : null}
            <p className="text-[13px]">Genie left the file as it is: <span className="break-all font-mono">{PROFILE_PATH}</span></p>
            <Actions>
                {ask && help !== 'none' ? <Button size={size} type="button" icon="bot" data-action="ask-agent" title="Puts the request in its chat. You send it." onClick={() => ask.run(mendWords(reason))} className={thumb(touch)}>{`Ask ${ask.name}`}</Button> : null}
                {onOpenFile && help !== 'none' ? <Button size={size} type="button" icon="file-text" data-action="open-file" onClick={() => onOpenFile(PROFILE_PATH)} className={thumb(touch)}>Open the file</Button> : null}
                <ReadAgainButton onClick={host.readAgain} touch={touch} />
            </Actions>
        </Callout>
    );
}

interface Asked {
    /** What waits, until the host did what was chosen. */
    readonly item: DeckItem | null;
    /** Absent: this person may not choose. */
    readonly give: ((optionId: string) => void) | undefined;
    readonly busy: string | null;
    readonly failed: { readonly itemId: string; readonly optionId: string; readonly why: string } | null;
    /** What became of the last choice, in the part of the page it was made in, until the person opens another part. */
    readonly done: Settled | null;
    /** The same, also while something else waits: what holds is read again for it. */
    readonly after: Settled | null;
    readonly putAway: () => void;
    /** The person opens another part of the page. */
    readonly leave: () => void;
}

/** `carriedOut`: the host did it for this press. If not, the item was answered already; `retried`: maybe by this page's own first try. */
interface Settled {
    readonly itemId: string;
    readonly optionId: string;
    readonly carriedOut: boolean;
    readonly retried: boolean;
    /** The folder its item said would be taken out of git. */
    readonly takesOut: string | undefined;
    /** The part of the page it was chosen in. */
    readonly part: Tab;
}

/** The person's choice, from the press until the host did it or said why not. */
function useWaiting(item: DeckItem | null, onAnswer: ComplianceBodyProps['onAnswerWaiting'], host: Compliance, part: Tab): Asked {
    const [busy, setBusy] = useState<string | null>(null);
    const [failed, setFailed] = useState<Asked['failed']>(null);
    const [done, setDone] = useState<Settled | null>(null);
    /** Said, and left behind. */
    const [heard, setHeard] = useState<Settled | null>(null);
    const live = useRef(true);
    useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
    const { settled, saving } = host;
    // Gone from the host's Deck: chosen here or on the Dashboard, on any machine. The host says so once it is written.
    const had = useRef<string | null>(null);
    const id = item?.id ?? null;
    useEffect(() => {
        const last = had.current;
        had.current = id;
        if (last === null || id !== null) return;
        // It waited on after that failure, as another item, and is answered now.
        setFailed((now) => (now !== null && now.itemId !== last ? null : now));
        settled();
    }, [id, settled]);
    // Another item took its place: what became of the old one is not said of it.
    useEffect(() => { if (id !== null) setDone((now) => (now !== null && now.itemId !== id ? null : now)); }, [id, done]);
    // The next answer is the next thing to say something about.
    useEffect(() => { if (saving !== null) { setDone(null); setFailed(null); } }, [saving]);
    const give = item === null || !onAnswer ? undefined : (optionId: string): void => {
        if (busy !== null) return;
        const retried = failed?.itemId === item.id;
        setBusy(optionId);
        setFailed(null);
        setDone(null);
        void onAnswer(item, optionId).then((got) => {
            if (!live.current) return;
            setBusy(null);
            if (got.state === 'failed') { setFailed({ itemId: item.id, optionId, why: got.why }); return; }
            setDone({ itemId: item.id, optionId, carriedOut: got.state === 'done', retried, takesOut: item.takesOut, part });
            settled();
        });
    };
    // Answered, and the host's word that it is gone is on its way.
    const shown = done !== null && done.itemId === id ? null : item;
    return { item: shown, give, busy, failed, done: shown === null && failed === null && done !== heard && done?.part === part ? done : null, after: done, putAway: () => { setFailed(null); setDone(null); }, leave: () => { if (done?.part === part) setHeard(done); } };
}

const OPTION_ICON: Readonly<Record<string, string>> = { [COMPLIANCE_IGNORE_OPTION]: 'eye-off', [COMPLIANCE_UNTRACK_OPTION]: 'git-branch', [COMPLIANCE_WRITE_OPTION]: 'git-commit-horizontal', [COMPLIANCE_DROP_OPTION]: 'x' };
const takenOut = (folder: string): string => `Saved. Git leaves out all of ${folder}. The files stay on this machine; the next commit is yours to make, pulling it deletes them from other people's copies, and earlier commits still have them.`;
const DONE: Readonly<Record<string, string>> = {
    [COMPLIANCE_IGNORE_OPTION]: 'Saved. Git leaves these files out.',
    [COMPLIANCE_WRITE_OPTION]: 'Saved. Git will commit these files.',
    [COMPLIANCE_DROP_OPTION]: 'Nothing was saved.',
};
/** For an item that waited no longer. Which way it was answered is not known here, so it is not said. */
const ELSEWHERE = 'This was already answered somewhere else, so your choice changed nothing. The page shows what holds now.';
const ALREADY = 'This was already answered. The page shows what holds now.';

/** The host's warning, in its words and with its options. */
function Waits({ waiting, asked, unsaved, touch }: { waiting: DeckItem | null; asked: Asked; unsaved: Unsaved | null; touch: boolean }) {
    // From the first look to what became of it, and no card has it meanwhile.
    useOnPage(waiting === null ? [] : [waiting]);
    const { item, give, busy, failed, done } = asked;
    const size = touch ? 'md' : 'xs';
    if (item === null) {
        if (failed !== null) {
            return (
                <Callout color="amber" icon={<Icon name="circle-alert" size="sm" />} role="alert" data-waiting-failed="">
                    <p className="font-medium">Not saved</p>
                    <p className="text-[13px]">{failed.why}</p>
                    <Actions><Button size={size} variant="ghost" type="button" data-action="put-away-waiting" onClick={asked.putAway} className={thumb(touch)}>OK</Button></Actions>
                </Callout>
            );
        }
        if (done === null) return null;
        return (
            <p role="status" {...(done.carriedOut ? { 'data-compliance-settled': done.optionId } : { 'data-compliance-elsewhere': '' })} className="flex items-center gap-2 text-[13px] text-[var(--fg-2)]">
                <Icon name="info" size="sm" /><span>{done.carriedOut ? (done.optionId === COMPLIANCE_UNTRACK_OPTION ? takenOut(done.takesOut ?? 'the folder') : DONE[done.optionId] ?? 'Done.') : done.retried ? ALREADY : ELSEWHERE}</span>
            </p>
        );
    }
    // The host's item starts with why the last answer did not do it. That is said once, in its own line.
    const why = failed !== null && item.why?.startsWith(failed.why) ? item.why.slice(failed.why.length).trim() : item.why;
    const options = item.answer.kind === 'inline' ? item.answer.options : [];
    // What would do more than was said is agreed to anew, in its own words.
    const again = failed !== null && item.asksAnew !== failed.optionId ? failed.optionId : null;
    return (
        <div className="sticky top-0 z-10 rounded-lg bg-[var(--bg-0)]">
            <Callout color="amber" icon={<Icon name="pause" size="sm" />} role="alert" data-compliance-waiting={item.id} aria-busy={busy !== null}>
                <p className="font-medium">{item.title}</p>
                {unsaved?.held ? <p className="text-[13px]">{`${unsaved.question.ask} ${unsaved.answer === null ? 'Taken back' : WORD[unsaved.answer]}.`}</p> : null}
                {failed !== null ? <p data-waiting-failed="" className="text-[13px] text-[var(--danger)]">{failed.why}</p> : null}
                {give ? (
                    <>
                        <p className="text-[13px]">{why}</p>
                        <Actions>
                            {options.map((o) => (
                                <Button key={o.id} size={size} type="button" icon={again === o.id ? 'refresh-cw' : OPTION_ICON[o.id] ?? 'circle-help'} data-waiting-option={o.id} aria-label={again === o.id ? `Retry: ${o.label}` : undefined}
                                    disabled={busy !== null} loading={busy === o.id} aria-busy={busy === o.id} onClick={() => give(o.id)} className={thumb(touch)}>{again === o.id ? 'Retry' : o.label}</Button>
                            ))}
                        </Actions>
                    </>
                ) : <p className="text-[13px]">Not saved yet. The owner of this Genie chooses what happens.</p>}
            </Callout>
        </div>
    );
}

/** An answer the host did not save, kept in view above the list. Held, it is in {@link Waits} once the host's item is here. */
function NotSaved({ what, host, touch }: { what: Unsaved; host: Compliance; touch: boolean }) {
    const { question, answer } = what;
    const busy = host.saving !== null;
    return (
        <div className="sticky top-0 z-10 rounded-lg bg-[var(--bg-0)]">
            <Callout color="amber" icon={<Icon name={what.held ? 'pause' : 'circle-alert'} size="sm" />} role="alert" data-compliance-unsaved={what.held ?? 'refused'}>
                <p className="font-medium">{what.held ? 'Not saved yet' : 'Not saved'}</p>
                <p className="text-[13px]">{`${question.ask} ${answer === null ? 'Taken back' : WORD[answer]}.`}</p>
                <p className="text-[13px]">{what.reason}</p>
                {what.held ? <p className="text-[13px]">It keeps waiting when you hide this.</p> : null}
                <Actions>
                    <Button size={touch ? 'md' : 'xs'} type="button" icon="refresh-cw" data-action="try-again" disabled={busy} loading={busy && host.saving?.question.id === question.id} onClick={() => host.answer({ question, answer })} className={thumb(touch)}>Try again</Button>
                    <Button size={touch ? 'md' : 'xs'} variant="ghost" type="button" data-action="put-away" disabled={busy} onClick={host.putAway} className={thumb(touch)}>{what.held ? 'Hide' : 'Not now'}</Button>
                </Actions>
            </Callout>
        </div>
    );
}
