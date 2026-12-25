#!/usr/bin/env node
/**
 * WHICH GENIE-HOST A BUILD CARRIES (Tynn #1318). One file, `dist/main/host-identity.json`, written by the main build itself
 * (vite.main.config.ts), so it can never be older than what it names. The feed (scripts/feed-host-identity.mjs), the running
 * app (src/main/host-identity.ts), the host's copy (src/main/host-runtime.ts) and the release plan
 * (scripts/track-release-plan.ts) all read it, so there is one answer to "is it the same host".
 *
 * WHAT IT COVERS, all of it found in the build and none of it listed by hand:
 *   files      host.js, every built file the host starts by its name (spawn-host.js, staging-acl-worker.js: a build entry
 *              whose file name one of the host's files says), and everything those import
 *   packages   every package those files import, and what those need, at the version and integrity package-lock.json holds
 *   native     those packages' programs and addons for THIS system, by their content as the packages ship them (a release
 *              signs some of them afterwards, which changes their bytes and not what they are)
 *   electron, caddy   the versions the host runs on and runs
 *
 * WHAT IT LEAVES OUT: Genie's version (an update that changes only the window has another one); the pages a phone or a browser
 * gets (dist/renderer: the running host serves the ones it came with until the next full update); and genie-launch.exe, which
 * the host runs from the install, so its next use is already the new one.
 *
 *   node scripts/host-identity.mjs [dist/main/host.js]     its hash, or why there is none
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HOST_IDENTITY_FILE = 'host-identity.json';
const HOST = 'host.js';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sorted = (entries) => Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/** Whether built code says a file's name in quotes, alone or at the end of a path: how the host names what it starts. */
export function saysFile(code, name) {
    return new RegExp(`["'\`](?:[^"'\`\\n]*/)?${name.replaceAll('.', '[.]')}["'\`]`).test(code);
}

/** The built files that are the host, and the packages they import. `chunks` = the bundler's own record of each file. */
export function hostParts(chunks) {
    const by = new Map(chunks.map((c) => [c.fileName, c]));
    if (!by.has(HOST)) throw new Error(`the build made no ${HOST}`);
    const starts = chunks.filter((c) => c.isEntry).map((c) => c.fileName);
    const entries = new Set([HOST]);
    const files = new Set();
    const imports = new Set();
    const todo = [HOST];
    while (todo.length > 0) {
        const name = todo.pop();
        if (files.has(name)) continue;
        files.add(name);
        const chunk = by.get(name);
        for (const id of [...chunk.imports, ...chunk.dynamicImports]) {
            if (by.has(id)) todo.push(id);
            else imports.add(id);
        }
        for (const start of starts) {
            if (start === name || !saysFile(chunk.code, start)) continue;
            entries.add(start);
            todo.push(start);
        }
    }
    return { entries: [...entries].sort(), files: [...files].sort(), imports: [...imports].sort() };
}

const packageOf = (id) => id.split('/').slice(0, id.startsWith('@') ? 2 : 1).join('/');

/** The packages behind these imports and everything they need, as package-lock.json places them: every system's. */
export function hostPackages(imports, lock) {
    const at = lock.packages ?? {};
    const find = (from, name) => {
        for (let dir = from; ; dir = dir.includes('/node_modules/') ? dir.slice(0, dir.lastIndexOf('/node_modules/')) : '') {
            const path = `${dir ? `${dir}/` : ''}node_modules/${name}`;
            if (at[path]) return path;
            if (!dir) return null;
        }
    };
    const out = new Map();
    const todo = [];
    for (const id of imports) {
        if (id.startsWith('node:') || builtinModules.includes(id)) continue;
        const path = find('', packageOf(id));
        if (!path) throw new Error(`the host imports ${id}, which package-lock.json does not hold`);
        todo.push(path);
    }
    while (todo.length > 0) {
        const path = todo.pop();
        const p = at[path];
        if (out.has(path)) continue;
        out.set(path, `${p.version} ${p.integrity ?? ''}`.trim());
        for (const name of Object.keys({ ...p.dependencies, ...p.optionalDependencies, ...p.peerDependencies })) {
            const next = find(path, name);
            if (next) todo.push(next);
            else if (p.dependencies?.[name]) throw new Error(`${path} needs ${name}, which package-lock.json does not hold`);
        }
    }
    return sorted(out);
}

const SYSTEM = /(?:^|[-_.])(win32|darwin|linuxmusl|linux|freebsd|android)(?=$|[-_.])/;
const mine = (system, platform) => system === platform || (system === 'linuxmusl' && platform === 'linux');

/** A package's programs and addons that run on this system, each by its content. A path that names another system is not one. */
export function nativeFiles(root, packages, platform) {
    const out = new Map();
    const walk = (path) => {
        for (const e of readdirSync(join(root, path), { withFileTypes: true })) {
            const here = `${path}/${e.name}`;
            const system = SYSTEM.exec(e.name)?.[1];
            if (system && !mine(system, platform)) continue;
            if (e.isDirectory()) {
                if (e.name !== 'node_modules') walk(here);
                continue;
            }
            const program = /[.](?:node|exe|dll|so|dylib)$/.test(e.name) || (!e.name.includes('.') && here.split('/').some((part) => mine(SYSTEM.exec(part)?.[1], platform)));
            if (program) out.set(here, sha256(readFileSync(join(root, here))));
        }
    };
    for (const path of packages) if (existsSync(join(root, path))) walk(path);
    return sorted(out);
}

/** The file's content with its own hash in front: 12 hex over the rest, so a cut or edited file does not match itself. */
export function sealed(content) {
    return { hash: sha256(JSON.stringify(content)).slice(0, 12), ...content };
}

/** The identity beside a built host.js, held to the files it names. Throws, in words, when there is none that can be used. */
export function readHostIdentity(hostScript) {
    const dir = dirname(hostScript);
    let read;
    try {
        read = JSON.parse(readFileSync(join(dir, HOST_IDENTITY_FILE), 'utf8'));
    } catch (error) {
        throw new Error(`no readable ${HOST_IDENTITY_FILE} beside ${hostScript} (npm run build writes it): ${error.message}`);
    }
    const { hash, ...content } = read ?? {};
    if (content.schema !== 1 || !content.files?.[HOST] || sealed(content).hash !== hash) throw new Error(`${HOST_IDENTITY_FILE} beside ${hostScript} is not whole`);
    for (const [name, sum] of Object.entries(content.files)) {
        let now = null;
        try { now = sha256(readFileSync(join(dir, name))); } catch { /* said below */ }
        if (now !== sum) throw new Error(`${name} beside ${hostScript} is ${now === null ? 'missing' : 'another one'}: ${HOST_IDENTITY_FILE} does not name this host`);
    }
    return read;
}

function electronVersion(lock) {
    const version = lock.packages?.['node_modules/electron']?.version;
    if (!version) throw new Error('package-lock.json does not hold electron');
    return version;
}

function caddyVersion(root) {
    const version = /^export const CADDY_VERSION = '([^']+)';/m.exec(readFileSync(join(root, 'src/main/caddy-runtime.ts'), 'utf8'))?.[1];
    if (!version) throw new Error('CADDY_VERSION is not in src/main/caddy-runtime.ts');
    return version;
}

/** The main build's part: it writes the identity after its files. */
export function hostIdentity({ root = process.cwd(), platform = process.platform, arch = process.arch } = {}) {
    return {
        name: 'genie-host-identity',
        apply: 'build',
        writeBundle(options, bundle) {
            const dir = resolve(root, options.dir);
            const { entries, files, imports } = hostParts(Object.values(bundle).filter((c) => c.type === 'chunk'));
            const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
            const packages = hostPackages(imports, lock);
            const identity = sealed({
                schema: 1,
                system: `${platform}-${arch}`,
                entries,
                files: sorted(files.map((name) => [name, sha256(readFileSync(join(dir, name)))])),
                packages,
                native: nativeFiles(root, Object.keys(packages), platform),
                electron: electronVersion(lock),
                caddy: caddyVersion(root),
            });
            writeFileSync(join(dir, HOST_IDENTITY_FILE), `${JSON.stringify(identity, null, 2)}\n`);
        },
    };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
    try {
        console.log(readHostIdentity(process.argv[2] ?? 'dist/main/host.js').hash);
    } catch (error) {
        console.error(`host-identity: ${error.message}`);
        process.exit(1);
    }
}
