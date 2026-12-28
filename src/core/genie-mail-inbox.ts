import type { GenieMailDone, GenieMailGroup, GenieMailWhose, MailShow } from './genie-mail-keep.js';
import type { MailBodies, MailHeader, MailSent } from './mail-source.js';

/**
 * THE SIDEBAR INBOX IS GENIE MAIL (Tynn #1135; the owner, 2026-12-18: "The fucking Inbox is for the genie hosted
 * mailpit!!! Not a fucking user directed AgentInbox"). What the person's Inbox shows: the mail Genie's hosted
 * (shared) Mailpit caught, every workspace's, newest first, with Mailpit's own unread count. Read by the HOST
 * (main/feature-mail.ts) through the Mailpit API Genie Mail G6 already reads; the window is a dumb terminal over it.
 *
 * Not the AgentInbox: mail an agent wrote to the person never appears here, and since #1135 an agent cannot write any
 * (main/mcp-tools.ts refuses `agentinbox send` to the person).
 *
 * A mail with HTML opens as it looks (Tynn #1247), its text beside it. The host hands its HTML over as it is and fetches
 * nothing for it; the window makes it safe to look at (renderer/mail-html.ts), and asks for its remote pictures only when the
 * person does (main/mail-pictures.ts).
 */

/** How many messages the Inbox lists, newest first. Older ones are in Mailpit's own web inbox (mail.gen). */
export const GENIE_MAIL_LIST_MAX = 100;

/** The most HTML a mail is drawn from, in characters. */
export const MAIL_HTML_MAX = 1024 * 1024;
/** A mail's pictures: bytes of one and of all, how many, and how long one and all may take. */
export const MAIL_PICTURE_LIMITS = { each: 2 * 1024 * 1024, total: 8 * 1024 * 1024, count: 40, oneMs: 15_000, allMs: 30_000 } as const;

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
    /** Its text: the sender's, or the one Mailpit wrote from its HTML (which of them, it does not say); '' when that has no words. */
    readonly text: string;
    /** It has HTML and no text, not even one Mailpit could write from it. */
    readonly htmlOnly: boolean;
    /** Its HTML, as the mail has it: anybody's markup, for renderer/mail-html.ts only. Absent = none, or a host before #1247. */
    readonly html?: string;
    /** It has HTML of more than MAIL_HTML_MAX, which is not sent. */
    readonly htmlTooLarge?: boolean;
    /** The pictures in the mail itself that its HTML draws: `data:` by content id. */
    readonly inline?: Readonly<Record<string, string>>;
    /** For an `htmlOnly` one: `mail.gen` leads to the Mailpit that holds it (Tynn #1242). Absent = it does not, and is not named. */
    readonly webInbox?: boolean;
    readonly attachmentFiles: ReadonlyArray<GenieMailAttachment>;
    /** Its text is longer than MAIL_TEXT_MAX: this is the start of it. */
    readonly textCut?: boolean;
    /** What else it says of itself (Tynn #498). Absent = a host before it, which hands out no source and no files either. */
    readonly details?: GenieMailDetails;
}

/** `part`: its name in the mail, to ask for it by. `inline`: the mail's own HTML can draw it. These and `type` are absent from a host before Tynn #498. */
export interface GenieMailAttachment { readonly name: string; readonly size: number; readonly type?: string; readonly part?: string; readonly inline?: boolean }

export interface GenieMailDetails {
    readonly bcc: readonly string[];
    readonly replyTo: readonly string[];
    readonly returnPath: string;
    readonly messageId: string;
    /** Of the whole mail, in bytes. */
    readonly size: number;
    /** Which bodies the app wrote. */
    readonly bodies: MailBodies;
    /** Which of three headers the app sent; `null` = not known. */
    readonly sent: MailSent | null;
}

/** A mail's source: the first MAIL_RAW_SHOWN of it (`cut`: there is more), and its headers in the order they came. */
export interface GenieMailSource { readonly id: string; readonly raw: string; readonly cut: boolean; readonly headers: readonly MailHeader[] }
/** One piece of a mail's file: of an attachment (`part`), or of the mail itself (`null`). `next`: where the next one starts; `null` = it was the last. */
export interface GenieMailFile { readonly id: string; readonly part: string | null; readonly base64: string; readonly next: number | null }

/**
 * GENIE MAIL BEING SET UP (Tynn #1242): Genie makes and starts its own shared Mailpit when the person opens the Inbox.
 * What stands between them and it now, for the Inbox to draw; the host works it out (main/mail-setup.ts).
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
    /** How many of those are unread. This and the next two are absent while there is no mail, and from a Genie before Tynn #1431. */
    readonly unread?: number | undefined;
    /** Whose mail the items are; `null` = all of it. */
    readonly show?: MailShow | undefined;
    /** The workspaces that have mail, and what is no workspace's: every mail counted, not only the items. */
    readonly groups?: readonly GenieMailGroup[] | undefined;
    /** Why there is nothing to list, in words. Absent = it was read. */
    readonly problem?: string | undefined;
    /** Nobody chose yet how long mail is kept (Tynn #1431): asked once, over the list. `older`: how many are older than `days`. Absent = chosen. */
    readonly askKeep?: { readonly days: number; readonly older: number } | undefined;
    /** Genie Mail is not ready yet, and this is what stands in the way (Tynn #1242). */
    readonly setup?: GenieMailSetup | undefined;
}

/** A mail's remote pictures, once the person asked for them: `data:` by the address the mail has. One that did not come is not in it. */
export interface GenieMailPictures { readonly id: string; readonly pictures: Readonly<Record<string, string>> }

/** The snapshot's mail section. `list`, `message`, `pictures`, `source`, `file`, `whose` and `done` are answers to the action that asked, never pushed. */
export interface GenieMailSection {
    /** Mailpit's unread count; null when it is not known (no Genie Mail, or not read yet) — never a made-up 0. */
    readonly unread: number | null;
    /** A shared Mailpit is there to read. */
    readonly available: boolean;
    /** Bumped each time mail arrives or is deleted, and when Genie Mail becomes ready: an open Inbox lists again. */
    readonly changed: number;
    /** Genie Mail being set up, as it stands now (Tynn #1242); absent/null = nothing is under way or in the way. */
    readonly setup?: GenieMailSetup | null;
    readonly list?: GenieMailList | null;
    readonly message?: GenieMailMessage | null;
    readonly pictures?: GenieMailPictures | null;
    readonly source?: GenieMailSource | null;
    readonly file?: GenieMailFile | null;
    /** Every mail, by workspace (Tynn #1431). */
    readonly whose?: GenieMailWhose | null;
    /** What came of deleting, or of marking read; `list` comes with it. */
    readonly done?: GenieMailDone | null;
}
