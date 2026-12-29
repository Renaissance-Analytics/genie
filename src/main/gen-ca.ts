import { chmodSync, existsSync, linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { createHash, createPrivateKey, createPublicKey, X509Certificate, type KeyObject } from 'node:crypto';
import { basename, join } from 'node:path';
import { renameOverSync } from '../core/atomic-rename.js';
import { couldNotBe } from './persons-file.js';
import { restrictPrivateDirectories } from './private-credentials.js';
import { makePrivate } from './store.js';
import {
    BACKDATE_MS,
    CA_VALIDITY_MS,
    GEN_CA_SUBJECT,
    LEAF_VALIDITY_MS,
    chooseCa,
    leafHosts,
    leafNeed,
    normaliseThumbprint,
    trustAnswer,
    trustQuery,
    type CaFacts,
    type LeafFacts,
    type LeafReason,
} from '../core/gen-ca.js';
import { issueCa, issueLeaf, type IssuedPem } from './x509.js';

/**
 * GENIE'S `.gen` CERTIFICATE AUTHORITY ON DISK — `~/.genie/runtime/gen-ca/`: `ca.crt`, `ca.key` (0600), `leaf.crt`,
 * `leaf.key` (0600), `new/` where a key is written first, `adopted.json` when the CA came from Genie 1, `trust-prompt.json` when the person said Not now.
 * The choices are core/gen-ca.ts's; this file reads the facts they need, copies, issues and writes.
 *
 * Genie 1's files are READ, never written: adoption copies the certificate and key byte for byte, so Genie 1 (still
 * installed, or rolled back to) keeps its own CA exactly as it was.
 */

export type CaSource = 'own' | 'adopted-v1' | 'created';

/** Issues the two certificates; the X.509 builder by default. Injected so tests can count what is issued. */
export interface CertIssuer {
    ca(now: number): IssuedPem;
    leaf(ca: IssuedPem, hosts: readonly string[], now: number): IssuedPem;
}

export const x509Issuer: CertIssuer = {
    ca: (now) => issueCa({ ...GEN_CA_SUBJECT, notBefore: new Date(now - BACKDATE_MS), notAfter: new Date(now + CA_VALIDITY_MS) }),
    leaf: (ca, hosts, now) => issueLeaf(ca, hosts, new Date(now - BACKDATE_MS), new Date(now + LEAF_VALIDITY_MS)),
};

/** Genie 1's file names inside its `host-gen` folder (repos/genie main/dev-server). */
export const V1_CA_FILES = { cert: 'gen-ca.crt', key: 'gen-ca.key' } as const;

const readText = (path: string): string | null => {
    try {
        return readFileSync(path, 'utf8');
    } catch {
        return null;
    }
};

/** A file of Genie's own authority; null: there is none. One that cannot be read now is thrown: the person trusted it, and a new one would have to be trusted again (Tynn #1308). */
const readOwn = (dir: string, name: string): string | null => {
    try { return readFileSync(join(dir, name), 'utf8'); } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw new Error(`${name} ${couldNotBe('read', join(dir, name), error)}, and Genie did not make a new one in its place`);
    }
};

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * BEFORE THE AUTHORITY IS OPENED (Tynn #1397), and the only thing about its keys that is waited for: the keys that are there are made the person's only, with their certificates as they are,
 * and so is the folder the new ones start in (`new`, answered here). What cannot be done is said, and local sites go on without it: `null` is no such folder.
 * Not the authority's own folder: whoever installs `ca.crt` for the person must be able to read it.
 */
export async function prepareKeys(dir: string, log: (line: string) => void): Promise<string | null> {
    await Promise.all(['ca.key', 'leaf.key'].map((name) => makePrivate(join(dir, name))));
    const folder = join(dir, 'new');
    try {
        await mkdir(dir, { recursive: true });
        await mkdir(folder, { recursive: true, mode: 0o700 });
        await restrictPrivateDirectories([folder]);
        // The second names a Genie that was ended left (writePrivate).
        for (const name of await readdir(folder)) if (/^(ca|leaf)[.]key[.][0-9]+$/.test(name)) await rm(join(folder, name), { force: true }).catch((error: unknown) => { log(`[gen-ca] ${name} stays until the next start: ${words(error)}`); });
        return folder;
    } catch (error) {
        log(`[gen-ca] the folder for new keys could not be made private, so they are written without it: ${words(error)}`);
        return null;
    }
}

let secondNames = 0;
/**
 * A key: written in the folder prepareKeys made, so it is the person's only from its start, and moved to its place whole. Synchronous, as whoever asks for a certificate waits for it; its own
 * permissions, beside the ones it has from that folder, follow (`following`, which GenCa.settled waits for), and go to this very file: they are set and read back by a second name of it in that
 * folder, for the next key may take its place meanwhile. Without the folder it is written in place: `mode` only applies when the file is created, so an existing file is chmod-ed too.
 */
function writePrivate(path: string, data: string | Buffer, options: GenCaOptions, following: Set<Promise<void>>): void {
    const { keyFolder: folder } = options;
    let moved = false;
    if (folder) {
        const fresh = join(folder, basename(path));
        try {
            rmSync(fresh, { force: true });
            writeFileSync(fresh, data, { mode: 0o600, flag: 'wx' });
            renameOverSync(fresh, path);
            moved = true;
        } catch (error) {
            options.log?.(`[gen-ca] ${basename(path)} is written in place: ${words(error)}`);
        }
    }
    if (!moved) {
        writeFileSync(path, data, { mode: 0o600 });
        chmodSync(path, 0o600);
    }
    if (folder === undefined) return;
    let name = path;
    if (folder) {
        const second = join(folder, `${basename(path)}.${++secondNames}`);
        try {
            rmSync(second, { force: true });
            linkSync(path, second);
            name = second;
        } catch (error) {
            options.log?.(`[gen-ca] ${basename(path)} is made private by its own name: ${words(error)}`);
        }
    }
    const own: Promise<void> = makePrivate(name)
        .then(() => (name === path ? undefined : rm(name, { force: true })))
        .catch((error: unknown) => { options.log?.(`[gen-ca] ${basename(name)} stays until the next start: ${words(error)}`); })
        .finally(() => { following.delete(own); });
    following.add(own);
}

const spki = (key: KeyObject): Buffer => createPublicKey(key).export({ type: 'spki', format: 'der' });

export function thumbprintOf(cert: X509Certificate): string {
    return normaliseThumbprint(cert.fingerprint);
}

function caFacts(certPem: string | null, keyPem: string | null): CaFacts | null {
    if (certPem === null) return null;
    try {
        const cert = new X509Certificate(certPem);
        let keyMatches = false;
        if (keyPem !== null) {
            try {
                keyMatches = spki(createPrivateKey(keyPem)).equals(cert.publicKey.export({ type: 'spki', format: 'der' }));
            } catch {
                keyMatches = false;
            }
        }
        return { isCa: cert.ca, notAfter: Date.parse(cert.validTo), keyMatches };
    } catch {
        return { isCa: false, notAfter: 0, keyMatches: false };
    }
}

function dnsNames(cert: X509Certificate): string[] {
    return (cert.subjectAltName ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.startsWith('DNS:'))
        .map((s) => s.slice(4).toLowerCase())
        .sort();
}

export interface GenCaOptions {
    /** `~/.genie/runtime/gen-ca`. */
    readonly dir: string;
    /** Genie 1's `host-gen` folders, in order; the first holding a usable CA is adopted when Genie 2 has none. */
    readonly v1Dirs: readonly string[];
    readonly now: () => number;
    readonly issuer?: CertIssuer;
    /** Where a new key starts (prepareKeys); null: there is none. */
    readonly keyFolder?: string | null;
    readonly log?: (line: string) => void;
}

export interface LeafFiles {
    readonly certPath: string;
    readonly keyPath: string;
    /** Why it was issued on this call; `null` = the one on disk still serves. */
    readonly issued: LeafReason | null;
}

export class GenCa {
    readonly source: CaSource;
    readonly thumbprint: string;
    readonly certPath: string;
    readonly keyPath: string;
    readonly #options: GenCaOptions;
    readonly #following: Set<Promise<void>>;
    readonly #issuer: CertIssuer;
    readonly #material: IssuedPem;
    readonly #cert: X509Certificate;
    readonly #leafCert: string;
    readonly #leafKey: string;
    #leaf: LeafFacts | null | undefined = undefined;

    private constructor(options: GenCaOptions, source: CaSource, material: IssuedPem, following: Set<Promise<void>>) {
        this.#options = options;
        this.#following = following;
        this.#issuer = options.issuer ?? x509Issuer;
        this.source = source;
        this.#material = material;
        this.#cert = new X509Certificate(material.certPem);
        this.thumbprint = thumbprintOf(this.#cert);
        this.certPath = join(options.dir, 'ca.crt');
        this.keyPath = join(options.dir, 'ca.key');
        this.#leafCert = join(options.dir, 'leaf.crt');
        this.#leafKey = join(options.dir, 'leaf.key');
    }

    /** Own > Genie 1's (adopted by copying, recorded) > new. Synchronous: the front door's Caddyfile is written right after. */
    static open(options: GenCaOptions): GenCa {
        const now = options.now();
        const log = options.log ?? (() => {});
        const following = new Set<Promise<void>>();
        const certPath = join(options.dir, 'ca.crt');
        const keyPath = join(options.dir, 'ca.key');
        const certPem = readOwn(options.dir, 'ca.crt'), keyPem = readOwn(options.dir, 'ca.key');
        const own = caFacts(certPem, keyPem);
        const v1 = options.v1Dirs.map((d) => caFacts(readText(join(d, V1_CA_FILES.cert)), readText(join(d, V1_CA_FILES.key))));
        const choice = chooseCa({ own, v1, now });
        mkdirSync(options.dir, { recursive: true });
        if (choice.use === 'own') return new GenCa(options, 'own', { certPem: certPem!, keyPem: keyPem! }, following);
        if (choice.use === 'v1') {
            const from = options.v1Dirs[choice.index]!;
            // Bytes, not text: the copy is Genie 1's file exactly, whatever its line endings.
            const cert = readFileSync(join(from, V1_CA_FILES.cert));
            const key = readFileSync(join(from, V1_CA_FILES.key));
            writePrivate(keyPath, key, options, following);
            writeFileSync(certPath, cert);
            const ca = new GenCa(options, 'adopted-v1', { certPem: cert.toString('utf8'), keyPem: key.toString('utf8') }, following);
            writeFileSync(join(options.dir, 'adopted.json'), `${JSON.stringify({ from, thumbprint: ca.thumbprint, at: new Date(now).toISOString() }, null, 2)}\n`, 'utf8');
            log(`[gen-ca] adopted Genie 1's CA from ${from} (${ca.thumbprint})`);
            return ca;
        }
        const making = Date.now();
        const material = (options.issuer ?? x509Issuer).ca(now);
        const madeIn = Date.now() - making;
        writePrivate(keyPath, material.keyPem, options, following);
        writeFileSync(certPath, material.certPem, 'utf8');
        const ca = new GenCa(options, 'created', material, following);
        log(`[gen-ca] created a new CA in ${madeIn} ms (${ca.thumbprint}): ${choice.why}`);
        return ca;
    }

    /** The leaf for these front-door hosts: the one on disk while it serves, else a new one (the reason returned). */
    leafFor(hosts: readonly string[]): LeafFiles {
        const want = leafHosts(hosts);
        if (want.length === 0) throw new Error('no .gen hosts to issue a certificate for');
        const now = this.#options.now();
        const need = leafNeed({ leaf: this.#leafFacts(), hosts: want, now });
        if (need !== null) {
            const issued = this.#issuer.leaf(this.#material, want, now);
            // The key first: one that could not be written leaves the pair that was there.
            writePrivate(this.#leafKey, issued.keyPem, this.#options, this.#following);
            writeFileSync(this.#leafCert, issued.certPem, 'utf8');
            this.#leaf = { hosts: want, notAfter: Date.parse(new X509Certificate(issued.certPem).validTo), fromCa: true };
        }
        return { certPath: this.#leafCert, keyPath: this.#leafKey, issued: need };
    }

    /**
     * Every key written so far has its own permissions, or `withinMs` is over: a quit waits for them, and not for a Windows program that hangs. A key it did not wait for still has the ones of
     * the folder it was written in.
     */
    async settled(withinMs = 5_000): Promise<void> {
        let bound: ReturnType<typeof setTimeout> | undefined;
        const all = async (): Promise<void> => { while (this.#following.size > 0) await Promise.all(this.#following); };
        await Promise.race([all(), new Promise<void>((r) => { bound = setTimeout(r, withinMs); })]);
        clearTimeout(bound);
    }

    /** Whether THIS person already said Not now to THIS CA (a renewed CA asks again). */
    trustDeferred(): string | null {
        const raw = readText(join(this.#options.dir, 'trust-prompt.json'));
        if (raw === null) return null;
        try {
            const data = JSON.parse(raw) as { notNowFor?: unknown };
            return typeof data.notNowFor === 'string' ? data.notNowFor : null;
        } catch {
            return null;
        }
    }

    deferTrust(): void {
        writeFileSync(join(this.#options.dir, 'trust-prompt.json'), `${JSON.stringify({ notNowFor: this.thumbprint, at: new Date(this.#options.now()).toISOString() }, null, 2)}\n`, 'utf8');
    }

    /** The leaf on disk, read once; afterwards what this process issued. */
    #leafFacts(): LeafFacts | null {
        if (this.#leaf !== undefined) return this.#leaf;
        const certPem = readText(this.#leafCert);
        const keyPem = readText(this.#leafKey);
        this.#leaf = null;
        if (certPem !== null && keyPem !== null) {
            try {
                const leaf = new X509Certificate(certPem);
                const fromCa = leaf.checkIssued(this.#cert) && leaf.verify(this.#cert.publicKey) && spki(createPrivateKey(keyPem)).equals(leaf.publicKey.export({ type: 'spki', format: 'der' }));
                this.#leaf = { hosts: dnsNames(leaf), notAfter: Date.parse(leaf.validTo), fromCa };
            } catch {
                this.#leaf = null;
            }
        }
        return this.#leaf;
    }
}

/** The OS trust store, asked whether it holds a certificate with this thumbprint. Read-only. */
export interface TrustStorePort {
    has(thumbprint: string): Promise<boolean>;
}

export type CommandRun = (command: string, args: readonly string[]) => Promise<{ exitCode: number; stdout: string }>;

/**
 * OS-store identifiers, matching X509Certificate.fingerprint and the Windows/macOS SHA-1 thumbprints.
 * This read-only presence lookup controls the Trust prompt; it does not authenticate a peer or
 * sign a certificate. x509.ts signs certificates with SHA-256. Keep existing store/adoption IDs
 * compatible: changing this hash alone would make an already-trusted CA appear absent.
 */
export function pemThumbprints(bundle: string): string[] {
    const out: string[] = [];
    for (const m of bundle.matchAll(/-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/g)) {
        const der = Buffer.from((m[1] ?? '').replace(/\s+/g, ''), 'base64');
        out.push(createHash('sha1').update(der).digest('hex').toUpperCase());
    }
    return out;
}

export function osTrustStore(platform: NodeJS.Platform, run: CommandRun, read: (path: string) => string | null = (p) => (existsSync(p) ? readText(p) : null)): TrustStorePort {
    return {
        has: async (thumbprint) => {
            const t = normaliseThumbprint(thumbprint);
            const query = trustQuery(platform, t);
            if (query.kind === 'bundles') {
                return query.paths.some((p) => {
                    const bundle = read(p);
                    return bundle !== null && pemThumbprints(bundle).includes(t);
                });
            }
            const r = await run(query.command, query.args);
            if (r.exitCode !== 0) throw new Error(`${query.command} ${query.args[0] ?? ''} exited ${r.exitCode}: ${r.stdout.trim().slice(0, 300)}`);
            return trustAnswer(platform, r.stdout, t);
        },
    };
}
