import type { FileMenuAction, FileMenuTarget } from '../../core/file-menu.js';
import { createIn, fileOpDialog, tabsAfterDelete, tabsAfterRename, targetOf, type FileOpAction, type FileOpDialog } from '../../core/file-ops.js';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { EMPTY_WORKBENCH, activeText, dirtyPaths, pathOfSave, workbench, type Workbench, type WorkbenchAction } from '../../core/editor-workbench.js';
import { editorFor } from '../../core/plugin-editors.js';
import { unsavedDocuments, unsavedText, type DocumentContent, type DocumentNow, type SavedInWindow, type UnsavedFile } from '../../core/unsaved-files.js';
import { notKeptWords, pauseAfter, sizeOf, type NotHanded, type ShelfAnswer, type UnsavedPlace } from '../../core/unsaved-shelf.js';
import { CHANGED, keptFiles, newPanelId, panelOnScreen, useFilesMachine } from '../kept-files.js';
import { usePluginEditors } from '../plugin-editors-context.js';
import { OnlyLookLine, useOnlyLook } from '../only-look.js';
import { PluginEditorBody, type PluginSave } from './PluginEditorBody.js';
import { useTheme } from '@particle-academy/react-fancy';
import { readPanelPrefs, writePanelPrefs, type PanelPrefs, type PrefsStorage } from '../../core/files-panel-prefs.js';
import { DiscardModal } from './DiscardModal.js';
import { routeFileToOpen, type TreeNode } from '../../core/files-panel.js';
import { pauseRequests, resumed, type Pause } from '../../core/files-popout.js';
import { resolveFileKind } from '@particle-academy/fancy-code';
import { mediaOpen } from '../../core/files-media.js';
import { goneFromDisk, openOrError, settle } from '../../core/files-reads.js';
import { ancestorsOf, revealFor, treeFromLoaded } from '../../core/files-tree-lazy.js';
import type { GenieBridge } from '../bridge.js';
import { FileOpModal } from './FileOpModal.js';
import { lineLost, whyNot } from './HostButton.js';
import { refusalReason } from '../site-actions.js';
import { useWorking, type Theirs } from '../working.js';
import { useCopyText } from './CopyText.js';
import { GitReadProblem } from './GitReadProblem.js';
import { filesInFront, type FilesInFront } from '../files-in-front.js';
import { FilesElsewhere } from './FilesElsewhere.js';
import { FilesPanel, type FileConflict, type FilesEdit, type FilesPanelState, type OpenFile, type PluginTabView } from './FilesPanel.js';

const ALL_KEPT: ShelfAnswer = { notKept: {}, others: [] };
/** Not handed over yet as it is now. */
const newer = (f: UnsavedFile, before: ReadonlyMap<string, UnsavedFile>): boolean => { const was = before.get(f.path); return was?.text !== f.text || was.read.sha !== f.read.sha; };
/** Reading a document out of its editor stops the window for as long as it takes: no more than about a tenth of the time. */
const DOCUMENT_SHARE = 10;
/** And only once nobody has typed or scrolled for this long. */
const DOCUMENT_PAUSE_MS = 1_000;
const TOUCHES = ['keydown', 'pointerdown', 'wheel', 'scroll'] as const;

/** One run of the tree's file dialog. `open`: how many of its presses have no answer from the host; `done`: one of them did it. */
interface FileOpRun { readonly id: number; readonly dialog: FileOpDialog; open: number; done: boolean }
const nameOf = (path: string): string => path.split('/').pop() ?? path;
/** What each says while it goes on, and when the host said no. */
const OP_WORDS: Readonly<Record<FileOpAction, readonly [doing: (name: string) => string, failed: string]>> = {
    'new-file': [(n) => `Creating ${n}…`, 'was not created'],
    'new-folder': [(n) => `Creating ${n}…`, 'was not created'],
    rename: [(n) => `Renaming ${n}…`, 'was not renamed'],
    duplicate: [(n) => `Duplicating ${n}…`, 'was not duplicated'],
    delete: [(n) => `Moving ${n} to the trash…`, 'was not moved to the trash'],
};
/** The host may still do it: never said as a no. */
const unanswered = (name: string, reason: string | null): string => `No answer about ${name}. Look in the tree before you try again.${reason === null ? '' : ` (${reason})`}`;

/**
 * The file panel's WIRING (§4.3): loads the tree and the attribution state from the bridge, re-reads
 * them when the host says the workspace changed (push, never a poll), keeps the open tabs. The pure
 * rendering is `FilesPanel`, which is what the tests render. One container per workspace surface.
 */
export interface FilesPanelContainerProps {
    workspace: { id: string; name?: string | undefined; path: string };
    files: GenieBridge['files'];
    visible?: boolean | undefined;
    pinned: boolean;
    onPin?: (() => void) | undefined;
    onClose: () => void;
    popped?: boolean | undefined;
    onPopOut?: (() => unknown) | undefined;
    /**
     * An agent is writing a file you have dirty (§4.3): ask it to pause; lifted when the buffer is clean again.
     * `why === 'conflict'`: your save met its write — the notice says so (`conflictMessage`), and it stays paused.
     */
    onPause?: ((agent: string, path: string, why?: 'conflict') => void) | undefined;
    onResume?: ((agent: string, path: string) => void) | undefined;
    /** SINGLE mode (§4.6): this one file, opened on mount; no tree. */
    single?: string | undefined;
    /** Whether a buffer here differs from what was opened (§4.4: a panel with unsaved edits refuses to be replaced in the dock). */
    onDirtyChange?: ((dirty: boolean) => void) | undefined;
    onOpenInPane?: ((path: string) => void) | undefined;
    /**
     * THE PANEL IN THE URL (the board's `?files=<path>&filter=changed`): the route's file is opened, and opening a file
     * or flipping the filter here is written back, so a link can point at a file and a refresh keeps it. Absent = a
     * panel the route does not own (the dock, a code pane).
     */
    routeFile?: string | null | undefined;
    /** The line the route's file opens at (openFileForUser, Tynn #804). */
    routeLine?: number | null | undefined;
    /** How often that line was asked for again (Tynn #1543). */
    routeLineAsked?: number | undefined;
    routeFilter?: 'changed' | null | undefined;
    onRouteChange?: ((file: string | null, filter: 'changed' | null) => void) | undefined;
    /** Which files are shown, and which wait after a crash (Tynn #1488); absent = this page's own. */
    front?: FilesInFront | undefined;
}

export function FilesPanelContainer(props: FilesPanelContainerProps) {
    const machine = useFilesMachine();
    if (props.files.elsewhere !== undefined) return <FilesElsewhere words={props.files.elsewhere} onClose={props.onClose} />;
    // Another workspace, or the same one on another machine, is another panel: its tabs and what is typed in them are its own.
    return <PanelOfWorkspace key={`${machine} ${props.workspace.id}`} machine={machine} {...props} />;
}

function PanelOfWorkspace({ machine, workspace, files, visible = true, pinned, onPin, onClose, popped, onPopOut, onPause, onResume, single, onOpenInPane, onDirtyChange, routeFile, routeFilter, onRouteChange, routeLine = null, routeLineAsked, front = filesInFront() }: FilesPanelContainerProps & { machine: string }) {
    const [eagerTree, setTree] = useState<readonly TreeNode[] | null>(null);
    /*
     * THE TREE, A FOLDER AT A TIME (the owner, 2026-10-19: "I can't load files below the 3rd layer and when it opens all
     * folders are open at once"): the host lists a folder when it is opened (`files.children`), nothing is open at start,
     * and the route's file opens its folders (core/files-tree-lazy.ts). A host without `children` keeps its one walk.
     */
    const lazy = typeof files.children === 'function';
    const [loaded, setLoaded] = useState<ReadonlyMap<string, readonly TreeNode[]>>(() => new Map());
    /*
     * WHAT THE PANEL REMEMBERS, PER WORKSPACE (beta.33 item 15; Genie 1's view meta): word wrap, the tree hidden / pinned,
     * the folder it is locked to, the open tabs and the open folders. A code pane (single) remembers nothing of its own.
     */
    const storage = useMemo<PrefsStorage | null>(() => { try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; } }, []);
    const [prefs, setPrefs] = useState<PanelPrefs>(() => readPanelPrefs(single ? null : storage, workspace.id));
    const changePrefs = useCallback((patch: Partial<PanelPrefs>) => setPrefs((p) => ({ ...p, ...patch })), []);
    const lockedRoot = prefs.lockedRoot ?? '';
    const [expanded, setExpanded] = useState<readonly string[]>(() => revealFor(routeFile ?? null, prefs.expanded));
    const loadedRef = useRef(loaded);
    loadedRef.current = loaded;
    // Of two listings of a folder at once the one asked for last is shown, whichever answers last (Tynn #1615).
    const listing = useRef({ asked: 0, shown: new Map<string, number>() });
    const loadDir = useCallback((dir: string) => {
        const turn = (listing.current.asked += 1);
        void settle(() => files.children!(workspace.id, dir)).then((r) => {
            if (turn < (listing.current.shown.get(dir) ?? 0)) return;
            listing.current.shown.set(dir, turn);
            if (!r.ok) { if (dir === lockedRoot) setTreeError(r.error); return; }
            if (r.value === null) return;
            if (dir === lockedRoot) setTreeError(null);
            setLoaded((m) => new Map(m).set(dir, r.value!));
        });
    }, [files, workspace.id, lockedRoot]);
    // Locked to a folder (Genie 1's Lock to folder): the tree is rooted there; the ids stay workspace-relative.
    const tree = lazy ? treeFromLoaded(loaded, lockedRoot) : eagerTree && lockedRoot ? subtreeAt(eagerTree, lockedRoot) : eagerTree;
    // The tree's read failed: the reason, shown in the tree's place (never skeletons forever).
    const [treeError, setTreeError] = useState<string | null>(null);
    // Every open SETTLES into something the panel can say — the file, or why not. A rejected ask left `open` as it was.
    // A media file (fancy-code's call, as the panel makes it) is read as BYTES: its text is not the image (core/files-media.ts).
    const read = useCallback((path: string) => {
        if (files.readMedia && resolveFileKind({ filename: path }).kind === 'media') {
            const readMedia = files.readMedia;
            return openOrError(async () => mediaOpen(await readMedia(workspace.id, path), path), path);
        }
        return openOrError(() => files.open(workspace.id, path), path);
    }, [files, workspace.id]);
    const [state, setState] = useState<FilesPanelState | null>(null);
    // One that may only look reads the files (Tynn #1265): what was typed stays in its tab, unsaved, until it may act again.
    const looking = useOnlyLook() !== null;
    // Git's state of each changed file, for the tree's colours (Genie 1 FileTree) — re-read with the tree, on the host's push.
    const [git, setGit] = useState<Readonly<Record<string, 'modified' | 'added' | 'deleted' | 'untracked'>>>({});
    const [gitProblem, setGitProblem] = useState<string | null>(null);
    // Colours from the last good read stay; a read that failed says so, with a Retry, and never reads as "nothing changed".
    const readGit = useCallback(() => {
        if (single || !files.gitStatus) return undefined;
        return files.gitStatus(workspace.id).then((next) => { setGit(next); setGitProblem(null); }, () => { setGitProblem('Git did not answer in time, so changes may not be marked.'); });
    }, [files, workspace.id, single]);
    // The editor follows GENIE's theme, not the OS's (Genie 1 useResolvedTheme): a light Genie on a dark OS is a light editor.
    const { resolved: theme } = useTheme();
    /*
     * THE TABS, ONE BUFFER EACH (beta.33 items 14 + 15; core/editor-workbench.ts). Genie 1 kept a buffer per tab; this panel
     * kept ONE and dropped it on every open, so an edit was lost by clicking another tab. A file an ENABLED plugin's editor
     * claims opens as a plugin tab, in that editor (client-side routing, fail-closed: no claim = the code editor).
     */
    const editors = usePluginEditors();
    const editorsRef = useRef(editors);
    editorsRef.current = editors;
    const [bench, setBench] = useState<Workbench>(EMPTY_WORKBENCH);
    const benchRef = useRef(bench);
    // The ref moves with the action, not with the next drawing: an answer is judged by how the tabs stand when it comes.
    const act = useCallback((action: WorkbenchAction) => { benchRef.current = workbench(benchRef.current, action); setBench(benchRef.current); }, []);
    // The files that are not on disk as the edits here expect, by path: each tab asks for itself.
    const [conflicts, setConflicts] = useState<Readonly<Record<string, FileConflict>>>({});
    const setConflict = useCallback((path: string, next: FileConflict | null) => setConflicts((all) => {
        if (next !== null) return { ...all, [path]: next };
        return path in all ? Object.fromEntries(Object.entries(all).filter(([p]) => p !== path)) : all;
    }), []);
    /*
     * WHAT IS TYPED HERE AND NOT SAVED IS KEPT (Tynn #1360): handed to this device as it is typed, and taken by the panel that shows
     * the file next, in this window or another (Tynn #1312), or when Genie opens again. A pane of one file has that file's.
     * A plugin's document goes as the bytes its editor would save. One whose editor cannot give them stays in it, and is asked about.
     */
    const windows = single ? undefined : files.windows?.unsaved;
    const [me] = useState(newPanelId);
    const at = useMemo(() => ({ machine, workspaceId: workspace.id }), [machine, workspace.id]);
    const handed = useRef<ReadonlyMap<string, UnsavedFile>>(new Map());
    /** Each plugin tab's document, read out of its editor; what was edited in them since; and how long the last reading took. */
    const contents = useRef(new Map<string, DocumentContent>());
    const edited = useRef(new Set<string>());
    const readingTook = useRef(0);
    /** The documents whose editor cannot give them, as last tried. */
    const [stuck, setStuck] = useState<readonly string[]>([]);
    const stuckNow = useRef(stuck);
    const handing = useRef<ReturnType<typeof setTimeout> | null>(null);
    /** Reading a document out holds the window up, so it waits until nobody has typed or scrolled for a while. */
    const resting = useRef<ReturnType<typeof setTimeout> | null>(null);
    const touched = useRef(0);
    const here = useRef(true);
    const [standing, setStanding] = useState<ShelfAnswer>(ALL_KEPT);
    const readNow = useRef(read);
    readNow.current = read;
    /** What came back and is not held against the disk yet. */
    const uncompared = useRef(new Set<string>());
    /** An edit that comes back is held against the disk at once: a file that changed or is gone meanwhile asks, and nothing is written. */
    const compare = useCallback(async (path: string) => {
        const asked = readNow.current, file = await asked(path);
        // Another connection by now: that one is asked too.
        if (!here.current || asked !== readNow.current) return;
        const w = benchRef.current, typedOver = w.texts[path], mine = w.buffers[path], gone = !file.ok && goneFromDisk(file.error);
        // Not read, and not said to be gone: asked again when there is another connection.
        if (!file.ok && !gone && mine !== undefined) return;
        uncompared.current.delete(path);
        if (mine === undefined || typedOver?.ok !== true || w.saves[path] !== undefined) return;
        if (!file.ok) { setConflict(path, { path, onDisk: '', sha: null, baseline: typedOver.text }); return; }
        if (file.sha === typedOver.sha) return;
        if (file.text === mine) act({ kind: 'saved', path, text: file.text, sha: file.sha });
        else setConflict(path, { path, onDisk: file.text, sha: file.sha, baseline: typedOver.text });
    }, [act, setConflict]);
    const takeOver = useCallback((only?: string) => {
        const kept = keptFiles();
        if (!kept) return;
        const known = editorsRef.current;
        const { files: brought, ...how } = kept.take(at, me, { only: only ?? single, without: dirtyPaths(benchRef.current), documents: known.flatMap((e) => [...e.extensions]) });
        setStanding(how);
        if (brought.length === 0) return;
        handed.current = new Map([...handed.current, ...brought.map((f) => [f.path, f] as const)]);
        act({ kind: 'brought', files: brought, editors: known });
        // A document's editor holds it against the disk itself.
        for (const f of brought) if (f.editor === undefined) { uncompared.current.add(f.path); void compare(f.path); }
    }, [at, me, single, act, compare]);
    /** All that is unsaved here and can be kept, as it is now. */
    const unsavedNow = useCallback((readOut = true): UnsavedFile[] => {
        const w = benchRef.current, started = performance.now(), cannot: string[] = [];
        const documents = unsavedDocuments(w).flatMap((path): UnsavedFile[] => {
            if (!readOut && edited.current.has(path)) { const handedOver = handed.current.get(path); return handedOver === undefined ? [] : [handedOver]; }
            const tab = w.plugins[path]!, now: DocumentNow = contents.current.get(path)?.now() ?? { ok: false, opening: true };
            if (now.ok) return [{ path, text: now.base64, read: { text: '', sha: now.sha }, editor: tab.editor.pluginId }];
            // What was handed over of it before, or what it opens with, is better than nothing; while it opens it is all there is.
            const before = handed.current.get(path) ?? tab.kept;
            if (before === undefined || !now.opening) cannot.push(path);
            return before === undefined ? [] : [before];
        });
        if (readOut) {
            if (edited.current.size > 0) readingTook.current = performance.now() - started;
            edited.current.clear();
        }
        if (cannot.join('\n') !== stuckNow.current.join('\n')) { stuckNow.current = cannot; setStuck(cannot); }
        return [...unsavedText(w), ...documents];
    }, []);
    /** What is here only, and why: said to main, which asks before Genie closes, and names it when this window does not answer. */
    const said = useRef('{}');
    const sayWhatIsHere = useCallback(() => {
        const w = benchRef.current, names: Record<string, NotHanded> = {};
        for (const f of unsavedText(w)) if (newer(f, handed.current)) names[f.path] = 'late';
        for (const path of unsavedDocuments(w)) if (stuckNow.current.includes(path)) names[path] = 'document'; else if (edited.current.has(path)) names[path] = 'late';
        const now = JSON.stringify(names);
        if (now === said.current) return;
        said.current = now;
        keptFiles()?.notHanded?.(at, me, names);
    }, [at, me]);
    /** The large documents that were edited, turned into bytes beside this window. `null`: there is none. */
    const readAhead = useCallback((): Promise<boolean> | null => {
        const asked = [...edited.current].flatMap((path) => contents.current.get(path)?.ahead() ?? []);
        return asked.length === 0 ? null : Promise.all(asked).then((all) => all.every((same) => same));
    }, []);
    const handOver = useCallback(async (readOut = true) => {
        const ahead = readOut ? readAhead() : null;
        if (ahead !== null) { await ahead; if (!here.current) return; }
        if (handing.current !== null) { clearTimeout(handing.current); handing.current = null; }
        if (readOut && resting.current !== null) { clearTimeout(resting.current); resting.current = null; }
        const kept = keptFiles();
        if (!kept) return;
        const mine = unsavedNow(readOut), before = handed.current, still = dirtyPaths(benchRef.current);
        const typed = mine.filter((f) => newer(f, before));
        const gone = [...before.keys()].filter((path) => !still.includes(path));
        if (typed.length === 0 && gone.length === 0) { sayWhatIsHere(); return; }
        handed.current = new Map(mine.map((f) => [f.path, f]));
        for (const path of gone) setConflict(path, null);
        let how: ShelfAnswer;
        try {
            const answer = kept.put(at, me, typed, gone);
            // After it, on the same way.
            sayWhatIsHere();
            how = await answer;
        } catch (error) {
            // Not handed over: the next key says it again.
            console.error('[genie] what is typed in a file could not be kept:', error);
            handed.current = new Map([...handed.current].filter(([path]) => !typed.some((f) => f.path === path)));
            for (const f of typed) if (f.editor !== undefined) edited.current.add(f.path);
            if (here.current) sayWhatIsHere();
            return;
        }
        if (!here.current) return;
        setStanding(how);
        // Saved or discarded: another unsaved version of it comes now.
        for (const path of gone) takeOver(path);
    }, [at, me, takeOver, setConflict, unsavedNow, sayWhatIsHere, readAhead]);
    const leave = useCallback(() => {
        if (handing.current !== null) { clearTimeout(handing.current); handing.current = null; }
        if (resting.current !== null) { clearTimeout(resting.current); resting.current = null; }
        keptFiles()?.leave(at, me, unsavedNow());
    }, [at, me, unsavedNow]);
    const handOverSoon = useCallback((ms: number) => { handing.current ??= setTimeout(() => { void handOver(false); }, ms); }, [handOver]);
    const handOverAtRest = useCallback(() => {
        const rest = () => Math.max(DOCUMENT_PAUSE_MS, readingTook.current * DOCUMENT_SHARE);
        const look = () => {
            const left = touched.current + rest() - performance.now();
            resting.current = left > 0 ? setTimeout(look, left) : null;
            if (left > 0) return;
            const ahead = readAhead();
            if (ahead === null) { void handOver(); return; }
            void ahead.then((same) => { if (!here.current) return; if (same) void handOver(); else resting.current ??= setTimeout(look, rest()); });
        };
        resting.current ??= setTimeout(look, rest());
    }, [handOver, readAhead]);
    useEffect(() => {
        const now = () => { touched.current = performance.now(); };
        for (const kind of TOUCHES) window.addEventListener(kind, now, { capture: true, passive: true });
        return () => { for (const kind of TOUCHES) window.removeEventListener(kind, now, { capture: true }); };
    }, []);
    /** Something was edited in a document, or its editor says that it is saved. */
    const documentChanged = useCallback((path: string, dirty: boolean) => {
        if (dirty) edited.current.add(path); else edited.current.delete(path);
        act({ kind: 'plugin-dirty', path, dirty });
        if (!dirty) return;
        touched.current = performance.now();
        sayWhatIsHere();
        handOverAtRest();
    }, [act, sayWhatIsHere, handOverAtRest]);
    const saveForClosing = useRef((_path: string): Promise<SavedInWindow> => Promise.resolve('not-here'));
    // Before the one that takes: what that brings is compared there.
    useEffect(() => { if (visible) for (const path of uncompared.current) void compare(path); }, [read, visible, compare]);
    useEffect(() => {
        here.current = true;
        takeOver();
        const off = single ? undefined : keptFiles()?.onFree((p) => { if (p.machine === at.machine && p.workspaceId === at.workspaceId) takeOver(); });
        const offScreen = panelOnScreen({
            handOver,
            save: (p: UnsavedPlace, path) => (p.machine === at.machine && p.workspaceId === at.workspaceId && dirtyPaths(benchRef.current).includes(path) ? saveForClosing.current(path) : null),
        });
        // A window that somebody closes does not take its page apart, so nothing else would say it.
        window.addEventListener('pagehide', leave);
        return () => { here.current = false; off?.(); offScreen(); window.removeEventListener('pagehide', leave); leave(); };
    }, [at, single, takeOver, handOver, leave]);
    useEffect(() => {
        const before = handed.current, still = dirtyPaths(bench);
        sayWhatIsHere();
        if ([...before.keys()].some((path) => !still.includes(path))) { void handOver(); return; }
        const typed = unsavedText(bench).filter((f) => newer(f, before));
        if (typed.length > 0) handOverSoon(pauseAfter(typed.reduce((n, f) => n + sizeOf(f), 0)));
    }, [bench, handOver, handOverSoon, sayWhatIsHere]);
    // A document kept from before opens once its editor is known.
    useEffect(() => { if (editors.length > 0) takeOver(); }, [editors, takeOver]);
    // Only these keep the panel's own window open: the others are kept. One that nobody could read out yet counts too.
    const heldHere = unsavedDocuments(bench).filter((path) => stuck.includes(path) || !handed.current.has(path));
    const documentsKey = JSON.stringify(heldHere);
    useEffect(() => { if (popped) windows?.hold(workspace.id, JSON.parse(documentsKey) as string[]); }, [popped, windows, workspace.id, documentsKey]);
    const tabs = bench.tabs;
    const open: OpenFile | null = activeText(bench);
    // A FILE THAT WAS OPEN WHEN THE WINDOW CRASHED waits to be opened again (Tynn #1488). What is shown is written down here, while
    // drawing: an effect comes after the drawing that can end the page.
    const slot = useId();
    const [, setReleased] = useState(0);
    const held = bench.active !== null && front.held(workspace.id, bench.active) ? bench.active : null;
    const drawn = visible && held === null ? bench.active : null;
    front.show(slot, workspace.id, drawn);
    useEffect(() => { front.show(slot, workspace.id, drawn); return () => { front.show(slot, workspace.id, null); }; }, [front, slot, workspace.id, drawn]);
    // The board's `All | Changed N` filter (§4.3): Changed shows the files grouped by who changed them.
    const [filter, setFilter] = useState<'all' | 'changed'>(routeFilter === 'changed' ? 'changed' : 'all');
    // The path last asked for, before its read lands — so the route's echo of a click does not open it twice.
    const [requested, setRequested] = useState<string | null>(null);
    const conflict = open?.ok && bench.buffers[open.path] !== undefined ? conflicts[open.path] ?? null : null;
    // Agents asked to pause (§4.3): one ask per (agent, file) while your buffer is dirty; lifted when it is clean.
    const [paused, setPaused] = useState<readonly Pause[]>([]);
    // Whether Compare is open, on the conflict in front.
    const [comparing, setComparing] = useState(false);
    // `Show diff` on a change nobody reported: git's last commit for the open file, asked for on demand.
    const [blindDiff, setBlindDiff] = useState<{ path: string; before: string | null } | null>(null);
    const conflictPath = conflict?.path ?? null;
    useEffect(() => { setComparing(false); }, [conflictPath]);
    const dirty = useMemo(() => dirtyPaths(bench), [bench]);
    const dirtyKey = dirty.join('\n');
    // The dock's refusal rule needs to know (§4.4); reported on every change, and clean on unmount.
    useEffect(() => { onDirtyChange?.(dirty.length > 0); return () => { onDirtyChange?.(false); }; }, [dirtyKey, onDirtyChange]);
    useEffect(() => {
        const adds = pauseRequests(state?.activity ?? [], dirty, paused);
        const lifted = resumed(paused, dirty);
        if (looking || (adds.length === 0 && lifted.length === 0)) return;
        for (const p of adds) onPause?.(p.agent, p.path);
        for (const p of lifted) onResume?.(p.agent, p.path);
        setPaused([...paused.filter((p) => !lifted.includes(p)), ...adds]);
    }, [state, dirtyKey, paused, onPause, onResume, looking]);

    // Read a text tab (never a plugin tab: its editor reads the bytes itself). A dirty tab's read is kept out by the workbench.
    // One read per path at a time: a click and a disk change landing together read once. One without an answer can be asked anew.
    // A read that began before a change may not have it (Tynn #1615: a folder that is back while its files are still being read as
    // gone), so the file is read once more after that one.
    const working = useWorking();
    const changedMeanwhile = useRef(new Set<string>());
    const load = useCallback((path: string) => {
        working.start(`read:${path}`, async () => {
            do {
                changedMeanwhile.current.delete(path);
                act({ kind: 'loaded', file: await read(path) });
            } while (changedMeanwhile.current.has(path));
        }, { again: true });
    }, [read, act, working]);
    const changedOnDisk = useCallback((paths: readonly string[]) => {
        for (const path of paths) if (working.on(`read:${path}`)) changedMeanwhile.current.add(path);
        act({ kind: 'disk-changed', paths });
    }, [act, working]);

    const refresh = useCallback(() => {
        // Single mode draws no tree (§4.6), so it does not walk one: on a large workspace that walk is the whole disk
        // under the root, re-run on every change the watcher sees.
        if (!single && lazy) {
            // The root (or the locked folder), and every folder already open, listed again — never a walk of the whole workspace.
            for (const dir of new Set([lockedRoot, ...loadedRef.current.keys()])) loadDir(dir);
        } else if (!single) {
            void settle(() => files.tree(workspace.id)).then((r) => {
                if (r.ok) { setTree(r.value); setTreeError(null); } else setTreeError(r.error);
            });
        }
        void files.state(workspace.id).then((s) => setState(s));
    }, [files, workspace.id, single, lazy, loadDir, lockedRoot]);

    useEffect(() => {
        if (!visible) return;
        refresh();
        // Git is read ONCE here; after that it comes pushed with the batches (the host split, P2.2), computed once on the
        // host however many views want it — never a git run per view per batch.
        void readGit();
        const onBatch = (paths: readonly string[] | undefined) => {
            if (!lazy || !paths || paths.length === 0) { refresh(); return; }
            // Only the folders the changes are in, and only those already listed; the attribution state as before.
            const dirs = new Set(paths.map((p) => ancestorsOf(p).at(-1) ?? ''));
            for (const dir of dirs) if (loadedRef.current.has(dir)) loadDir(dir);
            void files.state(workspace.id).then((s) => setState(s));
        };
        // THIS VIEW'S SUBSCRIPTION: the host watches the workspace while it is held, and lets go when the panel closes.
        if (files.subscribe) {
            return files.subscribe(workspace.id, { git: !single }, (event) => {
                if (event.git) { if (event.git.tree) setGit(event.git.tree); return; }
                onBatch(event.paths);
            });
        }
        return files.onChange((id, paths) => { if (id === workspace.id) { onBatch(paths); void readGit(); } });
    }, [files, workspace.id, refresh, readGit, single, lazy, loadDir, visible]);

    // Every folder that is open is listed (opening one is what loads it).
    useEffect(() => {
        if (!lazy || single) return;
        for (const dir of expanded) if (!loadedRef.current.has(dir)) loadDir(dir);
    }, [expanded, lazy, single, loadDir]);
    // The route's file is shown in its place: its folders open, what was open stays open.
    useEffect(() => {
        if (routeFile === undefined || routeFile === null) return;
        setExpanded((e) => revealFor(routeFile, e));
    }, [routeFile]);

    // A dirty tab is NEVER auto-reloaded (§4.3); a clean one follows the disk — text re-read, a plugin editor remounted.
    // Only the tabs among the changes (genie#921): a build elsewhere in the workspace re-reads nothing.
    useEffect(() => visible ? files.onChange((id, paths) => {
        if (id !== workspace.id) return;
        changedOnDisk(paths ?? benchRef.current.tabs);
    }) : undefined, [files, workspace.id, changedOnDisk, visible]);
    // A redock rereads clean tabs while the bench preserves dirty buffers and their conflict baseline.
    useEffect(() => { if (visible) changedOnDisk(benchRef.current.tabs); }, [visible, changedOnDisk]);
    // By the count of changes, not by the names: a file answered and changed again within one drawing has the same name before and after.
    useEffect(() => { for (const path of benchRef.current.reread) load(path); }, [bench.changes, load]);

    const openPath = useCallback((path: string) => {
        setRequested(path);
        const editor = editorFor(editors, path);
        const w = benchRef.current;
        act({ kind: 'open', path, editor });
        // A text tab is (re-)read unless it holds your edits — clicking a dirty tab brings it forward as you left it.
        if (!editor && !w.plugins[path] && w.buffers[path] === undefined) load(path);
    }, [editors, act, load]);
    // The tab in front has its text, or is being read: one that was renamed while it was read is read by its new name.
    useEffect(() => { const w = benchRef.current; if (w.active !== null && !w.plugins[w.active] && w.texts[w.active] === undefined) load(w.active); }, [bench.active, load]);
    // A code pane (§4.6) opens its one file on mount.
    useEffect(() => { if (single) openPath(single); }, [single]);
    // The open tabs come back after a relaunch (Genie 1's open_files / active_file), the front one last so it is in front.
    // A file gone since is dropped, not reopened as an error (Genie 1 reconcileTabs).
    useEffect(() => {
        if (single || routeFile || prefs.tabs.length === 0) return;
        let alive = true;
        void Promise.all(prefs.tabs.map(async (t) => {
            const editor = editorFor(editors, t);
            return { t, editor, file: editor ? null : await read(t) };
        })).then((restored) => {
            if (!alive) return;
            const kept = restored.filter((r) => r.editor || r.file?.ok);
            const front = kept.find((r) => r.t === prefs.active) ?? kept[kept.length - 1];
            // In their order; then the front one brought forward (opening an open tab only brings it to the front).
            for (const r of kept) {
                act({ kind: 'open', path: r.t, editor: r.editor });
                if (r.file) act({ kind: 'loaded', file: r.file });
            }
            if (front) { act({ kind: 'open', path: front.t, editor: front.editor }); setRequested(front.t); }
            // The plugins' editors may have become known while these were read.
            act({ kind: 'claim', editors: editorsRef.current });
        });
        return () => { alive = false; };
    }, []);
    // The plugins' editors may be known only after the tabs came back: a clean text tab one claims moves to it.
    useEffect(() => { act({ kind: 'claim', editors }); }, [editors, act]);
    // Remembered — but not on the first run, which would write the empty panel over what is about to be restored.
    const firstWrite = useRef(true);
    useEffect(() => {
        if (single) return;
        if (firstWrite.current) { firstWrite.current = false; return; }
        writePanelPrefs(storage, workspace.id, { ...prefs, tabs: bench.tabs, active: bench.active, expanded });
    }, [prefs, bench.tabs, bench.active, expanded, single, storage, workspace.id]);

    const select = useCallback((path: string) => {
        // Unpinned, the tree gets out of the way once a file opens (Genie 1); pinned, it stays.
        if (!prefsRef.current.treePinned) setPrefs((p) => ({ ...p, treeHidden: true }));
        openPath(path);
        onRouteChange?.(path, filter === 'changed' ? 'changed' : null);
    }, [openPath, onRouteChange, filter]);
    // The route names a file: open it unless it is the one already open (or asked for).
    useEffect(() => {
        if (routeFile === undefined) return;
        const path = routeFileToOpen(routeFile, requested ?? bench.active);
        if (path) openPath(path);
    }, [routeFile]);
    useEffect(() => { if (routeFilter !== undefined) setFilter(routeFilter === 'changed' ? 'changed' : 'all'); }, [routeFilter]);
    const prefsRef = useRef(prefs);
    prefsRef.current = prefs;
    const pickFilter = useCallback((f: 'all' | 'changed') => {
        setFilter(f);
        onRouteChange?.(requested ?? bench.active, f === 'changed' ? 'changed' : null);
    }, [onRouteChange, requested, bench.active]);

    // Each plugin tab hands its save over (PluginEditorBody registerSave): the Save button and Ctrl/Cmd+S drive it.
    const pluginSaves = useRef(new Map<string, PluginSave>());
    const closeTab = useCallback((path: string) => {
        const before = benchRef.current;
        // The ref moves now, so "Close all" closing several in one go each closes from what the last one left.
        act({ kind: 'close', path });
        const after = benchRef.current;
        pluginSaves.current.delete(path);
        front.release(workspace.id, path);
        contents.current.delete(path);
        if (before.active === path) {
            setRequested(after.active);
            onRouteChange?.(after.active, filter === 'changed' ? 'changed' : null);
        }
    }, [act, onRouteChange, filter, front, workspace.id]);

    const shown: OpenFile | null = held === null ? open : null;
    // CLOSING WHAT YOU HAVE NOT SAVED ASKS FIRST (Genie 1 showPrompt): a dirty tab, "Close others / all", the panel itself.
    const [discard, setDiscard] = useState<{ paths: readonly string[]; then: () => void; /** Its window goes. */ leaving?: boolean; /** It can be saved from here, by this question. */ question?: number; saving?: boolean } | null>(null);
    const questions = useRef(0);
    const askClose = (paths: readonly string[], then: () => void) => {
        const unsaved = dirtyPaths(benchRef.current).filter((p) => paths.includes(p));
        if (unsaved.length === 0) then(); else setDiscard({ paths: unsaved, then });
    };
    // Answered: what was asked for comes once what was given up is gone, here and in main.
    const [answered, setAnswered] = useState<{ then: () => void; leaving?: boolean | undefined } | null>(null);
    // Its window goes. A page that closes its own window gets no `pagehide`, so what it leaves is left here.
    const goes = (then: () => unknown): unknown => { if (popped) leave(); return then(); };
    useEffect(() => {
        if (!answered) return;
        setAnswered(null);
        if (answered.leaving) goes(answered.then); else answered.then();
    }, [answered]);
    // Once the question is gone nothing waits for its answer.
    const asksToLeave = discard?.leaving === true;
    useEffect(() => (popped && asksToLeave ? () => windows?.stay(workspace.id) : undefined), [popped, asksToLeave, windows, workspace.id]);
    // THE PANEL GOES TO ANOTHER WINDOW (Tynn #1312): its text goes along; a plugin's document cannot, so that is asked about here.
    // What it answers is the press's; where it is asked about first, the question is what the press came to.
    const move = (then: () => unknown): unknown => {
        if (!windows) { askClose(benchRef.current.tabs, then); return undefined; }
        if (discard?.saving) return undefined;
        // As they are now: a document that is read out goes along.
        void handOver();
        const alone = keptFiles() === null, documents = unsavedDocuments(benchRef.current).filter((path) => alone || stuckNow.current.includes(path));
        if (documents.length > 0) { setDiscard({ paths: documents, then, leaving: true, question: (questions.current += 1) }); return undefined; }
        if (popped) windows.hold(workspace.id, []);
        return goes(then);
    };
    const moveRef = useRef(() => {});
    moveRef.current = () => move(onClose);
    useEffect(() => (popped ? windows?.onAsked((id) => { if (id === workspace.id) moveRef.current(); }) : undefined), [popped, windows, workspace.id]);
    const discardNow = useRef(discard); discardNow.current = discard;
    /** The last save asked for of each plugin's document: whether it is on disk now. */
    const documentSaves = useRef(new Map<string, Promise<boolean>>());
    const saveDocument = (path: string): Promise<boolean> => {
        const key = `save:${path}`, name = nameOf(path), out = documentSaves.current.get(path);
        // It is being saved: that answer is this one's too.
        if (out !== undefined && working.on(key) && !working.late(key)) return out;
        let answered = (_saved: boolean): void => {};
        const mine = new Promise<boolean>((resolve) => { answered = resolve; });
        documentSaves.current.set(path, mine);
        forget(key);
        // One that was asked again meanwhile says nothing: the later one does.
        const say = (words: string) => { if (documentSaves.current.get(path) === mine) problem(key, words); };
        working.start(key, async () => {
            let saved: Awaited<ReturnType<PluginSave>> | undefined;
            try { saved = await pluginSaves.current.get(path)?.(); }
            catch (error) { say(lineLost(error) ? `No answer about ${name}.` : `${name} was not saved: ${refusalReason(error)}`); }
            // A conflict is said in its editor.
            if (typeof saved === 'object') say(`${name} was not saved: ${saved.reason}`);
            answered(saved === true);
        }, { again: true });
        goesOn(key, name, `Saving ${name}…`);
        return mine;
    };
    const savingNow = (paths: readonly string[]) => paths.some((p) => working.on(`save:${p}`) && !working.late(`save:${p}`));
    /** Saves what the question is about, and then does what was asked for. Only while that question is open: closed, nothing is done, whatever the answer. */
    const saveThenMove = (asked: NonNullable<typeof discard>) => {
        const question = asked.question;
        setDiscard({ ...asked, saving: true });
        void (async () => {
            for (const path of asked.paths) {
                if (!unsavedDocuments(benchRef.current).includes(path)) continue;
                const save = saveDocument(path), saved = await save;
                if (discardNow.current?.question !== question) return;
                if (saved) continue;
                // Asked again since: that one is waited for.
                if (documentSaves.current.get(path) !== save) return;
                // That tab in front, with why it was not saved, and nothing goes.
                setDiscard(null);
                setRequested(path);
                act({ kind: 'open', path, editor: null });
                return;
            }
            setDiscard(null);
            if (popped && asked.leaving) windows?.hold(workspace.id, []);
            setAnswered(asked);
        })();
    };
    const closeTabs = (paths: readonly string[]) => askClose(paths, () => { for (const t of paths) closeTab(t); });
    /*
     * WHAT THE TREE'S MENU ASKED FOR (Tynn #1285) is said over the tabs while it goes on: the menu closes with the press. What did not
     * go to plan, and has no button or dialog left to say it, stays in the panel until it is put away or the same is asked again.
     */
    const [asked, setAsked] = useState<readonly { readonly key: string; readonly name: string; readonly words: string }[]>([]);
    const [problems, setProblems] = useState<readonly { readonly of: string; readonly words: string }[]>([]);
    const forget = (of: string) => setProblems((all) => all.filter((p) => p.of !== of));
    const problem = (of: string, words: string) => setProblems((all) => [...all.filter((p) => p.of !== of), { of, words }]);
    const goesOn = (key: string, name: string, words: string) => setAsked((all) => [...all.filter((a) => a.key !== key && working.on(a.key)), { key, name, words }]);
    // Copy path / Copy relative path (the right-click menu): what the last one did, for the panel to say.
    const pathCopy = useCopyText();
    const saveId = useRef(0);
    // Its answer is the button's: why it was not saved (Tynn #840). A conflict is said in place.
    const save = async (expected: string | null) => (open?.ok ? saveText(open.path, expected) : undefined);
    const saveText = async (from: string, expected: string | null): Promise<{ readonly ok: false; readonly reason: string } | undefined> => {
        const reads = benchRef.current.texts[from], buffer = benchRef.current.buffers[from];
        if (reads?.ok !== true || buffer === undefined) return undefined;
        forget(`save:${from}`);
        const id = (saveId.current += 1), read = reads.sha;
        act({ kind: 'sending', path: from, id, text: buffer });
        let to = from, against = expected;
        for (let again = false; ; again = true) {
            const r = await files.write(workspace.id, to, buffer, against);
            // The file as it stands now. Closed, theirs taken, or a later save answered first: this answer is about nothing here any more.
            const now = benchRef.current, path = pathOfSave(now, id);
            if (path === null) return undefined;
            const written = (sha: string) => { act({ kind: 'written', id, text: buffer, sha }); setConflict(path, null); };
            if (r.ok) { written(r.sha); return undefined; }
            if (!r.conflict) { act({ kind: 'answered', id }); return r; }
            const { onDisk, sha } = r.conflict, saves = now.saves[path]!, reading = now.texts[path];
            // The disk has what is asked already: the answer to an earlier press was lost on its way.
            if (onDisk === buffer) { written(sha); return undefined; }
            // A later save is out: it is the one that asks.
            if (saves.at(-1)!.id !== id) { act({ kind: 'answered', id }); return undefined; }
            // The disk has the person's own text, from a save that had no answer or had it while this one was out: over it, once, without a question.
            const own = saves.find((s) => s.id !== id && s.text === onDisk);
            if (!again && (own !== undefined || (reading?.ok === true && reading.sha !== read && reading.sha === sha))) {
                if (own !== undefined) act({ kind: 'answered', id: own.id });
                to = path; against = sha;
                continue;
            }
            act({ kind: 'conflicted', id });
            // The known writer is TOLD, once, and held paused until your buffer is clean (then `resumeMessage`).
            // Without a known writer nobody is told, and the banner does not say anyone was.
            const writer = state?.activity.find((a) => a.verb === 'writing' && a.path === path)?.agent ?? null;
            setConflict(path, { ...r.conflict, path, baseline: reading?.ok ? reading.text : undefined, told: onPause ? writer : null });
            if (writer !== null && onPause) {
                onPause(writer, path, 'conflict');
                setPaused((p) => (p.some((x) => x.agent === writer && x.path === path) ? p : [...p, { agent: writer, path }]));
            }
            return undefined;
        }
    };
    // Asked for before Genie closes: the answer goes to that question, and why not is said here too.
    saveForClosing.current = async (path) => {
        const w = benchRef.current, read = w.texts[path], name = nameOf(path);
        let why = 'something was typed in it meanwhile.';
        if (w.plugins[path]) { if (!await saveDocument(path)) why = 'the file panel says why.'; }
        else if (read?.ok) {
            let reason: string | null = null;
            try { reason = (await saveText(path, read.sha))?.reason ?? null; }
            catch (error) { reason = lineLost(error) ? 'there was no answer.' : refusalReason(error); }
            const now = benchRef.current.texts[path];
            if (reason !== null) { why = reason; problem(`save:${path}`, `${name} was not saved: ${reason}`); }
            else if (now?.ok && now.sha === read.sha) why = CHANGED;
        }
        const saved = !dirtyPaths(benchRef.current).includes(path);
        await handOver();
        return saved ? 'saved' : { why };
    };
    const edit: FilesEdit | undefined = open?.ok && !looking
        ? {
              dirty: bench.buffers[open.path] !== undefined,
              // A conflict belongs to the file it was met on: another tab in front does not show it.
              conflict,
              onChange: (text) => act({ kind: 'edit', path: open.path, text }),
              onSave: () => save(open.sha),
              // keep mine: write against the CURRENT sha — an explicit choice, never implicit.
              onKeepMine: () => (conflict ? save(conflict.sha) : undefined),
              // Gone from disk, there is nothing to take: the tab closes with the edits.
              onTakeTheirs: () => { if (conflict === null) return; if (conflict.sha === null) closeTab(open.path); else act({ kind: 'saved', path: open.path, text: conflict.onDisk, sha: conflict.sha }); setConflict(open.path, null); },
              // Compare (the board's primary): your buffer against the disk, read-only. Nothing is written by looking.
              told: conflict?.told ?? null,
              comparing,
              onCompare: () => setComparing((c) => !c),
          }
        : undefined;
    // RIGHT-CLICK A FILE (Tynn #841): the host's own app / file manager where this window is the host; copy and close anywhere.
    // The host's own separator: a Windows workspace copies C:\…\src\a.ts, not a mix.
    const absolutePath = (rel: string) => { const sep = workspace.path.includes('\\') ? '\\' : '/'; return `${workspace.path.replace(/[\\/]+$/, '')}${sep}${rel.split('/').join(sep)}`; };
    /** One of the menu's that is no dialog. `ask` gets what marks the person's own time. */
    const fromMenu = (what: string, path: string, words: string, failed: string, ask: ((theirs: Theirs) => Promise<{ ok: true } | { ok: false; reason?: string }>) | undefined) => {
        if (!ask) return;
        const name = nameOf(path), key = `${what}:${path}`;
        if (working.start(key, async (theirs) => {
            forget(key);
            try { const r = await ask(theirs); if (!r.ok && r.reason !== undefined) problem(key, `${name} ${failed}: ${r.reason}`); }
            catch (error) { problem(key, lineLost(error) ? `No answer about ${name}.` : `${name} ${failed}: ${refusalReason(error)}`); }
        }, { again: true })) goesOn(key, name, words);
    };
    /*
     * THE TREE'S FILE OPERATIONS (Tynn #844): the dialog, then the host does it (confined, never overwriting, Delete to the
     * trash). The tree is listed again, a new file opens, and open tabs follow a rename or close with a delete. A refusal
     * stays in the dialog so it can be fixed; closed before its answer, the panel says it, and nothing opens by itself.
     */
    const ops = !looking && files.create && files.rename && files.duplicate && files.trash ? { create: files.create, rename: files.rename, duplicate: files.duplicate, trash: files.trash } : null;
    const [fileOp, setFileOp] = useState<FileOpRun | null>(null);
    const fileOpNow = useRef(fileOp); fileOpNow.current = fileOp;
    const opIds = useRef(0);
    /** The last copy asked for of each file, by its run. */
    const copies = useRef(new Map<string, number>());
    // Where an operation landed is shown: its folders open (a new folder itself too), and the tree listed again.
    const landed = (path: string, expand: boolean) => {
        setExpanded((e) => { const out = revealFor(path, e); return expand && !out.includes(path) ? [...out, path] : out; });
        refresh();
    };
    const runFileOp = (op: FileOpRun, typed: string) => {
        if (!ops) return;
        const { dialog } = op, key = `op:${op.id}`, target = targetOf(dialog, typed), of = `${dialog.action}:${target}`;
        const name = nameOf(dialog.action === 'new-file' || dialog.action === 'new-folder' ? target : dialog.node.path), [words, failed] = OP_WORDS[dialog.action];
        const ask = () => (dialog.action === 'new-file' ? ops.create(workspace.id, target, 'file')
            : dialog.action === 'new-folder' ? ops.create(workspace.id, target, 'folder')
            : dialog.action === 'rename' ? ops.rename(workspace.id, dialog.node.path, target)
            : dialog.action === 'duplicate' ? ops.duplicate(workspace.id, dialog.node.path)
            : ops.trash(workspace.id, dialog.node.path));
        const started = working.start(key, async () => {
            op.open += 1;
            forget(of);
            let r: Awaited<ReturnType<typeof ask>>;
            try { r = await ask(); } catch (error) {
                if (op.done) return undefined;
                if (fileOpNow.current === op) throw new Error(whyNot(error));
                problem(of, unanswered(name, lineLost(error) ? null : refusalReason(error)));
                return undefined;
            }
            op.open -= 1;
            const inDialog = fileOpNow.current === op;
            if (!r.ok) {
                // Pressed again when no answer came, and the first did it: that no has nothing to say.
                if (op.done) return undefined;
                if (inDialog) return r;
                problem(of, op.open > 0 ? unanswered(name, r.reason) : `${name} ${failed}: ${r.reason}`);
                return undefined;
            }
            op.done = true;
            if (inDialog) setFileOp(null);
            if (dialog.action === 'rename') {
                const from = dialog.node.path;
                const active = benchRef.current.active;
                // A document's editor opens again under the new name, with what was edited in it.
                act({ kind: 'renamed', from, to: r.path, documents: unsavedNow().filter((f) => f.editor !== undefined) });
                void handOver();
                const moved = active === null ? null : tabsAfterRename([active], from, r.path)[0] ?? null;
                if (moved !== null && moved !== active) setRequested(moved);
            } else if (dialog.action === 'delete') {
                const now = benchRef.current.tabs, kept = tabsAfterDelete(now, dialog.node.path);
                for (const t of now) if (!kept.includes(t)) closeTab(t);
            }
            if (dialog.action !== 'delete') landed(r.path, dialog.action === 'new-folder');
            else refresh();
            if (dialog.action === 'duplicate' || (dialog.action === 'new-file' && inDialog)) select(r.path);
            return undefined;
        }, { again: true });
        if (started) goesOn(key, name, words(name));
    };
    /** A renamed document opens again with what its editor gave. One that cannot give it would lose its edits, so that is asked first. */
    const confirmFileOp = (op: FileOpRun, typed: string) => {
        const { dialog } = op;
        if (dialog.action === 'rename') {
            // As they are now.
            if (keptFiles()) void handOver(); else unsavedNow();
            const to = targetOf(dialog, typed), loses = unsavedDocuments(benchRef.current).filter((path) => stuckNow.current.includes(path) && tabsAfterRename([path], dialog.node.path, to)[0] !== path);
            if (loses.length > 0) {
                setFileOp(null);
                setDiscard({ paths: loses, then: () => runFileOp(op, typed), question: (questions.current += 1) });
                return;
            }
        }
        runFileOp(op, typed);
    };
    const startFileOp = (action: FileOpAction, path: string, target: FileMenuTarget) => {
        const creating = action === 'new-file' || action === 'new-folder';
        const at = creating ? createIn(path, target === 'tree-folder' ? 'tree-folder' : target === 'tree-root' ? 'tree-root' : 'tree-file') : path;
        const dialog = fileOpDialog(action, { path: at, type: creating ? (at === '' ? 'root' : 'folder') : target === 'tree-folder' ? 'folder' : 'file' });
        // Duplicate needs no answer (Genie 1): it just happens, beside the file.
        if (action === 'duplicate') {
            const before = `op:${copies.current.get(path) ?? ''}`;
            // The same one is under way: that press is it.
            if (working.on(before) && !working.late(before)) return;
            copies.current.set(path, opIds.current + 1);
        }
        const op: FileOpRun = { id: ++opIds.current, dialog, open: 0, done: false };
        if (action === 'duplicate') runFileOp(op, ''); else setFileOp(op);
    };
    const fileActions = {
        external: files.openExternal !== undefined,
        reveal: files.reveal !== undefined,
        export: files.export !== undefined,
        edit: ops !== null && !single,
        ...(single ? {} : { lock: { lockedRoot: prefs.lockedRoot } }),
        onAction: (action: FileMenuAction, path: string, target: FileMenuTarget = 'tree-file') => {
            switch (action) {
                case 'new-file': case 'new-folder': case 'rename': case 'duplicate': case 'delete': startFileOp(action, path, target); break;
                case 'open-external': fromMenu(action, path, `Opening ${nameOf(path)}…`, 'could not be opened', files.openExternal && (() => files.openExternal!(workspace.id, path))); break;
                case 'reveal': fromMenu(action, path, `Showing ${nameOf(path)} in its folder…`, 'could not be shown', files.reveal && (() => files.reveal!(workspace.id, path))); break;
                // Export… (genie#1264): a cancel says nothing, and picking the place is the person's time.
                case 'export': fromMenu(action, path, `Exporting ${nameOf(path)}…`, 'was not exported', files.export && ((theirs) => theirs(files.export!(workspace.id, path)))); break;
                // Through main's clipboard, and the panel says whether it landed (CopyText).
                case 'copy-path': void pathCopy.copy(absolutePath(path)); break;
                case 'copy-relative-path': void pathCopy.copy(path); break;
                case 'close': closeTabs([path]); break;
                case 'close-others': closeTabs(tabs.filter((t) => t !== path)); break;
                case 'close-all': closeTabs(tabs); break;
                case 'lock-folder': changePrefs({ lockedRoot: path }); break;
                case 'unlock': changePrefs({ lockedRoot: null }); break;
            }
        },
    };
    const lastCommitted = files.lastCommitted;
    const onShowDiff = lastCommitted && open?.ok ? () => { const path = open.path; return lastCommitted(workspace.id, path).then((before) => { setBlindDiff({ path, before }); }); } : undefined;
    // PLUGIN TABS (item 14): each in its plugin's editor, keyed by its rev so a disk change under a clean one re-reads it.
    const pluginTabs: PluginTabView[] = tabs.flatMap((t) => {
        const p = bench.plugins[t];
        if (!p || front.held(workspace.id, t)) return [];
        return [{
            path: t,
            pluginName: p.editor.pluginName,
            dirty: p.dirty && !looking,
            onSave: () => { forget(`save:${t}`); return pluginSaves.current.get(t)?.(); },
            node: <PluginEditorBody key={`${t}:${p.rev}`} pluginId={p.editor.pluginId} fancyExport={p.editor.fancyEditor.export} workspaceId={workspace.id} path={t} files={files} kept={p.kept} onDirtyChange={(d) => documentChanged(t, d)} registerSave={(fn) => { pluginSaves.current.set(t, fn); }} registerContent={(fn) => { contents.current.set(t, fn); }} />,
        }];
    });
    const gitProblemRow = gitProblem ? <GitReadProblem reason={gitProblem} of={workspace.id} onRetry={readGit} /> : null;
    const opening = bench.active !== null && open === null && !bench.plugins[bench.active] ? bench.active : null;
    // What a dialog says itself, and a document that is saved by now.
    const saidElsewhere = (key: string) => key === `op:${fileOp?.id ?? ''}` || (key.startsWith('save:') && (discard?.saving === true || !unsavedDocuments(bench).includes(key.slice(5))));
    const now = [...asked].reverse().find((a) => working.on(a.key) && !saidElsewhere(a.key)), late = now !== undefined && working.late(now.key);
    // Said once, in the tab it is about.
    const inFront = bench.active !== null && dirty.includes(bench.active) ? bench.active : null, notKept = inFront === null ? undefined : stuck.includes(inFront) ? 'document' as const : standing.notKept[inFront];
    const keptNote = notKept !== undefined ? notKeptWords(notKept) : inFront !== null && standing.others.includes(inFront) ? 'Another unsaved version of this file is kept. It comes when you save or discard this one.' : null;
    const panel = <FilesPanel keptNote={keptNote} {...(held === null ? {} : { held: { path: held, onOpen: () => { front.release(workspace.id, held); setReleased((n) => n + 1); } } })} waiting={opening === null ? null : { late: working.late(`read:${opening}`), onAgain: () => load(opening) }} doing={now === undefined ? null : { words: late ? `No answer yet: ${now.name}` : now.words, late }} problems={problems} onProblemRead={forget} active={bench.active} pluginTabs={pluginTabs} workspace={workspace} tree={tree} state={state} tabs={tabs} open={shown} pinned={pinned} onSelect={select} onCloseTab={(t) => closeTabs([t])} onPin={onPin} onClose={() => (popped ? move(onClose) : askClose(tabs, onClose))} prefs={prefs} onPrefs={changePrefs} theme={theme} unsaved={dirty} git={git} {...(open?.ok && bench.texts[open.path]?.ok ? { baseline: (bench.texts[open.path] as { text: string }).text } : {})} edit={edit} onShowDiff={onShowDiff} blindDiff={blindDiff} onPopOut={onPopOut ? () => move(() => onPopOut()) : undefined} popped={popped} paused={paused} single={single} onOpenInPane={onOpenInPane} fileActions={fileActions} copied={pathCopy.state} filter={filter} onFilter={pickFilter} treeError={treeError} {...(lazy ? { expanded, onExpandedChange: (ids: readonly string[]) => setExpanded(ids) } : {})} line={shown?.ok && shown.path === routeFile ? routeLine : null} lineAsked={routeLineAsked} />;
    return (
        <>
            {gitProblemRow}
            {looking ? <OnlyLookLine className="shrink-0 px-3 py-1.5" /> : null}
            {panel}
            {discard ? <DiscardModal paths={discard.paths} saving={savingNow(discard.paths)} saved={discard.saving} late={discard.paths.some((p) => working.late(`save:${p}`))} onSave={discard.question !== undefined ? () => saveThenMove(discard) : undefined} onCancel={() => setDiscard(null)} onDiscard={() => { act({ kind: 'discarded', paths: discard.paths }); setDiscard(null); setAnswered(discard); }} /> : null}
            {fileOp && !looking ? <FileOpModal key={fileOp.id} dialog={fileOp.dialog} error={working.failed(`op:${fileOp.id}`)} busy={working.on(`op:${fileOp.id}`) && !working.late(`op:${fileOp.id}`)} late={working.late(`op:${fileOp.id}`)} onConfirm={(name) => confirmFileOp(fileOp, name)} onCancel={() => setFileOp(null)} /> : null}
        </>
    );
}

/** The locked folder's subtree of an eagerly-walked tree (a host without `children`); `null` when it is not there. */
function subtreeAt(tree: readonly TreeNode[], root: string): readonly TreeNode[] | null {
    for (const node of tree) {
        if (node.id === root) return node.children ?? [];
        if (node.type === 'folder' && node.children && root.startsWith(`${node.id}/`)) return subtreeAt(node.children, root);
    }
    return null;
}
