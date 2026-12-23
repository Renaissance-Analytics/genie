import type { GenieMailSetup } from '../core/genie-mail-inbox.js';
import { toolchainRefusalOf, type FeatureAction, type FeatureData } from './features.js';

/**
 * THE INBOX'S ONE BUTTON WHILE GENIE MAIL IS NOT READY (Tynn #1242). Each way of starting Docker is the one Genie has: Docker
 * Desktop by the host, Linux's own engine with the person's password, and none here at all in the Toolchain. Answers why it
 * came to nothing, or null; what happens next is pushed by the host.
 */
export async function pressMailSetup(setup: GenieMailSetup, ask: (action: FeatureAction) => Promise<FeatureData>, go: (route: string) => void): Promise<string | null> {
    if (setup.state === 'working') return null;
    if (setup.state !== 'docker') { await ask({ kind: 'mail.setUp' }); return null; }
    if (setup.how === 'install') { go('genie://settings/toolchain'); return null; }
    if (setup.how === 'start') { await ask({ kind: 'services.startDocker' }); return null; }
    const action: FeatureAction = { kind: 'toolchain.startDocker' };
    const refusal = toolchainRefusalOf(action, await ask(action));
    if (refusal) return refusal.reason;
    const after = await ask({ kind: 'mail.setUp' });
    // It runs, and Genie still cannot reach it: this login does not carry the docker group yet (Tynn #970).
    return after.mail?.setup?.state === 'docker' ? after.toolchain?.result ?? null : null;
}
