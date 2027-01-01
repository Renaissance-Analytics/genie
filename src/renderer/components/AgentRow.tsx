import { Button, Icon, Tabs } from '@particle-academy/react-fancy';
import { useState, type ReactNode } from 'react';
import type { RowAct, RowSays } from '../../core/agent-row.js';
import type { AgentTab } from '../../core/route.js';
import type { LiveSession } from '../../core/roster.js';
import type { TimedEvent } from '../../core/stream-view.js';
import { providerLogin } from '../../core/provider-login.js';
import { AgentPulse } from './AgentPulse.js';
import { DANGER_IN_DARK, WARNING_IN_DARK } from './button-tints.js';
import { HostButton } from './HostButton.js';
import { isNo } from './HostChoice.js';
import { MoveFreshConfirm } from './MoveFreshConfirm.js';
import { BAR_ACTION } from './TopBar.js';

/** An agent's four views, where they are picked: with their words where there is room for them. */
export function AgentViews({ tabs, active, label, icon, shells, onPick }: { readonly tabs: readonly AgentTab[]; readonly active: AgentTab; readonly label: Readonly<Record<AgentTab, string>>; readonly icon: Readonly<Record<AgentTab, string>>; readonly shells: number; readonly onPick: (tab: string) => void }) {
    return (
        <span data-agent-subviews="" className="flex shrink-0 items-center rounded-md bg-[var(--bg-2)] p-0.5">
            <Tabs activeTab={active} onTabChange={onPick} variant="pills">
                <Tabs.List className="gap-0.5 bg-transparent p-0 dark:bg-transparent">
                    {tabs.map((t) => {
                        const name = t === 'shells' && shells > 0 ? `${label[t]}, ${shells} running` : label[t];
                        return (
                            <Tabs.Tab key={t} value={t} data-tab={t} aria-label={name} title={name}
                                className={`flex h-5 items-center justify-center gap-1 whitespace-nowrap rounded px-1.5 py-0 text-[11px] font-normal shadow-none ${t === active ? 'bg-[var(--bg-0)] text-[var(--fg-1)] dark:bg-[var(--bg-0)] dark:text-[var(--fg-1)]' : 'text-[var(--fg-3)] hover:text-[var(--fg-1)] dark:text-[var(--fg-3)]'}`}>
                                <Icon name={icon[t]} size="xs" />
                                <span className="@max-[640px]:hidden">{label[t]}</span>
                                {/* How many run now, seen from every view: a number, not a button. Its room is there without one, so nothing beside it moves. */}
                                {t === 'shells' ? <span {...(shells > 0 ? { 'data-shells-count': shells } : {})} className="w-[18px] text-left font-mono text-[10px] text-[var(--success)]">{shells > 99 ? '99+' : shells > 0 ? shells : null}</span> : null}
                            </Tabs.Tab>
                        );
                    })}
                </Tabs.List>
            </Tabs>
        </span>
    );
}

const TONE: Record<RowSays['tone'], string> = { warn: 'text-[var(--warning)]', bad: 'text-[var(--danger)]' };
const SMALL = 'h-5 shrink-0 whitespace-nowrap rounded-md px-2 py-0 text-[11px]';
const ACT = `${SMALL} border text-[var(--fg-1)]`;
const PLAIN = `${ACT} border-[var(--border-1)] hover:bg-[var(--bg-2)]`;
const WARNS = `${ACT} border-[var(--warning)] bg-[var(--warning)]/10 hover:bg-[var(--warning)]/20 ${WARNING_IN_DARK}`;
const BAD = `${ACT} border-[var(--danger)] bg-[var(--danger)]/10 hover:bg-[var(--danger)]/20 ${DANGER_IN_DARK}`;

export interface AgentRowActs {
    readonly onProviderLogin?: ((agentId: string) => unknown) | undefined;
    readonly onReplaceKey?: ((accountId: string) => void) | undefined;
    readonly onAccountRetry?: ((agentId: string) => unknown) | undefined;
    readonly onRestart?: (() => unknown) | undefined;
    readonly onTakeOver?: ((agentId: string) => unknown) | undefined;
    readonly onResumeLimit?: ((agentId: string) => unknown) | undefined;
    readonly onMoveNow?: ((agentId: string, options?: { readonly fresh?: boolean }) => unknown) | undefined;
}

interface AgentRowProps extends AgentRowActs {
    readonly agent: { readonly id: string; readonly provider: string };
    readonly session: LiveSession | null;
    readonly views: ReactNode;
    readonly says: RowSays | null;
    readonly pill: { readonly word: string; readonly title?: string; readonly elapsed: string | null };
    readonly pillTone: string;
    readonly turn: string;
    readonly rows: readonly TimedEvent[];
    readonly working: boolean;
    readonly now: () => number;
    readonly note: { readonly kind: string; readonly text: string } | null;
    readonly takingOver: boolean;
    readonly restarting: boolean;
    /** The card of the reason has the button that answers it: that one is the page's main button, and Restart is plain. */
    readonly answered: boolean;
    readonly plan?: { readonly open: boolean; readonly onToggle: () => void } | undefined;
}

/** The button of one reason. `null`: this window cannot do it, so nothing is drawn that would do nothing. */
function Act({ act, agent, session, restarting, takingOver, answered, acts }: { readonly act: RowAct; readonly acts: AgentRowActs } & Pick<AgentRowProps, 'agent' | 'session' | 'restarting' | 'takingOver' | 'answered'>) {
    const [asks, setAsks] = useState(false);
    const { onProviderLogin, onReplaceKey, onAccountRetry, onRestart, onTakeOver, onResumeLimit, onMoveNow } = acts;
    const { id } = agent, provider = providerLogin(agent.provider)?.name ?? agent.provider, stays = session?.account?.stays;
    if (act === 'login' && onProviderLogin) return <HostButton action="agent.sign-in" of={id} size="xs" type="button" data-action="provider-login" title={`Open the ${provider} login in a window of its own; your agents come back once you are signed in`} run={() => onProviderLogin(id)} className={WARNS}>Log in</HostButton>;
    if (act === 'replace-key' && onReplaceKey && session?.keyRefused) { const { id: account, label } = session.keyRefused; return <Button size="xs" type="button" data-action="replace-key" title={`Put in another API key for ${label}. Its agents come back once there is one.`} onClick={() => onReplaceKey(account)} className={WARNS}>Replace key</Button>; }
    if (act === 'retry-account' && onAccountRetry) return <HostButton action="agent.account-retry" of={id} size="xs" type="button" data-action="account-retry" title={`Once the ${provider} account is put right: every agent it stopped comes back`} run={() => onAccountRetry(id)} className={BAD}>Try again</HostButton>;
    // What brings a Broken agent back: the colour of Genie's main buttons, which is Fancy's alone (Tynn #1720), where no other button is the answer.
    if (act === 'restart' && onRestart) return <HostButton action="agent.restart" of={id} underWay={restarting} size="xs" type="button" data-action="restart" title="Restart: same conversation; anything not yet delivered to it is sent once it is up" run={onRestart} {...(answered ? { className: PLAIN } : { color: 'blue' as const, className: SMALL })}>Restart</HostButton>;
    // Called what it is, never "terminal" (Tynn #851).
    if (act === 'open-tui' && onTakeOver) return <HostButton action="agent.take-over" of={id} underWay={takingOver} size="xs" type="button" data-action="open-tui-header" title="Open the agent’s TUI: diagnostics and logins" run={() => onTakeOver(id)} className={PLAIN}>Open TUI</HostButton>;
    if (act === 'resume-limit' && onResumeLimit) return <HostButton action="agent.resume-limit" of={id} size="xs" type="button" data-action="resume-limit" title={session?.account ? `Resume now: every agent on ${session.account.label} waiting for its rate limit goes on` : `Resume now: every ${provider} agent waiting for the rate limit goes on`} run={() => onResumeLimit(id)} className={PLAIN}>Resume now</HostButton>;
    if (act === 'move-now' && onMoveNow && stays) return (
        // It does not move by itself: Restart starts it FRESH there, asked first (MoveFreshConfirm).
        <span className="relative max-w-56 shrink-0">
            <Button size="xs" labelClassName="truncate" type="button" data-action="move-now" data-fresh="true" aria-label={`Restart on ${stays.label} now`} title={`Start it on ${stays.label} with a new chat (asked first)`} onClick={() => setAsks(true)} className={`max-w-full ${WARNS}`}>
                <span className="@max-[640px]:hidden">{`Restart on ${stays.label} now`}</span><span className="@min-[640px]:hidden">Restart there</span>
            </Button>
            {asks ? (
                <span className="absolute right-0 top-full z-50 mt-1 block w-72 whitespace-normal rounded-md bg-[var(--bg-0)] shadow-lg">
                    <MoveFreshConfirm of={id} to={stays.label} onConfirm={() => Promise.resolve(onMoveNow(id, { fresh: true })).then((r) => { if (!isNo(r)) setAsks(false); return r; })} onCancel={() => setAsks(false)} />
                </span>
            ) : null}
        </span>
    );
    return null;
}

/**
 * THE THIN ROW BETWEEN THE BAR AND THE WORK (core/agent-row.ts): its four views, the pulse and the turn, and what needs the person in the
 * pulse's place. 28 px whatever it says: nothing under it moves when a turn starts or ends.
 */
export function AgentRow({ agent, session, views, says, pill, pillTone, turn, rows, working, now, note, takingOver, restarting, answered, plan, ...acts }: AgentRowProps) {
    return (
        <div data-agent-row="" className="@container relative z-20 flex h-7 shrink-0 items-center gap-2 border-b border-[var(--border-1)] bg-[var(--bg-0)] pl-2 pr-1 text-[11px] text-[var(--fg-3)]">
            {views}
            {says !== null ? (
                <span data-row-says={says.tone} role="status" className="flex min-w-0 flex-1 items-center justify-end gap-2 @max-[640px]:gap-1.5">
                    <Icon name="circle-alert" size="xs" className={`shrink-0 ${TONE[says.tone]}`} />
                    <span data-pill={pill.word} title={says.title} className="min-w-[3.25rem] truncate text-[12px] text-[var(--fg-1)]">
                        <span className="@max-[640px]:hidden">{says.words}</span><span className="@min-[640px]:hidden">{says.short}</span>
                    </span>
                    {says.more === null ? null : <span data-row-more="" className="sr-only">{says.more}</span>}
                    {says.elapsed === null ? null : <span className="shrink-0 font-mono tabular-nums @max-[640px]:text-[10px]">{says.elapsed}</span>}
                    {says.acts.map((act) => <Act key={act} act={act} acts={acts} agent={agent} session={session} restarting={restarting} takingOver={takingOver} answered={answered} />)}
                </span>
            ) : (
                <>
                    <span {...(note ? { 'data-tab-note': note.kind, title: note.text } : {})} className="flex min-w-0 flex-1 items-center"><AgentPulse rows={rows} working={working} now={now} /></span>
                    <span data-pill={pill.word} title={pill.title ?? pill.word} className={`flex min-w-0 max-w-[60%] items-center gap-1.5 whitespace-nowrap ${pillTone}`}>
                        <span className="truncate">{turn}</span>
                        {/* A clock only while a turn runs: on an idle agent it would count up for ever. */}
                        {pill.elapsed ? <span className="shrink-0 font-mono tabular-nums">{pill.elapsed}</span> : null}
                    </span>
                </>
            )}
            {plan ? (
                <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-action="toggle-plan-column" aria-pressed={plan.open ? 'true' : 'false'} aria-label={plan.open ? 'Hide the active plan' : 'Show the active plan'} title={plan.open ? 'Hide the active plan' : 'Show the active plan'} onClick={plan.onToggle} className={`${BAR_ACTION}${plan.open ? ' text-[var(--fg-1)]' : ''}`}>
                    <Icon name={plan.open ? 'panel-right-close' : 'panel-right-open'} size="xs" />
                </Button>
            ) : null}
        </div>
    );
}
