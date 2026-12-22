import { describe, expect, it } from 'vitest';
import { claimsIn, wrongReason } from '../src/core/compliance/claims.js';

/**
 * THE WORDS GENIE NEVER CLAIMS WITH (Tynn #504): compliant, certified, audited, exempt, secure. Both directions: a claim
 * is caught however it is dressed, and text that only names a thing passes. Where the word is used and nothing is
 * claimed, the record says which sentence and why; a guess from the grammar would let a claim through.
 */

const words = (text: string) => claimsIn(text).map((c) => c.word.toLowerCase());

describe('a claim is caught', () => {
    it.each([
        ['This repo is compliant.', ['compliant']],
        ['Your app is SOC 2 certified', ['certified']],
        ['Audited every year by an independent firm.', ['audited']],
        ['A small team is exempt.', ['exempt']],
        ['After this step the service is secure.', ['secure']],
        ['GDPR-COMPLIANT hosting', ['compliant']],
        ['status: is_compliant', ['compliant']],
        ['This repo is non-compliant.', ['compliant']],
        ['This repo is noncompliant.', ['noncompliant']],
        ['This service complies with the Example Act.', ['complies']],
        ['Backups are stored securely.', ['securely']],
        ['Fully secured and exempted.', ['secured', 'exempted']],
    ])('%s', (text, found) => {
        expect(words(text)).toEqual(found);
    });

    it('every claim in a text is reported, each with its own sentence', () => {
        expect(claimsIn('It is certified. Rotate the keys.\nIt is secure.')).toEqual([
            { word: 'certified', sentence: 'It is certified.' },
            { word: 'secure', sentence: 'It is secure.' },
        ]);
    });

    it('a term beside it does not hide a claim', () => {
        expect(words('A secure cookie makes the app secure.')).toEqual(['secure']);
        expect(words('We follow the PCI Secure Software Standard and are certified.')).toEqual(['certified']);
    });

    it('a sentence with a "not" in it is still caught: which part the "not" governs is not guessed', () => {
        expect(words('This repo is compliant, not just documented.')).toEqual(['compliant']);
        expect(words('There is no doubt that it is secure.')).toEqual(['secure']);
    });
});

describe('text that claims nothing passes', () => {
    it.each([
        'SOC 2 is not a certification: it is an attestation report.',
        'The PCI Secure Software Standard covers payment software.',
        'Send the session id over HTTPS/secure cookie only.',
        'Set the Secure attribute and HttpOnly on the session cookie.',
        'The NIST Secure Software Development Framework is guidance.',
        'Write down your secure development practices.',
        'A certified public accountant issues the report.',
        'Compliance work needs an owner, an audit log and a security contact.',
        'Notice of a breach of unsecured data; an insecure default.',
        'The auditor asks for certificates and for the exemption request.',
    ])('%s', (text) => {
        expect(claimsIn(text)).toEqual([]);
    });
});

describe('a sentence the record declares', () => {
    const denied = { sentence: 'The scheme never calls a product certified.', because: 'denies' } as const;

    it('passes, and only that whole sentence does', () => {
        expect(claimsIn('Read the listing. The scheme never calls\n a product certified.', [])).toHaveLength(1);
        expect(claimsIn('Read the listing. The scheme never calls a  product certified.', [denied])).toEqual([]);
        expect(claimsIn(`${denied.sentence} This one is certified.`, [denied])).toEqual([{ word: 'certified', sentence: 'This one is certified.' }]);
        expect(claimsIn('It is certified.', [{ sentence: 'is certified', because: 'denies' }])).toHaveLength(1);
    });

    it.each([
        ['The scheme never calls a product certified.', 'denies'],
        ['It isn’t certified.', 'denies'],
        ['Are you certified?', 'asks'],
        ['A customer asks "Are you certified?"', 'asks'],
        ['The badge says "Certified" and names nobody.', 'quotes'],
        ['The Example Act leaves firms with fewer than 10 people exempt from Article 3.', 'rule'],
    ] as const)('its reason holds: %s (%s)', (sentence, because) => {
        expect(wrongReason({ sentence, because })).toBeNull();
    });

    it.each([
        ['The product is certified, not audited.', 'denies'],
        ['The product is certified.', 'denies'],
        ['The product is certified.', 'asks'],
        ['The "Example" product is certified.', 'quotes'],
        ['The product is certified.', 'rule'],
        ['The service is secure.', 'rule'],
        ['Our customer’s app is compliant.', 'rule'],
        ['Your firm is exempt from Article 3.', 'rule'],
        ['This repo is exempt from Article 3.', 'rule'],
        ['Genie is certified under the scheme.', 'rule'],
        ['The report names an owner.', 'denies'],
    ] as const)('its reason does not hold: %s (%s)', (sentence, because) => {
        expect(wrongReason({ sentence, because })).toEqual(expect.any(String));
    });
});
