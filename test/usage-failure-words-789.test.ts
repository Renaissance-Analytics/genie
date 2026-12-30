import { describe, expect, it } from 'vitest';
import { usageFailureWords } from '../src/core/usage-failure.js';

/**
 * A USAGE READ THAT FAILED, IN WORDS A PERSON CAN ACT ON (Tynn #789). Every reason a failed read can carry maps to a plain
 * sentence, and a next step where there is one; the raw detail goes behind "details", never in the sentence.
 *
 * The provider's reasons are Claude Code's assistant `error` values as prism-acp 0.48.0 names them (CLAUDE_KINDS in its
 * turn-failure.js, plus `server_error`, which Claude Code 2.1.332 ends a 529 with); Genie's own are the failures the provider
 * never saw (main/claude-usage-read.ts and the probe's canRead in main/genie-host.ts).
 */
const PROVIDER = ['oauth_org_not_allowed', 'authentication_failed', 'cloud_credential_error', 'billing_error', 'account_on_hold', 'verification_required', 'rate_limit', 'overloaded', 'server_error'];
const GENIE = ['timeout', 'ended', 'cannot-ask', 'no-reading', 'who-unknown', 'home-other-account', 'signed-out'];
const GENERIC = usageFailureWords('unknown');

describe('usageFailureWords', () => {
    it("oauth_org_not_allowed: the organization does not allow it, and what to do about it", () => {
        const w = usageFailureWords('oauth_org_not_allowed');
        expect(w.words).toMatch(/organization/i);
        expect(w.words).not.toMatch(/oauth|_/);
        expect(w.next).toMatch(/admin|another account/i);
    });

    it.each([...PROVIDER, ...GENIE])('%s has words of its own: a sentence, no code, no JSON', (code) => {
        const w = usageFailureWords(code);
        expect(w.words).not.toBe(GENERIC.words);
        expect(w.words).toMatch(/^[A-Z].*\.$/);
        expect(w.words).not.toMatch(/[{}"_]/);
        expect(w.words).not.toContain(code);
        if (w.next !== null) expect(w.next).toMatch(/^[A-Z].*\.$/);
        // The one line a card keeps for it (Tynn #1591): a few words, no sentence.
        for (const provider of ['claude', 'codex']) expect(usageFailureWords(code, provider).short).toMatch(/^[A-Z][^{}"_]{8,35}[^.]$/);
    });

    it('an account that is signed out, or refused its sign-in, says to sign in again', () => {
        expect(usageFailureWords('signed-out').next).toMatch(/sign in/i);
        expect(usageFailureWords('authentication_failed').next).toMatch(/sign in/i);
    });

    it('a reason nobody has named yet still reads as a sentence, with Check usage now as its step', () => {
        const w = usageFailureWords('some_new_reason');
        expect(w).toEqual(GENERIC);
        expect(w.words).toMatch(/^[A-Z].*\.$/);
        expect(w.next).toMatch(/check usage now/i);
    });

    it('an own property only: "constructor" is not a known reason', () => {
        expect(usageFailureWords('constructor')).toEqual(GENERIC);
    });
});
