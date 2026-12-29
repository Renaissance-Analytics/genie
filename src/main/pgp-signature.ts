import { createHash, createPublicKey, createVerify, type KeyObject } from 'node:crypto';

/**
 * A FILE'S DETACHED PGP SIGNATURE, checked against ONE key Genie brings with it (Tynn #752): Amazon signs its AWS CLI for Linux that way, and a
 * machine need not have gpg. Only what such a signature is: an RSA key and a binary version 4 signature with a SHA-2 hash (RFC 4880).
 * Anything else is refused. No key ring, no trust in others, and an expiry date is not looked at: the key is named here by its fingerprint.
 */
export interface PgpKey { readonly fingerprint: string; readonly key: KeyObject }

const HASHES: Readonly<Record<number, string>> = { 8: 'sha256', 9: 'sha384', 10: 'sha512' };

/** The first packet: its tag and what is in it. Throws on anything cut short. */
function packetOf(bytes: Uint8Array): { readonly tag: number; readonly body: Buffer } {
    const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), first = b.readUInt8(0);
    if ((first & 0x80) === 0) throw new Error('not a PGP packet');
    let tag: number, at: number, length: number;
    if ((first & 0x40) !== 0) {
        tag = first & 0x3f;
        const n = b.readUInt8(1);
        if (n >= 224 && n !== 255) throw new Error('a packet in parts');
        [at, length] = n < 192 ? [2, n] : n === 255 ? [6, b.readUInt32BE(2)] : [3, ((n - 192) << 8) + b.readUInt8(2) + 192];
    } else {
        tag = (first >> 2) & 0x0f;
        const kind = first & 3;
        if (kind === 3) throw new Error('a packet of no known length');
        [at, length] = kind === 0 ? [2, b.readUInt8(1)] : kind === 1 ? [3, b.readUInt16BE(1)] : [5, b.readUInt32BE(1)];
    }
    if (at + length > b.length) throw new Error('a packet cut short');
    return { tag, body: b.subarray(at, at + length) };
}

/** A number as PGP writes it, and where what follows begins. */
function numberAt(body: Buffer, at: number): readonly [Buffer, number] {
    const end = at + 2 + Math.ceil(body.readUInt16BE(at) / 8);
    if (end > body.length) throw new Error('a number cut short');
    return [body.subarray(at + 2, end), end];
}

/** A vendor's published key. Throws unless it is the one with this fingerprint. */
export function pgpKey(armored: string, fingerprint: string): PgpKey {
    const lines = armored.split('\n').map((line) => line.trim()).filter((line) => /^[A-Za-z0-9+/]+=*$/.test(line));
    const { tag, body } = packetOf(Buffer.from(lines.join(''), 'base64'));
    const length = Buffer.alloc(2);
    length.writeUInt16BE(body.length);
    const found = createHash('sha1').update(Buffer.from([0x99])).update(length).update(body).digest('hex');
    if (tag !== 6 || body.readUInt8(0) !== 4 || body.readUInt8(5) !== 1 || found !== fingerprint) throw new Error(`This key's fingerprint is ${found}, not ${fingerprint}`);
    const [n, after] = numberAt(body, 6), [e] = numberAt(body, after);
    return { fingerprint, key: createPublicKey({ key: { kty: 'RSA', n: n.toString('base64url'), e: e.toString('base64url') }, format: 'jwk' }) };
}

/** Why this file does not count as signed by that key, or `null`: it is. */
export function signatureProblem(data: Uint8Array, signature: Uint8Array, by: PgpKey): string | null {
    try {
        const { tag, body } = packetOf(signature);
        const hash = HASHES[body.readUInt8(3)];
        // Version 4, over the file as it is, by RSA.
        if (tag !== 2 || body.readUInt8(0) !== 4 || body.readUInt8(1) !== 0 || body.readUInt8(2) !== 1 || hash === undefined) return 'its signature is of a kind Genie does not know';
        const signed = 6 + body.readUInt16BE(4), end = signed + 2 + body.readUInt16BE(signed) + 2;
        const [made] = numberAt(body, end), trailer = Buffer.alloc(6);
        trailer.writeUInt16BE(0x04ff);
        trailer.writeUInt32BE(signed, 2);
        const size = by.key.asymmetricKeyDetails?.modulusLength ?? 0, whole = Buffer.alloc(size / 8);
        // PGP leaves out the zeros it begins with.
        made.copy(whole, whole.length - made.length);
        return createVerify(hash).update(data).update(body.subarray(0, signed)).update(trailer).verify(by.key, whole) ? null : 'its signature is not that of its publisher';
    } catch { return 'its signature could not be read'; }
}
