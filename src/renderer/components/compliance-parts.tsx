import { Button, Callout, Icon, Skeleton } from '@particle-academy/react-fancy';
import type { ReactNode } from 'react';
import type { AnsweredBy } from '../../core/compliance/profile.js';

/** What the tabs of the Compliance page are drawn with (CompliancePage.tsx, ComplianceReviews.tsx). */
export const WHO: Readonly<Record<AnsweredBy, string>> = { person: 'a person', guest: 'a guest', agent: 'an agent' };
export const WHO_ICON: Readonly<Record<AnsweredBy, string>> = { person: 'user', guest: 'user-plus', agent: 'bot' };
export const STALE = 'May be out of date';
export const MUTED = 'text-xs text-[var(--fg-3)]';
/** A row that opens: the whole width is the target. */
export const ROW = 'flex w-full items-center justify-start gap-2 rounded-md px-1 py-1 text-left hover:bg-[var(--bg-2)]';
export const thumb = (touch: boolean): string => (touch ? 'min-h-11 min-w-11' : '');

export const Reading = () => <div data-skeleton="" className="flex max-w-3xl flex-col gap-2">{[70, 60, 50].map((w) => <Skeleton key={w} shape="text" width={`${w}%`} />)}</div>;
export const Actions = ({ children }: { children: ReactNode }) => <div className="mt-2 flex flex-wrap items-center gap-2">{children}</div>;
export const ReadAgainButton = ({ onClick, touch }: { onClick: () => void; touch: boolean }) => <Button size={touch ? 'md' : 'xs'} type="button" icon="refresh-cw" data-action="read-again" onClick={onClick} className={thumb(touch)}>Read again</Button>;

/** What the host did not answer, in its words. */
export function Failed({ reason, onAgain, touch, children, ...marks }: { reason: string; onAgain: () => void; touch: boolean; children?: ReactNode; [mark: `data-${string}`]: string }) {
    return (
        <Callout color="amber" icon={<Icon name="circle-alert" size="sm" />} role="alert" className="max-w-3xl" {...marks}>
            <p>{reason}</p>
            <Actions>{children}<ReadAgainButton onClick={onAgain} touch={touch} /></Actions>
        </Callout>
    );
}
