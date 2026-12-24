/**
 * THE GO MODULES IN CADDY, WITH THEIR LICENCES (Tynn #1224): `npm run write:caddy-modules`, after CADDY_VERSION changes in
 * src/main/caddy-runtime.ts. It writes scripts/caddy-modules.json, which the build puts in the third-party notices.
 *
 * Nothing in it is taken on trust: the four Caddy programs Genie ships are the pinned ones (sha512), the modules are the ones
 * those programs say they were made from, and each module, from Go's public module proxy, has the hash the program names for
 * it. fetch-caddy.ts refuses a Caddy this file is not of, so a new one cannot be packed without running this.
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import yauzl from 'yauzl';
import type { Entry } from 'yauzl';
import { retry } from '../src/core/retry.js';
import { CADDY_VERSION, caddyDownload } from '../src/main/caddy-runtime.js';
import { CADDY_MODULES, goModulesIn, type CaddyModules, type GoModule } from './program-parts.mjs';

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const TEXT = /^(?:licen[cs]e|copying|unlicense|notice|copyright|patents|third[-_ ]?party)/i;
const NOT_TEXT = /[.](?:[cm]?[jt]sx?|json|map|rs|toml|html|go|prototext)$/i;

/** Go's hash of a module (golang.org/x/mod/sumdb/dirhash, "h1:"): over the hash and the name of every file of its archive. */
export function goSum(files: ReadonlyMap<string, Buffer>): string {
    const all = createHash('sha256');
    for (const name of [...files.keys()].sort(compare)) all.update(`${createHash('sha256').update(files.get(name)!).digest('hex')}  ${name}\n`);
    return `h1:${all.digest('base64')}`;
}

/** A module's licence and notice files: those at its top, and those of a folder whose code is in one of the programs. */
export function moduleTexts(prefix: string, files: ReadonlyMap<string, Buffer>, programs: readonly Buffer[]): Array<{ file: string; text: string }> {
    const out: Array<{ file: string; text: string }> = [];
    for (const name of [...files.keys()].sort(compare)) {
        const file = name.slice(prefix.length);
        const base = file.split('/').at(-1)!;
        if (!TEXT.test(base) || NOT_TEXT.test(base)) continue;
        // Go keeps the name of each source file it compiled in: that says whether the folder's code is in the program.
        if (file !== base && !programs.some((p) => p.includes(`${prefix}${dirname(file)}/`))) continue;
        out.push({ file, text: files.get(name)!.toString('utf8').replace(/^\uFEFF/, '').replaceAll('\r\n', '\n').trim() });
    }
    return out;
}

/** An upper-case letter in a module's name, as the proxy's addresses have it. */
export const escaped = (name: string): string => name.replace(/[A-Z]/g, (c) => `!${c.toLowerCase()}`);

async function get(url: string): Promise<Buffer> {
    return retry(async () => {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`);
        return Buffer.from(await res.arrayBuffer());
    }, { attempts: 4, delayMs: 2000 });
}

function unzip(bytes: Buffer): Promise<Map<string, Buffer>> {
    return new Promise((resolve, reject) => {
        yauzl.fromBuffer(bytes, { lazyEntries: true }, (error, zip) => {
            if (error || !zip) { reject(error ?? new Error('not a zip')); return; }
            const files = new Map<string, Buffer>();
            zip.on('error', reject).on('end', () => resolve(files)).on('entry', (entry: Entry) => {
                if (entry.fileName.endsWith('/')) { zip.readEntry(); return; }
                zip.openReadStream(entry, (failed, stream) => {
                    if (failed || !stream) { reject(failed ?? new Error(entry.fileName)); return; }
                    const parts: Buffer[] = [];
                    stream.on('data', (part: Buffer) => parts.push(part)).on('error', reject).on('end', () => { files.set(entry.fileName, Buffer.concat(parts)); zip.readEntry(); });
                });
            });
            zip.readEntry();
        });
    });
}

/** One file out of a plain tar. */
function fromTar(tar: Buffer, name: string): Buffer {
    for (let at = 0; at + 512 <= tar.length;) {
        const field = (from: number, length: number) => tar.subarray(at + from, at + from + length).toString('latin1').split('\0')[0]!.trim();
        const size = parseInt(field(124, 12) || '0', 8);
        if (field(0, 100) === name) return tar.subarray(at + 512, at + 512 + size);
        at += 512 + Math.ceil(size / 512) * 512;
    }
    throw new Error(`${name} is not in the archive`);
}

async function main(): Promise<void> {
    const programs: Buffer[] = [];
    for (const platform of ['win32', 'linux'] as const) for (const arch of ['x64', 'arm64'] as const) {
        const d = caddyDownload(platform, arch);
        const bytes = await get(d.url);
        if (createHash('sha512').update(bytes).digest('hex') !== d.sha512) throw new Error(`${d.url} is not the pinned one`);
        programs.push(d.archive === 'zip' ? (await unzip(bytes)).get(d.binaryInArchive)! : fromTar(gunzipSync(bytes), d.binaryInArchive));
    }
    const records = programs.map(goModulesIn);
    const go = records[0]!.go;
    if (records.some((r) => r.go !== go)) throw new Error('the Caddy programs are not of one Go');
    const modules = new Map<string, GoModule>(records.flatMap((r) => r.modules).map((m) => [`${m.name} ${m.version}`, m]));
    const file: CaddyModules = { caddy: CADDY_VERSION, parts: [], texts: {} };
    const add = (part: { name: string; version: string; sum?: string }, texts: Array<{ file: string; text: string }>) => {
        file.parts.push({ ...part, texts: texts.map((t) => {
            const key = createHash('sha256').update(t.text).digest('hex').slice(0, 16);
            file.texts[key] = t.text;
            return { file: t.file, text: key };
        }) });
    };
    const source = `https://raw.githubusercontent.com/golang/go/go${go}/`;
    add({ name: 'Go', version: go }, await Promise.all(['LICENSE', 'PATENTS'].map(async (f) => ({ file: f, text: (await get(source + f)).toString('utf8').trim() }))));
    for (const m of modules.values()) {
        const files = await unzip(await get(`https://proxy.golang.org/${escaped(m.name)}/@v/${escaped(m.version)}.zip`));
        if (goSum(files) !== m.sum) throw new Error(`${m.name} ${m.version} is not the module Caddy was made from`);
        add({ name: m.name, version: m.version, sum: m.sum }, moduleTexts(`${m.name}@${m.version}/`, files, programs));
    }
    file.parts.sort((a, b) => compare(a.name, b.name) || compare(a.version, b.version));
    file.texts = Object.fromEntries(Object.entries(file.texts).sort(([a], [b]) => compare(a, b)));
    writeFileSync(CADDY_MODULES, `${JSON.stringify(file, null, 1)}\n`);
    console.log(`${CADDY_MODULES}: Caddy ${CADDY_VERSION}, Go ${go}, ${modules.size} modules, ${Object.keys(file.texts).length} texts`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    process.chdir(fileURLToPath(new URL('..', import.meta.url)));
    await main();
}
