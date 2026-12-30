import { Button, Icon, Skeleton } from '@particle-academy/react-fancy';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Obligation, ObligationId, Source, SourceId } from '../../core/compliance/types.js';
import type { RecordReply } from '../../core/compliance-view.js';
import type { Compliance } from '../use-compliance.js';
import { MUTED, STALE, thumb } from './compliance-parts.js';
import { HelpButton } from './HelpButton.js';

/** WHY MIGHT I NEED THIS? (Tynn #1658) Behind the ? of a question or a name: the plain words of what it decides, as the host has them. */
type About = readonly { readonly id: ObligationId; readonly title: string }[];
interface Shared {
    readonly record: Compliance['record'];
    readonly touch: boolean;
}

export function AskWhy({ id, ask, about, record, touch }: Shared & { /** The question's id, or the obligation's. */ id: string; /** The question; absent beside a name. */ ask?: string | undefined; about: About }) {
    const one = about.length === 1 ? about[0]! : null;
    return (
        <HelpButton label={ask ? `What this is about: ${ask}` : `What this is: ${one?.title ?? ''}`} title={one ? <h3>{one.title}</h3> : <p>{`This question decides ${about.length} things`}</p>} touch={touch} marks={{ 'data-help': id }}>
            {one ? <Plain id={one.id} record={record} touch={touch} whole /> : about.map((o) => (
                <section key={o.id} data-about={o.id} className="flex flex-col gap-1.5 border-t border-[var(--border-1)] pt-2">
                    <h3 className="font-medium">{o.title}</h3>
                    <Plain id={o.id} record={record} touch={touch} />
                </section>
            ))}
        </HelpButton>
    );
}

function useRecord(id: string, record: Compliance['record']): RecordReply | null {
    const [read, setRead] = useState<RecordReply | null>(null);
    useEffect(() => {
        let live = true;
        void record(id).then((r) => { if (live) setRead(r); });
        return () => { live = false; };
    }, [id, record]);
    return read;
}

/** Of one: what it is and what kind of thing. `whole`: the rest too, else on a press. */
function Plain({ id, record, touch, whole = false }: Shared & { id: ObligationId; whole?: boolean }) {
    const read = useRecord(id, record);
    const [all, setAll] = useState(whole);
    if (read === null) return <Skeleton shape="text" width="80%" />;
    if (!read.ok) return <p role="alert" className="text-[var(--danger)]">{read.reason}</p>;
    // A machine with an older Genie has only its summary.
    const o = read.record as Omit<Obligation, 'plain'> & { readonly plain?: Obligation['plain'] };
    if (!o.plain) return <p>{o.summary}</p>;
    return (
        <>
            <p data-what="">{o.plain.what}</p>
            <p data-kind="" className={MUTED}>{o.plain.kind}</p>
            {all ? (
                <>
                    <div data-why=""><h4 className="font-medium">Why you might need it</h4><p>{o.plain.why}</p></div>
                    <div data-leave=""><h4 className="font-medium">When you can leave it</h4><p>{o.plain.leave}</p></div>
                    <Sources ids={o.plain.source_ids} checked={`Checked ${read.as_of}${read.may_be_out_of_date ? `. ${STALE}.` : ''}`} record={record} touch={touch} />
                </>
            ) : <div><Button type="button" size={touch ? 'md' : 'xs'} data-action="tell-more" onClick={() => setAll(true)} className={thumb(touch)}>Why, and when not</Button></div>}
        </>
    );
}

function Sources({ ids, checked, record, touch }: Shared & { ids: readonly SourceId[]; checked: string }) {
    const [open, setOpen] = useState(false);
    const list = useRef<HTMLUListElement>(null);
    /** What was asked for is seen, also where the text above it fills the panel. */
    const shown = useCallback((): void => list.current?.scrollIntoView({ block: 'nearest' }), []);
    return (
        <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <span data-checked="" className={MUTED}>{checked}</span>
                <Button type="button" size={touch ? 'md' : 'xs'} icon={open ? 'chevron-down' : 'chevron-right'} data-action="show-sources" aria-expanded={open} onClick={() => setOpen(!open)} className={thumb(touch)}>Sources</Button>
            </div>
            {open ? <ul ref={list} className="flex flex-col gap-1.5">{ids.map((id) => <li key={id}><OneSource id={id} record={record} touch={touch} onShown={shown} /></li>)}</ul> : null}
        </div>
    );
}

function OneSource({ id, record, touch, onShown }: Shared & { id: SourceId; onShown: () => void }) {
    const read = useRecord(id, record);
    useEffect(() => { if (read !== null) onShown(); }, [read, onShown]);
    if (read === null) return <Skeleton shape="text" width="60%" />;
    if (!read.ok) return <p role="alert" className="text-[var(--danger)]">{read.reason}</p>;
    const s = read.record as Source;
    if (s.origin !== 'published') return <p>{s.title}</p>;
    return (
        <Button variant="ghost" size="xs" labelClassName="contents" href={s.url} target="_blank" rel="noreferrer" className={`flex h-auto w-full items-start justify-start gap-1.5 whitespace-normal px-1.5 py-1 text-left text-[length:inherit] font-normal underline decoration-[var(--fg-3)] underline-offset-2 hover:decoration-current ${touch ? 'min-h-11 py-2' : ''}`}>
            <span className="min-w-0 flex-1">{s.title}<span className={`block ${MUTED}`}>{s.publisher}</span></span>
            <Icon name="external-link" size="xs" className="mt-0.5 shrink-0" />
        </Button>
    );
}
