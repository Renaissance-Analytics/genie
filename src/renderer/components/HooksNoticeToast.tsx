import { Button, Icon } from '@particle-academy/react-fancy';
import { useState } from 'react';
import type { AccountsAction, AccountsActResult } from '../../core/account-settings.js';
import { hooksNoticeWords, type HooksNoticeView } from '../../core/hooks-notice.js';

/**
 * HOOKS RUN IN GENIE'S SESSIONS (Tynn #1192, core/hooks-notice.ts), in the bottom-left toast column on every page. It stays until it is
 * put away, which the host keeps for the account: it does not come back, on this window or another. Nothing waits on the person, so
 * it is not counted as needing them.
 */
export function HooksNoticeToast({ notice, onAct }: { notice: HooksNoticeView; onAct: (action: AccountsAction) => Promise<AccountsActResult> }) {
    const [phase, setPhase] = useState<'idle' | 'pending' | { readonly failed: string }>('idle');
    const { title, lines } = hooksNoticeWords(notice.account);
    const dismiss = () => {
        setPhase('pending');
        // Once put away it leaves with the accounts read again, on every window.
        void onAct({ kind: 'dismiss-hooks-notice', id: notice.id }).then((r) => { if (!r.ok) setPhase({ failed: r.reason }); }, (e: unknown) => { setPhase({ failed: e instanceof Error ? e.message : String(e) }); });
    };
    return (
        <div data-hooks-notice={notice.id} role="status" className="pointer-events-auto rounded-lg border border-[var(--border-1)] bg-[var(--bg-1)] px-3 py-2.5 text-[13px] shadow-lg">
            <p className="flex items-center gap-1.5 font-semibold"><Icon name="info" size="sm" className="text-[var(--fg-3)]" />{title}</p>
            {lines.map((line) => <p key={line} className="mt-1.5 text-[var(--fg-2)]">{line}</p>)}
            {typeof phase === 'object' ? <p role="alert" data-hooks-notice-failed="" className="mt-1.5 text-[var(--danger)]">Couldn’t put it away: {phase.failed}</p> : null}
            <Button type="button" size="xs" data-action="hooks-notice-dismiss" className="mt-2" loading={phase === 'pending'} disabled={phase === 'pending'} onClick={dismiss}>Got it</Button>
        </div>
    );
}
