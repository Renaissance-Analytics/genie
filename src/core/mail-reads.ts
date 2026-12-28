import type { FeatureAction } from '../renderer/features.js';

/** Actions that only read Genie Mail (Tynn #1447): answered at once, beside whatever else the window has asked for. */
const MAIL_READS = ['mail.list', 'mail.read', 'mail.pictures', 'mail.whose', 'mail.source', 'mail.file'] as const;
export type MailRead = Extract<FeatureAction, { kind: (typeof MAIL_READS)[number] }>;
export function isMailRead(action: FeatureAction): action is MailRead { return (MAIL_READS as readonly string[]).includes(action.kind); }
