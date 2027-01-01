import { createHash } from 'node:crypto';
import { lstat, readFile, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { DAY_MS, DEVICE_EXPIRY_DAYS } from '../core/device-expiry.js';
import type { DevicesLost, DevicesUnread } from '../core/paired-devices-notice.js';
import { runtimeDir } from './paths.js';
import { readWhenLetGo, whyNot } from './persons-file.js';
import { makePrivate, PRIVATE_FILE, reportFlush, writeJsonAtomic } from './store.js';

/**
 * PAIRED DEVICES (§6.8) — the phones and laptops that read a PIN off this screen once. Each holds a
 * token; the host stores only its hash, so the file on disk is not a key ring. Pairing is the
 * OWNER's act (the PIN is on the host's own screen), so a paired device is the owner's device.
 */

export interface Device {
    readonly id: string;
    readonly label: string;
    readonly pairedAt: string;
    readonly lastSeenAt: string;
    /** When this pairing lapses unless the device connects first (lastSeenAt + the idle limit). */
    readonly expiresAt: string;
}

interface DeviceRecord {
    readonly id: string;
    readonly label: string;
    readonly pairedAt: string;
    readonly lastSeenAt: string;
    readonly tokenHash: string;
}

interface DevicesFile {
    devices: DeviceRecord[];
}

/** The list as Genie writes it, or `null`: then the file is damaged. */
function devicesIn(text: string): DevicesFile | null {
    let value: unknown;
    try { value = JSON.parse(text); } catch { return null; }
    const devices = (value as Partial<DevicesFile> | null)?.devices;
    const whole = (d: Partial<DeviceRecord> | null): boolean => typeof d?.id === 'string' && typeof d.label === 'string' && typeof d.tokenHash === 'string'
        && !Number.isNaN(Date.parse(String(d.pairedAt))) && !Number.isNaN(Date.parse(String(d.lastSeenAt)));
    return Array.isArray(devices) && devices.every(whole) ? { devices } : null;
}

function lostIn(text: string): DevicesLost | null {
    try {
        const v = JSON.parse(text) as Partial<DevicesLost> | null;
        return typeof v?.at === 'string' && !Number.isNaN(Date.parse(v.at)) && typeof v.kept === 'string' ? { at: v.at, kept: v.kept } : null;
    } catch { return null; }
}

const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const hash = (token: string): string => createHash('sha256').update(token).digest('hex');

/**
 * A paired device that has not connected for this long is no longer paired: its token is refused and Settings stops
 * listing it. Sliding — every connection renews it — so a phone in use never re-pairs; a lost one stops working on its
 * own. 90 days since the owner's 2026-10-31 decision (q_8c07b142); genie#1349 had 30. Genie 1's tokens never expired.
 */
export const DEVICE_IDLE_MS = DEVICE_EXPIRY_DAYS * DAY_MS;

/** How soon after a read a device that connects has the list read once more (Tynn #1733). */
const KNOCK_READ_MS = 5_000;

/** What a token is: a paired device (now renewed), a pairing that lapsed, or nothing this host ever paired. */
export type TokenCheck = { ok: true; device: Device } | { ok: false; expired: boolean };

export class DeviceStore {
    readonly #file: string;
    readonly #now: () => number;
    readonly #random: () => string;
    readonly #idleMs: number;
    #data: DevicesFile = { devices: [] };
    /** Why the list is not known now (Tynn #1733): nobody is let in by it, and it is not written. */
    #unread: DevicesUnread | null = null;
    /** A damaged list that was kept aside, until the person closes the notice of it. */
    #lost: DevicesLost | null = null;
    #reading: Promise<void> | null = null;
    #readAt = 0;
    /** Token hashes whose pairing lapsed while this process ran — so the device is told it EXPIRED, not that it is unknown. */
    readonly #lapsed = new Set<string>();
    /** Writes are serialized and awaitable: a caller that is about to leave (or a test about to delete the dir) awaits `flushed()`. */
    #pending: Promise<void> = Promise.resolve();

    private constructor(file: string, deps: { now: () => number; random: () => string; idleMs?: number }) {
        this.#file = file;
        this.#now = deps.now;
        this.#random = deps.random;
        this.#idleMs = deps.idleMs ?? DEVICE_IDLE_MS;
    }

    static async open(userData: string, deps: { now: () => number; random: () => string; idleMs?: number }): Promise<DeviceStore> {
        const store = new DeviceStore(join(runtimeDir(userData), 'remote-devices.json'), deps);
        store.#lost = await readFile(store.#lostFile, 'utf8').then(lostIn, () => null);
        await store.#readNow();
        return store;
    }

    /** Why the list cannot be read now; `null` = it is known. */
    unread(): DevicesUnread | null { return this.#unread; }

    /** The damaged list the person is still to be told of. */
    lost(): DevicesLost | null { return this.#lost; }

    /** The person read that a list was damaged. The damaged file stays. */
    async dismissLost(): Promise<boolean> {
        if (this.#lost === null) return false;
        try { await rm(this.#lostFile, { force: true }); } catch (error) { throw new Error(`Genie's note of this ${whyNot('written', error)}, so it would come back.`); }
        this.#lost = null;
        return true;
    }

    /**
     * THE LIST, READ (Tynn #1733): as Genie starts, and again when it could not be read then. It never ends the host. A damaged list is
     * kept aside whole and a new one begins. One that cannot be read says nothing about who is paired, so nobody is, and it is left as it is.
     * ONCE IT IS KNOWN IT IS NOT READ AGAIN: what is here is newer than the file, where a change may not be written yet.
     */
    readAgain(): Promise<void> {
        return this.#unread === null ? this.#reading ?? Promise.resolve() : this.#readNow();
    }

    #readNow(): Promise<void> {
        return (this.#reading ??= this.#read().finally(() => { this.#reading = null; this.#readAt = this.#now(); }));
    }

    /** The same for a device at the door: together with others, and not again for `KNOCK_READ_MS`, so knocking cannot keep the disk busy. */
    async readForDevice(): Promise<void> {
        const since = this.#now() - this.#readAt;
        if (this.#reading === null && since >= 0 && since < KNOCK_READ_MS) return;
        await this.readAgain();
    }

    async #read(): Promise<void> {
        await makePrivate(this.#file);
        let text: string;
        try { text = (await readWhenLetGo(this.#file)).toString('utf8'); } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') { this.#unread = null; return; }
            return this.#cannot(whyNot('read', error), said(error));
        }
        const kept = devicesIn(text);
        if (kept === null) return this.#keepAside();
        this.#data = kept;
        this.#unread = null;
    }

    #cannot(why: string, log: string): void {
        if (this.#unread?.why === why) return;
        this.#unread = { why, since: this.#unread?.since ?? this.#now() };
        console.error(`[genie] the list of paired devices is not known, so no paired device gets in: ${log}`);
    }

    /** Written down first, then kept aside: a Genie that ends in between finds the damaged list again. */
    async #keepAside(): Promise<void> {
        let at = this.#now();
        while (await lstat(`${this.#file}.corrupt-${at}`).then(() => true, () => false)) at += 1;
        const aside = `${this.#file}.corrupt-${at}`, before = this.#lost;
        const lost: DevicesLost = { at: new Date(at).toISOString(), kept: basename(aside) };
        await writeJsonAtomic(this.#lostFile, lost, PRIVATE_FILE).catch((error: unknown) => { console.error(`[genie] that the list of paired devices was damaged is said until Genie closes only: ${said(error)}`); });
        try { await rename(this.#file, aside); } catch (error) {
            // It stays where it is, so nothing is written over it.
            await (before === null ? rm(this.#lostFile, { force: true }) : writeJsonAtomic(this.#lostFile, before, PRIVATE_FILE)).catch(() => undefined);
            return this.#cannot('is damaged, and Genie could not move it aside', said(error));
        }
        console.error(`[genie] the list of paired devices was damaged and is kept as ${aside}; the devices must be paired again`);
        this.#lost = lost;
        this.#unread = null;
    }

    get #lostFile(): string { return join(dirname(this.#file), 'remote-devices-lost.json'); }

    /**
     * A store of NO devices that writes nothing (Tynn #409): a window linked to genie-host keeps a remote host for its own
     * protocol door only, and the paired devices are genie-host's (one writer of remote-devices.json).
     */
    static memory(deps: { now: () => number; random: () => string }): DeviceStore {
        return new DeviceStore('', deps);
    }

    /** Mint a token for a device that just proved it read the PIN. The token is returned ONCE; only its hash is kept. */
    pair(label: string): { device: Device; token: string } {
        const token = this.#random();
        const at = new Date(this.#now()).toISOString();
        const record: DeviceRecord = { id: `dev_${hash(token).slice(0, 12)}`, label, pairedAt: at, lastSeenAt: at, tokenHash: hash(token) };
        this.#data.devices.push(record);
        reportFlush(this.#flush(), 'the remote devices store');
        return { device: this.#view(record), token };
    }

    /** A connection presenting a token: the device it pairs, renewed for another idle period — or why not. */
    check(token: string): TokenCheck {
        this.#expire();
        const h = hash(token);
        const record = this.#data.devices.find((d) => d.tokenHash === h);
        if (!record) return { ok: false, expired: this.#lapsed.has(h) };
        const seen = { ...record, lastSeenAt: new Date(this.#now()).toISOString() };
        this.#data.devices = this.#data.devices.map((d) => (d.id === record.id ? seen : d));
        reportFlush(this.#flush(), 'the remote devices store');
        return { ok: true, device: this.#view(seen) };
    }

    byToken(token: string): Device | null {
        const r = this.check(token);
        return r.ok ? r.device : null;
    }

    list(): Device[] {
        this.#expire();
        return this.#data.devices.map((d) => this.#view(d));
    }

    #view(r: DeviceRecord): Device {
        return { id: r.id, label: r.label, pairedAt: r.pairedAt, lastSeenAt: r.lastSeenAt, expiresAt: new Date(Date.parse(r.lastSeenAt) + this.#idleMs).toISOString() };
    }

    /** Drop every device unseen for longer than the idle limit, and write that down. */
    #expire(): void {
        const now = this.#now();
        const kept = this.#data.devices.filter((d) => now - Date.parse(d.lastSeenAt) <= this.#idleMs);
        if (kept.length === this.#data.devices.length) return;
        for (const d of this.#data.devices) if (!kept.includes(d)) this.#lapsed.add(d.tokenHash);
        this.#data.devices = kept;
        reportFlush(this.#flush(), 'the remote devices store');
    }

    revoke(id: string): boolean {
        const before = this.#data.devices.length;
        this.#data.devices = this.#data.devices.filter((d) => d.id !== id);
        if (this.#data.devices.length === before) return false;
        reportFlush(this.#flush(), 'the remote devices store');
        return true;
    }

    /** Resolves once every write so far has landed. */
    flushed(): Promise<void> {
        return this.#pending;
    }

    #flush(): Promise<void> {
        if (this.#file === '' || this.#unread !== null) return this.#pending;
        const snapshot: DevicesFile = { devices: [...this.#data.devices] };
        // One that failed stops none after it: each has the whole list.
        this.#pending = this.#pending.catch(() => undefined).then(() => writeJsonAtomic(this.#file, snapshot, PRIVATE_FILE));
        return this.#pending;
    }
}
