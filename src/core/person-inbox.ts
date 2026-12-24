/**
 * THE SIDEBAR INBOX'S ROUTE VALUE (Tynn #742's row). #742 opened the AgentInbox mail agents sent the person; since
 * Tynn #1135 (the owner, 2026-12-18: "The fucking Inbox is for the genie hosted mailpit!!! Not a fucking user directed
 * AgentInbox") it is Genie Mail, the hosted Mailpit's mail (core/genie-mail-inbox.ts, main/feature-mail.ts), and
 * an agent cannot mail the person at all (main/mcp-tools.ts `NO_MAIL_TO_PERSON`). What agents wrote the person before is
 * still in the AgentInbox's threads, where the person reads every conversation.
 *
 * It was a drawer over whatever page was open, written `inbox=you`. Since Tynn #1258 it is a page (`mailRoute`), and an address
 * with the drawer in it leads there (core/route.ts).
 */

/** The `inbox=` route value (core/route.ts) that means the sidebar Inbox (Genie Mail) and not the AgentInbox's threads. */
export const PERSON_INBOX = 'you';

/** The Inbox page's address: its list, or one mail open. */
export function mailRoute(message: string | null = null): string {
    return `genie://mail${message === null ? '' : `/${encodeURIComponent(message)}`}`;
}

/** Is this `inbox=` value the sidebar Inbox? */
export function isPersonInbox(value: string | null | undefined): boolean {
    return value === PERSON_INBOX;
}
