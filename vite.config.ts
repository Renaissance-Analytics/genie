import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { recordBundle } from './scripts/third-party-notices.mjs';

/** In a test with a page only (test/helpers/node-sqlite.ts): what is built never has it, so a page that asks for a database still fails there. */
const sqliteForPages = {
    name: 'genie:sqlite-for-tests-with-a-page', enforce: 'pre' as const,
    resolveId(this: { environment?: { name: string } }, id: string) {
        return id === 'node:sqlite' && this.environment?.name === 'client' ? fileURLToPath(new URL('./test/helpers/node-sqlite.ts', import.meta.url)) : null;
    },
};

/**
 * The renderer's build.
 *
 * ## No `@vitejs/plugin-react`
 *
 * Measured: `@vitejs/plugin-react@6` requires `vite@^8`, and vitest pins vite at `<=7`. One of
 * the two had to give, and the plugin's only contribution is Fast Refresh for a dev server —
 * which the house rules forbid on this machine anyway. Vite compiles `.tsx` with esbuild from
 * `jsx: "react-jsx"` in `tsconfig.json` with no plugin at all, so dropping it costs the build
 * nothing and keeps one test runner rather than two.
 *
 * ## `base: './'`
 *
 * Electron loads the built renderer over `file://`, where an absolute `/assets/...` resolves
 * against the filesystem root and every asset 404s into a blank white window.
 */
export default defineConfig({
    base: './',
    plugins: [tailwindcss(), recordBundle('renderer'), ...(process.env['VITEST'] ? [sqliteForPages] : [])],
    build: {
        outDir: 'dist/renderer',
        emptyOutDir: true,
        // A desktop app ships its own sources for its own debugging. Nothing here is served
        // to a third party, so there is nothing to withhold.
        sourcemap: true,
        // Alert sounds are always files of their own (Tynn #441), never inlined as data: URLs however small, so CI's
        // sound-assets-check can see each one in what was built. Everything else keeps Vite's default.
        assetsInlineLimit: (file: string) => (/\.(wav|ogg|mp3|flac|m4a|aac|opus)$/i.test(file) ? false : undefined),
        // Two pages: Genie, and the doctor window (`genie --doctor`), which loads only the doctor renderer.
        rollupOptions: { input: { index: 'index.html', doctor: 'doctor.html', question: 'question.html', 'host-wait': 'host-wait.html', browser: 'browser.html', 'host-directory': 'host-directory.html' } },
    },
    test: {
        /*
         * The tests are the files under `test/`. Vitest's default is every `*.test.*` anywhere, which on 2026-10-12
         * picked up a row's STAGED test under `.patch/` (placed there for the batch's patch script to copy in) and
         * ran it against a tree the row was not applied to yet — a red suite about nothing. The live checks
         * (`test/live/*.live.ts`) are named so they stay out of the default run.
         */
        include: ['test/**/*.test.{ts,tsx}'],
        // Electron's binary is installed, completely, before any worker starts (genie#1260): see test/global-setup.ts.
        globalSetup: ['test/global-setup.ts'],
        // A failed ACL nobody provoked fails the run (test/acl-guard.test.ts).
        // And no test reaches a real provider (test/no-provider-874.test.ts).
        setupFiles: ['test/setup-acl-guard.ts', 'test/setup-no-provider.ts'],
        exclude: ['**/node_modules/**', '.patch/**'],
    },
});
