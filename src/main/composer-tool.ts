import { createHash, createVerify, randomBytes } from 'node:crypto';
import { chmodSync, constants, copyFileSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renameOverSync } from '../core/atomic-rename.js';
import {
    COMPOSER_ALIAS_FILES, COMPOSER_RELEASE_KEY, composerAliases, composerCurrentText, composerDirs, composerForPhp, composerPharUrl, composerScript,
    composerSha256, otherComposers, readComposerCurrent, withoutComposerAlias, type ComposerAlias, type ComposerCurrent, type ComposerView,
} from '../core/php-composer.js';
import { COMPOSER_VERSIONS } from '../core/toolchain-indexes.js';
import { changePersonsFile, LeftAlone } from './persons-file.js';
import { nodePhpVersionsFs, type Fetched } from './php-versions.js';
import type { InstallOutcome } from './toolchain-ops.js';
import type { CommandRunner } from './toolchain-prober.js';

/**
 * COMPOSER, INSTALLED AND KEPT NEW BY GENIE (Tynn #1396); core/php-composer.ts says what lies where.
 *
 * - Nothing is written before the download has both the checksum getcomposer.org publishes and the signature of Composer's release key,
 *   and nothing takes the installed one's place before it has started with this machine's PHP. So a failure of any kind leaves the
 *   one that was there answering.
 * - It comes by itself where the PHP is Genie's, and on a press where it is the person's own.
 * - The person's own Composer, its home, its sign-ins and its cache are never opened or moved.
 */
export interface ComposerFs {
    exists(path: string): boolean;
    isFile(path: string): boolean;
    list(dir: string): string[];
    readText(path: string): string | null;
    readBytes(path: string): Uint8Array | null;
    writeBytes(path: string, bytes: Uint8Array): void;
    makeRunnable(path: string): void;
    mkdirp(dir: string): void;
    /** A folder or a file to a name that is free. */
    rename(from: string, to: string): void;
    /** A file over the one that is there, whole or not at all. */
    replace(from: string, to: string): void;
    /** A copy, with who may read it, to a name that is free. */
    copyFile(from: string, to: string): void;
    removeTree(path: string): void;
    /** How long ago it was last written. */
    ageMs?(path: string): number;
}

export interface ComposerPorts {
    readonly platform: 'win32' | 'linux' | 'darwin';
    readonly toolchainDir: string;
    readonly home: string;
    readonly fs: ComposerFs;
    /** Composer's release key; absent = the one Genie ships. */
    readonly key?: string;
    /** The PATH Genie gives what it starts, now. */
    path(): string;
    /** A name nobody else uses, another Genie included. */
    id(): string;
    readonly run: CommandRunner;
    fetchText(url: string): Promise<Fetched<string>>;
    fetchBytes(url: string): Promise<Fetched<Uint8Array>>;
    /** composer.exe, as Genie was built with it; `null` = it was not. */
    starter(): Uint8Array | null;
    /** Whether the PHP that answers is Genie's own. */
    phpByGenie(): boolean;
    /** Change one of the person's files, whole or not at all (persons-file.ts). */
    changeFile(path: string, change: (before: string) => string | null): Promise<boolean>;
    readonly log?: (line: string) => void;
}

/** `reason`: something newer, or the first one, could not be brought. */
export interface ComposerPass { readonly changed: boolean; readonly version: string | null; readonly reason?: string }
export type AliasOutcome = { readonly kind: 'removed'; readonly copy: string } | { readonly kind: 'refused'; readonly reason: string };

/** What another Genie may still be writing is younger than this. */
const LEFT_BEHIND_MS = 3_600_000;
const STAGING = '.staging-';
/** After the program's name while its file is missing: no shell starts it by that. */
const ASIDE = '.waiting';
const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

export class GenieComposer {
    readonly #ports: ComposerPorts;
    readonly #dirs: ReturnType<typeof composerDirs>;
    readonly #join: (...parts: string[]) => string;
    #tail: Promise<unknown> = Promise.resolve();
    #why: string | undefined;

    constructor(ports: ComposerPorts) {
        this.#ports = ports;
        this.#dirs = composerDirs(ports.toolchainDir, ports.platform);
        this.#join = (ports.platform === 'win32' ? win32 : posix).join;
    }

    /** Genie's own Composer, or `null`. */
    version(): string | null { return this.#current()?.version ?? null; }

    /** The newest release the PHP here can run, asked of getcomposer.org; `null`: it did not say. */
    async newest(): Promise<string | null> {
        const list = await this.#ports.fetchText(COMPOSER_VERSIONS);
        if (!list.ok) return null;
        try { return composerForPhp(JSON.parse(list.body), await this.#php()); } catch { return null; }
    }

    async view(): Promise<ComposerView> {
        const current = this.#current();
        return {
            version: current?.version ?? null,
            newest: current?.newest ?? null,
            others: otherComposers(this.#ports.path(), this.#ports.platform, this.#dirs.bin, (path) => this.#ports.fs.isFile(path)),
            aliases: this.#aliases(),
            ...(current === null && this.#why !== undefined ? { refused: this.#why } : {}),
        };
    }

    /** The person's press: Install, Update, or Genie's beside another copy. */
    install(consent: boolean, progress: (step: string | null) => void = () => {}): Promise<InstallOutcome> {
        return this.#inTurn(async (): Promise<InstallOutcome> => {
            if (consent !== true) return { kind: 'refused', reason: 'Genie installs nothing without your go-ahead; Composer was not installed' };
            if (this.#ports.platform === 'darwin') return { kind: 'refused', reason: 'Genie does not support macOS yet, so it cannot install Composer here' };
            if (this.#ports.platform === 'win32' && this.#ports.starter() === null) return { kind: 'refused', reason: 'this Genie was built without its composer.exe, so it cannot install Composer; nothing was installed' };
            if (await this.#php() === null) return { kind: 'refused', reason: 'Composer needs PHP, and there is none on this machine that Genie can start. Install PHP first; nothing was installed' };
            try {
                progress('Looking for the newest Composer');
                const newest = await this.newest();
                if (newest === null) return { kind: 'not-installed', reason: 'getcomposer.org did not say which Composer is the newest this PHP can run; nothing was changed' };
                if (this.version() === newest && this.#intact()) { this.#placeProgram(); return { kind: 'already-installed', version: newest }; }
                const failed = await this.#bring(newest, progress);
                return failed === null ? { kind: 'installed', version: newest } : { kind: 'not-installed', reason: failed };
            } finally {
                progress(null);
            }
        }, (reason) => ({ kind: 'not-installed', reason }));
    }

    /** By itself, some minutes after the start and then every six hours: the first one, a newer one, one that was changed. Never rejects. */
    pass(): Promise<ComposerPass> {
        return this.#inTurn(async (): Promise<ComposerPass> => {
            const have = this.version();
            if (this.#ports.platform === 'darwin' || (this.#ports.platform === 'win32' && this.#ports.starter() === null)) return { changed: false, version: have };
            this.#tidy();
            // Genie's program in its folder says that it was wanted here, whoever's PHP it is.
            if (have === null && !this.#ports.phpByGenie() && !this.#wasThere()) return { changed: false, version: null };
            const php = await this.#php();
            const newest = php === null ? null : await this.newest();
            if (newest === null) return { changed: this.#stepAside(), version: have, ...(have === null && php !== null ? { reason: this.#why = 'getcomposer.org could not be reached' } : {}) };
            const intact = this.#intact();
            if (have === newest && intact) {
                this.#placeProgram();
                return { changed: false, version: have };
            }
            const failed = await this.#bring(newest, () => {});
            if (failed === null) {
                this.#ports.log?.(`composer: ${have === null ? 'installed' : have === newest ? 'put back' : `${have} updated to`} ${newest}`);
                return { changed: true, version: newest };
            }
            this.#ports.log?.(`composer: ${newest} was not installed: ${failed}`);
            const current = this.#current();
            if (current !== null && current.newest !== newest) this.#place(this.#dirs.current, composerCurrentText({ ...current, newest }));
            return { changed: this.#stepAside(), version: have, reason: failed };
        }, (reason) => ({ changed: false, version: this.version(), reason }));
    }

    /** Take one alias line out of a startup file, a copy of the file first. Only that line, and only on the person's press. */
    removeAlias(file: string, text: string, consent: boolean): Promise<AliasOutcome> {
        return this.#inTurn(async (): Promise<AliasOutcome> => {
            if (consent !== true) return { kind: 'refused', reason: 'Genie changes this file only with your go-ahead; nothing was changed' };
            const alias = this.#aliases().find((a) => a.file === file && a.text === text);
            if (alias === undefined) return { kind: 'refused', reason: 'that line is not in the file any more; nothing was changed' };
            if (!alias.removable) return { kind: 'refused', reason: 'that line does more than set this alias, so it is yours to change; nothing was changed' };
            this.#ports.fs.copyFile(file, alias.copy);
            let changed = false;
            try {
                changed = await this.#ports.changeFile(file, (before) => withoutComposerAlias(before, text));
            } finally {
                if (!changed) this.#forget(alias.copy);
            }
            return changed ? { kind: 'removed', copy: alias.copy } : { kind: 'refused', reason: 'the file changed while Genie looked at it; nothing was changed' };
        }, (reason) => ({ kind: 'refused', reason }));
    }

    #inTurn<T>(run: () => Promise<T>, failed: (reason: string) => T): Promise<T> {
        const next = this.#tail.then(run).catch((error: unknown) => {
            this.#ports.log?.(`composer: ${said(error)}`);
            return failed(error instanceof LeftAlone ? error.message : `its files could not be written (${said(error)})`);
        });
        this.#tail = next;
        return next;
    }

    #phar(version: string): string { return this.#join(this.#dirs.versions, version, 'composer.phar'); }

    #current(): ComposerCurrent | null {
        const current = readComposerCurrent(this.#ports.fs.readText(this.#dirs.current));
        return current !== null && this.#ports.fs.isFile(this.#phar(current.version)) ? current : null;
    }

    /** It is still the file that was checked. */
    #intact(): boolean {
        const current = this.#current();
        return current !== null && this.#isThere(current.version, current.sha256);
    }

    #isThere(version: string, sum: string): boolean {
        const bytes = this.#ports.fs.readBytes(this.#phar(version));
        return bytes !== null && sha256(bytes) === sum;
    }

    async #php(): Promise<string | null> {
        try {
            const r = await this.#ports.run('php', ['-r', 'echo PHP_VERSION;']);
            return r.exitCode === 0 ? /\d+\.\d+\.\d+/.exec(r.stdout)?.[0] ?? null : null;
        } catch {
            return null;
        }
    }

    /** `null`: it is what `composer` is now. Otherwise why not, and what was there is as it was. */
    async #bring(version: string, progress: (step: string | null) => void): Promise<string | null> {
        const reason = await this.#download(version, progress);
        this.#why = reason ?? undefined;
        return reason;
    }

    async #download(version: string, progress: (step: string | null) => void): Promise<string | null> {
        const { fs } = this.#ports;
        const url = composerPharUrl(version);
        progress(`Downloading Composer ${version} from getcomposer.org`);
        const sumFile = await this.#ports.fetchText(`${url}.sha256sum`);
        const sum = sumFile.ok ? composerSha256(sumFile.body) : null;
        if (sum === null) return `the checksum getcomposer.org publishes for Composer ${version} could not be read${sumFile.ok ? '' : ` (${sumFile.error})`}`;
        const sigFile = await this.#ports.fetchText(`${url}.sig`);
        const signature = sigFile.ok ? signatureOf(sigFile.body) : null;
        if (signature === null) return `the signature of Composer ${version} could not be read${sigFile.ok ? '' : ` (${sigFile.error})`}`;
        const file = await this.#ports.fetchBytes(url);
        if (!file.ok) return `Composer ${version} could not be downloaded (${file.error})`;
        progress(`Checking Composer ${version}`);
        if (sha256(file.body) !== sum) return `the download of Composer ${version} does not have the checksum getcomposer.org publishes, so it was thrown away`;
        if (!createVerify('sha384').update(file.body).verify(this.#ports.key ?? COMPOSER_RELEASE_KEY, signature)) {
            return `the download of Composer ${version} does not have the signature of Composer's release key, so it was thrown away`;
        }

        const id = this.#ports.id();
        const staging = this.#join(this.#dirs.versions, `${STAGING}${version}-${id}`);
        const home = this.#join(this.#dirs.versions, `${STAGING}home-${id}`);
        try {
            fs.mkdirp(staging);
            const phar = this.#join(staging, 'composer.phar');
            fs.writeBytes(phar, file.body);
            const failed = await this.#answers(phar, version, home);
            if (failed !== null) return failed;
            const dir = this.#join(this.#dirs.versions, version);
            if (fs.exists(dir) && !this.#isThere(version, sum)) fs.removeTree(dir);
            if (!fs.exists(dir)) {
                // Another Genie may have put the same one there this moment: then that is the one.
                try { fs.rename(staging, dir); } catch (error) { if (!this.#isThere(version, sum)) throw error; }
            }
            this.#placeProgram();
            this.#place(this.#dirs.current, composerCurrentText({ version, newest: version, sha256: sum }));
            return null;
        } finally {
            for (const left of [staging, home]) if (fs.exists(left)) this.#forget(left);
        }
    }

    /** It starts with this PHP, with a home of its own: the person's settings and sign-ins are not what is tried. */
    async #answers(phar: string, version: string, own: string): Promise<string | null> {
        this.#ports.fs.mkdirp(own);
        try {
            const r = await this.#ports.run('php', [phar, '--version', '--no-ansi', '--no-interaction'], { env: { COMPOSER_HOME: own, COMPOSER_CACHE_DIR: own }, timeoutMs: 60_000 });
            if (r.exitCode === 0 && new RegExp(`^Composer version ${version.replaceAll('.', '[.]')}(?![\\d.])`, 'm').test(r.stdout)) return null;
        } catch { /* said below */ }
        return `Composer ${version} did not start with the PHP on this machine`;
    }

    /** What a shell starts by the name `composer`. */
    #program(): string { return this.#ports.platform === 'win32' ? this.#join(this.#dirs.bin, 'composer.exe') : this.#dirs.script; }

    #wasThere(): boolean { return [this.#program(), this.#program() + ASIDE].some((path) => this.#ports.fs.isFile(path)); }

    /**
     * Its file is gone or changed and cannot be brought now: on the PATH before the person's own copy, Genie's program would only hide
     * that one. It takes another name until its file is back. True when it did.
     */
    #stepAside(): boolean {
        const { fs } = this.#ports;
        const program = this.#program();
        if (!fs.isFile(program) || this.#intact()) return false;
        if (otherComposers(this.#ports.path(), this.#ports.platform, this.#dirs.bin, (path) => fs.isFile(path)).length === 0) return false;
        if (fs.exists(program + ASIDE)) fs.removeTree(program + ASIDE);
        fs.rename(program, program + ASIDE);
        this.#ports.log?.('composer: its file is not there and could not be brought; the other copy answers until it is');
        return true;
    }

    /** What `composer` is by name: written once, and again when a newer Genie has another. */
    #placeProgram(): void {
        this.#place(this.#dirs.script, composerScript(this.#ports.platform), true);
        const starter = this.#ports.platform === 'win32' ? this.#ports.starter() : null;
        if (starter !== null) this.#place(this.#program(), starter);
        if (this.#ports.fs.exists(this.#program() + ASIDE)) this.#forget(this.#program() + ASIDE);
    }

    #place(path: string, content: string | Uint8Array, runnable = false): void {
        const { fs } = this.#ports;
        const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
        const there = fs.readBytes(path);
        if (there !== null && Buffer.compare(there, bytes) === 0) return;
        fs.mkdirp((this.#ports.platform === 'win32' ? win32 : posix).dirname(path));
        const temp = `${path}.new-${this.#ports.id()}`;
        const write = (): void => { fs.writeBytes(temp, bytes); if (runnable) fs.makeRunnable(temp); };
        write();
        try {
            fs.replace(temp, path);
        } catch (error) {
            if (this.#ports.platform !== 'win32') throw error;
            // Windows does not write over a program that runs, and lets it be renamed.
            const aside = `${path}.old-${this.#ports.id()}`;
            fs.rename(path, aside);
            try { write(); fs.rename(temp, path); } catch (second) { fs.rename(aside, path); throw second; }
            this.#forget(aside);
        }
    }

    /** What an update left: gone at the look after it, so nothing that ran from it when it was replaced loses it. */
    #tidy(): void {
        const { fs } = this.#ports;
        const current = this.#current();
        if (current === null) return;
        for (const name of fs.list(this.#dirs.versions)) {
            const path = this.#join(this.#dirs.versions, name);
            if (name.startsWith(STAGING) ? (fs.ageMs?.(path) ?? 0) > LEFT_BEHIND_MS : name !== current.version) this.#forget(path);
        }
        for (const name of fs.list(this.#dirs.bin)) {
            const path = this.#join(this.#dirs.bin, name);
            if (/\.old-[^.]+$/.test(name) || (/\.new-[^.]+$/.test(name) && (fs.ageMs?.(path) ?? 0) > LEFT_BEHIND_MS)) this.#forget(path);
        }
    }

    /** Taken away, or left for the next look when something still uses it. */
    #forget(path: string): void { try { this.#ports.fs.removeTree(path); } catch { /* the next look takes it */ } }

    #aliases(): ComposerAlias[] {
        const { fs, home } = this.#ports;
        return COMPOSER_ALIAS_FILES.flatMap((name) => {
            const file = this.#join(home, name);
            const text = fs.isFile(file) ? fs.readText(file) : null;
            const found = text === null ? [] : composerAliases(text);
            if (found.length === 0) return [];
            let copy = `${file}.before-genie`;
            for (let n = 2; fs.exists(copy); n += 1) copy = `${file}.before-genie-${n}`;
            return found.map((a) => ({ file, copy, ...a }));
        });
    }
}

/** The signature out of a published `composer.phar.sig`. */
function signatureOf(text: string): Buffer | null {
    try {
        const signature = (JSON.parse(text) as { sha384?: unknown } | null)?.sha384;
        return typeof signature === 'string' && signature !== '' ? Buffer.from(signature, 'base64') : null;
    } catch {
        return null;
    }
}

/**
 * composer.exe (native/composer), as Genie was built with it: `resources/bin` of an install, `build/win-composer` in a dev or CI tree
 * (scripts/build-win-composer.mjs). `null` off Windows, or where it was not built.
 */
export function composerStarterPath(options: {
    readonly platform?: NodeJS.Platform;
    readonly resources?: readonly (string | undefined)[];
    readonly devRoot?: string;
    readonly exists?: (path: string) => boolean;
} = {}): string | null {
    if ((options.platform ?? process.platform) !== 'win32') return null;
    const resources = options.resources ?? [(process as NodeJS.Process & { resourcesPath?: string }).resourcesPath, process.env['GENIE_RESOURCES']];
    const devRoot = options.devRoot ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..');
    return [...resources.filter((r): r is string => typeof r === 'string' && r.length > 0).map((r) => join(r, 'bin', 'composer.exe')), join(devRoot, 'build', 'win-composer', 'composer.exe')]
        .find(options.exists ?? existsSync) ?? null;
}

/** The real filesystem, and the person's files as Genie changes them everywhere. */
export function nodeComposerPorts(home: string): Pick<ComposerPorts, 'fs' | 'id' | 'starter' | 'changeFile'> {
    const base = nodePhpVersionsFs();
    const read = (path: string): Buffer | null => { try { return readFileSync(path); } catch { return null; } };
    return {
        fs: {
            exists: base.exists,
            list: base.list,
            mkdirp: base.mkdirp,
            writeBytes: base.writeBytes,
            removeTree: base.removeTree,
            isFile: (path) => { try { return statSync(path).isFile(); } catch { return false; } },
            readText: (path) => read(path)?.toString('utf8') ?? null,
            readBytes: read,
            makeRunnable: (path) => { if (process.platform !== 'win32') chmodSync(path, 0o755); },
            rename: (from, to) => renameSync(from, to),
            replace: (from, to) => renameOverSync(from, to),
            copyFile: (from, to) => copyFileSync(from, to, constants.COPYFILE_EXCL),
            ageMs: (path) => { try { return Date.now() - statSync(path).mtimeMs; } catch { return 0; } },
        },
        id: () => `${process.pid}-${randomBytes(4).toString('hex')}`,
        starter: () => { const path = composerStarterPath(); return path === null ? null : read(path); },
        changeFile: (path, change) => changePersonsFile(home, path, change),
    };
}
