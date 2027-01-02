import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Button } from '@particle-academy/react-fancy';
import { CONTROL_NEEDED } from '../../core/remote.js';
import type { HeldSend } from '../../core/send-grace.js';
import { useNow } from '../use-now.js';

/** Takes control of the computer this page works on, from whoever has it: what a message refused for lack of it needs (Tynn #1728). */
export const TakeControlContext = createContext<(() => Promise<{ readonly ok: boolean; readonly reason?: string } | undefined>) | null>(null);

/** What a person may do with a message this window still has. */
export interface SendActions {
    /** Out of the chat and back into the composer: before it went, or once it was refused. */
    readonly onUndo: (id: string) => void;
    /** Now, without waiting out the window; a refused one, once more. */
    readonly onSendNow: (id: string) => void;
    /** A refused one that could not be sent again either, and why. */
    readonly onNotSent: (id: string, reason: string) => void;
    /** A refused one, out of the chat. */
    readonly onRemove: (id: string) => void;
}

/**
 * UNDER A MESSAGE THE HOST'S OWN ROW IS NOT THERE FOR YET (Tynn #745, #1718, core/send-grace.ts): the seconds left, with Undo and Send now;
 * then Sending, and Sent once the host has it; that it goes after the one before it; or why it was not sent (`refused`), to be sent again. The message
 * itself is the chat's own row (ChatMessages), so nothing below it moves as the host's takes its place.
 *
 * ESC TO UNSEND (Tynn #1029): beside the countdown, the key that takes it back (the chat's `unsendOnEscape`), and Undo names it too.
 */
export function ChatSendLine({ send: h, now: fixed, refused, touch = false, onUndo, onSendNow, onNotSent, onRemove }: { send: HeldSend; now?: number | undefined; refused?: ReactNode; /** Its buttons are for a thumb. */ touch?: boolean | undefined } & SendActions) {
    const now = useNow(!h.sending && !h.behind && h.stage === undefined, fixed, 250);
    const takeControl = useContext(TakeControlContext), needs = takeControl !== null && h.reason?.endsWith(CONTROL_NEEDED) === true;
    /** Without control it would only be refused again, so what stood in the way of taking it is said instead. */
    const takeAndSend = async (): Promise<void> => {
        const r = await takeControl?.().catch((error: unknown) => ({ ok: false, reason: error instanceof Error ? error.message : String(error) }));
        if (r?.ok === false) onNotSent(h.id, r.reason ?? 'Control could not be taken.'); else onSendNow(h.id);
    };
    const small = touch ? 'min-h-11 px-2 text-[13px]' : 'h-auto px-1 py-0 text-[11px]';
    if (h.stage === 'refused') return (
        <div data-chat-send-state="refused" className="flex max-w-full flex-col items-end gap-1">
            {refused}
            <span className="flex flex-wrap items-center justify-end gap-1.5">
                <Button size="xs" type="button" data-action="send-again" data-held={h.id} onClick={() => { if (needs) void takeAndSend(); else onSendNow(h.id); }} className={touch ? 'min-h-11' : ''}>{needs ? 'Take control and send' : 'Send again'}</Button>
                <Button size="xs" variant="ghost" type="button" data-action="edit-send" data-held={h.id} title={h.unknown ? 'It may have arrived. Back into the message box' : 'Back into the message box'} onClick={() => onUndo(h.id)} className={small}>Edit</Button>
                <Button size="xs" variant="ghost" type="button" icon="x" data-action="remove-send" data-held={h.id} aria-label="Remove this message" title="Remove this message" onClick={() => onRemove(h.id)} className={touch ? 'min-h-11 min-w-11' : ''} />
            </span>
        </div>
    );
    return (
        <span data-chat-send-state={h.stage ?? (h.sending ? 'sending' : h.behind ? 'behind' : 'held')} className="flex min-h-5 items-center justify-end gap-1.5 font-mono text-[11px] text-[var(--fg-3)]">
            {h.stage === 'sent' ? <span>Sent</span> : h.sending ? <span>Sending</span> : h.behind ? (
                <>
                    <span>Goes after the one before it</span>
                    <Button size="xs" variant="ghost" type="button" data-action="undo-send" data-held={h.id} aria-keyshortcuts="Escape" title="Unsend (Esc)" onClick={() => onUndo(h.id)} className={`${small} text-[var(--fg-1)]`}>Undo</Button>
                </>
            ) : (
                <>
                    <span>Sending in {Math.max(1, Math.ceil((h.until - now) / 1000))} s</span>
                    <span data-unsend-hint="" className="text-[var(--fg-4)]">· <kbd className="rounded border border-[var(--border-1)] px-1 font-mono">Esc</kbd> to unsend</span>
                    <Button size="xs" variant="ghost" type="button" data-action="undo-send" data-held={h.id} aria-keyshortcuts="Escape" title="Unsend (Esc)" onClick={() => onUndo(h.id)} className={`${small} text-[var(--fg-1)]`}>Undo</Button>
                    <Button size="xs" variant="ghost" type="button" data-action="send-now" data-held={h.id} onClick={() => onSendNow(h.id)} className={`${small} text-[var(--fg-2)]`}>Send now</Button>
                </>
            )}
        </span>
    );
}

/**
 * Whether the agent a send was kept back by (its own hold, Tynn #1159) has started since: seen not running, then running. What the window
 * shows can lag the host's answer, so running alone says nothing.
 */
export function useStartedSince(sends: readonly HeldSend[], agentRunning: boolean): boolean {
    const id = sends.findLast((h) => h.startHeld === true)?.id ?? null;
    const [saw, setSaw] = useState<{ id: string | null; down: boolean; started: boolean }>({ id: null, down: false, started: false });
    useEffect(() => {
        setSaw((s) => {
            const at = s.id === id ? s : { id, down: false, started: false };
            if (id === null || at.started) return at;
            if (!agentRunning) return at.down ? at : { ...at, down: true };
            return at.down ? { ...at, started: true } : at;
        });
    }, [id, agentRunning]);
    return saw.id === id && id !== null && saw.started;
}
