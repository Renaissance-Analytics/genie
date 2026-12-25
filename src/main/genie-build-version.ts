declare const __GENIE_VERSION__: string | undefined;

/**
 * THE GENIE THIS IS, AS BUILT (PM GC-1, Tynn #1099): package.json's version, put in at build time by vite.main.config.ts
 * (and by vite.config.ts for the tests). Tynn's /api/meta names the oldest Genie it serves (`min_genie`), and the account
 * holds this build to it. null in a run that was not built with it: then the API date alone decides.
 */
export const GENIE_BUILD_VERSION: string | null = typeof __GENIE_VERSION__ === 'string' && __GENIE_VERSION__ !== '' ? __GENIE_VERSION__ : null;

/** The Genie a running host says it is (Tynn #1318). Today: the one it was built as, whatever it is started with. */
export function runningGenieVersion(_build: string, _packageJson: string): string | null {
    return GENIE_BUILD_VERSION;
}
