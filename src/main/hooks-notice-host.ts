import { join } from 'node:path';
import type { AccountRecord } from '../core/accounts.js';
import { HOOKS_NOTICE_SETTING, hooksNoticeSeen, switchesHooksOff, withHooksNoticeSeen, type HooksNoticeView } from '../core/hooks-notice.js';
import { readText } from './claude-account-dirs.js';

export interface HooksNoticePorts {
    /** The folder Claude Code was first set up in: the one an account with no folder of its own uses. */
    readonly main: () => string;
    readonly accounts: () => readonly AccountRecord[];
    readonly activeId: () => string;
    readonly setting: (key: string) => unknown;
    readonly save: (key: string, value: string) => Promise<void>;
    readonly now?: () => number;
}

const READ_MS = 10_000;

/**
 * WHO IS TOLD THAT HOOKS RUN IN GENIE'S SESSIONS (core/hooks-notice.ts): the person whose ACTIVE Claude account's own settings switch
 * them off, and nobody else. That one file is read for that one switch, at most every ten seconds, and never written.
 */
export class HooksNotice {
    readonly #p: HooksNoticePorts;
    #last: { readonly file: string; readonly at: number; readonly off: boolean } | null = null;

    constructor(ports: HooksNoticePorts) { this.#p = ports; }

    view(provider: string): HooksNoticeView | null {
        if (provider !== 'claude') return null;
        const account = this.#p.accounts().find((a) => a.provider === 'claude' && a.id === this.#p.activeId());
        if (account === undefined || hooksNoticeSeen(this.#p.setting(HOOKS_NOTICE_SETTING), account.id)) return null;
        return this.#off(join(account.configDir ?? this.#p.main(), 'settings.json')) ? { id: account.id, account: account.label } : null;
    }

    async dismiss(id: string): Promise<void> {
        if (!this.#p.accounts().some((a) => a.id === id)) throw new Error('Genie does not know that account.');
        await this.#p.save(HOOKS_NOTICE_SETTING, withHooksNoticeSeen(this.#p.setting(HOOKS_NOTICE_SETTING), id));
    }

    #off(file: string): boolean {
        const now = (this.#p.now ?? Date.now)();
        if (this.#last === null || this.#last.file !== file || now - this.#last.at >= READ_MS) this.#last = { file, at: now, off: switchesHooksOff(readText(file)) };
        return this.#last.off;
    }
}
