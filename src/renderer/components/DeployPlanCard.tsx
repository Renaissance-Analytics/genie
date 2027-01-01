import { Button, Icon, Input } from '@particle-academy/react-fancy';
import type { ReactNode } from 'react';
import type { DeckItem } from '../../core/deck.js';
import { CLOUD_NAMES, DEPLOY_APPROVE, DEPLOY_REJECT, type DeployPlanView, type DeployStepView } from '../../core/deploy-view.js';
import { personLine } from '../../core/person-text.js';
import { heldAs } from '../../core/sent-answers.js';
import { useApprovalHold } from '../approval-hold.js';
import { NOT_HELD, useHeldWords, type HeldWords } from '../card-read.js';
import { useKeptWords } from '../kept-words.js';
import { useOnlyLook } from '../only-look.js';
import { useStepsBelow } from '../steps-below.js';
import { CardFoot } from './CardFoot.js';
import { CloudMark } from './CloudMark.js';

/**
 * A DEPLOYMENT PLAN THAT WAITS (Tynn #874; the picture the owner picked, 2026-12-30): each step with its price, all of it on the bill with
 * where that is from, and what would be lost in red. Approve does exactly this and nothing else (main/deploy-runner.ts).
 *
 * WHAT IS LOST STANDS BESIDE THE BUTTONS, never only in a list that may be scrolled away; and data is lost only once its name was typed.
 */
export interface DeployPlanCardProps {
    item: DeckItem;
    plan: DeployPlanView;
    /** The item goes back with what was typed. */
    onAnswer: (item: DeckItem, optionId: string) => void;
    refusal?: string | null | undefined;
    /** The answer that is on its way, where the card stays until it has ended. On the Deck it leaves when it is pressed. */
    answering?: string | null | undefined;
    /** In a card of the column: all of the plan scrolls with it; the sum, what is lost and the answers stay at its lower edge. */
    bounded?: boolean | undefined;
    touch?: boolean | undefined;
}

const MUTED = 'text-xs text-[var(--fg-3)]';
/** Large enough for a finger; and no zoom into a field that is typed in. */
const TOUCH = '[&_button]:min-h-11 [&_a]:min-h-11 [&_input]:min-h-11 [&_input]:text-[16px]';

/** A line of its own each, also where a long path takes two; only how many there are is in the colour of the mark. */
const KEY_LOOK = { count: 'font-medium text-[var(--danger)]', place: 'py-px pl-3 -indent-3 text-[var(--fg-1)]', note: 'text-[var(--warning)]' } as const;

function Step({ step, first }: { step: DeployStepView; /** Nobody approves what they saw nothing of (read-down.ts). */ first: boolean }) {
    return (
        <li data-deploy-step="" {...(first ? { 'data-read-end': 'the first step' } : {})} data-destroys={step.destroys ? 'true' : undefined} className={`relative flex flex-wrap items-start gap-x-3 gap-y-0.5 px-3 py-2 text-[13px] ${step.destroys ? 'text-[var(--danger)]' : ''}`}>
            <Icon name={step.icon} size="sm" className="mt-0.5 shrink-0" />
            <span className="flex min-w-32 flex-1 flex-col [overflow-wrap:anywhere]">
                <span className="font-medium">{step.does} {step.name}</span>
                {[...(step.detail === null ? [] : [step.detail]), ...step.also].map((line) => <span key={line} className={step.destroys ? '' : 'text-[var(--fg-3)]'}>{line}</span>)}
            </span>
            <span className="tabular-nums">{step.short === step.price ? step.price : <><span aria-hidden="true">{step.short}</span><span className="sr-only">{step.price}</span></>}</span>
        </li>
    );
}

const Beside = ({ children }: { children: ReactNode }) => <div data-deploy-answer="" className="flex flex-col gap-3">{children}</div>;
const Foot = ({ children }: { children: ReactNode }) => <CardFoot><Beside>{children}</Beside></CardFoot>;

/** In a card of the column, whose list may go on under what stays: how many steps there are, and how many stand below. One line, however it is scrolled. */
function Steps({ of }: { of: number }) {
    const { ref, below } = useStepsBelow();
    return <p ref={ref} data-deploy-count="" className={MUTED}>{of} steps{below > 0 ? `, ${below} more below` : ''}</p>;
}

/** The field of this name, in view with its words, and the cursor in it. */
function toTheName(from: Element, name: string | undefined): void {
    const field = [...from.closest('[data-deploy-plan]')?.querySelectorAll<HTMLInputElement>('[data-deploy-type]') ?? []].find((one) => one.dataset['deployType'] === name);
    field?.focus({ preventScroll: true });
    field?.closest('label')?.scrollIntoView?.({ block: 'nearest' });
}

const NOTHING_TYPED: Readonly<Record<string, string>> = {};

export function DeployPlanCard(props: DeployPlanCardProps) {
    const [typed, setTyped] = useKeptWords<Readonly<Record<string, string>>>('typed', NOTHING_TYPED);
    const { off, pressed } = useApprovalHold(heldAs(props.item));
    return <DeployPlanCardView {...props} typed={typed} onType={(name, text) => setTyped((was) => ({ ...was, [name]: text }))} off={off} held={useHeldWords()} looking={useOnlyLook() !== null}
        onAnswer={(item, optionId) => { pressed(); props.onAnswer(item, optionId); }} />;
}

/** Hook-free, so a test can press it. */
export function DeployPlanCardView({ item, plan, onAnswer, refusal = null, answering = null, bounded = false, touch = false, typed, onType, off, held = NOT_HELD, looking }: DeployPlanCardProps & { held?: HeldWords; typed: Readonly<Record<string, string>>; onType: (name: string, text: string) => void; off: boolean; looking: boolean }) {
    const destroyed = plan.steps.filter((step) => step.destroys), waits = plan.type.some((name) => typed[name]?.trim() !== name), size = touch ? 'md' : 'sm', doubt = plan.pricesUrls.length > 0;
    const sources = plan.sources.map((source) => <span key={source} data-deploy-source="" className={MUTED}>{source}</span>);
    const names = looking ? null : plan.type.map((name) => (
        <label key={name} className="flex flex-col gap-1 text-[13px]"><span>Its data is lost for good. Type <span className="font-mono text-[var(--danger)] [overflow-wrap:anywhere]">{name}</span></span><Input size={size} data-deploy-type={name} aria-label={`Type ${name}`} autoComplete="off" value={typed[name] ?? ''} onValueChange={(text: string) => onType(name, text)} /></label>
    ));
    // An older host sends no keys, or does not say whether one was found.
    const found = plan.keys?.found ?? plan.keys?.looked ?? false;
    const keys = plan.keys ? (
        <div data-deploy-keys={found ? 'found' : plan.keys.looked ? 'not-all' : 'not-looked'} className={`flex items-start gap-2 text-[13px] [overflow-wrap:anywhere] ${found ? 'text-[var(--danger)]' : 'text-[var(--warning)]'}`}>
            <Icon name="key-round" size="sm" className="mt-0.5 shrink-0" />
            <div className="flex min-w-0 flex-1 flex-col">
                {/* One yes lets all of them pass, so all are here; what is around them scrolls, in a notice and on the Deck. */}
                <div data-deploy-key-list="" className="flex flex-col">{(plan.keys.said ?? plan.keys.lines.map((text) => ({ as: 'note', text, kind: null }) as const)).map(({ as, text, kind }, i) => <p key={i} data-deploy-key={as} className={KEY_LOOK[as]}>{text}{kind === null ? null : <span className="text-[var(--fg-3)]">: {kind}</span>}</p>)}</div>
                {found ? <span className="text-[var(--fg-3)]">Approve only if none of these is in use.</span> : null}
            </div>
        </div>
    ) : null;
    /** Approve does nothing before it is done, so it stands beside the answers. */
    const first = plan.first.map(({ what, pageUrl }) => (
        <p key={what} data-deploy-first="" className="flex flex-wrap items-center gap-2 text-[13px]"><Icon name="circle-alert" size="sm" className="shrink-0" /><span className="min-w-32 flex-1">First: {what}</span>{pageUrl === null ? null : <Button size="xs" href={pageUrl} target="_blank" rel="noreferrer" iconTrailing="external-link">Open</Button>}</p>
    ));
    const Answers = bounded ? Foot : Beside;
    return (
        <div data-deploy-plan={item.id} className={`flex flex-col gap-3 ${bounded ? '' : 'mt-1 max-w-3xl'} ${touch ? TOUCH : ''}`}>
            <div className="flex flex-col gap-3">
                <div className="flex items-center gap-3">
                    <CloudMark of={plan.provider} />
                    <div className="min-w-0"><p className="text-sm font-medium [overflow-wrap:anywhere]">{personLine(item.title)}</p><p className={MUTED}>{[CLOUD_NAMES[plan.provider], plan.account, plan.environment].filter((part) => part !== null).join(', ')}</p></div>
                </div>
                {item.why ? <p data-deploy-said="" className="text-[13px] text-[var(--warning)]">{item.why}</p> : null}
                {/* As many lines as there are keys: in a notice they scroll too, and stand first. */}
                {bounded ? keys : null}
                <ul className="divide-y divide-[var(--border-1)] rounded-md border border-[var(--border-1)]">{plan.steps.map((step, i) => <Step key={i} step={step} first={i === 0} />)}</ul>
                {plan.trial ? <p className={`whitespace-pre-line [overflow-wrap:anywhere] ${MUTED}`}>{plan.trial}</p> : null}
                <p className={MUTED}>{plan.why}</p>
                {bounded ? <>{doubt ? null : sources}{names}</> : null}
            </div>
            <Answers>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span data-deploy-price="" className="text-[15px] font-semibold tabular-nums">{plan.price}</span>
                    {bounded && !doubt ? null : sources}
                    {plan.pricesUrls.map((url) => <Button key={url} size="xs" href={url} target="_blank" rel="noreferrer" iconTrailing="external-link">See its prices</Button>)}
                </div>
                {bounded && plan.steps.length > 1 ? <Steps of={plan.steps.length} /> : null}
                {destroyed.length > 0 ? <p data-deploy-destroys="" className="flex items-start gap-2 text-[13px] font-medium text-[var(--danger)] [overflow-wrap:anywhere]"><Icon name="triangle-alert" size="sm" className="mt-0.5 shrink-0" />Destroys {destroyed.map((step) => step.name).join(', ')}</p> : null}
                {bounded ? null : <>{keys}{names}</>}
                {first}
                {looking ? null : <>
                    {refusal ? <p data-approval-refusal="" role="alert" className="text-xs text-[var(--danger)]">{refusal}</p> : null}
                    <div className="flex flex-wrap items-center gap-2">
                        <Button type="button" size={size} color="blue" data-approval-option={DEPLOY_APPROVE} loading={answering === DEPLOY_APPROVE} disabled={off || waits || answering !== null} {...held} onClick={() => onAnswer({ ...item, typed: plan.type.map((name) => typed[name]!.trim()) }, DEPLOY_APPROVE)}>Approve</Button>
                        <Button type="button" size={size} data-approval-option={DEPLOY_REJECT} loading={answering === DEPLOY_REJECT} disabled={off || answering !== null} {...held} onClick={() => onAnswer(item, DEPLOY_REJECT)}>Reject</Button>
                        {/* In a notice the fields are at the end of what scrolls. */}
                        {waits ? <Button type="button" size={size} icon="pencil" data-action="type-first" disabled={answering !== null} onClick={(e) => toTheName(e.currentTarget, plan.type.find((name) => typed[name]?.trim() !== name))}>Type what is lost first</Button> : null}
                    </div>
                </>}
            </Answers>
        </div>
    );
}
