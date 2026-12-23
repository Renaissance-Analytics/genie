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
    /** For an `htmlOnly` one: `mail.gen` leads to the Mailpit that holds it (Tynn #1242). Absent = it does not, and is not named. */
    readonly webInbox?: boolean;
    readonly attachmentFiles: ReadonlyArray<{ readonly name: string; readonly size: number }>;
}

/**
 * GENIE MAIL BEING SET UP (Tynn #1242): Genie makes and starts its own shared Mailpit when the person opens the Inbox.
 * What stands between them and it now, for the drawer to draw; the host works it out (main/mail-setup.ts).
 *  - `working`: Genie is on it; `step` is what it does now, `since` when that began;
 *  - `docker`: Docker is not running (or not here), and `how` is what the one button does about it;
 *  - `stopped`: the person stopped Genie's Mailpit in Services, so only they start it;
 *  - `failed`: it did not work, and why.
 */
export type GenieMailSetup =
    | { readonly state: 'working'; readonly step: GenieMailStep; readonly since: number }
    | { readonly state: 'docker'; readonly how: DockerHow; readonly reason: string }
    | { readonly state: 'stopped' }
    | { readonly state: 'failed'; readonly reason: string };
export type GenieMailStep = 'docker' | 'download' | 'start';
/** `start`: Genie starts it. `password`: a system service, whose start asks for the password. `install`: it is not here. */
export type DockerHow = 'start' | 'password' | 'install';

/** What the button does about a Docker that does not answer (core/docker-keeper.ts `canStart`; Linux's own engine is a system service). */
export function dockerHow(input: { readonly canStart: boolean; readonly installed: boolean; readonly platform: string }): DockerHow {
    if (input.canStart) return 'start';
    return input.installed && input.platform === 'linux' ? 'password' : 'install';
}

/** The same in one line, for a window too old to draw it. */
export function setupWords(s: GenieMailSetup): string {
    switch (s.state) {
        case 'working': return 'Setting up Genie Mail. Open the Inbox again in a moment.';
        case 'docker': return s.how === 'install' ? 'Genie Mail needs Docker, which is not installed.' : 'Genie Mail needs Docker, which is not running.';
        case 'stopped': return 'Genie Mail is stopped. Start Mailpit in Services.';
        case 'failed': return `Genie Mail could not be set up: ${s.reason}`;
    }
}

export interface GenieMailList {
    readonly items: readonly GenieMailItem[];
    /** How many Mailpit holds in all. */
    readonly total: number;
    /** Why there is nothing to list, in words. Absent = it was read. */
    readonly problem?: string | undefined;
    /** Genie Mail is not ready yet, and this is what stands in the way (Tynn #1242). */
    readonly setup?: GenieMailSetup | undefined;
}

/** The snapshot's mail section. `list` and `message` are answers to the action that asked, never pushed. */
export interface GenieMailSection {
    /** Mailpit's unread count; null when it is not known (no Genie Mail, or not read yet) — never a made-up 0. */
    readonly unread: number | null;
    /** A shared Mailpit is there to read. */
    readonly available: boolean;
    /** Bumped each time mail arrives, and when Genie Mail becomes ready: an open drawer lists again. */
    readonly changed: number;
    /** Genie Mail being set up, as it stands now (Tynn #1242); absent/null = nothing is under way or in the way. */
    readonly setup?: GenieMailSetup | null;
    readonly list?: GenieMailList | null;
    readonly message?: GenieMailMessage | null;
}
