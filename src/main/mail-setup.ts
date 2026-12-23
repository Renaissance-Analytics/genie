import type { DockerView } from '../core/docker-keeper.js';
import type { DockerAvailability } from '../core/engine-reconcile.js';
import type { DockerHow, GenieMailSetup } from '../core/genie-mail-inbox.js';

/**
 * GENIE MAIL SETS ITSELF UP (Tynn #1242). The owner, 2026-12-23, over an Inbox that said its Mailpit was missing: Genie makes
 * and starts its own. A workstation whose only shared Mailpit came from Genie 1 had none of Genie's, and nothing made one.
 *
 * `open` is called when the Inbox finds no Mailpit to read. It makes or starts Genie's own (service-registry.ts `ensureMail`),
 * waits until it answers, and says each step. One run at a time, however many windows ask.
 *
 *  - DOCKER IS NOT OPENED BY LOOKING AT AN INBOX: down, it says so, and the window's one button starts it. Once Docker
 *    answers, whoever started it, the set-up goes on by itself.
 *  - A Mailpit THE PERSON STOPPED in Services stays stopped until they start it.
 *  - No workspace's mail settings change: that is `ensureMail`'s to hold.
 */
export interface MailSetupPorts {
    /** The person stopped Genie's own Mailpit in Services. */
    readonly personStopped: () => boolean;
    /** They want it again. */
    readonly forgetStopped: () => Promise<void>;
    readonly ensureMail: (onStep: (step: 'download' | 'start') => void) => Promise<void>;
    /** One read of Genie's own Mailpit: true once it answers. */
    readonly answers: () => Promise<boolean>;
    readonly docker: {
        /** Asked now, starting nothing (core/docker-keeper.ts `look`). */
        readonly look: () => Promise<DockerAvailability>;
        readonly view: () => DockerView | null;
        readonly onChange: (listener: () => void) => () => void;
        readonly how: (down: { readonly canStart: boolean; readonly reason: string }) => DockerHow;
    };
    readonly now: () => number;
    readonly sleep: (ms: number) => Promise<void>;
    readonly log: (line: string) => void;
}

/** How long a started Mailpit is given to answer, and how often it is asked. */
export const MAIL_ANSWERS_MS = 60_000;
export const MAIL_ASK_MS = 500;
/** While the Inbox waits for Docker it is asked again this often, this many times (10 minutes); after that Docker's own event stream says it. */
export const DOCKER_ASK_MS = 5_000;
export const DOCKER_ASKS = 120;

/** Not built yet: the shape its tests and callers use. */
export class MailSetup {
    constructor(_ports: MailSetupPorts) {}
    view(): GenieMailSetup | null { return null; }
    onChange(_listener: () => void): () => void { return () => {}; }
    async open(_by: 'inbox' | 'person'): Promise<void> {}
    close(): void {}
}
