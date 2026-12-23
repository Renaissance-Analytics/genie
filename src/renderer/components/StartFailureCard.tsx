import type { StartFailure, StartFix } from '../../core/claude-start-failure.js';

export type StartFixAnswer = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** Claude Code did not start (Tynn #1218). */
export function StartFailureCard(_props: { readonly failure: StartFailure; readonly onFix?: ((fix: StartFix) => Promise<StartFixAnswer>) | undefined }) {
    return null;
}
