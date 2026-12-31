import { Button, Icon, Modal } from '@particle-academy/react-fancy';
import { useEffect, useState } from 'react';
import type { LeftOver } from '../../core/unsaved-shelf.js';
import { momentDay } from '../day.js';
import { keptFiles, useFilesMachine } from '../kept-files.js';

/**
 * UNSAVED EDITS OF WORKSPACES THAT ARE GONE (Tynn #1360), in Settings > System > Storage, for as long as there are any. The notice about them
 * (core/main-errors.ts) only tells; here they are listed, and only here, after one question, are they removed. They are kept on this device,
 * and go by the machine their workspace was on: this window knows the workspaces of the one it shows.
 */
const count = (edits: readonly LeftOver[]): string => {
    const n = new Set(edits.map((e) => JSON.stringify([e.machine, e.workspaceId, e.path]))).size;
    return `${n.toLocaleString('en-US')} ${n === 1 ? 'file' : 'files'}`;
};
const NOTHING_REMOVED = 'Nothing was removed. The workspace of these files is in Genie again, or they were removed already.';

export function LeftOverEdits() {
    const port = keptFiles(), machine = useFilesMachine();
    const [all, setAll] = useState<readonly LeftOver[]>([]);
    /** What the question names: what was listed when the button was pressed. */
    const [asked, setAsked] = useState<readonly LeftOver[] | null>(null);
    const [removing, setRemoving] = useState(false);
    const [said, setSaid] = useState<{ readonly words: string; readonly failed?: boolean } | null>(null);
    useEffect(() => {
        if (!port?.leftOver) return undefined;
        let latest = 0;
        const read = (): void => {
            const mine = (latest += 1);
            port.leftOver!().then((list) => { if (mine === latest) setAll(list); }, (error: unknown) => { console.error('[genie] the edits of workspaces that are gone could not be listed:', error); });
        };
        read();
        const off = port.onLeftOver?.(read);
        return () => { latest = -1; off?.(); };
    }, [port]);
    const here = all.filter((e) => e.machine === machine), elsewhere = all.filter((e) => e.machine !== machine);
    // A workspace that is in Genie again takes its files out of the question.
    const still = asked === null ? [] : asked.filter((e) => here.some((h) => h.id === e.id));
    const over = asked !== null && !removing && still.length === 0;
    useEffect(() => { if (over) { setAsked(null); setSaid({ words: NOTHING_REMOVED }); } }, [over]);
    const remove = async (): Promise<void> => {
        setRemoving(true);
        try {
            const gone = await port!.removeLeftOver!(still.map((e) => e.id));
            setAll(await port!.leftOver!());
            setSaid({ words: gone === 0 ? NOTHING_REMOVED : gone < still.length ? 'Some of them were removed. The others are still kept: their workspace is in Genie again.' : `The unsaved edits in ${count(still)} were removed.` });
        } catch (error) { setSaid({ words: `They could not be removed: ${error instanceof Error ? error.message : String(error)}`, failed: true }); }
        setAsked(null);
        setRemoving(false);
    };
    if (all.length === 0 && said === null) return null;
    return (
        <section data-left-over="" className="flex flex-col gap-2 border-b border-[var(--border-1)] px-6 py-4">
            <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                    <h2 className="text-sm font-semibold">Unsaved edits of workspaces that are gone</h2>
                    {here.length > 0 ? <p className="text-xs text-[var(--fg-3)]">In {count(here)}, kept on this computer. To use them, add the workspace again. Genie removes nothing by itself.</p> : null}
                </div>
                {here.length > 0 ? <Button size="sm" type="button" icon="trash-2" data-action="left-over-remove" onClick={() => { setSaid(null); setAsked(here); }}>Remove these edits</Button> : null}
            </div>
            {here.length > 0 ? <Edits edits={here} /> : null}
            {elsewhere.length > 0 ? <p data-left-over-elsewhere="" className="text-xs text-[var(--fg-3)]">{elsewhereWords(elsewhere, here.length > 0)}</p> : null}
            {said !== null ? <p role={said.failed ? 'alert' : 'status'} data-left-over-said="" className={`text-sm ${said.failed ? 'text-[var(--danger)]' : 'text-[var(--fg-2)]'}`}>{said.words}</p> : null}
            {asked !== null && still.length > 0 ? (
                <Modal open onClose={() => { if (!removing) setAsked(null); }} size="md">
                    <Modal.Header><span className="flex items-center gap-2"><Icon name="trash-2" size="sm" />Remove the unsaved edits in {count(still)}?</span></Modal.Header>
                    <Modal.Body>
                        <div data-left-over-question="" className="flex flex-col gap-3 text-sm">
                            <Edits edits={still} />
                            <div className="flex items-start gap-2 rounded-lg bg-[var(--warning)]/10 px-3 py-2.5"><Icon name="triangle-alert" size="sm" className="mt-0.5 shrink-0 text-[var(--warning)]" /><div>What was typed in these files was never saved in them. This cannot be undone.</div></div>
                        </div>
                    </Modal.Body>
                    <Modal.Footer>
                        <Button size="sm" type="button" variant="ghost" className="border border-[var(--border-2)]" data-action="left-over-cancel" disabled={removing} onClick={() => setAsked(null)}>Cancel</Button>
                        <Button size="sm" type="button" color="red" data-action="left-over-confirm" loading={removing} disabled={removing} onClick={() => { void remove(); }}>Remove the edits in {count(still)}</Button>
                    </Modal.Footer>
                </Modal>
            ) : null}
        </section>
    );
}

function elsewhereWords(edits: readonly LeftOver[], more: boolean): string {
    const n = count(edits), one = n === '1 file';
    return `${more ? n.replace(' ', ' more ') : n} ${one ? 'is' : 'are'} of a workspace on another computer. Open that computer here to see ${one ? 'it' : 'them'}.`;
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
