import type { DockerView } from '../core/docker-keeper.js';
import type { DockerAvailability } from '../core/engine-reconcile.js';
import type { DockerHow, GenieMailSetup, GenieMailStep } from '../core/genie-mail-inbox.js';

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

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class MailSetup {
    readonly #p: MailSetupPorts;
    readonly #listeners = new Set<() => void>();
    readonly #offDocker: () => void;
    #view: GenieMailSetup | null = null;
    #running: Promise<void> | null = null;
    /** Docker is what it waits for; it goes on once Docker answers. */
    #waiting = false;
    /** Which wait is current: an older wait's asking ends when a newer one starts. */
    #wait = 0;
    #closed = false;

    constructor(ports: MailSetupPorts) {
        this.#p = ports;
        this.#offDocker = ports.docker.onChange(() => this.#dockerMoved());
    }

    /** What stands between the person and their Genie Mail; `null` = nothing. */
    view(): GenieMailSetup | null { return this.#view; }

    onChange(listener: () => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }

    /**
     * The Inbox was opened and there is no Mailpit to read (`person`: its button was pressed). Resolves once there is something
     * to show, not once the set-up is done.
     */
    async open(by: 'inbox' | 'person'): Promise<void> {
        if (this.#closed || this.#running) return;
        if (this.#p.personStopped()) {
            if (by !== 'person') { this.#set({ state: 'stopped' }); return; }
            await this.#p.forgetStopped();
        }
        if (!(await this.#dockerAnswers()) || this.#running || this.#closed) return;
        this.#run();
    }

    close(): void {
        this.#closed = true;
        this.#waiting = false;
        this.#wait += 1;
        this.#offDocker();
        this.#listeners.clear();
    }

    /** True when Docker answers. Otherwise what is wrong with it is shown, and waited for. */
    async #dockerAnswers(): Promise<boolean> {
        const docker = await this.#p.docker.look();
        if (docker.ok) return true;
        if (this.#closed) return false;
        this.#showDocker(docker.reason);
        this.#waiting = true;
        void this.#askAgain(++this.#wait);
        return false;
    }

    #showDocker(reason: string): void {
        const v = this.#p.docker.view();
        if (v?.state === 'starting') { this.#step('docker', v.since); return; }
        const down = { canStart: v?.canStart ?? false, reason: v?.reason ?? reason };
        this.#set({ state: 'docker', how: this.#p.docker.how(down), reason: down.reason });
    }

    /** Docker was started, came up, or did not (the keeper says each): shown, and gone on from. */
    #dockerMoved(): void {
        if (!this.#waiting || this.#closed) return;
        const v = this.#p.docker.view();
        if (v !== null) { this.#showDocker(''); return; }
        this.#waiting = false;
        this.#wait += 1;
        if (!this.#running) this.#run();
    }

    /** A Docker started elsewhere is not always told of at once: asked, until it answers or the asks run out. */
    async #askAgain(wait: number): Promise<void> {
        for (let i = 0; i < DOCKER_ASKS; i += 1) {
            await this.#p.sleep(DOCKER_ASK_MS);
            if (this.#wait !== wait || !this.#waiting) return;
            const docker = await this.#p.docker.look();
            if (this.#wait !== wait || !this.#waiting) return;
            // The keeper's own notice has usually gone on already; this is for the one it had nothing new to say of.
            if (docker.ok) { this.#waiting = false; if (!this.#running) this.#run(); return; }
        }
    }

    #run(): void {
        this.#step('start');
        this.#running = (async () => {
            try {
                await this.#p.ensureMail((step) => this.#step(step));
                const end = this.#p.now() + MAIL_ANSWERS_MS;
                while (!(await this.#p.answers().catch(() => false))) {
                    if (this.#closed) return;
                    if (this.#p.now() >= end) throw new Error(`Mailpit was started, and it did not answer within ${MAIL_ANSWERS_MS / 1000} seconds`);
                    await this.#p.sleep(MAIL_ASK_MS);
                }
                this.#running = null;
                this.#set(null);
            } catch (error) {
                this.#running = null;
                this.#p.log(`Genie Mail could not be set up: ${words(error)}`);
                // Docker went away under it: that is what is said, and waited for.
                if ((await this.#dockerAnswers().catch(() => true)) && !this.#running) this.#set({ state: 'failed', reason: words(error) });
            }
        })();
    }

    #step(step: GenieMailStep, since: number = this.#p.now()): void {
        if (this.#view?.state === 'working' && this.#view.step === step) return;
        this.#set({ state: 'working', step, since });
    }

    #set(view: GenieMailSetup | null): void {
        if (this.#closed || JSON.stringify(view) === JSON.stringify(this.#view)) return;
        this.#view = view;
        for (const l of [...this.#listeners]) l();
    }
}
