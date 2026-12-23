import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { recordBundle } from './scripts/third-party-notices.mjs';

const { version: genieVersion } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

/**
 * The main process bundle — ESM, because `package.json` is `"type": "module"` and Electron
 * has supported ESM main since 28.
 */
export default defineConfig({
    plugins: [recordBundle('main')],
    // The test build that stops at each step of the keychain move (src/main/migration-holds.ts). Nothing that ships sets it.
    // The host-update row's mark (Tynn #1036 P6-2, scripts/vm-windows-update.ps1): its update is built with one, so that build
    // carries ANOTHER genie-host (host.js differs) and says so in the lifecycle log. Nothing that ships sets it.
    define: {
        __GENIE_TEST_HOLDS__: process.env.GENIE_TEST_HOLDS === '1' ? 'true' : 'false',
        __GENIE_TEST_HOST_MARK__: JSON.stringify(process.env.GENIE_TEST_HOST_MARK ?? ''),
        // The Genie this is, held to Tynn's min_genie (src/main/genie-build-version.ts, PM GC-1).
        __GENIE_VERSION__: JSON.stringify(genieVersion),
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
        lib: { entry: { entry: 'src/main/entry.ts', main: 'src/main/main.ts', 'browser-process': 'src/main/browser-process.ts', 'updater-process': 'src/main/updater-process.ts', doctor: 'src/main/doctor.ts', host: 'src/main/genie-host.ts', 'spawn-host': 'src/main/spawn-host.ts', 'staging-acl-worker': 'src/main/staging-acl-worker.ts' }, formats: ['es'], fileName: (_format, name) => `${name}.js` },
        // Electron and Node builtins are provided by the runtime, not bundled.
        /*
         * `node-pty` is EXTERNAL, and it has to be: it is a native addon that loads its `.node`
         * binary with a `require` relative to its own package directory. Bundled into
         * `dist/main/main.js`, that relative path points at nothing and the first terminal
         * dies with "Failed to load native module". So the main bundle imports it from
         * `node_modules` at runtime, which `electron-builder.yml` packs explicitly (it is a
         * PEER of fancy-term-host, and electron-builder's dependency walk does not follow
         * peers) and keeps outside the asar (`asarUnpack`). fancy-term-host itself is bundled;
         * its `import { spawn } from 'node-pty'` becomes the external import.
         *
         * prism-acp is external for the same reason (Tynn #575): it finds its prebuilt supervisor and the pin that checks it
         * relative to its own package directory.
         */
        rollupOptions: { external: ['electron', 'node-pty', '@napi-rs/keyring', '@particle-academy/prism-acp', /^node:/] },
    },
});
