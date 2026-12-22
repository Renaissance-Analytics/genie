import { createHash, createPrivateKey, createPublicKey, randomBytes, sign, verify } from 'node:crypto';
import { signatureField, signedText } from './digest.js';
import { CouncilError, type Problem, type RecordOf, type SignedKind, type Unsigned } from './types.js';
import { validateRecord } from './validate.js';

/**
 * SIGNING COUNCIL RECORDS (Tynn #863, spec #499 §3.2): Ed25519 over the canonical form of everything but the signature.
 * Keys are raw 32 bytes in base64. Where a key is kept, and whose it is, is the caller's to know.
 */

export interface CouncilKey {
    /** The 32-byte Ed25519 seed, base64. A secret. */
    readonly secret_key: string;
    readonly public_key: string;
    readonly key_id: string;
}

export type VerifyFailure = 'invalid' | 'unknown_key' | 'bad_signature';
export type VerifyResult<K extends SignedKind> =
    | { readonly ok: true; readonly record: RecordOf[K]; readonly key_id: string }
    /** `problems` say what is wrong with the record when it is `invalid`; otherwise there are none. */
    | { readonly ok: false; readonly reason: VerifyFailure; readonly problems: readonly Problem[] };

/** The fixed DER prefixes of an Ed25519 private key (PKCS#8) and public key (SPKI); the raw 32 bytes follow. */
const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');
const SPKI = Buffer.from('302a300506032b6570032100', 'hex');

/** Exactly `length` bytes, in the one base64 that writes them; `null` for anything else. */
function bytesOf(base64: string, length: number): Buffer | null {
    const bytes = Buffer.from(base64, 'base64');
    return bytes.length === length && bytes.toString('base64') === base64 ? bytes : null;
}

function keyBytes(base64: string): Buffer {
    const bytes = bytesOf(base64, 32);
    if (!bytes) throw new CouncilError('an Ed25519 key is 32 bytes in base64');
    return bytes;
}

const privateKey = (secretKey: string) => createPrivateKey({ key: Buffer.concat([PKCS8, keyBytes(secretKey)]), format: 'der', type: 'pkcs8' });

export function publicKeyOf(secretKey: string): string {
    return createPublicKey(privateKey(secretKey)).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
}

/** The first 16 hex characters of sha256(the raw public key). */
export function keyIdOf(publicKey: string): string {
    return createHash('sha256').update(keyBytes(publicKey)).digest('hex').slice(0, 16);
}

export function generateKey(): CouncilKey {
    const secret = randomBytes(32).toString('base64');
    const publicKey = publicKeyOf(secret);
    return { secret_key: secret, public_key: publicKey, key_id: keyIdOf(publicKey) };
}

/** The Ed25519 signature of a text's UTF-8 bytes, base64. The text says what it is (a `schema`), so one kind never passes for another. */
export function signText(text: string, secretKey: string): string {
    return sign(null, Buffer.from(text, 'utf8'), privateKey(secretKey)).toString('base64');
}

export function verifyText(text: string, signature: string, publicKey: string): boolean {
    const bytes = bytesOf(signature, 64);
    const key = createPublicKey({ key: Buffer.concat([SPKI, keyBytes(publicKey)]), format: 'der', type: 'spki' });
    return bytes !== null && verify(null, Buffer.from(text, 'utf8'), key, bytes);
}

/** The record with its `key_id` and signature. Throws a CouncilError, naming each problem, rather than sign an invalid one. */
export function signRecord<K extends SignedKind>(kind: K, record: Unsigned<K>, secretKey: string): RecordOf[K] {
    const field = signatureField(record);
    const body: Record<string, unknown> = { ...record, key_id: keyIdOf(publicKeyOf(secretKey)) };
    delete body[field];
    const problems = validateRecord(kind, body, { unsigned: true });
    if (problems.length) throw new CouncilError(`this ${kind} cannot be signed`, problems);
    return { ...body, [field]: signText(signedText(body), secretKey) } as unknown as RecordOf[K];
}

/**
 * Whether `value` is a valid record of this kind, signed by one of `publicKeys`: the caller's trust decision. A record of
 * another kind never passes for this one, whoever signed it.
 */
export function verifyRecord<K extends SignedKind>(kind: K, value: unknown, publicKeys: readonly string[]): VerifyResult<K> {
    const problems = validateRecord(kind, value);
    if (problems.length) return { ok: false, reason: 'invalid', problems };
    const record = value as RecordOf[K];
    const trusted = publicKeys.find((k) => keyIdOf(k) === record.key_id);
    if (trusted === undefined) return { ok: false, reason: 'unknown_key', problems: [] };
    const signature = (record as unknown as Record<string, string>)[signatureField(record)]!;
    if (!verifyText(signedText(record), signature, trusted)) return { ok: false, reason: 'bad_signature', problems: [] };
    return { ok: true, record, key_id: record.key_id };
}
