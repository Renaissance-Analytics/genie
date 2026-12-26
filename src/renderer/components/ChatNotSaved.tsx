import { Icon } from '@particle-academy/react-fancy';
import { useEffect, useId, useRef, useState } from 'react';
import { KEPT_WORDS, lostWords, type NotSaved, type SaveAnswer } from '../../core/not-saved.js';
import { HostButton } from './HostButton.js';

/**
 * THIS CHAT IS NOT BEING SAVED (Tynn #1251), where the person is: above the composer of the chat, and in the Agent view. The reason and the
 * one button; it goes by itself once the chat is saved. `onSave` absent = this window may not: no button.
 */
export function ChatNotSaved({ agentId, state, onSave }: { readonly agentId?: string | undefined; readonly state: NotSaved; readonly onSave?: (() => Promise<SaveAnswer>) | undefined }) {
    const own = useId();
    const [refused, setRefused] = useState<string | null>(null);
    const here = useRef(true);
    useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
    // The reason as it is when the answer comes: the same one is not said twice.
    const words = useRef(state.words);
    words.current = state.words;
    const press = (save: () => Promise<SaveAnswer>): Promise<void> => {
        setRefused(null);
        return save().catch((e: unknown): SaveAnswer => ({ ok: false, reason: e instanceof Error ? e.message : String(e) })).then((answer) => {
            if (!here.current) return;
            if (!answer.ok) setRefused(answer.reason === words.current ? 'Still not saved.' : answer.reason);
        });
    };
    const lost = lostWords(state.lost);
    return (
        <div data-chat-not-saved="" role="alert" className="flex min-w-0 items-start gap-2 whitespace-normal font-sans text-[12px] leading-normal text-[var(--fg-1)]">
            <Icon name="circle-alert" size="xs" className="mt-0.5 shrink-0 text-[var(--danger)]" />
            <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <p>{state.words}</p>
                {lost !== null ? <p data-chat-lost="">{lost}</p> : null}
                <p className="text-[11px] text-[var(--fg-3)]">{KEPT_WORDS}</p>
                {refused !== null ? <p data-save-refused="" className="text-[var(--danger)]">{refused}</p> : null}
            </div>
            {onSave ? <HostButton action="agent.save-chat" of={agentId ?? own} type="button" size="xs" color="blue" data-action="save-chat" className="shrink-0" busyWords="Saving…" run={() => press(onSave)}>{state.label}</HostButton> : null}
        </div>
    );
}
