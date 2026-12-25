import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { HOST_IDENTITY_FILE, sealed } from '../../scripts/host-identity.mjs';

/**
 * A SMALL GENIE, REALLY BUILT (Tynn #1318): a window (main.js), a host (host.js) that starts spawn-host.js by its path, a file
 * both use, packages of each, and the main build's own way of writing the host's identity. `dir` is a folder of its own.
 */
const pkg = (version: string, more: Record<string, unknown> = {}) => ({ version, integrity: `sha512-${version}`, ...more });

export const SMALL_GENIE: Readonly<Record<string, string>> = {
    'package.json': '{"name":"small","version":"2.0.0-beta.70","type":"module"}',
    'package-lock.json': JSON.stringify({
        packages: {
            '': { name: 'small', version: '2.0.0-beta.70' },
            'node_modules/host-dep': pkg('1.0.0', { dependencies: { inner: '^1' }, optionalDependencies: { 'helper-linux-x64': '1', 'helper-win32-x64': '1' } }),
            'node_modules/inner': pkg('1.0.0'),
            'node_modules/helper-linux-x64': pkg('1.0.0', { os: ['linux'], cpu: ['x64'] }),
            'node_modules/helper-win32-x64': pkg('1.0.0', { os: ['win32'], cpu: ['x64'] }),
            'node_modules/window-dep': pkg('1.0.0'),
            'node_modules/electron': pkg('45.0.0', { dev: true }),
        },
    }),
    'src/main/caddy-runtime.ts': "export const CADDY_VERSION = '2.0.0';\n",
    'src/main/shared.ts': "import { join } from 'node:path';\nexport const shared = (name: string): string => join('shared one', name);\n",
    'src/main/genie-host.ts': "import { fork } from 'node:child_process';\nimport { dep } from 'host-dep';\nimport { dirname, join } from 'node:path';\nimport { fileURLToPath } from 'node:url';\nimport { shared } from './shared.js';\nconsole.log('host one', dep, shared('host'));\nfork(join(dirname(fileURLToPath(import.meta.url)), 'spawn-host.js'));\n",
    'src/main/spawn-host.ts': "console.log('spawn host one');\n",
    'src/main/main.ts': "import { dep } from 'window-dep';\nimport { shared } from './shared.js';\nconsole.log('window one', dep, shared('window'));\n",
    'node_modules/host-dep/package.json': '{"name":"host-dep","version":"1.0.0","type":"module","main":"index.js"}',
    'node_modules/host-dep/index.js': 'export const dep = 1;\n',
    'node_modules/host-dep/bin/linux-x64/helper': 'the helper for this system',
    'node_modules/host-dep/bin/win32-x64/helper.exe': 'the helper for the other system',
    'node_modules/window-dep/package.json': '{"name":"window-dep","version":"1.0.0","type":"module","main":"index.js"}',
    'node_modules/window-dep/index.js': 'export const dep = 2;\n',
};

/** Builds it in `dir`, with some files changed, and answers its dist/main/host.js. */
export function buildSmallGenie(dir: string, changed: Readonly<Record<string, (text: string) => string>> = {}): string {
    for (const [path, text] of Object.entries(SMALL_GENIE)) {
        const now = changed[path]?.(text) ?? text;
        if (changed[path] && now === text) throw new Error(`nothing changed in ${path}`);
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), now);
    }
    const run = spawnSync(process.execPath, [resolve('test/helpers/host-build-run.mjs')], { cwd: dir, encoding: 'utf8' });
    if (run.status !== 0) throw new Error(`the small Genie was not built: ${run.stdout}${run.stderr}`);
    return join(dir, 'dist', 'main', 'host.js');
}

export const builtText = (hostScript: string, name = 'host.js'): string => readFileSync(join(dirname(hostScript), name), 'utf8');

/** The identity of a host that was written by hand: these files of `dir`, nothing else. Answers its hash. */
export function putHostIdentity(dir: string, names: readonly string[]): string {
    const files = Object.fromEntries(names.map((name) => [name, createHash('sha256').update(readFileSync(join(dir, name))).digest('hex')]));
    const identity = sealed({ schema: 1, entries: ['host.js'], files });
    writeFileSync(join(dir, HOST_IDENTITY_FILE), JSON.stringify(identity));
    return identity.hash;
}
