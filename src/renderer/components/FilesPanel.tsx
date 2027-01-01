import { Button, ContextMenu, Dropdown, Icon, MultiSwitch, TreeNav, useEscapeKey, type TreeNodeData } from '@particle-academy/react-fancy';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { fileMenuItems, type FileMenuAction, type FileMenuTarget } from '../../core/file-menu.js';
import { CodeEditor, FileViewer, resolveFileKind } from '@particle-academy/fancy-code';
import type { Activity, ChangedGroup, FileAttribution, TreeNode } from '../../core/files-panel.js';
import { fileCrumb, statusBarFor } from '../../core/files-panel.js';
import { conflictBody, conflictHunks, conflictWords, takeLabel } from '../../core/conflict-words.js';
import type { Pause } from '../../core/files-popout.js';
import type { PanelPrefs } from '../../core/files-panel-prefs.js';
import { Comparison } from './Comparison.js';
import { EditorWand } from './EditorWand.js';
import { EditorCursor, LanguageSync, PanelClickToEnd, WordWrapSync } from './EditorSync.js';
import { lineEndsShown } from '../../core/line-ends.js';
import { COMPARE_MAX_CELLS, comparisonCells, leftOutWords } from '../../core/large-file.js';
import { filesLanguage, PLAIN, useLeftOut, useOpening } from '../large-file.js';
import { clearOfEdges, useMoreBeside } from '../use-more-beside.js';
import { useWidth } from '../use-width.js';
import { CopyAnnounce } from './CopyText.js';
import { HostButton } from './HostButton.js';
import { PanelRefusal } from './PageRefusal.js';
import { HostItem, HostMenu } from './HostMenu.js';
import { PreviewFullButton, PreviewFullFrame, usePreviewFull } from './PreviewFull.js';
import type { CopyState } from './ChatProse.js';

/**
 * THE WORKSPACE FILE PANEL (§4.3). ONE per workspace. A 220px tree, tabs, the viewer; a footer naming
 * who is touching what. Attribution is the agents' own report: a touched file carries ONE dot plus a
 * COUNT (violet while an edit is in flight, green when changed this session), a file that changed on
 * disk with no report is neutral with a `?` — Genie does not guess the author. The Changes section is
 * ABSENT when nothing changed. An error renders in the tab body in words, never a blank editor. Before
 * the tree is known: skeletons, not an empty tree. Line counts and per-line presence are never faked.
 */

export interface FilesPanelState {
    readonly files: readonly FileAttribution[];
    readonly activity: readonly Activity[];
    readonly unreported: readonly string[];
    readonly changed: readonly ChangedGroup[] | null;
}

/** A media tab fills its pane edge to edge: fancy-code frames media in a device FauxClient by default, and an unframed image sits in a rounded box. */
const SEAMLESS_MEDIA = { imageProps: { frame: false, className: 'h-full w-full rounded-none' }, pdfProps: { frame: false } } as const;

export type OpenFile = { ok: true; path: string; text: string; sha: string; /** A media tab's bytes as a data: URL (core/files-media.ts); absent for text. */ src?: string; git?: 'committed' | 'modified' | 'untracked' | null | undefined } | { ok: false; path: string; error: string };

/** A file that is not on disk as the edits expect. `sha: null`: it is gone. */
export interface FileConflict {
    readonly path: string;
    readonly onDisk: string;
    readonly sha: string | null;
    /** The text as it was OPENED (the container's), so the banner can say which lines each side changed. */
    readonly baseline?: string | undefined;
    /** The agent Genie TOLD about it (and holds paused): the banner says so only then. */
    readonly told?: string | null | undefined;
}

/** Editing (§4.3): the buffer's state and the choices when a save is refused. Absent = read-only viewer. */
export interface FilesEdit {
    readonly dirty: boolean;
    readonly conflict: FileConflict | null;
    readonly onChange: (text: string) => void;
    /** Its answer is the button's to show: why it was not saved. */
    readonly onSave: () => unknown;
    readonly onKeepMine: () => unknown;
    readonly onTakeTheirs: () => void;
    /** The agent Genie TOLD about this conflict (and holds paused), or `null` — the banner says so only then. */
    readonly told?: string | null | undefined;
    /** `Compare` is open: your buffer against the disk, in the kit's diff. */
    readonly comparing?: boolean | undefined;
    readonly onCompare?: (() => void) | undefined;
}

/** Ctrl+S / Cmd+S (Genie 1's CodePanel) — not with Shift (Save As in most editors) or Alt. */
export function isSaveShortcut(e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): boolean {
    return (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's';
}

export interface FilesPanelProps {
    readonly workspace: { id: string; name?: string | undefined; path: string };
    /** `null` until the host has answered — skeletons, never an empty tree. */
    readonly tree: readonly TreeNode[] | null;
    readonly state: FilesPanelState | null;
    readonly tabs: readonly string[];
    readonly open: OpenFile | null;
    readonly pinned: boolean;
    readonly onSelect: (path: string) => void;
    readonly onCloseTab: (path: string) => void;
    /** Pin the panel to the side; absent = no Pin (the chat holds the side, 2026-10-19). */
    readonly onPin?: (() => void) | undefined;
    readonly onClose: () => void;
    readonly edit?: FilesEdit | undefined;
    /** Pop the panel into its own window (§4.3); absent on a bridge that cannot open host windows. */
    readonly onPopOut?: (() => unknown) | undefined;
    /** `Show diff` on the blind banner: ask for the last committed text. Absent = no baseline to offer, no button. */
    readonly onShowDiff?: (() => unknown) | undefined;
    /** The last commit's text for the open file (`null` = not in the last commit), once asked. */
    readonly blindDiff?: { path: string; before: string | null } | null | undefined;
    /** In its own window: no pin, no pop-out — one control docks it back (`onClose`). */
    readonly popped?: boolean | undefined;
    /** Agents ASKED to pause on a file you have dirty (§4.3) — named in the footer, marked on the tab. */
    readonly paused?: readonly Pause[] | undefined;
    /** SINGLE mode (§4.6 a code pane): one file, no tree, no other tabs. */
    readonly single?: string | undefined;
    /** Open a file as its own pane in the workspace grid (§4.6); absent where panes cannot be made (the dock, a popped window). */
    readonly onOpenInPane?: ((path: string) => void) | undefined;
    /** Right-click a tree row or a tab (Tynn #841): what this window can do, and the container's hand. Absent = no menus. */
    readonly fileActions?: { readonly external: boolean; readonly reveal: boolean; readonly export?: boolean; readonly edit?: boolean; readonly onAction: (action: FileMenuAction, path: string, target: FileMenuTarget) => void } | undefined;
    /** The board's `All | Changed N` filter: Changed shows the files grouped by who changed them, in the tree's place. */
    readonly filter?: 'all' | 'changed' | undefined;
    readonly onFilter?: ((filter: 'all' | 'changed') => void) | undefined;
    /** The tree could not be read: the reason, said in the tree's place instead of skeletons that never end. */
    readonly treeError?: string | null | undefined;
    /** The folders open in the tree (controlled; nothing is open at start — core/files-tree-lazy.ts). */
    readonly expanded?: readonly string[] | undefined;
    readonly onExpandedChange?: ((ids: readonly string[]) => void) | undefined;
    /** The line the open file lands on (the route's `line=`, openFileForUser's) — Fancy's FileViewer scrolls to it and highlights it. */
    readonly line?: number | null | undefined;
    /** Grows each time that line is asked for again: the editor goes back to it (Tynn #1543). */
    readonly lineAsked?: number | undefined;
    /** The tab in front. Absent = the open text file's (`open.path`); a plugin tab in front has no `open`. */
    readonly active?: string | null | undefined;
    /**
     * PLUGIN TABS (beta.33 item 14): a file a plugin's editor claims opens here, in that editor. Every one stays MOUNTED —
     * hidden when another tab is in front — because its model, unsaved edits included, lives inside it.
     */
    readonly pluginTabs?: readonly PluginTabView[] | undefined;
    /** The tab in front was open when the window crashed (Tynn #1488): it is not opened until `onOpen`. */
    readonly held?: { readonly path: string; readonly onOpen: () => void } | undefined;
    /**
     * WHAT THE PANEL REMEMBERS (beta.33 item 15; Genie 1's view meta): word wrap, the tree hidden / pinned, the folder it is
     * locked to. With `onPrefs`, the header carries the toggles. Absent = none of them (a test, an older embedding).
     */
    readonly prefs?: PanelPrefs | undefined;
    readonly onPrefs?: ((patch: Partial<PanelPrefs>) => void) | undefined;
    /** The open file's text as last opened or saved: fancy-code marks every line changed since (Genie 1's diff gutter). */
    readonly baseline?: string | undefined;
    /** Genie's resolved theme — the editor follows the APP, not the OS (Genie 1 useResolvedTheme). Absent = `auto`. */
    readonly theme?: 'light' | 'dark' | undefined;
    /** Files with unsaved edits: marked in the tree and on their tab, whichever is in front. */
    readonly unsaved?: readonly string[] | undefined;
    /** Git's state of each changed file (Genie 1's tree colours). */
    readonly git?: Readonly<Record<string, 'modified' | 'added' | 'deleted' | 'untracked'>> | undefined;
    /**
     * The last Copy path / Copy relative path (the right-click menu), through main's clipboard (CopyText): announced either
     * way, and a failure also said on screen — a menu item has no button of its own to say it. Absent = none yet.
     */
    readonly copied?: CopyState | undefined;
    /** What the person should know of the edits in front: not kept if Genie closes, or another version waits (Tynn #1360). */
    readonly keptNote?: string | null | undefined;
    /** The file in front is being read. `late`: no answer came for a while, and `onAgain` asks anew. */
    readonly waiting?: { readonly late: boolean; readonly onAgain: () => void } | null | undefined;
    /** What the tree's menu asked for and is under way, in words; absent while nothing is. */
    readonly doing?: { readonly words: string; readonly late: boolean } | null | undefined;
    /** What did not go to plan and has no button left to say it, newest last; each there until it is put away. */
    readonly problems?: readonly { readonly of: string; readonly words: string }[] | undefined;
    readonly onProblemRead?: ((of: string) => void) | undefined;
}

/** A plugin tab as the panel draws it: the editor body the container built, and its save. */
export interface PluginTabView {
    readonly path: string;
    readonly pluginName: string;
    readonly node: ReactNode;
    readonly dirty?: boolean | undefined;
    readonly onSave?: (() => unknown) | undefined;
}

/** How many files changed this session, each once, whoever changed it (Tynn #1678): the number at the top and at the foot. `0` reads as plain `Changed`. */
function changedCount(state: FilesPanelState | null): number {
    return new Set(state?.changed?.flatMap((g) => g.files)).size;
}

/** A comparison somebody asked for, unless it is so large that it could end the window, with what is typed in it (Tynn #1488). */
function Compared({ before, after }: { before: string; after: string }) {
    return !canCompare(before, after)
        ? <p data-too-large-to-compare="" className="px-4 py-2 text-xs text-[var(--fg-3)]">This file is too large to compare here.</p>
        : <Comparison source={{ before, after }} />;
}
/** Whether two texts are small enough to be compared. */
const canCompare = (before: string, after: string): boolean => comparisonCells(before, after) <= COMPARE_MAX_CELLS;

type Tone = 'writing' | 'changed' | 'unreported';

/** `14:08`, in the viewer's locale — the changed row's time column. */
const hhmm = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });

function StatusBar({ path, text, activity, hunks = null, cursor = null }: { path: string; text: string; activity: readonly Activity[]; hunks?: number | 'not counted' | null; cursor?: ReactNode }) {
    const bar = statusBarFor(path, text, activity);
    // In conflict, the board's last segment: `conflict · 1 hunk`, counted from your buffer against the disk.
    const conflict = hunks === null ? '' : hunks === 'not counted' ? ' · conflict' : ` · conflict · ${hunks} ${hunks === 1 ? 'hunk' : 'hunks'}`;
    const words = `${bar.language} · ${bar.eol} · ${bar.encoding} · ${bar.presence}${conflict}`;
    return (
        <div data-file-status={path} className="flex shrink-0 items-center gap-3 border-t border-[var(--border-1)] px-4 py-1 font-mono text-[11px] text-[var(--fg-4)]">
            {cursor}
            <span title={words} className={`min-w-0 truncate ${cursor ? 'ml-auto' : ''}`}>{words}</span>
        </div>
    );
}

const GIT_TONE: Readonly<Record<string, string>> = { modified: 'text-[var(--warning)]', added: 'text-[var(--success)]', untracked: 'text-[var(--success)]', deleted: 'text-[var(--danger)] line-through' };

function Marker({ path, count, tone, names = [] }: { path: string; count: number | null; tone: Tone; names?: readonly string[] | undefined }) {
    const colour = tone === 'writing' ? 'text-[var(--accent)]' : tone === 'changed' ? 'text-[var(--success)]' : 'text-[var(--fg-4)]';
    return count === null ? (
        <span data-file-marker={path} data-tone={tone} className={`inline-flex items-center gap-0.5 font-mono text-[10px] ${colour}`} title="changed on disk; no agent reported it">?</span>
    ) : (
        // ONE dot plus a count, never one dot per agent — hovering names them (the board).
        <span data-file-marker={path} data-count={count} data-tone={tone} {...(names.length > 0 ? { title: names.join(', ') } : {})} className={`inline-flex items-center gap-0.5 font-mono text-[10px] ${colour}`}>
            ●<span>{count}</span>
        </span>
    );
}

function decorate(nodes: readonly TreeNode[], marks: ReadonlyMap<string, { count: number | null; tone: Tone; names: readonly string[] }>, rows: { readonly unsaved: ReadonlySet<string>; readonly git: Readonly<Record<string, string>> } = { unsaved: new Set(), git: {} }): TreeNodeData[] {
    return nodes.map((n) => {
        const mark = n.type === 'file' ? marks.get(n.id) : undefined;
        const git = n.type === 'file' ? rows.git[n.id] : undefined;
        const unsaved = n.type === 'file' && rows.unsaved.has(n.id);
        // TreeNav renders a node's label as children, so a coloured label is a ReactNode (Genie 1 FileTree did the same);
        // the extension is passed on its own, so the row's file icon is unchanged.
        const label = git || unsaved ? (
            <span {...(git ? { 'data-git': git, title: `git: ${git}` } : {})} className={git ? GIT_TONE[git] : ''}>
                {n.label}
                {unsaved ? <span data-unsaved={n.id} title="Unsaved changes" className="ml-1 text-[var(--accent)]">●</span> : null}
            </span>
        ) as unknown as string : n.label;
        return {
            id: n.id,
            label,
            type: n.type,
            // TreeNav falls back to `label.split('.')` for the icon when there is no `ext` — a coloured label is not a string.
            ...(n.ext ? { ext: n.ext } : label !== n.label ? { ext: '' } : {}),
            ...(mark ? { icon: <Marker path={n.id} count={mark.count} tone={mark.tone} names={mark.names} /> } : {}),
            ...(n.children ? { children: decorate(n.children, marks, rows) } : {}),
        };
    });
}

/**
 * WHICH FOLDERS ARE OPEN, AND A DOUBLE-CLICK OPENS ONE (Tynn #734). TreeNav toggles a folder on every click, so a
 * double-click opened it and shut it again, which looked like nothing happened. The second click of a double-click
 * never closes a folder. With no container holding the expansion (a host without lazy `children`), the panel holds it:
 * a controlled `expandedIds` with nothing to change it kept every folder shut.
 */
export function useTreeExpansion(expanded: readonly string[] | undefined, onExpandedChange: ((ids: readonly string[]) => void) | undefined) {
    const [own, setOwn] = useState<readonly string[]>([]);
    const ids = expanded ?? own;
    const repeat = useRef(false);
    const change = (next: string[]) => {
        const kept = repeat.current ? [...new Set([...ids, ...next])] : next;
        repeat.current = false;
        if (expanded === undefined) setOwn(kept);
        onExpandedChange?.(kept);
    };
    return {
        expandedIds: [...ids],
        onExpandedChange: change,
        // Capture runs before the row's own click: `detail` 2 is the second click of a double-click. A key resets it.
        onClickCapture: (e: { detail: number }) => { repeat.current = e.detail >= 2; },
        onKeyDownCapture: () => { repeat.current = false; },
    };
}

function marksOf(state: FilesPanelState | null): Map<string, { count: number | null; tone: Tone; names: readonly string[] }> {
    const marks = new Map<string, { count: number | null; tone: Tone; names: readonly string[] }>();
    if (!state) return marks;
    for (const f of state.files) marks.set(f.path, { count: f.count, tone: f.inFlight ? 'writing' : 'changed', names: f.agents.map((a) => a.name) });
    for (const p of state.unreported) if (!marks.has(p)) marks.set(p, { count: null, tone: 'unreported', names: [] });
    return marks;
}

/**
 * THE FILES VIEW MENU'S ITEMS (Tynn #945): Pin when the panel can be pinned, Pop out when this window can pop one (a remote
 * window cannot pop a window on the host), and Close, always.
 */
export function filesViewMenu(p: { readonly onPin?: (() => void) | undefined; readonly onPopOut?: (() => void) | undefined; readonly pinned?: boolean | undefined }): { readonly action: 'pin-files' | 'pop-out-files' | 'close-files'; readonly label: string; readonly hint: string }[] {
    return [
        ...(p.onPin ? [{ action: 'pin-files' as const, label: p.pinned ? 'Unpin' : 'Pin', hint: p.pinned ? 'Pinned: the panel reserves its gutter' : 'Pin the panel' }] : []),
        ...(p.onPopOut ? [{ action: 'pop-out-files' as const, label: 'Pop out', hint: 'Pop the panel into its own window' }] : []),
        { action: 'close-files' as const, label: 'Close', hint: 'Close the panel (⌘B)' },
    ];
}

/** Narrower than this, the tree and a file do not both have room (Tynn #1497). */
const BOTH_FIT = 560;

/**
 * The editor goes to its line when the line or the column it is given changes. No column is column 1, so giving it by turns asks for the
 * same place again and moves nothing else; the editor's own `revealLine` would take the keyboard as well.
 */
const onceMore = (asked: number): { cursorColumn?: number } => (asked % 2 === 1 ? { cursorColumn: 1 } : {});

export function FilesPanel({ workspace, tree, state, tabs, open, pinned, onSelect, onCloseTab, onPin, onClose, edit, onPopOut, onShowDiff, blindDiff, popped = false, paused = [], single, onOpenInPane, filter = 'all', onFilter, treeError = null, line = null, lineAsked = 0, expanded, onExpandedChange, fileActions, active: activeProp, pluginTabs = [], held, prefs, onPrefs, baseline, theme, unsaved = [], git = {}, copied, waiting = null, doing = null, problems = [], onProblemRead, keptNote = null }: FilesPanelProps) {
    // Ctrl+S is a press of this button: off while it saves, and it shows the same.
    const saveButton = useRef<HTMLButtonElement>(null);
    const rows = { unsaved: new Set(unsaved), git };
    // The open file filling the window (core/preview-full.ts; the owner, beta.65). Esc or the crumb's button restores it.
    const previewFull = usePreviewFull();
    /** Why a button of this file did not do it: in the flow, so nothing lies over another button. Under the tabs, or in the frame of a file that fills the window. */
    const [said, setSaid] = useState<HTMLElement | null>(null);
    const saidHere = <div ref={setSaid} data-file-said="" className="max-h-40 shrink-0 overflow-y-auto empty:hidden" />;
    const wordWrap = prefs?.wordWrap === true;
    // A large file is shown without what makes each key slow (Tynn #1488).
    const openKind = open?.ok ? resolveFileKind({ filename: open.path }) : null;
    const ownLanguage = openKind?.kind === 'text' ? filesLanguage(openKind.language) : PLAIN;
    const out = useLeftOut(open?.ok ? open.path : null, open?.ok ? open.text : '', baseline, ownLanguage, wordWrap);
    const opening = useOpening(open?.ok && openKind?.kind === 'text' ? open.path : null, open?.ok ? open.text : '');
    // The tab in front: the container's word when it gives one (a plugin tab has no `open`), else the open text file.
    const activePath = activeProp !== undefined ? activeProp : (open?.path ?? null);
    // In a narrow page the tree folds away while a file is open, and comes over the file when it is asked for (Tynn #1497).
    const page = useRef<HTMLElement | null>(null), width = useWidth(page), folds = !single && width !== null && width < BOTH_FIT && activePath !== null;
    const [over, setOver] = useState(false);
    const treeShown = folds ? over : prefs?.treeHidden !== true;
    useEffect(() => { if (!folds) setOver(false); }, [folds]);
    const bring = () => { if (folds) setOver(true); };
    const pick = (path: string) => { setOver(false); onSelect(path); };
    // Fancy's own Esc layers: a menu opened since takes Esc first, and nothing else of the window has the same press.
    useEscapeKey(() => { setOver(false); page.current?.querySelector<HTMLElement>('[data-action="toggle-tree"]')?.focus({ preventScroll: true }); }, folds && over);
    const tabList = useRef<HTMLDivElement | null>(null);
    const activePlugin = pluginTabs.find((p) => p.path === activePath) ?? null;
    /** The open file is drawn in its frame, not a plugin's editor nor what is said in place of a file. */
    const framed = open?.ok === true && !activePlugin && !opening && !held;
    const maySave = activePlugin ? activePlugin.dirty === true : edit !== undefined && open?.ok === true && edit.dirty && !edit.conflict;
    // The front file's tab is in view, also once Save takes some of the tabs' room.
    useEffect(() => {
        const list = tabList.current, front = [...(list?.querySelectorAll<HTMLElement>('[data-file-tab]') ?? [])].find((el) => el.dataset.fileTab === activePath);
        if (!list || !front) return;
        list.style.setProperty('scroll-padding-inline', `${clearOfEdges(list.clientWidth, front.getBoundingClientRect().width)}px`);
        front.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }, [activePath, maySave, doing !== null, width]);
    // A document says it itself; a text file also while another tab is in front of it (Tynn #1360).
    const tabDirty = (t: string) => pluginTabs.find((p) => p.path === t)?.dirty ?? (rows.unsaved.has(t) || (edit?.dirty === true && open?.path === t));
    // The row or tab right-clicked: the menu's items depend on what it is.
    const [menuFor, setMenuFor] = useState<{ path: string; target: FileMenuTarget } | null>(null);
    const folders = useTreeExpansion(expanded, onExpandedChange);
    const menuItems = (path: string, target: FileMenuTarget) => fileActions ? fileMenuItems(target, fileActions).map((m, i) => (m.id === '-'
        ? <ContextMenu.Separator key={`sep-${i}`} />
        : <ContextMenu.Item key={m.id} data-file-act={m.id} onClick={() => fileActions.onAction(m.id as FileMenuAction, path, target)}>{m.label}</ContextMenu.Item>)) : null;
    const marks = marksOf(state);
    const button = 'rounded-md border border-[var(--border-1)] px-2 py-0.5 text-xs hover:bg-[var(--bg-2)]';
    // Single mode (§4.6): the one file this pane is about, and nothing else to pick from.
    const shownTabs = single ? tabs.filter((t) => t === single) : tabs;
    const more = useMoreBeside(tabList, shownTabs.join('|'));
    const changed = changedCount(state);
    return (
        // SIZED BY ITS CONTAINER, NOT ITS CONTENT (Tynn story #382): in the Files tab's flex row an unsized panel was as wide as
        // what it showed, so an image (fancy-code's FileViewer is intrinsically sized) shrank tabs, crumb and status bar to it.
        <section ref={page} data-files-panel={workspace.id} {...(single ? { 'data-single': single } : {})} className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col bg-[var(--bg-0)]"
            onKeyDown={(e) => {
                if (!isSaveShortcut(e)) return;
                if (activePlugin || (edit && open?.ok)) { e.preventDefault(); saveButton.current?.click(); }
            }}>
            {/* The board's 38px header: Files · All | Changed N · "one per workspace" · the controls. With little room (Tynn #1676) the words go, whole: first that it is one per workspace, then whose it is. */}
            <header className="@container flex h-[38px] shrink-0 items-center gap-2.5 border-b border-[var(--border-1)] bg-[var(--bg-1)] px-3 text-sm">
                <span className="text-xs font-semibold">Files</span>
                {single ? null : (
                    // A react-fancy MultiSwitch: a radio group, the filter in use checked (the owner, 2026-11-01: a choice between
                    // views is not a pair of Buttons). `data-changes` while there ARE changes — the switch is the door the
                    // footer's fold used to be.
                    <MultiSwitch<'all' | 'changed'> size="xs" className="shrink-0 whitespace-nowrap" data-files-filter="" {...(changed > 0 ? { 'data-changes': '' } : {})} aria-label="Show files" value={filter}
                        list={[{ value: 'all', label: 'All' }, { value: 'changed', label: changed > 0 ? `Changed ${changed}` : 'Changed' }]}
                        onValueChange={(f) => { bring(); onFilter?.(f); }} />
                )}
                <span data-files-of="" title={`${workspace.name ?? workspace.id} · ${workspace.path}`} className="hidden min-w-0 truncate font-mono text-[11px] text-[var(--fg-4)] @min-[28rem]:inline">{workspace.name ?? workspace.id} · {workspace.path}</span>
                {prefs?.lockedRoot ? (
                    <span data-locked-root={prefs.lockedRoot} title={`The tree is locked to ${prefs.lockedRoot}`} className="inline-flex min-w-0 items-center gap-1 rounded-md border border-[var(--border-1)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--fg-2)]">
                        <Icon name="lock" size="xs" /><span className="truncate">{prefs.lockedRoot}</span>
                        {onPrefs ? <Button variant="ghost" size="xs" type="button" data-action="unlock-tree" title="Unlock: the whole workspace again" className="ml-1 text-[var(--fg-4)] hover:text-[var(--fg-1)]" onClick={() => onPrefs({ lockedRoot: null })}>Unlock</Button> : null}
                    </span>
                ) : null}
                <span className="ml-auto" />
                {!single && (folds || (prefs && onPrefs)) ? <Button size="xs" labelClassName="contents" type="button" data-action="toggle-tree" aria-pressed={treeShown} className={button} title={treeShown ? 'Hide the file tree' : 'Show the file tree'} onClick={() => { if (folds) setOver(!over); else onPrefs?.({ treeHidden: treeShown }); }}><Icon name="folder-tree" size="xs" /></Button> : null}
                {prefs && onPrefs ? (
                    <>
                        {single || folds ? null : <Button size="xs" labelClassName="contents" type="button" data-action="pin-tree" aria-pressed={prefs.treePinned} className={button} title={prefs.treePinned ? 'Tree pinned open — click to let it hide when a file opens' : 'Pin the tree open'} onClick={() => onPrefs({ treePinned: !prefs.treePinned, ...(prefs.treePinned ? {} : { treeHidden: false }) })}><Icon name="pin" size="xs" /></Button>}
                        <Button size="xs" labelClassName="contents" type="button" data-action="word-wrap" aria-pressed={wordWrap} className={`${button} ${wordWrap ? 'bg-[var(--bg-3)]' : ''}`} title={wordWrap ? 'Word wrap: on' : 'Word wrap: off'} onClick={() => onPrefs({ wordWrap: !wordWrap })}><Icon name="wrap-text" size="xs" /></Button>
                    </>
                ) : null}
                {single ? null : <span className="hidden shrink-0 whitespace-nowrap text-[11px] text-[var(--fg-4)] @min-[38rem]:inline">one per workspace</span>}
                {popped ? (
                    <Button size="xs" type="button" data-action="bring-back-files" className={`${button} shrink-0 whitespace-nowrap`} title="Dock the panel back into the main window" onClick={onClose}>Dock it back</Button>
                ) : (
                    // ONE VIEW MENU, NOT THREE WORDS (Tynn #945; the owner, 2026-11-20, on "Pop out" and "Close" in the header):
                    // Pin, Pop out and Close are its items. The trigger carries the pin lamp, so the dock's state still shows.
                    <HostMenu asks={onPopOut ? [{ action: 'files.window', of: workspace.id, during: 'panel' }] : []}>{({ busy }) => (
                    <Dropdown placement="bottom-end">
                        <Dropdown.Trigger>
                            <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-action="files-view-menu" {...(onPin ? { 'data-pin': pinned ? 'on' : 'off' } : {})} aria-label="View" title="View: pin, pop out or close the panel" className={button} loading={busy}>
                                {busy ? null : <Icon name="ellipsis" size="xs" />}
                            </Button>
                        </Dropdown.Trigger>
                        <Dropdown.Items>
                            {filesViewMenu({ onPin, onPopOut, pinned }).map((item) => {
                                const words = <span data-action={item.action} title={item.hint} className="whitespace-nowrap">{item.label}</span>;
                                return item.action === 'pop-out-files'
                                    ? <HostItem key={item.action} action="files.window" of={workspace.id} during="panel" run={() => onPopOut?.()}>{words}</HostItem>
                                    : <Dropdown.Item key={item.action} onClick={() => { if (item.action === 'pin-files') onPin?.(); else onClose(); }}>{words}</Dropdown.Item>;
                            })}
                        </Dropdown.Items>
                    </Dropdown>
                    )}</HostMenu>
                )}
            </header>
            <div className="relative flex min-h-0 flex-1">
                {single || !treeShown ? null : (
                <aside data-files-tree="" {...(folds ? { 'data-over': 'true' } : {})} className={`w-[264px] shrink-0 overflow-auto border-r border-[var(--border-1)] py-1 ${folds ? 'absolute inset-y-0 left-0 z-20 max-w-full bg-[var(--bg-0)] shadow-2xl' : ''}`}>
                    {filter === 'changed' ? (
                        // THE CHANGED FILTER (§4.3): the files grouped by who changed them — you included, `?` for a change
                        // nobody reported — in the tree's place. A group header names the count; its dot is the agent's.
                        state?.changed && state.changed.length > 0 ? (
                            <div data-changed-groups="" className="flex flex-col">
                                {state.changed.map((g) => (
                                    <div key={g.who}>
                                        <div data-changed-group={g.who} className="flex items-center gap-1.5 px-3 pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-[.04em] text-[var(--fg-4)]">
                                            <span className={`size-1.5 rounded-full ${g.who === 'you' ? 'bg-[var(--primary)]' : g.who === '?' ? 'border border-[var(--fg-4)]' : 'bg-[var(--accent)]'}`} />
                                            {g.who === '?' ? 'not attributed' : g.who} · {g.files.length} {g.files.length === 1 ? 'file' : 'files'}
                                        </div>
                                        {g.files.map((f) => {
                                            // The board's row: the time column (40px, mono), the path, `+n −m` only from a real diff, the marker.
                                            // The time and counts are the attribution's (the agent's own report); yours and the unreported have none.
                                            const d = state.files.find((x) => x.path === f);
                                            const at = d?.changedAt ?? null;
                                            const plus = d?.plus ?? null;
                                            const minus = d?.minus ?? null;
                                            return (
                                            <Button variant="ghost" size="xs" labelClassName="contents" key={f} type="button" data-changed-file={f} onClick={() => pick(f)} className={`justify-start flex w-full items-center gap-1.5 px-3 py-0.5 text-left font-mono text-[11.5px] hover:bg-[var(--bg-2)] ${open?.ok && open.path === f ? 'bg-[var(--bg-3)] text-[var(--fg-1)]' : 'text-[var(--fg-2)]'}`}>
                                                <span {...(at !== null ? { 'data-changed-at': at } : {})} className="w-10 shrink-0 text-[10px] text-[var(--fg-4)]">{at !== null ? hhmm(at) : ''}</span>
                                                <span className="truncate">{f}</span>
                                                {plus !== null ? <span data-plus={plus} className="shrink-0 text-[10px] text-[var(--success)]">+{plus}</span> : null}
                                                {minus !== null ? <span data-minus={minus} className="shrink-0 text-[10px] text-[var(--danger)]">−{minus}</span> : null}
                                                {marks.get(f) ? <Marker path={f} count={marks.get(f)!.count} tone={marks.get(f)!.tone} names={marks.get(f)!.names} /> : null}
                                            </Button>
                                            );
                                        })}
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <p className="px-3 py-2 text-xs text-[var(--fg-3)]">Nothing changed in this workspace this session.</p>
                        )
                    ) : tree === null && treeError !== null ? (
                        <p data-tree-error="" className="px-3 py-2 text-xs text-[var(--danger)]">The file tree could not be read: {treeError}</p>
                    ) : tree === null ? (
                        <div data-files-skeleton className="flex flex-col gap-2 px-3 py-2">
                            {Array.from({ length: 6 }, (_, i) => <div key={i} className="h-3 animate-pulse rounded bg-[var(--bg-2)]" style={{ width: `${55 + ((i * 17) % 40)}%` }} />)}
                        </div>
                    ) : (
                        fileActions ? (
                            <ContextMenu>
                                <ContextMenu.Trigger className="h-full">
                                    {/* Capture runs before the row's own handler: empty space targets the root (New file / New folder, Tynn #844), a row sets its own. */}
                                    <div data-file-menu="tree" className="h-full" onContextMenuCapture={() => setMenuFor({ path: '', target: 'tree-root' })} onClickCapture={folders.onClickCapture} onKeyDownCapture={folders.onKeyDownCapture}>
                                        <TreeNav data-file-row="" nodes={decorate(tree, marks, rows)} {...(activePath ? { selectedId: activePath } : {})} onSelect={(id, node) => { if (node.type !== 'folder') pick(id); }} expandedIds={folders.expandedIds} onExpandedChange={folders.onExpandedChange} onNodeContextMenu={(_e, node) => setMenuFor({ path: node.id, target: node.type === 'folder' ? 'tree-folder' : 'tree-file' })} virtualize height="100%" rowHeight={26} />
                                    </div>
                                </ContextMenu.Trigger>
                                {menuFor && menuFor.target !== 'tab' && (menuItems(menuFor.path, menuFor.target)?.length ?? 0) > 0 ? <ContextMenu.Content>{menuItems(menuFor.path, menuFor.target)}</ContextMenu.Content> : null}
                            </ContextMenu>
                        ) : (
                        <div data-files-tree="" className="h-full" onClickCapture={folders.onClickCapture} onKeyDownCapture={folders.onKeyDownCapture}>
                            <TreeNav data-file-row="" nodes={decorate(tree, marks, rows)} {...(activePath ? { selectedId: activePath } : {})} onSelect={(id, node) => { if (node.type !== 'folder') pick(id); }} expandedIds={folders.expandedIds} onExpandedChange={folders.onExpandedChange} virtualize height="100%" rowHeight={26} />
                        </div>
                        )
                    )}
                </aside>
                )}
                <div className="flex min-w-0 flex-1 flex-col" {...(folds && over ? { onClickCapture: () => setOver(false) } : {})}>
                    <div data-file-tabs className="flex h-8 shrink-0 items-stretch border-b border-[var(--border-1)] bg-[var(--bg-1)]">
                        {/* The tabs scroll by themselves, by a wheel too, with a soft edge where there are more; Save stands beside them and never moves (Tynn #1497). */}
                        <div className="relative flex min-w-0 flex-1">
                        <div ref={tabList} data-file-tabs-scroll="" onWheel={(e) => { if (e.deltaX === 0) e.currentTarget.scrollLeft += e.deltaY; }} className="flex min-w-0 flex-1 items-stretch overflow-x-auto overflow-y-hidden [scrollbar-width:none]!">
                        {shownTabs.map((t) => {
                            const active = activePath === t;
                            const mark = marks.get(t);
                            const plugin = pluginTabs.find((p) => p.path === t);
                            const tab = (
                                <div key={t} data-file-tab={t} {...(fileActions ? { 'data-file-menu': 'tab' } : {})} {...(tabDirty(t) ? { 'data-dirty': 'true' } : {})} {...(plugin ? { 'data-plugin-tab': t } : {})} {...(paused.some((p) => p.path === t) ? { 'data-paused': 'true' } : {})} className={`flex shrink-0 items-center gap-1 whitespace-nowrap border-r border-[var(--border-1)] px-3 text-xs ${active ? 'bg-[var(--bg-0)] text-[var(--fg-1)]' : 'text-[var(--fg-3)]'} ${mark?.tone === 'writing' ? 'shadow-[inset_0_-2px_0_var(--accent)]' : ''}`}>
                                    <Button variant="ghost" size="xs" type="button" data-file-open={t} onClick={() => onSelect(t)} className="font-mono">{t.split('/').pop()}</Button>
                                    {plugin ? <span data-plugin-name="" className="rounded bg-[var(--bg-2)] px-1 text-[10px] text-[var(--fg-3)]" title={`Open in the ${plugin.pluginName} plugin's editor`}>{plugin.pluginName}</span> : null}
                                    {tabDirty(t) ? <span data-dirty-dot="" title={active ? 'Unsaved changes (Ctrl+S saves)' : 'Unsaved changes'} className="text-[var(--accent)]">●</span> : null}
                                    {onOpenInPane && !single ? <Button size="xs" type="button" data-action="open-in-pane" aria-label={`open ${t} in a pane`} title="Open in its own pane beside the terminals" onClick={() => onOpenInPane(t)} className="text-[var(--fg-4)] hover:text-[var(--fg-1)]">⧉</Button> : null}
                                    <Button variant="ghost" size="xs" type="button" aria-label={`close ${t}`} onClick={() => onCloseTab(t)} className="text-[var(--fg-4)] hover:text-[var(--fg-1)]">×</Button>
                                </div>
                            );
                            return fileActions ? (
                                <ContextMenu key={t}>
                                    <ContextMenu.Trigger className="flex shrink-0">{tab}</ContextMenu.Trigger>
                                    <ContextMenu.Content>{menuItems(t, 'tab')}</ContextMenu.Content>
                                </ContextMenu>
                            ) : tab;
                        })}
                        </div>
                        {more.left ? <span data-more-tabs="left" aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-[var(--bg-1)] to-transparent" /> : null}
                        {more.right ? <span data-more-tabs="right" aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-[var(--bg-1)] to-transparent" /> : null}
                        </div>
                        {/* What goes on stands before Save, so Save keeps its place at the edge. */}
                        <span className="flex max-w-[60%] shrink-0 items-center">
                            {doing ? (
                                <span data-file-doing="" role="status" className="flex min-w-0 items-center gap-1.5 px-2 text-xs text-[var(--fg-3)]">
                                    {doing.late ? null : <Icon name="loader" size="xs" className="shrink-0 animate-spin" />}
                                    <span className="truncate">{doing.words}</span>
                                </span>
                            ) : null}
                            {maySave ? (
                                <HostButton ref={saveButton} refusedIn={said} action="files.save" of={`${workspace.id}:${activePath ?? ''}`} size="xs" type="button" data-action="save-file" busyWords="Saving…" run={() => (activePlugin ? activePlugin.onSave?.() : edit?.onSave())} className="ml-2 mr-2 my-1 rounded-md border border-[var(--border-1)] px-2 py-0.5 text-xs hover:bg-[var(--bg-2)]">Save</HostButton>
                            ) : null}
                        </span>
                    </div>
                    {fileActions || copied !== undefined ? <CopyAnnounce state={copied ?? 'idle'} /> : null}
                    {copied === 'failed' ? (
                        <p data-copy-path="failed" className="m-3 rounded-lg border border-[var(--danger)] p-2 text-xs">Copy failed: the path did not reach the clipboard.</p>
                    ) : null}
                    {previewFull.full && framed ? null : saidHere}
                    {problems.length > 0 ? (
                        <div className="max-h-40 shrink-0 overflow-y-auto">
                            {problems.map((p) => (
                                <PanelRefusal key={p.of} data-file-problem={p.of} action="file-problem-dismiss" onPutAway={() => onProblemRead?.(p.of)}>
                                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{p.words}</span>
                                </PanelRefusal>
                            ))}
                        </div>
                    ) : null}
                    {keptNote ? <p data-kept-note="" role="status" className="shrink-0 border-b border-[var(--border-1)] px-4 py-1.5 text-xs text-[var(--fg-2)]">{keptNote}</p> : null}
                    {edit?.conflict ? (
                        <div data-conflict={edit.conflict.path} data-tone="bad" className="m-3 rounded-lg border border-[var(--danger)] p-3 text-sm">
                          <div className="flex items-start gap-2">
                            <span data-conflict-icon="git-merge" className="mt-0.5 text-[var(--danger)]"><Icon name="git-merge" size="sm" /></span>
                            <div className="min-w-0 flex-1">
                            {/* THE BOARD'S WORDS: which lines they changed and which you did, from a real diff against the text as opened; the author only when an agent is writing this file. */}
                            {edit.conflict.sha === null ? (
                                <p data-conflict-gone="" className="font-medium">{edit.conflict.path} is not on disk any more.</p>
                            ) : edit.conflict.baseline !== undefined && open?.ok && canCompare(edit.conflict.baseline, open.text) && canCompare(edit.conflict.baseline, edit.conflict.onDisk) ? (
                                <p data-conflict-words="" className="font-medium">{conflictWords(edit.conflict.baseline, open.text, edit.conflict.onDisk, state?.activity.find((a) => a.verb === 'writing' && a.path === edit.conflict!.path)?.agent ?? null)}</p>
                            ) : (
                                <p className="font-medium">{edit.conflict.path} changed on disk while you were editing it.</p>
                            )}
                            <p className="mt-1 text-[var(--fg-3)]">{conflictBody(edit.told ?? null)}</p>
                            <div className="mt-2 flex gap-2">
                                {edit.conflict.sha === null ? null : <Button size="xs" color="blue" type="button" data-action="compare" aria-pressed={edit.comparing === true} onClick={() => edit.onCompare?.()} className="rounded-md px-2 py-0.5 text-xs">Compare</Button>}
                                <HostButton refusedIn={said} action="files.save" of={`${workspace.id}:${activePath ?? ''}`} size="xs" type="button" data-action="keep-mine" run={() => edit.onKeepMine()} className="rounded-md border border-[var(--border-1)] px-2 py-0.5 text-xs hover:bg-[var(--bg-2)]">Keep mine</HostButton>
                                <Button size="xs" type="button" data-action="take-theirs" onClick={edit.onTakeTheirs} className="rounded-md border border-[var(--border-1)] px-2 py-0.5 text-xs hover:bg-[var(--bg-2)]">{edit.conflict.sha === null ? 'Discard mine' : takeLabel(state?.activity.find((a) => a.verb === 'writing' && a.path === edit.conflict!.path)?.agent ?? null)}</Button>
                            </div>
                            </div>
                          </div>
                            {/* Compare: your buffer (before) against the disk (after), in the kit's diff — read-only, nothing is written. */}
                            {edit.comparing && open?.ok ? (
                                <div data-conflict-compare={edit.conflict.path} className="mt-2 max-h-80 overflow-auto rounded border border-[var(--border-1)]">
                                    <Compared before={open.text} after={edit.conflict.onDisk} />
                                </div>
                            ) : null}
                        </div>
                    ) : null}
                    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                        {/* THE BLIND STATE (the board): a file that changed on disk with NO agent report says so over its body. Genie does not guess the author. */}
                        {open?.ok && state?.unreported.includes(open.path) ? (
                            <div data-unreported-banner={open.path} className="flex shrink-0 items-center gap-2 border-b border-[var(--border-1)] bg-[var(--bg-1)] px-4 py-1.5 text-xs text-[var(--fg-3)]">
                                <Icon name="eye-off" size="xs" />
                                No agent reported this change
                                {onShowDiff ? <HostButton refusedIn={said} action="files.show-diff" of={`${workspace.id}:${open.path}`} size="xs" type="button" data-action="show-diff" run={onShowDiff} className="ml-auto rounded-md border border-[var(--border-1)] px-2 py-0.5 text-xs hover:bg-[var(--bg-2)]">Show diff</HostButton> : null}
                            </div>
                        ) : null}
                        {/* Show diff: git's last commit against the open text — captioned as that, never as anyone's change. */}
                        {open?.ok && blindDiff && blindDiff.path === open.path ? (
                            blindDiff.before === null ? (
                                <p data-blind-diff-none={open.path} className="shrink-0 border-b border-[var(--border-1)] px-4 py-1.5 text-xs text-[var(--fg-3)]">Not in the last commit, so there is nothing to compare it with.</p>
                            ) : (
                                <div data-blind-diff={open.path} className="max-h-80 shrink-0 overflow-auto border-b border-[var(--border-1)]">
                                    <p className="px-4 py-1 text-[11px] text-[var(--fg-4)]">Against the last commit</p>
                                    <Compared before={blindDiff.before} after={open.text} />
                                </div>
                            )
                        ) : null}
                        {/* PLUGIN TABS: every one mounted, the one in front shown — hiding keeps an unsaved model alive. */}
                        {pluginTabs.map((p) => (
                            <div key={p.path} data-plugin-body={p.path} hidden={p.path !== activePath} className="min-h-0 flex-1 flex-col" style={p.path === activePath ? { display: 'flex' } : undefined}>
                                {p.node}
                            </div>
                        ))}
                        {/* The open file NEVER waits for the tree: the tree is the workspace's whole walk (single mode never
                            even draws it), and gating the body on it left a file that HAD been read as a blank pane. */}
                        {held ? (
                            <div data-file-held={held.path} className="flex flex-col items-start gap-3 p-4 text-sm">
                                <p>Genie’s window crashed while this file was open, so Genie did not open it again.</p>
                                <Button type="button" size="sm" icon="rotate-ccw" data-action="open-file-again" onClick={held.onOpen}>Open again</Button>
                            </div>
                        ) : activePlugin ? null : open === null || opening ? (
                            activePath !== null || single || waiting ? (
                                <p data-file-opening={activePath ?? single} role="status" className="p-4 text-sm text-[var(--fg-3)]">{waiting?.late ? <>No answer yet <Button size="xs" type="button" data-action="read-again" onClick={waiting.onAgain}>Try again</Button></> : `Opening ${(activePath ?? single)?.split('/').pop()}…`}</p>
                            ) : tree === null ? null : (
                                <p className="p-4 text-sm text-[var(--fg-3)]">No file open. Pick one in the tree.</p>
                            )
                        ) : open.ok ? (
                            <div data-file-column={open.path} className="flex min-h-0 min-w-0 flex-1 flex-col">
                                {/* FULL WINDOW: the column's content fills the window below the title bar; the column keeps its box. */}
                                <PreviewFullFrame full={previewFull.full} window="main" className="flex min-h-0 min-w-0 flex-1 flex-col">
                                {/* THE CRUMB (the board): the path, segment by segment, over the editor; the full-window control at its end. */}
                                <div data-file-crumb={open.path} className="flex shrink-0 items-center border-b border-[var(--border-1)] px-4 py-1 font-mono text-[11px] text-[var(--fg-4)]">
                                    <span className="min-w-0 flex-1 truncate">
                                    {fileCrumb(open.path).map((seg, i) => (
                                        <span key={`${i}-${seg}`}>{i > 0 ? <span className="mx-1">/</span> : null}{seg}</span>
                                    ))}
                                    </span>
                                    <PreviewFullButton full={previewFull.full} onToggle={previewFull.toggle} />
                                </div>
                                {previewFull.full ? saidHere : null}
                                {/* THE EDITOR IS THE PANE (Tynn #840; Genie 1's genie#603): fancy-code's CodeEditor fills the column and
                                    its Panel is the one scroller. FileViewer was a content-high block — the editor shrank to its text and
                                    the space under it was dead, which read as "cannot edit". Media still opens in the viewer. */}
                                <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                                    {(() => {
                                        const kind = resolveFileKind({ filename: open.path });
                                        // fancy-code 0.13+: an Office file is binary, never text. Unclaimed (its plugin off), it is said, not shown as bytes.
                                        if (kind.kind === 'office') return <p data-office-unclaimed={open.path} className="p-4 text-sm text-[var(--fg-3)]">No enabled plugin opens .{kind.officeKind} files here. Turn one on in Settings → Plugins.</p>;
                                        const own = ownLanguage, language = out.colours ? PLAIN : own;
                                        const missing = leftOutWords(out, { hasColours: own !== PLAIN, hasMarks: baseline !== undefined, editable: edit !== undefined });
                                        return kind.kind === 'media' ? (
                                            // SEAMLESS (the owner, 2026-10-21: "they shouldn't have that stupid border"): no device frame, no rounded box.
                                            <FileViewer filename={open.path} value={open.text} {...(open.src ? { src: open.src } : {})} mediaProps={SEAMLESS_MEDIA} theme={theme ?? 'auto'} className="min-h-0 w-full flex-1 [&_img]:object-scale-down" />
                                        ) : (
                                            <div data-editor-theme={theme ?? 'auto'} className="flex h-full min-h-0 flex-col">
                                            <CodeEditor className="flex h-full min-h-0 flex-col" value={lineEndsShown(open.text)} language={language} readOnly={!edit} wordWrap={wordWrap} {...(baseline !== undefined && !out.marks ? { diffBase: lineEndsShown(baseline) } : {})} {...(edit ? { onChange: edit.onChange } : {})} {...(line ? { cursorLine: line, highlightLines: [line], ...onceMore(lineAsked) } : {})} theme={theme ?? 'auto'}>
                                                <PanelClickToEnd className="flex min-h-0 flex-1 flex-col">
                                                    <CodeEditor.Panel className="min-h-0 flex-1" />
                                                </PanelClickToEnd>
                                                {/* Under the text, so that nothing above the cursor moves when it comes while somebody types. */}
                                                {missing ? <p data-file-large={open.path} role="status" className="shrink-0 border-t border-[var(--border-1)] bg-[var(--bg-1)] px-4 py-1.5 text-xs text-[var(--fg-2)]">{missing}</p> : null}
                                                <StatusBar path={open.path} text={open.text} activity={state?.activity ?? []} hunks={edit?.conflict && edit.conflict.path === open.path ? (canCompare(open.text, edit.conflict.onDisk) ? conflictHunks(open.text, edit.conflict.onDisk) : 'not counted') : null} cursor={<EditorCursor />} />
                                                <WordWrapSync wrap={wordWrap} />
                                                <LanguageSync language={language} />
                                                {edit ? <EditorWand /> : null}
                                            </CodeEditor>
                                            </div>
                                        );
                                    })()}
                                </div>
                                {/* THE STATUS BAR (the board): the cursor (Ln, Col — inside the editor, item 15), language · line ending ·
                                    encoding · who is in the file. A media file has no cursor; its bar is drawn here. */}
                                {resolveFileKind({ filename: open.path }).kind === 'media' ? <StatusBar path={open.path} text={open.text} activity={state?.activity ?? []} /> : null}
                                </PreviewFullFrame>
                            </div>
                        ) : (
                            <div data-tab-error className="m-4 rounded-lg border border-[var(--danger)] p-3 text-sm">
                                <p className="font-mono text-xs text-[var(--fg-4)]">{open.path}</p>
                                <p className="mt-1">{open.error}</p>
                            </div>
                        )}
                    </div>
                </div>
            </div>
            {state && (state.activity.length > 0 || changed > 0 || paused.length > 0) ? (
                <footer className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--border-1)] px-3 py-1.5 text-xs text-[var(--fg-2)]">
                    {state.activity.map((a) => (
                        <span key={`${a.agent}:${a.path}`} className="inline-flex items-center gap-1">
                            <span className={a.verb === 'writing' ? 'text-[var(--accent)]' : 'text-[var(--fg-4)]'}>●</span>
                            <span>{`${a.agent} ${a.verb} ${a.path}`}</span>
                        </span>
                    ))}
                    {/* ASKED, not stopped: Genie cannot halt a provider's tool call; it told the agent and says so (§4.3). */}
                    {paused.map((p) => (
                        <span key={`pause:${p.agent}:${p.path}`} data-paused={p.path} className="inline-flex items-center gap-1 text-[var(--warning)]">
                            <span>⏸</span>
                            <span>{`${p.agent} asked to pause on ${p.path} — you have unsaved edits there`}</span>
                        </span>
                    ))}
                    {/* The count, and the door to the Changed filter (the board's header chip is the other door). */}
                    {changed > 0 ? (
                        <Button variant="ghost" size="xs" type="button" data-action="show-changed" onClick={() => { bring(); onFilter?.('changed'); }} className="ml-auto hover:text-[var(--fg-1)]">{changed} changed in this workspace ▸</Button>
                    ) : null}
                </footer>
            ) : null}
        </section>
    );
}
