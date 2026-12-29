import type { FeatureAction } from '../renderer/features.js';

/** Actions that only read Genie Mail (Tynn #1447): answered at once, beside whatever else the window has asked for. */
const MAIL_READS = ['mail.list', 'mail.read', 'mail.pictures', 'mail.whose', 'mail.source', 'mail.file'] as const;
export type MailRead = Extract<FeatureAction, { kind: (typeof MAIL_READS)[number] }>;
export function isMailRead(action: FeatureAction): action is MailRead { return (MAIL_READS as readonly string[]).includes(action.kind); }

/** Actions that only read the AgentInbox (Tynn #1458): a thread, a search in one, an answered question, a file. At once too. */
const INBOX_READS = ['inbox.thread', 'inbox.search', 'inbox.question', 'inbox.attachment'] as const;
export type InboxRead = Extract<FeatureAction, { kind: (typeof INBOX_READS)[number] }>;
export function isInboxRead(action: FeatureAction): action is InboxRead { return (INBOX_READS as readonly string[]).includes(action.kind); }

/** What a window asks for ALONE: the answer is what was asked for, without everything else the host shows. */
export function isReadAlone(action: FeatureAction): action is MailRead | InboxRead { return isMailRead(action) || isInboxRead(action); }
