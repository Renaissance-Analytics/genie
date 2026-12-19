import type { GenieMailItem, GenieMailList, GenieMailMessage, GenieMailSection } from '../core/genie-mail-inbox.js';
import type { Inbox } from '../core/mail.js';
import type { MailSource } from '../core/mail-routing.js';
import type { MailEventsSource } from './mailpit-events.js';
import type { MailpitMessage, MailpitReader, MailpitSummary } from './mailpit-reader.js';

// RED STUB (Tynn #1135): inert, so the tests fail on their assertions. Replaced by the implementation.
export interface PersonMailPort {
    reader(): MailpitReader | null;
    inboxes(): readonly Inbox[];
    workspaceName(workspaceId: string): string | null;
    events?(): MailEventsSource | null;
}

export function mailItemOf(s: MailpitSummary, _inboxes: readonly Inbox[], _source: MailSource, _name: (id: string) => string | null): GenieMailItem {
    return { id: s.ID, from: null, fromName: null, to: [], subject: '', snippet: '', at: Number.NaN, unread: false, attachments: 0, inboxes: [], workspaces: [] };
}

export function mailMessageOf(m: MailpitMessage, _inboxes: readonly Inbox[], _source: MailSource, _name: (id: string) => string | null): GenieMailMessage {
    return { id: m.ID, from: null, fromName: null, to: [], subject: '', snippet: '', at: Number.NaN, unread: false, attachments: 0, inboxes: [], workspaces: [], cc: [], text: '', htmlOnly: false, attachmentFiles: [] };
}

export class PersonMail {
    constructor(_port: PersonMailPort | null, _onChange: () => void) {}
    section(): Pick<GenieMailSection, 'unread' | 'available' | 'changed'> { return { unread: null, available: false, changed: 0 }; }
    async refresh(): Promise<void> {}
    async list(): Promise<GenieMailList> { return { items: [], total: 0 }; }
    async read(_id: string): Promise<GenieMailMessage> { throw new Error('not built'); }
    watch(): () => void { return () => {}; }
}
