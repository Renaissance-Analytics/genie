import { Button, Icon } from '@particle-academy/react-fancy';
import { useState } from 'react';
import type { AtWork } from '../../core/at-work.js';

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

/**
 * THE GENIE BROWSER'S UX FOR ONE SITE (the host split, P2b; the owner, 2026-11-03). One bar, in a workspace tab's panel and
 * in the browser's `--single` window: no tabs and no other sites. Moving between the two reloads the page (a page can't
 * cross processes; measured on Electron 45.2.2), and the button says so.
 */
export function SingleSiteBar(p: SingleSiteBarProps) {
    const inPanel = p.where === 'panel';
    const label = inPanel ? 'Pop out' : 'Back to the panel';
    const [opening, setOpening] = useState(false);
    const [refused, setRefused] = useState<string | null>(null);
    const openIt = p.onOpenInYourBrowser;
    const openYours = (): void => {
        if (!openIt || opening) return;
        setOpening(true);
        setRefused(null);
        void openIt().then((a) => { setRefused(a.ok ? null : a.error); }, (e: unknown) => { setRefused(e instanceof Error ? e.message : String(e)); }).finally(() => { setOpening(false); });
    };
    return (
        <div data-site-bar={p.where} className="flex h-7 shrink-0 items-center gap-1 border-b border-[var(--border-1)] px-2 text-[11px]">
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
            <span className="truncate font-mono text-[var(--fg-2)]">{p.host}</span>
            <span className="ml-auto flex items-center gap-1">
                {refused ? <span data-site-open-refused="" title={refused} className="max-w-[24rem] truncate text-[var(--danger)]">{refused}</span> : null}
                {openIt && /\.gen$/i.test(p.host) ? (
                    <Button size="xs" labelClassName="contents" type="button" data-site-action="open-in-your-browser" title={`Open ${p.host} in your normal browser (Genie asks your computer once if it needs to)`} disabled={opening} className={button} onClick={openYours}>
                        <Icon name={opening ? 'loader' : 'globe'} size="xs" className={opening ? 'animate-spin' : undefined} />
                        Open in your browser
                    </Button>
                ) : null}
                <Button size="xs" labelClassName="contents" type="button" data-site-action="pop" title={`${label}: the page reloads there`} className={button} onClick={() => { void p.onPop(); }}>
                    <Icon name="external-link" size="xs" />
                    {label}
                </Button>
            </span>
        </div>
    );
}
