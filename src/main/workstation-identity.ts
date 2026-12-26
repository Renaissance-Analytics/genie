import { renameOver } from '../core/atomic-rename.js';
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { unreadableFile, type MigrationSource, type OldRead } from './keychain-migration.js';
import type { KeychainRead, KeychainResult, SecretName } from './keychain.js';

/**
 * THIS MACHINE AS A TYNN WORKSTATION (Tynn #836) — Genie 1's Tynn network, as it was
 * (`v1:main/tynn/workstation-identity.ts`; the owner, 2026-10-19: "Port Tynn network").
 *
 * A signed-in Genie self-registers this machine with Tynn (`POST /api/v1/workstations/self-register`, free), makes an
 * Ed25519 key, and enrolls its PUBLIC half with the one-time secret Tynn handed back (`POST …/{id}/enroll`). From then
 * on it proves it is this workstation with `Authorization: Workstation <ts>:<sig>` over `workstation-auth\n{id}\n{ts}` —
 * byte for byte what Tynn's `EnsureWorkstationHost` and genie-cloud's host signer use. The relay host (#838) signs its
 * hello with the same key.
 *
 * One identity per Tynn host (tynn.ai and a dev Tynn are different workstations). The private key is stored only after
 * enroll succeeds, and only in the keychain (P3.4); without one nothing is written.
 */

/** Domain separator — MUST match Tynn's `EnsureWorkstationHost::PROOF_CONTEXT` and genie-cloud's host-auth. */
const PROOF_CONTEXT = 'workstation-auth';

/** Domain separator of a re-attach proof — MUST match Tynn's `WorkstationMachineIdentity::PROOF_CONTEXT` (genie#1278). */
const REATTACH_CONTEXT = 'workstation-reattach';

/** Proof this Genie holds `workstationId`'s enrolled key: Ed25519 over `workstation-reattach\n{id}\n{ts}`. */
export function buildReattachProof(privateKeyPem: string, workstationId: string, now: number = Date.now()): { workstation_id: string; ts: number; sig: string } {
    const ts = Math.floor(now / 1000);
    const sig = sign(null, Buffer.from(`${REATTACH_CONTEXT}\n${workstationId}\n${ts}`, 'utf8'), createPrivateKey(privateKeyPem)).toString('base64');
    return { workstation_id: workstationId, ts, sig };
}

export interface HostKeypair {
    /** PKCS8 PEM — signed with, stored encrypted. */
    readonly privateKeyPem: string;
    /** SPKI DER, base64 — the `host_public_key` Tynn enrolls. */
    readonly publicKeySpkiB64: string;
}

export function generateHostKeypair(): HostKeypair {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    return {
        privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
        publicKeySpkiB64: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    };
}

/** SHA-256 (hex) of the SPKI DER public key — the `host_fingerprint` Tynn records. */
export function fingerprintSpki(publicKeySpkiB64: string): string {
    return createHash('sha256').update(Buffer.from(publicKeySpkiB64, 'base64')).digest('hex');
}

/** `Workstation <ts>:<sig>` for `workstationId`; Tynn accepts ±300 s. */
export function buildWorkstationAuthHeader(privateKeyPem: string, workstationId: string, now: number = Date.now()): string {
    const ts = Math.floor(now / 1000);
    // Ed25519 is pure EdDSA: the algorithm MUST be null.
    const sig = sign(null, Buffer.from(`${PROOF_CONTEXT}\n${workstationId}\n${ts}`, 'utf8'), createPrivateKey(privateKeyPem)).toString('base64');
    return `Workstation ${ts}:${sig}`;
}

export interface StoredIdentity {
    readonly workstationId: string;
    readonly privateKeyPem: string;
}

export interface WorkstationIdentity {
    readonly workstationId: string;
    authHeader(now?: number): string;
    /** Signs with the enrolled key — the relay host's hello (#838). Callers never hold the key. */
    sign(data: Buffer): Buffer;
    readonly fingerprint: string;
}

export function identityFrom(stored: StoredIdentity): WorkstationIdentity {
    const key = createPrivateKey(stored.privateKeyPem);
    const spki = (createPublicKey(key).export({ type: 'spki', format: 'der' }) as Buffer).toString('base64');
    return {
        workstationId: stored.workstationId,
        authHeader: (now = Date.now()) => buildWorkstationAuthHeader(stored.privateKeyPem, stored.workstationId, now),
        sign: (data) => sign(null, data, key),
        fingerprint: fingerprintSpki(spki),
    };
}

/** Where identities live, per Tynn host. */
export interface IdentityStore {
    /** Can a key be stored at all (a keychain answering)? Asked BEFORE Tynn is (Tynn #847). */
    canWrite(): boolean | Promise<boolean>;
    /** `null` means this machine has no identity with that Tynn, which enrolls a new one. A key that cannot be read REJECTS: it is not that. */
    read(host: string): Promise<StoredIdentity | null>;
    write(host: string, identity: StoredIdentity): Promise<void>;
    /** The workstation id on record for that Tynn, whether or not its key can be read; null = none (P7.3). */
    recorded?(host: string): Promise<string | null>;
    /** The Genie 1 record already settled with this Tynn (genie#1278 adopt), or null. */
    legacyDone?(host: string): Promise<string | null>;
    markLegacyDone?(host: string, workstationId: string): Promise<void>;
    /** The machine on record for that Tynn was taken off it (Tynn #1293). Writing a new identity ends it. */
    removed?(host: string): Promise<boolean>;
    markRemoved?(host: string, workstationId: string): Promise<void>;
    clearRemoved?(host: string): Promise<void>;
}

/** The record GENIE 1 registered for this machine (its genie.db), and its key when this Genie can decrypt it. */
export interface LegacyIdentity {
    readonly workstationId: string;
    readonly privateKeyPem: string | null;
}

/**
 * GENIE 1'S RECORD OF THIS MACHINE (genie#1278 adopt on sign-in): `settings.workstation_id` and `workstation_key_enc` in
 * Genie 1's genie.db (`v1:main/tynn/workstation-identity.ts` ID_KEY / KEY_ENC_KEY), under the userData Genie 2 shares.
 * The key was encrypted by Genie 1's safeStorage; the same userData means the same OS key, so this Genie can usually
 * decrypt it (measured for the GitHub carry-over). When it cannot, the id alone: Tynn then never hands back more than
 * a host for it.
 */
export function readGenie1Identity(settings: Readonly<Record<string, string>> | null, cipher: IdentityCipher): LegacyIdentity | null {
    const workstationId = settings?.['workstation_id']?.trim() ?? '';
    if (workstationId === '') return null;
    const enc = settings?.['workstation_key_enc'] ?? '';
    let privateKeyPem: string | null = null;
    if (enc !== '' && cipher.isAvailable()) {
        try {
            const pem = cipher.decrypt(Buffer.from(enc, 'base64'));
            createPrivateKey(pem);
            privateKeyPem = pem;
        } catch {
            // Another OS user's keychain, or not a key: the id alone.
        }
    }
    return { workstationId, privateKeyPem };
}

/** The keychain, as far as this file uses it. */
export interface WorkstationSecrets {
    probe(): Promise<KeychainResult>;
    get(name: SecretName): Promise<KeychainRead>;
    set(name: SecretName, value: string): Promise<KeychainResult>;
}

const entryFor = (host: string): SecretName => `workstation/${host}`;

/**
 * THE KEY AN OLDER GENIE SEALED, per Tynn host, for the one-time move (keychain-migration.ts). Only a window can open it. The delete takes the field out and leaves the row: which
 * workstation this is, and what is settled, are still true.
 */
export async function workstationSealedSources(options: { file: string; cipher: { decrypt(bytes: Buffer): string } }): Promise<MigrationSource[]> {
    const load = async (): Promise<IdentityFile> => {
        try {
            const parsed = JSON.parse(await readFile(options.file, 'utf8')) as unknown;
            return parsed && typeof parsed === 'object' ? (parsed as IdentityFile) : {};
        } catch { return {}; }
    };
    // Read for itself: "no file" is known absent, anything else that stops the read is not. `load` stays forgiving for the steps after this one.
    try {
        const parsed = JSON.parse(await readFile(options.file, 'utf8')) as unknown;
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return [unreadableFile(basename(options.file), 'workstation/')];
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
        return [unreadableFile(basename(options.file), 'workstation/')];
    }
    const all = await load();
    return Object.entries(all).filter(([, row]) => typeof row?.keyEnc === 'string' && row.keyEnc !== '').map(([host]) => ({
        name: entryFor(host),
        old: {
            read: async (): Promise<OldRead> => {
                const enc = (await load())[host]?.keyEnc;
                if (!enc) return { kind: 'none' };
                try {
                    const pem = options.cipher.decrypt(Buffer.from(enc, 'base64'));
                    createPrivateKey(pem);
                    return { kind: 'value', value: pem };
                } catch { return { kind: 'unreadable' }; }
            },
            remove: async () => {
                const now = await load();
                const row = now[host];
                if (!row) return;
                const { keyEnc: _gone, ...kept } = row;
                await saveIdentities(options.file, { ...now, [host]: kept });
            },
        },
    }));
}

async function saveIdentities(file: string, all: IdentityFile): Promise<void> {
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    await writeFile(tmp, JSON.stringify(all, null, 2), { mode: 0o600 });
    await renameOver(tmp, file);
}

/** Electron's safeStorage, as a port. */
export interface IdentityCipher {
    isAvailable(): boolean;
    encrypt(text: string): Buffer;
    decrypt(bytes: Buffer): string;
}

/** `removed`: this machine, by the id beside it, was taken off that Tynn (Tynn #1293). */
type IdentityFile = Record<string, { workstationId?: string; keyEnc?: string; legacyDone?: string; removed?: boolean }>;

/** The identities file holds which workstation this is; the private key is in the keychain. Fail closed. */
export function workstationKeyStore(file: string, secrets: WorkstationSecrets): IdentityStore {
    const load = async (): Promise<IdentityFile> => {
        try {
            const parsed = JSON.parse(await readFile(file, 'utf8')) as unknown;
            return parsed && typeof parsed === 'object' ? (parsed as IdentityFile) : {};
        } catch {
            return {};
        }
    };
    return {
        canWrite: async () => (await secrets.probe()).ok,
        /*
         * A MACHINE ON RECORD NEVER READS AS "NO IDENTITY" (beta.61.1). `null` makes the caller register with no proof, and
         * Tynn treats the same machine registering unproven as untrusted: restricted, its grants revoked (the owner's primary machine).
         * So `null` is only for a machine with nothing on record. A file that is there and cannot be read, or a workstation
         * on record whose key is missing or is not a key, REJECTS, saying which; nothing is sent to Tynn.
         */
        async read(host) {
            let all: IdentityFile;
            try {
                const parsed = JSON.parse(await readFile(file, 'utf8')) as unknown;
                all = parsed && typeof parsed === 'object' ? (parsed as IdentityFile) : {};
            } catch (error) {
                if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return null;
                throw new Error(`This machine's workstation record (workstation.json) could not be read, so it was not registered again: ${error instanceof Error ? error.message : String(error)}`);
            }
            const row = all[host];
            if (!row?.workstationId) return null;
            const key = await secrets.get(entryFor(host));
            if (key.kind === 'unavailable') throw new Error(`The keychain did not answer, so this machine's workstation key could not be read: ${key.reason}`);
            if (key.kind === 'missing') {
                // Sealed by an older Genie and not moved yet: this machine HAS an identity. Enrolling now would make it a second workstation.
                if (row.keyEnc) throw new Error('This machine\'s workstation key has not yet moved to the keychain.');
                throw new Error(`This machine is workstation ${row.workstationId}, and its key is not in the keychain, so it could not prove itself to Tynn and was not registered again.`);
            }
            try {
                createPrivateKey(key.value);
            } catch {
                throw new Error(`This machine is workstation ${row.workstationId}, and what the keychain holds for it is not a key, so it could not prove itself to Tynn and was not registered again.`);
            }
            return { workstationId: row.workstationId, privateKeyPem: key.value };
        },
        async write(host, identity) {
            const held = await secrets.set(entryFor(host), identity.privateKeyPem);
            if (!held.ok) throw new Error(`No keyring answered, so the workstation key was not stored: ${held.reason}`);
            const all = await load();
            // A new key keeps what else this host's row says (the Genie 1 record already settled).
            const { keyEnc: _gone, removed: _over, ...kept } = all[host] ?? {};
            all[host] = { ...kept, workstationId: identity.workstationId };
            await saveIdentities(file, all);
        },
        async recorded(host) {
            const id = (await load())[host]?.workstationId;
            return typeof id === 'string' && id !== '' ? id : null;
        },
        async legacyDone(host) {
            const done = (await load())[host]?.legacyDone;
            return typeof done === 'string' && done !== '' ? done : null;
        },
        async markLegacyDone(host, workstationId) {
            const all = await load();
            all[host] = { ...all[host], legacyDone: workstationId };
            await saveIdentities(file, all);
        },
        removed: async (host) => (await load())[host]?.removed === true,
        async markRemoved(host, workstationId) {
            const all = await load();
            // Only the machine it was said of; a file that could not be read has none, and is left as it is.
            if (all[host]?.workstationId !== workstationId) return;
            await saveIdentities(file, { ...all, [host]: { ...all[host], removed: true } });
        },
        async clearRemoved(host) {
            const all = await load();
            if (all[host]?.removed === undefined) return;
            const { removed: _over, ...kept } = all[host];
            await saveIdentities(file, { ...all, [host]: kept });
        },
    };
}

type TynnRequest = (path: string, init: { method: 'GET' | 'POST'; body?: unknown }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface EnsureWorkstationPorts {
    /** The Tynn host, read at call time. */
    readonly host: () => string;
    /** The name Tynn shows — the machine's hostname. */
    readonly hostname: () => string;
    /** TynnAccount.request: the signed-in session. */
    readonly request: TynnRequest;
    readonly store: IdentityStore;
    readonly generate?: () => HostKeypair;
    /** This machine's stable key (machine-key.ts), or null when the OS gives no machine id (genie#1278 W2). */
    readonly machineKey?: () => Promise<string | null>;
    /** Genie 1's record of this machine (genie#1278 adopt on sign-in), or null. */
    readonly legacy?: () => Promise<LegacyIdentity | null>;
    readonly now?: () => number;
    /** Asked once before a machine with an identity is registered: does Tynn say, to a call signed with its key, that it was removed? */
    readonly removedAtTynn?: (identity: StoredIdentity) => Promise<boolean>;
}

export type EnsureWorkstationResult =
    | { readonly ok: true; readonly status: 'exists' | 'enrolled'; readonly workstationId: string }
    /** `removed`: Tynn says this machine was taken off it, so it was not registered (Tynn #1293). */
    | { readonly ok: false; readonly reason: string; readonly removed?: true };

const refusal = async (what: string, res: { status: number; json(): Promise<unknown> }): Promise<string> => {
    const body = (await res.json().catch(() => null)) as { message?: unknown } | null;
    return `Tynn refused to ${what} (${res.status}${typeof body?.message === 'string' && body.message ? `: ${body.message}` : ''})`;
};

/** Said wherever this machine is off Tynn; the page that adds it again is named. */
export const REMOVED_FROM_TYNN = 'This computer was removed from Tynn. You can add it again in Settings, under Who has access';
const REMOVED = { ok: false, removed: true, reason: REMOVED_FROM_TYNN } as const;

/**
 * Registered with this Tynn already and Tynn says this pairing IS that workstation → nothing else asked. Registered, but
 * this pairing is not bound to it (a new sign-in is a new Tynn device) → self-register again with the machine key and
 * proof of the enrolled key, which binds this pairing and keeps the role. Not registered → self-register (with the
 * machine key, so Tynn finds this machine's record if it has one) → key → enroll → store, in that order.
 */
export async function ensureWorkstation(ports: EnsureWorkstationPorts): Promise<EnsureWorkstationResult> {
    const host = ports.host();
    const existing = await ports.store.read(host);
    const machineKey = await (ports.machineKey?.() ?? Promise.resolve(null)).catch(() => null);
    const legacy = await pendingLegacy(ports, host, existing);
    const now = ports.now ?? Date.now;
    const legacyBody = legacy
        ? { legacy: { workstation_id: legacy.workstationId, ...(legacy.privateKeyPem ? { proof: proofBody(buildReattachProof(legacy.privateKeyPem, legacy.workstationId, now())) } : {}) } }
        : {};
    if (existing && legacy) {
        // GENIE 1'S RECORD AND GENIE 2'S, ONE MACHINE (genie#1278 adopt; the owner's AlphaR): Tynn keeps one and retires
        // the other. Asked even when Tynn says this pairing IS the Genie 2 record — that is exactly the duplicate case.
        if (await ports.removedAtTynn?.(existing)) return REMOVED;
        const settled = await ports.request('/api/v1/workstations/self-register', {
            method: 'POST',
            body: { name: ports.hostname(), ...(machineKey ? { machine_key: machineKey } : {}), proof: buildReattachProof(existing.privateKeyPem, existing.workstationId, now()), ...legacyBody },
        }).catch(() => null);
        // Not settled (signed out, Tynn down, refused): this machine keeps its identity; the next sign-in asks again.
        if (!settled?.ok) return { ok: true, status: 'exists', workstationId: existing.workstationId };
        const answer = (await settled.json().catch(() => null)) as { workstation?: { id?: unknown }; enrollment?: { workstation_id?: unknown; secret?: unknown } | null } | null;
        if (!answer?.enrollment && answer?.workstation?.id === existing.workstationId) {
            await markLegacy(ports, host, legacy);
            return { ok: true, status: 'exists', workstationId: existing.workstationId };
        }
        const enrolled = await enrollAndStore(ports, host, answer);
        if (enrolled.ok) await markLegacy(ports, host, legacy);
        return enrolled;
    }
    if (existing) {
        const me = await ports.request('/api/v1/workstations/me', { method: 'GET' }).catch(() => null);
        const body = me?.ok ? ((await me.json().catch(() => null)) as { workstation?: { id?: unknown } | null; removed?: unknown } | null) : null;
        // Tynn cannot say (signed out, offline): keep the identity; the next sign-in asks again.
        if (!me?.ok || body === null) return { ok: true, status: 'exists', workstationId: existing.workstationId };
        // Tynn says that this sign-in's own machine was taken off it (Tynn #1321): exactly that, of exactly this machine.
        if (body.removed === true && (body.workstation?.id === undefined || body.workstation.id === existing.workstationId)) return REMOVED;
        if (body.workstation?.id === existing.workstationId) return { ok: true, status: 'exists', workstationId: existing.workstationId };
        // A NEW SIGN-IN KNOWS NO MACHINE (Tynn #1293): registering would put a removed one back. The machine asks for itself first.
        if (await ports.removedAtTynn?.(existing)) return REMOVED;
        const proved = await ports.request('/api/v1/workstations/self-register', {
            method: 'POST',
            body: { name: ports.hostname(), ...(machineKey ? { machine_key: machineKey } : {}), proof: buildReattachProof(existing.privateKeyPem, existing.workstationId, (ports.now ?? Date.now)()) },
        });
        if (!proved.ok) return { ok: false, reason: await refusal('re-attach this machine', proved) };
        const answer = (await proved.json().catch(() => null)) as { workstation?: { id?: unknown }; enrollment?: { workstation_id?: unknown; secret?: unknown } | null } | null;
        if (!answer?.enrollment && answer?.workstation?.id === existing.workstationId) return { ok: true, status: 'exists', workstationId: existing.workstationId };
        return enrollAndStore(ports, host, answer);
    }

    // Without OS encryption the key could not be kept: ask Tynn NOTHING, or it holds an enrolled, keyless workstation
    // after every attempt (the two-VM proof, 2026-10-20; Tynn #847).
    if (!(await ports.store.canWrite())) return { ok: false, reason: 'this machine cannot encrypt a key (no OS keyring answering), so it is not registered with Tynn' };
    // Genie 1's record of this machine, when there is one: Tynn hands that record back instead of minting another.
    const registered = await ports.request('/api/v1/workstations/self-register', { method: 'POST', body: { name: ports.hostname(), ...(machineKey ? { machine_key: machineKey } : {}), ...legacyBody } });
    // Tynn answers an unauthenticated session route 404 (tynn.ai#303), 401/419 before that.
    if (registered.status === 401 || registered.status === 404 || registered.status === 419) return { ok: false, reason: 'sign in to Tynn to register this machine' };
    if (!registered.ok) return { ok: false, reason: await refusal('register this machine', registered) };
    const result = await enrollAndStore(ports, host, (await registered.json()) as { enrollment?: { workstation_id?: unknown; secret?: unknown } | null } | null);
    if (result.ok && legacy) await markLegacy(ports, host, legacy);
    return result;
}

/**
 * A REMOVED MACHINE IS ADDED AGAIN, because somebody pressed it (Tynn #1293). It proves itself with the key it has: one that was put
 * back on Tynn meanwhile is the same machine again, and for one that is still removed Tynn drops the proof and answers with a new
 * record. The removal stands until that is stored.
 */
export async function addWorkstationAgain(ports: EnsureWorkstationPorts): Promise<EnsureWorkstationResult> {
    const host = ports.host();
    if (!(await ports.store.canWrite())) return { ok: false, reason: 'No keyring is answering, so a key could not be kept. Nothing was sent to Tynn' };
    // A key that is gone cannot prove anything, and is no reason to stay off Tynn: the machine is removed.
    const old = await ports.store.read(host).catch(() => null);
    const machineKey = await (ports.machineKey?.() ?? Promise.resolve(null)).catch(() => null);
    let registered: Awaited<ReturnType<TynnRequest>>;
    try {
        registered = await ports.request('/api/v1/workstations/self-register', { method: 'POST', body: { name: ports.hostname(), ...(machineKey ? { machine_key: machineKey } : {}), ...(old ? { proof: buildReattachProof(old.privateKeyPem, old.workstationId, (ports.now ?? Date.now)()) } : {}) } });
    } catch (error) {
        return { ok: false, reason: `Tynn could not be reached (${error instanceof Error ? error.message : String(error)})` };
    }
    if (registered.status === 401 || registered.status === 404 || registered.status === 419) return { ok: false, reason: 'Sign in to Tynn to add this machine again' };
    if (!registered.ok) return { ok: false, reason: await refusal('add this machine again', registered) };
    const answer = (await registered.json().catch(() => null)) as { workstation?: { id?: unknown }; enrollment?: { workstation_id?: unknown; secret?: unknown } | null } | null;
    if (old && !answer?.enrollment && answer?.workstation?.id === old.workstationId) {
        await ports.store.clearRemoved?.(host);
        return { ok: true, status: 'exists', workstationId: old.workstationId };
    }
    return enrollAndStore(ports, host, answer);
}

export type RegisterAgainResult =
    | { readonly ok: true; readonly outcome: 'same' | 'new'; readonly workstationId: string }
    | { readonly ok: false; readonly reason: string };

/**
 * REGISTER THIS MACHINE AGAIN, ITS KEY GONE (P7.3; ruled 2026-11-23). The keychain of a rebuilt machine is empty: a
 * workstation is on record and nothing can prove it. Tynn has no call that puts a new key on a workstation by naming it;
 * its one door is self-register then enroll, and Tynn alone picks the record. So: self-register with the machine key and
 * NO PROOF — a proof this machine cannot sign is refused outright (422 proof_rejected), and the old id is never sent —
 * then a new key is enrolled and kept. `same`: Tynn found this machine by its machine id and re-keyed its record (its
 * permission to drive other machines is removed until the owner approves it again). `new`: a new workstation.
 *
 * Refused, touching nothing, unless a workstation is on record AND its key is missing: a key that is there, or that a
 * keychain which did not answer could not show, is never replaced. The record changes only after the enroll succeeded
 * (`store.write`, last); any failure before leaves the old id on record and the item standing.
 */
export async function registerWorkstationAgain(ports: Pick<EnsureWorkstationPorts, 'host' | 'hostname' | 'request' | 'store' | 'generate' | 'machineKey'>): Promise<RegisterAgainResult> {
    const host = ports.host();
    const recorded = await (ports.store.recorded?.(host) ?? Promise.resolve(null));
    if (recorded === null) return { ok: false, reason: 'No workstation is on record for this machine: it registers by itself when you sign in to Tynn.' };
    if (!(await ports.store.canWrite())) return { ok: false, reason: 'No keyring is answering, so a new key could not be kept. Nothing was sent to Tynn.' };
    const still = await ports.store.read(host).then(() => 'held' as const, (error: unknown) => (error instanceof Error ? error.message : String(error)));
    if (still === 'held') return { ok: false, reason: `This machine still holds the key of workstation ${recorded}. Nothing was changed.` };
    if (!/is not in the keychain/.test(still)) return { ok: false, reason: `${still} Nothing was sent to Tynn.` };
    const machineKey = await (ports.machineKey?.() ?? Promise.resolve(null)).catch(() => null);
    let registered: Awaited<ReturnType<TynnRequest>>;
    try {
        registered = await ports.request('/api/v1/workstations/self-register', { method: 'POST', body: { name: ports.hostname(), ...(machineKey ? { machine_key: machineKey } : {}) } });
    } catch (error) {
        return { ok: false, reason: `Tynn was not reached, so this machine was not registered again: ${error instanceof Error ? error.message : String(error)}` };
    }
    if (registered.status === 401 || registered.status === 404 || registered.status === 419) return { ok: false, reason: 'sign in to Tynn to register this machine' };
    if (!registered.ok) return { ok: false, reason: await refusal('register this machine again', registered) };
    const enrolled = await enrollAndStore({ ...ports, host: () => host }, host, (await registered.json().catch(() => null)) as { enrollment?: { workstation_id?: unknown; secret?: unknown } | null } | null);
    if (!enrolled.ok) return enrolled;
    return { ok: true, outcome: enrolled.workstationId === recorded ? 'same' : 'new', workstationId: enrolled.workstationId };
}

/** Genie 1's record still to settle with this Tynn: there is one, it is not this identity, and it is not settled yet. */
async function pendingLegacy(ports: EnsureWorkstationPorts, host: string, existing: StoredIdentity | null): Promise<LegacyIdentity | null> {
    // Reading Genie 1 never blocks registering this machine.
    const legacy = await (ports.legacy?.() ?? Promise.resolve(null)).catch(() => null);
    if (!legacy || legacy.workstationId === existing?.workstationId) return null;
    const done = await (ports.store.legacyDone?.(host) ?? Promise.resolve(null)).catch(() => null);
    return done === legacy.workstationId ? null : legacy;
}

async function markLegacy(ports: EnsureWorkstationPorts, host: string, legacy: LegacyIdentity): Promise<void> {
    await ports.store.markLegacyDone?.(host, legacy.workstationId).catch(() => undefined);
}

/** Tynn's `legacy.proof`: the record is named by `legacy.workstation_id`, so only `ts` and `sig`. */
function proofBody(proof: { ts: number; sig: string }): { ts: number; sig: string } {
    return { ts: proof.ts, sig: proof.sig };
}

/** A fresh key, enrolled with the one-time secret Tynn handed back, then stored (encrypted) — in that order. */
async function enrollAndStore(ports: EnsureWorkstationPorts, host: string, grant: { enrollment?: { workstation_id?: unknown; secret?: unknown } | null } | null): Promise<EnsureWorkstationResult> {
    const workstationId = grant?.enrollment?.workstation_id;
    const secret = grant?.enrollment?.secret;
    if (typeof workstationId !== 'string' || typeof secret !== 'string') return { ok: false, reason: 'Tynn answered the registration without an enrollment' };

    const pair = (ports.generate ?? generateHostKeypair)();
    const enrolled = await ports.request(`/api/v1/workstations/${encodeURIComponent(workstationId)}/enroll`, {
        method: 'POST',
        body: { enrollment_secret: secret, host_public_key: pair.publicKeySpkiB64, host_fingerprint: fingerprintSpki(pair.publicKeySpkiB64) },
    });
    if (!enrolled.ok) return { ok: false, reason: await refusal('enroll this machine', enrolled) };

    try {
        await ports.store.write(host, { workstationId, privateKeyPem: pair.privateKeyPem });
    } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
    return { ok: true, status: 'enrolled', workstationId };
}
