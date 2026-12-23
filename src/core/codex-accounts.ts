/** Codex's own sign-in page, and nothing else: https, OpenAI's sign-in host exactly, no user info, no port, no spaces. */
export function isCodexSignInUrl(candidate: unknown): candidate is string {
    if (typeof candidate !== 'string' || candidate.length > 8192 || /[\s\x00-\x1f\x7f]/.test(candidate)) return false;
    try {
        const url = new URL(candidate);
        return url.protocol === 'https:' && url.hostname === 'auth.openai.com' && url.port === '' && url.username === '' && url.password === '';
    } catch { return false; }
}
