/**
 * THE SIDEBAR INBOX IS GENIE MAIL (Tynn #1135; the owner, 2026-12-18: "The fucking Inbox is for the genie hosted
 * mailpit!!! Not a fucking user directed AgentInbox"). What the person's Inbox drawer shows: the mail Genie's hosted
 * (shared) Mailpit caught, every workspace's, newest first, with Mailpit's own unread count. Read by the HOST
 * (main/feature-mail.ts) through the Mailpit API Genie Mail G6 already reads; the window is a dumb terminal over it.
 *
 * Not the AgentInbox: mail an agent wrote to the person never appears here, and since #1135 an agent cannot write any
 * (main/mcp-tools.ts refuses `agentinbox send` to the person).
 *
 * A message is TEXT. Its HTML never leaves the host: Genie has no HTML sanitiser for mail, so none is drawn.
 */

/** How many messages the drawer lists, newest first. Older ones are in Mailpit's own web inbox (mail.gen). */
export const GENIE_MAIL_LIST_MAX = 100;

export interface GenieMailItem {
    readonly id: string;
    /** The sender's address and display name, as the message carries them. */
    readonly from: string | null;
    readonly fromName: string | null;
    readonly to: readonly string[];
    readonly subject: string;
    readonly snippet: string;
    /** Epoch ms Mailpit took it; NaN when it carries no date Genie can read. */
    readonly at: number;
    readonly unread: boolean;
    /** How many attachments. */
    readonly attachments: number;
    /** The Genie Mail inboxes it belongs to (Genie Mail G4's routing: received by, or sent with, the inbox). */
    readonly inboxes: readonly string[];
    /** Those inboxes' workspaces, by name. Empty: caught by Mailpit, but no workspace's inbox's. */
    readonly workspaces: readonly string[];
}

export interface GenieMailMessage extends GenieMailItem {
    readonly cc: readonly string[];
    /** The message's text part (Mailpit makes one from HTML-only mail); '' when it has none. */
    readonly text: string;
    /** It has HTML and no text: the drawer says so and draws none of it. */
    readonly htmlOnly: boolean;
    readonly attachmentFiles: ReadonlyArray<{ readonly name: string; readonly size: number }>;
}

export interface GenieMailList {
    readonly items: readonly GenieMailItem[];
    /** How many Mailpit holds in all. */
    readonly total: number;
    /** Why there is nothing to list (no shared Mailpit), in words. Absent = it was read. */
    readonly problem?: string | undefined;
}

/** The snapshot's mail section. `list` and `message` are answers to the action that asked, never pushed. */
export interface GenieMailSection {
    /** Mailpit's unread count; null when it is not known (no Genie Mail, or not read yet) — never a made-up 0. */
    readonly unread: number | null;
    /** A shared Mailpit is there to read. */
    readonly available: boolean;
    /** Bumped each time mail arrives: an open drawer lists again. */
    readonly changed: number;
    readonly list?: GenieMailList | null;
    readonly message?: GenieMailMessage | null;
}
