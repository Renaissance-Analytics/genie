import type { fileLockIdentityStatus } from '@particle-academy/prism-harness';

/**
 * The host's log line when prism-harness could not read this computer's start, which the locks of the chat files are made with (Tynn #1629);
 * `null` when it could. Where Windows refuses the reading each try took 5 to 12 seconds, and nothing said why chats were slow. The package
 * does not say the reason yet.
 */
export function lockIdentityLine(status: Pick<ReturnType<typeof fileLockIdentityStatus>, 'code' | 'sample_duration_ms' | 'retry_after_ms'>): string | null {
    if (status.code === null) return null;
    const again = status.retry_after_ms === null ? '' : `, tried again after ${Math.round(status.retry_after_ms)} ms`;
    return `lock identity not read: this computer refused or did not answer the reading of its start (took ${Math.round(status.sample_duration_ms)} ms${again}). Every chat write may wait for it; the reason is not known.`;
}
