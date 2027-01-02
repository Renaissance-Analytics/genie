import { Icon, Input } from '@particle-academy/react-fancy';
import type { ReactNode } from 'react';
import type { FreshKind } from '../../core/deploy-page.js';
import type { FieldsOf } from './DeployFields.js';
import { useKeptForm } from '../kept-forms.js';
import { Pick } from './deploy-parts.js';

/** WHAT IS MADE BESIDE A SITE IN THE SAME PLAN (Tynn #882): its queue worker, a new database, a new cache. Off or on with one press, and filled in. */
const MUTED = 'text-xs text-[var(--fg-3)]';
const Inside = ({ children, ...marks }: { children: ReactNode; [mark: `data-${string}`]: string }) => <div {...marks} className="flex flex-col gap-2 border-l-2 border-[var(--border-1)] pl-3">{children}</div>;
const Grid = ({ busy, children }: { busy: boolean; children: ReactNode }) => <div aria-busy={busy} className="grid grid-cols-2 gap-3 @max-[680px]:grid-cols-1">{children}</div>;
const Refused = ({ of }: { of: FieldsOf }) => (of.refused === null ? null : <p role="alert" className="text-[13px] text-[var(--danger)] [overflow-wrap:anywhere]">{of.refused}</p>);

interface Shared { on: boolean; onToggle: () => void; name: string; onName: (name: string) => void; fields: FieldsOf; size: 'sm' | 'md'; touch: boolean }
/** Their names and the command, kept by the form they stand in. */
export function useWorkerWords(form: string, name: string, start: string) {
    const words = useKeptForm(form);
    return [...words.field('worker-name', name), ...words.field('worker-start', start)] as const;
}
export const useFreshName = (form: string, kind: FreshKind, name: string) => useKeptForm(form).field(`${kind}-name`, name);

export function DeployWorker({ on, onToggle, name, onName, start, onStart, fields, sites, more, size, touch }: Shared & { start: string; onStart: (start: string) => void; /** The fields the site is asked for already. */ sites: ReadonlySet<string>; more: boolean }) {
    const own = fields.known.filter((f) => f.needed && !sites.has(f.field)), rest = fields.known.filter((f) => !own.includes(f));
    return (
        <div className="flex flex-col gap-2">
            <Pick wide on={on} touch={touch} data-worker={on ? 'on' : 'off'} onPick={onToggle}><Icon name={on ? 'check' : 'plus'} size="sm" /><span className="flex min-w-0 flex-col"><span className="text-[13px] font-medium">Queue worker</span><span className={MUTED}>Runs beside the site, from the same code</span></span></Pick>
            {on ? <Inside data-worker-part="on"><Refused of={fields} />
                <Grid busy={fields.asking}><Input size={size} label="Worker command" value={start} onValueChange={onStart} />{own.map(fields.input)}{more ? <><Input size={size} label="Worker name" value={name} onValueChange={onName} />{rest.map(fields.input)}</> : null}</Grid>
            </Inside> : null}
        </div>
    );
}

const FRESH: Readonly<Record<FreshKind, { readonly says: string; readonly icon: string }>> = { database: { says: 'New database', icon: 'database' }, cache: { says: 'New cache', icon: 'gauge' } };
export function DeployFresh({ kind, on, onToggle, name, onName, fields, size, touch }: Shared & { kind: FreshKind }) {
    return (
        <div className="flex flex-col gap-2">
            <Pick wide on={on} touch={touch} data-fresh={kind} onPick={onToggle}><Icon name={on ? 'check' : 'plus'} size="sm" /><span className="text-[13px] font-medium">{FRESH[kind].says}</span></Pick>
            {on ? <Inside data-fresh-part={kind}><Refused of={fields} />
                <Grid busy={fields.asking}><Input size={size} label={`Name of the ${kind}`} value={name} onValueChange={onName} />{fields.known.map(fields.input)}</Grid>
                {fields.known.some((f) => f.field === 'variable') && fields.values.variable === undefined ? <p className="flex items-start gap-2 text-[13px]"><Icon name="info" size="xs" className="mt-0.5 shrink-0" />Without a variable, the code is not told where the new {kind} is.</p> : null}
            </Inside> : null}
        </div>
    );
}
