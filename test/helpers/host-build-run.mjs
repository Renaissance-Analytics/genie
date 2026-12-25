// The main build of test/helpers/host-build.ts's small Genie, run where that Genie lies, as npm runs the real one: the bundler
// writes each source's path from the folder it is run in into what it makes.
import { build } from 'vite';
import { hostIdentity } from '../../scripts/host-identity.mjs';

await build({
    configFile: false, root: process.cwd(), logLevel: 'error', plugins: [hostIdentity({ platform: 'linux', arch: 'x64' })],
    build: {
        outDir: 'dist/main', emptyOutDir: false, ssr: true, sourcemap: true,
        lib: { entry: { main: 'src/main/main.ts', host: 'src/main/genie-host.ts', 'spawn-host': 'src/main/spawn-host.ts' }, formats: ['es'], fileName: (_format, name) => `${name}.js` },
    },
});
