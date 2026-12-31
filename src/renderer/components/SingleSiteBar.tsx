import { Button, Icon } from '@particle-academy/react-fancy';
import { useLayoutEffect, useRef, useState } from 'react';
import type { AtWork } from '../../core/at-work.js';
import { HostButton } from './HostButton.js';
import { YourBrowserButton } from './YourBrowserButton.js';

/** What a page can do now, as its <webview> or view reports it. */
export interface SiteState {
    readonly canGoBack: boolean;
    readonly canGoForward: boolean;
    readonly loading: boolean;
}

export const NO_SITE_STATE: SiteState = { canGoBack: false, canGoForward: false, loading: false };

export interface SingleSiteBarProps {
    readonly host: string;
    readonly state: SiteState;
    /** Where this bar is: a workspace tab's panel, or the browser's own `--single` window. */
    readonly where: 'panel' | 'window';
    readonly onBack: () => void;
    readonly onForward: () => void;
    readonly onReload: () => void;
    /** Into its own window, or back into its panel: answered, or refused with why. */
    readonly onPop: () => unknown;
    /** Which panel this bar is in: two of them may show one site. */
    readonly panelKey?: string;
    /** Open in your browser, as the host lists it; and that it is under way, where there is no such list. */
    readonly yours?: AtWork;
    readonly openingYours?: boolean;
    /**
     * Tynn #1103: the site in the person's normal browser — genie-host's one setup first when it is due (a prompt), then the
     * system browser. Answers why when it could not. Absent (a window driving another machine): no button.
     */
    readonly onOpenInYourBrowser?: (() => Promise<OpenInYourBrowserAnswer>) | undefined;
}

export type OpenInYourBrowserAnswer = { readonly ok: true } | { readonly ok: false; readonly error: string };

const button = 'flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[var(--fg-3)] hover:bg-[var(--bg-2)] hover:text-[var(--fg-1)] disabled:opacity-40 disabled:hover:bg-transparent';

/** Words give way to icons under the first width, and come back from the second: a panel dragged about one of them stays as it is. */
const ICONS_UNDER = 470, WORDS_FROM = 490;

/** Whether the bar has room for icons alone. */
function useIconsAlone() {
    const bar = useRef<HTMLDivElement | null>(null), [alone, setAlone] = useState(false);
    useLayoutEffect(() => {
        const read = () => { const width = bar.current?.getBoundingClientRect().width ?? 0; if (width > 0) setAlone((was) => width < (was ? WORDS_FROM : ICONS_UNDER)); };
        read();
        const ro = new ResizeObserver(read);
        if (bar.current) ro.observe(bar.current);
        return () => { ro.disconnect(); };
    }, []);
    return { bar, alone };
}

/**
 * THE GENIE BROWSER'S UX FOR ONE SITE (the host split, P2b; the owner, 2026-11-03). One bar, in a workspace tab's panel and
 * in the browser's `--single` window: no tabs and no other sites. Moving between the two reloads the page (a page can't
 * cross processes; measured on Electron 45.2.2), and the button says so.
 */
export function SingleSiteBar(p: SingleSiteBarProps) {
    const inPanel = p.where === 'panel';
    const label = inPanel ? 'Pop out' : 'Back to the panel';
    // In a window of the browser the page lies over anything drawn there: that window says why not in a line of its own.
    const quietly = inPanel ? undefined : true, { bar, alone } = useIconsAlone();
    return (
        <div ref={bar} data-site-bar={p.where} className="flex min-h-7 shrink-0 flex-wrap items-center gap-1 border-b border-[var(--border-1)] px-2 py-0.5 text-[11px]">
            <div className="flex min-w-0 flex-1 basis-28 items-center gap-1">
                <Button size="xs" labelClassName="contents" type="button" data-site-action="back" aria-label="Back" title="Back" disabled={!p.state.canGoBack} className={button} onClick={p.onBack}>
                    <Icon name="chevron-left" size="xs" />
                </Button>
                <Button size="xs" labelClassName="contents" type="button" data-site-action="forward" aria-label="Forward" title="Forward" disabled={!p.state.canGoForward} className={button} onClick={p.onForward}>
                    <Icon name="chevron-right" size="xs" />
                </Button>
                <Button size="xs" labelClassName="contents" type="button" data-site-action="reload" aria-label={`Reload ${p.host}`} title="Reload" className={button} onClick={p.onReload}>
                    <Icon name="rotate-cw" size="xs" />
                </Button>
                {p.state.loading ? <span data-site-loading="" className="contents"><Icon name="loader" size="xs" className="animate-spin text-[var(--fg-3)]" /></span> : <Icon name="lock" size="xs" className="text-[var(--success)]" />}
                <span title={p.host} className="truncate font-mono text-[var(--fg-2)]">{p.host}</span>
            </div>
            <span className="ml-auto flex flex-wrap items-center justify-end gap-1">
                {p.onOpenInYourBrowser && /\.gen$/i.test(p.host) ? <YourBrowserButton host={p.host} open={p.onOpenInYourBrowser} iconAlone={alone} work={p.yours} underWay={p.openingYours === true} quietly={quietly} data-site-action="open-in-your-browser" className={button} /> : null}
                <HostButton action={inPanel ? 'site.pop-out' : 'site.pop-back'} of={p.panelKey ?? p.host} quietly={quietly} size="xs" labelClassName="contents" type="button" data-site-action="pop" title={`${label}: the page reloads there`} {...(alone ? { 'aria-label': label } : {})} className={button} run={() => p.onPop()}>
                    <Icon name="external-link" size="xs" />
                    {alone ? null : label}
                </HostButton>
            </span>
        </div>
    );
}
