import { Button, Icon, Input, Switch } from '@particle-academy/react-fancy';
import { useState, type ReactNode } from 'react';
import type { DeckItem } from '../../core/deck.js';
import { CLOUD_NAMES, DEPLOY_APPROVE, DEPLOY_APPROVE_MANAGE, DEPLOY_REJECT, type DeployPlanView, type DeployStepView } from '../../core/deploy-view.js';
import { toldParts } from '../../core/deploy-words.js';
import { personLine } from '../../core/person-text.js';
import { heldAs } from '../../core/sent-answers.js';
import { useApprovalHold } from '../approval-hold.js';
import { useCardLeast } from '../card-least.js';
import { useOnlyLook } from '../only-look.js';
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
    /** In a card of a set height: all of the plan scrolls as one; the sum, what is lost and the answers stay. */
    bounded?: boolean | undefined;
    touch?: boolean | undefined;
}

const MUTED = 'text-xs text-[var(--fg-3)]';
/** Large enough for a finger; and no zoom into a field that is typed in. */
const TOUCH = '[&_button]:min-h-11 [&_a]:min-h-11 [&_input]:min-h-11 [&_input]:text-[16px]';

/** What somebody else wrote stands apart from Genie's own words: in quotes, and in the letters of code. */
const Given = ({ children }: { children: string }) => <span data-deploy-given="" className="font-mono text-[0.95em] [overflow-wrap:anywhere]">{quote(children)}</span>;
const Told = ({ text }: { text: string }) => <>{toldParts(text).map((part, i) => (part.given ? <Given key={i}>{part.text}</Given> : part.text))}</>;

function Step({ step }: { step: DeployStepView }) {
    return (
        <li data-deploy-step="" data-destroys={step.destroys ? 'true' : undefined} className={`relative flex flex-wrap items-start gap-x-3 gap-y-0.5 px-3 py-2 text-[13px] ${step.destroys ? 'text-[var(--danger)]' : ''}`}>
            <Icon name={step.icon} size="sm" className="mt-0.5 shrink-0" />
            <span className="flex min-w-32 flex-1 flex-col [overflow-wrap:anywhere]">
                <span className="font-medium">{step.does} <Given>{step.name}</Given></span>
                {/* Before anything else: what an agent chose. */}
                {(step.sets ?? []).map((line, i) => <span key={`sets-${i}`} data-deploy-sets=""><Told text={line} /></span>)}
                {[...(step.detail === null ? [] : [step.detail]), ...step.also].map((line) => <span key={line} className={step.destroys ? '' : 'text-[var(--fg-3)]'}><Told text={line} /></span>)}
            </span>
            <span className="tabular-nums">{step.short === step.price ? step.price : <><span aria-hidden="true">{step.short}</span><span className="sr-only">{step.price}</span></>}</span>
        </li>
    );
}

const Whole = ({ children }: { children: ReactNode }) => <div className="flex flex-col gap-3">{children}</div>;
/** What scrolls in a notice: never lower than its title and one whole step, so that nobody approves what they see nothing of. */
function Scrolls({ children }: { children: ReactNode }) {
    return <div ref={useCardLeast('[data-deploy-step]')} data-deploy-scrolls="" className="flex flex-col gap-3 overflow-y-auto">{children}</div>;
}

/** The field of this name, in view with its words, and the cursor in it. */
function toTheName(from: Element, name: string | undefined): void {
    const field = [...from.closest('[data-deploy-plan]')?.querySelectorAll<HTMLInputElement>('[data-deploy-type]') ?? []].find((one) => one.dataset['deployType'] === name);
    field?.focus({ preventScroll: true });
    field?.closest('label')?.scrollIntoView?.({ block: 'nearest' });
}

export function DeployPlanCard(props: DeployPlanCardProps) {
    const [typed, setTyped] = useState<Readonly<Record<string, string>>>({});
    const [manage, setManage] = useState(false);
    const { off, pressed } = useApprovalHold(heldAs(props.item));
    return <DeployPlanCardView {...props} typed={typed} manage={manage} onManage={setManage} onType={(name, text) => setTyped((was) => ({ ...was, [name]: text }))} off={off} looking={useOnlyLook() !== null}
        onAnswer={(item, optionId) => { pressed(); props.onAnswer(item, optionId); }} />;
}

/** Hook-free, so a test can press it. */
export function DeployPlanCardView({ item, plan, onAnswer, refusal = null, answering = null, bounded = false, touch = false, typed, onType, manage, onManage, off, looking }: DeployPlanCardProps & { typed: Readonly<Record<string, string>>; onType: (name: string, text: string) => void; /** Genie is to manage it from now on, not only change it this time. */ manage: boolean; onManage: (on: boolean) => void; off: boolean; looking: boolean }) {
    const destroyed = plan.steps.filter((step) => step.destroys), waits = plan.type.some((name) => typed[name]?.trim() !== name), size = touch ? 'md' : 'sm', yes = plan.manage && manage ? DEPLOY_APPROVE_MANAGE : DEPLOY_APPROVE, doubt = plan.pricesUrls.length > 0;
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
                {/* One yes lets all of them pass, so all are here; in a notice the part around them scrolls already. */}
                <div data-deploy-key-list="" {...(!bounded && plan.keys.lines.length > 6 ? { tabIndex: 0, role: 'group', 'aria-label': found ? 'What looks like a key' : 'What was not looked through', className: 'flex max-h-40 flex-col overflow-y-auto' } : { className: 'flex flex-col' })}>{plan.keys.lines.map((line, i) => <span key={i}><Told text={line} /></span>)}</div>
                {found ? <span className="text-[var(--fg-3)]">Approve only if none of these is in use.</span> : null}
            </div>
        </div>
    ) : null;
    const manages = plan.manage ? (
        <div data-deploy-manage={manage ? 'on' : 'once'} className="flex flex-col gap-2 rounded-md border border-[var(--border-1)] px-3 py-2 text-[13px] [overflow-wrap:anywhere]">
            <span className="flex items-start gap-3"><Icon name="check" size="sm" className="mt-0.5 shrink-0" /><span className="font-medium"><Told text={plan.manage.now} /></span></span>
            <div className="flex items-start gap-3">
                <div className="flex min-w-0 flex-1 flex-col">
                    <span className="font-medium"><Told text={plan.manage.on} /></span>
                    {/* Both stand in one place, so the buttons below stay where they are. */}
                    <span className="grid text-[var(--fg-3)]">{([[true, plan.manage.means], [false, 'Only this one time. The next change asks you again.']] as const).map(([on, text]) => <span key={text} aria-hidden={on === manage ? undefined : true} className={`[grid-area:1/1] ${on === manage ? '' : 'invisible'}`}>{text}</span>)}</span>
                </div>
                {looking ? null : <Switch size={size} checked={manage} disabled={off || answering !== null} onCheckedChange={onManage} aria-label={plan.manage.on} />}
            </div>
        </div>
    ) : null;
    const said = bounded && plan.manage && manage ? plan.manage.on : '';
    /** Approve does nothing before it is done, so it stands beside the answers. */
    const first = plan.first.map(({ what, pageUrl }) => (
        <p key={what} data-deploy-first="" className="flex flex-wrap items-center gap-2 text-[13px]"><Icon name="circle-alert" size="sm" className="shrink-0" /><span className="min-w-32 flex-1">First: <Told text={what} /></span>{pageUrl === null ? null : <Button size="xs" href={pageUrl} target="_blank" rel="noreferrer" iconTrailing="external-link">Open</Button>}</p>
    ));
    const Part = bounded ? Scrolls : Whole;
    return (
        <div data-deploy-plan={item.id} className={`flex flex-col gap-3 ${bounded ? 'min-h-0' : 'mt-1 max-w-3xl'} ${touch ? TOUCH : ''}`}>
            <Part>
                <div className="flex items-center gap-3">
                    <CloudMark of={plan.provider} />
                    <div className="min-w-0"><p className="text-sm font-medium [overflow-wrap:anywhere]"><Told text={personLine(item.title)} /></p><p className={MUTED}>{CLOUD_NAMES[plan.provider]}, {plan.account}{plan.environment === null ? null : <>, <Given>{plan.environment}</Given></>}</p>{plan.from ? <p data-deploy-from={plan.fromDoubt ? 'doubt' : ''} className={`${plan.fromDoubt ? 'text-xs text-[var(--warning)]' : MUTED} [overflow-wrap:anywhere]`}><Told text={plan.from} /></p> : null}</div>
                </div>
                {item.why ? <p data-deploy-said="" className="text-[13px] text-[var(--warning)]"><Told text={item.why} /></p> : null}
                {/* As many lines as there are keys: in a notice they scroll too, and stand first. */}
                {bounded ? keys : null}
                <ul className="divide-y divide-[var(--border-1)] rounded-md border border-[var(--border-1)]">{plan.steps.map((step, i) => <Step key={i} step={step} />)}</ul>
                {plan.trial ? <blockquote className={`m-0 whitespace-pre-line border-l-2 border-[var(--border-2)] pl-2 [overflow-wrap:anywhere] ${MUTED}`}>{plan.trial}</blockquote> : null}
                <p className={MUTED}>{plan.why}</p>
                {bounded ? <>{doubt ? null : sources}{manages}{names}</> : null}
            </Part>
            <div data-deploy-answer="" className="flex shrink-0 flex-col gap-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span data-deploy-price="" className="text-[15px] font-semibold tabular-nums">{plan.price}</span>
                    {bounded && !doubt ? null : sources}
                    {plan.pricesUrls.map((url) => <Button key={url} size="xs" href={url} target="_blank" rel="noreferrer" iconTrailing="external-link">See its prices</Button>)}
                </div>
                {destroyed.length > 0 ? <p data-deploy-destroys="" className="flex items-start gap-2 text-[13px] font-medium text-[var(--danger)] [overflow-wrap:anywhere]"><Icon name="triangle-alert" size="sm" className="mt-0.5 shrink-0" /><span className="min-w-0">Destroys {destroyed.map((step, i) => <span key={i}>{i > 0 ? ', ' : ''}<Given>{step.name}</Given></span>)}</span></p> : null}
                {bounded ? null : <>{keys}{manages}{names}</>}
                {first}
                {looking ? null : <>
                    {refusal ? <p data-approval-refusal="" role="alert" className="text-xs text-[var(--danger)]">{refusal}</p> : null}
                    <div className="flex flex-wrap items-center gap-2">
                        <Button type="button" size={size} color="blue" data-approval-option={yes} loading={answering === yes} disabled={off || waits || answering !== null} onClick={() => onAnswer({ ...item, typed: plan.type.map((name) => typed[name]!.trim()) }, yes)}>Approve</Button>
                        <Button type="button" size={size} data-approval-option={DEPLOY_REJECT} loading={answering === DEPLOY_REJECT} disabled={off || answering !== null} onClick={() => onAnswer(item, DEPLOY_REJECT)}>Reject</Button>
                        {/* In a notice the fields are at the end of what scrolls. */}
                        {waits ? <Button type="button" size={size} icon="pencil" data-action="type-first" disabled={answering !== null} onClick={(e) => toTheName(e.currentTarget, plan.type.find((name) => typed[name]?.trim() !== name))}>Type what is lost first</Button> : null}
                        {/* What Approve does besides, where the switch may be scrolled away. */}
                        {said === '' ? null : <span className={`min-w-32 flex-1 ${MUTED}`}><Told text={said} /></span>}
                    </div>
                </>}
            </div>
        </div>
    );
}
