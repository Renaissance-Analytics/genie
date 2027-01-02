import { Button, Icon, Tabs } from '@particle-academy/react-fancy';
import type { ReactNode } from 'react';
import type { RowAct, RowSays } from '../../core/agent-row.js';
import type { AgentTab } from '../../core/route.js';
import type { LiveSession } from '../../core/roster.js';
import type { TimedEvent } from '../../core/stream-view.js';
import { providerLogin } from '../../core/provider-login.js';
import { AgentPulse } from './AgentPulse.js';
import { DANGER_IN_DARK, WARNING_IN_DARK } from './button-tints.js';
import { HostButton, type HostAsk } from './HostButton.js';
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
}

interface AgentRowProps {
    readonly views: ReactNode;
    readonly says: RowSays | null;
    readonly pill: { readonly word: string; readonly title?: string; readonly elapsed: string | null };
    readonly pillTone: string;
    readonly turn: string;
    readonly rows: readonly TimedEvent[];
    readonly working: boolean;
    readonly now: () => number;
    readonly note: { readonly kind: string; readonly text: string } | null;
    /** Its buttons, one or two (core/agent-row.ts `rowActs`). */
    readonly does: readonly RowDoes[];
    /** A start with a new chat on the other account, asked for in the row or the menu: the question, under the row. */
    readonly fresh?: ReactNode;
    /** The card of the reason has the button that answers it: that one is the page's main button, and Restart is plain. */
    readonly answered: boolean;
    readonly plan?: { readonly open: boolean; readonly onToggle: () => void } | undefined;
}

/** One thing that settles a reason, drawn as the row's button or as a line of the "⋯" menu. */
export interface RowDoes {
    readonly action: string;
    readonly label: string;
    /** In a narrow row. */
    readonly short?: string;
    readonly title: string;
    readonly icon: string;
    /** What the host is asked; without it the page asks the person first. */
    readonly ask?: HostAsk;
    readonly busy?: boolean;
    readonly look?: string;
    readonly run: () => unknown;
}
/** `null`: this window cannot do it, so nothing is drawn that would do nothing. */
export function rowDoes(act: RowAct, { agent, session, restarting, takingOver, onProviderLogin, onReplaceKey, onAccountRetry, onRestart, onTakeOver, onResumeLimit, onMoveFresh }: { readonly agent: { readonly id: string; readonly provider: string }; readonly session: LiveSession | null; readonly restarting: boolean; readonly takingOver: boolean; readonly onMoveFresh?: (() => void) | undefined } & AgentRowActs): RowDoes | null {
    const { id } = agent, provider = providerLogin(agent.provider)?.name ?? agent.provider, stays = session?.account?.stays;
    switch (act) {
        case 'login': return onProviderLogin ? { action: 'provider-login', label: 'Log in', title: `Open the ${provider} login in a window of its own; your agents come back once you are signed in`, icon: 'log-in', ask: { action: 'agent.sign-in', of: id }, look: WARNS, run: () => onProviderLogin(id) } : null;
        case 'replace-key': {
            const refused = session?.keyRefused;
            return onReplaceKey && refused ? { action: 'replace-key', label: 'Replace key', title: `Put in another API key for ${refused.label}. Its agents come back once there is one.`, icon: 'key-round', look: WARNS, run: () => onReplaceKey(refused.id) } : null;
        }
        case 'retry-account': return onAccountRetry ? { action: 'account-retry', label: 'Try again', title: `Once the ${provider} account is put right: every agent it stopped comes back`, icon: 'refresh-cw', ask: { action: 'agent.account-retry', of: id }, look: BAD, run: () => onAccountRetry(id) } : null;
        case 'restart': return onRestart ? { action: 'restart', label: 'Restart', title: 'Restart: same conversation; anything not yet delivered to it is sent once it is up', icon: 'rotate-ccw', ask: { action: 'agent.restart', of: id }, busy: restarting, run: onRestart } : null;
        // Called what it is, never "terminal" (Tynn #851).
        case 'open-tui': return onTakeOver ? { action: 'open-tui-header', label: 'Open TUI', title: 'Open the agent’s TUI: diagnostics and logins', icon: 'square-terminal', ask: { action: 'agent.take-over', of: id }, busy: takingOver, run: () => onTakeOver(id) } : null;
        case 'resume-limit': return onResumeLimit ? { action: 'resume-limit', label: 'Resume now', title: session?.account ? `Resume now: every agent on ${session.account.label} waiting for its rate limit goes on` : `Resume now: every ${provider} agent waiting for the rate limit goes on`, icon: 'play', ask: { action: 'agent.resume-limit', of: id }, run: () => onResumeLimit(id) } : null;
        // It does not move by itself: Restart starts it FRESH there, asked first (MoveFreshConfirm).
        case 'move-now': return onMoveFresh && stays ? { action: 'move-now', label: `Restart on ${stays.label} now`, short: 'Restart there', title: `Start it on ${stays.label} with a new chat (asked first)`, icon: 'arrow-right-left', look: WARNS, run: onMoveFresh } : null;
    }
}

/** As long as a day with its time: in a row just wide enough for words, it stands whole and the clock beside it gives way. */
const LONG_WORDS = 24;

/** `main`: what brings a Broken agent back is in the colour of Genie's main buttons, which is Fancy's alone (Tynn #1720). A second button is plain. */
function Act({ does, main, second }: { readonly does: RowDoes; readonly main: boolean; readonly second: boolean }) {
    const { action, label, short, title, ask, busy, look, run } = does;
    const drawn = { size: 'xs' as const, type: 'button' as const, 'data-action': action, title, ...(main && !second ? { color: 'blue' as const, className: SMALL } : { className: second ? PLAIN : look ?? PLAIN }) };
    if (ask) return <HostButton {...ask} {...(busy === undefined ? {} : { underWay: busy })} {...drawn} run={run}>{label}</HostButton>;
    if (short === undefined) return <Button {...drawn} onClick={() => { run(); }}>{label}</Button>;
    return (
        <Button {...drawn} labelClassName="truncate" data-fresh="true" aria-label={label} onClick={() => { run(); }} className={`max-w-56 ${drawn.className}`}>
            <span className="@max-[640px]:hidden">{label}</span><span className="@min-[640px]:hidden">{short}</span>
        </Button>
    );
}

/**
 * THE THIN ROW BETWEEN THE BAR AND THE WORK (core/agent-row.ts): its four views, the pulse and the turn, and what needs the person in the
 * pulse's place. 28 px whatever it says: nothing under it moves when a turn starts or ends.
 */
export function AgentRow({ views, says, pill, pillTone, turn, rows, working, now, note, does, fresh, answered, plan }: AgentRowProps) {
    return (
        <div data-agent-row="" className="@container relative z-20 flex h-7 shrink-0 items-center gap-2 border-b border-[var(--border-1)] bg-[var(--bg-0)] pl-2 pr-1 text-[11px] text-[var(--fg-3)]">
            {views}
            {says !== null ? (
                <span data-row-says={says.tone} className="flex min-w-0 flex-1 items-center justify-end gap-2 @max-[640px]:gap-1.5">
                    <Icon name="circle-alert" size="xs" className={`shrink-0 ${TONE[says.tone]}`} />
                    {/* Read out when it changes: without the clock beside it, which changes every second. */}
                    <span role="status" className="flex min-w-[3.25rem]">
                        <span data-pill={pill.word} title={says.title} className="min-w-[3.25rem] truncate text-[12px] text-[var(--fg-1)]">
                            <span className="@max-[640px]:hidden">{says.words}</span><span className="@min-[640px]:hidden">{says.short}</span>
                        </span>
                        {says.more === null ? null : <span data-row-more="" className="sr-only">{says.more}</span>}
                    </span>
                    {/* Where the page's own scroll bar leaves no room for it beside the button, the time is in the words' title and in the menu. */}
                    {says.elapsed === null ? null : <span data-row-clock="" className={`shrink-0 font-mono tabular-nums @max-[640px]:text-[10px] @max-[376px]:hidden ${says.words.length > LONG_WORDS ? '@min-[640px]:@max-[700px]:hidden' : ''}`.trim()}>{says.elapsed}</span>}
                    {does.map((d, i) => <Act key={d.action} does={d} main={d.action === 'restart' && !answered} second={i > 0} />)}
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
            {fresh ? <span className="absolute right-1 top-full z-50 mt-1 block w-72 rounded-md bg-[var(--bg-0)] shadow-lg">{fresh}</span> : null}
        </div>
    );
}
