import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    CouncilError, approachDigest, canonicalize, generateKey, keyIdOf, parseCouncilJson, publicKeyOf, recordDigest, signRecord, verifyRecord,
    type SignedKind, type Unsigned,
} from '../src/core/council/index.js';

/*
 * SIGNED COUNCIL RECORDS (Tynn #863). vectors/signed.json was made by Python and openssl (scripts/gen-council-vectors.py),
 * so what is checked here is that two implementations agree byte for byte, not that this one agrees with itself. The test
 * keys' seeds are sha256 of a public label: nothing here is a secret.
 */

interface Vectors {
    keys: { label: string; public_key: string; key_id: string }[];
    trusted: string[];
    approach: { text: string; digest: string };
    valid: { name: string; kind: SignedKind; record: Record<string, unknown>; digest: string; signed_bytes_sha256: string }[];
    rejects: { name: string; kind: SignedKind; record: unknown; reason: string }[];
}
const v = JSON.parse(readFileSync(join(__dirname, '../src/core/council/vectors/signed.json'), 'utf8')) as Vectors;
const trusted = v.keys.filter((k) => v.trusted.includes(k.key_id)).map((k) => k.public_key);
const seedOf = (label: string) => createHash('sha256').update(label).digest('base64');
const bodyOf = (record: Record<string, unknown>) => {
    const { key_id: _k, signature: _s, ballot_sig: _b, ...body } = record;
    return body as unknown as Unsigned<SignedKind>;
};

describe('the vectors', () => {
    it('are all here', () => expect([v.keys.length, v.valid.length, v.rejects.length]).toEqual([3, 6, 19]));

    it('key_id is the first 16 hex characters of sha256(the raw public key)', () => {
        for (const k of v.keys) {
            expect(publicKeyOf(seedOf(k.label))).toBe(k.public_key);
            expect(keyIdOf(k.public_key)).toBe(k.key_id);
            expect(k.key_id).toBe(createHash('sha256').update(Buffer.from(k.public_key, 'base64')).digest('hex').slice(0, 16));
        }
    });

    it.each(v.valid.map((c) => [c.name, c] as const))('verifies %s, and signs it to the same bytes', (_name, c) => {
        expect(verifyRecord(c.kind, c.record, trusted)).toEqual({ ok: true, record: c.record, key_id: c.record.key_id });
        expect(recordDigest(c.record)).toBe(c.digest);
        const key = v.keys.find((k) => k.key_id === c.record.key_id)!;
        expect(signRecord(c.kind, bodyOf(c.record), seedOf(key.label))).toEqual(c.record);
    });

    it.each(v.rejects.map((c) => [c.name, c] as const))('rejects %s', (_name, c) => {
        expect(verifyRecord(c.kind, c.record, trusted)).toMatchObject({ ok: false, reason: c.reason });
    });

    it.each(v.valid.map((c) => [c.name, c] as const))('rejects %s with any one byte flipped', (_name, c) => {
        const bytes = Buffer.from(canonicalize(c.record), 'utf8');
        expect(verifyRecord(c.kind, parseCouncilJson(bytes.toString('utf8')), trusted).ok).toBe(true);
        const utf8 = new TextDecoder('utf-8', { fatal: true });
        const accepted: number[] = [];
        let reachedVerify = 0;
        for (let i = 0; i < bytes.length; i += 1) {
            const flipped = Buffer.from(bytes);
            flipped[i]! ^= 1;
            let value: unknown;
            try {
                value = parseCouncilJson(utf8.decode(flipped));
            } catch {
                continue;
            }
            reachedVerify += 1;
            if (verifyRecord(c.kind, value, trusted).ok) accepted.push(i);
        }
        expect(accepted).toEqual([]);
        // Most flips stay JSON, so it is the verifier that refused them and not the parser.
        expect(reachedVerify).toBeGreaterThan(bytes.length / 2);
    });

    it('digests a round\'s approach as sha256 of its UTF-8 bytes', () => {
        expect(approachDigest(v.approach.text)).toBe(v.approach.digest);
        expect(() => approachDigest('\ud800')).toThrow();
    });
});

describe('signing', () => {
    const charter = bodyOf(v.valid.find((c) => c.kind === 'charter')!.record) as Unsigned<'charter'>;

    it('round-trips with a new key', () => {
        const key = generateKey();
        expect(Buffer.from(key.secret_key, 'base64')).toHaveLength(32);
        expect(key.public_key).toBe(publicKeyOf(key.secret_key));
        expect(key.key_id).toBe(keyIdOf(key.public_key));
        expect(generateKey().secret_key).not.toBe(key.secret_key);

        const signed = signRecord('charter', charter, key.secret_key);
        expect(signed.key_id).toBe(key.key_id);
        expect(verifyRecord('charter', signed, [key.public_key]).ok).toBe(true);
        expect(verifyRecord('charter', signed, [generateKey().public_key])).toMatchObject({ ok: false, reason: 'unknown_key' });
        expect(verifyRecord('charter', signed, [])).toMatchObject({ ok: false, reason: 'unknown_key' });
    });

    it('will not sign a record that is not valid', () => {
        const { owners: _owners, ...noOwners } = charter;
        expect(() => signRecord('charter', noOwners as Unsigned<'charter'>, generateKey().secret_key)).toThrow(CouncilError);
        expect(() => signRecord('charter', noOwners as Unsigned<'charter'>, generateKey().secret_key)).toThrow(/owners is not set/);
    });

    it('leaves the record it was given alone, and ignores a signature already on it', () => {
        const key = generateKey();
        const before = structuredClone(charter);
        const again = signRecord('charter', { ...charter, signature: 'old', key_id: 'old' } as Unsigned<'charter'>, key.secret_key);
        expect(charter).toEqual(before);
        expect(verifyRecord('charter', again, [key.public_key]).ok).toBe(true);
    });

    it('refuses a key that is not 32 bytes', () => {
        expect(() => publicKeyOf('AAAA')).toThrow(CouncilError);
        expect(() => keyIdOf('AAAA')).toThrow(CouncilError);
    });
});
