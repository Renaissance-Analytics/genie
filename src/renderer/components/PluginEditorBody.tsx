import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Button, Callout } from '@particle-academy/react-fancy';
import type { Deck } from '@particle-academy/fancy-slides';
import type { WorkbookData } from '@particle-academy/fancy-sheets';
import { joinFrontMatter, parseFrontMatter, supportsFrontMatter, type ParsedFrontMatter } from '../../core/front-matter.js';
import { VETTED_FANCY_EDITORS } from '../../core/plugin-editors.js';
import { READ_AT_ONCE, type WorkbookTurn } from '../../core/workbook-read.js';
import type { GenieBridge } from '../bridge.js';
import type { WorkbookSource } from '../plugin-documents.js';
import { HostButton } from './HostButton.js';

/**
 * THE BODY OF A PLUGIN EDITOR TAB (beta.33 item 14; Genie 1 renderer/components/Plugins/PluginEditorBody.tsx).
 *
 * Open:  the file's BYTES through the plugin gate (`files.readBytes`, naming the plugin) → the model reader → the editor.
 * Save:  the model → the writer → bytes → `files.writeBytes` against the sha that was read. A file that changed underneath is
 *        a CONFLICT, said here with the two choices (reload it, or keep yours) — never an overwrite.
 *
 *        A workbook that Genie could not open again is asked about before it is written, and written if the person wants it.
 *
 * The parent drives Save (its button, Ctrl/Cmd+S) through `registerSave`, and mirrors the dirty flag via `onDirtyChange`.
 * A markdown file's front matter is split off between the read and the editor and put back on save — byte for byte when
 * nobody touched it (core/front-matter.ts). The editors and the format libraries load only when a plugin tab opens.
 */

const DocumentEditorLazy = lazy(() => import('./DocumentEditor.js').then((m) => ({ default: m.DocumentEditor })));
const SheetWorkbookLazy = lazy(() => import('@particle-academy/fancy-sheets').then((m) => ({ default: m.SheetWorkbook })));
const DeckEditorLazy = lazy(() => import('@particle-academy/fancy-slides').then((m) => ({ default: m.DeckEditor })));
const SlideViewerLazy = lazy(() => import('@particle-academy/fancy-slides').then((m) => ({ default: m.SlideViewer })));
const documents = () => import('../plugin-documents.js');
const beside = () => import('../workbook-beside.js');

/** `true` once all of it is on disk, or why it was not saved; nothing where that is said here (a conflict, a workbook that would not open again) or more was typed meanwhile: to the button that is no refusal. */
export type PluginSave = () => Promise<true | undefined | { readonly ok: false; readonly reason: string }>;

export interface PluginEditorBodyProps {
    readonly pluginId: string;
    readonly fancyExport: string;
    readonly workspaceId: string;
    /** Workspace-relative. */
    readonly path: string;
    readonly files: GenieBridge['files'];
    readonly onDirtyChange: (dirty: boolean) => void;
    /** Hands the parent this body's save, so its Save button and Ctrl/Cmd+S drive it. */
    readonly registerSave: (save: PluginSave) => void;
}

type Model =
    | { kind: 'doc'; body: string; split: ParsedFrontMatter | null; frontMatter: string | null }
    | { kind: 'sheet'; workbook: WorkbookData; source: WorkbookSource; readOnly: string | null }
    | { kind: 'deck'; deck: Deck };

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function PluginEditorBody({ pluginId, fancyExport, workspaceId, path, files, onDirtyChange, registerSave }: PluginEditorBodyProps) {
    const vetted = (VETTED_FANCY_EDITORS as readonly string[]).includes(fancyExport);
    const [model, setModel] = useState<Model | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [conflict, setConflict] = useState<{ sha: string } | null>(null);
    /** Asked before it is written: why the file could not be opened here again, and the sha it would be written against. */
    const [tooBig, setTooBig] = useState<{ why: string; expected: string | null } | null>(null);
    /** The person said so once for this file: it is not asked again. */
    const anyway = useRef(false);
    const [turn, setTurn] = useState<WorkbookTurn>('reading');
    const [presenting, setPresenting] = useState(false);
    // A reload (Take theirs, or the disk changed under a clean tab) re-reads by bumping this.
    const [rev, setRev] = useState(0);
    const sha = useRef<string | null>(null);
    // Saves are numbered: one that answers after a later one did has nothing more to say (Tynn #1285).
    const saves = useRef({ last: 0, answered: 0 });
    const modelRef = useRef<Model | null>(null);
    modelRef.current = model;
    const dirtyRef = useRef(onDirtyChange);
    dirtyRef.current = onDirtyChange;

    useEffect(() => {
        if (!vetted) return;
        let alive = true;
        const closed = new AbortController();
        setError(null);
        setTurn('reading');
        void (async () => {
            if (!files.readBytes) throw new Error('this window cannot open plugin files (no host files)');
            const read = await files.readBytes(workspaceId, pluginId, path);
            if (!read.ok) throw new Error(read.error);
            const docs = await documents();
            const bytes = docs.base64ToBytes(read.base64);
            const kind = docs.editorKindOf(fancyExport);
            let next: Model;
            if (kind === 'doc') {
                const markdown = docs.markdownFromBytes(path, bytes);
                const split = supportsFrontMatter(path) ? parseFrontMatter(markdown) : null;
                next = { kind: 'doc', body: split ? split.body : markdown, split, frontMatter: split ? split.frontMatter : null };
            } else if (kind === 'sheet') {
                next = { kind: 'sheet', ...await (await beside()).workbookBeside(path, bytes, docs.workbookFromBytes, closed.signal, window.genie?.workbooks, (turn) => { if (alive) setTurn(turn); }) };
            } else {
                next = { kind: 'deck', deck: docs.deckFromBytes(bytes) };
            }
            if (!alive) return;
            sha.current = read.sha;
            saves.current.answered = saves.current.last;
            setConflict(null);
            setTooBig(null);
            anyway.current = false;
            setModel(next);
            dirtyRef.current(false);
        })().catch((e: unknown) => { if (alive) setError(words(e)); });
        return () => { alive = false; closed.abort(); };
    }, [vetted, files, workspaceId, pluginId, path, fancyExport, rev]);

    const write = useCallback(async (expected: string | null): ReturnType<PluginSave> => {
        const m = modelRef.current;
        if (!m || !files.writeBytes) return { ok: false, reason: 'This window cannot save this file.' };
        const id = (saves.current.last += 1);
        const docs = await documents();
        let bytes: Uint8Array;
        let written: string | null = null;
        if (m.kind === 'doc') {
            written = m.split ? joinFrontMatter(m.split, m.frontMatter, m.body) : m.body;
            bytes = docs.bytesFromMarkdown(path, written);
        } else if (m.kind === 'sheet') {
            bytes = docs.bytesFromWorkbook(path, m.workbook, m.source);
            const why = anyway.current ? null : docs.notOpenedAgain(path, bytes, m.workbook);
            if (why !== null) { saves.current.answered = id; setTooBig({ why, expected }); return undefined; }
        } else {
            bytes = docs.bytesFromDeck(m.deck);
        }
        setTooBig(null);
        const r = await files.writeBytes(workspaceId, pluginId, path, docs.bytesToBase64(bytes), expected);
        if (id <= saves.current.answered) return undefined;
        if (!r.ok) {
            if (!r.conflict) return { ok: false, reason: r.reason };
            saves.current.answered = id;
            setConflict({ sha: r.conflict.sha }); setError(r.reason);
            return undefined;
        }
        saves.current.answered = id;
        sha.current = r.sha;
        setConflict(null);
        setError(null);
        // What was typed while it was written is not saved yet. The front-matter split starts from what is on disk now either way,
        // so the next untouched save stays byte-exact.
        const typed = modelRef.current !== m;
        if (m.kind === 'doc' && m.split && written !== null) { const split = parseFrontMatter(written); setModel((now) => (now === m ? { ...m, split, frontMatter: split.frontMatter, body: split.body } : now?.kind === 'doc' ? { ...now, split } : now)); }
        if (!typed) dirtyRef.current(false);
        return typed ? undefined : true;
    }, [files, workspaceId, pluginId, path]);

    useEffect(() => { registerSave(() => write(sha.current)); }, [registerSave, write]);

    const change = (next: Model) => { setModel(next); dirtyRef.current(true); };

    if (!vetted) {
        return <p data-plugin-refused={path} className="m-4 text-sm text-[var(--fg-3)]">{pluginId} asked for {fancyExport}, which is not a Fancy editor Genie bundles; this file is not opened.</p>;
    }
    const opening = <p data-plugin-opening={path} className="p-4 text-sm text-[var(--fg-3)]">{turn === 'waiting' ? `${baseName(path)} is waiting for its turn: Genie reads ${READ_AT_ONCE} workbooks at a time.` : `Opening ${baseName(path)}…`}</p>;
    const banner = tooBig ? (
        <div data-would-not-open={path} role="alert" className="m-3 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--warning)] p-2 text-xs">
            <span className="min-w-0 basis-full">{baseName(path)} is not saved yet: {tooBig.why} If you save it anyway, Genie will not open this file again. A spreadsheet program on this computer, such as Excel or LibreOffice, still does.</span>
            <HostButton action="files.save" of={`${workspaceId}:${path}`} size="sm" data-action="save-anyway" run={() => { anyway.current = true; return write(tooBig.expected); }}>Save it anyway</HostButton>
            <Button size="sm" variant="ghost" data-action="keep-editing" onClick={() => setTooBig(null)}>Keep editing</Button>
        </div>
    ) : error ? (
        <div data-plugin-error={path} className="m-3 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--danger)] p-2 text-xs">
            <span className="min-w-0 flex-1">{conflict ? error : `${baseName(path)} could not be opened: ${error}`}</span>
            {conflict ? (
                <>
                    <Button size="sm" onClick={() => setRev((r) => r + 1)}>Reload from disk</Button>
                    <HostButton action="files.save" of={`${workspaceId}:${path}`} size="sm" variant="ghost" data-action="keep-mine" run={() => write(conflict.sha)}>Keep mine</HostButton>
                </>
            ) : null}
            {/* A workbook that does not open here can still be opened: the same as "Open in external editor" on the file. */}
            {!model && fancyExport === 'SheetWorkbook' && files.openExternal ? <HostButton action="file.open-external" of={path} type="button" size="sm" icon="external-link" data-action="open-file-outside" run={() => files.openExternal!(workspaceId, path)}>Open in its own program</HostButton> : null}
        </div>
    ) : null;
    if (!model) return error ? banner : opening;

    return (
        <div data-plugin-editor={fancyExport} className="flex h-full min-h-0 flex-1 flex-col">
            {banner}
            <Suspense fallback={opening}>
                {model.kind === 'doc' ? (
                    <DocumentEditorLazy
                        value={model.body}
                        onChange={(body) => change({ ...model, body })}
                        // Both absent for a type that carries no front matter (.docx): that keeps the fm pill off it.
                        {...(model.split ? { frontMatter: model.frontMatter, onFrontMatterChange: (frontMatter: string | null) => change({ ...model, frontMatter }) } : {})}
                    />
                ) : model.kind === 'sheet' ? (
                    <div className="flex min-h-0 flex-1 flex-col">
                        {model.readOnly ? <Callout color="amber" className="m-2 shrink-0 text-xs">{model.readOnly}</Callout> : null}
                        <SheetWorkbookLazy className="min-h-0 flex-1" data={model.workbook} readOnly={model.readOnly !== null} hideTabs={model.source.kind === 'csv'} onChange={(workbook) => change({ ...model, workbook })} />
                    </div>
                ) : (
                    <DeckEditorLazy className="min-h-0 flex-1" value={model.deck} onChange={(deck) => change({ ...model, deck })} onPresent={() => setPresenting(true)} />
                )}
            </Suspense>
            {model.kind === 'deck' && presenting ? (
                <div data-presenting={path} className="fixed inset-0 z-[9999] bg-black">
                    <Suspense fallback={null}>
                        <SlideViewerLazy deck={model.deck} onExit={() => setPresenting(false)} />
                    </Suspense>
                </div>
            ) : null}
        </div>
    );
}
