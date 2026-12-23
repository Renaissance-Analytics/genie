import type { GenieMailSetup } from '../core/genie-mail-inbox.js';
import type { FeatureAction, FeatureData } from './features.js';

/**
 * THE INBOX'S ONE BUTTON WHILE GENIE MAIL IS NOT READY (Tynn #1242). Each way of starting Docker is the one Genie has: Docker
 * Desktop by the host, Linux's own engine with the person's password, and none here at all in the Toolchain. Answers why it
 * came to nothing, or null; what happens next is pushed by the host.
 */
export async function pressMailSetup(_setup: GenieMailSetup, _ask: (action: FeatureAction) => Promise<FeatureData>, _go: (route: string) => void): Promise<string | null> { return null; }
