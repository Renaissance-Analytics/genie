import type { DevicesUnread } from '../core/paired-devices-notice.js';
import type { DriveMode } from '../core/connected-here.js';
import type { MachineLockView } from '../core/machine-lock.js';
import type { PairRequest } from '../core/pair-confirm.js';
import type { PinEnded } from '../core/remote.js';
import type { RemoteAccessEvent, RemoteAccessStatus } from './remote-access-host.js';
import type { Device } from './remote-devices.js';
import { type RemoteHost } from './remote-host.js';

/**
 * REMOTE ACCESS, READ AND DRIVEN FROM A WINDOW (Tynn #409, host split P5d.1): the client side of `genie.remote-access`.
 * The listener, the paired devices, the PIN, the pair prompts, the baton and the lock are genie-host's
 * (remote-access-host.ts); Settings → Workstation reads them here and drives them through `engine.remoteAccess`. The
 * window forwards no events: it is one of genie-host's connections (Tynn #898 step 2d-4b).
 */

/** What Settings → Workstation reads of remote access: genie-host's, through this replica. */
export interface RemoteAccessView {
    readonly hostName: string;
    url(): string | null;
    unavailable(): string | null;
    locked(): boolean;
    /** A cloud machine, which is never locked (Tynn #1323). */
    neverLocks?(): boolean;
    /** Remote access cannot be turned off there (Tynn #1567). */
    alwaysOn?(): boolean;
    /** This machine is locked at Tynn (Tynn #1351). */
    machineLock?(): MachineLockView | null;
    /** genie-host knows `askLock` (Tynn #1355). */
    asksLock?(): boolean;
    activePin(): { code: string; expiresAt: number; replaces?: string | undefined } | null;
    /** Why the last PIN went without pairing (Tynn #751). */
    pinEnded?(): PinEnded | null;
    devices(): Device[];
    /** Why the list of paired devices cannot be read now (Tynn #1733). */
    devicesUnread?(): DevicesUnread | null;
    /** Reads it again: rejects, in words, when it still cannot be. */
    readDevicesAgain?(): Promise<unknown>;
    connections(): ReturnType<RemoteHost['connections']>;
    issuePin(options?: { replaces?: string }): unknown;
    revokeDevice(id: string): boolean | Promise<boolean>;
    lock(): unknown;
    /** Ask Tynn now whether this machine is still locked (Tynn #1355): rejects, in words, when it does not answer. */
    askLock?(): Promise<unknown>;
    unlock(): unknown;
    /** Watch only, or full control, for one connected person (Tynn #732). */
    setMode(label: string, mode: DriveMode): unknown;
    /** Take or refuse mail from the agents of the person behind that connection (Tynn #1268). */
    setAgentMail(connectionId: string, on: boolean): unknown;
    onChange(listener: () => void): () => void;
}

/** "Pair this device?": what waits for Allow. */
export interface PairingView {
    requests(): PairRequest[];
    answer(id: string, allow: boolean): { ok: true } | { ok: false; reason: string } | Promise<{ ok: true } | { ok: false; reason: string }>;
    onChange(listener: () => void): () => void;
}

type Call = (method: string, args: unknown[]) => Promise<unknown>;

export class RemoteAccessReplica implements RemoteAccessView {
    readonly hostName: string;
    readonly pairing: PairingView;
    readonly #call: Call;
    readonly #listeners = new Set<() => void>();
    #status: RemoteAccessStatus;

    constructor(hostName: string, call: Call) {
        this.hostName = hostName;
        this.#call = call;
        this.#status = { host: hostName, url: null, unavailable: 'asking genie-host', locked: false, pin: null, devices: [], connections: [], pairRequests: [] };
        const self = this;
        this.pairing = {
            requests: () => [...self.#status.pairRequests],
            answer: async (id, allow) => (await self.#call('answerPair', [id, allow])) as { ok: true } | { ok: false; reason: string },
            onChange: (listener) => self.onChange(listener),
        };
    }

    /** Ask genie-host for the status now (at link-up). */
    async refresh(): Promise<void> {
        this.#rebase((await this.#call('status', [])) as RemoteAccessStatus);
    }

    url(): string | null { return this.#status.url; }
    unavailable(): string | null { return this.#status.unavailable; }
    locked(): boolean { return this.#status.locked; }
    neverLocks(): boolean { return this.#status.neverLocks === true; }
    alwaysOn(): boolean { return this.#status.alwaysOn === true; }
    machineLock(): MachineLockView | null { return this.#status.machineLock ?? null; }
    asksLock(): boolean { return this.#status.asksLock === true; }
    activePin(): { code: string; expiresAt: number; replaces?: string | undefined } | null { return this.#status.pin; }
    pinEnded(): PinEnded | null { return this.#status.pinEnded ?? null; }
    devicesUnread(): DevicesUnread | null { return this.#status.devicesUnread ?? null; }
    readDevicesAgain(): Promise<unknown> { return this.#call('readDevices', []); }
    devices(): Device[] { return [...this.#status.devices]; }
    connections(): RemoteAccessStatus['connections'] { return [...this.#status.connections]; }

    issuePin(options: { replaces?: string } = {}): Promise<unknown> { return this.#call('issuePin', [options]); }
    async revokeDevice(id: string): Promise<boolean> { return (await this.#call('revokeDevice', [id])) === true; }
    lock(): Promise<unknown> { return this.#call('lock', []); }
    askLock(): Promise<unknown> { return this.#call('askLock', []); }
    unlock(): Promise<unknown> { return this.#call('unlock', []); }
    setMode(label: string, mode: DriveMode): Promise<unknown> { return this.#call('setMode', [label, mode]); }
    setAgentMail(connectionId: string, on: boolean): Promise<unknown> { return this.#call('setAgentMail', [connectionId, on]); }
    /** The listener follows `remote_access` (genie-host applies it); Restart from Settings. */
    apply(): Promise<void> { return this.#call('apply', []).then(() => undefined); }
    restart(): Promise<void> { return this.#call('restart', []).then(() => undefined); }

    onChange(listener: () => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }

    /** genie-host said the status changed. */
    deliver(event: RemoteAccessEvent): void {
        this.#rebase(event.status);
    }


    #rebase(status: RemoteAccessStatus): void {
        this.#status = status;
        for (const l of [...this.#listeners]) l();
    }
}
