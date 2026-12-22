import { createHash } from 'node:crypto';
import { canonicalize } from './canonical.js';

/** `sha256:` and the hex sha256 of a text's UTF-8 bytes. */
export function digest(text: string): string {
    return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

/** What a round's ballots are bound to: the approach, frozen. */
export function approachDigest(approach: string): string {
    // Refuses a lone surrogate: UTF-8 would write every one as U+FFFD, and two approaches would share a digest.
    canonicalize(approach);
    return digest(approach);
}

/** The field a record's signature is in: a ballot's envelope calls it `ballot_sig`. */
export function signatureField(record: object): 'ballot_sig' | 'signature' {
    return (record as { schema?: unknown }).schema === 'council/signed-ballot.v1' ? 'ballot_sig' : 'signature';
}

/** The bytes a signature is over: the canonical form of everything but the signature. */
export function signedText(record: object): string {
    const field = signatureField(record);
    return canonicalize(Object.fromEntries(Object.entries(record).filter(([k]) => k !== field)));
}

/** A record's digest, over the same bytes as its signature: a charter's in a ruling, a workflow's in a tally. */
export function recordDigest(record: object): string {
    return digest(signedText(record));
}
