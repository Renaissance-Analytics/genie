import { Button, Callout, Card, Chart, Dropdown, Icon, Input } from '@particle-academy/react-fancy';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { DeckItem } from '../../core/deck.js';
import { budgetUsed, isBudget } from '../../core/deploy-budget.js';
import { moneyWords } from '../../core/deploy-estimate.js';
import { CAPABILITY_WORDS, endedWords, type ConnectHow } from '../../core/deploy-account.js';
import { aboutWords, agoWords, allCostsWords, askAboutPlan, askForVersion, backTo, COSTS_OLD_MS, inOrder, lastDeploy, liveDeploy, moneyList, placeState, type AccountCosts, type DeployBridge, type DeployPage, type Light, type LogLines, type PageAccount, type PagePlace, type PagePlan, type PlaceNow, type PlaceState, type RulesOf, type SeenDeploy } from '../../core/deploy-page.js';
import { CLOUD_NAMES, DEPLOY_APPROVE_MANAGE, DEPLOY_DECK_PREFIX, DEPLOY_REJECT, type CloudName } from '../../core/deploy-view.js';
import { givenDay } from '../day.js';
import { OnlyLookProvider, useOnlyLook } from '../only-look.js';
import { useOnPage } from '../on-page.js';
import { useFormHere } from '../kept-forms.js';
import { useDeployment, usePressing, type Deployment, type Pressing } from '../use-deployment.js';
import { useNow } from '../use-now.js';
import { CloudMark } from './CloudMark.js';
import { Failed, Reading } from './compliance-parts.js';
import { Env, onlyProvider, ProviderPicks, Repo } from './deploy-parts.js';
import { DeployAdd } from './DeployAdd.js';
import { DeployConnect, WorkspacePicks } from './DeployConnect.js';
import { DeployPlanCard } from './DeployPlanCard.js';
import { DeployRules } from './DeployRules.js';
import { HostItem, HostMenu } from './HostMenu.js';

/**
 * A WORKSPACE'S DEPLOYMENT TAB (Tynn #883; the pictures the owner picked, 2026-12-30: f1, f1b): where each of its repositories runs, how that
 * is, what it costs, and what waits for the person. A client of the host on every machine (use-deployment.ts): it calls no provider.
 *
 * NOTHING HERE CHANGES A PROVIDER BY ONE PRESS. Every press that would makes a plan, which the person reads with its prices before they say yes.
 * What nobody knows is said so: a grey light, "Not known", never green and never 0.
 */
interface AskOne { readonly name: string; /** `label`: what the words are for, in a word or two. */ run(text: string, label: string): void }
export interface DeployTabProps {
    readonly bridge: DeployBridge | undefined;
    readonly workspaceId: string;
    readonly touch?: boolean | undefined;
    /** Opened for one place, from elsewhere. `seq`: another opening of the same is one more. */
    readonly open?: { readonly placeId: string; readonly seq: number } | undefined;
    /** The workspace's agent, and its chat with these words ready to send. */
    readonly ask?: (AskOne & { /** Another agent of this workspace, by its name, while it is here. */ to?(name: string): AskOne | undefined }) | undefined;
    /** Saves a table for the person. Absent: this window cannot. */
    readonly onSave?: ((name: string, text: string) => void) | undefined;
}
type View = { readonly at: 'list' } | { readonly at: 'connect'; readonly provider: CloudName | null; readonly how?: ConnectHow; readonly back: 'list' | 'add' } | { readonly at: 'add'; readonly change?: string } | { readonly at: 'rules'; readonly of: RulesOf };

const LINE = 'border-[var(--border-1)]', MUTED = 'text-xs text-[var(--fg-3)]';
const DOT: Readonly<Record<Light, string>> = { green: 'bg-[var(--success)]', red: 'bg-[var(--danger)]', amber: 'bg-[var(--warning)]', grey: 'bg-[var(--fg-3)]' };
const COLS = 'grid grid-cols-[minmax(0,1fr)_112px_88px_96px_36px] items-center gap-3 px-3 @max-[680px]:grid-cols-[minmax(0,1fr)_auto_36px]';
const NARROW_OFF = '@max-[680px]:hidden', NARROW_ON = 'hidden @max-[680px]:inline';

const Commit = ({ of }: { of: string }) => <span className="font-mono text-[12px]" title={of}>{of.slice(0, 7)}</span>;

/** `bare`: the screen around it says already what it is (the phone's). */
function DeployPageFrame({ bare, right, children }: { bare: boolean; right?: ReactNode; children: ReactNode }) {
    return (
        <div data-deploy-tab="" className="@container">
            <div className="flex flex-col gap-4 px-7 py-5 @max-[680px]:px-4">
                <div className={`flex-wrap items-center gap-x-4 gap-y-2 ${bare && !right ? 'hidden' : 'flex min-h-8'}`}>{bare ? null : <h1 className="text-lg font-semibold tracking-tight">Deployment</h1>}<span className="ml-auto flex flex-wrap items-center gap-2">{right}</span></div>
                {children}
            </div>
        </div>
    );
}

const OWNERS = 'Only the owner of this computer changes things here.';

/** Somebody else's window only looks here, whatever control it has of the rest (Tynn #883): every part under this reads it as it reads a window that only looks. */
export function DeployTab(props: DeployTabProps) {
    const host = useDeployment(props.bridge, props.workspaceId), looking = useOnlyLook(), { reading } = host;
    return <OnlyLookProvider reason={reading.state === 'ready' && !reading.is.owner ? OWNERS : looking}><Tab {...props} host={host} /></OnlyLookProvider>;
}

function Tab({ bridge, workspaceId, touch = false, open, ask, onSave, host }: DeployTabProps & { host: Deployment }) {
    const looking = useOnlyLook(), [view, go] = useState<View>({ at: 'list' });
    useEffect(() => go({ at: 'list' }), [workspaceId, open?.seq]);
    const { reading } = host;
    if (reading.state === 'reading') return <DeployPageFrame bare={touch}><Reading /></DeployPageFrame>;
    if (reading.state === 'failed') return <DeployPageFrame bare={touch}><Failed data-deploy-failed="" reason={reading.reason} onAgain={host.again} touch={touch} /></DeployPageFrame>;
    const { page, here, guest } = reading.is, may = looking === null && !guest;
    if (may && view.at === 'rules') return <DeployPageFrame bare={touch} right={<Button type="button" size={touch ? 'md' : 'sm'} variant="ghost" icon="x" aria-label="Close" data-action="close" onClick={() => go({ at: 'list' })} />}><DeployRules page={page} start={view.of} act={host.act} touch={touch} /></DeployPageFrame>;
    if (may && view.at === 'connect') return <DeployPageFrame bare={touch}><DeployConnect page={page} here={here} workspaceId={workspaceId} act={host.act} start={view.provider} how={view.how} touch={touch} onClose={() => go({ at: view.back })} /></DeployPageFrame>;
    const changed = view.at === 'add' && view.change !== undefined ? page.places.find((p) => p.id === view.change) ?? null : undefined;
    if (may && view.at === 'add' && changed !== null) return <DeployPageFrame bare={touch}><DeployAdd ask={ask} change={changed} page={page} bridge={bridge!} workspaceId={workspaceId} act={host.act} touch={touch} onConnect={() => go({ at: 'connect', provider: null, back: 'add' })} onClose={() => go({ at: 'list' })} /></DeployPageFrame>;
    if (page.accounts.length === 0 && page.places.length === 0) return may ? <DeployPageFrame bare={touch}><Empty page={page} touch={touch} onPick={(provider) => go({ at: 'connect', provider, back: 'list' })} /></DeployPageFrame> : <DeployPageFrame bare={touch}><LookLine why={looking} /><p className="text-[13px] text-[var(--fg-3)]">Nothing is deployed from this workspace.</p></DeployPageFrame>;
    return <List at={open} host={host} page={page} may={may} guest={guest} looking={looking} bridge={bridge!} workspaceId={workspaceId} touch={touch} ask={may ? ask : undefined} onSave={guest ? undefined : onSave} go={go} />;
}

const LookLine = ({ why }: { why: string | null }) => (why === null ? null : <p data-deploy-read-only="" className="flex items-center gap-2 text-[13px] text-[var(--fg-2)]"><Icon name="eye" size="sm" />{why}</p>);

/** a. Nothing is connected yet. */
function Empty({ page, touch, onPick }: { page: DeployPage; touch: boolean; onPick: (provider: CloudName) => void }) {
    const only = onlyProvider(page);
    return (
        <Card className="max-w-3xl">
            <div data-deploy-empty="" className="flex flex-col gap-4">
                <div className="flex flex-col gap-1"><h2 className="text-[15px] font-medium">{only === null ? 'Where does this workspace run?' : `Deploy to ${only}`}</h2><p className="text-[13px] text-[var(--fg-3)]">{only === null ? 'Pick one to connect it.' : 'Connect your account.'} Genie makes nothing there until you approve it.</p></div>
                {page.problem === null ? null : <p role="alert" className="text-[13px] text-[var(--danger)]">{page.problem}</p>}
                <ProviderPicks page={page} touch={touch} onPick={onPick} />
            </div>
        </Card>
    );
}

interface ListProps { at: DeployTabProps['open']; host: Deployment; page: DeployPage; may: boolean; guest: boolean; looking: string | null; bridge: DeployBridge; workspaceId: string; touch: boolean; ask: DeployTabProps['ask']; onSave: DeployTabProps['onSave']; go: (view: View) => void }
function List({ at, host, page, may, guest, looking, bridge, workspaceId, touch, ask, onSave, go }: ListProps) {
    const press = usePressing(host.act), size = touch ? 'md' : 'sm', clock = useNow(true, undefined, 30_000), [open, setOpen] = useState<string | null>(at?.placeId ?? null), saving = useRef(false), [record, setRecord] = useState<{ readonly busy: boolean; readonly no: string | null }>({ busy: false, no: null });
    const seen = (id: string): PlaceNow | null => { const now = host.now.get(id); return typeof now === 'object' ? now : null; };
    const states = new Map(page.places.map((p) => [p.id, placeState(p, seen(p.id), page.plans.some((plan) => plan.placeId === p.id))] as const));
    const places = useSteadyOrder(page.places, (p) => states.get(p.id)!.light, page.places.every((p) => host.now.has(p.id)));
    const ended = page.accounts.filter((a) => a.status === 'sign-in-again'), costs = page.accounts.map((a) => { const c = host.costs.get(a.id); return typeof c === 'object' ? c : null; });
    useEffect(() => { if (!at) return; setOpen(at.placeId); document.querySelector(`[data-deploy-place="${CSS.escape(at.placeId)}"]`)?.scrollIntoView({ block: 'nearest' }); }, [at?.placeId, at?.seq]);
    // The plan a press made stands above the list: it is brought before the person who asked for it.
    useEffect(() => { if (press.plan !== null) document.querySelector(`[data-deploy-waiting="${CSS.escape(press.plan)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [press.plan]);
    const save = async (): Promise<void> => {
        if (saving.current) return;
        saving.current = true; setRecord({ busy: true, no: null });
        const got = await bridge.record(workspaceId).catch((error: unknown) => ({ ok: false as const, reason: error instanceof Error ? error.message : String(error) }));
        saving.current = false; setRecord({ busy: false, no: got.ok ? null : got.reason });
        if (got.ok) onSave?.('deployments.csv', got.csv);
    };
    return (
        <DeployPageFrame bare={touch} right={may ? <>
            <Button type="button" size={size} icon="sliders-horizontal" data-action="rules" onClick={() => go({ at: 'rules', of: { of: 'workspace' } })}>Rules</Button>
            <Button type="button" size={size} icon="plus" data-action="connect" onClick={() => go({ at: 'connect', provider: null, back: 'list' })}>Connect</Button>
            <Button type="button" size={size} color="blue" icon="rocket" data-action="add" onClick={() => go({ at: 'add' })}>Deploy</Button>
        </> : null}>
            <LookLine why={looking} />
            {page.problem === null ? null : <Callout color="red" role="alert" icon={<Icon name="circle-alert" size="sm" />}><p className="text-[13px]">{page.problem}</p></Callout>}
            {ended.map((a) => <NeedsYou key={a.id} account={a} touch={touch} onAgain={may ? () => go({ at: 'connect', provider: a.provider, how: a.how, back: 'list' }) : null} />)}
            {press.refused && !press.refused.key.includes(':') ? <Callout color="red" role="alert" icon={<Icon name="circle-alert" size="sm" />}><p className="text-[13px]">{press.refused.reason}</p></Callout> : null}
            {press.says ? <Callout color="blue" role="status" icon={<Icon name="info" size="sm" />}><div className="flex flex-wrap items-center gap-3 text-[13px]"><p className="min-w-52 flex-1">{press.says.text}</p>{press.says.pageUrl === null ? null : <Button type="button" size="sm" href={press.says.pageUrl} target="_blank" rel="noreferrer" iconTrailing="external-link">Open it</Button>}<Button type="button" size="xs" variant="ghost" icon="x" aria-label="Close" onClick={press.putAway} /></div></Callout> : null}
            {page.plans.map((plan) => <Waiting key={plan.id} plan={plan} workspaceId={workspaceId} press={press} touch={touch} ask={ask} />)}
            <div data-deploy-places="" className={`rounded-lg border ${LINE}`}>
                <div className={`${COLS} border-b py-2 text-[11px] font-medium uppercase tracking-wide text-[var(--fg-3)] ${NARROW_OFF} ${LINE}`}><span>Service</span><span>Health</span><span>Last deploy</span><span className="text-right">{guest ? '' : 'This month'}</span><span /></div>
                <ul className="divide-y divide-[var(--border-1)]">
                    {places.map((place) => {
                        const account = page.accounts.find((a) => a.id === place.accountId), twin = account !== undefined && page.accounts.some((a) => a.id !== account.id && a.provider === account.provider);
                        return <Row key={place.id} place={place} account={twin && account.label !== '' ? account.label : null} destroys={cannotDestroy(account)} state={states.get(place.id)!} now={host.now.get(place.id)} costs={guest ? null : costOf(host.costs.get(place.accountId), place.id)} clock={clock} may={may} guest={guest} touch={touch} press={press} open={open === place.id}
                            onOpen={() => setOpen((was) => (was === place.id ? null : place.id))} onRules={() => go({ at: 'rules', of: { of: 'place', placeId: place.id } })} onChange={() => go({ at: 'add', change: place.id })} bridge={bridge} workspaceId={workspaceId} ask={ask} ended={page.ended.find((e) => e.placeId === place.id)?.said ?? null} />;
                    })}
                </ul>
                {places.length === 0 ? <p data-deploy-none="" className="px-3 py-6 text-center text-[13px] text-[var(--fg-3)]">Nothing runs from here yet.</p> : null}
            </div>
            {guest || page.accounts.length === 0 ? null : (
                <section data-deploy-accounts="" className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-baseline gap-x-3"><h2 className="text-sm font-medium">Accounts</h2><span data-deploy-sum="" className={`ml-auto tabular-nums ${MUTED}`}>{page.accounts.some((a) => a.costs && !host.costs.has(a.id)) ? '' : allCostsWords(costs)}</span></div>
                    <ul className={`divide-y divide-[var(--border-1)] rounded-lg border ${LINE}`}>{page.accounts.map((a) => <Account key={a.id} account={a} workspaces={page.workspaces} costs={host.costs.get(a.id)} clock={clock} may={may} touch={touch} press={press} used={page.places.some((p) => p.accountId === a.id)} />)}</ul>
                </section>
            )}
            {onSave ? <div className="flex flex-wrap items-center gap-3"><Button type="button" size={size} variant="ghost" icon="download" loading={record.busy} data-action="record" onClick={() => { void save(); }}>Save the record</Button>{record.no === null ? null : <p role="alert" data-deploy-record-refused="" className="min-w-40 flex-1 text-[13px] text-[var(--danger)] [overflow-wrap:anywhere]">{record.no}</p>}</div> : null}
        </DeployPageFrame>
    );
}

/** What is broken first, as it was when the page was opened: after that a row stays where it is, so nothing moves under the mouse. */
function useSteadyOrder(places: readonly PagePlace[], light: (p: PagePlace) => Light, known: boolean): PagePlace[] {
    const had = useRef<readonly string[]>([]);
    const now = inOrder(places, light, had.current);
    useEffect(() => { if (known) had.current = now.map((p) => p.id); });
    return known || had.current.length > 0 ? now : [...places];
}

type Cost = { readonly says: string; readonly days: readonly number[]; readonly known: boolean };
function costOf(costs: AccountCosts | string | undefined, placeId: string): Cost {
    const mine = typeof costs === 'object' ? costs.places[placeId] : undefined;
    return mine ? { says: moneyList(mine.spent), days: mine.days, known: true } : { says: 'Not known', days: [], known: false };
}

/** An account that needs the person stands above everything (f1b). */
function NeedsYou({ account, touch, onAgain }: { account: PageAccount; touch: boolean; onAgain: (() => void) | null }) {
    return (
        <Callout color="amber" icon={<Icon name="triangle-alert" size="sm" />} data-deploy-needs-you={account.id}>
            <div className="flex flex-wrap items-center gap-3 text-[13px]"><p className="min-w-52 flex-1"><span className="font-medium">{[CLOUD_NAMES[account.provider], account.label].filter((x) => x !== '').join(', ')}: {endedWords(account)}.</span> What runs there goes on running. Genie cannot see or deploy it.</p>
                {onAgain ? <Button type="button" size={touch ? 'md' : 'sm'} color="blue" data-action="sign-in-again" onClick={onAgain}>{account.how === 'key' ? 'Give a new key' : 'Sign in again'}</Button> : null}</div>
        </Callout>
    );
}

/** A plan that waits, drawn as on the Deck. */
function Waiting({ plan, workspaceId, press, touch, ask }: { ask: DeployTabProps['ask']; plan: PagePlan; workspaceId: string; press: Pressing; touch: boolean }) {
    // It stands here, so it is no card over this page as well.
    const item = useMemo((): DeckItem => ({ id: `${DEPLOY_DECK_PREFIX}${plan.id}`, source: 'agent-question', agentId: null, agentName: null, workspaceId, title: plan.title, blocking: false, priority: 'high', at: plan.at, forwardedFrom: null, answer: { kind: 'inline', options: [] }, deploy: plan.view, ...(plan.said === null ? {} : { why: plan.said }) }), [plan, workspaceId]);
    useOnPage([item]);
    const whom = (plan.agent === null ? undefined : ask?.to?.(plan.agent)) ?? ask, key = `plan:${plan.id}`, [answer, setAnswer] = useState<string | null>(null);
    return (
        <Card data-deploy-waiting={plan.id} className="max-w-3xl border-[var(--warning)]">
            <DeployPlanCard item={item} plan={plan.view} touch={touch} ask={whom ? { name: whom.name, run: () => whom.run(askAboutPlan(plan), 'About this plan') } : undefined} refusal={press.refused?.key === key ? press.refused.reason : null} answering={press.busy === key ? answer : null}
                onAnswer={(answered, option) => { setAnswer(option); void press.press(key, option === DEPLOY_REJECT ? { do: 'reject', planId: plan.id } : { do: 'approve', planId: plan.id, typed: answered.typed ?? [], manage: option === DEPLOY_APPROVE_MANAGE }); }} />
        </Card>
    );
}

interface RowProps { place: PagePlace; account: string | null; /** Why nothing of it can be destroyed from here. */ destroys: string | null; state: PlaceState; now: PlaceNow | string | undefined; costs: Cost | null; clock: number; may: boolean; guest: boolean; touch: boolean; press: Pressing; open: boolean; onOpen: () => void; onRules: () => void; onChange: () => void; bridge: DeployBridge; workspaceId: string; ask: DeployTabProps['ask']; ended: string | null }
function Row({ place, account, destroys, state, now, costs, clock, may, guest, touch, press, open, onOpen, onRules, onChange, bridge, workspaceId, ask, ended }: RowProps) {
    const seen = typeof now === 'object' ? now : null, last = lastDeploy(seen), asked = now !== undefined || !place.made, bad = state.light === 'red';
    /** Made, and nothing runs there: the one thing to do with it stands where it is seen. */
    const first = may && ended === null && place.made && state.light === 'grey' && seen?.deploys?.length === 0;
    const refused = press.refused?.key.endsWith(`:${place.id}`) ? press.refused.reason : null;
    return (
        <li data-deploy-place={place.id} data-light={asked ? state.light : 'asking'}>
            <div className={`${COLS} min-h-15 py-2`}>
                <Button size="xs" labelClassName="contents" type="button" aria-expanded={open} data-action="open-place" onClick={onOpen} className="flex h-auto min-w-0 items-center justify-start gap-3 whitespace-normal rounded-md border-0 bg-transparent p-0 text-left font-normal shadow-none hover:bg-[var(--bg-2)] dark:bg-transparent dark:hover:bg-[var(--bg-2)]">
                    <CloudMark of={place.provider} />
                    <span className="flex min-w-0 flex-col gap-1">
                        <span className="text-sm font-medium [overflow-wrap:anywhere]">{place.name}</span>
                        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">{place.environment === null ? null : <Env of={place.environment} />}{place.repo === null ? null : <Repo of={place.repo} />}</span>
                        {account === null ? null : <span className={`[overflow-wrap:anywhere] ${MUTED}`}>{CLOUD_NAMES[place.provider]}, {account}</span>}
                        {costs === null || !place.made ? null : <span data-deploy-cost="" className={`${NARROW_ON} tabular-nums ${MUTED}`}>{costs.known ? `Cost this month: ${costs.says}` : 'Cost not known'}</span>}
                    </span>
                </Button>
                <span data-deploy-health="" className="flex items-center gap-2 text-[13px]" title={seen?.health.why ?? (typeof now === 'string' ? now : undefined)}>
                    <span className={`size-2 shrink-0 rounded-full ${asked ? DOT[state.light] : `animate-pulse ${DOT.grey}`}`} />
                    <span className={bad ? 'text-[var(--danger)]' : ''}>{asked ? state.says : ''}</span>
                </span>
                <span data-deploy-last="" className={`flex flex-col whitespace-nowrap text-[13px] ${NARROW_OFF}`}>{last?.commit ? <Commit of={last.commit} /> : null}<span className={MUTED}>{agoWords(last?.at ?? null, clock)}</span></span>
                <span className={`flex flex-col items-end gap-1 ${NARROW_OFF}`}>{costs === null ? null : <><span className={`text-[13px] tabular-nums ${costs.known ? '' : 'text-[var(--fg-3)]'}`}>{costs.says}</span>{costs.days.length > 1 ? <Chart.Sparkline data={[...costs.days]} width={80} height={14} color="var(--fg-3)" /> : null}</>}</span>
                {guest ? <span /> : <Menu place={place} now={seen} first={first} destroys={destroys} may={may} touch={touch} press={press} onOpen={onOpen} onRules={onRules} onChange={onChange} onVersion={ask && place.made && place.repo !== null ? { name: ask.name, run: () => ask.run(askForVersion({ name: place.name, environment: place.environment, at: CLOUD_NAMES[place.provider], accountId: place.accountId, account: account ?? '', placeId: place.id, repo: place.repo }), 'Another version') } : null} />}
            </div>
            {first ? (
                <div data-deploy-first="" className="flex flex-wrap items-center gap-3 px-3 pb-3 text-[13px] text-[var(--fg-2)]">
                    <span className="min-w-40 flex-1">Nothing is deployed here yet.</span>
                    <Button type="button" size={touch ? 'md' : 'sm'} color="blue" icon="rocket" data-action="first-deploy" loading={press.busy === `deploy:${place.id}`} onClick={() => { void press.press(`deploy:${place.id}`, { do: 'deploy', placeId: place.id, commit: null }); }}>Deploy</Button>
                </div>
            ) : null}
            {refused === null ? null : <p role="alert" data-deploy-refused="" className="px-3 pb-3 text-[13px] text-[var(--danger)]">{refused}</p>}
            {open ? <Detail first={first} place={place} state={state} now={now} may={may} guest={guest} touch={touch} press={press} bridge={bridge} workspaceId={workspaceId} ask={ask} ended={ended} clock={clock} onChange={onChange} /> : null}
        </li>
    );
}

/** What goes when this one goes, by what it is. The other things of it stay, each with a line of its own. */
function destroyWords({ kind, name }: PlaceNow['own'][number], own: PlaceNow['own']): string {
    const it = `“${name}”`;
    switch (kind) {
        case 'environment': return `Destroy the environment ${it} and what runs in it`;
        case 'app': return `Destroy the application ${it} and ${own.some((one) => one.kind === 'environment') ? 'all its environments' : 'what runs in it'}`;
        case 'service': return `Destroy only the service ${it}`;
        case 'database': return `Destroy the database ${it} with its data`;
        case 'cache': return `Destroy the cache ${it} with what it holds`;
        case 'bucket': return `Destroy the bucket ${it} with its files`;
        default: return `Destroy the ${kind} ${it}`;
    }
}
/** Why there is no way to destroy. Null: there may be one, also where the provider does not say what the sign-in may do. */
const cannotDestroy = (account: PageAccount | undefined): string | null => (account?.may.some((c) => c.capability === 'destroy' && c.access === 'denied') ? `This ${account.how === 'key' ? 'key' : 'sign-in'} may not destroy anything.` : null);

/** What can be done with it; what cannot be done with this one is not in it. */
function Menu({ place, now, first, destroys, may, touch, press, onOpen, onRules, onChange, onVersion }: { /** Any version but the newest is an agent's to look up. */ onVersion: { readonly name: string; run(): void } | null; /** It has its own button for the first deploy. */ first: boolean; destroys: string | null; place: PagePlace; now: PlaceNow | null; may: boolean; touch: boolean; press: Pressing; onOpen: () => void; onRules: () => void; onChange: () => void }) {
    const back = backTo(now), at = CLOUD_NAMES[place.provider], open = (url: string): void => { window.open(url, '_blank', 'noreferrer'); }, acts = may && !place.working, own = now?.own ?? [];
    return (
        <HostMenu asks={[{ action: 'deploy.plan', of: place.id }, { action: 'deploy.forget', of: place.id }]}>{({ busy }) => (
            <Dropdown placement="bottom-end">
                <Dropdown.Trigger><Button type="button" size={touch ? 'md' : 'xs'} variant="ghost" icon="ellipsis" loading={busy} data-action="place-menu" aria-label={`What to do with ${place.name}`} /></Dropdown.Trigger>
                <Dropdown.Items className="min-w-52">
                    {acts && place.made && !first ? <HostItem action="deploy.plan" of={place.id} run={() => press.run({ do: 'deploy', placeId: place.id, commit: null })}><MenuLine icon="rocket">Deploy the newest version</MenuLine></HostItem> : null}
                    {acts && back ? <HostItem action="deploy.plan" of={place.id} run={() => press.run({ do: 'go-back', placeId: place.id, deployId: back.id })}><MenuLine icon="undo-2">Go back to {back.commit?.slice(0, 7) ?? 'the one before'}</MenuLine></HostItem> : null}
                    {acts && onVersion ? <Dropdown.Item onClick={onVersion.run}><MenuLine icon="message-square">Ask {onVersion.name} for another version</MenuLine></Dropdown.Item> : null}
                    <Dropdown.Item onClick={onOpen}><MenuLine icon="scroll-text">Log and versions</MenuLine></Dropdown.Item>
                    {acts ? <Dropdown.Item onClick={onChange}><MenuLine icon="settings">{place.made ? 'Change its settings' : 'Set it up'}</MenuLine></Dropdown.Item> : null}
                    {may ? <Dropdown.Item onClick={onRules}><MenuLine icon="sliders-horizontal">Rules</MenuLine></Dropdown.Item> : null}
                    {now?.url ? <Dropdown.Item onClick={() => open(now.url!)}><MenuLine icon="globe">Open it</MenuLine></Dropdown.Item> : null}
                    {now?.pageUrl ? <Dropdown.Item onClick={() => open(now.pageUrl!)}><MenuLine icon="external-link">Open at {at}</MenuLine></Dropdown.Item> : null}
                    {acts ? <Dropdown.Separator /> : null}
                    {acts ? <HostItem action="deploy.forget" of={place.id} run={() => press.run({ do: 'forget', placeId: place.id })}><MenuLine icon="eye-off">{place.made ? `Take off this list. It stays at ${at}` : 'Take off this list'}</MenuLine></HostItem> : null}
                    {acts && destroys !== null && own.length > 0 ? <p data-deploy-no-destroy="" className={`px-3 py-1.5 ${MUTED}`}>{destroys}</p> : null}
                    {acts && destroys === null ? own.map((one) => <HostItem key={one.id} action="deploy.plan" of={place.id} danger run={() => press.run({ do: 'destroy', placeId: place.id, ids: [one.id] })}><MenuLine icon="trash-2">{destroyWords(one, own)}</MenuLine></HostItem>) : null}
                </Dropdown.Items>
            </Dropdown>
        )}</HostMenu>
    );
}
const MenuLine = ({ icon, children }: { icon: string; children: ReactNode }) => <span className="flex items-center gap-2"><Icon name={icon} size="xs" className="shrink-0" /><span>{children}</span></span>;

/** e. One place, opened: what is wrong, its log, and the way on. */
function Detail({ first, place, state, now, may, guest, touch, press, bridge, workspaceId, ask, ended, clock, onChange }: Pick<RowProps, 'onChange' | 'place' | 'state' | 'now' | 'may' | 'guest' | 'touch' | 'press' | 'bridge' | 'workspaceId' | 'ask' | 'ended' | 'clock'> & { /** That nothing is deployed is said beside its button. */ first: boolean }) {
    const seen = typeof now === 'object' ? now : null, live = liveDeploy(seen), back = backTo(seen), size = touch ? 'md' : 'sm', at = CLOUD_NAMES[place.provider];
    // The log that says what is wrong: of the deploy that failed, else what it writes while it runs, else of its last deploy.
    const last = seen?.deploys?.[0] ?? null, of = state.failed ? (seen?.logs.build ? state.failed.id : undefined) : seen?.logs.run && place.made ? null : seen?.logs.build && last ? last.id : undefined;
    const log = useLog(bridge, workspaceId, place.id, guest ? undefined : of);
    const why = state.failed ? state.failed.why ?? 'The deploy failed.' : state.down ? seen!.health.why : null;
    const words = (): string => [`${place.name}${place.environment === null ? '' : `, ${place.environment}`}, at ${at}: ${why ?? ended ?? ''}`, 'Find out why and mend it in the repository. Then ask me to deploy it again.', ...(log.lines.length === 0 ? [] : ['Its log:', ...log.lines.slice(-20).map((l) => l.text)])].join('\n');
    return (
        <div data-deploy-detail={place.id} className={`flex flex-col gap-3 border-t px-3 py-3 ${LINE}`}>
            {typeof now === 'string' ? <Callout color="amber" icon={<Icon name="circle-help" size="sm" />}><p className="text-[13px]"><span className="font-medium">Genie does not know how it is.</span> {now}</p></Callout>
                : why !== null ? <Callout color="red" icon={<Icon name="circle-alert" size="sm" />}><p className="text-[13px] [overflow-wrap:anywhere]"><span className="font-medium">{state.down ? 'It is live and does not answer.' : why}</span> {state.down ? why : live?.commit ? <><Commit of={live.commit} /> is still live.</> : null}</p></Callout>
                : ended !== null ? <Callout color="amber" icon={<Icon name="circle-alert" size="sm" />}><p className="text-[13px] [overflow-wrap:anywhere]">{ended}</p></Callout>
                : seen && !first ? <p className="text-[13px] text-[var(--fg-2)]">{seen.health.why}</p> : null}
            {seen?.apart && !place.working ? <Callout color="amber" icon={<Icon name="circle-alert" size="sm" />}><p data-deploy-apart="" className="text-[13px] [overflow-wrap:anywhere]">{seen.apart.says}</p></Callout> : null}
            {of === undefined || guest ? null : log.failed !== null ? <p className={MUTED}>{log.failed}</p> : (
                <pre data-deploy-log="" tabIndex={0} className={`max-h-48 overflow-auto rounded-md border bg-[var(--bg-0)] p-3 font-mono text-[12px] leading-5 text-[var(--fg-2)] ${LINE}`}>{log.lines.length === 0 ? (log.asking ? 'Reading the log' : 'The log is empty.') : log.lines.map((l, i) => <span key={i} className={`block whitespace-pre-wrap [overflow-wrap:anywhere] ${/\b(?:error|fatal|refused|cannot|failed)\b/i.test(l.text) ? 'text-[var(--danger)]' : ''}`}>{l.at === null ? '' : `${new Date(l.at).toLocaleTimeString([], { hour12: false })}  `}{l.text}</span>)}</pre>
            )}
            {seen?.deploys && seen.deploys.length > 0 ? <Versions deploys={seen.deploys} clock={clock} may={may && !place.working} touch={touch} busy={press.busy} onBack={(d) => { void press.press(`back:${place.id}`, { do: 'go-back', placeId: place.id, deployId: d.id }); }} /> : null}
            <div className="flex flex-wrap items-center gap-2">
                {may && state.down && back ? <Button type="button" size={size} color="blue" icon="undo-2" loading={press.busy === `back:${place.id}`} onClick={() => { void press.press(`back:${place.id}`, { do: 'go-back', placeId: place.id, deployId: back.id }); }}>Go back to {back.commit?.slice(0, 7) ?? 'the one before'}</Button> : null}
                {ask && (why !== null || ended !== null) ? <Button type="button" size={size} {...(state.down && back ? {} : { color: 'blue' as const })} icon="message-square" data-action="ask-agent" onClick={() => ask.run(words(), 'Mend the deploy')}>Let {ask.name} mend it</Button> : null}
                {may && state.failed ? <Button type="button" size={size} icon="rotate-ccw" loading={press.busy === `deploy:${place.id}`} onClick={() => { void press.press(`deploy:${place.id}`, { do: 'deploy', placeId: place.id, commit: state.failed!.commit }); }}>Try again</Button> : null}
                {may && seen?.apart && !state.failed && !place.working ? <Button type="button" size={size} icon="rotate-ccw" loading={press.busy === `deploy:${place.id}`} onClick={() => { void press.press(`deploy:${place.id}`, { do: 'deploy', placeId: place.id, commit: seen.apart!.commit }); }}>Deploy again</Button> : null}
                {may && ended !== null && !state.failed && !seen?.apart && !place.working ? (place.made
                    ? <Button type="button" size={size} icon="rotate-ccw" loading={press.busy === `deploy:${place.id}`} onClick={() => { void press.press(`deploy:${place.id}`, { do: 'deploy', placeId: place.id, commit: null }); }}>Try again</Button>
                    : <Button type="button" size={size} icon="settings" data-action="set-up" onClick={onChange}>Set it up again</Button>) : null}
                {seen?.pageUrl ? <Button type="button" size={size} variant="ghost" href={seen.pageUrl} target="_blank" rel="noreferrer" iconTrailing="external-link">Open at {at}</Button> : null}
            </div>
        </div>
    );
}

const DEPLOY_SAYS: Readonly<Record<SeenDeploy['state'], string>> = { waiting: 'Waiting', building: 'Deploying', live: 'Live', failed: 'Failed', cancelled: 'Stopped', replaced: 'Was live', unknown: 'Not known' };
function Versions({ deploys, clock, may, touch, busy, onBack }: { deploys: readonly SeenDeploy[]; clock: number; may: boolean; touch: boolean; busy: string | null; onBack: (d: SeenDeploy) => void }) {
    const liveAt = deploys.findIndex((d) => d.state === 'live');
    return (
        <ul data-deploy-versions="" className={`divide-y divide-[var(--border-1)] rounded-md border ${LINE}`}>
            {deploys.slice(0, 5).map((d, i) => (
                <li key={d.id} className="flex min-h-9 items-center gap-3 px-3 py-1 text-[13px]">
                    {d.commit === null ? null : <Commit of={d.commit} />}<span className={d.state === 'failed' ? 'text-[var(--danger)]' : d.state === 'live' ? 'font-medium' : 'text-[var(--fg-3)]'}>{DEPLOY_SAYS[d.state]}</span><span className={`ml-auto ${MUTED}`}>{agoWords(d.at, clock)}</span>
                    {may && d.goBack && liveAt >= 0 && i > liveAt ? <Button type="button" size={touch ? 'md' : 'xs'} variant="ghost" icon="undo-2" disabled={busy !== null} aria-label={`Go back to ${d.commit?.slice(0, 7) ?? 'this version'}`} onClick={() => onBack(d)}>Go back</Button> : null}
                </li>
            ))}
        </ul>
    );
}

/** What an account may cost a month: typed, in the money its provider bills in. */
function AccountBudget({ account, money, touch, press, onClose }: { account: PageAccount; money: string; touch: boolean; press: Pressing; onClose: () => void }) {
    const form = useFormHere('deploy-budget', account.id), [amount, setAmount] = form.field('amount', account.budget?.amount ?? ''), [currency, setCurrency] = form.field('currency', account.budget?.currency ?? money), size = touch ? 'md' : 'sm', key = `account:${account.id}`, budget = { amount, currency };
    const save = (to: typeof budget | null): void => { void press.press(key, { do: 'budget', accountId: account.id, budget: to }).then((done) => { if (done?.ok) cancel(); }); };
    const cancel = (): void => { form.drop(); onClose(); };
    return (
        <div data-deploy-budget="" className={`flex flex-col gap-3 rounded-md border px-3 py-3 ${LINE}`}>
            <div className="grid max-w-sm grid-cols-[minmax(0,1fr)_6rem] gap-3"><Input size={size} label="A month" inputMode="decimal" value={amount} onValueChange={(to) => setAmount(to.replace(/[^0-9.]/g, ''))} /><Input size={size} label="Money" maxLength={3} value={currency} onValueChange={(to) => setCurrency(to.toUpperCase().replace(/[^A-Z]/g, ''))} /></div>
            <p className={MUTED}>Genie tells you at 80% and at 100%. It stops nothing, and {CLOUD_NAMES[account.provider]} itself is not told.</p>
            <span className="flex flex-wrap gap-2"><Button type="button" size={size} color="blue" loading={press.busy === key} disabled={!isBudget(budget)} data-action="save-budget" onClick={() => save(budget)}>Save</Button>{account.budget ? <Button type="button" size={size} disabled={press.busy === key} onClick={() => save(null)}>Take it away</Button> : null}<Button type="button" size={size} variant="ghost" onClick={cancel}>Cancel</Button></span>
        </div>
    );
}

/** Who may use a connected account: one more, or one less, at any time. */
function ShareAccount({ account, workspaces, touch, press, onClose }: { account: PageAccount; workspaces: DeployPage['workspaces']; touch: boolean; press: Pressing; onClose: () => void }) {
    const [picked, pick] = useState<readonly string[]>(account.workspaces), size = touch ? 'md' : 'sm', key = `account:${account.id}`;
    return (
        <div data-deploy-share="" className={`flex flex-col gap-3 rounded-md border px-3 py-3 ${LINE}`}>
            <WorkspacePicks workspaces={workspaces} picked={picked} onPick={pick} touch={touch} />
            <span className="flex gap-2"><Button type="button" size={size} color="blue" loading={press.busy === key} disabled={picked.length === 0} onClick={() => { void press.press(key, { do: 'share', accountId: account.id, workspaces: picked }).then((done) => { if (done?.ok) onClose(); }); }}>Save</Button><Button type="button" size={size} onClick={onClose}>Cancel</Button></span>
        </div>
    );
}

interface Log { readonly lines: LogLines['lines']; readonly asking: boolean; readonly failed: string | null }
/** `of` undefined: there is none to read. */
function useLog(bridge: DeployBridge, workspaceId: string, placeId: string, of: string | null | undefined): Log {
    const [log, setLog] = useState<Log>({ lines: [], asking: true, failed: null });
    const read = useCallback(async (live: () => boolean): Promise<void> => {
        if (of === undefined) return;
        const got = await bridge.logs(workspaceId, placeId, of, null).catch((error: unknown) => ({ ok: false as const, reason: error instanceof Error ? error.message : String(error) }));
        if (live()) setLog((was) => (got.ok ? { lines: got.page.lines, asking: false, failed: null } : { lines: was.lines, asking: false, failed: was.lines.length > 0 ? null : got.reason }));
    }, [bridge, workspaceId, placeId, of]);
    useEffect(() => { let here = true; setLog({ lines: [], asking: true, failed: null }); void read(() => here); return () => { here = false; }; }, [read]);
    return log;
}

function Account({ account, workspaces, costs, clock, may, touch, press, used }: { account: PageAccount; workspaces: DeployPage['workspaces']; costs: AccountCosts | string | undefined; clock: number; may: boolean; touch: boolean; press: Pressing; used: boolean }) {
    const out = account.status === 'sign-in-again', ended = endedWords(account), allows = account.may.filter((c) => c.access === 'allowed').map((c) => CAPABILITY_WORDS[c.capability].toLowerCase()), known = typeof costs === 'object' ? costs : null, [asks, setAsks] = useState<'share' | 'budget' | 'end' | null>(null), share = account.budget && known ? budgetUsed(known.spent, account.budget) : 0;
    const asOf = known === null ? null : known.asOf ?? new Date(known.readAt).toISOString(), old = asOf !== null && clock - Date.parse(asOf) > COSTS_OLD_MS, refused = press.refused?.key === `account:${account.id}` ? press.refused.reason : null;
    return (
        <li data-deploy-account={account.id} className="flex flex-col gap-2 px-3 py-2">
            <div className="flex min-h-10 items-center gap-3">
                <CloudMark of={account.provider} />
                <div className="flex min-w-0 flex-1 flex-col">
                    <span className="text-sm font-medium">{CLOUD_NAMES[account.provider]}</span><span className="text-[13px] text-[var(--fg-2)] [overflow-wrap:anywhere]">{account.label}</span>
                    {out ? <span className="text-xs text-[var(--danger)]">{ended[0]!.toUpperCase()}{ended.slice(1)}</span> : <span className={MUTED}>Allows: {allows.join(', ') || 'not known'}</span>}
                    {account.warnings.filter((w) => w.kind !== 'sign-in-again' && w.kind !== 'another-account').map((w) => <span key={w.kind} data-deploy-warning={w.kind} className="text-xs text-[var(--warning)]">{w.says}</span>)}
                    {known?.notRead?.map((says) => <span key={says} data-deploy-not-read="" className={`${MUTED} [overflow-wrap:anywhere]`}>{says}</span>)}
                </div>
                <div className="shrink-0 text-right">
                    <p className={`text-sm tabular-nums ${known ? 'font-semibold' : 'text-[var(--fg-3)]'}`} title={typeof costs === 'string' ? costs : undefined}>{known ? (known.spent.length === 0 ? (known.notRead ? 'Not known' : 'Nothing yet') : `${known.notRead ? 'At least ' : ''}${moneyList(known.spent)}`) : account.costs && costs === undefined && !out ? '' : 'Not known'}</p>
                    {known === null ? null : <p className={`tabular-nums ${MUTED}`}>{old ? `as of ${givenDay(asOf!, { now: new Date(clock) })}` : known.end === null ? 'this month' : <>about {aboutWords(known.end)}<span className={NARROW_OFF}> by month end</span></>}</p>}
                    {account.budget ? <p data-deploy-used="" data-used={share} className={`text-xs tabular-nums ${share === 100 ? 'font-medium text-[var(--danger)]' : share === 80 ? 'font-medium text-[var(--warning)]' : 'text-[var(--fg-3)]'}`}>of {moneyWords(account.budget)}</p> : null}
                </div>
                {may ? (
                    <HostMenu asks={[{ action: 'deploy.check-account', of: account.id }]}>{({ busy }) => (
                        <Dropdown placement="bottom-end">
                            <Dropdown.Trigger><Button type="button" size={touch ? 'md' : 'xs'} variant="ghost" icon="ellipsis" loading={busy} data-action="account-menu" aria-label={`What to do with ${account.label}`} /></Dropdown.Trigger>
                            <Dropdown.Items className="min-w-52">
                                <Dropdown.Item onClick={() => setAsks('share')}><MenuLine icon="layout-list">Which workspaces may use it</MenuLine></Dropdown.Item>
                                <HostItem action="deploy.check-account" of={account.id} run={() => press.run({ do: 'check', accountId: account.id })}><MenuLine icon="refresh-cw">Look again what it allows</MenuLine></HostItem>
                                {account.costs ? <Dropdown.Item onClick={() => setAsks('budget')}><MenuLine icon="gauge">{account.budget ? 'Change its budget' : 'Set a budget'}</MenuLine></Dropdown.Item> : null}
                                <Dropdown.Item danger onClick={() => setAsks('end')}><MenuLine icon="log-out">Disconnect</MenuLine></Dropdown.Item>
                            </Dropdown.Items>
                        </Dropdown>
                    )}</HostMenu>
                ) : null}
            </div>
            {asks === 'share' ? <ShareAccount account={account} workspaces={workspaces} touch={touch} press={press} onClose={() => setAsks(null)} /> : null}
            {asks === 'budget' ? <AccountBudget account={account} money={known?.spent[0]?.currency ?? 'USD'} touch={touch} press={press} onClose={() => setAsks(null)} /> : null}
            {asks === 'end' ? (
                <Callout color="red" icon={<Icon name="triangle-alert" size="sm" />}><div className="flex flex-wrap items-center gap-3 text-[13px]"><p className="min-w-52 flex-1"><span className="font-medium">Disconnect {account.label} from every workspace?</span> {used ? 'What runs there goes on running. Genie cannot see or deploy it any more.' : 'Nothing here runs there.'}</p>
                    <span className="flex gap-2"><Button type="button" size={touch ? 'md' : 'sm'} color="red" data-action="disconnect" loading={press.busy === `account:${account.id}`} onClick={() => { void press.press(`account:${account.id}`, { do: 'disconnect', accountId: account.id }).then(() => setAsks(null)); }}>Disconnect</Button><Button type="button" size={touch ? 'md' : 'sm'} onClick={() => setAsks(null)}>Keep it</Button></span></div></Callout>
            ) : null}
            {refused === null ? null : <p role="alert" className="text-[13px] text-[var(--danger)]">{refused}</p>}
        </li>
    );
}
