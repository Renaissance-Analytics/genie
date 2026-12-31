import { Icon } from '@particle-academy/react-fancy';
import type { AtWork } from '../../core/at-work.js';
import { HostButton, type HostButtonProps } from './HostButton.js';
import type { OpenInYourBrowserAnswer } from './SingleSiteBar.js';

/** The words of a button beside its icon: in a narrow panel the icon stands alone, and its title says them (Tynn #1648). */
export const SiteBarWords = ({ children }: { children: string }) => <span className="@max-[30rem]/site:hidden">{children}</span>;

/**
 * OPEN IN YOUR BROWSER, in a site's own bar and in the Genie browser's (Tynn #1103): genie-host's one setup first when it is due, a
 * prompt of the computer's own, then the person's normal browser. It works until that is over (Tynn #1285).
 */
export function YourBrowserButton({ host, open, work, ...button }: {
    host: string;
    open: () => Promise<OpenInYourBrowserAnswer>;
    /** As the host lists it, where this window reads its list. */
    work?: AtWork | undefined;
} & Omit<HostButtonProps, 'action' | 'of' | 'run' | 'children' | 'busyWords'>) {
    return (
        <HostButton {...button} action={work?.action ?? 'site.open-yours'} of={work?.of ?? host} size="xs" labelClassName="contents" type="button" busyWords="Opening…"
            title={`Open ${host} in your normal browser (Genie asks your computer once if it needs to)`}
            run={async () => { const answer = await open(); return answer.ok ? answer : { ok: false, reason: answer.error }; }}>
            <Icon name="globe" size="xs" />
            <SiteBarWords>Open in your browser</SiteBarWords>
        </HostButton>
    );
}
