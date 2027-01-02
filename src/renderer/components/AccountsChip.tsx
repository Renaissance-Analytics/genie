import { HostButton } from './HostButton.js';
import { Avatar, Badge, Button, Callout, Icon, Popover, Progress } from '@particle-academy/react-fancy';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { holdWords, MOVE_NOW_TITLE, switchingWords, type MoveAfter } from '../../core/account-move.js';
import { activeAccountOf, chooseWords, type AccountView, type AccountWindowRow, type ProviderAccountsView } from '../../core/accounts-view.js';
import { clockOrDay, shortDateTime } from '../../core/clock-words.js';
import { readTimed } from '../../core/timed-text.js';
import { apartOf, noneWords, type PerUseQuestion } from '../../core/account-payment.js';
import { limitLevel, nearness, usedPct, usedSaid, usedWords, resetsIn, windowWords, type LimitLevel, type WindowReading } from '../../core/headroom.js';
import { offerWords, targetWords, type SwitchOffer } from '../../core/switch-offer.js';
import { planName } from '../../core/plan-name.js';
import { rankSwitchNext } from '../../core/switch-next.js';
import { AccountFailure } from './AccountFailure.js';
import { SettingsLeftBehind } from './AccountSettingsFollow.js';
import { AccountKeyBadge, AccountKeyTry, type OnKeepKey } from './AccountKey.js';
import { AddAccountForm } from './AddAccountForm.js';
import { LiveBadge, SignInPending, signInWords } from './ClaudeSignIn.js';
import { PANEL_RECHECK_MS } from '../../core/usage-probe.js';
import { MoveFreshConfirm } from './MoveFreshConfirm.js';
import { HeldStill } from './HeldStill.js';
import { NoticePlaces } from './NoticePlaces.js';
import { CloudAccountTry, PaidUsageRead, PerUseBadge, PerUseConfirm, perUseName, usageReadPaid } from './PerUseConfirm.js';
import { askedOf, confirmedAction, isYes, type AccountsAction, type AccountsActResult } from '../../core/account-settings.js';
import type { ClaudeSignInFailure, ClaudeSignInView } from '../../core/claude-accounts.js';
import { ProviderLogo, providerName } from './ProviderLogo.js';
import { Acts } from '../only-look.js';
import { LESS } from './title-less.js';
import { USAGE_FAILURE } from '../../core/usage-failure.js';
import { UsageLine } from './UsageFailureNote.js';

/**
 * THE PROVIDER'S ACCOUNT CHIP (Tynn #483, Accounts S10). The chip names the account signed in on the host, which every agent
 * of the provider uses (Tynn #751/#753), with its tightest window. Its popover (wide, two panes since Tynn #988: the signed-in
 * account large on the left, the others in a column on the right in the order to switch to them) lists every known account:
 * its name, its plan (a chip only when known), one bar per window with the share left and the local reset time ("unknown" for a window not reported,
 * "Refreshed" past its reset, "Usage unavailable" when the read since failed, Tynn #789), and, on every account but the signed-in one, one click to switch: the provider's own login, in
 * its one home (S9). Below them, always, the way to one Genie does not know yet: Add account (Tynn #1181, Codex too since #1190), whose
 * form takes the left pane; where nothing can be asked of the host's accounts, "Use another account" (Tynn #850). A standing switch offer (S8) stands under the signed-in account and marks the chip. Every action is a react-fancy Button.
 */
export interface AccountsChipProps {
    readonly view: ProviderAccountsView;
    readonly offer: SwitchOffer | null;
    readonly now: number;
    readonly onSwitch?: ((provider: string, choose?: string) => unknown) | undefined;
    readonly onDismissOffer?: ((id: string) => unknown) | undefined;
    /** Tynn #1011: add a Claude account of its own, or make one active (one click, no terminal). */
    readonly onAccountsAct?: ((action: AccountsAction) => Promise<AccountsActResult> | void) | undefined;
    /** Tynn #1011: the sign-ins running now, both providers' (in the browser, or waiting for a code the CLI asked for). */
    readonly signIns?: readonly ClaudeSignInView[] | undefined;
    /** Tynn #1160: the sign-ins that did not finish, both providers', each with its reason and its Retry. */
    readonly signInFailures?: readonly ClaudeSignInFailure[] | undefined;
    /** This host can add an account on somebody's cloud (Tynn #752). */
    readonly clouds?: boolean | undefined;
    /** And set up the AWS profile one needs (Tynn #1462). */
    readonly awsSetUp?: boolean | undefined;
    /** It keeps API keys for accounts in its computer's keychain (Tynn #1452), and the call one goes in. */
    readonly keys?: boolean | undefined;
    readonly onKeepKey?: OnKeepKey | undefined;
    /** Tynn #1182: Settings → Providers, where what follows a switch is chosen. */
    readonly onOpenSettings?: (() => void) | undefined;
}

/** The footer's row (Add account, or Use another account): full width, icon and words from the left edge. */
const FOOTER_ROW = 'w-full justify-start';

const LEVEL_TEXT:Readonly<Record<LimitLevel, string>> = { ok: 'text-[var(--fg-2)]', warning: 'text-[var(--warning)]', danger: 'text-[var(--danger)]' };
const LEVEL_COLOR: Readonly<Record<LimitLevel, 'green' | 'amber' | 'red'>> = { ok: 'green', warning: 'amber', danger: 'red' };

/** Initials for the account's avatar: the label's first letter (an email's, before the @). */
const initial = (label: string): string => (label.trim()[0] ?? '?').toUpperCase();

/** The tightest live window of an account, or null when none has a figure. */
/** A window read live: a figure and a reset (not unknown, not Refreshed). */
type LiveWindow = Extract<WindowReading, { refreshed: false }>;

function tightest(account: AccountView): LiveWindow | null {
    const live = account.windows.filter((w): w is LiveWindow => !('unknown' in w) && w.refreshed === false);
    if (live.length === 0) return null;
    return live.reduce((a, b) => (nearness(b) < nearness(a) ? b : a));
}

/**
 * THE ORDER OF THE OTHER ACCOUNTS IS KEPT WHILE THE PANEL IS OPEN (Tynn #1591): each reading ranked them again, and the card under the mouse
 * changed places with its neighbour. It is made when the panel opens, and when another account becomes the active one; one that is new comes last.
 */
function useKeptOrder(open: boolean, activeId: string | undefined): (ranked: readonly AccountView[]) => AccountView[] {
    const kept = useRef<{ activeId: string | undefined; ids: string[] } | null>(null);
    if (!open) kept.current = null;
    else if (kept.current?.activeId !== activeId) kept.current = { activeId, ids: [] };
    return (ranked) => {
        const order = kept.current?.ids;
        if (!order) return [...ranked];
        for (const a of ranked) if (!order.includes(a.id)) order.push(a.id);
        return [...ranked].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    };
}

export function AccountsChip({ view, offer, now, onSwitch, onDismissOffer, onAccountsAct: perform, signIns, signInFailures, clouds, awsSetUp, keys, onKeepKey: keep, onOpenSettings }: AccountsChipProps) {
    // Only the owner of a host that keeps keys is told so (Tynn #1452).
    const onKeepKey = keys ? keep : undefined;
    const [open, setOpen] = useState(false);
    // Tynn #1084: the fresh restart of agents that cannot move is asked first.
    const [askFresh, setAskFresh] = useState(false);
    // ADD ACCOUNT (Tynn #1181): its form is in the left pane, in place of the active account.
    const [adding, setAdding] = useState(false);
    /*
     * THE PANEL ASKS FOR READINGS (Tynn #1084): when it opens, and every 5 min while it stays open, the host reads each account
     * that has no reading of its own in 15 min (its probe's rules). Never on a timer while closed.
     */
    const act = useRef(perform);
    act.current = perform;
    useEffect(() => {
        if (!open) return undefined;
        const ask = () => { void act.current?.({ kind: 'read-usage', provider: view.provider }); };
        ask();
        const timer = setInterval(ask, PANEL_RECHECK_MS);
        return () => clearInterval(timer);
    }, [open, view.provider]);
    const active = activeAccountOf(view);
    /** What there is to say of the way back (Tynn #1428): everything that is not that the active account ran out. */
    const wayBack = view.activeOut && (view.activeOut.back || view.activeOut.moveNow || view.activeOut.calm) ? view.activeOut : null;
    // A LINE BESIDE THE CHIP ONLY WHERE IT HAS A BUTTON THAT DECIDES SOMETHING (Tynn #1643). The panel says all there is to say.
    const news = view.activeOut && { ...view.activeOut, words: readTimed(view.activeOut.words, view.activeOut.times) }, beside = news?.switchTo && perform ? { ...news, switchTo: news.switchTo } : null;
    /** Agents wait and there is nothing to press: the pill says that something is wrong. */
    const stuck = news !== undefined && !news.switchTo && !news.calm && !news.moveNow;
    // Those that follow are named there already. One that only waits for work is no news, for days even: its own page says it (Tynn #1749).
    const stillOn = (view.stillOn ?? []).filter((s) => !(wayBack?.moveNow && s.whenQuiet) && !(s.withWork && s.stays === undefined));
    // A REFUSAL IS SHOWN, WITH RETRY (Tynn #1160): every action of the popover goes through here. It stays until the next action,
    // Dismiss, or another account being the active one (what was refused was about the old one).
    const [refused, setRefused] = useState<{ kind: AccountsAction['kind']; retry: AccountsAction | null; reason: string } | null>(null);
    // WHO IS BILLED, ASKED BEFORE THE SWITCH (Tynn #1205): the host's question about an account paid per use, and the action it is about.
    const [asking, setAsking] = useState<{ action: AccountsAction; question: PerUseQuestion } | null>(null);
    const activeId = active?.id, inOrder = useKeptOrder(open, activeId);
    useEffect(() => { setRefused(null); setAsking(null); }, [activeId]);
    const onAccountsAct = perform ? async (action: AccountsAction): Promise<void> => {
        setRefused(null);
        // The panel reading usage while it is open is no answer to the question, and a yes keeps it until the host has answered.
        if (action.kind !== 'read-usage' && !isYes(action)) setAsking(null);
        // A code the CLI asked for is kept nowhere, this refusal included: the code field sends it again, never a Retry.
        const refuse = (reason: string) => { setRefused({ kind: action.kind, retry: action.kind === 'submit-code' ? null : action, reason }); setOpen(true); };
        const answered = () => setAsking((now) => (now && isYes(action, now.action) ? null : now));
        try {
            const r = await perform(action);
            answered();
            if (r && !r.ok && r.confirm) { setAsking({ action, question: r.confirm }); setOpen(true); }
            else if (r && !r.ok) refuse(r.reason);
        } catch (error) { answered(); refuse(error instanceof Error ? error.message : String(error)); }
    } : undefined;
    if (!active) return null;
    const provider = view.provider;
    const name = providerName(provider);
    const tight = tightest(active);
    const level: LimitLevel = stuck ? 'danger' : tight ? limitLevel(tight) : 'ok';
    // The switch opens the provider's login in a window of its own; the popover stays as it is under it.
    const switchTo = (choose?: string) => onSwitch?.(provider, choose);
    // The offer's Switch names its first suggestion (Tynn #483): the person chooses it in the provider's login.
    const firstTarget = offer?.targets[0];
    const firstAccount = firstTarget ? view.accounts.find((a) => a.id === firstTarget.accountId) : undefined;
    const offerChoose = firstAccount ? chooseWords(firstAccount) : firstTarget?.label;
    const others = inOrder(rankSwitchNext(view.accounts.filter((a) => a.id !== active.id && a.perUse === undefined), now));
    // Never suggested as the next one (Tynn #1205): listed apart, for the person to choose.
    const perUse = inOrder(rankSwitchNext(view.accounts.filter((a) => a.id !== active.id && a.perUse !== undefined), now));
    const apart = apartOf(perUse.map((a) => a.perUse!));
    /*
     * HOW AN ACCOUNT IS SWITCHED TO (Tynn #1011, Codex too since #1190). One its provider reports signed in where it lives (its own
     * folder, or the main home it is signed in to now) becomes the active account with one click: no terminal, no login. Any
     * other offers Sign in: the provider's page in the browser (the owner: "I should not see any terminals").
     */
    const choose = (a: AccountView): { kind: 'switch' | 'sign-in'; run: () => unknown } => {
        if (a.live?.signedIn === true) return { kind: 'switch', run: () => onAccountsAct?.({ kind: 'set-active', id: a.id }) };
        // Sign in only for an account its provider SAID is signed out (the review of #2139).
        if (onAccountsAct && a.live?.signedIn === false) return { kind: 'sign-in', run: () => onAccountsAct({ kind: 'sign-in', id: a.id }) };
        // Its state is not known yet (not read, or the read failed): Switch, by id, and the host asks the provider itself,
        // makes it active when it is signed in and signs it in only when it is not.
        if (onAccountsAct) return { kind: 'switch', run: () => onAccountsAct({ kind: 'switch', id: a.id }) };
        return { kind: 'switch', run: () => switchTo(chooseWords(a)) };
    };
    /** One list for both providers; without a name it is Claude's. */
    const mine = (x: { readonly provider?: 'codex' }): boolean => (x.provider ?? 'claude') === provider;
    const signingIn = (id: string): boolean => (signIns ?? []).some((x) => x.accountId === id);
    // The offer's Switch: the account it suggests BY ID (two accounts may share an email).
    const switchToOffer = (): unknown => (onAccountsAct && firstTarget ? onAccountsAct({ kind: 'switch', id: firstTarget.accountId }) : switchTo(offerChoose));
    /** One on somebody's cloud, or with an API key, has no usage to read; it is tried instead (Tynn #752, #1452). */
    const ask = (a: AccountView): AccountsAction => (a.cloud || a.method === 'key' ? { kind: 'test-account', id: a.id } : { kind: 'read-usage', provider, id: a.id, manual: true });
    /** Its answer is the button's to show. */
    const resume = (a: AccountView): (() => unknown) | undefined => (perform ? () => perform({ kind: 'resume-limit', id: a.id }) : undefined);
    const checkKey = (a: AccountView): (() => unknown) | undefined => (perform ? () => perform({ kind: 'check-key', id: a.id }) : undefined);
    const other = (a: AccountView, rank?: number) => <OtherAccount key={a.id} account={a} rank={rank} now={now} action={choose(a)} signingIn={signingIn(a.id)} onCheck={onAccountsAct ? () => onAccountsAct(ask(a)) : undefined} onKeepKey={onKeepKey} onCheckKey={checkKey(a)} onResume={resume(a)} />;
    const notices = {
        news: news ? (
            // Whole here (Tynn #1428): beside the chip it may be cut short. Going back is a warning only when it failed, in all three places.
            <Callout color={wayBack && !wayBack.failed ? 'blue' : 'amber'} icon={<Icon name="info" size="sm" />} data-accounts-news="" {...(wayBack ? { 'data-accounts-way-back': '' } : {})}>
                <p>{news.words}</p>
                {news.moveNow && onAccountsAct ? (
                    <Acts><div className="mt-1.5 flex flex-wrap gap-1.5">
                        <HostButton action="accounts.move-now" of={provider} type="button" size="xs" icon="rotate-cw" data-action="switch-now"
                            title={`Restart them on ${active.label} now: what they run is stopped, and each is told what was cut`}
                            run={() => onAccountsAct({ kind: 'move-now', provider })}>
                            Switch now
                        </HostButton>
                    </div></Acts>
                ) : null}
            </Callout>
        ) : null,
        stillOn: stillOn.length > 0 ? (
            /*
             * AGENTS NOT YET ON THE ACTIVE ACCOUNT (Tynn #1084). One that moves does so by itself, within moments (Tynn #1248):
             * said, with nothing to press. One whose chat Genie could not look for STAYS, and says why; its Restart starts it fresh
             * on the active account, a new chat, asked first.
             */
            <Callout color={stillOn.every((s) => s.holds && s.stays === undefined) ? 'blue' : 'amber'} icon={<Icon name="info" size="sm" />} data-accounts-still-on="">
                {[undefined, 'answer', 'message', 'account'].map((after) => { const n = stillOn.filter((s) => s.stays === undefined && !s.whenQuiet && !s.holds && s.after === after).reduce((sum, s) => sum + s.count, 0); return n > 0 ? <p key={`moves|${after ?? ''}`}>{switchingWords(n, active.label, after as MoveAfter | undefined)}</p> : null; })}
                {stillOn.map((s) => (s.holds && s.agentId ? (
                    <div key={`holds|${s.agentId}`} data-accounts-holds={s.agentId} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
                        {/* In a narrow panel the button goes under the words, not over them (Tynn #1643). */}
                        <span className="min-w-0 flex-1 basis-32">{`${s.name ?? 'An agent'} switches to ${active.label} ${holdWords(s.holds)}`}</span>
                        {onAccountsAct ? <HostButton action="accounts.move-now" of={s.agentId} type="button" size="xs" className="shrink-0 whitespace-nowrap" data-action="move-held" title={MOVE_NOW_TITLE} run={() => onAccountsAct({ kind: 'move-now', provider, agentId: s.agentId! })}>Move now</HostButton> : null}
                    </div>
                ) : null))}
                {stillOn.filter((s) => s.stays !== undefined).map((s) => <p key={`${s.accountId}|${s.stays}`}>{`${s.count} ${s.count === 1 ? 'agent stays' : 'agents stay'} on ${s.label}: ${s.stays}`}</p>)}
                {onAccountsAct && stillOn.some((s) => s.stays !== undefined) ? (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                        <Button type="button" size="xs" icon="rotate-cw" data-action="move-now" data-fresh="true" onClick={() => setAskFresh(true)}>{`Restart on ${active.label} now`}</Button>
                    </div>
                ) : null}
                {askFresh && onAccountsAct ? (
                    <div className="mt-1.5">
                        <MoveFreshConfirm of={provider} to={active.label} onConfirm={() => onAccountsAct({ kind: 'move-now', provider, fresh: true }).then(() => setAskFresh(false))} onCancel={() => setAskFresh(false)} />
                    </div>
                ) : null}
            </Callout>
        ) : null,
        offer: offer ? (
            <Callout color="amber" icon={<Icon name="arrow-right-left" size="sm" />} data-switch-offer={offer.id}>
                <p>{offerWords(offer)}</p>
                {offer.targets.length > 0
                    ? <p className="text-[var(--fg-3)]">Room: {offer.targets.map(targetWords).join(', ')}</p>
                    : <p className="text-[var(--fg-3)]">No other signed-in {name} {noneWords(apart)} has room.</p>}
                <Acts><div className="mt-1.5 flex flex-wrap gap-1.5">
                    {firstTarget ? <HostButton action="accounts.switch" of={firstTarget.accountId} type="button" size="xs" icon="arrow-right-left" data-action="switch-offer-switch" run={switchToOffer}>Switch</HostButton> : null}
                    <HostButton action="accounts.dismiss-offer" of={offer.id} type="button" size="xs" variant="ghost" data-action="switch-offer-dismiss" run={() => onDismissOffer?.(offer.id)}>Not now</HostButton>
                </div></Acts>
            </Callout>
        ) : null,
    };
    return (
        <span data-accounts-chip-wrap="" className="flex min-w-0 items-center gap-x-2">
        <Popover placement="bottom-end" open={open} onOpenChange={setOpen}>
            <Popover.Trigger>
                <Button
                    type="button"
                    size="xs"
                    data-account-chip={provider}
                    data-level={level}
                    {...(offer ? { 'data-offer': offer.id } : {})}
                    aria-haspopup="dialog"
                    aria-expanded={open}
                    aria-label={`${name}: signed in as ${active.label}${tight ? `, ${usedSaid(tight)} ${windowWords(tight.window)}` : ''}${active.perUse ? `, ${perUseName(active.perUse).toLowerCase()}` : ''}${stuck ? '. Agents wait for room' : ''}${offer ? '. A switch is offered' : ''}`}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(!open); } }}
                    labelClassName="contents"
                    className={`min-w-0 max-w-[22rem] hover:bg-[var(--bg-2)] ${open ? 'bg-[var(--bg-2)]' : ''} ${stuck ? 'ring-1 ring-[var(--danger)]' : offer ? 'ring-1 ring-[var(--warning)]' : ''}`}
                >
                    {/* ONE SPACED ROW (Tynn #789). react-fancy's Button puts its children in one inline label span, so the
                        Button's own gap never reached them: the pill read "<email>15% used7d", and the email's max width (on an
                        inline span, where it does not apply) never cut it, so the text ran over the logo. */}
                    <span data-account-chip-parts="" data-title-fits="" className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
                        <ProviderLogo provider={provider} size="xs" className="text-[var(--fg-3)]" quiet={open} />
                        <span data-account-chip-label="" title={open ? undefined : active.email ?? active.label} className={`min-w-8 max-w-[10rem] truncate ${LESS.small} ${stuck && !tight ? LEVEL_TEXT.danger : 'text-[var(--fg-2)]'}`}>{active.label}</span>
                        {active.perUse ? <PerUseBadge perUse={active.perUse} /> : null}
                        {tight ? <span data-account-chip-used="" className={`min-w-[4.4rem] shrink-0 text-right tabular-nums ${LESS.figures} ${LEVEL_TEXT[level]}`}>{usedWords(tight)}</span> : null}
                        {tight ? <span data-account-chip-window="" className={`shrink-0 text-[11px] text-[var(--fg-4)] ${LESS.small}`}>{tight.window}</span> : null}
                        {/* Its reading is still to come: its room is kept, so that nothing beside it moves then (Tynn #1643). */}
                        {!tight && !active.perUse && !active.cloud && active.method !== 'key' ? <span data-account-chip-room="" aria-hidden="true" className={`w-[5.6rem] shrink-0 ${LESS.figures}`} /> : null}
                        {offer ? <Icon name="arrow-right-left" size="xs" className="shrink-0 text-[var(--warning)]" /> : null}
                    </span>
                </Button>
            </Popover.Trigger>
            {/* WIDE, TWO PANES (Tynn #988): the signed-in account large on the left with all its stats; the other accounts in a
                column on the right, in the order to switch to them (rankSwitchNext), each with its Switch. */}
            <Popover.Content role="dialog" aria-label={`${name} accounts`} data-account-popover={provider} data-layout="two-pane"
                className="w-[40rem] max-w-[calc(100vw-1.5rem)] overflow-hidden border-[var(--border-1)] bg-[var(--surface-raised)] p-0 text-[var(--fg-1)]">
                <div className="flex max-h-[70vh] text-xs">
                {/* The room of its scroll bar is always kept: one that came with a longer notice made the pane narrower, and the buttons went down (Tynn #1738). */}
                <div data-accounts-pane="active" className="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden p-4 [scrollbar-gutter:stable]">
                    <div className="flex items-center gap-2">
                        <ProviderLogo provider={provider} size="md" />
                        <span className="text-[var(--fg-3)]">{name}</span>
                    </div>
                    {adding && onAccountsAct ? (
                        <AddAccountForm provider={provider} clouds={clouds} awsSetUp={awsSetUp} keys={keys} onKeepKey={onKeepKey} onCancel={() => setAdding(false)} onAdd={(action) => onAccountsAct(action).then(() => setAdding(false))} />
                    ) : <>
                    {asking ? <PerUseConfirm key={askedOf(asking.action)} question={asking.question} of={askedOf(asking.action)} onCancel={() => setAsking(null)} onConfirm={() => onAccountsAct?.(confirmedAction(asking.action))} /> : null}
                    {refused ? (
                        <AccountFailure reason={refused.reason} retry={refused.retry && onAccountsAct ? { action: refused.retry, run: () => onAccountsAct(refused.retry!) } : undefined} onDismiss={() => setRefused(null)} mark={{ 'data-account-refused': refused.kind }} />
                    ) : null}
                    {onAccountsAct ? (signInFailures ?? []).filter(mine).map((f) => (
                        <AccountFailure key={f.accountId} reason={f.reason} install={f.install} installing={f.installing} getIt={{ action: { kind: 'install-program', key: f.key }, run: () => onAccountsAct({ kind: 'install-program', key: f.key }) }} setUp={f.setUp} setItUp={(names) => { const action: AccountsAction = { kind: 'set-up-profile', key: f.key, setUp: names }; return { action, run: () => onAccountsAct(action) }; }} retry={{ action: f.retry, run: () => onAccountsAct(f.retry) }} putAway={{ action: { kind: 'cancel-sign-in', id: f.accountId }, run: () => onAccountsAct({ kind: 'cancel-sign-in', id: f.accountId }) }} mark={{ 'data-sign-in-failed': f.accountId }} />
                    )) : null}
                    {(signIns ?? []).filter(mine).map((s) => <SignInPending key={s.accountId} signIn={s} onAct={onAccountsAct} />)}
                    {view.follow?.left && onAccountsAct ? (
                        <SettingsLeftBehind provider={provider} left={view.follow.left} onAct={onAccountsAct} onChoose={onOpenSettings ? () => { setOpen(false); onOpenSettings(); } : undefined} />
                    ) : null}
                    <ActiveAccount account={active} now={now} onResume={resume(active)} onKeepKey={onKeepKey} onCheckKey={checkKey(active)} onCheck={onAccountsAct ? () => onAccountsAct(ask(active)) : undefined} onSignIn={onAccountsAct && canSignIn(active) && !signingIn(active.id) ? () => onAccountsAct({ kind: 'sign-in', id: active.id }) : undefined} />
                    <NoticePlaces notices={notices} asked={askFresh ? 'stillOn' : undefined} />
                    </>}
                </div>
                <div data-accounts-pane="others" className="flex w-60 shrink-0 flex-col border-l border-[var(--border-1)] bg-[var(--bg-1)]">
                    {/* The list scrolls; Use another account stays below it, always in view (measured in the real app: at a
                        640 px window it had scrolled out of the popover). It stands right under the list, not at the foot of the pane, which moves
                        when the other pane gets taller (Tynn #1591). */}
                    <div data-accounts-others-list="" className="flex min-h-0 min-w-0 flex-col gap-2 overflow-y-auto overflow-x-hidden p-3">
                        <span className="text-[11px] font-medium uppercase tracking-wide text-[var(--fg-3)]">{others.length > 0 ? 'Switch to next' : 'Other accounts'}</span>
                        {others.length === 0 ? <span className="text-[var(--fg-3)]">No other {name} {noneWords(apart)} yet.</span> : null}
                        {others.map((a, i) => other(a, i + 1))}
                        {perUse.length > 0 ? (
                            <div data-accounts-per-use="" className="flex min-w-0 flex-col gap-2 pt-1">
                                <span className="text-[11px] font-medium uppercase tracking-wide text-[var(--fg-3)]">{perUse.every((a) => a.perUse === apart) ? perUseName(apart!) : 'Paid per use or not known'}</span>
                                {perUse.map((a) => other(a))}
                            </div>
                        ) : null}
                    </div>
                    {/* ADD ACCOUNT (Tynn #1181), always here, even with one known account: one button; its form asks the name and, for
                        Claude, who pays. */}
                    <Acts><div data-accounts-add="" className="flex shrink-0 flex-col gap-1 border-t border-[var(--border-1)] p-2">
                        {onAccountsAct
                            ? <Button type="button" size="xs" variant="ghost" icon="plus" data-action="account-add" className={FOOTER_ROW} onClick={() => setAdding(true)}>Add account</Button>
                            : <HostButton action="accounts.sign-in" of={provider} type="button" size="xs" variant="ghost" icon="user-plus" data-action="account-use-another" className={FOOTER_ROW} run={() => switchTo()}>Use another account</HostButton>}
                    </div></Acts>
                </div>
                </div>
            </Popover.Content>
        </Popover>
        {beside ? (
            // THE ACTIVE ACCOUNT RAN OUT (Tynn #1089): asked beside the chip, open or not, with one click to switch. The way back to
            // the account that was left is offered in the same place (Tynn #1428), and is a warning only when it failed.
            <span data-accounts-active-out="" role="status" data-title-fits="" className={`flex min-w-0 items-center gap-1.5 text-[11px] ${LESS.kept} ${wayBack && !wayBack.failed ? 'text-[var(--fg-2)]' : 'text-[var(--warning)]'}`}>
                <span className={`min-w-20 max-w-[26rem] truncate ${LESS.words}`} title={beside.words}>{beside.words}</span>
                <HostButton action="accounts.switch" of={beside.switchTo.id} type="button" size="xs" icon="arrow-right-left" data-action="switch-account" className="shrink-0 whitespace-nowrap" labelClassName="whitespace-pre"
                    aria-label={beside.back ? 'Switch back' : `Switch to ${beside.switchTo.label}`}
                    title={`${beside.words} Make ${beside.switchTo.label} the active account: every agent continues on it, on its own conversation`}
                    run={() => onAccountsAct?.({ kind: 'switch', id: beside.switchTo.id, ...(beside.back ? { way: 'back' as const } : {}) })}>
                    {beside.back ? 'Switch back' : <>Switch<span className={LESS.names}>{` to ${beside.switchTo.label}`}</span></>}
                </HostButton>
            </span>
        ) : null}
        </span>
    );
}

/**
 * WHETHER THE ACTIVE ACCOUNT CAN SIGN IN HERE: one with a folder of its own that is not signed in, and the main one once it is known to
 * be signed out (Codex says so; Claude refused it, Tynn #1325). While it may be signed in nothing is offered: a new folder would take its place.
 */
const canSignIn = (a: AccountView): boolean => a.method !== 'key' && (a.ownDirectory === true ? a.live?.signedIn !== true : a.live?.signedIn === false);

/** The plan chip, only when the plan is known (Tynn #988: a chip reading "unknown" told the person nothing). */
export function PlanChip({ plan }: { plan: string | null }) {
    // Named here too (Tynn #1236): a host of an older version sends the raw value.
    const name = planName(plan);
    return name ? <Badge size="sm" variant="soft" color="violet" data-account-plan="">{name}</Badge> : null;
}

/** The line under its figures says that the sign-in is on another account, with why: no badge says it a second time (Tynn #1738). */
const saidBelow = (a: AccountView): boolean => a.live?.elsewhere === true && a.usage?.state === 'failed' && a.usage.code === USAGE_FAILURE.homeOtherAccount;

/** What the card of an account with an API key asks of the host (Tynn #1452). */
interface KeyCalls { readonly onKeepKey?: OnKeepKey | undefined; readonly onCheckKey?: (() => unknown) | undefined }
/** Its held agents go on now (Tynn #1643). */
interface ResumeCall { readonly onResume?: (() => unknown) | undefined }

/** THE LEFT PANE: the account the chip names, large, with who it is and every window it reported. */
function ActiveAccount({ account, now, onSignIn, onCheck, onResume, ...key }: KeyCalls & ResumeCall & { account: AccountView; now: number; onSignIn?: (() => unknown) | undefined; onCheck?: (() => unknown) | undefined }) {
    const ownLine = account.method !== 'key' && !account.cloud;
    return (
        <section data-account={account.id} data-active={account.active ? 'true' : 'false'} className="flex min-w-0 flex-col gap-3">
            <div className="flex items-center gap-3">
                <Avatar size="lg" className="shrink-0" fallback={initial(account.label)} />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span title={account.label} className="truncate text-sm font-semibold">{account.label}</span>
                    {account.email && account.email !== account.label ? <span data-account-email="" title={account.email} className="truncate text-[var(--fg-3)]">{account.email}</span> : null}
                </div>
            </div>
            {/* A LINE FOR EACH KIND IN A NARROW WINDOW, there also when it is empty (Tynn #1591): the longest badge took a line more, and every
                button under it moved. */}
            <div data-account-badges="" className="flex h-6 items-center gap-1.5 max-sm:h-auto max-sm:flex-col max-sm:items-start max-sm:gap-1">
                <div className="flex h-6 min-w-0 items-center gap-1.5"><PlanChip plan={account.plan} /><BillingChip account={account} /></div>
                {/* Only what its provider said of THIS account (Tynn #1325); this pane is the active one, so no "Active" beside it. */}
                <div className="flex h-6 min-w-0 items-center">{account.live && !saidBelow(account) ? <LiveBadge live={account.live} /> : null}</div>
            </div>
            <div className="flex min-w-0 flex-col gap-2.5 border-t border-[var(--border-1)] pt-3">
                {/* Beside it, not above: it comes and goes with the sign-in, and nothing to press moves for it (Tynn #1579). In a narrow window there is
                    no room beside it: there it has a line of its own at the end, which is kept for it, and no empty one in the middle (Tynn #1643). */}
                <div className={`flex min-w-0 flex-wrap items-start gap-2 ${ownLine ? 'max-sm:contents' : ''}`.trim()}>
                    <UsageState account={account} onCheck={onCheck} {...key} />
                    {ownLine || onSignIn ? <div data-account-sign-in-place="" className={`flex ${ownLine ? 'max-sm:order-last max-sm:min-h-7' : ''}`.trim()}>{onSignIn ? <HostButton action="accounts.sign-in" of={account.id} type="button" size="sm" icon="log-in" data-action="account-sign-in" run={onSignIn}>{signInWords(account)}</HostButton> : null}</div> : null}
                </div>
                <Figures account={account} now={now} className="gap-2.5">{account.windows.map((w) => <WindowRow key={w.window} w={w} now={now} unavailable={account.usage?.state === 'failed'} of={account.id} onResume={onResume} />)}</Figures>
                <UsageSays account={account} asks={onCheck !== undefined} />
                <HeldStill line="" className="gap-2.5">
                    {account.live?.org ? <span data-account-org="" className="truncate text-[var(--fg-3)]">{account.live.org}</span> : null}
                    {account.live?.loginExpiresAt ? <span data-account-login-expires="" className="text-[11px] text-[var(--fg-4)]">Sign-in good until {shortDateTime(Date.parse(account.live.loginExpiresAt))}</span> : null}
                </HeldStill>
            </div>
        </section>
    );
}

/** THE RIGHT COLUMN: another account, compact: its name, plan, a line per window and its Switch. */
function OtherAccount({ account, rank, now, action, signingIn, onCheck, onResume, ...key }: KeyCalls & ResumeCall & { account: AccountView; rank?: number | undefined; now: number; signingIn: boolean; action: { kind: 'switch' | 'sign-in'; run: () => unknown }; onCheck?: (() => unknown) | undefined }) {
    return (
        <section data-account={account.id} data-active="false" {...(rank !== undefined ? { 'data-switch-rank': rank } : {})} className="flex min-w-0 flex-col gap-1.5 rounded-md border border-[var(--border-1)] bg-[var(--surface-raised)] p-2">
            <div className="flex items-center gap-1.5">
                <Avatar size="xs" className="shrink-0" fallback={initial(account.label)} />
                <span className="min-w-0 flex-1 truncate font-medium" title={[account.label, account.email].filter((x, i, all) => x && all.indexOf(x) === i).join(', ')}>{account.label}</span>
                <PlanChip plan={account.plan} />
            </div>
            {/* Two accounts with alike names are told apart by their address (Tynn #1738). Its line is there before it is known. */}
            <span data-account-email="" title={account.email ?? undefined} className="h-4 truncate text-[11px] text-[var(--fg-3)]">{account.email === account.label ? null : account.email}</span>
            {/* One line for its badge, there before it is known; who pays has one of its own where the badge is a long one (Tynn #1591). */}
            <div className="flex h-6 min-w-0 items-center gap-1">{account.live && !saidBelow(account) ? <LiveBadge live={account.live} /> : null}{account.perUse ? null : <BillingChip account={account} />}</div>
            {account.perUse ? <div className="flex h-6 min-w-0 items-center gap-1"><BillingChip account={account} /></div> : null}
            <UsageState account={account} onCheck={onCheck} {...key} />
            <Figures account={account} now={now} className="gap-1.5">{account.windows.map((w) => <CompactWindow key={w.window} w={w} now={now} unavailable={account.usage?.state === 'failed'} of={account.id} onResume={onResume} />)}</Figures>
            {signingIn
                ? <span data-account-signing-in="" className="flex h-7 items-center self-end text-[11px] text-[var(--fg-3)]">Signing in…</span>
                : <Acts><div className="flex h-7 items-center justify-end">{action.kind === 'switch'
                ? <HostButton action="accounts.switch" of={account.id} type="button" size="xs" icon="arrow-right-left" data-action="account-switch" aria-label={`Switch to ${account.label}`} run={action.run}>Switch</HostButton>
                : <HostButton action="accounts.sign-in" of={account.id} type="button" size="xs" icon="log-in" data-action="account-sign-in" aria-label={`${signInWords(account)} to ${account.label}`} run={action.run}>{signInWords(account)}</HostButton>}</div></Acts>}
            <UsageSays account={account} asks={onCheck !== undefined} />
        </section>
    );
}

/** Who pays: the subscription the CLI reports, or per use (Tynn #1205). */
function BillingChip({ account }: { account: AccountView }) {
    if (account.perUse) return <>{account.method === 'key' ? <AccountKeyBadge /> : null}<PerUseBadge perUse={account.perUse} /></>;
    return account.live?.billing === 'subscription' ? <Badge size="sm" variant="soft" color="zinc" data-account-billing="">Subscription</Badge> : null;
}

/**
 * AN ACCOUNT'S USAGE READ (Tynn #1084): being read now ("Reading usage…"), why the last read failed, or never read; and, on
 * every card, "Check usage now", which reads THAT account at once. One whose read is paid for by use says so instead (Tynn #1205).
 */
function UsageState({ account, onCheck, onKeepKey, onCheckKey }: KeyCalls & { account: AccountView; onCheck?: (() => unknown) | undefined }) {
    const [replacing, setReplacing] = useState(false);
    const reading = account.usage?.state === 'reading', paid = usageReadPaid(account);
    const ask = paid && account.live?.signedIn === false ? undefined : onCheck;
    if (account.method === 'key') return <AccountKeyTry account={account} replacing={replacing} onReplacing={setReplacing} onKeepKey={onKeepKey} onTest={ask} onCheck={onCheckKey} />;
    if (account.cloud) return <CloudAccountTry account={account} onTest={ask} />;
    return <>
        {paid ? <PaidUsageRead of={account.id} perUse={account.perUse} unread={account.read === false} reading={reading} onCheck={ask} />
            : ask ? <div data-usage-ask="" className="flex"><HostButton action="accounts.read-usage" of={account.id} underWay={reading} type="button" size="xs" variant="ghost" icon="refresh-cw" data-action="check-usage" run={ask}>Check usage now</HostButton></div> : null}
    </>;
}

/**
 * What is said of that read, under everything the card can be asked (Tynn #1579), on the one line that is always there (Tynn #1591). Being
 * read replaces "not read yet", which stands in the place of the figures, above.
 */
function UsageSays({ account, asks }: { account: AccountView; asks: boolean }) {
    const reading = account.usage?.state === 'reading', paid = usageReadPaid(account), unread = account.read === false;
    if (account.method === 'key' || account.cloud) return null;
    // The button draws the work; the line does only where there is no button.
    const ask = asks && !(paid && account.live?.signedIn === false);
    return <UsageLine usage={account.usage} provider={account.provider} reading={unread && !paid ? undefined : <span data-account-usage-reading="" className="flex items-center gap-2 text-[var(--fg-3)]">{ask ? null : <Icon name="loader" size="xs" className="animate-spin" />}<span>Reading usage…</span></span>} />;
}

/** The tightest first, and what has no figure last: a line that is cut off never loses the limit that counts (Tynn #1738). */
const byNeed = (windows: readonly AccountWindowRow[], now: number): AccountWindowRow[] => {
    const near = (w: AccountWindowRow): number => ('unknown' in w || w.refreshed || w.resetsAtMs <= now ? Number.MAX_VALUE : nearness(w));
    return [...windows].sort((a, b) => near(a) - near(b));
};

/** One window in a few words. */
const windowSaid = (w: AccountWindowRow, now: number, failed: boolean): string => `${w.window} ${failed && noFigure(w, now) ? 'unavailable' : 'unknown' in w ? 'unknown' : w.refreshed || w.resetsAtMs <= now ? 'refreshed' : usedWords(w)}`;

/**
 * WHERE AN ACCOUNT'S FIGURES STAND, at least one line: until the first read that says that the usage is unknown. Read while the panel is open
 * they push nothing, however many windows there are (Tynn #1738).
 */
function Figures({ account, now, className, children }: { account: AccountView; now: number; className: string; children: ReactNode }) {
    if (account.windows.length === 0 && (account.method === 'key' || account.cloud)) return null;
    const unread = account.read === false && !usageReadPaid(account) && account.method !== 'key' && !account.cloud;
    return (
        <HeldStill className={`min-h-5 ${className}`} line={byNeed(account.windows, now).map((w) => windowSaid(w, now, account.usage?.state === 'failed')).join(' · ')}>
            {children}{unread ? <UsageUnknown reading={account.usage?.state === 'reading'} /> : null}
        </HeldStill>
    );
}

/** Tynn #1070: an account with no reading of its own yet. Its usage is unknown, also while it is read; no other account's figures stand in for it. */
function UsageUnknown({ reading }: { reading: boolean }) {
    return (
        <div data-account-usage-unknown="" {...(reading ? { 'data-account-usage-reading': '' } : {})} className="flex h-5 items-center gap-2 text-[11px] text-[var(--fg-3)]">
            <Icon name="circle-help" size="xs" />
            <span>{reading ? 'Usage unknown · Reading usage…' : 'Usage unknown: not read yet'}</span>
        </div>
    );
}

/**
 * A WINDOW WITH NO FIGURE WHILE THE LAST READ FAILED (Tynn #789): its old reading is past its reset (or it was never read), and
 * the read that would have said where it stands now failed. "Refreshed" claimed a figure nobody had; it is "Usage unavailable".
 */
const noFigure = (w: AccountWindowRow, now: number): boolean => 'unknown' in w || w.refreshed || w.resetsAtMs <= now;

type LiveRow = Extract<WindowReading, { refreshed: false }>;
/** A share read this short a time ago was read "just" now. */
const JUST_MS = 5 * 60_000;

/**
 * A LIMIT THAT IS OUT: until when, and what a later look at it said (Tynn #1643). The agents wait until then, but a limit is sometimes reset
 * early: a share read AFTER the refusal is said beside it, with the way to go on now. Its line is there before it is known, so nothing moves.
 */
function OutUntil({ w, now, of, onResume, compact = false }: ResumeCall & { w: LiveRow; now: number; of: string; compact?: boolean }) {
    const { checked } = w;
    return (
        <div data-account-out="" className={`flex flex-col text-[11px] text-[var(--fg-2)] ${compact ? '' : 'pl-14 @max-[18rem]:pl-0'}`}>
            <span data-account-out-until="" className="whitespace-nowrap">Out until {shortDateTime(w.resetsAtMs)}.</span>
            <div className={`flex flex-wrap content-start items-center gap-x-2 gap-y-1.5 ${compact ? 'min-h-14' : 'min-h-7 @max-[18rem]:min-h-14'}`}>
                {checked ? <>
                    <span data-account-checked="" className="whitespace-nowrap">{now - checked.at < JUST_MS ? 'Just checked' : `Checked ${clockOrDay(checked.at, now)}`}: {usedPct(checked)}% used.</span>
                    {onResume ? <Acts><HostButton action="accounts.resume-limit" of={of} type="button" size="xs" icon="play" className="shrink-0 whitespace-nowrap" data-action="account-resume" title="Its agents go on now, and do not wait for the reset" run={onResume}>Resume now</HostButton></Acts> : null}
                </> : null}
            </div>
        </div>
    );
}

function CompactWindow({ w, now, unavailable, of, onResume }: ResumeCall & { w: AccountWindowRow; now: number; unavailable: boolean; of: string }) {
    if (unavailable && noFigure(w, now)) {
        return <div data-account-window={w.window} data-level="unavailable" className="flex gap-2 text-[11px] text-[var(--fg-3)]"><span className="w-10 shrink-0">{w.window}</span><span>Usage unavailable</span></div>;
    }
    if ('unknown' in w) {
        return <div data-account-window={w.window} data-level="unknown" className="flex gap-2 text-[11px] text-[var(--fg-3)]"><span className="w-10 shrink-0">{w.window}</span><span>unknown</span></div>;
    }
    if (w.refreshed || w.resetsAtMs <= now) {
        return <div data-account-window={w.window} data-level="refreshed" className="flex gap-2 text-[11px] text-[var(--fg-3)]"><span className="w-10 shrink-0">{w.window}</span><span>Refreshed</span></div>;
    }
    const level = limitLevel(w);
    return (
        <div data-account-window={w.window} data-level={level} className="flex flex-col text-[11px]">
            <div className="flex items-center gap-2">
                <span className="w-10 shrink-0 text-[var(--fg-2)]">{w.window}</span>
                <Progress value={usedPct(w)} max={100} size="sm" color={LEVEL_COLOR[level]} aria-label={`${w.window} used`} className="flex-1" />
                <span className={`w-14 shrink-0 text-right tabular-nums ${LEVEL_TEXT[level]}`}>{usedWords(w)}</span>
            </div>
            {/* The reset is half of the switch-next rule, so it is read in full, not cut short. */}
            {w.out ? <OutUntil w={w} now={now} of={of} onResume={onResume} compact />
                : <span data-account-reset-in="" className="pl-12 text-[var(--fg-4)]" title={shortDateTime(w.resetsAtMs)}>{resetsIn(w.resetsAtMs, now)}</span>}
        </div>
    );
}

function WindowRow({ w, now, unavailable, of, onResume }: ResumeCall & { w: AccountWindowRow; now: number; unavailable: boolean; of: string }) {
    if (unavailable && noFigure(w, now)) {
        return (
            <div data-account-window={w.window} data-level="unavailable" className="flex items-center gap-2 text-[var(--fg-3)]">
                <span className="w-12 shrink-0 text-[var(--fg-2)]">{w.window}</span>
                <Icon name="ban" size="xs" />
                <span>Usage unavailable</span>
            </div>
        );
    }
    if ('unknown' in w) {
        return (
            <div data-account-window={w.window} data-level="unknown" className="flex items-center gap-2 text-[var(--fg-3)]">
                <span className="w-12 shrink-0 text-[var(--fg-2)]">{w.window}</span>
                <Icon name="circle-help" size="xs" />
                <span>unknown</span>
            </div>
        );
    }
    if (w.refreshed || w.resetsAtMs <= now) {
        return (
            <div data-account-window={w.window} data-level="refreshed" className="flex items-center gap-2 text-[var(--fg-3)]">
                <span className="w-12 shrink-0 text-[var(--fg-2)]">{w.window}</span>
                <span>Refreshed</span>
            </div>
        );
    }
    const level = limitLevel(w);
    return (
        <div data-account-window={w.window} data-level={level} className="@container flex flex-col gap-0.5">
            <div className="flex items-center gap-2">
                <span className="w-12 shrink-0 text-[var(--fg-2)]">{w.window}</span>
                <Progress value={usedPct(w)} max={100} size="sm" color={LEVEL_COLOR[level]} aria-label={`${w.window} used`} className="flex-1" />
                <span className={`w-16 shrink-0 text-right tabular-nums ${LEVEL_TEXT[level]}`}>{usedWords(w)}</span>
            </div>
            {/* Each on one line, and in a narrow column one under the other: "3h" that became "2h 59m" broke the date into a third line and moved what stands below (Tynn #1643). */}
            {w.out ? <OutUntil w={w} now={now} of={of} onResume={onResume} /> : (
                <div className="flex gap-x-2 whitespace-nowrap pl-14 text-[11px] @max-[18rem]:flex-col @max-[18rem]:pl-0">
                    <span data-account-resets-in="" className="text-[var(--fg-2)]">{resetsIn(w.resetsAtMs, now)}</span>
                    <span data-account-reset-at="" className="text-[var(--fg-4)]">{shortDateTime(w.resetsAtMs)}</span>
                </div>
            )}
        </div>
    );
}
