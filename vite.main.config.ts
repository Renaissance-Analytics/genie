import { defineConfig } from 'vite';
import { hostIdentity } from './scripts/host-identity.mjs';
import { recordBundle } from './scripts/third-party-notices.mjs';

/**
 * The main process bundle — ESM, because `package.json` is `"type": "module"` and Electron
 * has supported ESM main since 28.
 */
export default defineConfig({
    // Which genie-host this build carries (Tynn #1318): written by the build itself, read by the feed, the app and the plan.
    plugins: [recordBundle('main'), hostIdentity()],
    // The test build that stops at each step of the keychain move (src/main/migration-holds.ts). Nothing that ships sets it.
    // The host-update row's mark (Tynn #1036 P6-2, scripts/vm-windows-update.ps1): its update is built with one, so that build
    // carries ANOTHER genie-host (host.js differs) and says so in the lifecycle log. Nothing that ships sets it.
    define: {
        // Where the stand-ins for the providers are is read in such a build alone (src/main/deploy-test-clouds.ts). Nothing that ships sets it.
        __GENIE_TEST_CLOUDS__: process.env.GENIE_TEST_CLOUDS === '1' ? 'true' : 'false',
        __GENIE_TEST_HOLDS__: process.env.GENIE_TEST_HOLDS === '1' ? 'true' : 'false',
        __GENIE_TEST_HOST_MARK__: JSON.stringify(process.env.GENIE_TEST_HOST_MARK ?? ''),
    },
    build: {
        outDir: 'dist/main',
        emptyOutDir: false,
        ssr: true,
        sourcemap: true,
        // `entry` picks doctor mode or Genie; `host` is genie-host, the agent host process
        // the window starts (src/main/genie-host.ts, the host split); `spawn-host` is the child main forks to create
        // processes off its own thread (src/main/spawn-host.ts, genie#1397; the host split's P5 absorbs it). Neither imports
        // anything from electron. Each is its own file, shared code chunks beside them.
        lib: { entry: { entry: 'src/main/entry.ts', main: 'src/main/main.ts', 'browser-process': 'src/main/browser-process.ts', 'workbook-process': 'src/main/workbook-process.ts', 'updater-process': 'src/main/updater-process.ts', 'through-launcher-process': 'src/main/through-launcher-process.ts', doctor: 'src/main/doctor.ts', host: 'src/main/genie-host.ts', 'spawn-host': 'src/main/spawn-host.ts', 'staging-acl-worker': 'src/main/staging-acl-worker.ts' }, formats: ['es'], fileName: (_format, name) => `${name}.js` },
        // Electron and Node builtins are provided by the runtime, not bundled.
        /*
         * `@napi-rs/keyring` is EXTERNAL, and it has to be: it is a native addon that loads its `.node`
         * binary with a `require` relative to its own package directory, which points at nothing from
         * inside `dist/main/main.js`. prism-acp is external for the same reason (Tynn #575): it finds
         * its prebuilt supervisor and the pin that checks it relative to its own package directory.
         */
        rollupOptions: { external: ['electron', '@napi-rs/keyring', '@particle-academy/prism-acp', /^node:/] },
    },
});
