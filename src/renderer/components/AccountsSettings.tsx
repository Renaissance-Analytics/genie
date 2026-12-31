import { Avatar, Badge, Button, Icon, Input, MultiSwitch } from '@particle-academy/react-fancy';
import { useEffect, useRef, useState } from 'react';
import { PANEL_RECHECK_MS } from '../../core/usage-probe.js';
import { chooseWords, type AccountView, type AccountsSnapshot, type AccountWindowRow } from '../../core/accounts-view.js';
import { CloudAccountTry, PaidUsageRead, PerUseBadge, PerUseConfirm, usageReadPaid } from './PerUseConfirm.js';
import type { PerUseQuestion } from '../../core/account-payment.js';
import { pressOfSetting } from '../../core/feature-press.js';
import { askedOf, confirmedAction, isYes, forgetRefusal, pressOf, SWITCH_OFFER_WINDOW_CHOICES, type AccountsAction, type AccountsActResult } from '../../core/account-settings.js';
import type { ClaudeSignInFailure, ClaudeSignInView } from '../../core/claude-accounts.js';
import { shortDateTime } from '../../core/clock-words.js';
import { usedWords } from '../../core/headroom.js';
import { SAVE_NOTE_CHOICES, saveNoteChoice, SAVE_NOTE_SETTING } from '../../core/save-note.js';
import { SETTINGS } from '../../core/settings.js';
import { parseSwitchOfferWindows } from '../../core/switch-offer.js';
import { ProviderLogo } from './ProviderLogo.js';
import { PlanChip } from './AccountsChip.js';
import { AccountFailure } from './AccountFailure.js';
import { AccountSettingsFollow } from './AccountSettingsFollow.js';
import { AccountKeyBadge, AccountKeyTry, type OnKeepKey } from './AccountKey.js';
import { AddAccountForm } from './AddAccountForm.js';
import { LiveBadge, SignInPending, signInWords } from './ClaudeSignIn.js';
import { HostButton, type HostAsk } from './HostButton.js';
import { HostChoice } from './HostChoice.js';
import { RowMenu } from './RowMenu.js';
import type { RowAction } from './hosting-rows.js';
import { UsageLine } from './UsageFailureNote.js';

/**
 * SETTINGS → PROVIDERS → ACCOUNTS (Tynn #484, Accounts S11). Every known account of each provider with its usage, the one
 * signed in on the host marked Active (every agent of the provider uses it, Tynn #751). A row has ONE button: Switch, or Sign in
 * again for an account its provider says is signed out (Tynn #1181); the rest is in its menu (Rename, Check usage now, Forget,
 * which is refused for the active account and says so, Sign out and remove). Under them, always, the way to a new one: Add
 * account (Codex too since Tynn #1190). One that works with an API key (Tynn #1452) has Replace key and Remove in its menu instead. Add account is there too; "Use another account" (Tynn #850) where the host's accounts cannot be asked. Above them, the windows that make Genie offer a switch (S8). There is no per-agent account: agents use the signed-in one.
 */
/** The choices of `when_active_account_out`, in the words of its setting. */
const WHEN_OUT_CHOICES: ReadonlyArray<{ value: 'ask' | 'switch'; label: string }> = [
    { value: 'ask', label: 'Ask me' },
    { value: 'switch', label: 'Switch to the account with the most room' },
];

export interface AccountsSettingsProps {
    readonly snapshot: AccountsSnapshot | undefined;
    /** The `switch_offer_windows` setting as stored. */
    readonly offerWindows: unknown;
    /** Its answer is shown at the choice. */
    readonly onSetOfferWindows: (value: string) => unknown;
    /** The `when_active_account_out` setting as stored (Tynn #1089): `ask` (the default) or `switch`. */
    readonly whenOut?: unknown;
    readonly onSetWhenOut?: ((value: string) => unknown) | undefined;
    /** The `tell_agents_to_save` setting as stored (Tynn #1441). */
    readonly saveNote?: unknown;
    readonly onSetSaveNote?: ((value: string) => unknown) | undefined;
    readonly onSwitch?: ((provider: string, choose?: string) => unknown) | undefined;
    readonly onAct?: ((action: AccountsAction) => Promise<AccountsActResult>) | undefined;
    /** An API key for an account (Tynn #1452), in a call of its own. */
    readonly onKeepKey?: OnKeepKey | undefined;
    /** The account whose Replace key form opens now, asked for elsewhere; `onReplaceShown` once it has. */
    readonly replaceKeyOf?: string | null | undefined;
    readonly onReplaceShown?: (() => void) | undefined;
    /** The failed sign-in whose card is brought into view, asked for by its notice; `onFailureShown` once it is. */
    readonly showFailureOf?: string | null | undefined;
    readonly onFailureShown?: (() => void) | undefined;
    readonly now?: number | undefined;
}

export function AccountsSettings({ snapshot, offerWindows, onSetOfferWindows, whenOut, onSetWhenOut, saveNote, onSetSaveNote, onSwitch, onAct, onKeepKey: keep, replaceKeyOf, onReplaceShown, showFailureOf, onFailureShown, now }: AccountsSettingsProps) {
    const at = now ?? Date.now();
    // Only the owner of a host that keeps keys is told so: nobody else is offered what would be refused (Tynn #1452).
    const onKeepKey = snapshot?.keys ? keep : undefined;
    // Tynn #1084: open, this page asks for readings (under the probe's 15-min rules), and every 5 min while it stays open.
    const act = useRef(onAct);
    act.current = onAct;
    const providers = (snapshot?.providers ?? []).map((p) => p.provider).join(',');
    useEffect(() => {
        if (providers === '') return undefined;
        const ask = () => { for (const provider of providers.split(',')) void act.current?.({ kind: 'read-usage', provider }); };
        ask();
        const timer = setInterval(ask, PANEL_RECHECK_MS);
        return () => clearInterval(timer);
    }, [providers]);
    const section = useRef<HTMLElement>(null), wanted = showFailureOf ? snapshot?.signInFailures?.find((f) => f.key === showFailureOf)?.accountId : undefined;
    useEffect(() => {
        const card = wanted === undefined ? undefined : [...section.current?.querySelectorAll<HTMLElement>('[data-sign-in-failed]') ?? []].find((e) => e.dataset['signInFailed'] === wanted);
        if (!card) return;
        card.scrollIntoView?.({ block: 'start' });
        onFailureShown?.();
    }, [wanted]);
    return (
        <section ref={section} data-settings-accounts="" className="mt-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-3">
                <div className="text-sm font-medium">Accounts</div>
                <div data-switch-offer-windows="" className="ml-auto flex items-center gap-2 text-xs text-[var(--fg-3)]">
                    <span>Offer a switch when</span>
                    <HostChoice {...pressOfSetting('switch_offer_windows')} value={parseSwitchOfferWindows(offerWindows) as string} run={(to) => onSetOfferWindows(to)}>
                        {({ change, busy }) => <MultiSwitch size="sm" list={SWITCH_OFFER_WINDOW_CHOICES.map((c) => ({ value: c.value, label: c.label }))}
                            value={parseSwitchOfferWindows(offerWindows)} disabled={busy} onValueChange={change} aria-label="Offer a switch when this window is nearly used" />}
                    </HostChoice>
                </div>
                {onSetWhenOut ? (
                    // WHEN THE ACTIVE ACCOUNT RUNS OUT (Tynn #1089): the person's rule; never a silent switch.
                    <div data-when-active-out="" className="flex items-center gap-2 text-xs text-[var(--fg-3)]">
                        <span>When the active account runs out</span>
                        <HostChoice {...pressOfSetting('when_active_account_out')} value={whenOut === 'switch' ? 'switch' : 'ask'} run={(to) => onSetWhenOut(to)}>
                            {({ change, busy }) => <MultiSwitch size="sm" list={WHEN_OUT_CHOICES.map((c) => ({ value: c.value, label: c.label }))}
                                value={whenOut === 'switch' ? 'switch' : 'ask'} disabled={busy} onValueChange={(v) => change(v === 'switch' ? 'switch' : 'ask')} aria-label="When the active account runs out" />}
                        </HostChoice>
                    </div>
                ) : null}
            </div>
            {onSetSaveNote ? (
                <div data-save-note="" className="flex flex-col gap-1 text-xs text-[var(--fg-3)]">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span>Tell agents to save when the limit is nearly used</span>
                        <HostChoice action="setting.save" of="tell_agents_to_save" value={saveNoteChoice(saveNote) as string} run={(to) => onSetSaveNote(to)}>
                            {({ change, busy }) => <MultiSwitch size="sm" className="max-sm:[&_button]:px-1.5" list={SAVE_NOTE_CHOICES.map((c) => ({ value: c.value, label: c.label }))}
                                value={saveNoteChoice(saveNote)} disabled={busy} onValueChange={change} aria-label="Tell agents to save when the limit is nearly used" />}
                        </HostChoice>
                    </div>
                    <p>{SETTINGS.find((s) => s.key === SAVE_NOTE_SETTING)?.description}</p>
                </div>
            ) : null}
            {snapshot === undefined ? <p className="text-sm text-[var(--fg-3)]">Accounts show once Genie’s host answers.</p> : null}
            {snapshot?.providers.map((p) => (
                <div key={p.provider} data-settings-accounts-provider={p.provider} className="flex flex-col">
                    <ProviderLogo provider={p.provider} size="md" className="mb-1 text-[var(--fg-1)]" />
                    <ul className="divide-y divide-[var(--border-1)]">
                        {p.accounts.map((a) => <AccountRow key={a.id} account={a} now={at} onSwitch={onSwitch} onAct={onAct} onKeepKey={onKeepKey} replaceNow={onKeepKey !== undefined && replaceKeyOf === a.id} onReplaceShown={onReplaceShown}
                            signIn={snapshot.signIns?.find((x) => x.accountId === a.id)}
                            failure={snapshot.signInFailures?.find((x) => x.accountId === a.id)} />)}
                    </ul>
                    {onAct
                        ? <AddAccount provider={p.provider} clouds={snapshot.clouds} awsSetUp={snapshot.awsSetUp} keys={snapshot.keys} onKeepKey={onKeepKey} onAct={onAct} failures={(snapshot.signInFailures ?? []).filter((f) => (f.provider ?? 'claude') === p.provider && !p.accounts.some((a) => a.id === f.accountId))} />
                        /* USE ANOTHER ACCOUNT (Tynn #850): naming no account, even with one known. */
                        : <HostButton action="accounts.sign-in" of={p.provider} type="button" size="xs" variant="ghost" icon="user-plus" data-action="account-use-another" className="self-start" run={() => onSwitch?.(p.provider)}>Use another account</HostButton>}
                    {p.follow && onAct ? <AccountSettingsFollow provider={p.provider} view={p.follow} onAct={onAct} /> : null}
                </div>
            ))}
        </section>
    );
}

/** Asked before an account with an API key goes (Tynn #1452). */
const REMOVE_KEY = 'Its key is deleted from this computer’s keychain. Your conversations are kept. The key itself goes on working until you delete it in the Claude Console.';

function usageWords(w: AccountWindowRow, now: number): string {
    if ('unknown' in w) return 'unknown';
    if (w.refreshed || w.resetsAtMs <= now) return 'Refreshed';
    return `${usedWords(w)} · ${shortDateTime(w.resetsAtMs)}`;
}

/**
 * ADD ACCOUNT (Tynn #1181): the popover's form, here. A sign-in that failed for an account that is gone again (it was added for that
 * sign-in) is said here, since it has no row; its Retry carries the name.
 */
function AddAccount({ provider, clouds, awsSetUp, keys, onKeepKey, onAct, failures }: { provider: string; clouds?: boolean | undefined; awsSetUp?: boolean | undefined; keys?: boolean | undefined; onKeepKey?: OnKeepKey | undefined; onAct: NonNullable<AccountsSettingsProps['onAct']>; failures: readonly ClaudeSignInFailure[] }) {
    const [adding, setAdding] = useState(false);
    const [refused, setRefused] = useState<{ action: AccountsAction; reason: string } | null>(null);
    const [asking, setAsking] = useState<{ action: AccountsAction; question: PerUseQuestion } | null>(null);
    const act = (action: AccountsAction) => {
        setRefused(null); if (!isYes(action)) setAsking(null);
        return onAct(action).finally(() => setAsking((now) => (now && isYes(action, now.action) ? null : now))).then((r) => { if (!r.ok && r.confirm) setAsking({ action, question: r.confirm }); else if (!r.ok) setRefused({ action, reason: r.reason }); }, (e: unknown) => setRefused({ action, reason: e instanceof Error ? e.message : String(e) }));
    };
    const askTo = (action: AccountsAction) => ({ action, run: () => act(action) });
    return (
        <div data-settings-add-account="" className="flex flex-col gap-2 py-1 text-xs">
            {refused ? <AccountFailure reason={refused.reason} retry={{ action: refused.action, run: () => act(refused.action) }} onDismiss={() => setRefused(null)} mark={{ 'data-account-refused': refused.action.kind }} /> : null}
            {asking ? <PerUseConfirm key={askedOf(asking.action)} question={asking.question} of={askedOf(asking.action)} onCancel={() => setAsking(null)} onConfirm={() => act(confirmedAction(asking.action))} /> : null}
            {failures.map((f) => <AccountFailure key={f.key} reason={f.reason} install={f.install} installing={f.installing} getIt={askTo({ kind: 'install-program', key: f.key })} setUp={f.setUp} setItUp={(names) => askTo({ kind: 'set-up-profile', key: f.key, setUp: names })} retry={{ action: f.retry, run: () => act(f.retry) }} putAway={askTo({ kind: 'cancel-sign-in', id: f.accountId })} mark={{ 'data-sign-in-failed': f.accountId }} />)}
            {adding
                ? <AddAccountForm provider={provider} clouds={clouds} awsSetUp={awsSetUp} keys={keys} onKeepKey={onKeepKey} onCancel={() => setAdding(false)} onAdd={(action) => act(action).then(() => setAdding(false))} />
                : <Button type="button" size="xs" variant="ghost" icon="plus" data-action="account-add" className="self-start" onClick={() => setAdding(true)}>Add account</Button>}
        </div>
    );
}

function AccountRow({ account, now, onSwitch, onAct, onKeepKey, replaceNow, onReplaceShown, signIn, failure }: { account: AccountView; now: number; onKeepKey: OnKeepKey | undefined; replaceNow: boolean; onReplaceShown: (() => void) | undefined; signIn?: ClaudeSignInView | undefined; failure?: ClaudeSignInFailure | undefined; onSwitch: AccountsSettingsProps['onSwitch']; onAct: AccountsSettingsProps['onAct'] }) {
    const [renaming, setRenaming] = useState<string | null>(null);
    /** It works with an API key (Tynn #1452); another one is being typed. */
    const keyed = account.method === 'key';
    const [replacing, setReplacing] = useState(false);
    const place = useRef<HTMLLIElement>(null);
    useEffect(() => {
        if (!replaceNow || !keyed) return;
        setReplacing(true);
        place.current?.scrollIntoView?.({ block: 'center' });
        onReplaceShown?.();
    }, [replaceNow, keyed]);
    // A REFUSAL, WITH RETRY AND DISMISS, as in the popover (Tynn #1165). It stays until the row's next action, or Dismiss.
    const [refused, setRefused] = useState<{ action: AccountsAction; reason: string } | null>(null);
    // Who is billed, asked before the switch (Tynn #1205).
    const [asking, setAsking] = useState<{ action: AccountsAction; question: PerUseQuestion } | null>(null);
    // Retry is what THIS drawing of the row would do: Forget refused for the active account looks again after a switch away.
    const refusedAction = useRef<AccountsAction | null>(null);
    const refuse = (action: AccountsAction, reason: string) => { refusedAction.current = action; setRefused({ action, reason }); };
    const act = (action: AccountsAction) => {
        setRefused(null); if (!isYes(action)) setAsking(null);
        return onAct?.(action).finally(() => setAsking((now) => (now && isYes(action, now.action) ? null : now))).then((r) => { if (!r.ok && r.confirm) setAsking({ action, question: r.confirm }); else if (!r.ok) refuse(action, r.reason); else setRenaming(null); }, (e: unknown) => refuse(action, e instanceof Error ? e.message : String(e)));
    };
    // SWITCH BY ID (the review of #2139; Codex too since Tynn #1190): the host makes it active when its provider says it is signed
    // in and signs it in only when it is not. Never a login by its email: two accounts may share one.
    const switchTo = (): unknown => (onAct ? act({ kind: 'switch', id: account.id }) : onSwitch?.(account.provider, chooseWords(account)));
    const forget = () => {
        const why = forgetRefusal(account);
        if (why) { refuse({ kind: 'forget', id: account.id }, why); return undefined; }
        return act({ kind: 'forget', id: account.id });
    };
    const retry = () => { const action = refusedAction.current; return action?.kind === 'forget' ? forget() : action ? act(action) : undefined; };
    // Only an account its provider SAID is signed out is said to be; one not asked yet has Switch, and the host asks (#2139).
    const signedOut = onAct !== undefined && account.live?.signedIn === false;
    // Codex's main account signs in again in Codex itself: here it would get a folder that takes its place (Tynn #1190).
    // Also while it is signed out: an entry that came when it was signed in again pushed the others down in an open menu (Tynn #1643).
    const again = onAct !== undefined && (account.provider === 'claude' || account.ownDirectory === true);
    const menu: readonly RowAction[] = keyed ? [
        ...(onKeepKey ? [{ id: 'replace-key', label: 'Replace key', icon: 'key-round', acts: [] }] : []),
        { id: 'rename', label: 'Rename', icon: 'pencil', acts: [] },
        // The active one is refused without a question: the row says what to do first.
        ...(onAct ? [{ id: 'sign-out', label: 'Remove', icon: 'trash-2', acts: [], danger: true, ...(account.active ? {} : { confirm: { title: `Remove ${account.label}?`, body: REMOVE_KEY, confirmLabel: 'Remove account and key' } }) }] : []),
    ] : [
        ...(again ? [{ id: 'sign-in', label: signInWords(account), icon: 'log-in', acts: [] }] : []),
        { id: 'rename', label: 'Rename', icon: 'pencil', acts: [] },
        // One whose read is paid for by use has its own button in the row, which says so (Tynn #1205).
        ...(onAct && !usageReadPaid(account) ? [{ id: 'check-usage', label: 'Check usage now', icon: 'refresh-cw', acts: [], disabled: account.usage?.state === 'reading' }] : []),
        { id: 'forget', label: 'Forget', icon: 'user-minus', acts: [] },
        // SIGN OUT AND REMOVE (Tynn #1011): prism-acp's logout() for an account with a folder of its own, not the one every
        // agent uses; then the account and its folder go. No window, no terminal.
        ...(account.ownDirectory === true && !account.active ? [{ id: 'sign-out', label: 'Sign out and remove', icon: 'log-out', acts: [], danger: true }] : []),
    ];
    // It takes a while: Claude Code is asked to sign out, and then whether it is. The row says so from the press.
    const [leaving, setLeaving] = useState(false);
    const run = (id: string) => {
        if (id === 'sign-in') return act({ kind: 'sign-in', id: account.id });
        else if (id === 'rename') { setRefused(null); setRenaming(account.label); }
        else if (id === 'check-usage') return act({ kind: 'read-usage', provider: account.provider, id: account.id, manual: true });
        else if (id === 'forget') return forget();
        else if (id === 'replace-key') { setRefused(null); setReplacing(true); }
        else if (id === 'sign-out' && keyed && forgetRefusal(account) !== null) refuse({ kind: 'sign-out', id: account.id }, forgetRefusal(account)!);
        else if (id === 'sign-out') {
            setLeaving(true);
            const left = Promise.resolve(act({ kind: 'sign-out', id: account.id }));
            void left.finally(() => setLeaving(false));
            return left;
        }
        return undefined;
    };
    const gone = pressOf({ kind: 'forget', id: account.id });
    const asks: Readonly<Record<string, HostAsk>> = {
        'sign-in': pressOf({ kind: 'sign-in', id: account.id }), 'check-usage': pressOf({ kind: 'read-usage', provider: account.provider, id: account.id }), forget: gone, 'sign-out': gone,
    };
    return (
        <li ref={place} data-settings-account={account.id} data-active={account.active ? 'true' : 'false'} className="flex min-w-0 flex-col gap-1 py-2 text-sm">
            {/* WHAT CAN BE PRESSED STANDS AT THE RIGHT, and the badges on a line of their own under the name (Tynn #1591): a longer badge moved the buttons. */}
            <div className="flex items-center gap-2">
                <div className="flex h-7 min-w-0 flex-1 items-center gap-2">
                <Avatar size="xs" className="shrink-0" fallback={(account.label.trim()[0] ?? '?').toUpperCase()} />
                {renaming === null ? (
                    <span data-account-name="" title={account.label} className="max-w-[70%] shrink-0 truncate font-medium">{account.label}</span>
                ) : (
                    <Input size="sm" value={renaming} onValueChange={setRenaming} data-account-rename-input="" aria-label={`New name for ${account.label}`} className="w-48" />
                )}
                {account.email && account.email !== account.label ? <span title={account.email} className="min-w-0 truncate text-xs text-[var(--fg-3)]">{account.email}</span> : null}
                </div>
                {renaming !== null ? (
                    <span className="ml-auto flex items-center gap-1.5">
                        <HostButton action="accounts.rename" of={account.id} type="button" size="xs" data-action="account-rename-save" disabled={!renaming.trim()} run={() => act({ kind: 'rename', id: account.id, label: renaming.trim() })}>Save</HostButton>
                        <Button type="button" size="xs" variant="ghost" data-action="account-rename-cancel" onClick={() => setRenaming(null)}>Cancel</Button>
                    </span>
                ) : signIn ? null : leaving ? (
                    <span data-account-leaving="" role="status" className="ml-auto flex items-center gap-1.5 text-xs text-[var(--fg-3)]"><Icon name="loader" size="xs" className="animate-spin" />{keyed ? 'Removing…' : 'Signing out…'}</span>
                ) : (
                    <span className="ml-auto flex items-center gap-1.5">
                        {signedOut
                            ? <HostButton action="accounts.sign-in" of={account.id} type="button" size="xs" icon="log-in" data-action="account-sign-in" aria-label={`${signInWords(account)} to ${account.label}`} run={() => run('sign-in')}>{signInWords(account)}</HostButton>
                            : !account.active ? <HostButton action="accounts.switch" of={account.id} type="button" size="xs" icon="arrow-right-left" data-action="account-switch" aria-label={`Switch to ${account.label}`} run={switchTo}>Switch</HostButton> : null}
                        <RowMenu items={menu} asks={asks} onRun={(item) => run(item.id)} label={`More for ${account.label}`} />
                    </span>
                )}
            </div>
            {/* A line for each kind in a narrow window, as on the card in the panel: the longest badge took a line more. */}
            <div data-account-badges="" className="flex h-6 min-w-0 items-center gap-1.5 whitespace-nowrap pl-7 max-sm:h-auto max-sm:flex-col max-sm:items-start max-sm:gap-1">
                <div className="flex h-6 min-w-0 items-center gap-1.5">
                    {account.active ? <Badge size="sm" variant="outline" color="blue" data-account-active="">Active</Badge> : null}
                    {account.live ? <LiveBadge live={account.live} /> : null}
                </div>
                <div className="flex h-6 min-w-0 items-center gap-1.5">
                    <PlanChip plan={account.plan} />
                    {keyed ? <AccountKeyBadge /> : null}
                    {account.perUse ? <PerUseBadge perUse={account.perUse} /> : null}
                </div>
            </div>
            {signIn ? <div className="pl-7 text-xs"><SignInPending signIn={signIn} onAct={onAct} /></div> : null}
            <div className="flex flex-wrap gap-3 pl-7 text-xs text-[var(--fg-3)]">
                {/* Tynn #1070: an account never read says so; one read lists the windows IT has, and only those. */}
                {keyed ? <AccountKeyTry account={account} replacing={replacing} onReplacing={setReplacing} onKeepKey={onKeepKey} onTest={onAct ? () => act({ kind: 'test-account', id: account.id }) : undefined} onCheck={onAct ? () => onAct({ kind: 'check-key', id: account.id }) : undefined} />
                    : account.cloud ? <CloudAccountTry account={account} onTest={onAct ? () => act({ kind: 'test-account', id: account.id }) : undefined} /> : account.read === false && !usageReadPaid(account)
                    ? <span data-account-usage-unknown="" {...(account.usage?.state === 'reading' ? { 'data-account-usage-reading': '' } : {})}>{account.usage?.state === 'reading' ? 'Usage unknown · Reading usage…' : 'Usage unknown: not read yet'}</span> : null}
                {usageReadPaid(account) && !account.cloud && !keyed ? <PaidUsageRead of={account.id} perUse={account.perUse} unread={account.read === false} reading={account.usage?.state === 'reading'} onCheck={onAct && !signedOut ? () => act({ kind: 'read-usage', provider: account.provider, id: account.id, manual: true }) : undefined} /> : null}
                {account.windows.map((w) => <span key={w.window} data-account-usage={w.window}><span className="text-[var(--fg-2)]">{w.window}</span> {usageWords(w, now)}</span>)}
            </div>
            {/* ONE LINE FOR WHAT IS SAID OF IT, there also when it is empty (Tynn #1591), so the rows below never move: to sign in, being read
                now, or why it could not be (Tynn #1084). Signed out is why it could not be read, so that is not said twice. */}
            {signedOut && !signIn ? <div data-account-signed-out="" data-account-line="" title={`${signInWords(account)} before agents can use it.`} className="flex h-5 min-w-0 items-center pl-7 text-[11px] text-[var(--warning)]"><span className="truncate">{`${signInWords(account)} before agents can use it.`}</span></div>
                : keyed || account.cloud ? null : <UsageLine className="pl-7" usage={account.usage} provider={account.provider} reading={account.read === false ? undefined : <span data-account-usage-reading="" className="text-[var(--fg-3)]">Reading usage…</span>} />}
            {failure ? <div className="pl-7 text-xs"><AccountFailure reason={failure.reason} install={failure.install} installing={failure.installing} getIt={{ action: { kind: 'install-program', key: failure.key }, run: () => act({ kind: 'install-program', key: failure.key }) }} setUp={failure.setUp} setItUp={(names) => { const action: AccountsAction = { kind: 'set-up-profile', key: failure.key, setUp: names }; return { action, run: () => act(action) }; }} retry={{ action: failure.retry, run: () => act(failure.retry) }} putAway={{ action: { kind: 'cancel-sign-in', id: failure.accountId }, run: () => act({ kind: 'cancel-sign-in', id: failure.accountId }) }} mark={{ 'data-sign-in-failed': failure.accountId }} /></div> : null}
            {asking ? <div className="pl-7"><PerUseConfirm key={askedOf(asking.action)} question={asking.question} of={askedOf(asking.action)} onCancel={() => setAsking(null)} onConfirm={() => act(confirmedAction(asking.action))} /></div> : null}
            {refused ? <div className="pl-7 text-xs"><AccountFailure reason={refused.reason} retry={{ action: refused.action, run: retry }} onDismiss={() => setRefused(null)} mark={{ 'data-account-refused': refused.action.kind }} /></div> : null}
        </li>
    );
}
