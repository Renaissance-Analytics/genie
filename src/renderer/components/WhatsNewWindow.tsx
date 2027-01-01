import { useEffect, useMemo, useState } from 'react';
import { Button, ContentRenderer, Modal } from '@particle-academy/react-fancy';
import { NOTED_PARTS, partIsNew, partNotes, partTitle, type PartBuilds, type PartNotes, type WhatsNew } from '../../core/whats-new.js';
import { genieClipboardWriter } from '../clipboard.js';

/**
 * WHAT'S NEW (Tynn #762; Genie 1's What's New modal): once per version, after an upgrade, the release's own "What's new"
 * in a window over the page. Close records the version as seen; it is not shown again for it. Under the launcher each part
 * of Genie is a section of its own, with its build and its notes, and is seen for itself (Tynn #1075).
 */
export interface WhatsNewProps {
    /** `null`/`undefined`: nothing to show. */
    whatsNew: WhatsNew | null | undefined;
    /** This window's own build under the launcher; the launcher may have a newer one installed for its next start. */
    clientBuild?: string | null;
    /** The notes this window carries itself. */
    load?: () => Promise<Readonly<Record<string, string>>>;
    /** `seen`: the build of each part that was shown. */
    onClose: (seen?: PartBuilds) => void;
}

const ownNotes = async () => (await import('../part-notes.js')).PART_NOTES;

/** The parts as this window knows them, and whether it still looks for notes the host has not got. */
function useParts(whatsNew: WhatsNew | null | undefined, clientBuild: string | null, load: () => Promise<Readonly<Record<string, string>>>): { parts: readonly PartNotes[] | null; looking: boolean } {
    const [book, setBook] = useState<Readonly<Record<string, string>> | null>(null);
    const parts = useMemo(() => {
        if (!whatsNew?.parts) return null;
        return NOTED_PARTS.flatMap((part) => {
            const said = whatsNew.parts!.find((p) => p.part === part);
            const build = part === 'client' && clientBuild !== null ? clientBuild : said?.build;
            if (build === undefined) return [];
            const known = said?.build === build ? said : { part, build, notes: null };
            return [known.notes === null && book !== null ? partNotes(part, build, book) : known];
        });
    }, [whatsNew, clientBuild, book]);
    const looking = book === null && (parts?.some((p) => p.notes === null) ?? false);
    useEffect(() => {
        if (!looking) return;
        let here = true;
        load().then((read) => { if (here) setBook(read); }, () => { if (here) setBook({}); });
        return () => { here = false; };
    }, [looking, load]);
    return { parts, looking };
}

export function WhatsNewWindow({ whatsNew, clientBuild = null, load = ownNotes, onClose }: WhatsNewProps) {
    const { parts, looking } = useParts(whatsNew, clientBuild, load);
    if (!whatsNew) return null;
    // By itself it opens only with something to say about a part that is new.
    if (parts && !whatsNew.asked && (looking || !parts.some((p) => p.notes !== null && partIsNew(p.part, p.build, whatsNew.seen ?? {})))) return null;
    const close = () => onClose(parts ? Object.fromEntries(parts.map((p) => [p.part, p.build])) : undefined);
    return (
        <Modal open onClose={close} size="lg">
            <Modal.Header>What’s new in Genie {whatsNew.version}</Modal.Header>
            <Modal.Body>
                <WhatsNewBody whatsNew={whatsNew} parts={parts} looking={looking} onClose={close} />
            </Modal.Body>
        </Modal>
    );
}

export function WhatsNewBody({ whatsNew, parts = null, looking = false, onClose }: { whatsNew: WhatsNew; parts?: readonly PartNotes[] | null; looking?: boolean; onClose: () => void }) {
    return (
        <div data-whats-new={whatsNew.version} className="flex flex-col gap-4">
            {parts ? (
                <div className="flex max-h-[60vh] flex-col gap-5 overflow-auto">
                    {parts.map((p) => (
                        <section key={p.part} data-whats-new-part={p.part} className="flex flex-col gap-1.5">
                            <h3 className="text-sm font-semibold text-[var(--fg-1)]">{partTitle(p.part, p.build)}</h3>
                            {p.notes !== null ? <ContentRenderer clipboardWriter={genieClipboardWriter} value={p.notes} format="markdown" lineSpacing={1.5} className="text-sm text-[var(--fg-2)]" />
                                : looking ? null : <p data-no-notes className="text-sm text-[var(--fg-3)]">This build has no notes.</p>}
                        </section>
                    ))}
                </div>
            ) : <ContentRenderer clipboardWriter={genieClipboardWriter} value={whatsNew.notes} format="markdown" lineSpacing={1.5} className="max-h-[60vh] overflow-auto text-sm text-[var(--fg-2)]" />}
            <div className="flex justify-end">
                <Button size="xs" color="blue" type="button" data-action="whats-new-close" onClick={onClose} className="rounded-lg px-3 py-1.5 text-sm font-medium">Close</Button>
            </div>
        </div>
    );
}
