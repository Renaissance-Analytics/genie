import { Button, Callout, Checkbox, Icon, MultiSwitch, Switch } from '@particle-academy/react-fancy';
import { useEffect, useRef, useState } from 'react';
import { followProvider, isFollowMode, type AccountSettingsFollowView, type FollowMode, type FollowPartId } from '../../core/account-settings-follow.js';
import { pressOf, type AccountsAction, type AccountsActResult } from '../../core/account-settings.js';
import { useWorking } from '../working.js';
import { AccountFailure } from './AccountFailure.js';
import { HostButton, useAtWork } from './HostButton.js';
import { HostChoice, SAID } from './HostChoice.js';

/**
 * WHICH SETTINGS FOLLOW A SWITCH (Tynn #1182), one choice for every account of the provider, under its accounts in Settings; and the
 * line in the Accounts popover when a deny or ask rule stayed behind. Drawn for any provider whose host says it has the choice.
 */
const MODES: ReadonlyArray<{ value: FollowMode; label: string }> = [
    { value: 'same', label: 'Same on every account' },
    { value: 'choose', label: 'Choose' },
    { value: 'separate', label: 'Separate' },
];
const words = (mode: FollowMode, main: string, stays: string): string => (mode === 'separate'
    ? `Each account has settings of its own. On another account, agents do not have your settings from ${main}.`
    : `When you switch accounts, your agents keep these settings from ${main}.${mode === 'same' ? ` ${stays} stay with ${main}.` : ''}`);

export function AccountSettingsFollow({ provider, view, onAct }: { provider: string; view: AccountSettingsFollowView; onAct: (action: AccountsAction) => Promise<AccountsActResult> }) {
    const [refused, setRefused] = useState<{ action: AccountsAction; reason: string } | null>(null);
    const working = useWorking();
    const servers = useRef(view.servers);
    servers.current = view.servers;
    // What the host has now ends the press that asked for it.
    useEffect(() => { working.look({}); }, [working, view.servers]);
    const known = followProvider(provider);
    // One list on the host: while a part of it changes, no other one does, and what another window asked shows here too.
    const atWork = useAtWork();
    if (known === null) return null;
    const follow = pressOf({ kind: 'follow', provider, mode: view.mode }), partOf = (id: FollowPartId) => `${follow.of} ${id}`;
    const following = atWork(follow) || known.parts.some((p) => atWork({ action: 'accounts.setting', of: partOf(p.id) }));
    /** `false`: refused, and said. */
    const act = async (action: AccountsAction): Promise<boolean> => {
        setRefused(null);
        const reason = await onAct(action).then((r) => (r.ok ? null : r.reason), (e: unknown) => (e instanceof Error ? e.message : String(e)));
        if (reason !== null) setRefused({ action, reason });
        return reason === null;
    };
    /**
     * ONE PLUGIN'S SERVER, ON OR OFF, WORKING FROM THE PRESS (Tynn #1285). A yes comes a moment before the list that shows it, so the switch
     * works until the list does; no answer is said after a while, and then it can be pressed again: set twice is set once.
     */
    const setServer = (action: Extract<AccountsAction, { kind: 'plugin-server' }>): void => {
        working.start(action.id, async () => { if (await act(action)) await new Promise<void>(() => {}); }, { again: true, over: () => servers.current?.some((s) => s.id === action.id && s.on === action.on) === true });
    };
    const saving = (id: string) => (working.on(id) && !working.late(id)) || atWork(pressOf({ kind: 'plugin-server', provider, id, on: true }));
    const on = view.parts.filter((p) => p.on).map((p) => p.id);
    const brings = known.brings.with.some((id) => on.includes(id)) ? ` ${known.brings.words}` : '';
    // Choose begins from what follows now; from Separate, from the usual parts.
    const choose = async (mode: string) => (isFollowMode(mode) && await act({ kind: 'follow', provider, mode, ...(mode === 'choose' ? { parts: on.length > 0 ? on : known.parts.filter((p) => p.on).map((p) => p.id) } : {}) }) ? undefined : SAID);
    const toggle = async (id: FollowPartId, checked: boolean) => (await act({ kind: 'follow', provider, mode: 'choose', parts: checked ? [...on, id] : on.filter((x) => x !== id) }) ? undefined : SAID);
    return (
        <div data-account-settings-follow={provider} data-mode={view.mode} className="mt-3 flex flex-col gap-3 border-t border-[var(--border-1)] pt-3 text-xs">
            <div className="flex flex-wrap items-start gap-3">
                <div className="flex min-w-48 flex-1 flex-col gap-0.5">
                    <span className="text-sm font-medium">{known.title}</span>
                    <span className="text-[var(--fg-3)]">{`${words(view.mode, view.main, known.stays)}${brings} Agents use a change the next time they start.`}</span>
                </div>
                <HostChoice {...follow} value={view.mode as string} run={(mode) => choose(mode)}>
                    {({ change }) => <MultiSwitch size="sm" list={MODES.map((m) => ({ value: m.value, label: m.label }))} value={view.mode} disabled={following} onValueChange={change} aria-label={`${known.title} when you switch accounts`} />}
                </HostChoice>
            </div>
            {view.missing ? <Callout color="amber" icon={<Icon name="info" size="sm" />} data-follow-missing="">{view.missing}</Callout> : null}
            {view.stayed ? <p data-follow-stayed="" className="text-[var(--fg-3)]">{view.stayed}</p> : null}
            {view.own ? <p data-follow-own="" className="text-[var(--fg-3)]">{view.own}</p> : null}
            {refused ? <AccountFailure reason={refused.reason} retry={{ action: refused.action, run: () => (refused.action.kind === 'plugin-server' ? setServer(refused.action) : act(refused.action).then(() => undefined)) }} onDismiss={() => setRefused(null)} mark={{ 'data-account-refused': refused.action.kind }} /> : null}
            {view.mode === 'choose' ? (
                <ul className="flex flex-col divide-y divide-[var(--border-1)]">
                    {known.parts.map((part) => {
                        const now = view.parts.find((p) => p.id === part.id);
                        return (
                            <li key={part.id} data-follow-part={part.id} data-on={now?.on ? 'true' : 'false'} className="flex items-center gap-3 py-2">
                                <HostChoice action="accounts.setting" of={partOf(part.id)} value={now?.on === true} run={(checked) => toggle(part.id, checked)}>
                                    {({ change }) => <Checkbox checked={now?.on === true} disabled={following} label={part.label} onCheckedChange={change} />}
                                </HostChoice>
                                <span className="min-w-0 flex-1 text-[var(--fg-3)]">{part.detail}</span>
                                {now?.found ? <span data-follow-found="" className="shrink-0 text-[var(--fg-4)]">{now.found}</span> : null}
                            </li>
                        );
                    })}
                </ul>
            ) : null}
            {view.servers && view.servers.length > 0 ? (
                <div data-follow-servers="" className="flex flex-col gap-1">
                    <span className="font-medium text-[var(--fg-2)]">MCP servers from your plugins, on your other accounts</span>
                    <ul className="flex flex-col divide-y divide-[var(--border-1)]">
                        {view.servers.map((s) => (
                            <li key={s.id} data-follow-server={s.id} data-on={s.on ? 'true' : 'false'} className="flex items-center gap-3 py-2">
                                <span className="min-w-0 flex-1 truncate"><span className="font-medium">{s.server}</span> <span className="text-[var(--fg-3)]">from {s.plugin.split('@')[0]}</span></span>
                                {saving(s.id) ? <span data-follow-server-saving="" role="status" className="flex shrink-0 items-center gap-1.5 text-[var(--fg-3)]"><Icon name="loader" size="xs" className="animate-spin" />Saving…</span> : null}
                                {working.late(s.id) ? <span data-follow-server-late="" role="status" className="shrink-0 text-[var(--fg-3)]">No answer yet</span> : null}
                                <Switch size="sm" checked={s.on} disabled={view.servers!.some((x) => saving(x.id))} aria-busy={saving(s.id) ? true : undefined} aria-label={`${s.server} from ${s.plugin.split('@')[0]}`} onCheckedChange={(on) => setServer({ kind: 'plugin-server', provider, id: s.id, on })} />
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}
            {view.mode === 'choose' ? (
                <div data-follow-never="" className="flex items-start gap-2 text-[var(--fg-3)]">
                    <Icon name="lock" size="xs" className="mt-0.5 shrink-0" />
                    <span><span className="font-medium text-[var(--fg-2)]">Never shared.</span> {known.never}</span>
                </div>
            ) : null}
        </div>
    );
}

/** In the popover, after a switch: the deny and ask rules that stayed behind, until it is put away or others stay (Tynn #1243). */
export function SettingsLeftBehind({ provider, left, onAct, onChoose }: { provider: string; left: { readonly key: string; readonly words: string }; onAct: (action: AccountsAction) => unknown; onChoose?: (() => void) | undefined }) {
    return (
        <Callout color="amber" icon={<Icon name="info" size="sm" />} data-settings-left={provider}>
            <p>{left.words}</p>
            <div className="mt-1.5 flex gap-1.5">
                {onChoose ? <Button type="button" size="xs" data-action="settings-left-choose" onClick={onChoose}>Choose what follows</Button> : null}
                <HostButton action="accounts.dismiss-left" of={provider} type="button" size="xs" variant="ghost" data-action="settings-left-dismiss" run={() => onAct({ kind: 'dismiss-left', provider, key: left.key })}>Dismiss</HostButton>
            </div>
        </Callout>
    );
}
