import { Button, Icon, Modal } from '@particle-academy/react-fancy';
import { useEffect, useState } from 'react';
import type { LeftOver } from '../../core/unsaved-shelf.js';
import { momentDay } from '../day.js';
import { keptFiles, listNow, useFilesMachine } from '../kept-files.js';

/**
 * UNSAVED EDITS OF WORKSPACES THAT ARE GONE (Tynn #1360), in Settings > System > Storage, for as long as there are any. The notice about them
 * (core/main-errors.ts) only tells; here they are listed, and only here, after one question, are they removed. They are kept on this device,
 * and go by the machine their workspace was on: this window can read the workspaces of the one it shows, and
 * reads them at the press. Where Genie has no list of a machine now, its edits are a choice of their own, which says that it could not check.
 */
const count = (edits: readonly LeftOver[]): string => {
    const n = new Set(edits.map((e) => JSON.stringify([e.machine, e.workspaceId, e.path]))).size;
    return `${n.toLocaleString('en-US')} ${n === 1 ? 'file' : 'files'}`;
};
const NOTHING_REMOVED = 'Nothing was removed. The workspace of these files is in Genie again, or they were removed already.';
const NOTHING_CHECKED = 'Nothing was removed. Genie could not check whether the workspace of these files is still there.';
const CAN_CHECK = 'Nothing was removed. Genie can check these files again.';
/** Its name, or what its address says. */
const calledBy = (nameOf: (at: string) => string | null, at: string): string => {
    const name = nameOf(at);
    if (name !== null) return name;
    try { return new URL(at).hostname || 'The other computer'; } catch { return 'The other computer'; }
};

export function LeftOverEdits({ nameOf }: { nameOf: (at: string) => string | null }) {
    const port = keptFiles(), machine = useFilesMachine();
    const [all, setAll] = useState<readonly LeftOver[]>([]);
    /** What the question names: what was listed when its button was pressed, of one computer. */
    const [asked, setAsked] = useState<{ readonly edits: readonly LeftOver[]; readonly at: string; readonly checked: boolean } | null>(null);
    const [removing, setRemoving] = useState(false);
    const [said, setSaid] = useState<{ readonly words: string; readonly failed?: boolean } | null>(null);
    useEffect(() => {
        if (!port?.leftOver) return undefined;
        let latest = 0;
        const read = (): void => {
            const mine = (latest += 1);
            port.leftOver!().then((list) => { if (mine === latest) setAll(list); }, (error: unknown) => { console.error('[genie] the edits that are left over could not be listed:', error); });
        };
        read();
        const off = port.onLeftOver?.(read);
        return () => { latest = -1; off?.(); };
    }, [port]);
    const here = all.filter((e) => e.known && e.machine === machine);
    const of = (edits: readonly LeftOver[]) => [...new Set(edits.map((e) => e.machine))].map((at) => ({ at, edits: edits.filter((e) => e.machine === at) }));
    const elsewhere = of(all.filter((e) => e.known && e.machine !== machine)), unknown = of(all.filter((e) => !e.known));
    // A workspace that is in Genie again takes its files out of the question, and so does a computer that is connected or is not any more.
    const listed = new Map(all.map((e) => [e.id, e.known]));
    const still = asked === null ? [] : asked.edits.filter((e) => listed.get(e.id) === asked.checked);
    const over = asked !== null && !removing && still.length === 0;
    useEffect(() => {
        if (!over || asked === null) return;
        setAsked(null);
        setSaid({ words: !asked.edits.some((e) => listed.has(e.id)) ? NOTHING_REMOVED : asked.checked ? NOTHING_CHECKED : CAN_CHECK });
    }, [over]);
    const ask = (edits: readonly LeftOver[], at: string, checked: boolean): void => { setSaid(null); setAsked({ edits, at, checked }); };
    const remove = async (checked: boolean, at: string): Promise<void> => {
        setRemoving(true);
        try {
            // Against the list as it is now, which this window reads itself.
            if (checked && !await listNow(at)) setSaid({ words: NOTHING_CHECKED });
            else {
                const gone = await port!.removeLeftOver!(still.map((e) => e.id), checked ? 'checked' : 'unchecked');
                setSaid({ words: gone === 0 ? (checked ? NOTHING_REMOVED : CAN_CHECK) : gone < still.length ? 'Some of them were removed. The others are still kept: they are not left over any more.' : `The unsaved edits in ${count(still)} were removed.` });
            }
            setAll(await port!.leftOver!());
        } catch (error) { setSaid({ words: `They could not be removed: ${error instanceof Error ? error.message : String(error)}`, failed: true }); }
        setAsked(null);
        setRemoving(false);
    };
    if (all.length === 0 && said === null) return null;
    return (
        <section data-left-over="" className="flex flex-col gap-2 border-b border-[var(--border-1)] px-6 py-4">
            <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-56 flex-1">
                    <h2 className="text-sm font-semibold">Unsaved edits that are left over</h2>
                    {here.length > 0 ? <p className="text-xs text-[var(--fg-3)]">In {count(here)} of workspaces that have not been in Genie for 30 days. To use them, add the workspace again. Genie removes nothing by itself.</p> : null}
                </div>
                {here.length > 0 ? <Button size="sm" type="button" icon="trash-2" data-action="left-over-remove" onClick={() => ask(here, machine, true)}>Remove these edits</Button> : null}
            </div>
            {here.length > 0 ? <Edits edits={here} /> : null}
            {elsewhere.map(({ at, edits }) => <p key={at} data-left-over-elsewhere={at} className="text-xs text-[var(--fg-3)]">{elsewhereWords(edits, at === '' ? 'this computer' : calledBy(nameOf, at))}</p>)}
            {unknown.map(({ at, edits }) => (
                <div key={at} data-left-over-unknown={at} className="flex flex-col gap-2 pt-1">
                    <div className="flex flex-wrap items-start gap-3">
                        <p className="min-w-56 flex-1 text-xs text-[var(--fg-3)]">{unknownWords(edits, at, at === machine, calledBy(nameOf, at))}</p>
                        <Button size="sm" type="button" variant="ghost" className="border border-[var(--border-2)]" data-action="left-over-remove-unchecked" onClick={() => ask(edits, at, false)}>Remove without checking</Button>
                    </div>
                    <Edits edits={edits} />
                </div>
            ))}
            {said !== null ? <p role={said.failed ? 'alert' : 'status'} data-left-over-said="" className={`text-sm ${said.failed ? 'text-[var(--danger)]' : 'text-[var(--fg-2)]'}`}>{said.words}</p> : null}
            {asked !== null && still.length > 0 ? (
                <Modal open onClose={() => { if (!removing) setAsked(null); }} size="md">
                    <Modal.Header><span className="flex items-center gap-2"><Icon name="trash-2" size="sm" />Remove the unsaved edits in {count(still)}{asked.checked ? '' : ' without checking'}?</span></Modal.Header>
                    <Modal.Body>
                        <div data-left-over-question="" className="flex flex-col gap-3 text-sm">
                            {asked.checked ? null : <p data-left-over-unchecked="" className="font-medium">Genie could not check whether the workspace of these files is still on {asked.at === '' ? 'this computer' : calledBy(nameOf, asked.at)}. If it is, you lose edits you could still save.</p>}
                            <Edits edits={still} />
                            <div className="flex items-start gap-2 rounded-lg bg-[var(--warning)]/10 px-3 py-2.5"><Icon name="triangle-alert" size="sm" className="mt-0.5 shrink-0 text-[var(--warning)]" /><div>What was typed in these files was never saved in them. This cannot be undone.</div></div>
                        </div>
                    </Modal.Body>
                    <Modal.Footer>
                        <Button size="sm" type="button" variant="ghost" className="border border-[var(--border-2)]" data-action="left-over-cancel" disabled={removing} onClick={() => setAsked(null)}>Cancel</Button>
                        <Button size="sm" type="button" color="red" data-action="left-over-confirm" loading={removing} disabled={removing} onClick={() => { void remove(asked.checked, asked.at); }}>Remove the edits in {count(still)}</Button>
                    </Modal.Footer>
                </Modal>
            ) : null}
        </section>
    );
}

function elsewhereWords(edits: readonly LeftOver[], computer: string): string {
    const n = count(edits), one = n === '1 file';
    return `${n} ${one ? 'is' : 'are'} of a workspace on ${computer}. Its window has ${one ? 'it' : 'them'} here, in Settings, Storage.`;
}

/** Why Genie cannot tell. `shown`: this window shows that computer, so it is the list that could not be read. */
function unknownWords(edits: readonly LeftOver[], at: string, shown: boolean, computer: string): string {
    const still = `so ${at === '' || shown ? 'it' : 'Genie'} can’t tell whether ${count(edits) === '1 file' ? 'its workspace is' : 'their workspaces are'} still there.`;
    if (at === '') return `Genie cannot read the workspaces of this computer now, ${still}`;
    return shown ? `Genie cannot read the workspaces of ${computer} now, ${still}` : `${computer} is not connected, ${still}`;
}

function Edits({ edits }: { edits: readonly LeftOver[] }) {
    return (
        <div data-left-over-list="" role="region" aria-label="The files" tabIndex={0} className="max-h-48 overflow-y-auto rounded-lg border border-[var(--border-1)] px-3">
            <ul className="divide-y divide-[var(--border-1)]">
                {edits.map((e) => (
                    <li key={e.id} data-left-over-edit={e.id} className="flex items-baseline gap-3 py-1.5 text-sm">
                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{e.path} <span className="text-xs text-[var(--fg-3)]">{e.workspaceId}</span></span>
                        <span className="shrink-0 text-xs text-[var(--fg-3)]">{momentDay(e.at, { year: true })}</span>
                    </li>
                ))}
            </ul>
        </div>
    );
}
