import type { AccountsAction, AccountsActResult } from '../../core/account-settings.js';
import type { HooksNoticeView } from '../../core/hooks-notice.js';

/** Not built yet (Tynn #1192). */
export function HooksNoticeToast(_props: { notice: HooksNoticeView; onAct: (action: AccountsAction) => Promise<AccountsActResult> }) {
    return null;
}
