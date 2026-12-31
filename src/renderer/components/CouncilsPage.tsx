import { Badge, Button, Icon, Input, Select, Textarea } from '@particle-academy/react-fancy';
import { useEffect, useRef, useState } from 'react';
import {
    ASKS_LOOK, NEW_COUNCIL, PRESET_LOOK, STATE_LOOK, barParts, councilRoute, councilSettingsRoute, isOpen, missingIn, needsReason, notYet, openCount, ruleLines, rulesFor, subjectsOf, toAcknowledge,
    type Bar, type CouncilAction, type CouncilAnswer, type CouncilCard, type CouncilDecision, type CouncilsView, type MemberFace, type NewCouncil, type ProposalRow, type ProposalView, type VoteRow,
} from '../../core/council-page.js';
import { isCouncilChange, notOnPage } from '../../core/council-deck.js';
import { SETTINGS } from '../../core/council-settings.js';
import type { Asks, Impact } from '../../core/council/types.js';
import type { DeckItem } from '../../core/deck.js';
import { sentKey, type RefusedAnswer } from '../../core/sent-answers.js';
import type { CouncilsBridge } from '../bridge.js';
import { useOnPage } from '../on-page.js';
import { Acts, LookOff, OnlyLookLine, useOnlyLook } from '../only-look.js';
import { useCouncils, type CouncilsState } from '../use-councils.js';
import { CouncilChangeCard } from './CouncilChangeCard.js';
import { CouncilMembers, refusedInRow } from './CouncilMembers.js';
import { CouncilSettingsPage } from './CouncilSettings.js';
import { Choice, LABEL, Logo, Name, ON, PANEL, Said, TONE } from './council-parts.js';

/**
 * THE COUNCILS PAGE (Tynn #867, spec §7): the councils, one of them, and one of its proposals. A client of the host: what
 * may be done is what the host offers in `can`, and what is sent back is what was on screen.
 *
 * WHAT AN AGENT WROTE is drawn as plain text under its name, never as Markdown: no link, button or heading of its making.
 */
export interface CouncilsPageProps {
    readonly state: CouncilsState;
    /** From the address: a council's slug, and one of its proposals. */
    readonly council: string | null;
    readonly proposal: string | null;
    readonly onNavigate: (route: string) => void;
    /** Opens this agent's chat with the ask for a council in its box; absent: this client cannot. */
    readonly onAsk?: ((agentId: string) => void) | undefined;
    /** What waits for the person about what is open here (council-deck.ts), and the answer to it: it is no card while it is. */
    readonly waiting?: readonly DeckItem[] | undefined;
    readonly onAnswerWaiting?: ((item: DeckItem, optionId: string, note?: string) => void) | undefined;
    /** The last answer the host refused: said where it was pressed. */
    readonly refusedAnswer?: RefusedAnswer | null | undefined;
    /** On a phone the page is the whole screen: its Back leaves it, and each control is a thumb's. */
    readonly onLeave?: (() => void) | undefined;
}

/** The page over a host, wherever it is drawn. */
export function CouncilsSurface({ bridge, ...page }: Omit<CouncilsPageProps, 'state'> & { readonly bridge: CouncilsBridge | undefined }) {
    return <CouncilsPage {...page} state={useCouncils(bridge, page.council, page.proposal === SETTINGS ? null : page.proposal, page.proposal === SETTINGS)} />;
}

const TOUCH = '[&_button]:min-h-11 [&_input]:text-[16px] [&_textarea]:text-[16px]';
const when = (at: string): string => new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Said at the top, and brought there: what was pressed can be at the end of a long page. */
function Refused({ why }: { why: string }) {
    const at = useRef<HTMLDivElement>(null);
    useEffect(() => { at.current?.scrollIntoView?.({ block: 'nearest' }); }, [why]);
    return <div ref={at}><Said tone="bad" icon="triangle-alert" mark="refused">{why}</Said></div>;
}

export function CouncilsPage({ state, council: slug, proposal: ref, onNavigate, onAsk, waiting = [], onAnswerWaiting, refusedAnswer, onLeave }: CouncilsPageProps) {
    const [making, setMaking] = useState(false);
    const [asking, setAsking] = useState(false);
    const settings = ref === SETTINGS;
    const { view } = state;
    const looking = useOnlyLook() !== null;
    const council = view?.councils.find((c) => c.slug === slug) ?? null;
    const up = making ? () => { setMaking(false); state.forget(); } : ref !== null ? () => onNavigate(councilRoute(slug)) : slug !== null ? () => onNavigate(councilRoute()) : onLeave;
    const title = making ? 'New council' : council?.name ?? 'Councils';
    // Only with what it is about, as the host has it now: a page that could not read that has nothing to answer on.
    const asks = state.failed || !onAnswerWaiting || looking ? null : <Waiting items={waiting} refused={refusedAnswer} onAnswer={onAnswerWaiting} />;
    const mayMake = view !== null && view.stopped === null && view.cannot === null;
    return (
        <div data-surface="councils" className={`flex h-full min-h-0 flex-1 flex-col ${onLeave ? TOUCH : ''}`}>
            <div data-view-header="" className={`flex h-14 shrink-0 items-center gap-3 border-b border-[var(--border-1)] ${onLeave ? 'px-3' : 'pl-7 pr-5'}`}>
                {up ? <Button type="button" size="sm" variant="ghost" icon="arrow-left" data-councils-back="" aria-label="Back" title="Back" onClick={up} /> : null}
                <h1 className="min-w-0 truncate text-lg font-semibold tracking-tight">{title}</h1>
                {settings && !making ? <span className="shrink-0 text-sm text-[var(--fg-3)]">Settings</span> : ref !== null && !making ? <span className="shrink-0 font-mono text-xs text-[var(--fg-3)]">{ref}</span> : null}
                <span className="flex-1" />
                {!making && slug === null && mayMake && !looking && view.councils.length ? (
                    <>
                        {onAsk && view.agents.length ? <Button type="button" size="sm" variant="ghost" icon="message-square" data-council-ask="" aria-expanded={asking} title="Ask an agent for a council" aria-label="Ask an agent for a council" onClick={() => setAsking(!asking)}>{onLeave ? null : 'Ask an agent'}</Button> : null}
                        <Button type="button" size="sm" icon="plus" data-council-new="" onClick={() => setMaking(true)}>New council</Button>
                    </>
                ) : null}
                {!making && council && ref === null ? <Button type="button" size="sm" icon="settings" data-council-settings="" onClick={() => onNavigate(councilSettingsRoute(council.slug))}>Settings</Button> : null}
            </div>
            <div data-councils-scroll="" {...(onLeave ? { 'data-mobile-scroll': true } : {})} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                <div className={`mx-auto flex max-w-4xl flex-col gap-4 ${onLeave ? 'p-3 pb-[max(1rem,env(safe-area-inset-bottom))]' : 'p-6'}`}>
                    <OnlyLookLine />
                    {state.refused && !(ref === null && council !== null && refusedInRow(state, council.members)) ? <Refused why={state.refused} /> : null}
                    {state.said ? <Said tone="ok" icon="check" mark="done">{state.said}</Said> : null}
                    {state.failed ? <Said tone="bad" icon="triangle-alert" mark="failed" action={<Button type="button" size="xs" icon="rotate-ccw" onClick={state.again}>Try again</Button>}>{state.failed}</Said> : null}
                    {view === null ? (state.failed ? null : <Reading />)
                        : view.stopped !== null ? <Stopped why={view.stopped} state={state} may={view.cannot === null && !looking} />
                            : making && mayMake ? <LookOff><NewCouncilForm view={view} busy={state.busy === 'create'} onFit={state.fit} onMake={async (made) => {
                                const answer = await state.act({ kind: 'create', council: made });
                                // It is there though part of it failed: the page shows it, with what was said.
                                if (answer.council !== undefined) { setMaking(false); onNavigate(councilRoute(answer.council)); }
                            }} /></LookOff>
                                : slug === null ? <Cards view={view} asking={asking} onAsk={onAsk} onAsking={() => setAsking(!asking)} onOpen={(c) => onNavigate(councilRoute(c.slug))} onNew={() => setMaking(true)} />
                                    : council === null ? <Said tone="neutral" icon="vote" mark="gone">There is no such council here.</Said>
                                        : settings ? <LookOff><CouncilSettingsPage council={council} view={view} state={state} /></LookOff>
                                            : ref === null ? <>{asks}<One council={council} view={view} state={state} onNavigate={onNavigate} /></>
                                            : state.proposal === undefined ? (state.failed ? null : <Reading />)
                                                : state.proposal === null ? <Said tone="neutral" icon="vote" mark="gone">{`${council.name} has no proposal ${ref}.`}</Said>
                                                    : <>{asks}<Proposal key={ref} view={state.proposal} busy={state.busy} act={state.act} /></>}
                </div>
            </div>
        </div>
    );
}

/** What waits about what is drawn beside it: the page has it now, and no card does. */
function Waiting({ items, refused, onAnswer }: { items: readonly DeckItem[]; refused: RefusedAnswer | null | undefined; onAnswer: NonNullable<CouncilsPageProps['onAnswerWaiting']> }) {
    useOnPage(items);
    return <>{items.map((item) => (isCouncilChange(item.id) ? <CouncilChangeCard key={sentKey(item)} item={item} refused={refused} onAnswer={onAnswer} /> : <Waits key={item.id} item={item} onAnswer={onAnswer} />))}</>;
}

/** What waits here and has an answer the page itself has no button for. A press that did not go through comes back as another item. */
function Waits({ item, onAnswer }: { item: DeckItem; onAnswer: (item: DeckItem, optionId: string) => void }) {
    const [pressed, setPressed] = useState<string | null>(null);
    const options = notOnPage(item);
    if (!options.length) return null;
    return (
        <Said tone="warn" icon="hand" mark="waits" action={(
            <div className="flex shrink-0 gap-2">
                {options.map((o) => <Button key={o.id} type="button" size="xs" data-council-answer={o.id} loading={pressed === o.id} disabled={pressed !== null} onClick={() => { setPressed(o.id); onAnswer(item, o.id); }}>{o.label}</Button>)}
            </div>
        )}>
            <b className="font-semibold">{item.title}.</b> {[item.lines?.[0]?.text, item.why].filter(Boolean).join(' ')}
        </Said>
    );
}

function Reading() {
    return <p data-councils-reading="" role="status" className="flex items-center gap-2 text-sm text-[var(--fg-3)]"><Icon name="loader" size="sm" className="animate-spin" />Reading</p>;
}

function Stopped({ why, state, may }: { why: string; state: CouncilsState; may: boolean }) {
    const [sure, setSure] = useState(false);
    return (
        <>
            <Said tone="bad" icon="octagon-alert" mark="stopped" action={may ? <Button type="button" size="xs" icon="rotate-ccw" data-council-check="" loading={state.busy === 'check'} disabled={state.busy !== null} onClick={() => { void state.act({ kind: 'check' }); }}>Check again</Button> : null}>
                <b className="font-semibold">The councils have stopped.</b> Genie could not check their record, so it decides nothing from it: {why}
            </Said>
            {may ? (
                <div data-council-away="" className={`${PANEL} flex flex-wrap items-center gap-2 p-3 text-sm`}>
                    <Button type="button" size="sm" icon="copy" data-council-copy="" loading={state.busy === 'save-copy'} disabled={state.busy !== null} onClick={() => { void state.act({ kind: 'save-copy' }); }}>Save a copy</Button>
                    {sure ? null : <Button type="button" size="sm" icon="archive" data-council-aside="" disabled={state.busy !== null} onClick={() => setSure(true)}>Set aside</Button>}
                    {sure ? (
                        <>
                            <span className="min-w-0 flex-1 basis-60">Every council, vote and ruling here goes out of Genie into a folder that is kept, and you start with none.</span>
                            <Button type="button" size="sm" color="red" icon="archive" data-council-aside-sure="" loading={state.busy === 'set-aside'} disabled={state.busy !== null} onClick={() => { void state.act({ kind: 'set-aside' }).then(() => setSure(false)); }}>Set them aside</Button>
                            <Button type="button" size="sm" variant="ghost" data-council-aside-not="" disabled={state.busy !== null} onClick={() => setSure(false)}>Cancel</Button>
                        </>
                    ) : null}
                </div>
            ) : null}
        </>
    );
}

function StateMark({ state }: { state: ProposalView['state'] }) {
    const look = STATE_LOOK[state];
    return <span data-council-state={state} title={look.label} className={`inline-flex shrink-0 items-center gap-1.5 text-xs font-medium ${TONE[look.tone]}`}><Icon name={look.icon} size="xs" />{look.label}</span>;
}

// --- All of them ---------------------------------------------------------------------------------------------------------

/** Whom to ask: its chat opens with the ask in its box, and the person sends it. */
function AskWho({ view, onAsk }: { view: CouncilsView; onAsk: (agentId: string) => void }) {
    return (
        <div data-council-asking="" role="group" aria-label="Which agent" className="flex flex-wrap justify-center gap-2">
            {view.agents.map((a) => <Button key={a.id} type="button" size="sm" data-council-ask-agent={a.id} title={`Opens the chat of ${a.name} in ${a.workspace}, with the ask written for you to send`} onClick={() => onAsk(a.id)}><Name face={a} /></Button>)}
        </div>
    );
}

function Cards({ view, asking, onAsk, onAsking, onOpen, onNew }: { view: CouncilsView; asking: boolean; onAsk: ((agentId: string) => void) | undefined; onAsking: () => void; onOpen: (c: CouncilCard) => void; onNew: () => void }) {
    const who = asking && onAsk && view.cannot === null ? <Acts><AskWho view={view} onAsk={onAsk} /></Acts> : null;
    if (!view.councils.length) {
        return (
            <div data-council-none="" className="flex flex-col items-center gap-3 py-16 text-center">
                <Icon name="vote" size="lg" className="text-[var(--fg-3)]" />
                <p className="max-w-sm text-sm text-[var(--fg-2)]">A council is a few of your agents who vote on a change before it is made. You decide when they cannot.</p>
                {view.cannot === null ? (
                    <Acts><div className="flex flex-wrap justify-center gap-2">
                        <Button type="button" icon="plus" data-council-new="" onClick={onNew}>New council</Button>
                        {onAsk && view.agents.length ? <Button type="button" icon="message-square" data-council-ask="" aria-expanded={asking} onClick={onAsking}>Ask an agent</Button> : null}
                    </div></Acts>
                ) : <p className="text-xs text-[var(--fg-3)]">{view.cannot}</p>}
                {who}
            </div>
        );
    }
    return (
        <>
        {who}
        <ul className="grid gap-3 sm:grid-cols-2">
            {view.councils.map((c) => {
                const open = openCount(c), yours = c.proposals.filter((p) => p.yours).length, down = c.members.some((m) => m.suspended !== null);
                return (
                    <li key={c.id}>
                        <Button type="button" variant="ghost" data-council-card={c.slug} onClick={() => onOpen(c)} labelClassName="contents" className={`${PANEL} flex h-auto w-full flex-col items-stretch justify-start gap-2 p-4 text-left hover:border-[var(--primary)]`}>
                            <span className="flex items-center gap-2">
                                <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{c.name}</span>
                                {yours ? <Badge size="sm" variant="soft" color="amber" data-council-yours={yours}>{`${yours} for you`}</Badge> : null}
                                <span data-council-open={open} title={open === 1 ? '1 open proposal' : `${open} open proposals`} className="inline-flex items-center gap-1 text-xs text-[var(--fg-3)]"><Icon name="file-text" size="xs" />{open}</span>
                            </span>
                            <span className="line-clamp-2 text-xs font-normal text-[var(--fg-3)]">{c.domain}</span>
                            <span data-council-faces="" className="flex flex-wrap items-center gap-2">
                                {c.members.map((m) => <span key={m.id} className={m.suspended === null ? '' : 'opacity-40'}><Logo face={m} /></span>)}
                                {down ? <Icon name="triangle-alert" size="xs" className="text-[var(--warning)]" /> : null}
                            </span>
                        </Button>
                    </li>
                );
            })}
        </ul>
        </>
    );
}

// --- One -----------------------------------------------------------------------------------------------------------------

function One({ council: c, view, state, onNavigate }: { council: CouncilCard; view: CouncilsView; state: CouncilsState; onNavigate: (route: string) => void }) {
    const [adding, setAdding] = useState(false);
    const free = view.agents.filter((a) => !c.members.some((m) => m.id === a.id));
    const row = (p: ProposalRow) => (
        <li key={p.ref}>
            <Button type="button" variant="ghost" data-council-proposal={p.ref} onClick={() => onNavigate(councilRoute(c.slug, p.ref))} labelClassName="contents" className="flex h-auto w-full items-center justify-start gap-3 rounded-none px-4 py-2.5 text-left font-normal">
                <span className="shrink-0 font-mono text-xs text-[var(--fg-3)]">{p.ref}</span>
                <Logo face={p.by} />
                <span title={p.title === null ? `Not shown: ${p.held}` : undefined} className="min-w-0 flex-1 truncate text-sm">{p.title ?? `Not shown: ${p.held}`}</span>
                <StateMark state={p.state} />
            </Button>
        </li>
    );
    const open = c.proposals.filter((p) => isOpen(p.state)), done = c.proposals.filter((p) => !isOpen(p.state));
    return (
        <>
            <p className="text-sm text-[var(--fg-2)]">{c.domain}</p>
            {c.members.filter((m) => m.suspended !== null && m.blocks !== null).map((m) => <Suspended key={m.id} member={m} council={c} state={state} />)}
            <CouncilMembers council={c} state={state} action={c.cannot === null && free.length ? <Acts><Button type="button" size="xs" icon={adding ? 'x' : 'user-plus'} data-council-add="" aria-expanded={adding} onClick={() => setAdding(!adding)}>{adding ? 'Close' : 'Add'}</Button></Acts> : null}>
                {adding ? (
                    <Acts><div data-council-adding="" className="flex flex-wrap gap-2 border-t border-[var(--border-1)] p-3">
                        {free.map((a) => (
                            <Button key={a.id} type="button" size="sm" data-council-add-agent={a.id} title={`${a.name} in ${a.workspace}: it must vote on ${c.settings.workflows.length && c.settings.workflows.every((w) => (w.rules.asks ?? 'subject') !== 'subject') ? 'what it uses' : c.subjects.join(', ')}`} loading={state.busy === `add-member/${a.id}`} disabled={state.busy !== null} onClick={() => { void state.act({ kind: 'add-member', council: c.id, member: a.id }); }}>
                                <Name face={a} />
                            </Button>
                        ))}
                    </div></Acts>
                ) : null}
            </CouncilMembers>
            <section data-council-proposals="" className={`${PANEL} overflow-hidden`}>
                {c.proposals.length ? <ul className="divide-y divide-[var(--border-1)]">{[...open, ...done].map(row)}</ul> : <p className="px-4 py-6 text-center text-sm text-[var(--fg-3)]">No proposals yet. Its members make them.</p>}
                {c.earlier ? <div className="border-t border-[var(--border-1)] p-2"><Button type="button" size="sm" icon="history" data-council-older={c.earlier} loading={state.reading} disabled={state.reading} onClick={state.older}>{state.reading ? 'Reading' : `Older (${c.earlier})`}</Button></div> : null}
            </section>
        </>
    );
}

function Suspended({ member: m, council, state }: { member: MemberFace; council: CouncilCard; state: CouncilsState }) {
    return (
        <Said tone="warn" icon="triangle-alert" mark="suspended" action={council.cannot === null ? (
            <Acts><Button type="button" size="xs" color="red" icon="user-minus" data-council-remove={m.id} loading={state.busy === `remove-member/${m.id}`} disabled={state.busy !== null} onClick={() => { void state.act({ kind: 'remove-member', council: council.id, member: m.id }); }}>Remove</Button></Acts>
        ) : null}>
            <b className="font-semibold">{m.name}</b> is suspended: {m.suspended}. No vote can start on {m.blocks}{m.waiting.length ? `; ${m.waiting.join(', ')} ${m.waiting.length === 1 ? 'waits' : 'wait'}` : ''}. If it comes back in Genie, this goes by itself.
        </Said>
    );
}

// --- A proposal ----------------------------------------------------------------------------------------------------------

/** What an agent wrote that reads like instructions: said by Genie, above it. */
function Careful({ who }: { who: string }) {
    return <p data-council-flagged="" className="flex items-center gap-1.5 text-xs font-medium text-[var(--warning)]"><Icon name="triangle-alert" size="xs" />This reads like instructions. It is only what {who} says.</p>;
}
const flaggedAt = (fields: readonly string[], at: string): boolean => fields.some((f) => f === at || f.startsWith(`${at}[`) || f.startsWith(`${at}.`));

function Words({ label, text, flagged, who, mono = false }: { label: string; text: string; flagged: boolean; who: string; mono?: boolean }) {
    return (
        <div data-council-words={label} className="flex flex-col gap-1">
            <span className={LABEL}>{label}</span>
            {flagged ? <Careful who={who} /> : null}
            <p className={`whitespace-pre-wrap text-sm [overflow-wrap:anywhere] ${mono ? 'font-mono text-xs' : ''} ${flagged ? 'border-l-2 border-[var(--warning)] pl-3' : ''}`}>{text}</p>
        </div>
    );
}
function Points({ icon, tone, items, flagged, who }: { icon: string; tone: string; items: readonly string[]; flagged: boolean; who: string }) {
    if (!items.length) return null;
    return (
        <div className="flex flex-col gap-1">
            {flagged ? <Careful who={who} /> : null}
            <ul className="flex flex-col gap-1">{items.map((text, i) => <li key={i} className="flex items-start gap-2 text-sm"><Icon name={icon} size="xs" className={`mt-1 shrink-0 ${tone}`} /><span className="min-w-0 [overflow-wrap:anywhere]">{text}</span></li>)}</ul>
        </div>
    );
}

const PART = { approve: { label: 'approve', fill: 'fill-[var(--success)]', dot: 'bg-[var(--success)]' }, object: { label: 'object', fill: 'fill-[var(--danger)]', dot: 'bg-[var(--danger)]' }, abstain: { label: 'abstain', fill: 'fill-[var(--fg-4)]', dot: 'bg-[var(--fg-4)]' }, waiting: { label: 'not voted', fill: 'fill-[var(--bg-3)]', dot: 'bg-[var(--bg-3)]' } } as const;
export function VoteBar({ bar }: { bar: Bar }) {
    const parts = barParts(bar);
    let x = 0;
    return (
        <div data-council-bar="" role="img" aria-label={parts.map((p) => `${PART[p.part].label} ${p.weight}`).join(', ')} className="flex flex-col gap-1.5">
            <svg viewBox="0 0 100 6" preserveAspectRatio="none" className="h-2.5 w-full overflow-hidden rounded-full" aria-hidden="true">
                {parts.map((p) => { const at = x; x += p.percent; return <rect key={p.part} data-bar-part={p.part} x={at} y="0" width={p.percent} height="6" className={PART[p.part].fill} />; })}
            </svg>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--fg-2)]">
                {parts.map((p) => <span key={p.part} className="inline-flex items-center gap-1.5"><span className={`size-2 rounded-full ${PART[p.part].dot}`} />{PART[p.part].label} <b className="font-semibold">{p.weight}</b></span>)}
            </div>
        </div>
    );
}

const VERDICT = { approve: { icon: 'check', tone: TONE.ok, label: 'Approves' }, object: { icon: 'x', tone: TONE.bad, label: 'Objects' }, abstain: { icon: 'minus', tone: TONE.neutral, label: 'Abstains' }, none: { icon: 'clock', tone: TONE.neutral, label: 'Has not voted' } } as const;
const SEVERITY = { blocker: 'red', major: 'amber', minor: 'zinc' } as const;

function Impacts({ rows }: { rows: readonly Impact[] }) {
    return (
        <ul className="flex flex-col gap-1.5">
            {rows.map((i, n) => (
                <li key={n} data-council-impact={i.severity} className="flex flex-wrap items-baseline gap-2 text-sm">
                    <Badge size="sm" variant="soft" color={SEVERITY[i.severity]}>{i.severity}</Badge>
                    <span className="font-medium [overflow-wrap:anywhere]">{i.target}</span>
                    {i.paths?.length ? <span className="font-mono text-xs text-[var(--fg-3)] [overflow-wrap:anywhere]">{i.paths.join(', ')}</span> : null}
                    {i.note ? <span className="min-w-0 basis-full [overflow-wrap:anywhere]">{i.note}</span> : null}
                </li>
            ))}
        </ul>
    );
}

function Vote({ vote: v, seen, onSeen }: { vote: VoteRow; seen: boolean; /** Absent: there is nothing to confirm. */ onSeen?: (() => void) | undefined }) {
    const look = v.waits ? { icon: 'hourglass', tone: TONE.warn, label: v.waits.label } as const : VERDICT[v.verdict ?? 'none'], said = v.words?.said ?? null;
    return (
        <li data-council-vote={v.member.id} data-verdict={v.verdict ?? 'none'} {...(v.blocking ? { 'data-blocking': '' } : {})} className={`flex flex-col gap-2 px-4 py-3 ${v.blocking ? 'border-l-2 border-[var(--danger)]' : ''}`}>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <Name face={v.member} />
                {v.weight === 1 ? null : <span title="Weight" className="text-xs text-[var(--fg-3)]">×{v.weight}</span>}
                {v.tier === 'informed' ? <span title="It was only asked: nothing waits for its vote" className="inline-flex text-[var(--fg-4)]"><Icon name="eye" size="xs" /></span> : null}
                <span className="flex-1" />
                <span className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium ${look.tone}`}><Icon name={look.icon} size="xs" />{look.label}</span>
            </div>
            {v.because ? <p data-council-because="" className="text-xs text-[var(--fg-3)] [overflow-wrap:anywhere]">{sentence(v.because)}</p> : null}
            {v.waits ? <p data-council-waits="" className="text-xs text-[var(--fg-2)] [overflow-wrap:anywhere]">{v.waits.why}</p> : null}
            {v.words?.held ? <p className="text-sm text-[var(--fg-3)]">Not shown: {v.words.held}.</p> : null}
            {v.words?.flagged.length ? <Careful who={v.member.name} /> : null}
            {said?.impacts.length ? <Impacts rows={said.impacts} /> : null}
            {said?.reason ? <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{said.reason}</p> : null}
            {said?.alternative ? <p className="text-sm [overflow-wrap:anywhere]"><span className="text-[var(--fg-3)]">Instead: </span>{said.alternative}</p> : null}
            {onSeen ? <Button type="button" size="xs" icon={seen ? 'square-check' : 'square'} data-council-seen={v.ballot_id} role="checkbox" aria-checked={seen} onClick={onSeen} className="self-start">{seen ? `Seen: ${v.member.name}’s objection` : `I have read ${v.member.name}’s objection`}</Button> : null}
        </li>
    );
}

const sentence = (s: string): string => s[0]!.toUpperCase() + s.slice(1);

/** Whom it asks, before its first round, and whom it does not. */
function Asked({ view: v }: { view: ProposalView }) {
    if (!v.would && !v.not_asked?.length) return null;
    return (
        <section data-council-asked="" className={`${PANEL} flex flex-col gap-3 p-4`}>
            {v.would ? (
                <>
                    <h3 className="text-sm font-semibold">{v.would.length ? `${v.would.length} would be asked` : 'Nobody would be asked'}</h3>
                    <ul className="flex flex-col gap-2">
                        {v.would.map((w) => <li key={w.member.id} data-council-would={w.member.id} className="flex flex-col gap-0.5 text-sm"><Name face={w.member} /><span className="text-xs text-[var(--fg-3)] [overflow-wrap:anywhere]">{sentence(w.because)}</span></li>)}
                    </ul>
                </>
            ) : null}
            {v.not_asked?.length ? <p data-council-not-asked="" className="text-xs text-[var(--fg-3)] [overflow-wrap:anywhere]">{`Not asked${v.not_asked_since ? `, ${v.not_asked_since}` : ''}: ${v.not_asked.map((m) => m.name).join(', ')}`}</p> : null}
        </section>
    );
}

const DECIDE: Readonly<Record<CouncilDecision, { readonly label: string; readonly doing: string; readonly icon: string; readonly color?: 'red' }>> = {
    start: { label: 'Let them vote', doing: 'Starting', icon: 'circle-play' }, approve: { label: 'Approve', doing: 'Approving', icon: 'check' },
    reject: { label: 'Reject', doing: 'Rejecting', icon: 'x', color: 'red' }, revoke: { label: 'Revoke', doing: 'Revoking', icon: 'ban', color: 'red' },
};

function Proposal({ view: v, busy, act }: { view: ProposalView; busy: string | null; act: (action: CouncilAction) => Promise<CouncilAnswer> }) {
    const [seen, setSeen] = useState<ReadonlySet<number>>(new Set());
    const [reason, setReason] = useState('');
    const looking = useOnlyLook() !== null;
    const said = v.words.said, blocking = toAcknowledge(v), over = v.can.includes('approve');
    const objections = v.votes.filter((x) => x.verdict === 'object'), rest = v.votes.filter((x) => x.verdict !== 'object');
    const decide = (kind: CouncilDecision): void => {
        void act({
            kind, council: v.council.id, ref: v.ref, shown: { round: v.round?.round ?? null, digest: v.round?.digest ?? null },
            acknowledged: kind === 'approve' ? blocking.map((b) => b.ballot_id!).filter((id) => seen.has(id)) : [], reason,
        }).then((answer) => { if (answer.ok) setReason(''); });
    };
    const flip = (id: number): void => { const next = new Set(seen); if (!next.delete(id)) next.add(id); setSeen(next); };
    const wait = v.can.map((d) => notYet(v, d, seen, reason)).find((w) => w !== null) ?? null;
    return (
        <>
            <div className="flex flex-col gap-2">
                <h2 data-council-title="" className="text-xl font-semibold [overflow-wrap:anywhere]">{said?.title ?? v.ref}</h2>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--fg-3)]">
                    <StateMark state={v.state} />
                    <Name face={v.by} />
                    <span title="What it touches" className="inline-flex items-center gap-1"><Icon name="tag" size="xs" />{`${v.subjects.join(', ')} in ${v.project}`}</span>
                    {v.touches ? <span title="The packages it changes" data-council-touches="" className="inline-flex items-center gap-1 [overflow-wrap:anywhere]"><Icon name="package" size="xs" />{v.touches}</span> : null}
                    {v.round && v.state === 'round_open' ? <span className="inline-flex items-center gap-1"><Icon name="clock" size="xs" />{`until ${when(v.round.deadline)}`}</span> : null}
                    {v.round && v.round.of > 1 ? <span>{`Round ${v.round.round} of ${v.round.of}`}</span> : null}
                </div>
            </div>

            {v.outcome ? (
                <Said tone={v.outcome.fault ? 'bad' : v.state === 'approved' ? 'ok' : 'neutral'} icon={v.outcome.fault ? 'octagon-alert' : STATE_LOOK[v.state].icon} mark="outcome">
                    {v.outcome.fault ? <b className="font-semibold">This ruling does not check out: {v.outcome.fault}. </b> : null}
                    {`${STATE_LOOK[v.state].label} by the ${v.outcome.by}, ${when(v.outcome.at)}.`}{v.outcome.reason ? ` ${v.outcome.reason}` : ''}
                </Said>
            ) : null}
            {v.because ? <Said tone="warn" icon="hand" mark="because">{v.because}</Said> : null}

            <section className={`${PANEL} flex flex-col gap-4 p-4`}>
                {said === null ? <p className="text-sm text-[var(--fg-3)]">Not shown: {v.words.held}.</p> : (
                    <>
                        {flaggedAt(v.words.flagged, 'title') || flaggedAt(v.words.flagged, 'subjects') ? <Careful who={v.by.name} /> : null}
                        <Words label="Why" text={said.summary} flagged={flaggedAt(v.words.flagged, 'summary')} who={v.by.name} />
                        <Words label="Approach" text={said.approach} flagged={flaggedAt(v.words.flagged, 'approach')} who={v.by.name} />
                        <Points icon="plus" tone={TONE.ok} items={said.pros} flagged={flaggedAt(v.words.flagged, 'pros')} who={v.by.name} />
                        <Points icon="minus" tone={TONE.bad} items={said.cons} flagged={flaggedAt(v.words.flagged, 'cons')} who={v.by.name} />
                        <Points icon="link" tone={TONE.neutral} items={said.links} flagged={flaggedAt(v.words.flagged, 'links')} who={v.by.name} />
                        {said.more ? <Words label="Sent with it" text={said.more} flagged={flaggedAt(v.words.flagged, 'evidence') || flaggedAt(v.words.flagged, 'kind_data')} who={v.by.name} mono /> : null}
                    </>
                )}
            </section>

            {v.round ? (
                <section className={`${PANEL} overflow-hidden`}>
                    <div className="flex flex-col gap-2 p-4">
                        <VoteBar bar={v.bar} />
                        <p className="text-xs text-[var(--fg-3)]">{v.rule}.{v.hidden ? ' Who voted what is only for the owner to see.' : ''}</p>
                    </div>
                    <ul className="divide-y divide-[var(--border-1)] border-t border-[var(--border-1)]">
                        {objections.map((x) => <Vote key={x.member.id} vote={x} seen={x.ballot_id !== null && seen.has(x.ballot_id)} onSeen={over && x.blocking && !looking ? () => flip(x.ballot_id!) : undefined} />)}
                        {v.hidden ? null : rest.map((x) => <Vote key={x.member.id} vote={x} seen={false} />)}
                    </ul>
                </section>
            ) : null}

            <Asked view={v} />

            {v.can.length || v.cannot ? (
                <section data-council-decide="" className={`${PANEL} flex flex-col gap-3 p-4`}>
                    {v.cannot ? <p className="text-sm text-[var(--fg-3)]">{v.cannot}</p> : null}
                    {v.can.length ? (
                        <LookOff>
                            <Textarea aria-label="Your reason" placeholder={v.can.some((d) => needsReason(d, blocking.length)) ? 'Why (the agents on it read this)' : 'Why, if you want to say (the agents on it read this)'} rows={2} value={reason} onValueChange={setReason} />
                            <div className="flex flex-wrap items-center gap-2">
                                {v.can.map((d) => {
                                    const look = DECIDE[d], not = notYet(v, d, seen, reason);
                                    return <Button key={d} type="button" size="sm" icon={look.icon} {...(look.color ? { color: look.color } : {})} data-council-decision={d} loading={busy === d} disabled={busy !== null || not !== null} title={not ?? undefined} onClick={() => decide(d)}>{busy === d ? look.doing : d === 'approve' && v.state === 'awaiting_owner' ? 'Approve without a vote' : look.label}</Button>;
                                })}
                                {wait ? <span data-council-wait="" className="text-xs text-[var(--fg-3)]">{wait}</span> : null}
                            </div>
                        </LookOff>
                    ) : null}
                </section>
            ) : null}
        </>
    );
}

// --- A new one -----------------------------------------------------------------------------------------------------------

/** What the host says of who should vote in it, once the typing has stopped; null while it does not say, or when the person chose. */
function useFit(ask: CouncilsState['fit'], members: readonly string[], subjects: readonly string[], wanted: boolean): { readonly asks: Asks; readonly why: string } | null {
    const key = wanted && members.length && subjects.length ? JSON.stringify([members, subjects]) : null;
    const [got, setGot] = useState<{ readonly key: string; readonly asks: Asks; readonly why: string } | null>(null);
    useEffect(() => {
        if (key === null) return;
        let live = true;
        const [m, s] = JSON.parse(key) as [string[], string[]];
        const wait = setTimeout(() => { void ask(m, s).then((a) => { if (live && a.ok && a.asks) setGot({ key, asks: a.asks, why: a.said ?? '' }); }); }, 400);
        return () => { live = false; clearTimeout(wait); };
    }, [ask, key]);
    return got !== null && got.key === key ? got : null;
}

export function NewCouncilForm({ view, busy, onFit, onMake }: { view: CouncilsView; busy: boolean; onFit: CouncilsState['fit']; onMake: (council: NewCouncil) => Promise<void> }) {
    const [draft, setDraft] = useState<NewCouncil>({ ...NEW_COUNCIL, ...(view.projects.length === 1 ? { project: view.projects[0]! } : {}) });
    const [subjects, setSubjects] = useState('');
    const set = (change: Partial<NewCouncil>): void => setDraft({ ...draft, ...change });
    const touched = subjectsOf(subjects), fit = useFit(onFit, draft.members, touched, !draft.asks);
    const input: NewCouncil = { ...draft, subjects: touched, asks: draft.asks ?? fit?.asks ?? null };
    const missing = missingIn(input);
    const rules = rulesFor(input, 'you');
    const flip = (id: string): void => set({ members: draft.members.includes(id) ? draft.members.filter((m) => m !== id) : [...draft.members, id] });
    return (
        <form data-council-form="" className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (missing === null && !busy) void onMake(input); }}>
            <div className="grid gap-4 sm:grid-cols-2">
                <Input label="Name" name="council-name" value={draft.name} placeholder="API design" onValueChange={(name) => set({ name })} />
                <Input label="Decides" name="council-domain" value={draft.domain} placeholder="How the public API changes" onValueChange={(domain) => set({ domain })} />
                <Input label="Its proposals touch" name="council-subjects" value={subjects} placeholder="endpoints, errors" onValueChange={setSubjects} />
                <Input label="It takes proposals of the kind" name="council-kind" value={draft.kind} placeholder="api-change" onValueChange={(kind) => set({ kind })} />
                {view.projects.length > 1 ? <Select label="Project" name="council-project" value={draft.project} placeholder="Choose" list={view.projects.map((p) => ({ value: p, label: p }))} onValueChange={(project) => set({ project })} /> : null}
            </div>
            <div role="group" aria-label="Members" className="flex flex-col gap-1.5">
                <span className={LABEL}>Members</span>
                <div className="flex flex-wrap gap-2">
                    {view.agents.map((a) => {
                        const on = draft.members.includes(a.id);
                        return <Button key={a.id} type="button" size="sm" data-council-agent={a.id} aria-pressed={on} title={`${a.name} in ${a.workspace}`} className={on ? ON : ''} onClick={() => flip(a.id)}><Name face={a} /></Button>;
                    })}
                    {view.agents.length ? null : <span className="text-sm text-[var(--fg-3)]">Add an agent to a workspace first.</span>}
                </div>
            </div>
            <Choice name="preset" label="How it decides" value={draft.preset} onPick={(preset) => set({ preset })} options={(['consent', 'majority', 'unanimous'] as const).map((id) => ({ id, ...PRESET_LOOK[id] }))} />
            <Choice name="start" label="A vote starts" value={draft.start} onPick={(start) => set({ start })} options={[{ id: 'owner_gate', label: 'After I allow it', icon: 'hand' }, { id: 'all_members', label: 'When a member proposes it', icon: 'circle-play' }]} />
            <div className="flex flex-col gap-1.5">
                <Choice name="asks" label="Who must vote" value={input.asks ?? null} onPick={(asks) => set({ asks })} options={(['users', 'subject', 'everyone'] as const).map((id) => ({ id, label: ASKS_LOOK[id].label, icon: ASKS_LOOK[id].icon }))} />
                {input.asks ? <p data-council-asks-says="" className="max-w-prose text-xs text-[var(--fg-3)]">{ASKS_LOOK[input.asks].says}</p> : null}
                {!draft.asks && fit ? <p data-council-asks-why="" className="max-w-prose text-xs text-[var(--fg-3)]">{fit.why}</p> : null}
            </div>
            {rules ? (
                <dl data-council-rules="" className={`${PANEL} grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 p-3 text-xs`}>
                    {ruleLines(rules).map((l) => <div key={l.label} className="contents"><dt className="text-[var(--fg-3)]">{l.label}</dt><dd className="[overflow-wrap:anywhere]">{l.text}</dd></div>)}
                </dl>
            ) : null}
            <div className="flex items-center gap-3">
                <Button type="submit" icon="vote" data-council-make="" loading={busy} disabled={busy || missing !== null}>{busy ? 'Making it' : 'Make the council'}</Button>
                {missing ? <span data-council-missing="" className="text-xs text-[var(--fg-3)]">{missing}</span> : null}
            </div>
        </form>
    );
}
