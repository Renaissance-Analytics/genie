import type { AccountRecord } from '../core/accounts.js';
import type { HooksNoticeView } from '../core/hooks-notice.js';

export interface HooksNoticePorts {
    readonly main: () => string;
    readonly accounts: () => readonly AccountRecord[];
    readonly activeId: () => string;
    readonly setting: (key: string) => unknown;
    readonly save: (key: string, value: string) => Promise<void>;
    readonly now?: () => number;
}

/** Not built yet (Tynn #1192). */
export class HooksNotice {
    constructor(_ports: HooksNoticePorts) {}
    view(_provider: string): HooksNoticeView | null { return null; }
    async dismiss(_id: string): Promise<void> {}
}
