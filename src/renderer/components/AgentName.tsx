import { Icon, Input } from '@particle-academy/react-fancy';
import { useEffect, useState } from 'react';
import { agentSlug } from '../../core/agent-create.js';
import type { RenameAnswer } from '../../core/agent-names.js';
import { useTyped } from '../typed.js';
import { HostButton } from './HostButton.js';

/**
 * AN AGENT'S NAME, on its settings (Tynn #1277). The button is there once another name is typed, and says beside it what the name
 * becomes. A refusal stands at the button and the typed name stays, also when the agent gets another name elsewhere (Tynn
 * #1287). One that did not finish is gone on with here.
 */
export function AgentName({ agentId, name, renaming, waits, onRename }: { readonly agentId: string; readonly name: string; readonly renaming?: string | undefined; /** Tynn has not got it yet, and gets it by itself. */ readonly waits: boolean; readonly onRename: (to: string) => Promise<RenameAnswer> }) {
    const { value: typed, put: setTyped } = useTyped(name);
    const [later, setLater] = useState<string | null>(null);
    const slug = agentSlug(typed);
    // It has the name that was typed: the field says it as it is.
    useEffect(() => { if (slug === name) setTyped(name); }, [name]);
    const other = renaming === undefined && slug !== '' && slug !== name, to = renaming ?? slug;
    const ask = async (): Promise<RenameAnswer> => {
        setLater(null);
        const answer = await onRename(to);
        if (answer.ok && answer.later) setLater(answer.name);
        return answer;
    };
    return (
        <div data-settings-row="name" className="mb-3 border-b border-[var(--border-1)] pb-3">
            <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-[.04em] text-[var(--fg-4)]">Name</h3>
            <div className="flex flex-wrap items-center gap-2">
                <Input size="sm" value={renaming ?? typed} disabled={renaming !== undefined} onValueChange={setTyped} aria-label={`${name}’s name`} data-agent-name="" className="w-56"
                    onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.closest('[data-settings-row]')?.querySelector<HTMLButtonElement>('[data-action="agent-rename"]')?.click(); }} />
                {other || renaming !== undefined ? <HostButton action="agent.rename" of={agentId} during={to} type="button" size="xs" color="blue" data-action="agent-rename" className="whitespace-nowrap" run={ask}>{renaming === undefined ? 'Rename' : 'Finish renaming'}</HostButton> : null}
            </div>
            {renaming !== undefined ? <p className="mt-1 text-[11px] text-[var(--warning)]">Renaming to {renaming} is not finished.</p>
                : other ? <p className="mt-1 text-[11px] text-[var(--fg-3)]">It becomes <strong>{slug}</strong>. Its files move too, to .agents/{slug}.</p>
                : waits && later === name ? <p role="status" className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--fg-3)]"><Icon name="clock" size="xs" className="shrink-0" />Renamed here. Tynn gets the new name when Genie can reach it.</p> : null}
        </div>
    );
}
