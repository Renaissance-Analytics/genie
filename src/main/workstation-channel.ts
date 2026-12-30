import { socketUrlFor } from '../core/pusher.js';
import type { SocketLike } from './issue-watch-client.js';
import { PusherLink } from './pusher-link.js';

/**
 * WHAT TYNN SAYS TO THIS WORKSTATION, whoever is or is not signed in (Tynn #1556): its own channel, `private-workstation.<id>`,
 * signed for with the workstation's key, so a cloud workstation listens the same way. Each part of Genie names the events it
 * wants with `on`; nothing here knows what they mean.
 *
 * An event is a doorbell. What was rung while the socket was down is not repeated, so `onLive` runs at every (re)connect, and
 * whoever listens reads its own state again then.
 */
export interface WorkstationChannelPorts {
    /** This workstation in Tynn, or null while it is none. */
    readonly workstation: () => string | null;
    /** A call signed with the workstation's key, under `/api/v1/workstations/{id}`. Throws when Tynn is not reached. */
    readonly request: (method: 'GET' | 'POST', path: string, body?: unknown) => Promise<{ readonly status: number; readonly body: unknown }>;
    readonly socket: (url: string) => SocketLike;
    /** Run `fn` after `ms`; answers a cancel. */
    readonly schedule: (fn: () => void, ms: number) => () => void;
    readonly log?: (line: string) => void;
}

export const CHANNEL_RETRY_MS = 5_000;
export const CHANNEL_RETRY_MAX_MS = 300_000;

export class WorkstationChannel {
    readonly #ports: WorkstationChannelPorts;
    readonly #listeners = new Map<string, Set<(data: unknown) => void>>();
    readonly #onLive = new Set<() => void>();
    readonly #onDown = new Set<() => void>();
    #link: PusherLink | null = null;
    #cancelRetry: (() => void) | null = null;
    #failures = 0;
    /** Bumped by start and stop: whatever was under way before does nothing after. */
    #generation = 0;

    constructor(ports: WorkstationChannelPorts) {
        this.#ports = ports;
    }

    /** Hear one event by its name. Answers how to stop hearing it. */
    on(event: string, listener: (data: unknown) => void): () => void {
        const set = this.#listeners.get(event) ?? new Set();
        this.#listeners.set(event, set);
        set.add(listener);
        return () => { set.delete(listener); };
    }

    onLive(listener: () => void): () => void {
        this.#onLive.add(listener);
        return () => { this.#onLive.delete(listener); };
    }

    /** It was live and is not any more. A dial that never got through is no such thing. */
    onDown(listener: () => void): () => void {
        this.#onDown.add(listener);
        return () => { this.#onDown.delete(listener); };
    }

    /** Also after the workstation became one, or became another. */
    start(): void {
        this.stop();
        this.#failures = 0;
        void this.#connect(this.#generation);
    }

    stop(): void {
        this.#generation += 1;
        this.#cancelRetry?.();
        this.#cancelRetry = null;
        const link = this.#link;
        this.#link = null;
        link?.close();
    }

    async #connect(generation: number): Promise<void> {
        const id = this.#ports.workstation();
        if (id === null) return;
        const channel = `private-workstation.${id}`;
        let socket: SocketLike;
        try {
            const config = await this.#ports.request('GET', '/broadcasting-config');
            if (generation !== this.#generation) return;
            const url = config.status === 200 && config.body !== null && typeof config.body === 'object' ? socketUrlFor(config.body) : null;
            if (url === null) return this.#retry(generation, `Tynn gave no push address (HTTP ${config.status})`);
            socket = this.#ports.socket(url);
        } catch (error) {
            return this.#retry(generation, `Tynn could not be reached: ${(error as Error).message}`);
        }
        let live = false;
        const link: PusherLink = new PusherLink(socket, this.#ports.schedule, {
            onEstablished: (socketId) => { void this.#sign(link, channel, socketId); },
            onSubscribed: (subscribed) => {
                if (subscribed !== channel) return;
                this.#failures = 0;
                live = true;
                this.#ring(this.#onLive, undefined);
            },
            onSubscriptionRefused: (refused, reason) => { if (refused === channel) link.fail(reason); },
            onEvent: (frame) => { if (frame.channel === channel) this.#ring(this.#listeners.get(frame.event) ?? [], frame.data); },
            onEnded: (reason) => {
                this.#link = null;
                if (live) this.#ring(this.#onDown, undefined);
                this.#retry(generation, reason);
            },
        });
        this.#link = link;
    }

    async #sign(link: PusherLink, channel: string, socketId: string): Promise<void> {
        link.expectSubscribe(channel);
        try {
            const { status, body } = await this.#ports.request('POST', '/broadcasting-auth', { socket_id: socketId, channel_name: channel });
            if (!link.active) return;
            const auth = (body as { auth?: unknown } | null)?.auth;
            if (status !== 200 || typeof auth !== 'string' || auth === '') return link.fail(`Tynn did not sign the channel (HTTP ${status})`);
            link.subscribe(channel, auth);
        } catch (error) {
            link.fail(`Tynn could not sign the channel: ${(error as Error).message}`);
        }
    }

    /** One listener that throws stops neither the others nor the socket. */
    #ring<T>(listeners: Iterable<(data: T) => void>, data: T): void {
        for (const listener of [...listeners]) {
            try {
                listener(data);
            } catch (error) {
                this.#ports.log?.(`a listener on the workstation's channel failed: ${(error as Error).message}`);
            }
        }
    }

    #retry(generation: number, reason: string | null): void {
        if (generation !== this.#generation) return;
        if (reason !== null) this.#ports.log?.(`the workstation's channel is down: ${reason}`);
        const pause = Math.min(CHANNEL_RETRY_MS * 2 ** this.#failures, CHANNEL_RETRY_MAX_MS);
        this.#failures += 1;
        this.#cancelRetry?.();
        this.#cancelRetry = this.#ports.schedule(() => { void this.#connect(generation); }, pause);
    }
}
