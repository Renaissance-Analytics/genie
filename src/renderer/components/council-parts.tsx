import { Button, Icon } from '@particle-academy/react-fancy';
import type { ReactNode } from 'react';
import type { Face } from '../../core/council-page.js';
import { ProviderLogo } from './ProviderLogo.js';

/** What the councils page and a council's settings are both drawn with (Tynn #867). */
export const TONE = { neutral: 'text-[var(--fg-3)]', ok: 'text-[var(--success)]', bad: 'text-[var(--danger)]', warn: 'text-[var(--warning)]' } as const;
export const PANEL = 'rounded-lg border border-[var(--border-1)] bg-[var(--bg-1)]';
export const LABEL = 'text-xs font-medium text-[var(--fg-3)]';
/** One that is chosen among others. */
export const ON = 'border-[var(--primary)] ring-1 ring-[var(--primary)]';

export function Said({ tone, icon, mark, action, children }: { tone: keyof typeof TONE; icon: string; mark: string; action?: ReactNode; children: ReactNode }) {
    return (
        <div data-council-says={mark} role={tone === 'bad' ? 'alert' : 'status'} className={`${PANEL} flex items-start gap-2 px-3 py-2 text-sm`}>
            <Icon name={icon} size="sm" className={`mt-0.5 shrink-0 ${TONE[tone]}`} />
            <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {/* The text goes on under it: beside it all the way down, a narrow window made a tall column of a few words. */}
                {action ? <div data-council-action="" className="float-right mb-1 ml-2">{action}</div> : null}
                {children}
            </div>
        </div>
    );
}

export function Logo({ face }: { face: Face }) {
    return face.provider ? <ProviderLogo provider={face.provider} size="sm" title={face.name} /> : <Icon name="user" size="xs" className="shrink-0 text-[var(--fg-4)]" />;
}
/** Never cut: who has not voted, or objects, is what a person came for. */
export function Name({ face }: { face: Face }) {
    return <span className="inline-flex min-w-0 max-w-full items-center gap-1.5"><Logo face={face} /><span data-council-name="" className={`min-w-0 [overflow-wrap:anywhere] ${face.here ? '' : 'text-[var(--fg-3)] line-through'}`}>{face.name}</span></span>;
}

/** One of a few, none of them chosen beforehand. */
export function Choice<T extends string>({ name, label, options, value, onPick }: { name: string; label: string; options: readonly { readonly id: T; readonly label: string; readonly icon: string }[]; value: T | null; onPick: (id: T) => void }) {
    return (
        <div role="radiogroup" aria-label={label} className="flex flex-col gap-1.5">
            <span className={LABEL}>{label}</span>
            <div className="flex flex-wrap gap-2">
                {options.map((o) => <Button key={o.id} type="button" size="sm" role="radio" aria-checked={value === o.id} data-council-pick={`${name}/${o.id}`} icon={o.icon} className={value === o.id ? ON : ''} onClick={() => onPick(o.id)}>{o.label}</Button>)}
            </div>
        </div>
    );
}
