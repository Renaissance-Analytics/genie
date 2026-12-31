import { Button, Icon } from '@particle-academy/react-fancy';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { AtWork } from '../../core/at-work.js';
import { clearCell, LAYOUTS, PANEL_KINDS, placePanel, removeTab, renameTab, setLayout, type LayoutId, type Panel, type PanelKind, type TabsState, type WorkspaceTab } from '../../core/workspace-tabs.js';
import { HostChoice, isNo } from './HostChoice.js';

/**
 * A TAB YOU DESIGNED (Tynn story #282): its grid, a cell per panel. The owner, 2026-10-17: "New tabs open to a panel
 * designer that lets me choose my grid layout and add panels to the grid. Panels can be any kind of content from
 * terminals, file browser, genie site, artboards, and dashboard widgets."
 *
 * The designer is ON the tab, not a separate mode: the grid picker, rename and remove sit in its bar, an empty cell
 * offers every panel kind, and a placed panel can be cleared — so a tab is built where it is used. What a panel SHOWS
 * comes from the workspace (`renderPanel`): the terminals, the file panel, a site, the ArtBoard, the agents board.
 */

/** A layout's named areas in cell order (`"a b" "a c"` → a, b, c); none for a plain grid. */
function areaNames(areas: string | undefined): string[] {
    return areas ? [...new Set(areas.match(/[a-z]/g) ?? [])] : [];
}

const KIND_LABEL: Record<PanelKind, string> = { terminal: 'Terminals', files: 'Files', site: 'Genie site', artboard: 'Artboard', widget: 'Agents board' };
const KIND_ICON: Record<PanelKind, string> = { terminal: 'square-terminal', files: 'folder-tree', site: 'globe', artboard: 'layout-list', widget: 'layout-list' };

export interface DesignedTabProps {
    readonly tab: WorkspaceTab;
    /** All of them, as the host has them: each change is saved whole. */
    readonly tabs: TabsState;
    readonly renderPanel: (panel: Panel) => ReactNode;
    /** What a panel's head says instead of its kind and what it shows: a terminal's name is not its id (Tynn #1723). */
    readonly nameOf?: ((panel: Panel) => { readonly name: string; readonly title: string } | null) | undefined;
    /** Which piece of work a change is, here and in every other window. */
    readonly press: AtWork;
    /** Saves them; its answer is shown in the bar. `removed`: this tab is not among them. */
    readonly onSave: (tabs: TabsState, removed: boolean) => unknown;
    /** It may only look (Tynn #1265): the tab as it is, with nothing to design. */
    readonly looking?: boolean | undefined;
}

export function DesignedTab({ tab, tabs, renderPanel, nameOf, press, onSave, looking = false }: DesignedTabProps) {
    const layout = LAYOUTS.find((l) => l.id === tab.layout) ?? LAYOUTS[0]!;
    const [naming, setNaming] = useState<string | null>(null);
    /** What came of a change: a panel that did not fit. */
    const [notice, setNotice] = useState<string | null>(null);
    const shown = useRef(tab.id), then = useRef<((saved: boolean) => void) | null>(null), refused = useRef<string | null>(null);
    shown.current = tab.id;
    useEffect(() => { setNaming(null); setNotice(null); }, [tab.id]);
    /** One change at a time (Tynn #1285): the next one is made from what was saved, never from tabs that are on their way. */
    const save = async (next: TabsState): Promise<unknown> => {
        const of = tab.id, after = then.current;
        let saved = false;
        try { const answer = await onSave(next, !next.tabs.some((t) => t.id === of)); saved = !isNo(answer); return answer; } finally { if (shown.current === of) after?.(saved); }
    };
    const areas = areaNames(layout.areas);
    return (
        <HostChoice {...press} during="design" value={tabs} run={(next) => save(next)} open>{({ change, busy, says }) => {
        const ask = (next: TabsState, after: (saved: boolean) => void = () => {}): void => { setNotice(null); then.current = after; change(next); };
        const onLayout = (to: LayoutId): void => {
            const { state, dropped } = setLayout(tabs, tab.id, to), one = dropped.length === 1;
            ask(state, (saved) => { if (saved && dropped.length > 0) setNotice(`${dropped.length} panel${one ? '' : 's'} did not fit the new grid and ${one ? 'was' : 'were'} removed`); });
        };
        // The field stays with what was typed until it is saved (Tynn #1287). One that was not is tried again by Enter alone: leaving the field does not ask it once more.
        const rename = (name: string): void => {
            if (busy) return;
            if (name.trim() === '' || name.trim() === tab.name) { setNaming(null); return; }
            ask(renameTab(tabs, tab.id, name), (saved) => { refused.current = saved ? null : name; if (saved) setNaming(null); });
        };
        return (
        <div data-designed-tab={tab.id} className="@container flex min-h-0 flex-1 flex-col">
            <div data-designer-bar="" className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-[var(--border-1)] bg-[var(--bg-1)] px-3 py-1 text-[12px]">
                {looking ? <span title={tab.name} className="min-w-0 truncate font-medium">{tab.name}</span> : naming === null ? (
                    <Button variant="ghost" size="xs" iconTrailing="pencil" type="button" data-action="rename-tab" title={`${tab.name}. Click to rename this tab`} disabled={busy} onClick={() => { refused.current = null; setNaming(tab.name); }} labelClassName="min-w-0 truncate" className="min-w-0 max-w-full font-medium">{tab.name}</Button>
                ) : (
                    <input
                        autoFocus
                        data-tab-name=""
                        value={naming}
                        onChange={(e) => setNaming(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') rename(naming); if (e.key === 'Escape') setNaming(null); }}
                        aria-busy={busy || undefined}
                        onBlur={() => { if (naming !== refused.current) rename(naming); }}
                        className="min-w-0 max-w-full rounded border border-[var(--border-1)] bg-transparent px-1.5 py-0.5"
                    />
                )}
                {looking ? null : <><span className="text-[var(--fg-4)]">·</span>
                <span className="text-[var(--fg-3)]">Layout</span>
                <div className="flex items-center gap-0.5">
                    {LAYOUTS.map((l) => (
                        <Button variant="ghost" size="xs" labelClassName="contents"
                            key={l.id}
                            type="button"
                            data-layout-option={l.id}
                            {...(l.id === tab.layout ? { 'data-current': 'true' } : {})}
                            aria-pressed={l.id === tab.layout}
                            aria-label={l.label}
                            title={l.label}
                            disabled={busy}
                            onClick={() => onLayout(l.id)}
                            className={`h-5 w-7 rounded-sm border p-px ${l.id === tab.layout ? 'border-[var(--fg-2)] bg-[var(--bg-3)]' : 'border-[var(--border-2)] hover:bg-[var(--bg-2)]'}`}
                        >
                            {/* The drawing is a grid of its own: as the button's, its cells had no size (Tynn #1706). */}
                            <span className="grid h-full w-full gap-px" style={{ gridTemplateColumns: l.columns, gridTemplateRows: l.rows, ...(l.areas ? { gridTemplateAreas: l.areas } : {}) }}>
                                {Array.from({ length: l.cells }, (_, i) => (
                                    <span key={i} className={`rounded-[1px] ${l.id === tab.layout ? 'bg-[var(--fg-1)]' : 'bg-[var(--fg-4)]/60'}`} style={l.areas ? { gridArea: areaNames(l.areas)[i] } : undefined} />
                                ))}
                            </span>
                        </Button>
                    ))}
                </div>
                {says}
                {notice ? <span data-designer-notice="" className="text-[var(--warning)]">{notice}</span> : null}
                <Button variant="ghost" size="xs" type="button" data-action="remove-tab" disabled={busy} onClick={() => ask(removeTab(tabs, tab.id))} title="Remove this tab (its panels go with it; nothing they show is touched)" className="ml-auto rounded-md px-2 py-0.5 text-[var(--fg-3)] hover:bg-[var(--bg-2)]">Remove tab</Button></>}
            </div>
            <div
                data-layout={tab.layout}
                // Where two panels have no room beside each other they stand one below the other, each as tall as is of use, and the tab scrolls (Tynn #1676).
                className="grid min-h-0 flex-1 gap-px bg-[var(--border-1)] [grid-template-areas:var(--tab-areas)] [grid-template-columns:var(--tab-columns)] [grid-template-rows:var(--tab-rows)] @max-[560px]:auto-rows-[minmax(20rem,1fr)] @max-[560px]:overflow-y-auto @max-[560px]:[grid-template-areas:none] @max-[560px]:[grid-template-columns:minmax(0,1fr)] @max-[560px]:[grid-template-rows:none]"
                style={{ '--tab-columns': layout.columns, '--tab-rows': layout.rows, '--tab-areas': layout.areas ?? 'none' } as CSSProperties}
            >
                {tab.cells.map((cell, i) => {
                    const area = areas[i];
                    const plain = cell === null ? '' : `${KIND_LABEL[cell.kind]}${cell.ref ? ` · ${cell.ref}` : ''}`;
                    const head = (cell === null ? null : nameOf?.(cell)) ?? { name: plain, title: plain };
                    return (
                        <div key={i} data-cell={i} className="flex min-h-0 min-w-0 flex-col bg-[var(--bg-0)] [grid-area:var(--cell-area,auto)] @max-[560px]:[grid-area:auto]" style={area ? { '--cell-area': area } as CSSProperties : undefined}>
                            {cell === null ? (
                                <div data-empty-cell="" className="flex flex-1 flex-col items-center justify-center gap-2 p-4 text-[12px] text-[var(--fg-3)]">
                                    {looking ? <span>Empty</span> : <><span>Add a panel</span>
                                    <div className="flex flex-wrap justify-center gap-1.5">
                                        {PANEL_KINDS.map((k) => (
                                            <Button size="xs" labelClassName="contents" key={k} type="button" data-add-panel={k} disabled={busy} onClick={() => ask(placePanel(tabs, tab.id, i, { kind: k, ref: null }))} className="flex items-center gap-1.5 rounded-md border border-[var(--border-1)] px-2 py-1 hover:bg-[var(--bg-2)]">
                                                <Icon name={KIND_ICON[k]} size="xs" />
                                                {KIND_LABEL[k]}
                                            </Button>
                                        ))}
                                    </div></>}
                                </div>
                            ) : (
                                <>
                                    <div className="flex h-7 shrink-0 items-center gap-1.5 border-b border-[var(--border-1)] bg-[var(--bg-1)] px-2 text-[11px] text-[var(--fg-3)]">
                                        <Icon name={KIND_ICON[cell.kind]} size="xs" />
                                        <span data-panel-name="" title={head.title} className="min-w-0 truncate">{head.name}</span>
                                        {looking ? null : <Button variant="ghost" size="xs" type="button" data-action="clear-cell" aria-label="Remove this panel" title="Remove this panel" disabled={busy} onClick={() => ask(clearCell(tabs, tab.id, i))} className="ml-auto shrink-0 rounded px-1 hover:bg-[var(--bg-2)]">✕</Button>}
                                    </div>
                                    <div data-panel={cell.kind} className="flex min-h-0 flex-1 flex-col overflow-auto">{renderPanel(cell)}</div>
                                </>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
        );
        }}</HostChoice>
    );
}
