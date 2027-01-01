/** This device's store; `null` where there is none, or it refuses. */
export function deviceStore(): Storage | null {
    try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; }
}
