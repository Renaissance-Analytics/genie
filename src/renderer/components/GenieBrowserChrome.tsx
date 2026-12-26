import { Button, Icon, Input, Select } from '@particle-academy/react-fancy';
import { machineLabel } from '../../core/browser-machines.js';
import { BrowserQuestionModal } from './BrowserQuestionModal.js';
import { BrowserSitesRow } from './BrowserSitesRow.js';
import type { CSSProperties, RefObject } from 'react';
import { useAddress } from '../typed.js';
import type { BrowserSnapshot } from '../../main/genie-browser-window.js';

/**
 * THE GENIE BROWSER WINDOW'S CHROME (beta.35 item 36, step 2 — Genie 1's renderer/pages/testing-browser.tsx). The title
 * row is the window's drag area (the title bar is hidden; the native buttons sit over its right end on Windows), then the
 * tabs, the toolbar — back / forward / reload, the workstation whose sites it shows (Tynn #1078), the lock and the address (a TEXT field: a bare site name is an address
 * here), the device presets — a row of the Genie sites, one line for what went wrong, and the page box main places the
 * active tab's view over. With no tab in front the page box is the WELCOME page (Tynn #740): the sites as buttons, and
 * the rule in a few words. An address off the dev sites went to the person's browser: the title row says so in place of
 * its subtitle, so nothing below it moves (Tynn #741). Everything shown is main's snapshot; every click is a call back
 * to main.
 */
export interface GenieBrowserChromeProps {
    readonly snapshot: BrowserSnapshot;
    /** The last address the person typed that was refused, in the rule's words; `null` when none. */
    readonly refusal: string | null;
    /** The person read it and puts it away. */
    readonly onDismissRefusal?: () => void;
    readonly onNavigate: (address: string) => void;
    /** A site chip: that site's own tab is shown, as the person left it — or a new tab opens on it (genie#1196). */
    readonly onOpen: (address: string) => void;
    readonly onActivate: (id: string) => void;
    readonly onClose: (id: string) => void;
    readonly onNewTab: () => void;
    /** Another window, beside this one, on the same machine (Tynn #1078). */
    readonly onNewWindow?: () => void;
    readonly onBack: () => void;
    readonly onForward: () => void;
    readonly onReload: () => void;
    readonly onPreset: (id: string) => void;
    /** The workstation picker (Tynn #1078): this computer, or a connected workstation, by its key. */
    readonly onMachine: (key: string) => void;
    /** The sites row's "»": main's native menu of these hosts at `at`; answers the host picked, or null (Tynn #900). */
    readonly onSitesMenu: (hosts: readonly string[], at: { x: number; y: number }) => Promise<string | null>;
    readonly onRestart?: () => void;
    /** The answer to `snapshot.question`: close those pages, or keep them. */
    readonly onAnswer?: (id: number, close: boolean) => void;
    /** Tynn #1103: the shown .gen site in the person's normal browser, after genie-host's setup when one is due. */
    readonly onOpenInYourBrowser?: (host: string) => Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }>;
    /** The page box — its bounds are reported to main, which places the view over it. */
    readonly pageRef?: RefObject<HTMLDivElement | null>;
    readonly isMac?: boolean;
    /** The width the native window buttons take at the title row's right (renderer/window-chrome.ts useControlsInset). */
    readonly controlsInset?: number;
}

const chromeButton = 'shrink-0 rounded-md p-1.5 text-[var(--fg-2)] hover:bg-[var(--bg-2)] disabled:opacity-40 disabled:hover:bg-transparent';
const noDrag = { WebkitAppRegion: 'no-drag' } as CSSProperties;

export function GenieBrowserChrome(p: GenieBrowserChromeProps) {
    const { snapshot: s } = p;
    const active = s.tabs.find((t) => t.id === s.active) ?? null;
    const onScreenHost = active ? hostOf(active.url) : null;
    const error = active?.error ?? p.refusal;
    const machines = s.machines ?? [];
    return (
        <div data-genie-browser="" className="flex h-screen flex-col overflow-hidden bg-[var(--bg-0)] text-[var(--fg-2)]">
            {s.question ? <BrowserQuestionModal question={s.question} onAnswer={(id, close) => p.onAnswer?.(id, close)} /> : null}
            {/* The window's title row and drag area; clear of the native buttons (measured — env(titlebar-area-width) resolves
                to nothing in a real window) or the macOS traffic lights. */}
            <div
                data-browser-titlebar=""
                className="flex h-9 shrink-0 items-center gap-2 border-b border-[var(--border-1)] bg-[var(--bg-1)] pl-3 text-[11px]"
                style={{ WebkitAppRegion: 'drag', paddingRight: (p.controlsInset ?? 0) + 12 } as CSSProperties}
            >
                {p.isMac ? <span className="w-[64px] shrink-0" /> : null}
                <span className="font-semibold text-[var(--fg-1)]">Genie browser</span>
                {s.handedOff
                    ? <span data-browser-handed-off="" role="status" className="truncate text-[var(--fg-2)]"><Icon name="external-link" size="xs" className="mr-1 inline" />{s.handedOff} opened in your browser</span>
                    : <span className="truncate text-[var(--fg-3)]">dev sites only</span>}
                {p.onNewWindow ? (
                    <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-browser-new-window="" title={`New window (${p.isMac ? 'Cmd' : 'Ctrl'}+N)`} className={`ml-auto flex items-center gap-1 ${chromeButton}`} style={noDrag} onClick={p.onNewWindow}>
                        <Icon name="app-window" size="xs" />
                        New window
                    </Button>
                ) : null}
            </div>

            <div data-browser-tabs="" className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--border-1)] px-2 py-1">
                {s.tabs.map((t) => {
                    const on = t.id === s.active;
                    return (
                        <div key={t.id} className={`flex max-w-[280px] shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs ${on ? 'bg-[var(--bg-2)] text-[var(--fg-1)]' : 'text-[var(--fg-3)] hover:bg-[var(--bg-1)]'}`}>
                            <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-browser-tab={t.id} {...(on ? { 'data-current': 'true' } : {})} className="min-w-0" title={t.url} onClick={() => p.onActivate(t.id)}>
                                {t.loading ? <Icon name="loader" size="xs" className="mr-1 inline animate-spin" /> : null}
                                <span data-browser-tab-title="" className="min-w-0 truncate">{t.title || t.url}</span>
                                {machines.length > 1 ? <span data-browser-tab-machine={t.machine} className="ml-1.5 max-w-[110px] shrink-0 truncate text-[var(--fg-4)]" title={machines.find((m) => m.key === t.machine)?.name}>{machines.find((m) => m.key === t.machine)?.name ?? ''}</span> : null}
                            </Button>
                            <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-browser-close={t.id} aria-label={`Close ${t.title || t.url}`} className="text-[var(--fg-4)] hover:text-[var(--fg-1)]" onClick={() => p.onClose(t.id)}>
                                <Icon name="x" size="xs" />
                            </Button>
                        </div>
                    );
                })}
                <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-browser-new-tab="" aria-label="New tab" title="New tab" className={chromeButton} onClick={p.onNewTab}>
                    <Icon name="plus" size="xs" />
                </Button>
            </div>

            <div data-browser-toolbar="" className="flex shrink-0 items-center gap-1.5 border-b border-[var(--border-1)] bg-[var(--bg-1)] px-2 py-1.5" style={noDrag}>
                <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-browser-nav="back" aria-label="Back" title="Back" disabled={!active?.canGoBack} onClick={p.onBack} className={chromeButton}>
                    <Icon name="chevron-left" size="xs" />
                </Button>
                <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-browser-nav="forward" aria-label="Forward" title="Forward" disabled={!active?.canGoForward} onClick={p.onForward} className={chromeButton}>
                    <Icon name="chevron-right" size="xs" />
                </Button>
                <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-browser-nav="reload" aria-label="Reload" title="Reload" disabled={active === null} onClick={p.onReload} className={chromeButton}>
                    <Icon name="rotate-cw" size="xs" />
                </Button>
                {/* As the device picker is: the system's own list, which opens over the page (a view of its own). As wide as its
                    longest row (names are cut, browser-machines.ts): a fixed width cut "(not connected)" off on Windows. */}
                {machines.length > 0 ? (
                    <div data-browser-machine={s.machine} className="w-fit min-w-44 shrink-0">
                        <Select list={machines.map((m) => ({ value: m.key, label: machineLabel(m) }))} value={s.machine} onValueChange={p.onMachine} aria-label="Show the sites of" />
                    </div>
                ) : null}
                {/* One field for each tab: it shows where the view IS (a link, a redirect, back), and keeps what is being typed. */}
                <AddressField key={`${s.machine ?? ''}:${active?.id ?? ''}`} url={active?.url ?? ''} onNavigate={p.onNavigate} />
                {p.onOpenInYourBrowser && s.elsewhere !== true && onScreenHost && /\.gen$/i.test(onScreenHost) ? (
                    <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-browser-nav="open-in-your-browser" aria-label="Open in your browser" title={`Open ${onScreenHost} in your normal browser (Genie asks your computer once if it needs to)`} onClick={() => { void p.onOpenInYourBrowser!(onScreenHost); }} className={`${chromeButton} flex items-center gap-1 text-xs`}>
                        <Icon name="globe" size="xs" />
                        Open in your browser
                    </Button>
                ) : null}
                <div data-browser-presets="" className="w-36 shrink-0">
                    <Select list={s.presets.map((x) => ({ value: x.id, label: x.label }))} value={s.presetId} onValueChange={p.onPreset} aria-label="Device viewport" />
                </div>
            </div>

            {s.sites.length > 0 ? <BrowserSitesRow sites={s.sites} labels={s.siteLabels ?? {}} current={onScreenHost} onOpen={p.onOpen} onMore={p.onSitesMenu} /> : null}

            {s.notice ? (
                <div data-browser-notice="" className="shrink-0 border-b border-[var(--border-1)] bg-[var(--bg-1)] px-3 py-1 text-[11px] text-[var(--fg-2)]">{s.notice}{s.noticeRestart ? <Button size="xs" type="button" data-browser-restart="" className="ml-2" onClick={p.onRestart}>Restart</Button> : null}</div>
            ) : null}
            {error ? (
                <div data-browser-error="" className="shrink-0 border-b border-[var(--danger)] bg-[var(--bg-1)] px-3 py-1 text-xs text-[var(--danger)]">{error}</div>
            ) : null}
            {/* What was typed and not opened, beside what is wrong with the page in front (localhost, with another machine chosen). */}
            {p.refusal !== null && p.refusal !== error ? (
                <div data-browser-refusal="" className="shrink-0 border-b border-[var(--danger)] bg-[var(--bg-1)] px-3 py-1 text-xs text-[var(--danger)]">{p.refusal}</div>
            ) : null}

            {/* The page box: main places the active tab's view over it. */}
            <div ref={p.pageRef} data-browser-page="" className="relative min-h-0 flex-1">
                {active === null ? <Welcome sites={s.sites} labels={s.siteLabels ?? {}} elsewhere={s.elsewhere === true ? machines.find((m) => m.key === s.machine)?.name : undefined} onOpen={p.onOpen} /> : null}
            </div>
        </div>
    );
}

function AddressField({ url, onNavigate }: { url: string; onNavigate: (address: string) => void }) {
    const address = useAddress(url);
    return (
        <form className="flex-1" onSubmit={(e) => { e.preventDefault(); address.opened(); onNavigate(address.value); }}>
            <Input
                name="address"
                type="text"
                data-browser-address=""
                {...address.props}
                placeholder="site.gen or localhost:3000"
                spellCheck={false}
                autoComplete="off"
                leading={<span data-browser-lock="" className="text-[var(--success)]"><Icon name="lock" size="xs" /></span>}
            />
        </form>
    );
}

/** THE WELCOME PAGE (Tynn #740): what a fresh window, and +, show. The sites by their workspace's name; the rule. */
function Welcome({ sites, labels, elsewhere, onOpen }: { sites: readonly string[]; labels: Readonly<Record<string, string>>; /** The other machine whose sites these are (Tynn #1078). */ elsewhere: string | undefined; onOpen: (address: string) => void }) {
    return (
        <div data-browser-welcome="" className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center text-sm text-[var(--fg-3)]">
            <Icon name="globe" size="lg" className="text-[var(--fg-4)]" />
            {sites.length === 0 ? (
                <div className="max-w-sm">{elsewhere === undefined ? 'No sites yet. Add one in Hosting, or ask an agent to.' : `No site of ${elsewhere} opens here now.`}</div>
            ) : (
                <div className="flex max-w-xl flex-wrap justify-center gap-2">
                    {sites.map((host) => (
                        <Button key={host} type="button" size="sm" data-browser-welcome-site={host} title={host} onClick={() => onOpen(`https://${host}/`)}>
                            {labels[host] ?? host}
                        </Button>
                    ))}
                </div>
            )}
            {elsewhere !== undefined && sites.length === 0 ? null : <div className="max-w-sm text-xs">{elsewhere === undefined ? 'Dev sites only: .gen and localhost. Other addresses open in your browser.' : `The .gen sites of ${elsewhere}. Other addresses open in your browser.`}</div>}
        </div>
    );
}

function hostOf(url: string): string | null {
    try {
        return new URL(url).hostname;
    } catch {
        return null;
    }
}
