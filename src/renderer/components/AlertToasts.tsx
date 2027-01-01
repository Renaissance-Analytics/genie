import { Button } from '@particle-academy/react-fancy';
import { useState } from 'react';
import { useAlertHeld } from '../alert-held.js';
import { WorkspaceSwatch } from '../workspace-colors.js';
import { personLine } from '../../core/person-text.js';
import { limitStack } from '../../core/approval-toasts.js';
import { ToastFold } from '../toast-fold.js';

/**
 * GENIE'S OWN ALERT TOASTS, BOTTOM-LEFT (genie#1211; the owner, 2026-10-26: "move this toast to the left side. it's
 * annoying when it covers the chat"). While Genie's window has focus an alert shows here, clear of the docked chat; the
 * OS notification is only for when Genie is behind another app (App.tsx, core/alerts.ts alertDelivery).
 *
 * Since Tynn #730 it is drawn in the SAME column as the approval toasts (ToastColumn), above them, so the two never overlap,
 * with the same rule: three drawn, the rest "+N more", which expands. Newest nearest the corner, and that one stays at
 * the top of what is seen of the column while the cards under it are scrolled (Tynn #1768, alert-held.ts).
 */
export interface AlertToast {
    readonly id: string;
    readonly title: string;
    readonly body: string;
    /** The alerting agent's workspace colour (genie#1300), beside its address. Absent = none (Genie's own, or not known). */
    readonly color?: string | undefined;
    /** One click that does the thing the toast is about (Tynn #722: Show terminal). Absent = the toast only informs. */
    readonly action?: { readonly label: string; readonly run: () => void } | undefined;
    /** What it is about (a failed sign-in's key, Tynn #1165): a later one about the same takes its place (alert-list.ts). */
    readonly about?: string | undefined;
    /** The Deck item it is about: it goes when that no longer waits (use-alerts.ts). */
    readonly deckId?: string | undefined;
    /** The agents it calls broken: it goes when none of them is any more (use-alerts.ts). */
    readonly brokenAgents?: readonly string[] | undefined;
    /** It says what a person has to act on, and nothing else keeps it: it goes with its own close button alone. */
    readonly stays?: true | undefined;
}

export function AlertToasts(props: { toasts: readonly AlertToast[]; onDismiss: (id: string) => void }) {
    return props.toasts.length === 0 ? null : <Alerts {...props} />;
}
function Alerts({ toasts, onDismiss }: { toasts: readonly AlertToast[]; onDismiss: (id: string) => void }) {
    const [expanded, setExpanded] = useState(false), group = useAlertHeld();
    const { shown, more, expanded: open } = limitStack([...toasts].reverse(), expanded);
    return (
        <div ref={group} data-alert-toasts="" role="status" aria-live="polite" className="contents">
            {shown.map((t, i) => (
                <ToastFold key={t.id} id={t.id} needs={false} holds={i === 0} title={personLine(t.title)}>
                <div data-alert-toast={t.id} className="flex items-start gap-2 rounded-lg border border-[var(--border-1)] bg-[var(--bg-1)] px-3 py-2 text-[13px] shadow-lg">
                    <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1.5 truncate font-medium"><WorkspaceSwatch color={t.color} /><span className="truncate">{personLine(t.title)}</span></p>
                        <p className={`${t.stays ? '[overflow-wrap:anywhere]' : 'line-clamp-3'} text-[var(--fg-3)]`}>{personLine(t.body)}</p>
                        {t.action ? <Button size="xs" type="button" data-alert-toast-action={t.id} className="mt-1" onClick={() => { t.action?.run(); onDismiss(t.id); }}>{t.action.label}</Button> : null}
                    </div>
                    <Button size="xs" type="button" data-alert-toast-dismiss={t.id} aria-label="Dismiss" className="shrink-0 text-[var(--fg-4)] hover:text-[var(--fg-2)]" onClick={() => onDismiss(t.id)}>×</Button>
                </div>
                </ToastFold>
            ))}
            {more > 0 ? (
                <Button type="button" size="xs" data-alert-more={more} className="pointer-events-auto shrink-0 self-start rounded-full border border-[var(--border-1)] bg-[var(--bg-1)] px-3 shadow-lg" onClick={() => setExpanded(true)}>
                    {`+${more} more`}
                </Button>
            ) : open ? (
                <Button type="button" size="xs" data-alert-fewer="" className="pointer-events-auto shrink-0 self-start rounded-full border border-[var(--border-1)] bg-[var(--bg-1)] px-3 shadow-lg" onClick={() => setExpanded(false)}>
                    Show fewer
                </Button>
            ) : null}
        </div>
    );
}
