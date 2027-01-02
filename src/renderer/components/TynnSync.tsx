import { Icon, Tooltip } from '@particle-academy/react-fancy';
import { useState } from 'react';
import { ALLOW, KEEP_MINE, SOMEBODY } from '../../core/agent-arrivals.js';
import { ASKS, COMES, NEVER_EMPTY, syncWords, type AgentSyncState, type AgentSyncView, type SyncAnswer, type SyncChoice, type SyncKey, type SyncLine, type WaitChoice } from '../../core/agent-sync-state.js';
import { momentDay } from '../day.js';
import { Acts } from '../only-look.js';
import { HostButton } from './HostButton.js';
import { OwnersOnlyLine } from './OwnersOnlyLine.js';

/** Whose value it is, a new list, or the word on somebody else's change; `seen`: Tynn's value, or that change, as it stood on the page. */
export type SettleSync = (choice: SyncChoice | WaitChoice | 'anew', key: SyncKey | null, seen: string) => Promise<SyncAnswer>;

const ICON: Partial<Record<AgentSyncState, string>> = { synced: 'cloud', waiting: 'cloud-upload', archived: 'archive' };
const TONE: Partial<Record<AgentSyncState, string>> = { synced: 'text-[var(--fg-4)]', waiting: 'text-[var(--fg-3)]', archived: 'text-[var(--fg-3)]' };

/** What is said of it: in few words, and whole. */
function saidOf(sync: AgentSyncView) {
    const asks = (sync.waits?.length ?? 0) > 0, comes = !asks && sync.state === 'synced' && sync.comes === true;
    const said = syncWords(sync.state), [short, long] = asks && sync.state !== 'clash' ? ASKS : comes ? COMES : [said.short, said.long];
    return { asks, comes, short, long };
}

/** What keeps its settings from Tynn and stands in no line under the bar (TynnSyncStrip): said at the menu itself, not only in it. */
export function syncTold(sync: AgentSyncView | undefined): { readonly short: string; readonly todo: string } | null {
    const { short, todo } = sync === undefined ? { short: '', todo: null } : syncWords(sync.state);
    return todo === null ? null : { short, todo };
}

/** The same at the head of an agent's menu (Tynn #1664), whole. What has to be settled stands under the bar (TynnSyncStrip). */
export function TynnSyncLine({ sync }: { readonly sync: AgentSyncView | undefined }) {
    if (sync === undefined) return null;
    const { asks, comes, long } = saidOf(sync);
    return <span data-tynn-sync-line={sync.state} className={`flex min-w-0 items-start gap-1.5 ${syncTold(sync) === null ? '' : 'text-[12px] text-[var(--warning)]'}`}><Icon name={asks ? 'cloud-alert' : comes ? 'cloud-download' : ICON[sync.state] ?? 'cloud-alert'} size="xs" className="mt-0.5 shrink-0" /><span className="min-w-0">{long}</span></span>;
}

/** HOW AN AGENT'S SETTINGS STAND WITH TYNN (Tynn #1005), at its name on the phone: an icon, with a few words unless all is well. */
export function TynnSyncMark({ sync }: { readonly sync: AgentSyncView | undefined }) {
    if (sync === undefined) return null;
    const { asks, comes, short, long } = saidOf(sync);
    return (
        <Tooltip content={long} placement="bottom" className="max-w-xs">
            <span data-tynn-sync={sync.state} data-tynn-arrives={asks ? 'asks' : comes ? 'comes' : undefined} role="img" aria-label={short === '' ? long : `${short}. ${long}`} tabIndex={0} className={`mx-1.5 flex shrink-0 items-center gap-1 whitespace-nowrap text-xs ${asks ? 'text-[var(--warning)]' : comes ? 'text-[var(--fg-3)]' : TONE[sync.state] ?? 'text-[var(--warning)]'}`}>
                <Icon name={asks ? 'cloud-alert' : comes ? 'cloud-download' : ICON[sync.state] ?? 'cloud-alert'} size="xs" className="shrink-0" />
                {short}
            </span>
        </Tooltip>
    );
}

/** Where two differ: each setting with both values and whose is used. A setting that stays here, with why. A list that cannot be read. */
export function TynnSyncStrip({ agentId, sync, onSettle, onDecide = onSettle, ownersOnly = false, className = 'px-5 py-2', touch = '' }: { readonly agentId: string; readonly sync: AgentSyncView | undefined; readonly onSettle?: SettleSync | undefined; /** A yes or no to what came from elsewhere, where a window may do that alone. */ readonly onDecide?: SettleSync | undefined; /** Only the computer's owner chooses between it and Tynn (share-door.ts). */ readonly ownersOnly?: boolean | undefined; readonly className?: string; readonly touch?: string }) {
    const lines = sync?.lines ?? [], refused = sync?.refused ?? [], waits = sync?.waits ?? [], stays = sync?.stays ?? [];
    if (lines.length + refused.length + waits.length + stays.length === 0 && sync?.state !== 'unreadable') return null;
    return (
        <div data-tynn-sync-strip="" className={`flex shrink-0 flex-col gap-2 border-b border-[var(--border-1)] text-xs text-[var(--fg-1)] ${className}`}>
            {sync?.state === 'unreadable' ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <p className="min-w-0 flex-1 basis-64">{syncWords('unreadable').long}</p>
                    {onSettle ? <Acts><HostButton action="agent.tynn-setting" of={`${agentId} anew`} size="xs" type="button" color="blue" data-action="sync-anew" className={`whitespace-nowrap ${touch}`} run={() => onSettle('anew', null, '')}>Start a new list</HostButton></Acts> : null}
                </div>
            ) : null}
            {waits.map((wait) => <Waiting key={wait.token} agentId={agentId} wait={wait} onSettle={onDecide} touch={touch} />)}
            {lines.map((line) => <Differs key={line.key} agentId={agentId} line={line} onSettle={onSettle} touch={touch} />)}
            {ownersOnly && (lines.length > 0 || sync?.state === 'unreadable') ? <OwnersOnlyLine /> : null}
            {refused.map((r) => <p key={r.key} data-sync-stays={r.key} className="min-w-0 break-words"><span className="font-semibold">{r.label}</span> stays on this computer: {r.why}.</p>)}
            {stays.map((words) => <p key={words} data-sync-not-here="" className="min-w-0 break-words">{words}</p>)}
        </div>
    );
}

/** What somebody else let the agent do: in force here once the person says so (Tynn #1277). */
function Waiting({ agentId, wait, onSettle, touch }: { readonly agentId: string; readonly wait: NonNullable<AgentSyncView['waits']>[number]; readonly onSettle: SettleSync | undefined; readonly touch: string }) {
    const [busy, setBusy] = useState<WaitChoice | null>(null);
    const day = momentDay(wait.at);
    const button = (choice: WaitChoice, words: string) => (
        <HostButton action="agent.tynn-setting" of={`${agentId} ${wait.token} ${choice}`} size="xs" type="button" data-action={`sync-${choice}`} disabled={busy !== null && busy !== choice} className={`whitespace-nowrap ${touch}`}
            run={() => { setBusy(choice); return onSettle!(choice, null, wait.token).finally(() => setBusy(null)); }}>{words}</HostButton>
    );
    return (
        <div data-sync-waits="" className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="min-w-0 flex-1 basis-64 break-words"><span className="font-semibold">{wait.by ?? SOMEBODY}</span>{day === '' ? '' : `, ${day}`}: it {wait.words}.</p>
            {onSettle ? <Acts><span className="flex shrink-0 flex-wrap gap-2">{button('allow', ALLOW)}{button('keep', KEEP_MINE)}</span></Acts> : null}
        </div>
    );
}

function Differs({ agentId, line, onSettle, touch }: { readonly agentId: string; readonly line: SyncLine; readonly onSettle: SettleSync | undefined; readonly touch: string }) {
    const [busy, setBusy] = useState<SyncChoice | null>(null);
    const button = (choice: SyncChoice, words: string) => (
        <HostButton action="agent.tynn-setting" of={`${agentId} ${line.key} ${choice}`} size="xs" type="button" data-action={`sync-${choice}`} aria-label={`${words}: ${line.label}`} disabled={busy !== null && busy !== choice} className={`whitespace-nowrap ${touch}`}
            run={() => { setBusy(choice); return onSettle!(choice, line.key, line.tynn).finally(() => setBusy(null)); }}>{words}</HostButton>
    );
    const value = (whose: string, said: string, used: boolean) => <span className="min-w-0 break-words"><span className="text-[var(--fg-3)]">{whose}{used ? ' (in use now)' : ''}: </span>{said}</span>;
    return (
        <div data-sync-line={line.key} className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="flex min-w-0 flex-1 basis-64 flex-wrap gap-x-3 gap-y-1"><span className="font-semibold">{line.label}</span>{value('Mine', line.here, line.applied !== true)}{value('Tynn', line.tynn, line.applied === true)}</p>
            {onSettle ? <Acts><span className="flex shrink-0 gap-2">{button('mine', 'Use mine')}{line.tynnEmpty ? <span className="self-center text-[var(--fg-3)]">{NEVER_EMPTY}</span> : button('tynn', 'Use Tynn’s')}</span></Acts> : null}
        </div>
    );
}
