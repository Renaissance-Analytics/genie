import { Button, Icon, Input } from '@particle-academy/react-fancy';
import { useEffect, type ReactNode } from 'react';
import { BESIDE_NEW, type BesideKind, type PageBeside } from '../../core/deploy-page.js';
import { useKeptForm } from '../kept-forms.js';
import { Pick, type Asked } from './deploy-parts.js';

/**
 * WHAT STANDS BESIDE A SERVICE (Tynn #883): the databases and caches that are at the provider, to connect, and new ones in the same plan
 * (#882). An agent can prepare them too, and a domain: the press opens its chat with the request written and not sent, and the plan it makes
 * waits here for the person's yes.
 */
const MUTED = 'text-xs text-[var(--fg-3)]', ICONS: Readonly<Record<string, string>> = { database: 'database', cache: 'gauge', domain: 'globe' };
/** The picked ones by id, each with what it asks for. */
export type Picked = Readonly<Record<string, Readonly<Record<string, string>>>>;
const NOTHING_PICKED: Picked = {};
export const usePicked = (form: string) => useKeptForm(form).field<Picked>('beside', NOTHING_PICKED);

interface Props {
    read: Asked<{ readonly makes: readonly BesideKind[]; readonly there: readonly PageBeside[] }> & { again: () => void }; at: string;
    /** The new ones that the form makes itself, each with its switch. */
    fresh: ReactNode;
    /** Files only: nothing runs there that could use a database. */
    files: boolean;
    /** The form it stands in, by its key: what is picked is kept with it. */
    form: string;
    /** What the picked ones still need, by its label. */
    onAsks: (missing: readonly string[]) => void;
    ask: { readonly name: string; run(what: BesideKind): void } | undefined; touch: boolean;
}
export function DeployBeside({ read, at, fresh, files, form, onAsks, ask, touch }: Props) {
    const [picked, onPicked] = usePicked(form);
    const size = touch ? 'md' : 'sm';
    const there: readonly PageBeside[] = read.state === 'is' && !files ? read.is.there : [], makes = read.state === 'is' ? read.is.makes.filter((k) => !files || k === 'domain') : [];
    const on = there.filter((b) => picked[b.id] !== undefined), missing = on.flatMap((b) => b.asks.filter((a) => a.needed && (picked[b.id]![a.field] ?? '').trim() === '').map((a) => `${a.label} (${b.name})`)).join('\n');
    useEffect(() => { onAsks(missing === '' ? [] : missing.split('\n')); }, [missing]);
    // One that was picked and is not there any more, or not for files only, is not sent.
    const gone = read.state === 'is' && Object.keys(picked).some((id) => !there.some((b) => b.id === id));
    useEffect(() => { if (gone) onPicked(Object.fromEntries(on.map((b) => [b.id, picked[b.id]!]))); }, [gone]);
    const toggle = (id: string): void => { const { [id]: was, ...rest } = picked; onPicked(was === undefined ? { ...picked, [id]: {} } : rest); };
    if (read.state === 'asking') return <p role="status" className={`flex min-h-8 items-center gap-2 ${MUTED}`}><Icon name="loader-circle" size="xs" className="animate-spin" />Looking for databases at {at}</p>;
    if (read.state === 'no') return <p className="flex flex-wrap items-center gap-2 text-[13px]"><Icon name="circle-help" size="sm" /><span className="min-w-40 flex-1 [overflow-wrap:anywhere]">Genie does not know which databases are there. {read.reason}</span><Button type="button" size={size} variant="ghost" icon="refresh-cw" onClick={read.again}>Ask again</Button></p>;
    if (there.length === 0 && makes.length === 0) return null;
    return (
        <div data-deploy-beside="" className="flex flex-col gap-2">
            {there.length === 0 ? null : <span className={MUTED}>Connect one that is there</span>}
            {there.map((b) => (
                <div key={b.id} className="flex flex-col gap-2">
                    <Pick wide on={picked[b.id] !== undefined} touch={touch} data-beside={b.id} onPick={() => toggle(b.id)}><Icon name={ICONS[b.kind] ?? 'database'} size="sm" /><span className="flex min-w-0 flex-col"><span className="text-[13px] font-medium [overflow-wrap:anywhere]">{b.name}</span>{b.says === null ? null : <span className={MUTED}>{b.says}</span>}</span></Pick>
                    {picked[b.id] === undefined ? null : b.asks.map((a) => <Input key={a.field} size={size} label={a.label} value={picked[b.id]![a.field] ?? ''} onValueChange={(to) => onPicked({ ...picked, [b.id]: { ...picked[b.id], [a.field]: to } })} />)}
                </div>
            ))}
            {fresh}
            {makes.length === 0 ? null : ask === undefined ? (makes.includes('domain') ? <p className={MUTED}>For {BESIDE_NEW.domain}, ask an agent of this workspace.</p> : null) : (
                <div className="flex flex-wrap gap-2">{makes.map((k) => <Button key={k} type="button" size={size} variant="ghost" icon="message-square" data-ask-for={k} onClick={() => ask.run(k)}>Ask {ask.name} for {BESIDE_NEW[k]}</Button>)}</div>
            )}
        </div>
    );
}
