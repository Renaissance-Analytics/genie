import { Button } from '@particle-academy/react-fancy';
import { useState } from 'react';
import type { DeckItem } from '../../core/deck.js';
import { SHOW_TERMINAL_OPTION } from '../../core/terminal-surface.js';
import { useOnPage } from '../on-page.js';

interface Given {
    /** Those whose terminal is on the screen. */
    readonly items: readonly DeckItem[];
    readonly nameOf: (terminalId: string) => string | null;
    /** Absent: this window only looks. */
    readonly onAnswer: ((item: DeckItem, optionId: string) => unknown) | undefined;
    readonly refusal: { readonly itemId: string; readonly reason: string } | null;
}

/**
 * A TERMINAL THAT WAITS, ON THE PAGE THAT SHOWS IT (Tynn #1821): a line above it in place of its card, which lay over the very line the person
 * was to type on. It goes as the card would: when it is answered, when the terminal ends, or with Done.
 */
export function TerminalWaitLines({ items, nameOf, onAnswer, refusal }: Given) {
    useOnPage(items);
    return <>{items.map((item) => <One key={item.id} item={item} name={nameOf(item.terminal!)} onAnswer={onAnswer} refusal={refusal?.itemId === item.id ? refusal.reason : null} />)}</>;
}

function One({ item, name, onAnswer, refusal }: { item: DeckItem; name: string | null; onAnswer: Given['onAnswer']; refusal: string | null }) {
    const [going, setGoing] = useState(false);
    const done = item.answer.kind === 'inline' ? item.answer.options.find((o) => o.id !== SHOW_TERMINAL_OPTION) : undefined;
    return (
        <div data-terminal-waits={item.id} role="status" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--warning)]/40 bg-[var(--warning)]/10 px-3 py-1.5 text-[12px] text-[var(--fg-1)]">
            <span className="min-w-48 flex-1 [overflow-wrap:anywhere]"><b className="font-semibold">{item.agentName ?? 'An agent'}</b> waits for you in {name === null ? 'this terminal' : `the terminal ${name}`}.</span>
            {refusal ? <span role="alert" className="text-[var(--danger)]">{refusal}</span> : null}
            {done && onAnswer ? <Button size="xs" type="button" data-action="terminal-done" loading={going} disabled={going} onClick={() => { setGoing(true); void Promise.resolve(onAnswer(item, done.id)).finally(() => setGoing(false)); }}>{done.label}</Button> : null}
        </div>
    );
}
