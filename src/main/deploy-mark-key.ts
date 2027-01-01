import { randomBytes } from 'node:crypto';
import { notReadBack, type Keychain, type SecretName } from './keychain.js';

/**
 * THE KEY FOR THE MARKS OF VARIABLES (Tynn #874). A mark stands for a value in a plan that waits, so the key is kept in the OS keychain and is the
 * same at the next start: with another one each value would seem to have changed.
 *
 * A keychain that does not answer, or keeps nothing, gives this start a key of its own, and what is kept there is never written over. The runner
 * sees that a plan's marks are of another key, and compares nothing with them.
 */
const NAME: SecretName = 'deploy/mark-key';

export async function keptMarkKey(keychain: Pick<Keychain, 'get' | 'set'>, log: (line: string) => void): Promise<string> {
    const fresh = randomBytes(32).toString('hex');
    let why: string | null;
    try {
        const kept = await keychain.get(NAME);
        if (kept.kind === 'value') return kept.value;
        if (kept.kind === 'missing') {
            const written = await keychain.set(NAME, fresh);
            why = written.ok ? notReadBack(await keychain.get(NAME), fresh) : written.reason;
        } else why = kept.reason;
    } catch (error) { why = error instanceof Error ? error.message : String(error); }
    if (why !== null) log(`deploy: the key for the marks of variables is only for this start: ${why}`);
    return fresh;
}
