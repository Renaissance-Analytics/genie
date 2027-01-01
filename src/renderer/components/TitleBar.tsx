import { HostButton } from './HostButton.js';
import { LESS } from './title-less.js';
import { browserPlatformHints, Button, detectPlatform, Icon, modifierKeyLabel, Popover, Tooltip, type FancyPlatform } from '@particle-academy/react-fancy';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { FEATURE_ICONS } from '../../core/rail-view.js';
import { ALL_FITS, FLOWS_AWAY, FLOWS_LEAST, OUTSIDE_LEAST, TIGHTER, TITLE_GAP, titleFit, type TitleFit } from '../../core/title-fit.js';
import { TITLE_BAR_HEIGHT } from '../../core/window.js';
import type { GAppListing } from '../../core/gapps.js';
import { GAppStoreFlyout, type GAppStoreActions } from './GAppStore.js';
import type { UpdateChip } from '../../core/update-chip.js';
import { GenieLogo } from './GenieLogo.js';
import { ConnectMenu } from './ConnectMenu.js';
import { CONNECT_LABEL } from '../../core/connect-machine.js';
import type { TynnWorkstationList, TynnWorkstationRow } from '../relay-transport.js';
import type { ConnectProgress } from '../../core/connect-machine.js';
import { DEFAULT_HOTKEYS, hotkeyLabel } from '../../core/hotkeys.js';
import { WorkspaceSwatch, wsStyle } from '../workspace-colors.js';
import type { DndHeaderView } from '../../core/dnd-header.js';
import { FlowPills, type FlowPillsProps } from './FlowPills.js';
import { RateLimitPills, type RateLimitPillsProps } from './Dashboard.js';
import { AgentMailButton, type AskAgentMail } from './AgentMailButton.js';
import { HostUpdateMenu, type HostUpdateControl } from './HostUpdatePrompt.js';
import type { OutsideExchange } from '../../core/outside-comms.js';

/**
 * THE TITLE BAR — 36px while all of it fits on one row, and the only chrome that is on every surface.
 *
 * Left to right: the brand mark, `Genie`, the Command Window's search icon, the four feature icons and the system
 * icons, **the current route**, the running flows, and (at the right end) the update, the account pills, the workstation chip
 * and, in a window on another machine, its badge.
 *
 * In a narrow window the version goes, then the address; what still does not fit goes to a second row (Tynn #1317,
 * core/title-fit.ts), never out of the window or under its own buttons. Both rows move the window.
 *
 * ## Why the route is in the chrome
 *
 * It is load-bearing, not decoration. All view state lives in the URL so that refresh, back
 * and deep links work — and so **an agent can hand a human a link to the exact place it needs
 * them**. `genie://agent/kai?tab=stream&at=ev_8831` only works as a handoff if the human can
 * see where they landed.
 *
 * ## ⌘K is an accelerator and never the only route
 *
 * The previous attempt deleted the navigation rail and called the palette its replacement. A
 * palette helps you find a surface you already know exists; it cannot be how someone reaches
 * the default screen for the first time. The mark on the left is a labelled route home, and
 * the rail beside it carries the rest.
 */

import { remoteBadge } from '../../core/remote-protocol.js';

export interface TitleBarProps {
    /** The current route, shown verbatim. */
    route: string;
    /**
     * The workstation, or `null` until it is known.
     *
     * Nullable because the alternative was a `healthy: false` default, and that paints a red
     * fault light on boot about a machine nobody has checked. Absent is the only honest
     * rendering of "we have not looked" — including absent of a grey dot, which still asserts
     * a reading.
     */
    workstation: { name: string; healthy: boolean } | null;
    /** Driving another machine (§6.8): the loud badge, who holds the baton, the lock. Absent on the local machine. */
    remote?: RemoteBadge | null | undefined;
    onNavigate: (route: string) => void;
    onOpenPalette: () => void;
    /** The width the native window buttons take at the right, measured (core/window.ts `controlsInset`); 0 = none. */
    controlsInset?: number | undefined;
    /** The update, from `available` on (core/update-chip.ts); absent = nothing to act on. */
    update?: UpdateChip | null | undefined;
    /** The running version (Tynn #763; Genie 1's wordmark label), shown until there is an update to act on; `null` = not known yet. */
    version?: string | null | undefined;
    /** Opens the update window (what is in it, and its next step). */
    onOpenUpdate?: (() => void) | undefined;
    /**
     * Opens What's New (Tynn #1075): "Genie" and the build number become their own button for it, and the logo alone goes
     * to the Dashboard. Absent = the mark is one button to the Dashboard, as before. A workspace-share window never has it.
     */
    onOpenWhatsNew?: (() => unknown) | undefined;
    /**
     * The platform, for the palette's key hint. Injected so a test can render both branches on
     * one machine; resolved from the browser after mount when it is not.
     */
    platform?: FancyPlatform | undefined;
    /** The Command Window's key as set (core/hotkeys.ts); absent = Genie's default. A disabled one is absent too. */
    paletteKey?: string | undefined;
    /**
     * THE AGENTINBOX, among the header's system icons (beta.33 item 19; the owner: "accessible from the header system icons
     * just like it was in genie 1"): `unread` is the person's unread mail, drawn as a count on the icon; `null` = not read
     * yet (no count, never a 0). Absent = this window has no AgentInbox to open.
     */
    inbox?: { unread: number | null; open: boolean; onToggle: () => void } | undefined;
    /**
     * OUTSIDE COMMUNICATIONS GOING ON (Tynn #1111): agents on other workstations writing to agents here, newest last — the
     * exchanges still live (core/outside-comms.ts `liveExchanges`). Drawn on the right, the host's side, beside the machine
     * name; `onOpen` opens the inbox where the messages are. Absent or empty = nothing drawn.
     */
    outside?: { exchanges: readonly OutsideExchange[]; onOpen?: (() => void) | undefined } | undefined;
    /**
     * The workspace on screen (genie#1300): its name with its colour, and the bar's lower edge in that colour, so which
     * workspace you are in is never in doubt. Absent = not in a workspace; `color: null` = none known yet (named, no swatch).
     */
    workspace?: { name: string; color: string | null } | null | undefined;
    /**
     * CONNECT TO ANOTHER MACHINE, among the header's system icons (genie#1278 C1; Genie 1's `HostsButton`,
     * v0.7.0-beta.342 renderer/pages/master.tsx:4803). It opens a menu of your Tynn workstations, each with Open and its
     * progress, a share-link button and the way to Settings → Remote access. Absent = this window cannot connect (it
     * shows another machine, or this machine is a host).
     */
    /**
     * THE GAPP STORE (GApps D5, Tynn #468): the GApps icon opens its flyout here, over the window, rather than routing to
     * genie://gapps, which no surface serves. `apps: null` = still loading. Absent = this window has no store, and the
     * icon routes as before.
     */
    gapps?: { apps: readonly GAppListing[] | null; actions?: GAppStoreActions | undefined } | undefined;
    /**
     * A WORKSPACE-SHARE WINDOW (Tynn #690): the workspace's page this window is scoped to. Set, the bar shows none of the
     * workstation — no Dashboard on the mark (it lands here instead), no feature icons, no Command Window, no workstation
     * chip. What the window shows is the host's welcome (core/workspace-window.ts); absent = a workstation window.
     */
    scopedHome?: string | undefined;
    /** Share this workstation through Tynn (Tynn #587), the host's when driving one. Absent for a guest. */
    share?: { readonly onShare: () => void } | undefined;
    /**
     * DO NOT DISTURB, among the header's system icons (Tynn #655; the owner: "that should be a toggle in the app header,
     * not buried in settings"). One click turns it on or off; on, it is a filled warning-coloured bell-off, pressed, in
     * every window. `view` is core/dnd-header.ts's reading of the host's settings; absent = not known yet (no control).
     */
    dnd?: { view: DndHeaderView; onToggle: () => unknown } | undefined;
    /**
     * THE RUNNING FLOWS (Tynn #707): a pill each, after the feature icons. A workspace-share window sets `workspaceId`, and
     * only that workspace's flows show. Absent = no pills.
     */
    flows?: FlowPillsProps | undefined;
    /**
     * THE ACCOUNT PILLS (Tynn #949; the owner: "the account pills are supposed to be in the genie header, not the dashboard
     * header"): a pill per provider (its account, usage and reset, and the popover with Use another account), at the right
     * beside the workstation name, so they are on every view. A workspace-share window has none. Absent = no pills.
     */
    accountPills?: RateLimitPillsProps | undefined;
    connect?: {
        workstations: TynnWorkstationList | null;
        onOpenWorkstation?: ((workstation: TynnWorkstationRow) => void | Promise<unknown>) | undefined;
        onOpenLink?: (() => void) | undefined;
        /** Read Tynn's list again — every time the menu opens (M0 finding 1) — and where that read stands. */
        onRefresh?: (() => void) | undefined;
        refresh?: ConnectProgress | undefined;
        /** Ask again without a word, while a share link's machine is on the list (Tynn #1299). */
        onRecheck?: (() => void) | undefined;
        /** The host and PIN form, your machines and the ones remembered, in a dialog of their own (Tynn #640). */
        onOpenOther?: (() => void) | undefined;
    } | undefined;
}

/**
 * The badge's reading, and Take control (Tynn #529): offered whenever this window does not drive and the host is not
 * locked, naming who it takes control from. `lostTo`: who took control from this window.
 */
export interface RemoteBadge {
    readonly host: string;
    readonly driver: string | null;
    readonly driving: boolean;
    readonly locked: boolean;
    readonly lostTo?: string | null | undefined;
    /** The person at the host set this window to watch only (Tynn #732): said, and Take control is not offered. */
    readonly viewOnly?: boolean | undefined;
    /** The link itself only reads (Tynn #1265). */
    readonly readonly?: boolean | undefined;
    readonly onTakeControl?: (() => void) | undefined;
    /** Which of this computer's agents may message the visited machine (Tynn #1268). Absent = no button; `null`: it cannot be asked yet, and the button stands from the first moment. */
    readonly agentMail?: AskAgentMail | null | undefined;
    /** End this window's link to the host (Tynn #640: it used to be on Settings → Remote access). Absent = no button. */
    readonly onDisconnect?: (() => void) | undefined;
    /** The host's menu (Tynn #1108): its version and Update host at any time. Given to the host's OWNER only; absent = no menu. */
    readonly update?: HostUpdateControl | undefined;
}

/**
 * A menu opens under the mouse that pressed its button, where that button's own tooltip already is: while it is open the
 * bubble is not drawn (Tynn #1305). The button itself stays as it is, so nothing is mounted again under the mouse.
 */
const tipBeside = (open: boolean): string => (open ? 'hidden' : '');

/** Out of the row, of sight, of a click and of a screen reader, and still as wide as it is, so that it can come back. */
const AWAY = 'pointer-events-none invisible absolute left-0 top-0';

/** The right end in its own words, or with less of them (core/title-fit.ts `TIGHTER`): the first that has room. Its names are cut before. */
function tighten(end: HTMLElement): void {
    // What has no room spills to the left where a row is counted from its right end, and `scrollWidth` says nothing of that. What is
    // not drawn has its place at 0 and spills nowhere.
    const before = (el: Element): boolean => {
        const first = [...el.children].map((child) => child.getBoundingClientRect()).find((at) => at.width > 0);
        return first !== undefined && first.left < el.getBoundingClientRect().left + (Number.parseFloat(getComputedStyle(el).paddingLeft) || 0) - 1;
    };
    const over = (el: Element): boolean => el.scrollWidth > el.clientWidth + 1 || before(el);
    for (let n = 0; n <= TIGHTER.length; n += 1) {
        end.setAttribute('data-tight', TIGHTER.slice(0, n).join(' '));
        if (![end, ...end.querySelectorAll('[data-title-fits]')].some(over)) return;
    }
}

/** What of the bar is drawn on which row, from the widths its parts have in this window (core/title-fit.ts). */
function useTitleFit(controls: number, away: boolean): [RefObject<HTMLDivElement | null>, TitleFit] {
    const bar = useRef<HTMLDivElement | null>(null);
    const [fit, setFit] = useState<TitleFit>(ALL_FITS);
    const read = useRef<() => void>(() => {});
    read.current = () => {
        const el = bar.current;
        if (!el) return;
        const wide = (part: string): number => Math.ceil(el.querySelector(`[${part}]`)?.getBoundingClientRect().width ?? 0);
        // As wide as its words are, also while it is cut; a browser says it rounded.
        const whole = (part: string): number => {
            const at = el.querySelector(`[${part}]`), cut = at?.querySelector('.truncate');
            return at && at.scrollWidth > 0 ? at.scrollWidth + (cut ? cut.scrollWidth - cut.clientWidth : 0) + 1 : 0;
        };
        // The mark stands in a button with room of its own at both sides.
        const button = el.querySelector('[data-title-mark]')?.closest('button'), its = button ? getComputedStyle(button) : null;
        const beside = its ? [its.paddingLeft, its.paddingRight, its.borderLeftWidth, its.borderRightWidth].reduce((sum, w) => sum + (parseFloat(w) || 0), 0) : 0;
        const and = (width: number, more: number): number => (width > 0 ? width + more : 0);
        const route = el.querySelector('[data-route]'), end = el.querySelector<HTMLElement>('[data-title-end]');
        if (end) tighten(end);
        const next = titleFit({
            bar: Math.floor(el.getBoundingClientRect().width), controls, mark: Math.ceil(wide('data-title-mark') + beside), icons: wide('data-title-icons'),
            // With the room inside its button and the gap beside it; the version with the gap before it.
            word: and(whole('data-title-word'), 14), version: and(whole('data-running-version') || whole('data-version-room'), 8), flows: wide('data-flow-pills'), address: whole('data-route'),
            // Where it stands with what is free beside it; out of the row it has the gap to gain as well.
            room: route?.classList.contains('invisible') ? wide('data-title-spacer') - TITLE_GAP : wide('data-route') + wide('data-title-spacer'), end: (end?.childElementCount ?? 0) > 0, away,
        });
        setFit((now) => (now.second === next.second && now.word === next.word && now.version === next.version && now.address === next.address && now.place === next.place && now.badge === next.badge && now.away?.name === next.away?.name && now.away?.flows === next.away?.flows ? now : next));
        // What fills the window begins under the bar (core/preview-full.ts): its drag area would take their clicks.
        document.documentElement.style.setProperty('--title-bar-height', `${el.getBoundingClientRect().height}px`);
    };
    // Before it is painted, at every draw: a name, a badge or a flow may be new.
    useLayoutEffect(() => { read.current(); });
    useLayoutEffect(() => {
        const el = bar.current;
        const gone = () => { document.documentElement.style.removeProperty('--title-bar-height'); };
        if (!el || typeof ResizeObserver === 'undefined') return gone;
        const observer = new ResizeObserver(() => read.current());
        observer.observe(el);
        // The right end's own parts change without the bar being drawn again (a limit read, a menu's words).
        const end = el.querySelector('[data-title-end]');
        if (end) observer.observe(end);
        return () => { observer.disconnect(); gone(); };
    }, []);
    return [bar, fit];
}

/**
 * INCOMING FROM OUTSIDE (Tynn #1111; the owner, 2026-11-25: "a visual display in the genie header during the exchange
 * on the right side … host related data like machine name, and incoming activity"): while an exchange goes on, who
 * wrote from which workstation, to whom here, and how many more. A click opens the inbox. no-drag: a click is ours. It
 * has a widest, and it alone gives way in its row: down to what is left of it without the sender's name, which is cut first.
 * It gives way so much sooner that not even a part of a pixel is left for the others: that alone made an ellipsis of the end of a name.
 * So the workstation's name stays as it is, however long the names are (Tynn #1643).
 *
 * In a window on another machine it comes into the room of the workspace's name, which has one width, and is its icon alone where that is
 * too little for names (Tynn #1737): so nothing moves when it comes or goes.
 */
function OutsideChip({ outside, room }: { outside: NonNullable<TitleBarProps['outside']>; /** What it has in a window on another machine. */ room?: number | undefined }) {
    const list = outside.exchanges, newest = list[list.length - 1]!, more = list.length - 1;
    const bare = room !== undefined && room < OUTSIDE_LEAST;
    return (
        <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-title-outside={list.length}
            onClick={() => outside.onOpen?.()} title={list.map((e) => `${e.from} → ${e.to}`).join('\n')} aria-label={`Messages from other workstations: ${list.length}`}
            className={`[-webkit-app-region:no-drag] items-center gap-1.5 overflow-hidden rounded-md bg-[var(--accent)]/15 py-0.5 text-[11px] text-[var(--accent)] hover:bg-[var(--accent)]/25 ${room === undefined ? 'max-w-[340px] shrink-[9999999] px-2' : bare ? 'w-7 shrink-0 justify-center px-0' : 'max-w-full px-2'}`}
            // Its least width is all but the sender's name: that column alone has none.
            style={bare ? { display: 'flex' } : { display: 'grid', minWidth: room === undefined ? 'min-content' : 0, gridTemplateColumns: 'max-content minmax(0, max-content) max-content max-content', gridAutoColumns: 'max-content', gridAutoFlow: 'column' }}>
            <Icon name="radio-tower" size="xs" className="shrink-0 animate-pulse" />
            {bare ? null : <>
                <span data-title-outside-from="" className={`col-start-2 min-w-0 truncate font-mono ${LESS.words}`}>{newest.from}</span>
                <Icon name="arrow-right" size="xs" className="col-start-3 shrink-0" />
                <span data-title-outside-to="" className={`col-start-4 shrink-0 truncate font-medium ${room === undefined ? 'max-w-[110px]' : 'max-w-[72px]'}`}>{newest.to}</span>
                {more > 0 ? <span data-title-outside-more={more} className="col-start-5 shrink-0 rounded-full bg-[var(--accent)]/20 px-1.5">{`+${more}`}</span> : null}
            </>}
        </Button>
    );
}

/** Here the second row begins. */
const TitleBreak = () => <span aria-hidden="true" data-title-break="" className="h-0 basis-full" />;

export function TitleBar(props: TitleBarProps) {
    // A workspace window (Tynn #690) carries none of the workstation's controls, whatever it was handed.
    const scopedHome = props.scopedHome;
    const { route, workstation, remote, onNavigate, onOpenPalette, platform, controlsInset = 0, onOpenUpdate, paletteKey, workspace, flows } = props;
    const { update, version, inbox, connect, gapps, share, dnd, accountPills, onOpenWhatsNew } = scopedHome ? { update: null, version: null, inbox: undefined, connect: undefined, gapps: undefined, share: undefined, dnd: undefined, accountPills: undefined, onOpenWhatsNew: undefined } : props;
    const [storeOpen, setStoreOpen] = useState(false);
    // The write is in flight until the host's next snapshot redraws the state: the button shows it is working meanwhile.
    const [dndPending, setDndPending] = useState(false);
    const dndOn = dnd?.view.on;
    useEffect(() => { setDndPending(false); }, [dndOn]);
    const toggleDnd = (): void => {
        if (!dnd) return;
        setDndPending(true);
        void Promise.resolve(dnd.onToggle()).catch(() => undefined).finally(() => setDndPending(false));
    };
    /**
     * The modifier label, from the KIT rather than from our own copy.
     *
     * I had written `modifierLabel`/`paletteHint` here first. react-fancy 5.35.0 shipped
     * `detectPlatform` / `modifierKeyLabel` with the same argument-taking shape and two
     * refinements mine did not have, so ours is deleted — never hand-roll what Fancy provides:
     *
     *  - **`generic` is the fallback**, and that is load-bearing. Submit accepts
     *    `metaKey || ctrlKey`, so `Ctrl` is a TRUE label on an Apple keyboard while `⌘` is
     *    false everywhere else. An unresolved platform gets the label that is pressable on all
     *    of them, not the prettier one.
     *  - **`detectPlatform` refuses to let free text overturn an enumerated answer.** When
     *    `userAgentData.platform` answers, it is final — because our OWN Electron user agent
     *    contains `AppleWebKit` on Linux, and a substring sweep would call that Apple. Mine
     *    read `navigator.platform` alone and would have been wrong there.
     *
     * Resolved AFTER mount, never during render: reading `navigator` while rendering turns a
     * wrong label into a hydration mismatch, which is a worse bug wearing a fix's clothes.
     * First paint says `Ctrl`; an Apple machine swaps on the next tick.
     */
    const [resolved, setResolved] = useState<FancyPlatform>('generic');
    const [connectOpen, setConnectOpen] = useState(false);
    // The host's menu on the REMOTE badge (Tynn #1108).
    const [hostMenuOpen, setHostMenuOpen] = useState(false);
    useEffect(() => {
        if (platform === undefined) setResolved(detectPlatform(browserPlatformHints()));
    }, [platform]);

    const [bar, fit] = useTitleFit(controlsInset, Boolean(remote));
    const far = remote ? fit.away ?? { name: 2 * OUTSIDE_LEAST, flows: FLOWS_AWAY } : null;
    const outside = props.outside && props.outside.exchanges.length > 0 && !scopedHome ? props.outside : null;
    /** A window on another machine with no room for it in the bar says it at the AgentInbox, which is where it leads. */
    const atInbox = outside !== null && far !== null && far.name === 0 ? `Messages from other workstations: ${outside.exchanges.length}` : null;
    /** What this window may do there where there is no control to take (`null`: there is), and who has it. */
    const fixed = !remote ? null : remote.readonly ? 'read only' : remote.viewOnly ? 'view only' : remote.locked ? 'changes blocked' : remote.driving ? 'you are driving' : null;
    const says = !remote ? '' : remote.lostTo && remote.lostTo === remote.driver ? `${remote.lostTo} took control` : remote.driver ? `${remote.driver} is driving` : 'nobody is driving';
    /** The button says it too: its words stand in the bar only where there is room. */
    const takes = remote?.driver ? `Take control from ${remote.driver}` : 'Take control: nobody is driving';
    // The running version until there is an update to act on; then the button at the right says what comes next. Its room stays, so nothing beside it moves.
    // That of another machine is known a moment later than its bar is drawn: one width, in px.
    const noVersion = !version || Boolean(update);
    const versionShown = !version && (!remote || scopedHome) ? null : <span {...(noVersion ? { 'data-version-room': '', 'aria-hidden': true } : { 'data-running-version': version })} className={`whitespace-nowrap font-mono text-[10px] text-[var(--fg-4)] ${remote ? 'inline-block w-[84px]' : ''} ${fit.version ? (noVersion ? 'invisible' : '') : AWAY}`}>{version ? `${update ? '' : 'v'}${version}` : ''}</span>;
    /** The room of an icon that this window does not have, or does not know yet (Tynn #1737): those beside it stand where they will stand. */
    const noIcon = scopedHome ? null : <span aria-hidden="true" data-icon-room="" className="size-6 shrink-0" />;
    const modifier = modifierKeyLabel(platform ?? resolved);
    // The key that ACTUALLY opens it (Tynn #759): Genie's default reads as before; a remapped one by its own name.
    const hint = paletteKey === undefined || paletteKey === DEFAULT_HOTKEYS.commandWindow
        ? (modifier === 'Ctrl' ? 'Ctrl K' : `${modifier}K`)
        : hotkeyLabel(paletteKey, (platform ?? resolved) === 'apple' ? 'darwin' : 'generic');

    const named = workspace ? (
        <span data-title-workspace={workspace.name} title={workspace.name} className="flex min-w-0 items-center gap-1.5 text-[12px] font-medium text-[var(--fg-2)]">
            <WorkspaceSwatch color={workspace.color} />
            <span className="truncate">{workspace.name}</span>
        </span>
    ) : null;
    /* It takes the room that is left, up to its own length, so it never makes a second row. */
    const where = (
        <span data-route className={`min-w-0 truncate font-mono text-[11px] text-[var(--fg-4)] ${fit.address ? 'w-0 max-w-max grow-[9999]' : AWAY}`}>
            {route}
        </span>
    );

    return (
        <div
            ref={bar}
            data-title-bar
            {...(fit.second ? { 'data-title-second': fit.second } : {})}
            // The bar is the window's drag region (the OS title bar is hidden); every control inside
            // opts out below. The right padding is the width of the native window buttons the overlay
            // draws there on Windows/Linux — zero where there is no overlay.
            className={`relative flex min-h-9 shrink-0 items-center border-b border-[var(--border-1)] bg-[var(--bg-1)] px-2.5 [-webkit-app-region:drag] ${far && far.name === 0 && far.flows < FLOWS_LEAST ? 'gap-x-1' : 'gap-x-3'} ${fit.second ? 'flex-wrap' : ''}`}
            // The measured space the native buttons take, plus the bar's own padding: nothing sits under them. They are as tall
            // as the first row; a second one has the whole width.
            data-controls-inset={controlsInset}
            style={{ paddingRight: fit.second ? '10px' : `calc(${controlsInset}px + 10px)` }}
        >
            {onOpenWhatsNew || remote && !scopedHome ? (
                <>
                    {/* The mark is a button, not an ornament: clicking it lands on the Dashboard. */}
                    <Button variant="ghost" size="xs" labelClassName="contents"
                        type="button"
                        data-nav="genie://dashboard"
                        aria-label="Genie — Dashboard"
                        onClick={() => onNavigate('genie://dashboard')}
                        className="[-webkit-app-region:no-drag] flex shrink-0 items-center"
                    >
                        <span data-title-mark="" className="flex shrink-0"><GenieLogo /></span>
                    </Button>
                    {/*
                      * "GENIE" AND THE BUILD NUMBER OPEN WHAT'S NEW (Tynn #1075): the latest update's details, the window Help →
                      * What's new opens. It looks clickable — a pointer, and a hover that lights it — and it is out of the drag
                      * region, or the OS takes the click as the start of a window drag.
                      */}
                    {!onOpenWhatsNew ? (
                        // Looking only: the same words at the same place, and no button (Tynn #1737).
                        <span className={`-ml-1.5 flex shrink-0 items-baseline gap-2 px-1 py-0.5 ${fit.word ? '' : AWAY}`}>
                            <span data-title-word="" className={`text-[13px] font-semibold ${fit.word ? '' : AWAY}`}>Genie</span>
                            {versionShown}
                        </span>
                    ) : <Tooltip content="What’s new" placement="bottom">
                        <HostButton action="whats-new.open" variant="ghost" size="xs" labelClassName="contents"
                            type="button"
                            data-action="whats-new"
                            aria-label={version ? `What’s new in Genie ${version}` : 'What’s new in Genie'}
                            run={onOpenWhatsNew}
                            className={`[-webkit-app-region:no-drag] -ml-1.5 flex shrink-0 cursor-pointer items-baseline gap-2 rounded-md px-1 py-0.5 hover:bg-[var(--bg-2)] hover:text-[var(--fg-1)] hover:underline hover:decoration-[var(--fg-4)] hover:underline-offset-4 ${fit.word ? '' : AWAY}`}
                        >
                            <span data-title-word="" className={`text-[13px] font-semibold ${fit.word ? '' : AWAY}`}>Genie</span>
                            {versionShown}
                        </HostButton>
                    </Tooltip>}
                </>
            ) : (
                /* The mark is a button, not an ornament: clicking it lands on the Dashboard (or this workspace's page). */
                <Button variant="ghost" size="xs" labelClassName="contents"
                    type="button"
                    data-nav={scopedHome ?? 'genie://dashboard'}
                    aria-label={scopedHome ? 'Genie — this workspace' : 'Genie — Dashboard'}
                    onClick={() => onNavigate(scopedHome ?? 'genie://dashboard')}
                    className="[-webkit-app-region:no-drag] flex shrink-0 items-center gap-2"
                >
                    <span data-title-mark="" className="flex shrink-0"><GenieLogo /></span>
                    <span data-title-word="" className={`text-[13px] font-semibold ${fit.word ? '' : AWAY}`}>Genie</span>
                    {versionShown}
                </Button>
            )}

            {/*
             * The four feature icons — GApps, Knowledge Graph, Flows, Genie OSA.
             *
             * The owner's decision, and the one thing the design board does not carry because
             * it predates it. Every one has an `aria-label` AND a tooltip from the same
             * string: four unexplained glyphs in the chrome is how a finished feature ships
             * and nobody ever finds it, which is exactly what happened to the Conversation UI.
             */}
            {/* With a second row the first is as tall as the window’s own buttons, so nothing of the second lies under them. */}
            <div data-title-icons="" className="flex h-[35px] shrink-0 items-center gap-0.5" style={fit.second ? { minHeight: `${TITLE_BAR_HEIGHT}px` } : undefined}>
                {/*
                 * THE COMMAND WINDOW, as a small search icon immediately left of GApps (the owner, beta.65: "get rid of the
                 * search box and just have a small icon button left of the Gapps menu"). A button rather than an input: the
                 * real palette is Fancy's `Command`, which owns its own input. Its name carries the key this reader actually
                 * has (`⌘K` only on Apple); Ctrl/Cmd+K itself is App's own keydown listener and needs no button.
                 */}
                {scopedHome ? null : (
                    <Tooltip content={`Search, jump, run · ${hint}`} placement="bottom">
                        <Button variant="ghost" size="xs" labelClassName="contents"
                            type="button"
                            data-palette
                            data-palette-hint={hint}
                            aria-label={`Search, jump, run (${hint})`}
                            onClick={onOpenPalette}
                            className="[-webkit-app-region:no-drag] flex size-6 items-center justify-center rounded-md text-[var(--fg-3)] hover:bg-[var(--bg-2)] hover:text-[var(--fg-1)]"
                        >
                            <Icon name="search" size="sm" />
                        </Button>
                    </Tooltip>
                )}
                {scopedHome ? null : FEATURE_ICONS.map((f) => (
                    <Tooltip key={f.label} content={f.label} placement="bottom" className={tipBeside(f.route === 'genie://gapps' && storeOpen)}>
                        <Button variant="ghost" size="xs" labelClassName="contents"
                            type="button"
                            data-feature={f.label}
                            aria-label={f.label}
                            // GApps D5: the GApps icon opens the GApp Store flyout (when this window has one).
                            onClick={() => (f.route === 'genie://gapps' && gapps ? setStoreOpen((open) => !open) : onNavigate(f.route))}
                            {...(f.route === 'genie://gapps' && gapps ? { 'aria-pressed': storeOpen } : {})}
                            className="[-webkit-app-region:no-drag] flex size-6 items-center justify-center rounded-md text-[var(--fg-3)] hover:bg-[var(--bg-2)] hover:text-[var(--fg-1)]"
                        >
                            <Icon name={f.icon} size="sm" />
                        </Button>
                    </Tooltip>
                ))}
                {dnd ? (
                    <Tooltip content={dnd.view.tooltip} placement="bottom">
                        {/* On is unmistakable: a square filled with Fancy's amber, not a tinted glyph among grey ones. */}
                        <Button variant={dnd.view.on ? 'default' : 'ghost'} {...(dnd.view.on ? { color: 'amber' as const } : {})} size="xs" labelClassName="contents"
                            type="button"
                            data-system-icon="DoNotDisturb"
                            data-dnd={dnd.view.on ? 'on' : 'off'}
                            aria-label={dnd.view.label}
                            aria-pressed={dnd.view.on}
                            aria-busy={dndPending || undefined}
                            onClick={toggleDnd}
                            className={`[-webkit-app-region:no-drag] flex size-6 items-center justify-center rounded-md ${dnd.view.on
                                ? ''
                                : 'text-[var(--fg-3)] hover:bg-[var(--bg-2)] hover:text-[var(--fg-1)]'} ${dndPending ? 'opacity-60' : ''}`}
                        >
                            <span data-dnd-icon={dnd.view.icon} className="contents"><Icon name={dnd.view.icon} size="sm" /></span>
                        </Button>
                    </Tooltip>
                ) : noIcon}
                {inbox ? (
                    <Tooltip content={[inbox.unread ? `AgentInbox · ${inbox.unread} unread` : 'AgentInbox', ...(atInbox ? [atInbox] : [])].join(' · ')} placement="bottom" className={tipBeside(inbox.open)}>
                        <Button variant="ghost" size="xs" labelClassName="contents"
                            type="button"
                            data-system-icon="AgentInbox"
                            data-inbox-icon={inbox.open ? 'open' : 'closed'}
                            aria-label={[inbox.unread ? `AgentInbox, ${inbox.unread} unread` : 'AgentInbox', ...(atInbox ? [atInbox] : [])].join('. ')}
                            {...(atInbox ? { 'data-title-outside': outside!.exchanges.length } : {})}
                            aria-pressed={inbox.open}
                            onClick={inbox.onToggle}
                            className={`[-webkit-app-region:no-drag] relative flex size-6 items-center justify-center rounded-md hover:bg-[var(--bg-2)] hover:text-[var(--fg-1)] ${inbox.open ? 'bg-[var(--bg-2)] text-[var(--fg-1)]' : atInbox ? 'bg-[var(--accent)]/15 text-[var(--accent)]' : 'text-[var(--fg-3)]'}`}
                        >
                            {atInbox ? <Icon name="radio-tower" size="sm" className="animate-pulse" /> : <Icon name="mail" size="sm" />}
                            {inbox.unread ? (
                                <span data-inbox-badge={inbox.unread} className="absolute -right-1 -top-1 min-w-[14px] rounded-full bg-[var(--warning)] px-1 text-center font-mono text-[9px] leading-[14px] text-black">
                                    {inbox.unread > 99 ? '99+' : inbox.unread}
                                </span>
                            ) : null}
                        </Button>
                    </Tooltip>
                ) : atInbox ? <span data-title-outside={outside!.exchanges.length} role="img" aria-label={atInbox} title={atInbox} className="flex size-6 shrink-0 items-center justify-center rounded-md bg-[var(--accent)]/15 text-[var(--accent)]"><Icon name="radio-tower" size="sm" className="animate-pulse" /></span> : noIcon}
                {share ? (
                    <Tooltip content="Share this workstation" placement="bottom">
                        <Button variant="ghost" size="xs" labelClassName="contents"
                            type="button"
                            data-action="share-workstation"
                            aria-label="Share this workstation"
                            onClick={share.onShare}
                            className="[-webkit-app-region:no-drag] flex size-6 items-center justify-center rounded-md text-[var(--fg-3)] hover:bg-[var(--bg-2)] hover:text-[var(--fg-1)]"
                        >
                            <Icon name="share-2" size="sm" />
                        </Button>
                    </Tooltip>
                ) : null}
                {connect ? (
                    <Popover placement="bottom-start" open={connectOpen} onOpenChange={(open) => { setConnectOpen(open); if (open) connect.onRefresh?.(); }}>
                        {/*
                          * no-drag sits on the BUTTON, never on the Trigger (Tynn #686). From react-fancy 6.23 the Trigger renders
                          * no wrapper: it joins its className onto its child, here the Tooltip, which keeps className for its
                          * bubble. A class on the Trigger made the bubble no-drag and left the button in the drag region, so the
                          * OS took the click and the host picker never opened.
                          */}
                        <Popover.Trigger>
                            <Tooltip content={CONNECT_LABEL} placement="bottom" className={tipBeside(connectOpen)}>
                                <Button variant="ghost" size="xs" labelClassName="contents"
                                    type="button"
                                    data-system-icon="Connect"
                                    aria-label={CONNECT_LABEL}
                                    className={`[-webkit-app-region:no-drag] flex size-6 items-center justify-center rounded-md hover:bg-[var(--bg-2)] hover:text-[var(--fg-1)] ${connectOpen ? 'bg-[var(--bg-2)] text-[var(--fg-1)]' : 'text-[var(--fg-3)]'}`}
                                >
                                    <Icon name="monitor" size="sm" />
                                </Button>
                            </Tooltip>
                        </Popover.Trigger>
                        <Popover.Content className="[-webkit-app-region:no-drag]">
                            {/* Stays open while a machine opens, so its step and then "opened" or the reason with Retry show. */}
                            <ConnectMenu
                                workstations={connect.workstations}
                                onOpenWorkstation={connect.onOpenWorkstation}
                                refresh={connect.refresh}
                                onRefresh={connect.onRefresh}
                                onRecheck={connect.onRecheck}
                                onOpenLink={connect.onOpenLink ? () => { setConnectOpen(false); connect.onOpenLink?.(); } : undefined}
                                onOpenSurface={() => { setConnectOpen(false); connect.onOpenOther?.(); }}
                            />
                        </Popover.Content>
                    </Popover>
                ) : null}
            </div>
            {fit.second === 'place' ? <TitleBreak /> : null}
            {/* Where you are: the workspace, the address, the running flows; and the room that is left. */}
            <div data-title-place="" className={`flex max-w-full shrink grow basis-0 items-center gap-x-3 ${fit.second === 'place' ? 'min-h-[30px]' : 'min-h-[35px]'}`} style={{ minWidth: `${fit.place}px`, ...(fit.second === 'end' ? { marginRight: `${controlsInset}px` } : {}) }}>
            {/* On another machine the name, the address and what comes from outside share one room, by the window's width alone (Tynn #1737): the flows beside it stand still. */}
            {far ? (far.name === 0 ? null : <span data-title-name-room="" className="flex shrink-0 items-center gap-x-3" style={{ width: `${far.name}px` }}>{outside ? <OutsideChip outside={outside} room={far.name} /> : <>{named}{workspace && far.name < OUTSIDE_LEAST ? null : where}</>}</span>) : <>{named}{where}</>}

            {/*
             * THE RUNNING FLOWS sit RIGHT of the address (the owner, beta.65: "on the wrong side. these should be on the
             * right side of the view address"). Here a flow starting or ending moves nothing left of the address.
             */}
            {flows ? <FlowPills {...flows} away={far?.flows} /> : null}

            {/*
             * The spacer keeps the chips below at the right end whatever the address and the pills measure (it took the
             * old search box's `mx-auto`). It is part of the bar, so it drags the window; it shrinks before the address truncates.
             */}
            <span aria-hidden="true" data-title-spacer="" className="-ml-3 min-w-0 flex-1" />
            </div>
            {workspace?.color ? <span aria-hidden="true" data-title-edge="" style={wsStyle(workspace.color)} className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-[var(--ws)]" /> : null}
            {fit.second === 'end' ? <TitleBreak /> : null}
            {/* The right end: the machine and what goes on there. It never breaks (Tynn #1643): its names are cut, then it has fewer words. */}
            <div data-title-end="" className={`ml-auto flex min-w-0 items-center justify-end gap-x-3 ${fit.second ? 'min-h-[30px]' : ''}`} style={{ maxWidth: fit.second === 'place' ? `calc(100% - ${fit.place + TITLE_GAP + 1}px)` : '100%' }}>

            {/*
              * THE UPDATE (the owner: "in the header, not buried in the deck page"). The button opens the update window — what is
              * in the update, every version since yours, and the step that takes it (Genie 1's header control; the owner,
              * 2026-10-19). It replaced a hover popover that never showed notes for a real update.
              */}
            {update ? (
                onOpenUpdate ? (
                    <Button variant="ghost" size="xs" labelClassName="contents"
                        type="button"
                        data-update-chip={update.phase}
                        data-update-action={update.action ?? 'none'}
                        aria-label={update.label} title={update.label}
                        onClick={() => onOpenUpdate()}
                        // no-drag: in the bar's drag region a click is the OS's, and this button never heard it (the owner, beta.21).
                        className="[-webkit-app-region:no-drag] flex shrink-0 items-center gap-1.5 rounded-md bg-[var(--primary)]/15 px-2 py-0.5 text-[11px] font-medium text-[var(--primary)] hover:bg-[var(--primary)]/25"
                    >
                        <Icon name={update.action === 'update-install' ? 'rotate-cw' : 'download'} size="xs" />
                        <span className={`whitespace-nowrap ${LESS.names}`}>{update.label}</span>
                    </Button>
                ) : (
                    <span data-update-chip={update.phase} title={update.label} className="flex shrink-0 items-center gap-1.5 rounded-md bg-[var(--bg-2)] px-2 py-0.5 text-[11px] text-[var(--fg-3)]">
                        <Icon name="download" size="xs" />
                        <span className={`whitespace-nowrap ${LESS.names}`}>{update.label}</span>
                    </span>
                )
            ) : null}
            {/* THE ACCOUNT PILLS (Tynn #949), beside the workstation name. no-drag: in the bar's drag region a click is the OS's. */}
            {accountPills ? (
                <div data-title-account-pills="" className="[-webkit-app-region:no-drag] flex min-w-0 items-center">
                    <RateLimitPills {...accountPills} />
                </div>
            ) : null}
            {outside && !far ? <OutsideChip outside={outside} /> : null}
            {/* Health is a DOT, not a word: the word would be read as a status message, and this is a persistent reading. */}
            {workstation && !scopedHome ? (
                <div
                    data-workstation-health={workstation.healthy ? 'healthy' : 'unhealthy'}
                    title={workstation.name}
                    data-title-fits=""
                    // Beside another machine's name its dot is the first to go: the buttons there need the room.
                    className={`flex min-w-0 shrink-[3] items-center gap-1.5 font-mono text-[11px] text-[var(--fg-3)] ${remote ? `order-first ${LESS.small}` : ''}`}
                >
                    <span
                        aria-hidden="true"
                        className={`size-1.5 shrink-0 rounded-full ${workstation.healthy ? 'bg-[var(--success)]' : 'bg-[var(--danger)]'}`}
                    />
                    <span className={`min-w-8 truncate ${LESS.small}`}>{workstation.name}</span>
                </div>
            ) : null}
            {/*
             * THE REMOTE BADGE STANDS LAST AND HAS ONE WIDTH, by the window's width alone (Tynn #1737). Its buttons are counted from the bar's
             * end, and Disconnect is the outermost. So no name, count, notice or change of control moves a button of it, or one left of it.
             */}
            {remote ? (
                <div
                    data-remote-badge
                    style={{ width: `${fit.badge.width}px` }}
                    className={`flex shrink-0 items-center justify-end rounded-md bg-[var(--warning)]/15 py-0.5 font-mono text-[11px] text-[var(--warning)] ${fit.badge.small ? 'gap-x-1 px-1.5' : 'gap-x-2 px-2'}`}
                >
                    {/* A Fancy button grows and shrinks over 200 ms: here only its colour may take time, or its neighbours move (Tynn #1737). */}
                    {/* What may be long or go stands left of the buttons, and has the room that they leave. */}
                    <span className="flex min-w-0 flex-1 items-center gap-x-2">
                        <span title={remoteBadge(remote.host)} className="min-w-0 truncate font-semibold">{remoteBadge(remote.host)}</span>
                        {fixed === null ? <span data-remote-says="" title={says} className={`max-w-[70%] shrink-0 truncate font-sans text-[var(--fg-3)] ${fit.badge.control ? '' : 'hidden'}`}>{says}</span> : null}
                    </span>
                    {remote.update ? (
                        <Popover placement="bottom-end" open={hostMenuOpen} onOpenChange={setHostMenuOpen}>
                            <Popover.Trigger>
                                <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-action="host-menu" data-host-behind={remote.update.behind ? 'true' : 'false'}
                                    aria-label={`${remote.host}: version and update`}
                                    // no-drag on the button itself (Tynn #686): in the bar's drag region a click is the OS's.
                                    title={remote.update.behind ? `${remote.host}: an update is available` : `${remote.host}: version and update`}
                                    className="[-webkit-app-region:no-drag] flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-[var(--warning)]/40 px-1.5 py-0 font-sans text-[11px] font-medium text-[var(--warning)] transition-colors hover:bg-[var(--warning)]/20">
                                    {remote.update.behind ? <><Icon name="download" size="xs" /><span className={fit.badge.update ? '' : 'hidden'}>Update available</span></> : <Icon name="chevron-down" size="xs" />}
                                </Button>
                            </Popover.Trigger>
                            <Popover.Content className="[-webkit-app-region:no-drag]">
                                <HostUpdateMenu host={remote.host} update={remote.update} />
                            </Popover.Content>
                        </Popover>
                    ) : null}
                    {remote.agentMail !== undefined ? <AgentMailButton host={remote.host} ask={remote.agentMail}
                        // Room for its count from the start, so that the count pushes nothing aside.
                        className={`[-webkit-app-region:no-drag] justify-center shrink-0 whitespace-nowrap rounded border border-[var(--warning)]/40 px-1.5 py-0 font-sans text-[11px] font-medium text-[var(--warning)] transition-colors hover:bg-[var(--warning)]/20 ${fit.badge.small ? 'min-w-[60px]' : 'min-w-[68px]'}`} /> : null}
                    {/* One place, in px (a letter's width changes when its font arrives), for the button and for what stands there without it. */}
                    <span data-remote-control="" className="flex w-[88px] shrink-0 items-center justify-center whitespace-nowrap font-sans">
                        {fixed !== null ? <span data-remote-says="" className="text-[var(--fg-3)]">{fixed}</span> : remote.onTakeControl ? (
                            <Button size="xs" type="button" data-action="take-control" title={takes} aria-label={takes} onClick={remote.onTakeControl}
                                // no-drag: in the bar's drag region a click is the OS's.
                                className="[-webkit-app-region:no-drag] w-full shrink-0 justify-center whitespace-nowrap rounded border border-[var(--warning)]/40 px-1.5 py-0 font-sans text-[11px] font-medium text-[var(--warning)] transition-colors hover:bg-[var(--warning)]/20">
                                Take control
                            </Button>
                        ) : null}
                    </span>
                    {remote.onDisconnect ? (
                        <Button size="xs" type="button" data-action="disconnect-host" aria-label={`Disconnect from ${remote.host}`} title={`Disconnect from ${remote.host}`} onClick={remote.onDisconnect}
                            className="[-webkit-app-region:no-drag] shrink-0 whitespace-nowrap rounded border border-[var(--warning)]/40 px-1.5 py-0 font-sans text-[11px] font-medium text-[var(--warning)] transition-colors hover:bg-[var(--warning)]/20">
                            {/* By the window's width alone, never by what else the bar holds: then it would change its place with that. */}
                            {fit.badge.small ? <Icon name="log-out" size="xs" /> : 'Disconnect'}
                        </Button>
                    ) : null}
                </div>
            ) : null}
            </div>
            {gapps ? <GAppStoreFlyout open={storeOpen} onClose={() => setStoreOpen(false)} apps={gapps.apps} actions={gapps.actions} /> : null}
        </div>
    );
}

